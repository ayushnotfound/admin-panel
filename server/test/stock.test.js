import { describe, it, before, after, beforeEach, afterEach, mock } from 'node:test'
import assert from 'node:assert/strict'
import request from 'supertest'
import { app, openTestDB, clearTestDB, closeTestDB, createUser, createProduct, loginAs } from './helpers.js'
import Product from '../src/models/Product.js'
import StockMovement from '../src/models/StockMovement.js'
import Activity from '../src/models/Activity.js'

// Tests for stock movements (API.md, section 7): changing stock with a reason
// (POST /api/products/:id/adjust-stock), a product's history (GET /api/products/:id/stock-history),
// and the movements the server writes itself when products are created and orders are placed or cancelled.

before(openTestDB)
beforeEach(clearTestDB)
after(closeTestDB)
// One test below replaces a function with a fake ("mock") — put the real one back after each test
afterEach(() => mock.restoreAll())

const stockOf = async (product) => (await Product.findById(product.id)).stock
// A product's movements, oldest first, as plain objects
const movementsOf = (product) => StockMovement.find({ product: product.id }).sort({ createdAt: 1, _id: 1 }).lean()
const adjust = (agent, product, body) => agent.post(`/api/products/${product.id}/adjust-stock`).send(body)

describe('POST /api/products/:id/adjust-stock', () => {
  it('received: adds to the stock, and writes a movement with who, why and the note', async () => {
    const employee = await createUser({ role: 'employee', name: 'Ella Employee' })
    const asEmployee = await loginAs(employee)
    const mouse = await createProduct({ name: 'Wireless Mouse', stock: 42 })

    const res = await adjust(asEmployee, mouse, { reason: 'received', quantity: 12, note: '  Delivery from TechSupply ' }).expect(200)
    assert.equal(res.body.product.stock, 54)
    assert.equal(await stockOf(mouse), 54)

    const [movement] = await movementsOf(mouse)
    assert.equal(movement.reason, 'received')
    assert.equal(movement.change, 12)
    assert.equal(movement.stockAfter, 54)
    assert.equal(movement.note, 'Delivery from TechSupply') // trimmed
    assert.deepEqual({ id: movement.by.id.toString(), name: movement.by.name }, { id: employee.id, name: 'Ella Employee' })
    assert.equal(movement.order, undefined) // only orders' movements point to an order
  })

  it('damaged and lost: remove from the stock', async () => {
    const asEmployee = await loginAs(await createUser({ role: 'employee' }))
    const product = await createProduct({ stock: 10 })

    await adjust(asEmployee, product, { reason: 'damaged', quantity: 2 }).expect(200)
    const res = await adjust(asEmployee, product, { reason: 'lost', quantity: 1 }).expect(200)
    assert.equal(res.body.product.stock, 7)

    const movements = await movementsOf(product)
    assert.deepEqual(
      movements.map((m) => [m.reason, m.change, m.stockAfter]),
      [
        ['damaged', -2, 8],
        ['lost', -1, 7],
      ],
    )
  })

  it('count: the stock BECOMES what was counted, and the movement records the difference (even 0)', async () => {
    const asEmployee = await loginAs(await createUser({ role: 'employee' }))
    const product = await createProduct({ stock: 10 })

    assert.equal((await adjust(asEmployee, product, { reason: 'count', quantity: 8 }).expect(200)).body.product.stock, 8)
    await adjust(asEmployee, product, { reason: 'count', quantity: 11 }).expect(200)
    await adjust(asEmployee, product, { reason: 'count', quantity: 11 }).expect(200) // "all correct" is worth recording too
    await adjust(asEmployee, product, { reason: 'count', quantity: 0 }).expect(200) // an empty shelf can be counted

    const movements = await movementsOf(product)
    assert.deepEqual(movements.map((m) => [m.change, m.stockAfter]), [[-2, 8], [3, 11], [0, 11], [-11, 0]])
    assert.equal(await stockOf(product), 0)
  })

  it('refuses to remove more than there is (409) — and writes nothing at all', async () => {
    const asEmployee = await loginAs(await createUser({ role: 'employee' }))
    const mouse = await createProduct({ name: 'Wireless Mouse', stock: 3 })
    const miniPc = await createProduct({ name: 'Mini PC', stock: 0 })
    await Activity.deleteMany({}) // (logging in wrote a "signed in" entry)

    const tooMany = await adjust(asEmployee, mouse, { reason: 'damaged', quantity: 5 }).expect(409)
    assert.equal(tooMany.body.message, 'Only 3 left of Wireless Mouse')
    const none = await adjust(asEmployee, miniPc, { reason: 'lost', quantity: 1 }).expect(409)
    assert.equal(none.body.message, 'Mini PC has no stock to remove')

    assert.equal(await stockOf(mouse), 3)
    assert.equal(await StockMovement.countDocuments(), 0)
    assert.equal(await Activity.countDocuments(), 0)
  })

  it('two people writing off the last one at the same moment: only one of them can', async () => {
    const first = await loginAs(await createUser({ role: 'employee' }))
    const second = await loginAs(await createUser({ role: 'manager' }))
    const product = await createProduct({ stock: 1 })

    // Both requests are sent before either answers
    const results = await Promise.all([
      adjust(first, product, { reason: 'damaged', quantity: 1 }),
      adjust(second, product, { reason: 'damaged', quantity: 1 }),
    ])

    assert.deepEqual(results.map((res) => res.status).sort(), [200, 409])
    assert.equal(await stockOf(product), 0) // not -1
    assert.equal((await movementsOf(product)).length, 1)
  })

  it('works on archived products too (a count or a breakage still happens)', async () => {
    const asEmployee = await loginAs(await createUser({ role: 'employee' }))
    const archived = await createProduct({ stock: 4, isActive: false })
    const res = await adjust(asEmployee, archived, { reason: 'count', quantity: 0 }).expect(200)
    assert.equal(res.body.product.stock, 0)
  })

  it('checks the input (400), and writes nothing', async () => {
    const asEmployee = await loginAs(await createUser({ role: 'employee' }))
    const product = await createProduct({ stock: 10 })
    const errorsFor = async (body) => (await adjust(asEmployee, product, body).expect(400)).body.errors

    assert.equal((await errorsFor({ reason: 'stolen', quantity: 1 })).reason, 'Pick a reason')
    assert.equal((await errorsFor({ reason: 'initial', quantity: 1 })).reason, 'Pick a reason') // server-only reasons
    assert.equal((await errorsFor({ reason: 'received' })).quantity, 'Quantity is required')
    assert.equal((await errorsFor({ reason: 'received', quantity: 0 })).quantity, 'Quantity must be at least 1')
    assert.equal((await errorsFor({ reason: 'damaged', quantity: 1.5 })).quantity, 'Quantity must be a whole number')
    assert.equal((await errorsFor({ reason: 'count', quantity: -1 })).quantity, "Quantity can't be negative")
    assert.equal((await errorsFor({ reason: 'received', quantity: 1, note: 'x'.repeat(201) })).note, 'Note can be at most 200 characters')

    assert.equal(await stockOf(product), 10)
    assert.equal(await StockMovement.countDocuments(), 0)
  })

  it('answers 404 for an unknown product, and 401 without a login', async () => {
    const asEmployee = await loginAs(await createUser({ role: 'employee' }))
    await asEmployee.post('/api/products/6710c0ffee0000000000a001/adjust-stock').send({ reason: 'received', quantity: 1 }).expect(404)
    await request(app).post('/api/products/6710c0ffee0000000000a001/adjust-stock').send({ reason: 'received', quantity: 1 }).expect(401)
  })
})

describe('movements the server writes itself', () => {
  it('a new product with a starting stock gets an "initial" movement; one that starts at 0 gets none', async () => {
    const asManager = await loginAs(await createUser({ role: 'manager', name: 'Max Manager' }))
    const product = { category: 'Accessories', priceCents: 2499 }

    const withStock = (await asManager.post('/api/products').send({ ...product, name: 'Mouse', sku: 'M-1', stock: 10 }).expect(201)).body.product
    const empty = (await asManager.post('/api/products').send({ ...product, name: 'Pad', sku: 'P-1', stock: 0 }).expect(201)).body.product

    const [initial] = await movementsOf(withStock)
    assert.deepEqual([initial.reason, initial.change, initial.stockAfter, initial.by.name], ['initial', 10, 10, 'Max Manager'])
    assert.equal((await movementsOf(empty)).length, 0)
  })

  it('an order writes "sold" per line; cancelling it writes "cancelled" — both pointing to the order', async () => {
    const asManager = await loginAs(await createUser({ role: 'manager' }))
    const mouse = await createProduct({ stock: 10 })
    const cable = await createProduct({ stock: 5 })

    const { order } = (
      await asManager
        .post('/api/orders')
        .send({ customer: { name: 'Sam' }, items: [{ productId: mouse.id, quantity: 2 }, { productId: cable.id, quantity: 1 }] })
        .expect(201)
    ).body
    await asManager.patch(`/api/orders/${order.id}/status`).send({ status: 'paid' }).expect(200) // moves no stock
    await asManager.patch(`/api/orders/${order.id}/status`).send({ status: 'cancelled' }).expect(200)

    const mouseMoves = await movementsOf(mouse)
    assert.deepEqual(mouseMoves.map((m) => [m.reason, m.change, m.stockAfter]), [['sold', -2, 8], ['cancelled', 2, 10]])
    assert.deepEqual((await movementsOf(cable)).map((m) => [m.reason, m.change, m.stockAfter]), [['sold', -1, 4], ['cancelled', 1, 5]])
    for (const movement of mouseMoves) {
      assert.deepEqual({ id: movement.order.id.toString(), orderNumber: movement.order.orderNumber }, { id: order.id, orderNumber: order.orderNumber })
    }
  })

  it('an order that fails writes no movements — not even for the lines given back', async () => {
    const asEmployee = await loginAs(await createUser({ role: 'employee' }))
    const plenty = await createProduct({ stock: 10 })
    const scarce = await createProduct({ stock: 1 })

    await asEmployee
      .post('/api/orders')
      .send({ customer: { name: 'Sam' }, items: [{ productId: plenty.id, quantity: 4 }, { productId: scarce.id, quantity: 5 }] })
      .expect(409)

    assert.equal(await stockOf(plenty), 10)
    assert.equal(await StockMovement.countDocuments(), 0)
  })
})

describe('GET /api/products/:id/stock-history', () => {
  it('lists newest first, in pages — and the movements add up to the stock, like a bank statement', async () => {
    const asManager = await loginAs(await createUser({ role: 'manager' }))
    const { product } = (
      await asManager.post('/api/products').send({ name: 'Wireless Mouse', sku: 'WM-100', category: 'Accessories', priceCents: 2499, stock: 20 }).expect(201)
    ).body

    // A bit of everything: 20 → +10 → −3 (sold) → −1 → +3 (cancelled) → counted 25
    await adjust(asManager, product, { reason: 'received', quantity: 10 }).expect(200)
    const { order } = (await asManager.post('/api/orders').send({ customer: { name: 'Sam' }, items: [{ productId: product.id, quantity: 3 }] }).expect(201)).body
    await adjust(asManager, product, { reason: 'damaged', quantity: 1 }).expect(200)
    await asManager.patch(`/api/orders/${order.id}/status`).send({ status: 'cancelled' }).expect(200)
    await adjust(asManager, product, { reason: 'count', quantity: 25 }).expect(200)

    const firstPage = (await asManager.get(`/api/products/${product.id}/stock-history?limit=4`).expect(200)).body
    assert.deepEqual(firstPage.items.map((m) => m.reason), ['count', 'cancelled', 'damaged', 'sold'])
    assert.deepEqual([firstPage.total, firstPage.pages, firstPage.page], [6, 2, 1])
    const secondPage = (await asManager.get(`/api/products/${product.id}/stock-history?limit=4&page=2`).expect(200)).body
    assert.deepEqual(secondPage.items.map((m) => m.reason), ['received', 'initial'])

    // The statement adds up: all changes together = the stock, and the newest "balance" = the stock
    const all = [...firstPage.items, ...secondPage.items]
    const stock = await stockOf(product)
    assert.equal(stock, 25)
    assert.equal(all.reduce((sum, m) => sum + m.change, 0), stock)
    assert.equal(all[0].stockAfter, stock)

    // The documented shape (`order` only on sold / cancelled)
    assert.deepEqual(Object.keys(firstPage.items[0]).sort(), ['by', 'change', 'createdAt', 'id', 'note', 'product', 'reason', 'stockAfter'])
    assert.deepEqual(firstPage.items[1].order, { id: order.id, orderNumber: order.orderNumber })
    assert.equal(firstPage.items[0].product, product.id)
  })

  it('only shows that product, and answers 404 for an unknown one', async () => {
    const asViewer = await loginAs(await createUser({ role: 'viewer' }))
    const asEmployee = await loginAs(await createUser({ role: 'employee' }))
    const one = await createProduct({ stock: 5 })
    const other = await createProduct({ stock: 5 })
    await adjust(asEmployee, other, { reason: 'received', quantity: 1 }).expect(200)

    const res = await asViewer.get(`/api/products/${one.id}/stock-history`).expect(200)
    assert.equal(res.body.total, 0)
    await asViewer.get('/api/products/6710c0ffee0000000000a001/stock-history').expect(404)
  })
})

describe('writing movements is "best effort"', () => {
  it("if the movement can't be written, the stock change still counts", async () => {
    const asEmployee = await loginAs(await createUser({ role: 'employee' }))
    const product = await createProduct({ stock: 10 })

    // Pretend the database refuses every movement, and keep the error message out of the test output
    mock.method(StockMovement, 'insertMany', async () => {
      throw new Error('pretend the disk is full')
    })
    const consoleError = mock.method(console, 'error', () => {})

    await adjust(asEmployee, product, { reason: 'received', quantity: 5 }).expect(200)

    assert.equal(await stockOf(product), 15) // the change happened
    assert.equal(consoleError.mock.callCount(), 1) // ...and the problem was reported on the server
    assert.equal(await Activity.countDocuments({ action: 'product.stock_adjusted' }), 1) // the log still has it
  })
})
