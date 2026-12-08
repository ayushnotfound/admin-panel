import { describe, it, before, after, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { openTestDB, clearTestDB, closeTestDB, createUser, createProduct, loginAs } from './helpers.js'
import Order from '../src/models/Order.js'
import Customer from '../src/models/Customer.js'
import User from '../src/models/User.js'

// WHO SEES WHAT (Phase 24, `utils/scope.js`, API.md sections 8, 9 and 13).
//
// The arithmetic of every screen is tested elsewhere — `reports.test.js`, `weekly.test.js`,
// `dashboard.test.js`, `orders.test.js` — and all of those log in as an admin so the scope
// stays out of the way of the subject. This file is the other half: the same screens asked by
// the three kinds of person, where the only thing being checked is WHOSE rows came back.
//
// Two questions live in `utils/scope.js`, and most of the surprises below come from the
// difference between them:
//
//   "whose WORK was this?"     — the numbers (dashboard, reports). An order counts for exactly
//                                one person: whoever took it.
//   "whose BUSINESS is this?"  — the Orders list and one order by its id. An order is also
//                                yours when it belongs to a customer YOU look after, even if a
//                                colleague served them that day.

before(openTestDB)
beforeEach(clearTestDB)
after(closeTestDB)

const DAY = 24 * 60 * 60 * 1000
const daysAgo = (days) => new Date(Date.now() - days * DAY)

// The shop every test below works in: one admin, two managers, and an employee each.
//   Max Manager   → Ella Employee, Sam Shopfloor
//   Other Manager → Not My Team
async function makeShop() {
  const admin = await createUser({ role: 'admin', name: 'Ava Admin' })
  const max = await createUser({ role: 'manager', name: 'Max Manager' })
  const ella = await createUser({ role: 'employee', name: 'Ella Employee', manager: max._id })
  const sam = await createUser({ role: 'employee', name: 'Sam Shopfloor', manager: max._id })
  const other = await createUser({ role: 'manager', name: 'Other Manager' })
  const theirs = await createUser({ role: 'employee', name: 'Not My Team', manager: other._id })
  return { admin, max, ella, sam, other, theirs }
}

let orderCount = 0
// One order, written straight to the database: `by` is the person who took it (that is what a
// scope filters on) and `email` is the customer's (that is what an owned record joins to).
function makeOrder({ by, email = '', name = 'Scope Customer', totalCents = 1000, status = 'delivered', createdAt = daysAgo(2) }) {
  orderCount += 1
  return {
    orderNumber: `ORD-${60000 + orderCount}`,
    customer: { name, email },
    items: [{ product: '6710c0ffee0000000000c001', name: 'Thing', sku: 'THING', priceCents: totalCents, quantity: 1 }],
    subtotalCents: totalCents,
    totalCents,
    itemCount: 1,
    status,
    paymentMethod: 'card',
    createdBy: { id: by._id, name: by.name },
    createdAt,
  }
}

// A customer record with an owner — the second half of "is this order mine?"
const ownedRecord = (email, owner, name = 'Scope Customer') =>
  Customer.create({ name, email, owner: owner._id, createdBy: { id: owner._id, name: owner.name } })

// ----- The Orders list -----
describe('GET /api/orders — whose orders are on the page', () => {
  it('an employee sees the orders they took, and says so in `scope`', async () => {
    const { ella, sam } = await makeShop()
    await Order.create([
      makeOrder({ by: ella, totalCents: 1000 }),
      makeOrder({ by: ella, totalCents: 2000 }),
      makeOrder({ by: sam, totalCents: 3000 }), // a colleague's, for a customer nobody owns
    ])

    const res = await (await loginAs(ella)).get('/api/orders').expect(200)

    assert.equal(res.body.scope, 'own')
    assert.equal(res.body.total, 2) // the TOTAL is scoped too, not just the page
    assert.deepEqual(res.body.items.map((order) => order.totalCents).sort(), [1000, 2000])
  })

  it('…plus her own customers’ orders, whoever was behind the till that day', async () => {
    const { ella, sam } = await makeShop()
    await ownedRecord('priya@example.com', ella, 'Priya Shah')
    await Order.create([
      makeOrder({ by: ella, totalCents: 1000 }),
      // Sam served Ella's customer while she was off. It is still her customer, and she is the
      // one who will be asked about it — so it belongs on her page.
      makeOrder({ by: sam, email: 'priya@example.com', name: 'Priya Shah', totalCents: 5000 }),
      makeOrder({ by: sam, email: 'nobody@example.com', totalCents: 9000 }), // nobody's customer
    ])

    const res = await (await loginAs(ella)).get('/api/orders').expect(200)
    assert.deepEqual(res.body.items.map((order) => order.totalCents).sort(), [1000, 5000])
  })

  it('a manager sees their team’s, an admin sees the shop’s', async () => {
    const { admin, max, ella, theirs } = await makeShop()
    await Order.create([
      makeOrder({ by: max, totalCents: 1000 }), // a manager's own work is their team's
      makeOrder({ by: ella, totalCents: 2000 }),
      makeOrder({ by: theirs, totalCents: 4000 }), // the other team's
    ])

    const forMax = await (await loginAs(max)).get('/api/orders').expect(200)
    assert.equal(forMax.body.scope, 'team')
    assert.deepEqual(forMax.body.items.map((order) => order.totalCents).sort(), [1000, 2000])

    const forAdmin = await (await loginAs(admin)).get('/api/orders').expect(200)
    assert.equal(forAdmin.body.scope, 'shop')
    assert.equal(forAdmin.body.total, 3)
  })

  it('no search term and no page size can reach past the scope', async () => {
    const { ella, theirs } = await makeShop()
    await Order.create([
      makeOrder({ by: ella, name: 'Her Customer' }),
      makeOrder({ by: theirs, name: 'Wanted Customer', email: 'wanted@example.com' }),
    ])
    const asElla = await loginAs(ella)

    // Searching for the other team's order by name, by email and by its number: all empty.
    // (The scope is a filter the DATABASE applies, and the search is a second filter beside
    // it — `$and` of two `$or`s — so one can never replace the other.)
    assert.equal((await asElla.get('/api/orders?search=Wanted').expect(200)).body.total, 0)
    assert.equal((await asElla.get('/api/orders?search=wanted@example.com').expect(200)).body.total, 0)
    assert.equal((await asElla.get('/api/orders?customerEmail=wanted@example.com').expect(200)).body.total, 0)
    assert.equal((await asElla.get('/api/orders?limit=100').expect(200)).body.total, 1)
  })

  it('an order moves with the person: it is their manager’s NOW, not the one they had then', async () => {
    const { max, ella, other } = await makeShop()
    await Order.create(makeOrder({ by: ella }))

    assert.equal((await (await loginAs(max)).get('/api/orders').expect(200)).body.total, 1)

    // Ella changes team. The order itself is not touched — who took it is a receipt, while who
    // they report to is a current fact (the Phase 19 argument, kept in Phase 21 and here).
    await User.findByIdAndUpdate(ella._id, { manager: other._id })

    assert.equal((await (await loginAs(max)).get('/api/orders').expect(200)).body.total, 0)
    assert.equal((await (await loginAs(other)).get('/api/orders').expect(200)).body.total, 1)
  })
})

// ----- One order, by its id -----
describe('one order out of your scope', () => {
  it('is a 404 with the very same message as an id that never existed', async () => {
    const { ella, theirs } = await makeShop()
    const [order] = await Order.create([makeOrder({ by: theirs })])
    const asElla = await loginAs(ella)

    const hidden = await asElla.get(`/api/orders/${order._id}`).expect(404)
    const unknown = await asElla.get('/api/orders/6710c0ffee0000000000dead').expect(404)
    // Word for word the same. A 403 would confirm the order exists, and "is there an order with
    // this id?" is not a question another team's employee should be able to ask.
    assert.equal(hidden.body.message, 'Order not found')
    assert.equal(hidden.body.message, unknown.body.message)
  })

  it('is shut behind every door, not just the reading one', async () => {
    const { max, ella, other, theirs } = await makeShop()
    const [order] = await Order.create([makeOrder({ by: theirs, status: 'delivered' })])
    const asElla = await loginAs(ella)

    await asElla.get(`/api/orders/${order._id}`).expect(404)
    await asElla.patch(`/api/orders/${order._id}`).send({ notes: 'Mine now' }).expect(404)
    await asElla.patch(`/api/orders/${order._id}/status`).send({ status: 'paid' }).expect(404)

    // Returns need `manage_returns`, which an employee hasn't got — a 403 would come first and
    // tell us nothing about the scope. So the asker here is Max: a manager with the permission,
    // but of the wrong team.
    const asMax = await loginAs(max)
    await asMax.post(`/api/orders/${order._id}/returns`).send({ items: [{ productId: '6710c0ffee0000000000c001', quantity: 1 }], reason: 'damaged', restock: false }).expect(404)

    // ...and their own manager reaches it perfectly well
    await (await loginAs(other)).get(`/api/orders/${order._id}`).expect(200)
  })

  it('an owned customer’s order can be worked on, not just read', async () => {
    const { ella, sam } = await makeShop()
    await ownedRecord('priya@example.com', ella, 'Priya Shah')
    const [order] = await Order.create([makeOrder({ by: sam, email: 'priya@example.com', name: 'Priya Shah', status: 'pending' })])

    const asElla = await loginAs(ella)
    await asElla.get(`/api/orders/${order._id}`).expect(200)
    await asElla.patch(`/api/orders/${order._id}`).send({ trackingNumber: 'FP1' }).expect(200)
    await asElla.patch(`/api/orders/${order._id}/status`).send({ status: 'paid' }).expect(200)
  })
})

// ----- The dashboard and the reports, narrowed to one person -----
describe('?person= — one person’s numbers', () => {
  // The dashboard's stat cards are about THIS MONTH so far, so these orders are dated today
  // rather than "a couple of days ago" — on the 1st of a month that would be last month's.
  const today = { createdAt: new Date() }

  it('is ignored for an employee: their own world is one person already', async () => {
    const { max, ella } = await makeShop()
    await Order.create([makeOrder({ by: ella, totalCents: 1000, ...today }), makeOrder({ by: max, totalCents: 9000, ...today })])

    // Asking about her manager is not refused — there is nothing to refuse. She gets her own
    // numbers, and `person` says whose they are.
    const res = await (await loginAs(ella)).get(`/api/dashboard?person=${max._id}`).expect(200)
    assert.equal(res.body.scope, 'own')
    assert.equal(res.body.person.name, 'Ella Employee')
    assert.equal(res.body.stats.revenueCents.value, 1000)
  })

  it('a manager may ask about somebody on their team, and the whole-team cards go away', async () => {
    const { max, ella } = await makeShop()
    await Order.create([makeOrder({ by: ella, totalCents: 1000, ...today }), makeOrder({ by: max, totalCents: 9000, ...today })])

    const asMax = await loginAs(max)
    const whole = await asMax.get('/api/dashboard').expect(200)
    assert.equal(whole.body.person, null)
    assert.equal(whole.body.stats.revenueCents.value, 10000)
    assert.equal(whole.body.team.length, 3)

    const hers = await asMax.get(`/api/dashboard?person=${ella._id}`).expect(200)
    assert.equal(hers.body.scope, 'team') // still a manager — narrowing doesn't demote anybody
    assert.equal(hers.body.person.name, 'Ella Employee')
    assert.equal(hers.body.stats.revenueCents.value, 1000)
    // A team table of one row, and a "3 people including you" card, would both answer a
    // question nobody asked — so neither is sent, and what isn't sent isn't drawn.
    assert.equal(hers.body.team, undefined)
    assert.equal(hers.body.stats.teamSize, undefined)
  })

  it('somebody on another team is a 404, not a 403 — on the dashboard and on the reports', async () => {
    const { max, theirs } = await makeShop()
    const asMax = await loginAs(max)

    const dash = await asMax.get(`/api/dashboard?person=${theirs._id}`).expect(404)
    assert.equal(dash.body.message, 'Person not found')
    await asMax.get(`/api/reports?person=${theirs._id}`).expect(404)
    await asMax.get(`/api/reports/weekly?person=${theirs._id}`).expect(404)
    // ...and an id that is nobody at all answers exactly the same
    const nobody = await asMax.get('/api/dashboard?person=6710c0ffee0000000000dead').expect(404)
    assert.equal(nobody.body.message, dash.body.message)
    // A person id has to look like one in the first place
    await asMax.get('/api/dashboard?person=not-an-id').expect(400)
  })

  it('an admin may ask about anybody, and keeps the shop’s own cards for the shop', async () => {
    const { admin, theirs } = await makeShop()
    await Order.create([makeOrder({ by: theirs, totalCents: 4000, ...today }), makeOrder({ by: admin, totalCents: 1000, ...today })])

    const asAdmin = await loginAs(admin)
    const shop = await asAdmin.get('/api/dashboard').expect(200)
    assert.equal(shop.body.stats.revenueCents.value, 5000)
    assert.equal(shop.body.stats.users.value, 6)

    const one = await asAdmin.get(`/api/dashboard?person=${theirs._id}`).expect(200)
    assert.equal(one.body.scope, 'shop')
    assert.equal(one.body.person.name, 'Not My Team')
    assert.equal(one.body.stats.revenueCents.value, 4000)
    assert.equal(one.body.stats.users, undefined) // "how many accounts are there" isn't about one person
  })
})

// ----- Reports -----
describe('GET /api/reports — whose numbers are in the report', () => {
  it('covers your own scope, and nobody else’s', async () => {
    const { admin, max, ella, theirs } = await makeShop()
    await Order.create([
      makeOrder({ by: ella, totalCents: 1000 }),
      makeOrder({ by: max, totalCents: 2000 }),
      makeOrder({ by: theirs, totalCents: 4000 }),
    ])

    const hers = await (await loginAs(ella)).get('/api/reports').expect(200)
    assert.equal(hers.body.scope, 'own')
    assert.equal(hers.body.summary.revenueCents, 1000)

    const team = await (await loginAs(max)).get('/api/reports').expect(200)
    assert.equal(team.body.scope, 'team')
    assert.equal(team.body.summary.revenueCents, 3000)

    const shop = await (await loginAs(admin)).get('/api/reports').expect(200)
    assert.equal(shop.body.scope, 'shop')
    assert.equal(shop.body.summary.revenueCents, 7000)
  })

  it('one person’s report leaves the staff table out — a one-row table is not a table', async () => {
    const { max, ella } = await makeShop()
    await Order.create([makeOrder({ by: ella, totalCents: 1000 }), makeOrder({ by: max, totalCents: 2000 })])

    const asMax = await loginAs(max)
    const team = await asMax.get('/api/reports').expect(200)
    assert.deepEqual(team.body.byStaff.map((row) => row.name), ['Max Manager', 'Ella Employee'])

    const hers = await asMax.get(`/api/reports?person=${ella._id}`).expect(200)
    assert.equal(hers.body.person.name, 'Ella Employee')
    assert.equal(hers.body.summary.revenueCents, 1000)
    assert.equal(hers.body.byStaff, undefined)
    // An employee's own report is one person's by definition, so it has no staff table either
    const own = await (await loginAs(ella)).get('/api/reports').expect(200)
    assert.equal(own.body.byStaff, undefined)
  })

  it('only the shop’s report has a row per team, and a team is who reports to whom now', async () => {
    const { admin, max, ella, other, theirs } = await makeShop()
    await Order.create([
      makeOrder({ by: ella, totalCents: 1000 }),
      makeOrder({ by: max, totalCents: 2000 }), // the manager's own sale lands in their own team
      makeOrder({ by: theirs, totalCents: 4000 }),
    ])

    const shop = await (await loginAs(admin)).get('/api/reports').expect(200)
    assert.deepEqual(
      shop.body.byManager.map((row) => [row.name, row.revenueCents]),
      [
        ['Other Manager', 4000],
        ['Max Manager', 3000],
      ],
    )

    // Move Ella across, and her past orders move with her — the same rule as everywhere else
    await User.findByIdAndUpdate(ella._id, { manager: other._id })
    const after = await (await loginAs(admin)).get('/api/reports').expect(200)
    assert.deepEqual(
      after.body.byManager.map((row) => [row.name, row.revenueCents]),
      [
        ['Other Manager', 5000],
        ['Max Manager', 2000],
      ],
    )

    // A manager's view IS one team, and an employee's one person, so neither gets the table
    assert.equal((await (await loginAs(max)).get('/api/reports').expect(200)).body.byManager, undefined)
    assert.equal((await (await loginAs(ella)).get('/api/reports').expect(200)).body.byManager, undefined)
  })

  it('the weekly report is scoped and narrowed the same way', async () => {
    const { max, ella } = await makeShop()
    // Yesterday is in this week unless today is Monday, so pin the orders to a week we name
    const monday = new Date('2026-10-26T12:00:00.000Z') // 2026-W44
    await Order.create([
      makeOrder({ by: ella, totalCents: 1000, createdAt: monday }),
      makeOrder({ by: max, totalCents: 2000, createdAt: monday }),
    ])

    const asMax = await loginAs(max)
    const team = await asMax.get('/api/reports/weekly?week=2026-W44').expect(200)
    assert.equal(team.body.scope, 'team')
    assert.equal(team.body.summary.revenueCents, 3000)
    assert.deepEqual(team.body.byStaff.map((row) => row.name), ['Max Manager', 'Ella Employee'])

    const hers = await asMax.get(`/api/reports/weekly?week=2026-W44&person=${ella._id}`).expect(200)
    assert.equal(hers.body.person.name, 'Ella Employee')
    assert.equal(hers.body.summary.revenueCents, 1000)
    assert.equal(hers.body.byStaff, undefined)
  })
})

// ----- The CSV files -----
describe('the CSV downloads follow the same scope', () => {
  // Without the BOM and the trailing newline, one line per row
  const csvLines = (text) => text.replace(/^﻿/, '').trim().split('\r\n')

  it('a file can never hold more than the page it mirrors', async () => {
    const { max, ella, theirs } = await makeShop()
    await createProduct({ name: 'Shelf Thing', stock: 3 })
    await Order.create([
      makeOrder({ by: ella, email: 'hers@example.com', name: 'Her Customer' }),
      makeOrder({ by: theirs, email: 'wanted@example.com', name: 'Wanted Customer' }),
    ])

    const asMax = await loginAs(max)
    const orders = csvLines((await asMax.get('/api/reports/orders.csv').expect(200)).text)
    assert.equal(orders.length, 2) // the header, plus Ella's one order
    assert.match(orders[1], /Her Customer/)

    const customers = csvLines((await asMax.get('/api/reports/customers.csv').expect(200)).text)
    assert.equal(customers.length, 2) // the other team's customer isn't in his address book
    assert.match(customers[1], /Her Customer/)

    // Products are the SHOP's shelves, not anybody's work, so that file is not scoped —
    // the same decision as the dashboard's "running low" card.
    const products = csvLines((await asMax.get('/api/reports/products.csv').expect(200)).text)
    assert.equal(products.length, 2)
  })

  it('the weekly file is the weekly report, for the same people', async () => {
    const { max, ella, theirs } = await makeShop()
    const monday = new Date('2026-10-26T12:00:00.000Z') // 2026-W44
    await Order.create([
      makeOrder({ by: ella, totalCents: 1000, createdAt: monday }),
      makeOrder({ by: theirs, totalCents: 4000, createdAt: monday }),
    ])

    const asMax = await loginAs(max)
    const rows = csvLines((await asMax.get('/api/reports/weekly.csv?week=2026-W44').expect(200)).text)
    assert.equal(rows.length, 8) // a header and seven days, whatever happened
    assert.match(rows[1], /^2026-10-26,Mon,1,1,10\.00$/) // his team's Monday, not the shop's

    const hers = csvLines((await asMax.get(`/api/reports/weekly.csv?week=2026-W44&person=${ella._id}`).expect(200)).text)
    assert.match(hers[1], /^2026-10-26,Mon,1,1,10\.00$/)
  })
})
