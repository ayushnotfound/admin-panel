import { describe, it, before, after, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { openTestDB, clearTestDB, closeTestDB, createUser, createProduct, loginAs } from './helpers.js'
import Product from '../src/models/Product.js'
import Order from '../src/models/Order.js'
import Activity from '../src/models/Activity.js'

// Tests for /api/orders (API.md, section 8) — especially the stock and status rules.

before(openTestDB)
beforeEach(clearTestDB)
after(closeTestDB)

const customer = { name: 'Sam Shopper', email: 'sam@example.com' }
const stockOf = async (product) => (await Product.findById(product.id)).stock

describe('POST /api/orders', () => {
  it('creates an order with prices from the database, and takes the stock', async () => {
    const employee = await createUser({ role: 'employee', name: 'Ella Employee' })
    const asEmployee = await loginAs(employee)
    const mouse = await createProduct({ name: 'Mouse', priceCents: 2499, stock: 10 })
    const cable = await createProduct({ name: 'Cable', priceCents: 799, stock: 10 })

    const res = await asEmployee
      .post('/api/orders')
      .send({
        customer,
        // priceCents sneaked in by a "clever" browser — must be ignored
        items: [
          { productId: mouse.id, quantity: 2, priceCents: 1 },
          { productId: cable.id, quantity: 1 },
        ],
      })
      .expect(201)

    const { order } = res.body
    assert.match(order.orderNumber, /^ORD-\d{5}$/)
    assert.equal(order.totalCents, 2 * 2499 + 799)
    assert.equal(order.itemCount, 3)
    assert.equal(order.status, 'pending')
    assert.deepEqual(order.nextStatuses, ['paid', 'cancelled'])
    assert.equal(order.createdBy.name, 'Ella Employee')
    assert.equal(order.items[0].name, 'Mouse')
    assert.equal(order.history.length, 1)

    assert.equal(await stockOf(mouse), 8)
    assert.equal(await stockOf(cable), 9)
  })

  it('numbers orders one after another', async () => {
    const asEmployee = await loginAs(await createUser({ role: 'employee' }))
    const product = await createProduct()
    const first = await asEmployee.post('/api/orders').send({ customer, items: [{ productId: product.id, quantity: 1 }] })
    const second = await asEmployee.post('/api/orders').send({ customer, items: [{ productId: product.id, quantity: 1 }] })
    assert.equal(Number(second.body.order.orderNumber.slice(4)), Number(first.body.order.orderNumber.slice(4)) + 1)
  })

  it('refuses when stock is short (409) — and gives back what earlier lines took', async () => {
    const asEmployee = await loginAs(await createUser({ role: 'employee' }))
    const plenty = await createProduct({ name: 'Plenty', stock: 10 })
    const scarce = await createProduct({ name: 'Scarce', stock: 3 })

    const res = await asEmployee
      .post('/api/orders')
      .send({ customer, items: [{ productId: plenty.id, quantity: 4 }, { productId: scarce.id, quantity: 5 }] })
      .expect(409)

    assert.equal(res.body.message, 'Only 3 left of Scarce')
    assert.equal(await stockOf(plenty), 10) // the 4 taken by line 1 were put back
    assert.equal(await stockOf(scarce), 3)
    assert.equal(await Order.countDocuments(), 0)
  })

  it('says "out of stock" when there are none left', async () => {
    const asEmployee = await loginAs(await createUser({ role: 'employee' }))
    const gone = await createProduct({ name: 'Mini PC', stock: 0 })
    const res = await asEmployee.post('/api/orders').send({ customer, items: [{ productId: gone.id, quantity: 1 }] }).expect(409)
    assert.equal(res.body.message, 'Mini PC is out of stock')
  })

  it('refuses archived products and the same product twice (400)', async () => {
    const asEmployee = await loginAs(await createUser({ role: 'employee' }))
    const old = await createProduct({ name: 'Old thing', isActive: false })
    const product = await createProduct()

    const archived = await asEmployee.post('/api/orders').send({ customer, items: [{ productId: old.id, quantity: 1 }] }).expect(400)
    assert.equal(archived.body.message, "Old thing is archived and can't be ordered")

    const twice = await asEmployee
      .post('/api/orders')
      .send({ customer, items: [{ productId: product.id, quantity: 1 }, { productId: product.id, quantity: 2 }] })
      .expect(400)
    assert.equal(twice.body.errors.items, 'Each product can only be added once')
  })

  it('needs a customer name and at least one line', async () => {
    const asEmployee = await loginAs(await createUser({ role: 'employee' }))
    const res = await asEmployee.post('/api/orders').send({ customer: {}, items: [] }).expect(400)
    assert.equal(res.body.errors['customer.name'], 'Customer name is required')
    assert.equal(res.body.errors.items, 'Add at least one product')
  })

  // (There used to be a "refused for viewers" case here. Phase 18 removed that role, and
  // every role left HAS create_orders — employee is a working floor, not a read-only one.
  // What replaced the check: legacyViewers.test.js, where an old viewer account can't get a
  // session in the first place.)
})

describe('PATCH /api/orders/:id/status', () => {
  // A fresh pending order (2 items of a product that started with 10 in stock).
  // `employeeFields` is for the one test that needs this employee to be on somebody's TEAM:
  // since Phase 24 an order is only reachable by the people whose scope it is in.
  async function pendingOrder(employeeFields = {}) {
    const asEmployee = await loginAs(await createUser({ role: 'employee', ...employeeFields }))
    const product = await createProduct({ stock: 10 })
    const res = await asEmployee.post('/api/orders').send({ customer, items: [{ productId: product.id, quantity: 2 }] })
    return { order: res.body.order, product, asEmployee }
  }

  it('moves an order through its life: paid → shipped → delivered', async () => {
    const { order, asEmployee } = await pendingOrder()
    for (const status of ['paid', 'shipped', 'delivered']) {
      const res = await asEmployee.patch(`/api/orders/${order.id}/status`).send({ status }).expect(200)
      assert.equal(res.body.order.status, status)
    }
    const final = await asEmployee.get(`/api/orders/${order.id}`).expect(200)
    assert.deepEqual(final.body.order.history.map((h) => h.status), ['pending', 'paid', 'shipped', 'delivered'])
    assert.deepEqual(final.body.order.nextStatuses, [])
  })

  it('refuses steps that skip or go backwards (409)', async () => {
    const { order, asEmployee } = await pendingOrder()
    const skip = await asEmployee.patch(`/api/orders/${order.id}/status`).send({ status: 'delivered' }).expect(409)
    assert.equal(skip.body.message, "A pending order can't be changed to delivered")
  })

  it("doesn't let employees cancel — their manager can, and the stock comes back", async () => {
    // THEIR manager, not just any manager: since Phase 24 an order belongs to the people whose
    // scope it is in, so a manager from another team would get a 404 here rather than a 403 —
    // and this test is about the permission, not about the scope (see scope.test.js for that).
    const manager = await createUser({ role: 'manager', name: 'Max Manager' })
    const { order, product, asEmployee } = await pendingOrder({ manager: manager._id })
    assert.equal(await stockOf(product), 8)

    const refused = await asEmployee.patch(`/api/orders/${order.id}/status`).send({ status: 'cancelled' }).expect(403)
    assert.equal(refused.body.message, "You don't have permission to cancel orders")

    const asManager = await loginAs(manager)
    await asManager.patch(`/api/orders/${order.id}/status`).send({ status: 'cancelled' }).expect(200)
    assert.equal(await stockOf(product), 10)

    // Cancelling twice must not put the stock back twice
    await asManager.patch(`/api/orders/${order.id}/status`).send({ status: 'cancelled' }).expect(409)
    assert.equal(await stockOf(product), 10)
  })

  // (Same as above: no role left lacks update_orders. See legacyViewers.test.js.)
})

describe('GET /api/orders', () => {
  // These two log in as an ADMIN, whose scope is the whole shop: the subject is the SEARCHING,
  // sorting and date filtering, and the orders below are written straight to the database with
  // a stand-in `createdBy`, which since Phase 24 no employee's scope would include. Who sees
  // whose orders is tested on its own, in `scope.test.js`.
  it('lists newest first and filters by status, search and date', async () => {
    const asAdmin = await loginAs(await createUser({ role: 'admin' }))
    const product = await createProduct()
    const base = { items: [{ product: product._id, name: 'P', sku: 'P', priceCents: 100, quantity: 1 }], totalCents: 100, itemCount: 1, createdBy: { id: product._id, name: 'X' } }
    await Order.create([
      { ...base, orderNumber: 'ORD-01001', customer: { name: 'Old Customer' }, status: 'delivered', createdAt: new Date('2026-01-10T12:00:00Z') },
      { ...base, orderNumber: 'ORD-01002', customer: { name: 'New Customer', email: 'new@example.com' }, status: 'pending', createdAt: new Date('2026-03-05T12:00:00Z') },
    ])

    const all = await asAdmin.get('/api/orders').expect(200)
    assert.deepEqual(all.body.items.map((o) => o.orderNumber), ['ORD-01002', 'ORD-01001'])

    const pending = await asAdmin.get('/api/orders?status=pending').expect(200)
    assert.equal(pending.body.total, 1)

    const search = await asAdmin.get('/api/orders?search=new@ex').expect(200)
    assert.equal(search.body.items[0].orderNumber, 'ORD-01002')

    // `to` includes the whole day
    const january = await asAdmin.get('/api/orders?from=2026-01-01&to=2026-01-10').expect(200)
    assert.deepEqual(january.body.items.map((o) => o.orderNumber), ['ORD-01001'])

    await asAdmin.get('/api/orders?from=10-01-2026').expect(400)
  })

  it('lists one customer\'s orders with an exact customerEmail (not "contains")', async () => {
    const asAdmin = await loginAs(await createUser({ role: 'admin' }))
    const product = await createProduct()
    const base = { items: [{ product: product._id, name: 'P', sku: 'P', priceCents: 100, quantity: 1 }], totalCents: 100, itemCount: 1, createdBy: { id: product._id, name: 'X' } }
    await Order.create([
      { ...base, orderNumber: 'ORD-01001', customer: { name: 'Ann', email: 'ann@example.com' } },
      { ...base, orderNumber: 'ORD-01002', customer: { name: 'Joann', email: 'joann@example.com' } },
      { ...base, orderNumber: 'ORD-01003', customer: { name: 'Ann', email: 'ann@example.com' } },
    ])

    const res = await asAdmin.get('/api/orders?customerEmail=Ann@Example.com&sort=orderNumber&order=asc').expect(200)
    assert.deepEqual(res.body.items.map((o) => o.orderNumber), ['ORD-01001', 'ORD-01003'])

    await asAdmin.get('/api/orders?customerEmail=nope').expect(400)
  })
})

// ----- The paperwork around an order: address, payment, tracking, note (Phase 14) -----
describe('PATCH /api/orders/:id', () => {
  // A pending order with one line, made through the real endpoint
  async function makeOrder(agent, extra = {}) {
    const product = await createProduct({ stock: 10 })
    const res = await agent
      .post('/api/orders')
      .send({ customer, items: [{ productId: product.id, quantity: 1 }], ...extra })
      .expect(201)
    return res.body.order
  }

  it('saves the address, payment method and note when the order is created', async () => {
    const asEmployee = await loginAs(await createUser({ role: 'employee' }))
    const order = await makeOrder(asEmployee, {
      shippingAddress: { line1: ' 12 Main Street ', city: 'Bristol', postcode: 'BS1 4ST' },
      paymentMethod: 'card',
      notes: 'Ring the bell twice',
    })

    assert.equal(order.shippingAddress.line1, '12 Main Street') // trimmed
    assert.equal(order.shippingAddress.country, '') // parts left out are empty, not missing
    assert.equal(order.paymentMethod, 'card')
    assert.equal(order.notes, 'Ring the bell twice')
    assert.equal(order.trackingNumber, '') // the parcel doesn't exist yet
  })

  it('defaults to cash, no address and no note', async () => {
    const asEmployee = await loginAs(await createUser({ role: 'employee' }))
    const order = await makeOrder(asEmployee)

    assert.equal(order.paymentMethod, 'cash')
    assert.equal(order.notes, '')
    assert.deepEqual(order.shippingAddress, { line1: '', line2: '', city: '', postcode: '', country: '' })
  })

  it('adds a tracking number later, and logs what changed', async () => {
    const asEmployee = await loginAs(await createUser({ role: 'employee', name: 'Ella Employee' }))
    const order = await makeOrder(asEmployee)
    await Activity.deleteMany({})

    const res = await asEmployee
      .patch(`/api/orders/${order.id}`)
      .send({ trackingNumber: 'TRK-99', carrier: 'FastPost', paymentMethod: 'bank_transfer' })
      .expect(200)

    assert.equal(res.body.order.trackingNumber, 'TRK-99')
    assert.equal(res.body.order.carrier, 'FastPost')
    // Nothing about the receipt itself changed
    assert.equal(res.body.order.totalCents, order.totalCents)
    assert.equal(res.body.order.status, 'pending')

    const entries = await Activity.find({ action: 'order.updated' })
    assert.equal(entries.length, 1)
    assert.equal(entries[0].target.label, order.orderNumber)
    assert.deepEqual(entries[0].changes.map((change) => change.field).sort(), ['carrier', 'paymentMethod', 'trackingNumber'])
  })

  it('logs an address change as ONE readable line', async () => {
    const asEmployee = await loginAs(await createUser({ role: 'employee' }))
    const order = await makeOrder(asEmployee, { shippingAddress: { line1: '1 Old Road', city: 'Bath' } })
    await Activity.deleteMany({})

    await asEmployee
      .patch(`/api/orders/${order.id}`)
      .send({ shippingAddress: { line1: '2 New Road', city: 'Bath' } })
      .expect(200)

    const entry = await Activity.findOne({ action: 'order.updated' })
    assert.deepEqual(
      entry.changes.map(({ field, from, to }) => ({ field, from, to })),
      [{ field: 'shippingAddress', from: '1 Old Road, Bath', to: '2 New Road, Bath' }],
    )
  })

  it('replaces the whole address, so a left-out part is cleared', async () => {
    const asEmployee = await loginAs(await createUser({ role: 'employee' }))
    const order = await makeOrder(asEmployee, { shippingAddress: { line1: '1 Old Road', city: 'Bath' } })

    const res = await asEmployee.patch(`/api/orders/${order.id}`).send({ shippingAddress: { line1: '1 Old Road' } }).expect(200)
    assert.equal(res.body.order.shippingAddress.city, '')
  })

  it('writes no log entry when nothing actually changed', async () => {
    const asEmployee = await loginAs(await createUser({ role: 'employee' }))
    const order = await makeOrder(asEmployee, { notes: 'Same note' })
    await Activity.deleteMany({})

    await asEmployee.patch(`/api/orders/${order.id}`).send({ notes: 'Same note' }).expect(200)
    assert.equal(await Activity.countDocuments({ action: 'order.updated' }), 0)
  })

  it('refuses everything but a note on a cancelled order', async () => {
    const asManager = await loginAs(await createUser({ role: 'manager' }))
    const order = await makeOrder(asManager)
    await asManager.patch(`/api/orders/${order.id}/status`).send({ status: 'cancelled' }).expect(200)

    const refused = await asManager.patch(`/api/orders/${order.id}`).send({ trackingNumber: 'TRK-1' }).expect(409)
    assert.match(refused.body.message, /cancelled order/)

    // ...but a note explaining why is still welcome
    const noted = await asManager.patch(`/api/orders/${order.id}`).send({ notes: 'Customer changed their mind' }).expect(200)
    assert.equal(noted.body.order.notes, 'Customer changed their mind')
  })

  it('checks the fields, and refuses anything that belongs to the receipt', async () => {
    const asEmployee = await loginAs(await createUser({ role: 'employee' }))
    const order = await makeOrder(asEmployee)

    const badMethod = await asEmployee.patch(`/api/orders/${order.id}`).send({ paymentMethod: 'bitcoin' }).expect(400)
    assert.ok(badMethod.body.errors.paymentMethod)

    const longNote = await asEmployee.patch(`/api/orders/${order.id}`).send({ notes: 'x'.repeat(501) }).expect(400)
    assert.match(longNote.body.errors.notes, /at most 500/)

    // zod drops unknown fields, so a sneaked-in total is simply ignored — never applied
    const sneaky = await asEmployee.patch(`/api/orders/${order.id}`).send({ totalCents: 1, items: [] }).expect(200)
    assert.equal(sneaky.body.order.totalCents, order.totalCents)
    assert.equal(sneaky.body.order.items.length, 1)
  })

  it('answers 404 for an order that does not exist', async () => {
    const asEmployee = await loginAs(await createUser({ role: 'employee' }))
    await asEmployee.patch('/api/orders/0123456789abcdef01234567').send({ notes: 'x' }).expect(404)
  })
})
