import mongoose from 'mongoose'
import { env } from '../config/env.js'
import { connectDB, disconnectDB } from '../config/db.js'
import User from '../models/User.js'
import Product from '../models/Product.js'
import Order, { formatOrderNumber } from '../models/Order.js'
import Counter from '../models/Counter.js'
import Activity from '../models/Activity.js'
import StockMovement, { ADJUST_REASONS } from '../models/StockMovement.js'
import Setting from '../models/Setting.js'
import Customer, { LEAD_STAGES } from '../models/Customer.js'
import Discount, { discountAmountCents } from '../models/Discount.js'
import WeeklyReport from '../models/WeeklyReport.js'
import Conversation from '../models/Conversation.js'
import Message from '../models/Message.js'
import { hashPassword, generateTemporaryPassword } from '../utils/passwords.js'
import { stockAdjustedChanges } from '../utils/stockMovements.js'
import { weekKey } from '../utils/weeks.js'
import {
  starterAccounts,
  extraStaff,
  products,
  suppliers,
  lateDeliveries,
  firstNames,
  lastNames,
  storeSettings,
  discounts,
  carriers,
  streets,
  towns,
  orderNotes,
  returnReasons,
  customerNotes,
  companySuffixes,
  leads,
} from './data.js'

// Fills the DEVELOPMENT database with starter data, so you can log in and see real numbers right away.
//   npm run seed
// ⚠️ It first DELETES all users, products, orders, customer records, stock movements and the
// activity log —
// think of it as "reset to factory settings".

if (env.isProduction) {
  console.error('❌ Refusing to seed: NODE_ENV is "production". This script wipes data!')
  console.error('   To create the first admin on a real server, use: npm run create-admin -w server')
  process.exit(1)
}

// ----- A "seeded" random number generator -----
// Math.random() gives different numbers every run. This one (called mulberry32) gives the
// SAME sequence every time for the same starting number, so `npm run seed` always produces
// the same orders — handy for screenshots and for comparing before/after a change.
function makeRandom(seed) {
  let state = seed
  return () => {
    state = (state + 0x6d2b79f5) | 0
    let t = Math.imul(state ^ (state >>> 15), 1 | state)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}
const random = makeRandom(2026)
const randomInt = (min, max) => min + Math.floor(random() * (max - min + 1)) // both ends included
const pick = (list) => list[Math.floor(random() * list.length)]

const HOUR = 60 * 60 * 1000
const DAY = 24 * HOUR
const now = Date.now()
const daysAgo = (days) => new Date(now - days * DAY)

await connectDB(env.mongodbUri)
console.log(`Seeding database "${mongoose.connection.name}"…`)

// Make sure the unique indexes exist before inserting (on a brand-new database they may not yet)
await Promise.all([User.init(), Product.init(), Order.init(), Customer.init()])
await Promise.all([
  User.deleteMany({}),
  Product.deleteMany({}),
  Order.deleteMany({}),
  Counter.deleteMany({}),
  Activity.deleteMany({}),
  StockMovement.deleteMany({}),
  Setting.deleteMany({}),
  Customer.deleteMany({}),
  Discount.deleteMany({}),
  // Submitted weekly reports (Phase 25) point at their author by id, like the chat below
  WeeklyReport.deleteMany({}),
  // The chat goes too. Its conversations and messages point at users by id, and this script
  // is about to delete every user and make new ones — leaving them behind would mean a
  // conversation list full of chats with people who no longer exist.
  Conversation.deleteMany({}),
  Message.deleteMany({}),
])

// ===== 0. The shop's own details (printed on invoices) and its discount codes =====
await Setting.create(storeSettings)
const { taxRateBasisPoints } = storeSettings

// Made up front: the year below hands codes out, and each one's usedCount is counted as it goes
const discountDocs = discounts.map(([code, description, type, value, minSubtotalCents, maxUses, isActive, monthsAgo]) => ({
  _id: new mongoose.Types.ObjectId(),
  code,
  description,
  type,
  value,
  minSubtotalCents,
  maxUses,
  usedCount: 0,
  isActive,
  // Started a while ago; the switched-off one also has an end date in the past
  startsAt: daysAgo(monthsAgo * 30),
  endsAt: isActive ? null : daysAgo(monthsAgo * 30 - 60),
  createdAt: daysAgo(monthsAgo * 30 + 1),
}))
// Only the codes a customer could really use today end up being handed out below
const usableDiscounts = discountDocs.filter((discount) => discount.isActive)

// ===== 1. Users =====
const userDocs = await Promise.all(
  starterAccounts.map(async ({ password, ...account }) => ({
    mustChangePassword: false,
    ...account,
    passwordHash: await hashPassword(password),
    // Joined a year ago (the new hire: yesterday) — otherwise the dashboard would count
    // every starter account as "new this month"
    createdAt: daysAgo(account.mustChangePassword ? 1 : 365),
  })),
)

// Nobody logs in as the extra staff, so they share ONE unknown random password
// (hashing 20 different ones would take ~5 seconds). An admin can reset any of them.
const sharedHash = await hashPassword(generateTemporaryPassword())
for (const [index, [name, role, monthsAgo, lastLoginDaysAgo, isActive]] of extraStaff.entries()) {
  userDocs.push({
    name,
    email: `${name.toLowerCase().replace(' ', '.')}@demo.com`, // "Oscar Owner" → oscar.owner@demo.com
    role,
    phone: `+1 555 01${String(10 + index).padStart(2, '0')}`,
    isActive,
    mustChangePassword: false,
    passwordHash: sharedHash,
    lastLoginAt: lastLoginDaysAgo === null ? null : daysAgo(lastLoginDaysAgo),
    createdAt: daysAgo(monthsAgo * 30 + 3), // spread over the past year (the dashboard uses this)
  })
}
const users = await User.insertMany(userDocs)

// ===== 1b. The teams (Phase 19) =====
// admin → managers → employees. Every employee gets exactly one manager; managers and admins
// get none (they report to the admin, which is not a field).
//
// Shared out ROUND-ROBIN in a fixed order, which matters for two reasons: it keeps the teams
// within the 5–7 people the phase asks for without anybody doing arithmetic, and it is
// deterministic — Ella is always first in the list and Max is always first among the
// managers, so "Ella reports to Max" is something a test can rely on rather than hope for.
const managers = users.filter((user) => user.role === 'manager')
const employees = users.filter((user) => user.role === 'employee')

const teamOf = new Map()
employees.forEach((employee, index) => {
  const manager = managers[index % managers.length]
  teamOf.set(String(employee._id), manager)
})

await User.bulkWrite(
  employees.map((employee) => ({
    updateOne: {
      filter: { _id: employee._id },
      update: { $set: { manager: teamOf.get(String(employee._id))._id } },
    },
  })),
)
// Keep the in-memory copies in step with the database, so the log entries below (and
// anything else in this script) see the same shop the API will.
for (const employee of employees) employee.manager = teamOf.get(String(employee._id))._id

// "Who did it", as orders, stock movements and the activity log store it
const person = (user) => ({ id: user._id, name: user.name })
const ava = users.find((user) => user.email === 'admin@demo.com')

// Who serves customers and handles stock: active employees and managers
const staff = users.filter((user) => user.isActive && ['employee', 'manager'].includes(user.role) && !user.mustChangePassword)

// ===== 2. Products =====
// Plain objects for now, with their ids made up front: the year below needs them, and they're saved
// at the end, once their final stock is known. Ava added them just under a year ago, before the first orders.
const productsCreatedAt = daysAgo(360)
const productDocs = products.map(([name, sku, category, priceCents, , reorderLevel, isActive]) => ({
  _id: new mongoose.Types.ObjectId(),
  name,
  sku,
  category,
  priceCents,
  stock: 0, // filled by its "initial" stock movement below
  reorderLevel,
  isActive,
  createdAt: productsCreatedAt,
}))
const sellable = productDocs.filter((product) => product.isActive)
// Each product's "full shelf" (its starting stock), and whether more is on its way
const shelf = new Map(productDocs.map((product, index) => [product, { full: products[index][4], deliveryOnItsWay: false }]))

// ===== 3. Customers =====
// A fixed group of people who shop here. Picking from a group (instead of a brand-new name for
// every order) means people come back, so the Customers page has regulars with many orders.
const CUSTOMER_COUNT = 320
const customers = []
const usedNames = new Set()
while (customers.length < CUSTOMER_COUNT) {
  const first = pick(firstNames)
  const last = pick(lastNames)
  if (usedNames.has(`${first} ${last}`)) continue // everyone gets a different name
  usedNames.add(`${first} ${last}`)
  const [town, postcodeStart] = pick(towns)
  customers.push({
    name: `${first} ${last}`,
    // About 15% are walk-in shoppers who never give an email: they aren't on the Customers page
    email: random() < 0.85 ? `${first}.${last}@example.com`.toLowerCase() : '',
    phone: random() < 0.5 ? `+44 7700 ${randomInt(100000, 999999)}` : '',
    // Where they'd have it sent. Walk-ins (no email) carry it home, so they get no address.
    address: {
      line1: `${randomInt(1, 180)} ${pick(streets)}`,
      line2: random() < 0.2 ? `Flat ${randomInt(1, 12)}` : '',
      city: town,
      postcode: `${postcodeStart} ${randomInt(1, 9)}${pick(['AA', 'BQ', 'DX', 'JR', 'LT'])}`,
      country: 'United Kingdom',
    },
  })
}
// The first 25 are regulars: almost a third of all orders come from them
const regulars = customers.slice(0, 25)
const pickCustomer = () => (random() < 0.3 ? pick(regulars) : pick(customers))

// ===== 4. A year of the shop, replayed in date order =====
// Stock has to add up: every change is a stock movement, and a product's movements always add up to
// its stock (models/StockMovement.js). So instead of making up numbers, we replay the year in date
// order, the way the real API would have seen it: orders take what's on the shelf, deliveries arrive
// when a product runs low, cancelled orders put stock back, and now and then something breaks.

// The status an order of this age would most likely have by now, plus when each step happened
function lifeCycle(createdAt) {
  const ageDays = (now - createdAt.getTime()) / DAY
  const roll = random()
  const steps = ['pending']

  // The windows are wide enough that a day's worth of orders is never the only thing left in
  // flight: with ~7 orders a day there are always a few of every unfinished status to click on,
  // which is the point of seeded data you test with.
  if (roll < 0.06 && ageDays > 1) {
    steps.push('cancelled') // about 6% get cancelled
  } else if (ageDays > 14) {
    steps.push('paid', 'shipped', 'delivered')
  } else if (ageDays > 7) {
    steps.push('paid', 'shipped', ...(roll < 0.4 ? ['delivered'] : []))
  } else if (ageDays > 2) {
    steps.push('paid', ...(roll < 0.6 ? ['shipped'] : []))
  } else if (roll < 0.5) {
    steps.push('paid')
  }

  // Space the steps out: paid after a few hours, shipped ~a day later, delivered a few days after that
  const gapsInHours = { pending: 0, paid: randomInt(1, 8), shipped: randomInt(18, 40), delivered: randomInt(48, 110), cancelled: randomInt(2, 30) }
  let time = createdAt.getTime()
  return steps.map((status) => {
    time = Math.min(time + gapsInHours[status] * HOUR, now)
    return { status, at: new Date(time) }
  })
}

// --- Stock movements ---
const movementDocs = []

// One line in a product's stock history — and the product's stock changes with it
function moveStock(product, { reason, change, at, by, note = '', order }) {
  product.stock += change
  movementDocs.push({ product: product._id, reason, change, stockAfter: product.stock, note, order, by, createdAt: new Date(at) })
}

// Things that happen at a set time: deliveries, cancellations, breakages, shelf counts
const upcoming = [] // [{ at: time in ms, run() }]
const schedule = (at, run) => upcoming.push({ at, run })

// Runs everything that's due up to `time`, oldest first. One event can schedule another (a breakage
// can make a product run low, which orders a delivery), so we look again after each one.
function runEventsUntil(time) {
  for (;;) {
    const due = upcoming.filter((event) => event.at <= time).sort((a, b) => a.at - b.at)[0]
    if (!due) return
    upcoming.splice(upcoming.indexOf(due), 1)
    due.run()
  }
}

// When a product runs low (stock <= its reorder level), the shop orders more. It arrives 4–12 days
// later and fills the shelf back up, in boxes of 5 — unless it would arrive after today, or the
// supplier is late (lateDeliveries in data.js). Then it isn't here yet, and nothing more is ordered.
function reorderIfLow(product, at) {
  const state = shelf.get(product)
  if (!product.isActive || state.deliveryOnItsWay || product.stock > product.reorderLevel) return
  state.deliveryOnItsWay = true

  const arrives = at + randomInt(4, 12) * DAY + randomInt(0, 8) * HOUR
  if (arrives > now - (lateDeliveries[product.sku] ?? 0) * DAY) return
  schedule(arrives, () => {
    state.deliveryOnItsWay = false
    const quantity = Math.max(5, Math.ceil((state.full - product.stock) / 5) * 5)
    const note = `Delivery from ${suppliers[product.category]}`
    moveStock(product, { reason: 'received', change: quantity, at: arrives, by: person(pick(staff)), note })
  })
}

// Every product starts with a full shelf...
for (const product of productDocs) {
  const { full } = shelf.get(product)
  if (full > 0) moveStock(product, { reason: 'initial', change: full, at: productsCreatedAt.getTime(), by: person(ava) })
}

// ...and over the year, 0–3 times, something breaks, goes missing, or a shelf count finds a small difference
const adjustmentNotes = {
  damaged: ['Box crushed in delivery', 'Dropped while unpacking', 'Faulty out of the box'],
  lost: ['Missing from the shelf', 'Not found after the weekend'],
  count: ['Monthly shelf count', 'Spot check'],
}
for (const product of productDocs) {
  for (let n = pick([0, 1, 1, 2, 3]); n > 0; n--) {
    const at = now - randomInt(2, 350) * DAY - randomInt(0, 23) * HOUR
    const reason = pick(['damaged', 'lost', 'count', 'count'])
    schedule(at, () => {
      const by = person(pick(staff))
      const note = pick(adjustmentNotes[reason])
      if (reason === 'count') {
        const counted = Math.max(0, product.stock + pick([-2, -1, 0, 0, 0, 1]))
        moveStock(product, { reason, change: counted - product.stock, at, by, note })
      } else {
        const quantity = randomInt(1, 2)
        if (product.stock < quantity) return // nothing there to break (the API would answer 409)
        moveStock(product, { reason, change: -quantity, at, by, note })
      }
      reorderIfLow(product, at)
    })
  }
}

// --- Orders ---
// When they happened. The shop grows: ~75 orders a month a year ago, ~210 now (this month: only the
// days so far), so about 1,700 in all. Sorted oldest first, because the year is replayed in order.
//
// Why so many? This is the data you click around in: a few hundred orders leaves every list one page
// long, every chart nearly flat and most customers with one order each. The shelves in data.js are
// sized for this rate, so products restock instead of sitting empty.
const orderTimes = []
for (let monthsBack = 11; monthsBack >= 0; monthsBack--) {
  const start = new Date(new Date(now).getFullYear(), new Date(now).getMonth() - monthsBack, 1).getTime()
  const end = Math.min(new Date(new Date(now).getFullYear(), new Date(now).getMonth() - monthsBack + 1, 1).getTime(), now)
  const fullMonth = 75 + (11 - monthsBack) * 12 + randomInt(-10, 16)
  const count = Math.round(fullMonth * ((end - start) / (30 * DAY)))
  for (let n = 0; n < count; n++) orderTimes.push(start + random() * (end - start))
}
orderTimes.sort((a, b) => a - b)

const orderDocs = []
for (const at of orderTimes) {
  runEventsUntil(at) // everything that happened before this order (a delivery may have just arrived)

  const by = person(pick(staff))
  // Made up front, so the stock movements can point to the order. Numbered in date order: the oldest is ORD-01001.
  const orderRef = { id: new mongoose.Types.ObjectId(), orderNumber: formatOrderNumber(orderDocs.length + 1) }

  // 1–3 different products, mostly 1–2 of each — but only what's on the shelf right now
  const picked = []
  const inStock = sellable.filter((product) => product.stock > 0)
  for (const product of inStock.sort(() => random() - 0.5).slice(0, pick([1, 1, 1, 2, 2, 3]))) {
    const wanted = product.priceCents < 3000 ? randomInt(1, 4) : pick([1, 1, 1, 2])
    const quantity = Math.min(wanted, product.stock)
    picked.push({ product, quantity })
    moveStock(product, { reason: 'sold', change: -quantity, at, by, order: orderRef })
    reorderIfLow(product, at)
  }
  if (picked.length === 0) continue // the whole shop is empty (doesn't happen with this data)

  const createdAt = new Date(at)
  const steps = lifeCycle(createdAt)
  const last = steps.at(-1)

  // Cancelled → the items go back on the shelf at that moment
  if (last.status === 'cancelled') {
    schedule(last.at.getTime(), () => {
      for (const { product, quantity } of picked) {
        moveStock(product, { reason: 'cancelled', change: quantity, at: last.at.getTime(), by, order: orderRef })
      }
    })
  }

  // ----- The paperwork (Phase 14) -----
  // A customer with an email has it delivered; a walk-in takes it home from the counter.
  const shopper = pickCustomer()
  const isDelivery = Boolean(shopper.email)
  // Cash at the counter, cards and transfers for deliveries
  const paymentMethod = isDelivery ? pick(['card', 'card', 'card', 'online', 'bank_transfer']) : pick(['cash', 'cash', 'card'])
  // A parcel only gets a tracking number once it has actually been sent
  const wasSent = isDelivery && ['shipped', 'delivered'].includes(last.status)
  const carrier = wasSent ? pick(Object.keys(carriers)) : ''

  const lines = picked.map(({ product, quantity }) => ({
    product: product._id,
    name: product.name,
    sku: product.sku,
    priceCents: product.priceCents,
    quantity,
  }))

  // ----- The money (Phase 17): subtotal − discount + tax = total -----
  const subtotalCents = lines.reduce((sum, line) => sum + line.priceCents * line.quantity, 0)

  // About one order in six is placed with a discount code — if one fits this order and hasn't
  // run out. (The same rules the API checks: minimum order, maximum uses.)
  let discount = null
  let discountCents = 0
  if (random() < 0.17) {
    const usable = usableDiscounts.filter(
      (code) => subtotalCents >= code.minSubtotalCents && (code.maxUses === 0 || code.usedCount < code.maxUses),
    )
    if (usable.length > 0) {
      const chosen = pick(usable)
      chosen.usedCount += 1
      discountCents = discountAmountCents(chosen, subtotalCents)
      // A copy on the order, like the prices
      discount = { code: chosen.code, type: chosen.type, value: chosen.value, description: chosen.description }
    }
  }

  // Tax is charged on what's left after the discount (the same sum as ordersController.js)
  const taxCents = Math.round(((subtotalCents - discountCents) * taxRateBasisPoints) / 10000)
  const totalCents = subtotalCents - discountCents + taxCents
  const orderDoc = {
    _id: orderRef.id,
    orderNumber: orderRef.orderNumber,
    // A copy: each order keeps its own, like a receipt (and without the address, which is next)
    customer: { name: shopper.name, email: shopper.email, phone: shopper.phone },
    shippingAddress: isDelivery ? { ...shopper.address } : {},
    paymentMethod,
    trackingNumber: carrier ? `${carriers[carrier]}${randomInt(10000000, 99999999)}` : '',
    carrier,
    notes: random() < 0.12 ? pick(orderNotes) : '', // now and then a colleague leaves a note
    items: lines,
    subtotalCents,
    discountCents,
    discount,
    taxCents,
    taxRateBasisPoints,
    totalCents,
    itemCount: lines.reduce((sum, line) => sum + line.quantity, 0),
    status: last.status,
    createdBy: by,
    history: steps.map((step) => ({ ...step, by })),
    createdAt,
    updatedAt: last.at,
    returns: [],
    refundedCents: 0,
    returnedCount: 0,
  }
  orderDocs.push(orderDoc)

  // ----- Returns (Phase 15) -----
  // About 1 delivered order in 14 comes back, a few days after it arrived. Only part of it,
  // usually: one line, one or two items. It's scheduled like a delivery, so the stock it puts
  // back lands in date order with everything else.
  if (last.status === 'delivered' && random() < 0.07) {
    const at = Math.min(last.at.getTime() + randomInt(1, 14) * DAY, now)
    const [reason, note, restock] = pick(returnReasons)
    const { product, quantity: bought } = pick(picked)
    const quantity = Math.min(bought, pick([1, 1, 1, 2]))

    schedule(at, () => {
      const handledBy = person(pick(staff))
      // The share the customer really paid, including tax and any discount — the same
      // ratio ordersController.js uses
      const paidRatio = orderDoc.subtotalCents > 0 ? orderDoc.totalCents / orderDoc.subtotalCents : 1
      const refundCents = Math.round(product.priceCents * quantity * paidRatio)
      const line = orderDoc.items.find((item) => String(item.product) === String(product._id))
      line.returnedQuantity = quantity
      orderDoc.returns.push({
        items: [{ product: product._id, name: product.name, sku: product.sku, quantity, refundCents }],
        reason,
        note,
        restocked: restock,
        refundCents,
        by: handledBy,
        at: new Date(at),
      })
      orderDoc.refundedCents += refundCents
      orderDoc.returnedCount += quantity
      // Damaged goods aren't sold again, so only the others go back on the shelf
      if (restock) {
        moveStock(product, { reason: 'returned', change: quantity, at, by: handledBy, note, order: orderRef })
        reorderIfLow(product, at) // (a return can take a product back ABOVE its reorder level)
      }
    })
  }
}
runEventsUntil(now) // the last deliveries, cancellations and counts, up to today

// --- Save it all ---
await Product.insertMany(productDocs) // with the stock they ended up with
const orders = await Order.insertMany(orderDocs)
// ...and tell the counter where we stopped, so the next real order continues from there
await Counter.create({ _id: 'order', seq: orderDocs.length })
await StockMovement.insertMany(movementDocs)
await Discount.insertMany(discountDocs) // with the number of times each code ended up being used

// ===== 4b. Customer records and leads (Phase 20) =====
// Only SOME shoppers get a record, because that's the honest picture: a record is something a
// colleague sat down and wrote, not something the till produces. Everybody else stays exactly as
// they were before this phase — worked out from their orders alone. The regulars all have one
// (you notice the people who keep coming back), plus every third other shopper with an email.
const firstOrderByEmail = new Map()
for (const order of orderDocs) {
  if (!order.customer.email) continue // walk-ins belong to nobody
  const earlier = firstOrderByEmail.get(order.customer.email)
  if (!earlier || order.createdAt < earlier.createdAt) {
    firstOrderByEmail.set(order.customer.email, { createdAt: order.createdAt, by: order.createdBy })
  }
}

const customerDocs = []
const shoppers = customers.filter((shopper) => firstOrderByEmail.has(shopper.email))
shoppers.forEach((shopper, index) => {
  if (!regulars.includes(shopper) && index % 3 !== 0) return
  const surname = shopper.name.split(' ')[1]
  const firstOrder = firstOrderByEmail.get(shopper.email)
  customerDocs.push({
    name: shopper.name,
    email: shopper.email,
    phone: shopper.phone,
    // About a quarter of them are buying for a little business of their own
    company: random() < 0.25 ? `${surname} ${pick(companySuffixes)}` : '',
    address: shopper.address,
    source: pick(['walk_in', 'referral', 'website', 'phone']),
    notes: random() < 0.4 ? pick(customerNotes) : '',
    // Written down a day or two after they first bought something, by whoever served them
    createdBy: { id: firstOrder.by.id, name: firstOrder.by.name },
    // ...and looked after by that same person (Phase 23). `owner` is a LINK to the user, not a
    // copy of their name like `createdBy` — the model explains why one of each sits here.
    owner: firstOrder.by.id,
    createdAt: new Date(firstOrder.createdAt.getTime() + randomInt(1, 2) * DAY + randomInt(1, 7) * HOUR),
  })
})

// ...and the leads: a record and nothing else, because they haven't bought anything yet.
// They are what the Customers page calls a lead — `orderCount` of zero, worked out, never stored.
leads.forEach(([name, email, phone, company, source, note, days], index) => {
  // Every stage gets used, in a fixed order, so the Customers page has something in each one
  // of its filters. `won` is NOT among them — a lead is won by ordering something (Phase 23),
  // and these are exactly the people who haven't.
  const stage = LEAD_STAGES[index % LEAD_STAGES.length]
  const createdAt = daysAgo(days)

  // Every third lead was written down by a MANAGER and handed to somebody on their team. That
  // is what sharing work out looks like, and it gives that employee's notification bell
  // something to say: "Max assigned you a lead: Priya Shah".
  const handedOver = index % 3 === 0
  const author = handedOver ? managers[index % managers.length] : pick(staff)
  const team = employees.filter((employee) => String(employee.manager) === String(author._id))
  const owner = handedOver && team.length > 0 ? team[index % team.length] : author

  customerDocs.push({
    name,
    email,
    phone,
    company,
    address: {}, // we don't know where to send anything yet
    source,
    stage,
    notes: note,
    owner: owner._id,
    // Handed on AFTER it was written down, and recently enough to still be in the bell's
    // 14-day window for at least one of them.
    ...(owner === author
      ? {}
      : {
          assignedBy: person(author),
          assignedAt: daysAgo(randomInt(1, Math.max(1, Math.min(9, days)))),
        }),
    createdBy: person(author),
    createdAt,
  })
})
const customerRecords = await Customer.insertMany(customerDocs)

// ===== 5. Activity log =====
// The entries the API would have written if all of the above had been done by hand
// (same shapes as utils/activity.js writes — see API.md, section 11).
const copyOf = (someone) => ({ id: someone.id, name: someone.name }) // a plain copy of an order's { id, name }
const starterEmails = new Set(starterAccounts.map((account) => account.email))
const activityDocs = []

// Ava added the extra staff (the starter accounts were there from the start)
for (const user of users.filter((u) => !starterEmails.has(u.email))) {
  activityDocs.push({
    area: 'users',
    action: 'user.created',
    actor: person(ava),
    target: { id: user._id, label: user.name },
    changes: [
      { field: 'role', from: null, to: user.role },
      { field: 'email', from: null, to: user.email },
    ],
    createdAt: user.createdAt,
  })
}

// ...and filled the catalogue
for (const product of productDocs) {
  activityDocs.push({
    area: 'products',
    action: 'product.created',
    actor: person(ava),
    target: { id: product._id, label: product.name },
    changes: [
      { field: 'priceCents', from: null, to: product.priceCents },
      { field: 'stock', from: null, to: shelf.get(product).full }, // its starting stock
    ],
    createdAt: product.createdAt,
  })
}

// Every delivery, breakage and shelf count (what "Adjust stock" logs; orders have their own entries below)
const productById = new Map(productDocs.map((product) => [String(product._id), product]))
for (const movement of movementDocs.filter((m) => ADJUST_REASONS[m.reason])) {
  activityDocs.push({
    area: 'products',
    action: 'product.stock_adjusted',
    actor: movement.by,
    target: { id: movement.product, label: productById.get(String(movement.product)).name },
    changes: stockAdjustedChanges(movement),
    createdAt: movement.createdAt,
  })
}

// Every order: created, then each status step from its history
for (const order of orders) {
  const target = { id: order._id, label: order.orderNumber }
  activityDocs.push({
    area: 'orders',
    action: 'order.created',
    actor: copyOf(order.createdBy),
    target,
    changes: [
      { field: 'customer', from: null, to: order.customer.name },
      { field: 'totalCents', from: null, to: order.totalCents },
    ],
    createdAt: order.createdAt,
  })
  order.history.slice(1).forEach((step, index) => {
    activityDocs.push({
      area: 'orders',
      action: 'order.status_changed',
      actor: copyOf(step.by),
      target,
      changes: [{ field: 'status', from: order.history[index].status, to: step.status }], // index = the step before
      createdAt: step.at,
    })
  })
}

// Ava set up the discount codes
for (const discount of discountDocs) {
  activityDocs.push({
    area: 'discounts',
    action: 'discount.created',
    actor: person(ava),
    target: { id: discount._id, label: discount.code },
    changes: [
      { field: 'type', from: null, to: discount.type },
      { field: 'value', from: null, to: discount.value },
    ],
    createdAt: discount.createdAt,
  })
}

// Every customer record somebody wrote down (the leads among them)
for (const record of customerRecords) {
  activityDocs.push({
    area: 'customers',
    action: 'customer.created',
    actor: copyOf(record.createdBy),
    target: { id: record._id, label: record.name },
    changes: [
      { field: 'email', from: null, to: record.email },
      { field: 'source', from: null, to: record.source },
    ],
    createdAt: record.createdAt,
  })
}

// ...the leads somebody handed on, and the leads that moved along (Phase 23)
const nameOf = new Map(users.map((user) => [String(user._id), user.name]))
for (const record of customerRecords) {
  if (record.assignedAt) {
    activityDocs.push({
      area: 'customers',
      action: 'customer.assigned',
      actor: copyOf(record.assignedBy),
      target: { id: record._id, label: record.name },
      // The two NAMES, not ids: the log is meant to read as sentences (API.md, section 11)
      changes: [{ field: 'owner', from: record.assignedBy.name, to: nameOf.get(String(record.owner)) }],
      createdAt: record.assignedAt,
    })
  }

  // A stage that isn't the one a record starts at means somebody moved it. Only leads have a
  // stage that shows: anybody with an order reads as `won`, worked out rather than stored.
  if (record.stage !== 'new') {
    activityDocs.push({
      area: 'customers',
      action: 'customer.stage_changed',
      // `assignedBy` is a nested object, so on a record nobody handed over it is {} rather
      // than missing — which `??` would happily accept and leave without an id.
      actor: copyOf(record.assignedBy?.id ? record.assignedBy : record.createdBy),
      target: { id: record._id, label: record.name },
      changes: [{ field: 'stage', from: 'new', to: record.stage }],
      // A day or two after it was written down — but never in the future, which a lead written
      // down yesterday would otherwise be.
      createdAt: new Date(Math.min(Date.now() - HOUR, record.createdAt.getTime() + randomInt(1, 3) * DAY)),
    })
  }
}

// Every return
for (const order of orders) {
  let refundedSoFar = 0
  let returnedSoFar = 0
  for (const entry of order.returns) {
    activityDocs.push({
      area: 'orders',
      action: 'order.returned',
      actor: copyOf(entry.by),
      target: { id: order._id, label: order.orderNumber },
      changes: [
        { field: 'refundedCents', from: refundedSoFar, to: (refundedSoFar += entry.refundCents) },
        { field: 'returnedCount', from: returnedSoFar, to: (returnedSoFar += entry.items.reduce((sum, item) => sum + item.quantity, 0)) },
        { field: 'reason', from: null, to: entry.reason },
        { field: 'restocked', from: null, to: entry.restocked },
        ...(entry.note ? [{ field: 'note', from: null, to: entry.note }] : []),
      ],
      createdAt: entry.at,
    })
  }
}

// Everyone's latest sign-in
for (const user of users.filter((u) => u.lastLoginAt)) {
  activityDocs.push({
    area: 'account',
    action: 'account.signed_in',
    actor: person(user),
    target: { id: user._id, label: user.name },
    createdAt: user.lastLoginAt,
  })
}

await Activity.insertMany(activityDocs)

// ===== Weekly reports: last week, written up (Phase 25) =====
// The NUMBERS of a week are never stored (they are worked out from the orders above), so the
// only thing to seed is the WORDS — otherwise the page would look like a feature nobody uses.
// Last week rather than this one, so the current week is still yours to write up, and every
// employee's is reviewed except one, so a manager's bell has something waiting in it.
const lastWeekKey = weekKey(new Date(Date.now() - 7 * 24 * 60 * 60 * 1000))
const weeklyHighlights = [
  'Sold two Mini PCs and the big monitor — the window display is pulling people in.',
  'Quiet start, busy Saturday. Three customers asked about the standing desk we don’t stock.',
  'Cleared the returns pile and called every lead from the week before.',
]
const weeklyChallenges = [
  'The card machine dropped out twice on Thursday.',
  'Two deliveries arrived late, so the shelf was empty all Friday afternoon.',
  '',
]
const weeklyNext = [
  'Chase the delayed delivery and put the headphones on the end cap.',
  'Call the two interested leads back.',
  'Count the accessories shelf — the numbers look off.',
]

const weeklyReportDocs = employees.map((employee, index) => {
  const manager = managers.find((person) => String(person._id) === String(employee.manager))
  // Every third one is still waiting for a reply, so the bell has something to say
  const reviewed = index % 3 !== 0
  const submittedAt = new Date(Date.now() - (5 + (index % 3)) * 24 * 60 * 60 * 1000)
  return {
    week: lastWeekKey,
    author: person(employee),
    highlights: weeklyHighlights[index % weeklyHighlights.length],
    challenges: weeklyChallenges[index % weeklyChallenges.length],
    nextWeek: weeklyNext[index % weeklyNext.length],
    ...(reviewed && manager
      ? {
          review: {
            by: person(manager),
            comment: pick(['Good week — thanks.', 'Noted about the deliveries, I’ll chase the supplier.', 'Nice one. Keep going.']),
            at: new Date(submittedAt.getTime() + 2 * 24 * 60 * 60 * 1000),
          },
        }
      : {}),
    createdAt: submittedAt,
    updatedAt: submittedAt,
  }
})
await WeeklyReport.insertMany(weeklyReportDocs)

// ===== Done =====
const customersWhoOrdered = new Set(orderDocs.map((order) => order.customer.email).filter(Boolean)).size
const returnCount = orderDocs.filter((order) => order.returns.length > 0).length
const discountedOrders = orderDocs.filter((order) => order.discount).length
console.log(
  `✅ Created ${users.length} users, ${productDocs.length} products and ${orderDocs.length} orders ` +
    `(from ${customersWhoOrdered} customers with an email, plus walk-ins), ` +
    `${movementDocs.length} stock movements, ${returnCount} returns, ` +
    `${discountDocs.length} discount codes (used on ${discountedOrders} orders), ` +
    `${customerRecords.length} customer records (${leads.length} of them leads with no orders yet, ` +
    `${customerRecords.filter((record) => record.assignedAt).length} handed to somebody by their manager) ` +
    `${weeklyReportDocs.length} weekly reports for ${lastWeekKey} ` +
    `(${weeklyReportDocs.filter((report) => report.review).length} of them reviewed) ` +
    `and ${activityDocs.length} activity log entries.`,
)
console.log(
  `Teams: ${managers.map((m) => `${m.name} (${employees.filter((e) => String(e.manager) === String(m._id)).length})`).join(', ')}`,
)
console.log('Log in with one of these starter accounts:')
console.table(
  starterAccounts.map(({ role, email, password, mustChangePassword, isActive }) => ({
    role,
    email,
    password,
    // Vic is in the list but is NOT a way in: he is a retired `viewer` (Phase 18), seeded
    // deactivated. Printing him without saying so would be an invitation to try a login
    // that is designed to fail.
    note: isActive === false
      ? 'retired role — kept for history, cannot log in'
      : mustChangePassword
        ? 'must choose a new password at first login'
        : '',
  })),
)

await disconnectDB()
