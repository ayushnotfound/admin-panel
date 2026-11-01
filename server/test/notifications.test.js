import { describe, it, before, after, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import request from 'supertest'
import { app, openTestDB, clearTestDB, closeTestDB, createUser, createProduct, loginAs } from './helpers.js'
import Order from '../src/models/Order.js'
import StockMovement from '../src/models/StockMovement.js'
import User from '../src/models/User.js'

// The notification bell (API.md, section 15).
//
// The thing worth testing here is that nothing is STORED: every item is worked out from the
// orders, returns and stock movements that already exist. So each test writes the underlying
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
