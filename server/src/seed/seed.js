import mongoose from 'mongoose'
import { env } from '../config/env.js'
import { connectDB, disconnectDB } from '../config/db.js'
import User from '../models/User.js'
import Product from '../models/Product.js'
import Order, { formatOrderNumber } from '../models/Order.js'
import Counter from '../models/Counter.js'
import Activity from '../models/Activity.js'
import { hashPassword, generateTemporaryPassword } from '../utils/passwords.js'
import { starterAccounts, extraStaff, products, firstNames, lastNames } from './data.js'

// Fills the DEVELOPMENT database with starter data, so you can log in and see real numbers right away.
//   npm run seed
// ⚠️ It first DELETES all users, products, orders and the activity log — think of it as "reset to factory settings".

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
await Promise.all([User.init(), Product.init(), Order.init()])
await Promise.all([
  User.deleteMany({}),
  Product.deleteMany({}),
  Order.deleteMany({}),
  Counter.deleteMany({}),
  Activity.deleteMany({}),
])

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

// ===== 2. Products =====
// Added to the catalogue just under a year ago, before the first orders (the activity log shows this)
const productDocs = await Product.insertMany(
  products.map(([name, sku, category, priceCents, stock, isActive]) => ({
    name,
    sku,
    category,
    priceCents,
    stock,
    isActive,
    createdAt: daysAgo(360),
  })),
)
const sellable = productDocs.filter((product) => product.isActive)

// ===== 3. Customers =====
// A fixed group of people who shop here. Picking from a group (instead of a brand-new name for
// every order) means people come back, so the Customers page has regulars with many orders.
const CUSTOMER_COUNT = 120
const customers = []
const usedNames = new Set()
while (customers.length < CUSTOMER_COUNT) {
  const first = pick(firstNames)
  const last = pick(lastNames)
  if (usedNames.has(`${first} ${last}`)) continue // everyone gets a different name
  usedNames.add(`${first} ${last}`)
  customers.push({
    name: `${first} ${last}`,
    // About 15% are walk-in shoppers who never give an email: they aren't on the Customers page
    email: random() < 0.85 ? `${first}.${last}@example.com`.toLowerCase() : '',
    phone: random() < 0.5 ? `+1 555 ${randomInt(1000, 9999)}` : '',
  })
}
// The first 15 are regulars: almost a third of all orders come from them
const regulars = customers.slice(0, 15)
const pickCustomer = () => (random() < 0.3 ? pick(regulars) : pick(customers))

// ===== 4. Orders =====
// Who takes orders: active employees and managers
const sellers = users.filter((user) => user.isActive && ['employee', 'manager'].includes(user.role) && !user.mustChangePassword)

// The status an order of this age would most likely have by now, plus when each step happened
function lifeCycle(createdAt) {
  const ageDays = (now - createdAt.getTime()) / DAY
  const roll = random()
  const steps = ['pending']

  if (roll < 0.06 && ageDays > 1) {
    steps.push('cancelled') // about 6% get cancelled
  } else if (ageDays > 12) {
    steps.push('paid', 'shipped', 'delivered')
  } else if (ageDays > 5) {
    steps.push('paid', 'shipped', ...(roll < 0.5 ? ['delivered'] : []))
  } else if (ageDays > 1) {
    steps.push('paid', ...(roll < 0.5 ? ['shipped'] : []))
  } else if (roll < 0.4) {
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

const orderDocs = []
for (let monthsBack = 11; monthsBack >= 0; monthsBack--) {
  const start = new Date(new Date(now).getFullYear(), new Date(now).getMonth() - monthsBack, 1).getTime()
  const end = Math.min(new Date(new Date(now).getFullYear(), new Date(now).getMonth() - monthsBack + 1, 1).getTime(), now)

  // The shop grows: ~25 orders a month a year ago, ~70 now (this month: only the days so far)
  const fullMonth = 25 + (11 - monthsBack) * 4 + randomInt(-4, 6)
  const count = Math.round(fullMonth * ((end - start) / (30 * DAY)))

  for (let n = 0; n < count; n++) {
    const createdAt = new Date(start + random() * (end - start))
    const seller = pick(sellers)
    const by = { id: seller._id, name: seller.name }

    // 1–3 different products, mostly 1–2 of each
    const lines = []
    for (const product of [...sellable].sort(() => random() - 0.5).slice(0, pick([1, 1, 1, 2, 2, 3]))) {
      const quantity = product.priceCents < 3000 ? randomInt(1, 4) : pick([1, 1, 1, 2])
      lines.push({ product: product._id, name: product.name, sku: product.sku, priceCents: product.priceCents, quantity })
    }

    const steps = lifeCycle(createdAt)

    orderDocs.push({
      customer: { ...pickCustomer() }, // a copy: each order keeps its own, like a receipt
      items: lines,
      totalCents: lines.reduce((sum, line) => sum + line.priceCents * line.quantity, 0),
      itemCount: lines.reduce((sum, line) => sum + line.quantity, 0),
      status: steps.at(-1).status,
      createdBy: by,
      history: steps.map((step) => ({ ...step, by })),
      createdAt,
      updatedAt: steps.at(-1).at,
    })
  }
}

// Number the orders in date order: the oldest is ORD-01001
orderDocs.sort((a, b) => a.createdAt - b.createdAt)
orderDocs.forEach((order, index) => {
  order.orderNumber = formatOrderNumber(index + 1)
})
const orders = await Order.insertMany(orderDocs)
// ...and tell the counter where we stopped, so the next real order continues from there
await Counter.create({ _id: 'order', seq: orderDocs.length })

// ===== 5. Activity log =====
// The entries the API would have written if all of the above had been done by hand
// (same shapes as utils/activity.js writes — see API.md, section 11).
const person = (user) => ({ id: user._id, name: user.name })
const copyOf = (someone) => ({ id: someone.id, name: someone.name }) // a plain copy of an order's { id, name }
const ava = users.find((user) => user.email === 'admin@demo.com')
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
      { field: 'stock', from: null, to: product.stock },
    ],
    createdAt: product.createdAt,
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

// ===== Done =====
const customersWhoOrdered = new Set(orderDocs.map((order) => order.customer.email).filter(Boolean)).size
console.log(
  `✅ Created ${users.length} users, ${productDocs.length} products and ${orderDocs.length} orders ` +
    `(from ${customersWhoOrdered} customers with an email, plus walk-ins), and ${activityDocs.length} activity log entries.`,
)
console.log('Log in with one of these starter accounts:')
console.table(
  starterAccounts.map(({ role, email, password, mustChangePassword }) => ({
    role,
    email,
    password,
    note: mustChangePassword ? 'must choose a new password at first login' : '',
  })),
)

await disconnectDB()
