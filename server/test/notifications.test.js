import { describe, it, before, after, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import request from 'supertest'
import { app, openTestDB, clearTestDB, closeTestDB, createUser, createProduct, loginAs } from './helpers.js'
import Order from '../src/models/Order.js'
import StockMovement from '../src/models/StockMovement.js'
import User from '../src/models/User.js'
import Customer from '../src/models/Customer.js'
import WeeklyReport from '../src/models/WeeklyReport.js'

// The notification bell (API.md, section 15).
//
// The thing worth testing here is that nothing is STORED: every item is worked out from the
// orders, returns, stock movements and customer records that already exist. So each test writes the underlying
// thing (an order, a return, a movement) and then asks the bell whether it noticed.

before(openTestDB)
beforeEach(clearTestDB)
after(closeTestDB)

const DAY_MS = 24 * 60 * 60 * 1000
const daysAgo = (days) => new Date(Date.now() - days * DAY_MS)

let count = 0

// An order "taken by" someone, at a time we choose.
//
// Backdating goes through `.collection` — the raw MongoDB driver, under Mongoose. Mongoose
// treats `createdAt` as immutable and quietly drops an attempt to change it, which would
// leave these tests passing for the wrong reason (everything looking brand new).
async function createOrder({ by, createdAt, ...fields } = {}) {
  count += 1
  const product = await createProduct({ stock: 10 })
  const order = await Order.create({
    orderNumber: `ORD-${70000 + count}`,
    customer: { name: 'Bell Customer' },
    items: [{ product: product._id, name: product.name, sku: product.sku, priceCents: 500, quantity: 2 }],
    subtotalCents: 1000,
    totalCents: 1000,
    itemCount: 2,
    status: 'delivered',
    createdBy: { id: by._id, name: by.name },
    ...fields,
  })
  if (createdAt) await Order.collection.updateOne({ _id: order._id }, { $set: { createdAt } })
  return order
}

describe('GET /api/notifications', () => {
  it('reports an order someone else took', async () => {
    const me = await createUser({ role: 'manager' })
    const colleague = await createUser({ name: 'Ella Employee', role: 'employee' })
    const order = await createOrder({ by: colleague })

    const agent = await loginAs(me)
    const res = await agent.get('/api/notifications').expect(200)

    assert.equal(res.body.items.length, 1)
    const item = res.body.items[0]
    assert.equal(item.kind, 'order_placed')
    assert.equal(item.orderNumber, order.orderNumber)
    assert.equal(item.customerName, 'Bell Customer')
    assert.equal(item.totalCents, 1000)
    assert.equal(item.actorName, 'Ella Employee')
    // Never looked at the bell before → it counts as unread
    assert.equal(item.unread, true)
    assert.equal(res.body.unread, 1)
    assert.equal(res.body.seenAt, null)
  })

  it("doesn't report your own orders back to you", async () => {
    const me = await createUser({ role: 'manager' })
    await createOrder({ by: me })

    const agent = await loginAs(me)
    const res = await agent.get('/api/notifications').expect(200)

    assert.deepEqual(res.body.items, [])
    assert.equal(res.body.unread, 0)
  })

  it('ignores anything older than the fortnight it looks back over', async () => {
    const me = await createUser({ role: 'manager' })
    const colleague = await createUser({ role: 'employee' })
    await createOrder({ by: colleague, createdAt: daysAgo(20) })

    const agent = await loginAs(me)
    const res = await agent.get('/api/notifications').expect(200)

    assert.deepEqual(res.body.items, [])
  })

  it('reports a return booked by someone else, with what went back', async () => {
    const me = await createUser({ role: 'manager' })
    const colleague = await createUser({ name: 'Mia Manager', role: 'manager' })
    const order = await createOrder({ by: me }) // my own sale…

    // …but somebody else took the return
    const [line] = order.items
    order.returns.push({
      items: [{ product: line.product, name: line.name, sku: line.sku, quantity: 1, refundCents: 500 }],
      reason: 'damaged',
      restocked: false,
      refundCents: 500,
      by: { id: colleague._id, name: colleague.name },
      at: new Date(),
    })
    order.refundedCents = 500
    order.returnedCount = 1
    await order.save()

    const agent = await loginAs(me)
    const res = await agent.get('/api/notifications').expect(200)

    // The order itself was mine, so the only item is the return
    assert.equal(res.body.items.length, 1)
    const item = res.body.items[0]
    assert.equal(item.kind, 'order_returned')
    assert.equal(item.orderNumber, order.orderNumber)
    assert.equal(item.itemCount, 1)
    assert.equal(item.refundCents, 500)
    assert.equal(item.reason, 'damaged')
    assert.equal(item.restocked, false)
    assert.equal(item.actorName, 'Mia Manager')
  })

  it('reports a product that has just dropped to its reorder level', async () => {
    const me = await createUser({ role: 'manager' })
    const product = await createProduct({ stock: 2, reorderLevel: 5 })
    await StockMovement.create({
      product: product._id,
      reason: 'sold',
      change: -3,
      stockAfter: 2,
      by: { id: me._id, name: me.name },
    })

    const agent = await loginAs(me)
    const res = await agent.get('/api/notifications').expect(200)

    assert.equal(res.body.items.length, 1)
    const item = res.body.items[0]
    assert.equal(item.kind, 'low_stock')
    assert.equal(item.sku, product.sku)
    assert.equal(item.stock, 2)
    assert.equal(item.reorderLevel, 5)
  })

  it("says nothing about a product that has been low for ages (it isn't news)", async () => {
    const me = await createUser({ role: 'manager' })
    const product = await createProduct({ stock: 1, reorderLevel: 5 })
    const movement = await StockMovement.create({
      product: product._id,
      reason: 'sold',
      change: -1,
      stockAfter: 1,
      by: { id: me._id, name: me.name },
    })
    await StockMovement.collection.updateOne({ _id: movement._id }, { $set: { createdAt: daysAgo(30) } })

    const agent = await loginAs(me)
    const res = await agent.get('/api/notifications').expect(200)

    assert.deepEqual(res.body.items, [])
  })

  it('leaves a well-stocked product alone', async () => {
    const me = await createUser({ role: 'manager' })
    const product = await createProduct({ stock: 50, reorderLevel: 5 })
    await StockMovement.create({
      product: product._id,
      reason: 'sold',
      change: -2,
      stockAfter: 50,
      by: { id: me._id, name: me.name },
    })

    const agent = await loginAs(me)
    const res = await agent.get('/api/notifications').expect(200)

    assert.deepEqual(res.body.items, [])
  })

  it('sorts everything together, newest first', async () => {
    const me = await createUser({ role: 'manager' })
    const colleague = await createUser({ role: 'employee' })

    await createOrder({ by: colleague, createdAt: daysAgo(5) })
    const product = await createProduct({ stock: 0, reorderLevel: 3 })
    const movement = await StockMovement.create({
      product: product._id,
      reason: 'sold',
      change: -1,
      stockAfter: 0,
      by: { id: colleague._id, name: colleague.name },
    })
    await StockMovement.collection.updateOne({ _id: movement._id }, { $set: { createdAt: daysAgo(1) } })

    const agent = await loginAs(me)
    const res = await agent.get('/api/notifications').expect(200)

    assert.deepEqual(
      res.body.items.map((item) => item.kind),
      ['low_stock', 'order_placed'],
    )
  })

  it('needs a login', async () => {
    await request(app).get('/api/notifications').expect(401)
  })
})

describe('POST /api/notifications/seen', () => {
  it('moves the bookmark, so what was unread stops counting', async () => {
    const me = await createUser({ role: 'manager' })
    const colleague = await createUser({ role: 'employee' })
    await createOrder({ by: colleague })

    const agent = await loginAs(me)
    assert.equal((await agent.get('/api/notifications').expect(200)).body.unread, 1)

    const seen = await agent.post('/api/notifications/seen').expect(200)
    assert.equal(seen.body.unread, 0)
    assert.ok(seen.body.seenAt, 'answers with the moment it saved')

    // The item is still THERE — it just isn't new any more. That's the point of a bell:
    // reading it doesn't throw the news away.
    const after = await agent.get('/api/notifications').expect(200)
    assert.equal(after.body.items.length, 1)
    assert.equal(after.body.items[0].unread, false)
    assert.equal(after.body.unread, 0)

    const saved = await User.findById(me._id)
    assert.ok(saved.notificationsSeenAt, 'the bookmark is on the user')
  })

  it('counts something that happened after the last look as unread again', async () => {
    const me = await createUser({ role: 'manager' })
    const colleague = await createUser({ role: 'employee' })

    const agent = await loginAs(me)
    await agent.post('/api/notifications/seen').expect(200)

    await createOrder({ by: colleague })

    const res = await agent.get('/api/notifications').expect(200)
    assert.equal(res.body.unread, 1)
    assert.equal(res.body.items[0].unread, true)
  })

  it('never leaks the bookmark into the user JSON', async () => {
    const me = await createUser({ role: 'admin' })
    const agent = await loginAs(me)
    await agent.post('/api/notifications/seen').expect(200)

    const res = await agent.get('/api/auth/me').expect(200)
    assert.equal('notificationsSeenAt' in res.body.user, false)
  })
})

// ===== "Somebody gave me a customer" (Phase 23) =====
//
// The fourth kind, and the one that stretches the "nothing is stored" rule furthest: there is
// no event to read, so the bell works it out from the two fields the RECORD keeps (`assignedBy`
// and `assignedAt`). Hand the customer on again and those are overwritten — which is right,
// because the old hand-over has stopped being true.
describe('GET /api/notifications: a customer handed to me (Phase 23)', () => {
  // A record owned by `owner`, handed over by `by` at a time we choose
  const handOver = ({ owner, by, assignedAt = new Date(), ...fields }) =>
    Customer.create({
      name: 'Priya Shah',
      email: `priya${++count}@example.com`,
      owner: owner._id,
      assignedBy: by && { id: by._id, name: by.name },
      assignedAt,
      createdBy: { id: by?._id ?? owner._id, name: by?.name ?? owner.name },
      ...fields,
    })

  it('tells me when a manager hands me a lead, and calls them a lead', async () => {
    const max = await createUser({ role: 'manager', name: 'Max Manager' })
    const me = await createUser({ role: 'employee', name: 'Ella Employee', manager: max._id })
    const record = await handOver({ owner: me, by: max, name: 'Priya Shah' })

    const agent = await loginAs(me)
    const res = await agent.get('/api/notifications').expect(200)

    assert.equal(res.body.items.length, 1)
    assert.deepEqual(
      { ...res.body.items[0], id: 'checked below', at: 'checked below' },
      {
        id: 'checked below',
        at: 'checked below',
        kind: 'customer_assigned',
        customerId: String(record._id),
        email: record.email,
        name: 'Priya Shah',
        status: 'lead', // they haven't ordered, so they are a lead — worked out, never stored
        actorName: 'Max Manager',
        unread: true,
      },
    )
    // The time is part of the id, so being handed the same person twice is two pieces of news
    assert.match(res.body.items[0].id, new RegExp(`^customer-assigned-${record._id}-\\d+$`))
  })

  it('calls them a customer once they have ordered something', async () => {
    const max = await createUser({ role: 'manager', name: 'Max Manager' })
    const me = await createUser({ role: 'employee', manager: max._id })
    const record = await handOver({ owner: me, by: max })
    await createOrder({ by: max, customer: { name: 'Priya Shah', email: record.email } })

    const agent = await loginAs(me)
    const res = await agent.get('/api/notifications').expect(200)

    const assigned = res.body.items.find((item) => item.kind === 'customer_assigned')
    assert.equal(assigned.status, 'customer')
  })

  it('leaves out the ones I handed to myself, and other people\'s customers', async () => {
    const max = await createUser({ role: 'manager', name: 'Max Manager' })
    const me = await createUser({ role: 'employee', manager: max._id })
    const colleague = await createUser({ role: 'employee', name: 'Sam Seller', manager: max._id })

    await handOver({ owner: me, by: me }) // I moved it myself — I was there
    await handOver({ owner: colleague, by: max }) // not mine at all
    await Customer.create({
      name: 'Nobody Handed This Over',
      email: 'written@example.com',
      owner: me._id,
      createdBy: { id: me._id, name: me.name },
    }) // mine, but written down rather than handed over: no assignedAt, so no item

    const agent = await loginAs(me)
    const res = await agent.get('/api/notifications').expect(200)
    assert.deepEqual(res.body.items, [])
  })

  it('forgets a hand-over older than the window', async () => {
    const max = await createUser({ role: 'manager', name: 'Max Manager' })
    const me = await createUser({ role: 'employee', manager: max._id })
    await handOver({ owner: me, by: max, assignedAt: daysAgo(20) })

    const agent = await loginAs(me)
    assert.deepEqual((await agent.get('/api/notifications').expect(200)).body.items, [])
  })

  it('counts as read once the bell has been opened', async () => {
    const max = await createUser({ role: 'manager', name: 'Max Manager' })
    const me = await createUser({ role: 'employee', manager: max._id })
    await handOver({ owner: me, by: max, assignedAt: daysAgo(1) })

    const agent = await loginAs(me)
    await agent.post('/api/notifications/seen').expect(200)

    const res = await agent.get('/api/notifications').expect(200)
    assert.equal(res.body.unread, 0)
    assert.equal(res.body.items[0].unread, false) // still listed — only the marker goes
  })
})

// ----- "Somebody's week is waiting for me", and "my week has been read" (Phase 25) -----
// Both kinds are worked out from the submitted report itself: there is no event row anywhere,
// exactly like being handed a customer above.
describe('the weekly report kinds', () => {
  // A submitted report, written at a time we choose (backdated through `.collection`, because
  // Mongoose treats createdAt as immutable)
  async function submit({ by, week = '2026-W44', createdAt, review }) {
    const report = await WeeklyReport.create({
      week,
      author: { id: by._id, name: by.name },
      highlights: 'Sold three laptops',
      ...(review ? { review } : {}),
    })
    if (createdAt) await WeeklyReport.collection.updateOne({ _id: report._id }, { $set: { createdAt } })
    return report
  }

  it('tells a manager that their employee’s week is waiting for a reply', async () => {
    const max = await createUser({ role: 'manager', name: 'Max Manager' })
    const ella = await createUser({ role: 'employee', name: 'Ella Employee', manager: max._id })
    const report = await submit({ by: ella, createdAt: daysAgo(1) })

    const res = await (await loginAs(max)).get('/api/notifications').expect(200)

    assert.equal(res.body.items.length, 1)
    assert.deepEqual(
      { ...res.body.items[0], at: 'checked below' },
      {
        id: `report-submitted-${report._id}`,
        at: 'checked below',
        kind: 'report_submitted',
        reportId: String(report._id),
        week: '2026-W44',
        actorName: 'Ella Employee',
        unread: true,
      },
    )
  })

  it('stops mentioning it once it has been reviewed', async () => {
    const max = await createUser({ role: 'manager', name: 'Max Manager' })
    const ella = await createUser({ role: 'employee', name: 'Ella Employee', manager: max._id })
    await submit({ by: ella, createdAt: daysAgo(1), review: { by: { id: max._id, name: max.name }, comment: 'Good', at: daysAgo(1) } })

    // A STATE, not an event: what is news is what is still waiting, so a report that has been
    // dealt with simply stops being listed (the same shape as `low_stock`).
    const res = await (await loginAs(max)).get('/api/notifications').expect(200)
    assert.deepEqual(res.body.items.filter((item) => item.kind === 'report_submitted'), [])
  })

  it('leaves out my own week, and another team’s', async () => {
    const max = await createUser({ role: 'manager', name: 'Max Manager' })
    const other = await createUser({ role: 'manager', name: 'Other Manager' })
    const theirs = await createUser({ role: 'employee', name: 'Not My Team', manager: other._id })

    await submit({ by: max, createdAt: daysAgo(1) }) // my own: not mine to review
    await submit({ by: theirs, createdAt: daysAgo(1) }) // another team's

    const res = await (await loginAs(max)).get('/api/notifications').expect(200)
    assert.deepEqual(res.body.items, [])
  })

  it('an employee is never asked to review anybody', async () => {
    const max = await createUser({ role: 'manager', name: 'Max Manager' })
    const ella = await createUser({ role: 'employee', name: 'Ella Employee', manager: max._id })
    const sam = await createUser({ role: 'employee', name: 'Sam Shopfloor', manager: max._id })
    await submit({ by: sam, createdAt: daysAgo(1) })

    // `review_reports` is the permission for the page this item links to, and an employee
    // hasn't got it — so the question is never even asked for them.
    const res = await (await loginAs(ella)).get('/api/notifications').expect(200)
    assert.deepEqual(res.body.items, [])
  })

  it('tells the author that their week has been read, and what was said', async () => {
    const max = await createUser({ role: 'manager', name: 'Max Manager' })
    const ella = await createUser({ role: 'employee', name: 'Ella Employee', manager: max._id })
    const report = await submit({
      by: ella,
      createdAt: daysAgo(2),
      review: { by: { id: max._id, name: max.name }, comment: 'Good week — thanks', at: daysAgo(1) },
    })

    const res = await (await loginAs(ella)).get('/api/notifications').expect(200)

    const item = res.body.items.find((entry) => entry.kind === 'report_reviewed')
    assert.equal(item.reportId, String(report._id))
    assert.equal(item.week, '2026-W44')
    assert.equal(item.comment, 'Good week — thanks')
    assert.equal(item.actorName, 'Max Manager')
    assert.equal(item.unread, true)
  })

  it('forgets a review older than the window', async () => {
    const max = await createUser({ role: 'manager', name: 'Max Manager' })
    const ella = await createUser({ role: 'employee', name: 'Ella Employee', manager: max._id })
    await submit({
      by: ella,
      createdAt: daysAgo(30),
      review: { by: { id: max._id, name: max.name }, comment: 'Old news', at: daysAgo(20) },
    })

    assert.deepEqual((await (await loginAs(ella)).get('/api/notifications').expect(200)).body.items, [])
  })
})
