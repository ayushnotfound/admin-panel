import { describe, it, before, after, beforeEach, mock } from 'node:test'
import assert from 'node:assert/strict'
import { openTestDB, clearTestDB, closeTestDB, createUser, loginAs } from './helpers.js'
import Product from '../src/models/Product.js'
import Order from '../src/models/Order.js'
import Activity from '../src/models/Activity.js'
import StockMovement from '../src/models/StockMovement.js'

// Returns and refunds (API.md, section 8).
// The rules worth testing: only delivered orders, never more than was bought, the refund
// comes from the ORDER's prices, and the items only go back on the shelf when asked.

before(openTestDB)
beforeEach(clearTestDB)
after(closeTestDB)

const customer = { name: 'Sam Shopper', email: 'sam@example.com' }

// A delivered order of 2 × $25 mouse + 1 × $8 cable, made through the real endpoints,
// so its stock movements add up (helpers.createProduct writes straight to the database).
async function deliveredOrder(agent, { mouseQty = 2, cableQty = 1 } = {}) {
  const mouse = (
    await agent.post('/api/products').send({ name: 'Mouse', sku: `MS-${Date.now()}`, category: 'Acc', priceCents: 2500, stock: 10 }).expect(201)
  ).body.product
  const cable = (
    await agent.post('/api/products').send({ name: 'Cable', sku: `CB-${Date.now()}`, category: 'Acc', priceCents: 800, stock: 10 }).expect(201)
  ).body.product

  const created = await agent
    .post('/api/orders')
    .send({
      customer,
      items: [
        { productId: mouse.id, quantity: mouseQty },
        { productId: cable.id, quantity: cableQty },
      ],
    })
    .expect(201)

  let order = created.body.order
  for (const status of ['paid', 'shipped', 'delivered']) {
    order = (await agent.patch(`/api/orders/${order.id}/status`).send({ status }).expect(200)).body.order
  }
  return { order, mouse, cable }
}

const stockOf = async (product) => (await Product.findById(product.id)).stock

describe('POST /api/orders/:id/returns', () => {
  it('refunds part of an order, puts the items back and marks the return as partial', async () => {
    const agent = await loginAs(await createUser({ role: 'manager', name: 'Max Manager' }))
    const { order, mouse } = await deliveredOrder(agent)
    const stockBefore = await stockOf(mouse)

    const res = await agent
      .post(`/api/orders/${order.id}/returns`)
      .send({ items: [{ productId: mouse.id, quantity: 1 }], reason: 'not_needed', note: 'Changed their mind', restock: true })
      .expect(201)

    const updated = res.body.order
    assert.equal(updated.refundedCents, 2500) // one mouse, at the price on the order
    assert.equal(updated.returnedCount, 1)
    assert.equal(updated.returnState, 'partial') // 1 of 3 items back
    assert.equal(updated.status, 'delivered') // the status doesn't change

    // The return itself, as a line on the order
    assert.equal(updated.returns.length, 1)
    assert.equal(updated.returns[0].reason, 'not_needed')
    assert.equal(updated.returns[0].restocked, true)
    assert.equal(updated.returns[0].by.name, 'Max Manager')
    assert.deepEqual(updated.returns[0].items, [
      { product: mouse.id, name: 'Mouse', sku: mouse.sku, quantity: 1, refundCents: 2500 },
    ])
    // ...and on the order's own line, so "how many can still come back" is one subtraction
    assert.equal(updated.items.find((item) => item.product === mouse.id).returnedQuantity, 1)

    // Back on the shelf, with a reason in the product's stock history
    assert.equal(await stockOf(mouse), stockBefore + 1)
    const movement = await StockMovement.findOne({ product: mouse.id, reason: 'returned' })
    assert.equal(movement.change, 1)
    assert.equal(movement.stockAfter, stockBefore + 1)
    assert.equal(movement.order.orderNumber, order.orderNumber)
    assert.equal(movement.note, 'Changed their mind')
  })

  it('does NOT put damaged items back on the shelf', async () => {
    const agent = await loginAs(await createUser({ role: 'manager' }))
    const { order, mouse } = await deliveredOrder(agent)
    const stockBefore = await stockOf(mouse)

    const res = await agent
      .post(`/api/orders/${order.id}/returns`)
      .send({ items: [{ productId: mouse.id, quantity: 2 }], reason: 'damaged', restock: false })
      .expect(201)

    assert.equal(res.body.order.refundedCents, 5000) // the money still goes back
    assert.equal(await stockOf(mouse), stockBefore) // but the shelf doesn't grow
    assert.equal(await StockMovement.countDocuments({ reason: 'returned' }), 0)
  })

  it('counts the whole order coming back as a full return', async () => {
    const agent = await loginAs(await createUser({ role: 'admin' }))
    const { order, mouse, cable } = await deliveredOrder(agent)

    const res = await agent
      .post(`/api/orders/${order.id}/returns`)
      .send({
        items: [
          { productId: mouse.id, quantity: 2 },
          { productId: cable.id, quantity: 1 },
        ],
        reason: 'wrong_item',
        restock: true,
      })
      .expect(201)

    assert.equal(res.body.order.refundedCents, order.totalCents)
    assert.equal(res.body.order.returnState, 'full')
  })

  it('allows a second return later, and adds the two up', async () => {
    const agent = await loginAs(await createUser({ role: 'manager' }))
    const { order, mouse, cable } = await deliveredOrder(agent)

    await agent
      .post(`/api/orders/${order.id}/returns`)
      .send({ items: [{ productId: mouse.id, quantity: 1 }], reason: 'not_needed', restock: true })
      .expect(201)
    const second = await agent
      .post(`/api/orders/${order.id}/returns`)
      .send({ items: [{ productId: cable.id, quantity: 1 }], reason: 'damaged', restock: false })
      .expect(201)

    assert.equal(second.body.order.returns.length, 2)
    assert.equal(second.body.order.refundedCents, 2500 + 800)
    assert.equal(second.body.order.returnedCount, 2)
    assert.equal(second.body.order.returnState, 'partial') // one mouse is still with the customer
  })

  it('refuses more than was bought, and anything already returned', async () => {
    const agent = await loginAs(await createUser({ role: 'manager' }))
    const { order, mouse } = await deliveredOrder(agent)

    const tooMany = await agent
      .post(`/api/orders/${order.id}/returns`)
      .send({ items: [{ productId: mouse.id, quantity: 3 }], reason: 'damaged', restock: false })
      .expect(409)
    assert.match(tooMany.body.message, /Only 2 of Mouse/)

    await agent
      .post(`/api/orders/${order.id}/returns`)
      .send({ items: [{ productId: mouse.id, quantity: 2 }], reason: 'damaged', restock: false })
      .expect(201)

    const again = await agent
      .post(`/api/orders/${order.id}/returns`)
      .send({ items: [{ productId: mouse.id, quantity: 1 }], reason: 'damaged', restock: false })
      .expect(409)
    assert.match(again.body.message, /already been returned/)

    // Nothing was written by either refusal
    assert.equal((await Order.findById(order.id)).returns.length, 1)
  })

  it('refuses a product that is not on the order', async () => {
    const agent = await loginAs(await createUser({ role: 'manager' }))
    const { order } = await deliveredOrder(agent)
    const other = (
      await agent.post('/api/products').send({ name: 'Other', sku: 'OT-1', category: 'Acc', priceCents: 100, stock: 5 }).expect(201)
    ).body.product

    const res = await agent
      .post(`/api/orders/${order.id}/returns`)
      .send({ items: [{ productId: other.id }], reason: 'other', restock: true })
      .expect(400)
    assert.ok(res.body.errors['items.0.quantity']) // quantity is required…

    const missing = await agent
      .post(`/api/orders/${order.id}/returns`)
      .send({ items: [{ productId: other.id, quantity: 1 }], reason: 'other', restock: true })
      .expect(400)
    assert.match(missing.body.message, /not on this order/)
  })

  it('only works on delivered orders', async () => {
    const agent = await loginAs(await createUser({ role: 'manager' }))
    const product = (
      await agent.post('/api/products').send({ name: 'Thing', sku: 'TH-1', category: 'Acc', priceCents: 500, stock: 5 }).expect(201)
    ).body.product
    const pending = (
      await agent.post('/api/orders').send({ customer, items: [{ productId: product.id, quantity: 1 }] }).expect(201)
    ).body.order

    const res = await agent
      .post(`/api/orders/${pending.id}/returns`)
      .send({ items: [{ productId: product.id, quantity: 1 }], reason: 'damaged', restock: false })
      .expect(409)
    assert.match(res.body.message, /Only delivered orders.*pending/)
  })

  it('refunds the price from the ORDER, even after the product price changed', async () => {
    const agent = await loginAs(await createUser({ role: 'manager' }))
    const { order, mouse } = await deliveredOrder(agent)

    // The shop doubles the price today — the old order must not get more money back
    await agent.patch(`/api/products/${mouse.id}`).send({ priceCents: 5000 }).expect(200)

    const res = await agent
      .post(`/api/orders/${order.id}/returns`)
      .send({ items: [{ productId: mouse.id, quantity: 1 }], reason: 'not_needed', restock: true })
      .expect(201)
    assert.equal(res.body.order.refundedCents, 2500)
  })

  it("two people clicking at the same moment refund once, never twice", async () => {
    const agent = await loginAs(await createUser({ role: 'manager' }))
    const { order, mouse } = await deliveredOrder(agent)
    const body = { items: [{ productId: mouse.id, quantity: 2 }], reason: 'damaged', restock: false }

    const [a, b] = await Promise.all([
      agent.post(`/api/orders/${order.id}/returns`).send(body),
      agent.post(`/api/orders/${order.id}/returns`).send(body),
    ])

    const codes = [a.status, b.status].sort()
    assert.deepEqual(codes, [201, 409])
    const saved = await Order.findById(order.id)
    assert.equal(saved.returns.length, 1)
    assert.equal(saved.refundedCents, 5000) // not 10000
  })

  it('checks the fields', async () => {
    const agent = await loginAs(await createUser({ role: 'manager' }))
    const { order, mouse } = await deliveredOrder(agent)

    const noReason = await agent
      .post(`/api/orders/${order.id}/returns`)
      .send({ items: [{ productId: mouse.id, quantity: 1 }], restock: true })
      .expect(400)
    assert.equal(noReason.body.errors.reason, 'Pick a reason')

    const noRestock = await agent
      .post(`/api/orders/${order.id}/returns`)
      .send({ items: [{ productId: mouse.id, quantity: 1 }], reason: 'other' })
      .expect(400)
    assert.ok(noRestock.body.errors.restock)

    const empty = await agent.post(`/api/orders/${order.id}/returns`).send({ items: [], reason: 'other', restock: true }).expect(400)
    assert.equal(empty.body.errors.items, 'Choose at least one item')

    const twice = await agent
      .post(`/api/orders/${order.id}/returns`)
      .send({
        items: [
          { productId: mouse.id, quantity: 1 },
          { productId: mouse.id, quantity: 1 },
        ],
        reason: 'other',
        restock: true,
      })
      .expect(400)
    assert.equal(twice.body.errors.items, 'Each product can only be added once')
  })

  it('logs the return, and still counts it when the log write fails', async () => {
    const agent = await loginAs(await createUser({ role: 'manager', name: 'Max Manager' }))
    const { order, mouse } = await deliveredOrder(agent)
    await Activity.deleteMany({})

    await agent
      .post(`/api/orders/${order.id}/returns`)
      .send({ items: [{ productId: mouse.id, quantity: 1 }], reason: 'damaged', note: 'Cracked case', restock: false })
      .expect(201)

    const entry = await Activity.findOne({ action: 'order.returned' })
    assert.equal(entry.area, 'orders')
    assert.equal(entry.actor.name, 'Max Manager')
    assert.equal(entry.target.label, order.orderNumber)
    const changes = Object.fromEntries(entry.changes.map((change) => [change.field, change.to]))
    assert.deepEqual(changes, { refundedCents: 2500, returnedCount: 1, reason: 'damaged', restocked: false, note: 'Cracked case' })

    // Writing the log is "best effort": the refund has already happened, so a failure
    // there must not undo it
    await Activity.deleteMany({})
    mock.method(Activity, 'create', () => Promise.reject(new Error('log is down')))
    const res = await agent
      .post(`/api/orders/${order.id}/returns`)
      .send({ items: [{ productId: mouse.id, quantity: 1 }], reason: 'other', restock: false })
      .expect(201)
    mock.restoreAll()

    assert.equal(res.body.order.refundedCents, 5000)
    assert.equal(await Activity.countDocuments({ action: 'order.returned' }), 0)
  })

  it('needs manage_returns — an employee gets 403 and nothing is written', async () => {
    const asManager = await loginAs(await createUser({ role: 'manager' }))
    const { order, mouse } = await deliveredOrder(asManager)

    const asEmployee = await loginAs(await createUser({ role: 'employee' }))
    await asEmployee
      .post(`/api/orders/${order.id}/returns`)
      .send({ items: [{ productId: mouse.id, quantity: 1 }], reason: 'damaged', restock: false })
      .expect(403)

    assert.equal((await Order.findById(order.id)).returns.length, 0)
  })

  it('answers 404 for an order that does not exist', async () => {
    const agent = await loginAs(await createUser({ role: 'manager' }))
    await agent
      .post('/api/orders/0123456789abcdef01234567/returns')
      .send({ items: [{ productId: '0123456789abcdef01234568', quantity: 1 }], reason: 'other', restock: true })
      .expect(404)
  })
})

describe('GET /api/orders?returned=true', () => {
  it('lists only the orders something came back from', async () => {
    const agent = await loginAs(await createUser({ role: 'manager' }))
    const { order, mouse } = await deliveredOrder(agent)
    await deliveredOrder(agent) // a second order, with no return

    await agent
      .post(`/api/orders/${order.id}/returns`)
      .send({ items: [{ productId: mouse.id, quantity: 1 }], reason: 'other', restock: true })
      .expect(201)

    const all = await agent.get('/api/orders').expect(200)
    assert.equal(all.body.total, 2)

    const withReturns = await agent.get('/api/orders?returned=true').expect(200)
    assert.equal(withReturns.body.total, 1)
    assert.equal(withReturns.body.items[0].orderNumber, order.orderNumber)
    assert.equal(withReturns.body.items[0].returnState, 'partial')
  })
})
