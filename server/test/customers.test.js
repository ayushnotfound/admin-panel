import { describe, it, before, after, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import request from 'supertest'
import { app, openTestDB, clearTestDB, closeTestDB, createUser, createProduct, loginAs } from './helpers.js'
import Order from '../src/models/Order.js'

// Tests for GET /api/customers (API.md, section 10): customers are built from orders,
// one customer per email address.

before(openTestDB)
beforeEach(clearTestDB)
after(closeTestDB)

// Writes an order straight into the database (no stock involved — only the customer and money matter here)
let orderCount = 0
async function makeOrder({ customer, totalCents = 1000, status = 'delivered', createdAt = new Date() }) {
  const product = await createProduct()
  return Order.create({
    orderNumber: `ORD-${50000 + ++orderCount}`,
    customer,
    items: [{ product: product._id, name: product.name, sku: product.sku, priceCents: totalCents, quantity: 1 }],
    totalCents,
    itemCount: 1,
    status,
    createdBy: { id: product._id, name: 'Test Seller' },
    createdAt,
  })
}

const day = (n) => new Date(Date.UTC(2026, 0, n, 12)) // 2026-01-n, midday UTC

describe('GET /api/customers', () => {
  it('groups orders by email: name from the newest order, phone from the newest order that has one', async () => {
    const asViewer = await loginAs(await createUser({ role: 'viewer' }))
    await makeOrder({ customer: { name: 'Sara Lee', email: 'sara@example.com', phone: '+1 555 1111' }, totalCents: 1000, createdAt: day(1) })
    await makeOrder({ customer: { name: 'Sarah Lee', email: 'sara@example.com', phone: '' }, totalCents: 2500, createdAt: day(5) })
    await makeOrder({ customer: { name: 'Tom Reed', email: 'tom@example.com' }, totalCents: 700, createdAt: day(3) })

    const res = await asViewer.get('/api/customers').expect(200)

    assert.equal(res.body.total, 2)
    // Default order: the most recent customer first
    assert.deepEqual(res.body.items.map((c) => c.email), ['sara@example.com', 'tom@example.com'])
    assert.deepEqual(res.body.items[0], {
      email: 'sara@example.com',
      name: 'Sarah Lee', // the corrected spelling from the newer order
      phone: '+1 555 1111', // the newest order has no phone, so the one before it is used
      orderCount: 2,
      spentCents: 3500,
      firstOrderAt: day(1).toISOString(),
      lastOrderAt: day(5).toISOString(),
    })
  })

  it('leaves out orders without an email, and says how many there are', async () => {
    const asViewer = await loginAs(await createUser({ role: 'viewer' }))
    await makeOrder({ customer: { name: 'Walk-in One' } })
    await makeOrder({ customer: { name: 'Walk-in Two', email: '' } })
    await makeOrder({ customer: { name: 'Known', email: 'known@example.com' } })

    const res = await asViewer.get('/api/customers').expect(200)
    assert.deepEqual(res.body.items.map((c) => c.name), ['Known'])
    assert.equal(res.body.ordersWithoutEmail, 2)
  })

  it('counts cancelled orders as orders, but not as money spent', async () => {
    const asViewer = await loginAs(await createUser({ role: 'viewer' }))
    const customer = { name: 'Ann Bell', email: 'ann@example.com' }
    await makeOrder({ customer, totalCents: 4000, status: 'delivered' })
    await makeOrder({ customer, totalCents: 9999, status: 'cancelled' })

    const [ann] = (await asViewer.get('/api/customers').expect(200)).body.items
    assert.equal(ann.orderCount, 2)
    assert.equal(ann.spentCents, 4000)
  })

  it('searches name and email, and finds one exact email', async () => {
    const asViewer = await loginAs(await createUser({ role: 'viewer' }))
    await makeOrder({ customer: { name: 'Ann Bell', email: 'ann@example.com' } })
    await makeOrder({ customer: { name: 'Joann Cook', email: 'joann@example.com' } })
    await makeOrder({ customer: { name: 'Omar Hill', email: 'omar@shop.test' } })

    const byName = await asViewer.get('/api/customers?search=cook').expect(200)
    assert.deepEqual(byName.body.items.map((c) => c.name), ['Joann Cook'])

    const byEmail = await asViewer.get('/api/customers?search=shop.test').expect(200)
    assert.deepEqual(byEmail.body.items.map((c) => c.name), ['Omar Hill'])

    // "contains" finds both Ann and Joann...
    const contains = await asViewer.get('/api/customers?search=ann@').expect(200)
    assert.equal(contains.body.total, 2)
    // ...but `email` is exact (and ignores capitals)
    const exact = await asViewer.get('/api/customers?email=ANN@example.com').expect(200)
    assert.deepEqual(exact.body.items.map((c) => c.name), ['Ann Bell'])
  })

  it('sorts by name, money spent or number of orders', async () => {
    const asViewer = await loginAs(await createUser({ role: 'viewer' }))
    await makeOrder({ customer: { name: 'cara', email: 'c@example.com' }, totalCents: 500 })
    await makeOrder({ customer: { name: 'Ben', email: 'b@example.com' }, totalCents: 3000 })
    await makeOrder({ customer: { name: 'Ben', email: 'b@example.com' }, totalCents: 100 })
    await makeOrder({ customer: { name: 'Abe', email: 'a@example.com' }, totalCents: 9000 })

    const names = async (query) => (await asViewer.get(`/api/customers?${query}`).expect(200)).body.items.map((c) => c.name)

    assert.deepEqual(await names('sort=name&order=asc'), ['Abe', 'Ben', 'cara']) // capitals don't matter
    assert.deepEqual(await names('sort=spentCents&order=desc'), ['Abe', 'Ben', 'cara'])
    // Abe and cara both have 1 order: the tie is broken by email, in the same direction (c@ before a@)
    assert.deepEqual(await names('sort=orderCount&order=desc'), ['Ben', 'cara', 'Abe'])
  })

  it('pages through the results (3 customers, 2 per page → 2 pages)', async () => {
    const asViewer = await loginAs(await createUser({ role: 'viewer' }))
    for (const letter of ['a', 'b', 'c']) {
      await makeOrder({ customer: { name: `Customer ${letter.toUpperCase()}`, email: `${letter}@example.com` } })
    }

    const first = await asViewer.get('/api/customers?sort=name&order=asc&limit=2').expect(200)
    assert.deepEqual(first.body.items.map((c) => c.name), ['Customer A', 'Customer B'])
    assert.equal(first.body.pages, 2)
    assert.equal(first.body.total, 3)

    const second = await asViewer.get('/api/customers?sort=name&order=asc&limit=2&page=2').expect(200)
    assert.deepEqual(second.body.items.map((c) => c.name), ['Customer C'])
  })

  it('answers an empty list when there are no customers yet', async () => {
    const asViewer = await loginAs(await createUser({ role: 'viewer' }))
    const res = await asViewer.get('/api/customers').expect(200)
    assert.deepEqual(res.body, { items: [], total: 0, page: 1, pages: 1, limit: 20, ordersWithoutEmail: 0 })
  })

  it('refuses an unknown sort column or a malformed email (400)', async () => {
    const asViewer = await loginAs(await createUser({ role: 'viewer' }))
    await asViewer.get('/api/customers?sort=password').expect(400)
    await asViewer.get('/api/customers?email=not-an-email').expect(400)
  })

  it('needs a login', async () => {
    await request(app).get('/api/customers').expect(401)
  })
})
