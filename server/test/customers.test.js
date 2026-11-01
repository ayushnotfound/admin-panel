import { describe, it, before, after, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import request from 'supertest'
import mongoose from 'mongoose'
import { app, openTestDB, clearTestDB, closeTestDB, createUser, createProduct, loginAs } from './helpers.js'
import Order from '../src/models/Order.js'
import Customer from '../src/models/Customer.js'
import Activity from '../src/models/Activity.js'

// Tests for /api/customers (API.md, section 10). A customer has two halves:
// the ORDERS half (added up from the orders every time, one customer per email address) and the
// RECORD half (a Customer document somebody typed in). Either can be missing — a record with no
// orders is a LEAD — and most of what's below is about the two meeting correctly.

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

// A record straight in the database, as if somebody had typed it in earlier
let recordCount = 0
function makeRecord(fields) {
  return Customer.create({
    name: `Recorded Person ${++recordCount}`,
    createdBy: { id: new mongoose.Types.ObjectId(), name: 'Test Staff' },
    ...fields,
  })
}

const day = (n) => new Date(Date.UTC(2026, 0, n, 12)) // 2026-01-n, midday UTC
const emptyTheLog = () => Activity.deleteMany({})

describe('GET /api/customers', () => {
  it('groups orders by email: name from the newest order, phone from the newest order that has one', async () => {
    const asEmployee = await loginAs(await createUser({ role: 'employee' }))
    await makeOrder({ customer: { name: 'Sara Lee', email: 'sara@example.com', phone: '+1 555 1111' }, totalCents: 1000, createdAt: day(1) })
    await makeOrder({ customer: { name: 'Sarah Lee', email: 'sara@example.com', phone: '' }, totalCents: 2500, createdAt: day(5) })
    await makeOrder({ customer: { name: 'Tom Reed', email: 'tom@example.com' }, totalCents: 700, createdAt: day(3) })

    const res = await asEmployee.get('/api/customers').expect(200)

    assert.equal(res.body.total, 2)
    // Default order: the most recent customer first
    assert.deepEqual(res.body.items.map((c) => c.email), ['sara@example.com', 'tom@example.com'])
    assert.deepEqual(res.body.items[0], {
      email: 'sara@example.com',
      name: 'Sarah Lee', // the corrected spelling from the newer order
      phone: '+1 555 1111', // the newest order has no phone, so the one before it is used
      status: 'customer', // they have ordered
      orderCount: 2,
      spentCents: 3500,
      firstOrderAt: day(1).toISOString(),
      lastOrderAt: day(5).toISOString(),
      record: null, // nobody has written anything down about them
    })
  })

  it('leaves out orders without an email, and says how many there are', async () => {
    const asEmployee = await loginAs(await createUser({ role: 'employee' }))
    await makeOrder({ customer: { name: 'Walk-in One' } })
    await makeOrder({ customer: { name: 'Walk-in Two', email: '' } })
    await makeOrder({ customer: { name: 'Known', email: 'known@example.com' } })

    const res = await asEmployee.get('/api/customers').expect(200)
    assert.deepEqual(res.body.items.map((c) => c.name), ['Known'])
    assert.equal(res.body.ordersWithoutEmail, 2)
  })

  it('counts cancelled orders as orders, but not as money spent', async () => {
    const asEmployee = await loginAs(await createUser({ role: 'employee' }))
    const customer = { name: 'Ann Bell', email: 'ann@example.com' }
    await makeOrder({ customer, totalCents: 4000, status: 'delivered' })
    await makeOrder({ customer, totalCents: 9999, status: 'cancelled' })

    const [ann] = (await asEmployee.get('/api/customers').expect(200)).body.items
    assert.equal(ann.orderCount, 2)
    assert.equal(ann.spentCents, 4000)
  })

  it('searches name and email, and finds one exact email', async () => {
    const asEmployee = await loginAs(await createUser({ role: 'employee' }))
    await makeOrder({ customer: { name: 'Ann Bell', email: 'ann@example.com' } })
    await makeOrder({ customer: { name: 'Joann Cook', email: 'joann@example.com' } })
    await makeOrder({ customer: { name: 'Omar Hill', email: 'omar@shop.test' } })

    const byName = await asEmployee.get('/api/customers?search=cook').expect(200)
    assert.deepEqual(byName.body.items.map((c) => c.name), ['Joann Cook'])

    const byEmail = await asEmployee.get('/api/customers?search=shop.test').expect(200)
    assert.deepEqual(byEmail.body.items.map((c) => c.name), ['Omar Hill'])

    // "contains" finds both Ann and Joann...
    const contains = await asEmployee.get('/api/customers?search=ann@').expect(200)
    assert.equal(contains.body.total, 2)
    // ...but `email` is exact (and ignores capitals)
    const exact = await asEmployee.get('/api/customers?email=ANN@example.com').expect(200)
    assert.deepEqual(exact.body.items.map((c) => c.name), ['Ann Bell'])
  })

  it('sorts by name, money spent or number of orders', async () => {
    const asEmployee = await loginAs(await createUser({ role: 'employee' }))
    await makeOrder({ customer: { name: 'cara', email: 'c@example.com' }, totalCents: 500 })
    await makeOrder({ customer: { name: 'Ben', email: 'b@example.com' }, totalCents: 3000 })
    await makeOrder({ customer: { name: 'Ben', email: 'b@example.com' }, totalCents: 100 })
    await makeOrder({ customer: { name: 'Abe', email: 'a@example.com' }, totalCents: 9000 })

    const names = async (query) => (await asEmployee.get(`/api/customers?${query}`).expect(200)).body.items.map((c) => c.name)

    assert.deepEqual(await names('sort=name&order=asc'), ['Abe', 'Ben', 'cara']) // capitals don't matter
    assert.deepEqual(await names('sort=spentCents&order=desc'), ['Abe', 'Ben', 'cara'])
    // Abe and cara both have 1 order: the tie is broken by email, in the same direction (c@ before a@)
    assert.deepEqual(await names('sort=orderCount&order=desc'), ['Ben', 'cara', 'Abe'])
  })

  it('pages through the results (3 customers, 2 per page → 2 pages)', async () => {
    const asEmployee = await loginAs(await createUser({ role: 'employee' }))
    for (const letter of ['a', 'b', 'c']) {
      await makeOrder({ customer: { name: `Customer ${letter.toUpperCase()}`, email: `${letter}@example.com` } })
    }

    const first = await asEmployee.get('/api/customers?sort=name&order=asc&limit=2').expect(200)
    assert.deepEqual(first.body.items.map((c) => c.name), ['Customer A', 'Customer B'])
    assert.equal(first.body.pages, 2)
    assert.equal(first.body.total, 3)

    const second = await asEmployee.get('/api/customers?sort=name&order=asc&limit=2&page=2').expect(200)
    assert.deepEqual(second.body.items.map((c) => c.name), ['Customer C'])
  })

  it('answers an empty list when there are no customers yet', async () => {
    const asEmployee = await loginAs(await createUser({ role: 'employee' }))
    const res = await asEmployee.get('/api/customers').expect(200)
    assert.deepEqual(res.body, { items: [], total: 0, page: 1, pages: 1, limit: 20, ordersWithoutEmail: 0 })
  })

  it('refuses an unknown sort column, a malformed email or an unknown status (400)', async () => {
    const asEmployee = await loginAs(await createUser({ role: 'employee' }))
    await asEmployee.get('/api/customers?sort=password').expect(400)
    await asEmployee.get('/api/customers?email=not-an-email').expect(400)
    await asEmployee.get('/api/customers?status=vip').expect(400)
  })

  it('needs a login', async () => {
    await request(app).get('/api/customers').expect(401)
  })
})

describe('GET /api/customers: records and leads', () => {
  it('shows a record beside the order totals, and prefers the record for the name and phone', async () => {
    const asEmployee = await loginAs(await createUser({ role: 'employee' }))
    await makeOrder({
      customer: { name: 'Sara Lee', email: 'sara@example.com', phone: '+1 555 0000' },
      totalCents: 2500,
      createdAt: day(4),
    })
    await makeRecord({
      name: 'Dr Sara Lee',
      email: 'sara@example.com',
      phone: '+1 555 9999',
      company: 'Lee Dental',
      source: 'referral',
      notes: 'Prefers a call before delivery',
    })

    const [sara] = (await asEmployee.get('/api/customers').expect(200)).body.items

    // The record is the CURRENT truth about a person; the order is a receipt from a past day
    assert.equal(sara.name, 'Dr Sara Lee')
    assert.equal(sara.phone, '+1 555 9999')
    // ...while the orders half is untouched by any of it
    assert.equal(sara.status, 'customer')
    assert.equal(sara.orderCount, 1)
    assert.equal(sara.spentCents, 2500)
    assert.equal(sara.lastOrderAt, day(4).toISOString())
    // The record comes along in full, so the page can show it without a second request
    assert.equal(sara.record.company, 'Lee Dental')
    assert.equal(sara.record.source, 'referral')
    assert.equal(sara.record.notes, 'Prefers a call before delivery')
    assert.ok(sara.record.id)
  })

  it('falls back to the order when the record leaves a field empty', async () => {
    const asEmployee = await loginAs(await createUser({ role: 'employee' }))
    await makeOrder({ customer: { name: 'Tom Reed', email: 'tom@example.com', phone: '+1 555 2222' } })
    await makeRecord({ name: 'Tom Reed', email: 'tom@example.com' }) // no phone typed in

    const [tom] = (await asEmployee.get('/api/customers').expect(200)).body.items
    assert.equal(tom.phone, '+1 555 2222') // the newest receipt that had one
  })

  it('lists a record with no orders as a lead, with zeros rather than missing fields', async () => {
    const asEmployee = await loginAs(await createUser({ role: 'employee' }))
    await makeRecord({ name: 'Jo Blake', email: 'jo@example.com', source: 'website' })

    const res = await asEmployee.get('/api/customers').expect(200)
    assert.equal(res.body.total, 1)
    assert.deepEqual(res.body.items[0], {
      email: 'jo@example.com',
      name: 'Jo Blake',
      phone: '',
      status: 'lead',
      orderCount: 0,
      spentCents: 0,
      firstOrderAt: null,
      lastOrderAt: null,
      record: res.body.items[0].record, // checked in full in the test above
    })
    assert.equal(res.body.items[0].record.source, 'website')
  })

  it('filters by status, and finds a lead by name or email in the search', async () => {
    const asEmployee = await loginAs(await createUser({ role: 'employee' }))
    await makeOrder({ customer: { name: 'Buyer One', email: 'buyer@example.com' } })
    await makeRecord({ name: 'Jo Blake', email: 'jo@example.com' })
    await makeRecord({ name: 'Buyer One', email: 'buyer@example.com' }) // a record AND orders

    const names = async (query) => (await asEmployee.get(`/api/customers?${query}`).expect(200)).body.items.map((c) => c.name)

    assert.deepEqual(await names('status=lead'), ['Jo Blake'])
    assert.deepEqual(await names('status=customer'), ['Buyer One'])
    assert.deepEqual(await names('search=blake'), ['Jo Blake'])
    assert.deepEqual(await names('search=jo@example'), ['Jo Blake'])
    assert.equal((await asEmployee.get('/api/customers').expect(200)).body.total, 2) // not three rows
  })

  it('a lead has no last order, so the default sort puts them after everybody who has ordered', async () => {
    const asEmployee = await loginAs(await createUser({ role: 'employee' }))
    await makeOrder({ customer: { name: 'Older Buyer', email: 'old@example.com' }, createdAt: day(2) })
    await makeOrder({ customer: { name: 'Newer Buyer', email: 'new@example.com' }, createdAt: day(9) })
    await makeRecord({ name: 'Fresh Lead', email: 'lead@example.com' })

    const res = await asEmployee.get('/api/customers').expect(200) // sort=lastOrderAt, order=desc
    assert.deepEqual(res.body.items.map((c) => c.name), ['Newer Buyer', 'Older Buyer', 'Fresh Lead'])
  })

  it('sorts by when the record was added (a customer without a record has no such date)', async () => {
    const asEmployee = await loginAs(await createUser({ role: 'employee' }))
    await makeOrder({ customer: { name: 'No Record', email: 'none@example.com' } })
    const first = await makeRecord({ name: 'Added First', email: 'first@example.com' })
    const second = await makeRecord({ name: 'Added Second', email: 'second@example.com' })
    // Backdate the first one: Mongoose treats createdAt as immutable, so go round it
    await Customer.collection.updateOne({ _id: first._id }, { $set: { createdAt: day(1) } })
    await Customer.collection.updateOne({ _id: second._id }, { $set: { createdAt: day(8) } })

    const res = await asEmployee.get('/api/customers?sort=createdAt&order=desc').expect(200)
    assert.deepEqual(res.body.items.map((c) => c.name), ['Added Second', 'Added First', 'No Record'])
  })

  it('asking for one email brings back that customer AND their record', async () => {
    const asEmployee = await loginAs(await createUser({ role: 'employee' }))
    await makeOrder({ customer: { name: 'Ann Bell', email: 'ann@example.com' } })
    await makeRecord({ name: 'Ann Bell', email: 'ann@example.com', company: 'Bell Ltd' })
    await makeRecord({ name: 'Someone Else', email: 'else@example.com' })

    const res = await asEmployee.get('/api/customers?email=ann@example.com').expect(200)
    assert.equal(res.body.total, 1)
    assert.equal(res.body.items[0].record.company, 'Bell Ltd')
  })
})

describe('POST /api/customers', () => {
  it('writes a record down: it starts as a lead, with the defaults filled in', async () => {
    const employee = await createUser({ role: 'employee', name: 'Ella Employee' })
    const asEmployee = await loginAs(employee)
    await emptyTheLog()

    const res = await asEmployee
      .post('/api/customers')
      .send({
        name: 'Jo Blake',
        email: '  JO@Example.com ',
        phone: '+44 7700 123456',
        company: 'Blake Joinery',
        source: 'referral',
        notes: 'Met at the trade fair',
        address: { line1: '2 High Street', city: 'Bristol' },
      })
      .expect(201)

    const { customer } = res.body
    assert.equal(customer.email, 'jo@example.com') // trimmed and lower-cased, so the orders can find it
    assert.equal(customer.company, 'Blake Joinery')
    assert.equal(customer.address.line1, '2 High Street')
    assert.equal(customer.address.postcode, '') // the parts that weren't sent are empty, not missing
    assert.deepEqual(customer.createdBy, { id: employee.id, name: 'Ella Employee' })
    assert.equal(customer.id && typeof customer.id, 'string')

    // They are a lead until an order with that email exists
    const [listed] = (await asEmployee.get('/api/customers').expect(200)).body.items
    assert.equal(listed.status, 'lead')

    const entries = await Activity.find().lean()
    assert.equal(entries.length, 1)
    assert.equal(entries[0].area, 'customers')
    assert.equal(entries[0].action, 'customer.created')
    assert.deepEqual(entries[0].target.label, 'Jo Blake')
    assert.deepEqual(entries[0].changes.map((c) => [c.field, c.from, c.to]), [
      ['email', null, 'jo@example.com'],
      ['source', null, 'referral'],
    ])
  })

  it('needs only a name and an email', async () => {
    const asEmployee = await loginAs(await createUser({ role: 'employee' }))
    const res = await asEmployee.post('/api/customers').send({ name: 'Bare Minimum', email: 'bare@example.com' }).expect(201)
    assert.equal(res.body.customer.source, 'other') // "we didn't say how we met them"
    assert.equal(res.body.customer.notes, '')
  })

  it('becomes a customer the moment an order with that email exists — nothing to update', async () => {
    const asEmployee = await loginAs(await createUser({ role: 'employee' }))
    await asEmployee.post('/api/customers').send({ name: 'Jo Blake', email: 'jo@example.com' }).expect(201)

    await makeOrder({ customer: { name: 'Jo Blake', email: 'jo@example.com' }, totalCents: 1500 })

    const [jo] = (await asEmployee.get('/api/customers').expect(200)).body.items
    assert.equal(jo.status, 'customer')
    assert.equal(jo.spentCents, 1500)
  })

  it('refuses a second record for the same email (409), capitals or not', async () => {
    const asEmployee = await loginAs(await createUser({ role: 'employee' }))
    await asEmployee.post('/api/customers').send({ name: 'Jo Blake', email: 'jo@example.com' }).expect(201)

    const res = await asEmployee.post('/api/customers').send({ name: 'Jo B', email: 'JO@example.com' }).expect(409)
    assert.match(res.body.errors.email, /already in use/)
    assert.equal(await Customer.countDocuments(), 1)
  })

  it('checks the fields (400) and writes nothing', async () => {
    const asEmployee = await loginAs(await createUser({ role: 'employee' }))
    const bad = await asEmployee
      .post('/api/customers')
      .send({ name: 'J', email: 'not-an-email', source: 'telepathy', notes: 'x'.repeat(1001) })
      .expect(400)

    assert.ok(bad.body.errors.name)
    assert.ok(bad.body.errors.email)
    assert.ok(bad.body.errors.source)
    assert.ok(bad.body.errors.notes)
    assert.equal(await Customer.countDocuments(), 0)
  })

  it('ignores a sneaked-in createdBy: the server decides who wrote the record', async () => {
    const employee = await createUser({ role: 'employee', name: 'Ella Employee' })
    const asEmployee = await loginAs(employee)
    const someoneElse = await createUser({ role: 'admin', name: 'Ava Admin' })

    const res = await asEmployee
      .post('/api/customers')
      .send({ name: 'Jo Blake', email: 'jo@example.com', createdBy: { id: someoneElse.id, name: 'Ava Admin' } })
      .expect(201)

    assert.equal(res.body.customer.createdBy.name, 'Ella Employee')
  })
})

describe('PATCH /api/customers/:id', () => {
  it('edits the details and logs only what changed, with the address as one line', async () => {
    const asEmployee = await loginAs(await createUser({ role: 'employee' }))
    const record = await makeRecord({
      name: 'Jo Blake',
      email: 'jo@example.com',
      phone: '+44 7700 111111',
      source: 'website',
      address: { line1: '2 High Street', city: 'Bristol' },
    })
    await emptyTheLog()

    const res = await asEmployee
      .patch(`/api/customers/${record.id}`)
      .send({
        phone: '+44 7700 222222',
        source: 'website', // unchanged — so it shouldn't be in the log
        address: { line1: '14 Fairfax Street', city: 'Bristol', postcode: 'BS1 3DB' },
        notes: 'Moved in May',
      })
      .expect(200)

    assert.equal(res.body.customer.phone, '+44 7700 222222')
    assert.equal(res.body.customer.address.postcode, 'BS1 3DB')

    const entries = await Activity.find().lean()
    assert.equal(entries.length, 1)
    assert.equal(entries[0].action, 'customer.updated')
    assert.deepEqual(entries[0].changes.map((c) => c.field), ['phone', 'notes', 'address'])
    const address = entries[0].changes.find((c) => c.field === 'address')
    assert.deepEqual([address.from, address.to], ['2 High Street, Bristol', '14 Fairfax Street, Bristol, BS1 3DB'])
  })

  it('replaces the WHOLE address: a part that is left out is cleared', async () => {
    const asEmployee = await loginAs(await createUser({ role: 'employee' }))
    const record = await makeRecord({
      name: 'Jo Blake',
      email: 'jo@example.com',
      address: { line1: '2 High Street', line2: 'Flat 4', city: 'Bristol' },
    })

    const res = await asEmployee.patch(`/api/customers/${record.id}`).send({ address: { line1: '2 High Street', city: 'Bristol' } }).expect(200)
    assert.equal(res.body.customer.address.line2, '')
  })

  it("refuses to change the email — it's what joins the record to the orders (400)", async () => {
    const asEmployee = await loginAs(await createUser({ role: 'employee' }))
    const record = await makeRecord({ name: 'Jo Blake', email: 'jo@example.com' })

    const res = await asEmployee.patch(`/api/customers/${record.id}`).send({ email: 'new@example.com' }).expect(400)
    assert.match(res.body.errors.email, /can't be changed/)

    const after = await Customer.findById(record.id)
    assert.equal(after.email, 'jo@example.com')
  })

  it('writes no log entry when nothing actually changed', async () => {
    const asEmployee = await loginAs(await createUser({ role: 'employee' }))
    const record = await makeRecord({ name: 'Jo Blake', email: 'jo@example.com', phone: '+44 7700 111111' })
    await emptyTheLog()

    await asEmployee.patch(`/api/customers/${record.id}`).send({ name: 'Jo Blake', phone: '+44 7700 111111' }).expect(200)
    assert.equal(await Activity.countDocuments(), 0)
  })

  it('answers 404 for an id that is unknown or malformed', async () => {
    const asEmployee = await loginAs(await createUser({ role: 'employee' }))
    await asEmployee.patch('/api/customers/5f1d7f2a9b4c3d2e1f0a9b8c').send({ name: 'Nobody' }).expect(404)
    await asEmployee.patch('/api/customers/not-an-id').send({ name: 'Nobody' }).expect(404)
  })
})

describe('DELETE /api/customers/:id', () => {
  it('removes the record but keeps the orders: the customer is simply derived again', async () => {
    const asEmployee = await loginAs(await createUser({ role: 'employee' }))
    await makeOrder({ customer: { name: 'Ann Bell', email: 'ann@example.com', phone: '+1 555 3333' }, totalCents: 4000 })
    const record = await makeRecord({ name: 'Dr Ann Bell', email: 'ann@example.com', phone: '+1 555 9999' })
    await emptyTheLog()

    await asEmployee.delete(`/api/customers/${record.id}`).expect(204)

    const [ann] = (await asEmployee.get('/api/customers').expect(200)).body.items
    assert.equal(ann.record, null)
    assert.equal(ann.name, 'Ann Bell') // back to what the receipt says
    assert.equal(ann.phone, '+1 555 3333')
    assert.equal(ann.orderCount, 1) // the orders never moved
    assert.equal(ann.spentCents, 4000)

    const entries = await Activity.find().lean()
    assert.equal(entries.length, 1)
    assert.equal(entries[0].action, 'customer.deleted')
    assert.equal(entries[0].target.label, 'Dr Ann Bell') // the name was copied before deleting
    assert.deepEqual(entries[0].changes, [])
  })

  it('a deleted lead disappears from the list — there was nothing else to them', async () => {
    const asEmployee = await loginAs(await createUser({ role: 'employee' }))
    const record = await makeRecord({ name: 'Jo Blake', email: 'jo@example.com' })

    await asEmployee.delete(`/api/customers/${record.id}`).expect(204)
    assert.equal((await asEmployee.get('/api/customers').expect(200)).body.total, 0)
  })

  it('answers 404 for an unknown id', async () => {
    const asEmployee = await loginAs(await createUser({ role: 'employee' }))
    await asEmployee.delete('/api/customers/5f1d7f2a9b4c3d2e1f0a9b8c').expect(404)
  })
})
