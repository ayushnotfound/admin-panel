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
//
// Most of these log in as an ADMIN, whose scope is the whole shop (utils/scope.js): the subject
// is the two halves meeting, and an admin is the one role that sees every customer, so nothing
// else gets in the way. WHO SEES WHOM is a question of its own and has its own block at the
// bottom of the file ("who can see whom"), along with the stages and handing a customer over.

before(openTestDB)
beforeEach(clearTestDB)
after(closeTestDB)

// Writes an order straight into the database (no stock involved — only the customer and money matter here)
let orderCount = 0
async function makeOrder({ customer, totalCents = 1000, status = 'delivered', createdAt = new Date(), by = null }) {
  const product = await createProduct()
  return Order.create({
    orderNumber: `ORD-${50000 + ++orderCount}`,
    customer,
    items: [{ product: product._id, name: product.name, sku: product.sku, priceCents: totalCents, quantity: 1 }],
    totalCents,
    itemCount: 1,
    status,
    // WHO TOOK IT matters since Phase 23: an order is one of the two ways a customer can be
    // yours. Tests that don't care pass nobody and get a stand-in id, as before.
    createdBy: by ? { id: by._id, name: by.name } : { id: product._id, name: 'Test Seller' },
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
    const asAdmin = await loginAs(await createUser({ role: 'admin' }))
    await makeOrder({ customer: { name: 'Sara Lee', email: 'sara@example.com', phone: '+1 555 1111' }, totalCents: 1000, createdAt: day(1) })
    await makeOrder({ customer: { name: 'Sarah Lee', email: 'sara@example.com', phone: '' }, totalCents: 2500, createdAt: day(5) })
    await makeOrder({ customer: { name: 'Tom Reed', email: 'tom@example.com' }, totalCents: 700, createdAt: day(3) })

    const res = await asAdmin.get('/api/customers').expect(200)

    assert.equal(res.body.total, 2)
    // Default order: the most recent customer first
    assert.deepEqual(res.body.items.map((c) => c.email), ['sara@example.com', 'tom@example.com'])
    assert.deepEqual(res.body.items[0], {
      email: 'sara@example.com',
      name: 'Sarah Lee', // the corrected spelling from the newer order
      phone: '+1 555 1111', // the newest order has no phone, so the one before it is used
      status: 'customer', // they have ordered
      stage: 'won', // ...which is what being won MEANS (Phase 23): nothing was written down
      owner: null, // and nobody looks after them, because there is no record to own
      orderCount: 2,
      spentCents: 3500,
      firstOrderAt: day(1).toISOString(),
      lastOrderAt: day(5).toISOString(),
      record: null, // nobody has written anything down about them
    })
  })

  it('leaves out orders without an email, and says how many there are', async () => {
    const asAdmin = await loginAs(await createUser({ role: 'admin' }))
    await makeOrder({ customer: { name: 'Walk-in One' } })
    await makeOrder({ customer: { name: 'Walk-in Two', email: '' } })
    await makeOrder({ customer: { name: 'Known', email: 'known@example.com' } })

    const res = await asAdmin.get('/api/customers').expect(200)
    assert.deepEqual(res.body.items.map((c) => c.name), ['Known'])
    assert.equal(res.body.ordersWithoutEmail, 2)
  })

  it('counts cancelled orders as orders, but not as money spent', async () => {
    const asAdmin = await loginAs(await createUser({ role: 'admin' }))
    const customer = { name: 'Ann Bell', email: 'ann@example.com' }
    await makeOrder({ customer, totalCents: 4000, status: 'delivered' })
    await makeOrder({ customer, totalCents: 9999, status: 'cancelled' })

    const [ann] = (await asAdmin.get('/api/customers').expect(200)).body.items
    assert.equal(ann.orderCount, 2)
    assert.equal(ann.spentCents, 4000)
  })

  it('searches name and email, and finds one exact email', async () => {
    const asAdmin = await loginAs(await createUser({ role: 'admin' }))
    await makeOrder({ customer: { name: 'Ann Bell', email: 'ann@example.com' } })
    await makeOrder({ customer: { name: 'Joann Cook', email: 'joann@example.com' } })
    await makeOrder({ customer: { name: 'Omar Hill', email: 'omar@shop.test' } })

    const byName = await asAdmin.get('/api/customers?search=cook').expect(200)
    assert.deepEqual(byName.body.items.map((c) => c.name), ['Joann Cook'])

    const byEmail = await asAdmin.get('/api/customers?search=shop.test').expect(200)
    assert.deepEqual(byEmail.body.items.map((c) => c.name), ['Omar Hill'])

    // "contains" finds both Ann and Joann...
    const contains = await asAdmin.get('/api/customers?search=ann@').expect(200)
    assert.equal(contains.body.total, 2)
    // ...but `email` is exact (and ignores capitals)
    const exact = await asAdmin.get('/api/customers?email=ANN@example.com').expect(200)
    assert.deepEqual(exact.body.items.map((c) => c.name), ['Ann Bell'])
  })

  it('sorts by name, money spent or number of orders', async () => {
    const asAdmin = await loginAs(await createUser({ role: 'admin' }))
    await makeOrder({ customer: { name: 'cara', email: 'c@example.com' }, totalCents: 500 })
    await makeOrder({ customer: { name: 'Ben', email: 'b@example.com' }, totalCents: 3000 })
    await makeOrder({ customer: { name: 'Ben', email: 'b@example.com' }, totalCents: 100 })
    await makeOrder({ customer: { name: 'Abe', email: 'a@example.com' }, totalCents: 9000 })

    const names = async (query) => (await asAdmin.get(`/api/customers?${query}`).expect(200)).body.items.map((c) => c.name)

    assert.deepEqual(await names('sort=name&order=asc'), ['Abe', 'Ben', 'cara']) // capitals don't matter
    assert.deepEqual(await names('sort=spentCents&order=desc'), ['Abe', 'Ben', 'cara'])
    // Abe and cara both have 1 order: the tie is broken by email, in the same direction (c@ before a@)
    assert.deepEqual(await names('sort=orderCount&order=desc'), ['Ben', 'cara', 'Abe'])
  })

  it('pages through the results (3 customers, 2 per page → 2 pages)', async () => {
    const asAdmin = await loginAs(await createUser({ role: 'admin' }))
    for (const letter of ['a', 'b', 'c']) {
      await makeOrder({ customer: { name: `Customer ${letter.toUpperCase()}`, email: `${letter}@example.com` } })
    }

    const first = await asAdmin.get('/api/customers?sort=name&order=asc&limit=2').expect(200)
    assert.deepEqual(first.body.items.map((c) => c.name), ['Customer A', 'Customer B'])
    assert.equal(first.body.pages, 2)
    assert.equal(first.body.total, 3)

    const second = await asAdmin.get('/api/customers?sort=name&order=asc&limit=2&page=2').expect(200)
    assert.deepEqual(second.body.items.map((c) => c.name), ['Customer C'])
  })

  it('answers an empty list when there are no customers yet', async () => {
    const asAdmin = await loginAs(await createUser({ role: 'admin' }))
    const res = await asAdmin.get('/api/customers').expect(200)
    assert.deepEqual(res.body, { items: [], total: 0, page: 1, pages: 1, limit: 20, ordersWithoutEmail: 0 })
  })

  it('refuses an unknown sort column, a malformed email or an unknown status (400)', async () => {
    const asAdmin = await loginAs(await createUser({ role: 'admin' }))
    await asAdmin.get('/api/customers?sort=password').expect(400)
    await asAdmin.get('/api/customers?email=not-an-email').expect(400)
    await asAdmin.get('/api/customers?status=vip').expect(400)
  })

  it('needs a login', async () => {
    await request(app).get('/api/customers').expect(401)
  })
})

describe('GET /api/customers: records and leads', () => {
  it('shows a record beside the order totals, and prefers the record for the name and phone', async () => {
    const asAdmin = await loginAs(await createUser({ role: 'admin' }))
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

    const [sara] = (await asAdmin.get('/api/customers').expect(200)).body.items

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
    const asAdmin = await loginAs(await createUser({ role: 'admin' }))
    await makeOrder({ customer: { name: 'Tom Reed', email: 'tom@example.com', phone: '+1 555 2222' } })
    await makeRecord({ name: 'Tom Reed', email: 'tom@example.com' }) // no phone typed in

    const [tom] = (await asAdmin.get('/api/customers').expect(200)).body.items
    assert.equal(tom.phone, '+1 555 2222') // the newest receipt that had one
  })

  it('lists a record with no orders as a lead, with zeros rather than missing fields', async () => {
    const asAdmin = await loginAs(await createUser({ role: 'admin' }))
    await makeRecord({ name: 'Jo Blake', email: 'jo@example.com', source: 'website' })

    const res = await asAdmin.get('/api/customers').expect(200)
    assert.equal(res.body.total, 1)
    assert.deepEqual(res.body.items[0], {
      email: 'jo@example.com',
      name: 'Jo Blake',
      phone: '',
      status: 'lead',
      stage: 'new', // where a record starts
      owner: null, // makeRecord doesn't name one; the endpoints always do
      orderCount: 0,
      spentCents: 0,
      firstOrderAt: null,
      lastOrderAt: null,
      record: res.body.items[0].record, // checked in full in the test above
    })
    assert.equal(res.body.items[0].record.source, 'website')
  })

  it('filters by status, and finds a lead by name or email in the search', async () => {
    const asAdmin = await loginAs(await createUser({ role: 'admin' }))
    await makeOrder({ customer: { name: 'Buyer One', email: 'buyer@example.com' } })
    await makeRecord({ name: 'Jo Blake', email: 'jo@example.com' })
    await makeRecord({ name: 'Buyer One', email: 'buyer@example.com' }) // a record AND orders

    const names = async (query) => (await asAdmin.get(`/api/customers?${query}`).expect(200)).body.items.map((c) => c.name)

    assert.deepEqual(await names('status=lead'), ['Jo Blake'])
    assert.deepEqual(await names('status=customer'), ['Buyer One'])
    assert.deepEqual(await names('search=blake'), ['Jo Blake'])
    assert.deepEqual(await names('search=jo@example'), ['Jo Blake'])
    assert.equal((await asAdmin.get('/api/customers').expect(200)).body.total, 2) // not three rows
  })

  it('a lead has no last order, so the default sort puts them after everybody who has ordered', async () => {
    const asAdmin = await loginAs(await createUser({ role: 'admin' }))
    await makeOrder({ customer: { name: 'Older Buyer', email: 'old@example.com' }, createdAt: day(2) })
    await makeOrder({ customer: { name: 'Newer Buyer', email: 'new@example.com' }, createdAt: day(9) })
    await makeRecord({ name: 'Fresh Lead', email: 'lead@example.com' })

    const res = await asAdmin.get('/api/customers').expect(200) // sort=lastOrderAt, order=desc
    assert.deepEqual(res.body.items.map((c) => c.name), ['Newer Buyer', 'Older Buyer', 'Fresh Lead'])
  })

  it('sorts by when the record was added (a customer without a record has no such date)', async () => {
    const asAdmin = await loginAs(await createUser({ role: 'admin' }))
    await makeOrder({ customer: { name: 'No Record', email: 'none@example.com' } })
    const first = await makeRecord({ name: 'Added First', email: 'first@example.com' })
    const second = await makeRecord({ name: 'Added Second', email: 'second@example.com' })
    // Backdate the first one: Mongoose treats createdAt as immutable, so go round it
    await Customer.collection.updateOne({ _id: first._id }, { $set: { createdAt: day(1) } })
    await Customer.collection.updateOne({ _id: second._id }, { $set: { createdAt: day(8) } })

    const res = await asAdmin.get('/api/customers?sort=createdAt&order=desc').expect(200)
    assert.deepEqual(res.body.items.map((c) => c.name), ['Added Second', 'Added First', 'No Record'])
  })

  it('asking for one email brings back that customer AND their record', async () => {
    const asAdmin = await loginAs(await createUser({ role: 'admin' }))
    await makeOrder({ customer: { name: 'Ann Bell', email: 'ann@example.com' } })
    await makeRecord({ name: 'Ann Bell', email: 'ann@example.com', company: 'Bell Ltd' })
    await makeRecord({ name: 'Someone Else', email: 'else@example.com' })

    const res = await asAdmin.get('/api/customers?email=ann@example.com').expect(200)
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
      // Phase 23: a record is born at the first stage, belonging to whoever wrote it down
      ['stage', null, 'new'],
      ['owner', null, 'Ella Employee'],
    ])
  })

  it('needs only a name and an email', async () => {
    const asAdmin = await loginAs(await createUser({ role: 'admin' }))
    const res = await asAdmin.post('/api/customers').send({ name: 'Bare Minimum', email: 'bare@example.com' }).expect(201)
    assert.equal(res.body.customer.source, 'other') // "we didn't say how we met them"
    assert.equal(res.body.customer.notes, '')
  })

  it('becomes a customer the moment an order with that email exists — nothing to update', async () => {
    const asAdmin = await loginAs(await createUser({ role: 'admin' }))
    await asAdmin.post('/api/customers').send({ name: 'Jo Blake', email: 'jo@example.com' }).expect(201)

    await makeOrder({ customer: { name: 'Jo Blake', email: 'jo@example.com' }, totalCents: 1500 })

    const [jo] = (await asAdmin.get('/api/customers').expect(200)).body.items
    assert.equal(jo.status, 'customer')
    assert.equal(jo.spentCents, 1500)
  })

  it('refuses a second record for the same email (409), capitals or not', async () => {
    const asAdmin = await loginAs(await createUser({ role: 'admin' }))
    await asAdmin.post('/api/customers').send({ name: 'Jo Blake', email: 'jo@example.com' }).expect(201)

    const res = await asAdmin.post('/api/customers').send({ name: 'Jo B', email: 'JO@example.com' }).expect(409)
    assert.match(res.body.errors.email, /already in use/)
    assert.equal(await Customer.countDocuments(), 1)
  })

  it('checks the fields (400) and writes nothing', async () => {
    const asAdmin = await loginAs(await createUser({ role: 'admin' }))
    const bad = await asAdmin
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
    const asAdmin = await loginAs(await createUser({ role: 'admin' }))
    const record = await makeRecord({
      name: 'Jo Blake',
      email: 'jo@example.com',
      phone: '+44 7700 111111',
      source: 'website',
      address: { line1: '2 High Street', city: 'Bristol' },
    })
    await emptyTheLog()

    const res = await asAdmin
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
    const asAdmin = await loginAs(await createUser({ role: 'admin' }))
    const record = await makeRecord({
      name: 'Jo Blake',
      email: 'jo@example.com',
      address: { line1: '2 High Street', line2: 'Flat 4', city: 'Bristol' },
    })

    const res = await asAdmin.patch(`/api/customers/${record.id}`).send({ address: { line1: '2 High Street', city: 'Bristol' } }).expect(200)
    assert.equal(res.body.customer.address.line2, '')
  })

  it("refuses to change the email — it's what joins the record to the orders (400)", async () => {
    const asAdmin = await loginAs(await createUser({ role: 'admin' }))
    const record = await makeRecord({ name: 'Jo Blake', email: 'jo@example.com' })

    const res = await asAdmin.patch(`/api/customers/${record.id}`).send({ email: 'new@example.com' }).expect(400)
    assert.match(res.body.errors.email, /can't be changed/)

    const after = await Customer.findById(record.id)
    assert.equal(after.email, 'jo@example.com')
  })

  it('writes no log entry when nothing actually changed', async () => {
    const asAdmin = await loginAs(await createUser({ role: 'admin' }))
    const record = await makeRecord({ name: 'Jo Blake', email: 'jo@example.com', phone: '+44 7700 111111' })
    await emptyTheLog()

    await asAdmin.patch(`/api/customers/${record.id}`).send({ name: 'Jo Blake', phone: '+44 7700 111111' }).expect(200)
    assert.equal(await Activity.countDocuments(), 0)
  })

  it('answers 404 for an id that is unknown or malformed', async () => {
    const asAdmin = await loginAs(await createUser({ role: 'admin' }))
    await asAdmin.patch('/api/customers/5f1d7f2a9b4c3d2e1f0a9b8c').send({ name: 'Nobody' }).expect(404)
    await asAdmin.patch('/api/customers/not-an-id').send({ name: 'Nobody' }).expect(404)
  })
})

describe('DELETE /api/customers/:id', () => {
  it('removes the record but keeps the orders: the customer is simply derived again', async () => {
    const asAdmin = await loginAs(await createUser({ role: 'admin' }))
    await makeOrder({ customer: { name: 'Ann Bell', email: 'ann@example.com', phone: '+1 555 3333' }, totalCents: 4000 })
    const record = await makeRecord({ name: 'Dr Ann Bell', email: 'ann@example.com', phone: '+1 555 9999' })
    await emptyTheLog()

    await asAdmin.delete(`/api/customers/${record.id}`).expect(204)

    const [ann] = (await asAdmin.get('/api/customers').expect(200)).body.items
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
    const asAdmin = await loginAs(await createUser({ role: 'admin' }))
    const record = await makeRecord({ name: 'Jo Blake', email: 'jo@example.com' })

    await asAdmin.delete(`/api/customers/${record.id}`).expect(204)
    assert.equal((await asAdmin.get('/api/customers').expect(200)).body.total, 0)
  })

  it('answers 404 for an unknown id', async () => {
    const asAdmin = await loginAs(await createUser({ role: 'admin' }))
    await asAdmin.delete('/api/customers/5f1d7f2a9b4c3d2e1f0a9b8c').expect(404)
  })
})

// ===== Phase 23: owners, stages and handing a customer over =====
//
// Everything above is about the two halves of a customer meeting. This part is about WHOSE
// customer they are — which is a different question, and the one an employee cares about most.

// A little shop: one manager with two employees, and another manager with one, so "my team" and
// "not my team" both exist. The names are the seed's, so the tests read like the app does.
async function makeShop() {
  const ava = await createUser({ role: 'admin', name: 'Ava Admin' })
  const max = await createUser({ role: 'manager', name: 'Max Manager' })
  const ella = await createUser({ role: 'employee', name: 'Ella Employee', manager: max._id })
  const sam = await createUser({ role: 'employee', name: 'Sam Seller', manager: max._id })
  const mia = await createUser({ role: 'manager', name: 'Mia Manager' })
  const tom = await createUser({ role: 'employee', name: 'Tom Temp', manager: mia._id })
  return { ava, max, ella, sam, mia, tom }
}

const emails = (res) => res.body.items.map((customer) => customer.email).sort()

describe('who can see whom (Phase 23)', () => {
  it('shows an employee the customers they own and the ones they served, and nobody else', async () => {
    const { ella, sam, tom } = await makeShop()
    const asElla = await loginAs(ella)

    await makeRecord({ name: 'Ella Lead', email: 'ella.lead@example.com', owner: ella._id })
    await makeRecord({ name: 'Sam Lead', email: 'sam.lead@example.com', owner: sam._id })
    await makeRecord({ name: 'Tom Lead', email: 'tom.lead@example.com', owner: tom._id })
    // Somebody who walked in and bought something from Ella. No record, so no owner at all —
    // and this is exactly the person the second half of the rule is for.
    await makeOrder({ customer: { name: 'Walk In', email: 'walkin@example.com' }, by: ella })
    // ...and one Sam served, which is none of Ella's business
    await makeOrder({ customer: { name: 'Sam Shopper', email: 'sam.shopper@example.com' }, by: sam })

    assert.deepEqual(emails(await asElla.get('/api/customers').expect(200)), [
      'ella.lead@example.com',
      'walkin@example.com',
    ])
  })

  it("shows a manager their whole team's customers, and an admin everybody's", async () => {
    const { ava, max, ella, sam, tom } = await makeShop()

    await makeRecord({ name: 'Ella Lead', email: 'ella.lead@example.com', owner: ella._id })
    await makeRecord({ name: 'Sam Lead', email: 'sam.lead@example.com', owner: sam._id })
    await makeRecord({ name: 'Max Lead', email: 'max.lead@example.com', owner: max._id })
    await makeRecord({ name: 'Tom Lead', email: 'tom.lead@example.com', owner: tom._id })

    const asMax = await loginAs(max)
    // His own, plus both of his employees' — but not the other team's
    assert.deepEqual(emails(await asMax.get('/api/customers').expect(200)), [
      'ella.lead@example.com',
      'max.lead@example.com',
      'sam.lead@example.com',
    ])

    const asAva = await loginAs(ava)
    assert.equal((await asAva.get('/api/customers').expect(200)).body.total, 4)
  })

  it('counts only the walk-ins in your own scope', async () => {
    const { ava, ella, sam } = await makeShop()
    await makeOrder({ customer: { name: 'No Email One' }, by: ella })
    await makeOrder({ customer: { name: 'No Email Two' }, by: ella })
    await makeOrder({ customer: { name: 'Not Mine' }, by: sam })

    const asElla = await loginAs(ella)
    assert.equal((await asElla.get('/api/customers').expect(200)).body.ordersWithoutEmail, 2)

    const asAva = await loginAs(ava)
    assert.equal((await asAva.get('/api/customers').expect(200)).body.ordersWithoutEmail, 3)
  })

  it('narrows with ?owner= but never widens: an employee asking for a colleague gets nothing', async () => {
    const { max, ella, sam } = await makeShop()
    await makeRecord({ name: 'Ella Lead', email: 'ella.lead@example.com', owner: ella._id })
    await makeRecord({ name: 'Sam Lead', email: 'sam.lead@example.com', owner: sam._id })

    const asMax = await loginAs(max)
    assert.deepEqual(emails(await asMax.get(`/api/customers?owner=${ella.id}`).expect(200)), ['ella.lead@example.com'])

    const asElla = await loginAs(ella)
    // 'me' is the shortcut the page uses, and it means the same as her own id
    assert.deepEqual(emails(await asElla.get('/api/customers?owner=me').expect(200)), ['ella.lead@example.com'])
    // Asking for Sam's does not widen her world — it narrows it to nothing
    assert.deepEqual(emails(await asElla.get(`/api/customers?owner=${sam.id}`).expect(200)), [])
  })

  it('answers 404 — not 403 — for a record in another team, on every write endpoint', async () => {
    const { ella, tom } = await makeShop()
    const theirs = await makeRecord({ name: 'Tom Lead', email: 'tom.lead@example.com', owner: tom._id })
    const asElla = await loginAs(ella)

    // A 403 would confirm the record exists. The message has to be the one an unknown id gets.
    const patched = await asElla.patch(`/api/customers/${theirs.id}`).send({ company: 'Nope Ltd' }).expect(404)
    assert.equal(patched.body.message, 'Customer not found')
    await asElla.delete(`/api/customers/${theirs.id}`).expect(404)
    // ...and nothing happened to it
    assert.equal((await Customer.findById(theirs._id)).company, '')
  })

  it('lets an employee edit a customer they served, even with no record of their own', async () => {
    const { ella } = await makeShop()
    // Somebody else wrote the record down and nobody owns it (a database from before Phase 23),
    // but Ella served them — so they are hers to correct.
    const record = await makeRecord({ name: 'Served Person', email: 'served@example.com' })
    await makeOrder({ customer: { name: 'Served Person', email: 'served@example.com' }, by: ella })

    const asElla = await loginAs(ella)
    await asElla.patch(`/api/customers/${record.id}`).send({ phone: '+44 7700 900900' }).expect(200)
  })
})

describe('lead stages (Phase 23)', () => {
  it('starts at new, and moving it along is its own kind of log entry', async () => {
    const { ella } = await makeShop()
    const asElla = await loginAs(ella)

    const created = await asElla
      .post('/api/customers')
      .send({ name: 'Priya Shah', email: 'priya@example.com' })
      .expect(201)
    assert.equal(created.body.customer.stage, 'new')

    await emptyTheLog()
    const moved = await asElla
      .patch(`/api/customers/${created.body.customer.id}`)
      .send({ stage: 'interested' })
      .expect(200)
    assert.equal(moved.body.customer.stage, 'interested')

    const entries = await Activity.find().lean()
    assert.equal(entries.length, 1)
    assert.equal(entries[0].action, 'customer.stage_changed') // not customer.updated
    assert.deepEqual(entries[0].changes, [{ field: 'stage', from: 'new', to: 'interested' }])
  })

  it('writes two entries when a stage and a detail change in one request', async () => {
    const { ella } = await makeShop()
    const record = await makeRecord({ name: 'Two Things', email: 'two@example.com', owner: ella._id })
    const asElla = await loginAs(ella)
    await emptyTheLog()

    await asElla.patch(`/api/customers/${record.id}`).send({ stage: 'contacted', company: 'Two Ltd' }).expect(200)

    const actions = (await Activity.find().lean()).map((entry) => entry.action).sort()
    assert.deepEqual(actions, ['customer.stage_changed', 'customer.updated'])
  })

  it("refuses 'won' — that is something an order does, not something anybody types", async () => {
    const { ella } = await makeShop()
    const asElla = await loginAs(ella)

    const created = await asElla
      .post('/api/customers')
      .send({ name: 'Too Keen', email: 'keen@example.com', stage: 'won' })
      .expect(400)
    assert.match(created.body.errors.stage, /won by ordering something/)
    assert.equal(await Customer.countDocuments(), 0)

    const record = await makeRecord({ name: 'Still A Lead', email: 'lead@example.com', owner: ella._id })
    const patched = await asElla.patch(`/api/customers/${record.id}`).send({ stage: 'won' }).expect(400)
    assert.match(patched.body.errors.stage, /won by ordering something/)
  })

  it('reads as won the moment an order arrives — and the stage underneath is untouched', async () => {
    const { ava, ella } = await makeShop()
    const record = await makeRecord({
      name: 'Jo Blake',
      email: 'jo@example.com',
      stage: 'interested',
      owner: ella._id,
    })

    const asAva = await loginAs(ava)
    const before = (await asAva.get('/api/customers?email=jo@example.com').expect(200)).body.items[0]
    assert.deepEqual([before.status, before.stage], ['lead', 'interested'])

    await makeOrder({ customer: { name: 'Jo Blake', email: 'jo@example.com' }, by: ella })

    const after = (await asAva.get('/api/customers?email=jo@example.com').expect(200)).body.items[0]
    assert.deepEqual([after.status, after.stage], ['customer', 'won'])
    // Nothing was written to get there, which is the whole point: cancel the order (or delete
    // it) and they are an `interested` lead again, with no repair job.
    assert.equal((await Customer.findById(record._id)).stage, 'interested')
    assert.equal((await Activity.countDocuments({ action: 'customer.stage_changed' })), 0)
  })

  it('filters by stage, including the one nobody can set', async () => {
    const { ava, ella } = await makeShop()
    await makeRecord({ name: 'New One', email: 'new@example.com', owner: ella._id })
    await makeRecord({ name: 'Lost One', email: 'lost@example.com', stage: 'lost', owner: ella._id })
    await makeRecord({ name: 'Bought Something', email: 'buyer@example.com', owner: ella._id })
    await makeOrder({ customer: { name: 'Bought Something', email: 'buyer@example.com' }, by: ella })

    const asAva = await loginAs(ava)
    const stage = async (value) => emails(await asAva.get(`/api/customers?stage=${value}`).expect(200))

    assert.deepEqual(await stage('new'), ['new@example.com'])
    assert.deepEqual(await stage('lost'), ['lost@example.com'])
    assert.deepEqual(await stage('won'), ['buyer@example.com'])
  })
})

describe('POST /api/customers/:id/assign (Phase 23)', () => {
  it('hands a lead to somebody on your team, and logs both names', async () => {
    const { max, ella, sam } = await makeShop()
    const record = await makeRecord({ name: 'Priya Shah', email: 'priya@example.com', owner: sam._id })
    const asMax = await loginAs(max)
    await emptyTheLog()

    const res = await asMax.post(`/api/customers/${record.id}/assign`).send({ ownerId: ella.id }).expect(200)

    assert.deepEqual(res.body.customer.owner, { id: ella.id, name: 'Ella Employee' })
    assert.deepEqual(res.body.customer.assignedBy, { id: max.id, name: 'Max Manager' })
    assert.ok(res.body.customer.assignedAt)

    const entries = await Activity.find().lean()
    assert.equal(entries.length, 1)
    assert.equal(entries[0].action, 'customer.assigned')
    assert.equal(entries[0].actor.name, 'Max Manager')
    assert.deepEqual(entries[0].changes, [{ field: 'owner', from: 'Sam Seller', to: 'Ella Employee' }])
  })

  it('says nothing at all when they already have that owner', async () => {
    const { max, ella } = await makeShop()
    const record = await makeRecord({ name: 'Already Hers', email: 'hers@example.com', owner: ella._id })
    const asMax = await loginAs(max)
    await emptyTheLog()

    await asMax.post(`/api/customers/${record.id}/assign`).send({ ownerId: ella.id }).expect(200)
    assert.equal(await Activity.countDocuments(), 0) // "owner: Ella → Ella" is not news
  })

  it("won't hand a customer to another manager's employee", async () => {
    const { max, ella, tom } = await makeShop()
    const record = await makeRecord({ name: 'Priya Shah', email: 'priya@example.com', owner: ella._id })
    const asMax = await loginAs(max)

    const res = await asMax.post(`/api/customers/${record.id}/assign`).send({ ownerId: tom.id }).expect(400)
    assert.equal(res.body.errors.ownerId, "That person isn't on your team")
    assert.equal(String((await Customer.findById(record._id)).owner), String(ella._id))
  })

  it('lets an admin hand anybody to anybody, across teams', async () => {
    const { ava, ella, tom } = await makeShop()
    const record = await makeRecord({ name: 'Tom Lead', email: 'tom.lead@example.com', owner: tom._id })
    const asAva = await loginAs(ava)

    const res = await asAva.post(`/api/customers/${record.id}/assign`).send({ ownerId: ella.id }).expect(200)
    assert.equal(res.body.customer.owner.name, 'Ella Employee')
  })

  it('refuses somebody who has left (400 on the field, not a 500)', async () => {
    const { max, ella } = await makeShop()
    await createUser({ role: 'employee', name: 'Gone Away', manager: max._id, isActive: false }).then(
      async (gone) => {
        const record = await makeRecord({ name: 'Priya Shah', email: 'priya@example.com', owner: ella._id })
        const asMax = await loginAs(max)
        const res = await asMax.post(`/api/customers/${record.id}/assign`).send({ ownerId: gone.id }).expect(400)
        assert.equal(res.body.errors.ownerId, "That person isn't an active member of staff")
      },
    )
  })

  it('answers 404 for a record in another team', async () => {
    const { max, ella, tom } = await makeShop()
    const theirs = await makeRecord({ name: 'Tom Lead', email: 'tom.lead@example.com', owner: tom._id })
    const asMax = await loginAs(max)

    await asMax.post(`/api/customers/${theirs.id}/assign`).send({ ownerId: ella.id }).expect(404)
  })
})

describe('POST /api/customers: who ends up owning them (Phase 23)', () => {
  it('gives the record to whoever wrote it down', async () => {
    const { ella } = await makeShop()
    const asElla = await loginAs(ella)

    const res = await asElla.post('/api/customers').send({ name: 'Hers', email: 'hers@example.com' }).expect(201)
    assert.deepEqual(res.body.customer.owner, { id: ella.id, name: 'Ella Employee' })
    assert.equal(res.body.customer.assignedBy, null) // nobody handed it to her; she wrote it
  })

  it('lets a manager write one down FOR somebody — which counts as handing it over', async () => {
    const { max, ella } = await makeShop()
    const asMax = await loginAs(max)

    const res = await asMax
      .post('/api/customers')
      .send({ name: 'Priya Shah', email: 'priya@example.com', ownerId: ella.id })
      .expect(201)

    assert.equal(res.body.customer.owner.name, 'Ella Employee')
    // ...so her bell can say "Max assigned you a lead" (API.md, section 15)
    assert.deepEqual(res.body.customer.assignedBy, { id: max.id, name: 'Max Manager' })
    assert.ok(res.body.customer.assignedAt)
  })

  it("won't let an employee write one down for somebody else", async () => {
    const { ella, sam } = await makeShop()
    const asElla = await loginAs(ella)

    const res = await asElla
      .post('/api/customers')
      .send({ name: 'Not Mine', email: 'notmine@example.com', ownerId: sam.id })
      .expect(403)
    assert.match(res.body.message, /only add customers for yourself/)
    assert.equal(await Customer.countDocuments(), 0)
  })

  it('refuses the owner on PATCH, and points at Assign instead', async () => {
    const { max, ella, sam } = await makeShop()
    const record = await makeRecord({ name: 'Priya Shah', email: 'priya@example.com', owner: ella._id })
    const asMax = await loginAs(max)

    const res = await asMax.patch(`/api/customers/${record.id}`).send({ ownerId: sam.id }).expect(400)
    assert.match(res.body.errors.ownerId, /Use Assign/)
    assert.equal(String((await Customer.findById(record._id)).owner), String(ella._id))
  })
})
