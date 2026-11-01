import { describe, it, before, after, beforeEach, afterEach, mock } from 'node:test'
import assert from 'node:assert/strict'
import request from 'supertest'
import { app, openTestDB, clearTestDB, closeTestDB, createUser, createProduct, loginAs, PASSWORD } from './helpers.js'
import Activity from '../src/models/Activity.js'
import Product from '../src/models/Product.js'

// Tests for the activity log (API.md, section 11): every successful change writes exactly one
// correct entry, failed requests write none, no secret ever ends up in the log,
// and GET /api/activity lists and filters the entries.

before(openTestDB)
beforeEach(clearTestDB)
after(closeTestDB)
// Some tests below replace functions with fakes ("mocks") — put the real ones back after each test
afterEach(() => mock.restoreAll())

// Logging in writes a "signed in" entry. Most tests start from an empty log AFTER logging in,
// so they only see what the action itself wrote.
const emptyTheLog = () => Activity.deleteMany({})
const allEntries = () => Activity.find().sort({ createdAt: 1, _id: 1 }).lean()

// The one entry in the log (fails if there are none, or several)
async function theOnlyEntry() {
  const entries = await allEntries()
  assert.equal(entries.length, 1, `expected exactly 1 entry, got ${entries.map((e) => e.action).join(', ') || 'none'}`)
  return entries[0]
}

describe('what gets logged: users', () => {
  it('adding a user: role and email as starting values, never the temporary password', async () => {
    const admin = await createUser({ role: 'admin', name: 'Ava Admin' })
    const manager = await createUser({ role: 'manager', name: 'Max Manager' })
    const asAdmin = await loginAs(admin)
    await emptyTheLog()

    // Phase 19: an employee joins a team, so the admin names one
    const res = await asAdmin
      .post('/api/users')
      .send({ name: 'Tom Employee', email: 'tom@test.com', role: 'employee', managerId: manager.id })
      .expect(201)

    const entry = await theOnlyEntry()
    assert.equal(entry.area, 'users')
    assert.equal(entry.action, 'user.created')
    assert.equal(entry.actor.id.toString(), admin.id)
    assert.equal(entry.actor.name, 'Ava Admin')
    assert.equal(entry.target.label, 'Tom Employee')
    assert.equal(entry.target.id.toString(), res.body.user.id)
    assert.deepEqual(entry.changes, [
      { field: 'role', from: null, to: 'employee' },
      { field: 'email', from: null, to: 'tom@test.com' },
    ])
    assert.ok(!JSON.stringify(entry).includes(res.body.temporaryPassword))
  })

  it('editing a user: only the fields that really changed — and nothing when nothing changed', async () => {
    const asAdmin = await loginAs(await createUser({ role: 'admin' }))
    const target = await createUser({ role: 'employee', name: 'Tom Employee' })
    await emptyTheLog()

    // Same name as before + a new role → only the role is logged
    await asAdmin.patch(`/api/users/${target.id}`).send({ name: 'Tom Employee', role: 'manager' }).expect(200)
    const entry = await theOnlyEntry()
    assert.equal(entry.action, 'user.updated')
    assert.deepEqual(entry.changes, [{ field: 'role', from: 'employee', to: 'manager' }])

    // Saving the same values again → no new entry
    await asAdmin.patch(`/api/users/${target.id}`).send({ role: 'manager' }).expect(200)
    assert.equal((await allEntries()).length, 1)
  })

  it('deactivating, resetting a password and deleting', async () => {
    const asAdmin = await loginAs(await createUser({ role: 'admin' }))
    const target = await createUser({ role: 'employee', name: 'Tom Employee' })
    await emptyTheLog()

    await asAdmin.patch(`/api/users/${target.id}`).send({ isActive: false }).expect(200)
    const reset = await asAdmin.post(`/api/users/${target.id}/reset-password`).expect(200)
    await asAdmin.delete(`/api/users/${target.id}`).expect(204)

    const entries = await allEntries()
    assert.deepEqual(entries.map((e) => e.action), ['user.updated', 'user.password_reset', 'user.deleted'])
    assert.deepEqual(entries[0].changes, [{ field: 'isActive', from: true, to: false }])
    assert.deepEqual(entries[1].changes, []) // THAT it was reset — not the new password
    assert.ok(!JSON.stringify(entries).includes(reset.body.temporaryPassword))
    // The account is gone, but the entry still names it
    assert.equal(entries[2].target.label, 'Tom Employee')
  })
})

describe('what gets logged: products', () => {
  it('adding, editing and archiving a product', async () => {
    const asManager = await loginAs(await createUser({ role: 'manager', name: 'Max Manager' }))
    await emptyTheLog()

    const created = await asManager
      .post('/api/products')
      .send({ name: 'Wireless Mouse', sku: 'wm-100', category: 'Accessories', priceCents: 2499, stock: 140 })
      .expect(201)
    const id = created.body.product.id
    // Same name and SKU as before + a new price → only the price is logged
    await asManager.patch(`/api/products/${id}`).send({ name: 'Wireless Mouse', sku: 'WM-100', priceCents: 1999 }).expect(200)
    await asManager.patch(`/api/products/${id}`).send({ isActive: false }).expect(200)

    const entries = await allEntries()
    assert.deepEqual(entries.map((e) => e.action), ['product.created', 'product.updated', 'product.updated'])
    assert.ok(entries.every((e) => e.area === 'products' && e.actor.name === 'Max Manager' && e.target.label === 'Wireless Mouse'))
    assert.deepEqual(entries[0].changes, [
      { field: 'priceCents', from: null, to: 2499 },
      { field: 'stock', from: null, to: 140 },
    ])
    assert.deepEqual(entries[1].changes, [{ field: 'priceCents', from: 2499, to: 1999 }])
    assert.deepEqual(entries[2].changes, [{ field: 'isActive', from: true, to: false }])
  })

  it('adjusting stock: the stock from → to, the reason, and the note if one was typed', async () => {
    const asEmployee = await loginAs(await createUser({ role: 'employee', name: 'Ella Employee' }))
    const product = await createProduct({ name: 'Wireless Mouse', stock: 42 })
    await emptyTheLog()

    await asEmployee
      .post(`/api/products/${product.id}/adjust-stock`)
      .send({ reason: 'received', quantity: 12, note: 'Delivery from TechSupply' })
      .expect(200)
    await asEmployee.post(`/api/products/${product.id}/adjust-stock`).send({ reason: 'count', quantity: 50 }).expect(200)

    const entries = await allEntries()
    assert.deepEqual(entries.map((e) => e.action), ['product.stock_adjusted', 'product.stock_adjusted'])
    assert.ok(entries.every((e) => e.area === 'products' && e.actor.name === 'Ella Employee' && e.target.label === 'Wireless Mouse'))
    assert.deepEqual(entries[0].changes, [
      { field: 'stock', from: 42, to: 54 },
      { field: 'reason', from: null, to: 'received' },
      { field: 'note', from: null, to: 'Delivery from TechSupply' },
    ])
    assert.deepEqual(entries[1].changes, [
      { field: 'stock', from: 54, to: 50 },
      { field: 'reason', from: null, to: 'count' },
    ])
  })
})

describe('what gets logged: orders', () => {
  it('creating an order and changing its status', async () => {
    const asManager = await loginAs(await createUser({ role: 'manager', name: 'Max Manager' }))
    const product = await createProduct({ priceCents: 2499, stock: 10 })
    await emptyTheLog()

    const created = await asManager
      .post('/api/orders')
      .send({ customer: { name: 'Laura Hill' }, items: [{ productId: product.id, quantity: 2 }] })
      .expect(201)
    const { order } = created.body
    await asManager.patch(`/api/orders/${order.id}/status`).send({ status: 'paid' }).expect(200)

    const [made, paid] = await allEntries()
    assert.equal(made.action, 'order.created')
    assert.equal(made.area, 'orders')
    assert.equal(made.target.label, order.orderNumber)
    assert.deepEqual(made.changes, [
      { field: 'customer', from: null, to: 'Laura Hill' },
      { field: 'totalCents', from: null, to: 4998 },
    ])
    assert.equal(paid.action, 'order.status_changed')
    assert.deepEqual(paid.changes, [{ field: 'status', from: 'pending', to: 'paid' }])
  })

  it('writes nothing when the request fails (409 not enough stock, 403 not allowed)', async () => {
    const employee = await createUser({ role: 'employee' })
    const asEmployee = await loginAs(employee)
    const scarce = await createProduct({ stock: 1 })
    const order = (
      await asEmployee.post('/api/orders').send({ customer: { name: 'Sam' }, items: [{ productId: scarce.id, quantity: 1 }] })
    ).body.order
    await emptyTheLog()

    await asEmployee.post('/api/orders').send({ customer: { name: 'Sam' }, items: [{ productId: scarce.id, quantity: 1 }] }).expect(409)
    await asEmployee.patch(`/api/orders/${order.id}/status`).send({ status: 'cancelled' }).expect(403) // employees can't cancel
    await asEmployee.patch(`/api/orders/${order.id}/status`).send({ status: 'delivered' }).expect(409) // can't skip steps

    assert.equal((await allEntries()).length, 0)
  })
})

describe('what gets logged: your own account', () => {
  it('signing in (but not a failed attempt)', async () => {
    const user = await createUser({ name: 'Vic Nolan' })
    await request(app).post('/api/auth/login').send({ email: user.email, password: 'wrong-password' }).expect(401)
    assert.equal((await allEntries()).length, 0)

    await loginAs(user)
    const entry = await theOnlyEntry()
    assert.equal(entry.action, 'account.signed_in')
    assert.equal(entry.area, 'account')
    // About yourself: you're both the one who did it and the one it was done to
    assert.equal(entry.actor.id.toString(), user.id)
    assert.equal(entry.actor.name, 'Vic Nolan')
    assert.equal(entry.target.id.toString(), user.id)
  })

  it('editing your profile and changing your password — without the passwords', async () => {
    const user = await createUser({ name: 'Vic Nolan', phone: '' })
    const agent = await loginAs(user)
    await emptyTheLog()

    await agent.patch('/api/auth/me').send({ name: 'Vic Nolan', phone: '+1 555 0104' }).expect(200)
    await agent.post('/api/auth/change-password').send({ currentPassword: PASSWORD, newPassword: 'BrandNew123' }).expect(200)

    const entries = await allEntries()
    assert.deepEqual(entries.map((e) => e.action), ['account.profile_updated', 'account.password_changed'])
    assert.deepEqual(entries[0].changes, [{ field: 'phone', from: '', to: '+1 555 0104' }])
    assert.deepEqual(entries[1].changes, [])
  })
})

describe('the log keeps secrets out', () => {
  it('never contains a password, a temporary password or a password hash', async () => {
    const asAdmin = await loginAs(await createUser({ role: 'admin' }))
    const manager = await createUser({ role: 'manager' })
    const created = await asAdmin
      .post('/api/users')
      .send({ name: 'New Person', email: 'new@test.com', role: 'employee', managerId: manager.id })
      .expect(201)
    const reset = await asAdmin.post(`/api/users/${created.body.user.id}/reset-password`).expect(200)

    const asNewPerson = await loginAs({ email: 'new@test.com' }, reset.body.temporaryPassword)
    await asNewPerson.post('/api/auth/change-password').send({ currentPassword: reset.body.temporaryPassword, newPassword: 'MyOwnPass99' }).expect(200)

    const everything = JSON.stringify(await allEntries())
    for (const secret of [created.body.temporaryPassword, reset.body.temporaryPassword, 'MyOwnPass99', PASSWORD, 'passwordHash', 'tokenVersion', '$2a$', '$2b$']) {
      assert.ok(!everything.includes(secret), `the log contains "${secret}"`)
    }
  })
})

describe('logging is "best effort"', () => {
  it("if the entry can't be written, the change still counts", async () => {
    const asManager = await loginAs(await createUser({ role: 'manager' }))
    const product = await createProduct({ priceCents: 1000 })

    // Pretend the database refuses every new log entry, and keep the error message out of the test output
    mock.method(Activity, 'create', async () => {
      throw new Error('pretend the disk is full')
    })
    const consoleError = mock.method(console, 'error', () => {})

    await asManager.patch(`/api/products/${product.id}`).send({ priceCents: 900 }).expect(200)

    assert.equal((await Product.findById(product.id)).priceCents, 900) // the change happened
    assert.equal(consoleError.mock.callCount(), 1) // ...and the problem was reported on the server
  })
})

describe('GET /api/activity', () => {
  // Entries written straight into the database, with dates we choose
  async function seedEntries() {
    const ava = { id: (await createUser({ role: 'admin' }))._id, name: 'Ava Admin' }
    const max = { id: (await createUser({ role: 'manager' }))._id, name: 'Max Manager' }
    const someId = ava.id
    await Activity.create([
      { area: 'products', action: 'product.updated', actor: max, target: { id: someId, label: 'Wireless Mouse' }, createdAt: new Date('2026-01-05T10:00:00Z') },
      { area: 'users', action: 'user.created', actor: ava, target: { id: someId, label: 'Tom Employee' }, createdAt: new Date('2026-01-10T10:00:00Z') },
      { area: 'orders', action: 'order.created', actor: max, target: { id: someId, label: 'ORD-01001' }, createdAt: new Date('2026-02-01T10:00:00Z') },
    ])
  }

  it('lists newest first, and filters by area, name and date', async () => {
    const asAdmin = await loginAs(await createUser({ role: 'admin' }))
    await emptyTheLog()
    await seedEntries()
    const labels = async (query = '') => (await asAdmin.get(`/api/activity${query}`).expect(200)).body.items.map((e) => e.target.label)

    assert.deepEqual(await labels(), ['ORD-01001', 'Tom Employee', 'Wireless Mouse'])
    assert.deepEqual(await labels('?area=users'), ['Tom Employee'])
    assert.deepEqual(await labels('?search=max'), ['ORD-01001', 'Wireless Mouse']) // who did it
    assert.deepEqual(await labels('?search=mouse'), ['Wireless Mouse']) // what it was done to
    assert.deepEqual(await labels('?from=2026-01-01&to=2026-01-10'), ['Tom Employee', 'Wireless Mouse']) // `to` includes that day
  })

  it('answers entries in the documented shape', async () => {
    const asAdmin = await loginAs(await createUser({ role: 'admin', name: 'Ava Admin' }))
    const [entry] = (await asAdmin.get('/api/activity').expect(200)).body.items // the admin's own sign-in

    assert.deepEqual(Object.keys(entry).sort(), ['action', 'actor', 'area', 'changes', 'createdAt', 'id', 'target'])
    assert.equal(entry.action, 'account.signed_in')
    assert.equal(typeof entry.actor.id, 'string')
  })

  it('refuses an unknown area or a malformed date (400)', async () => {
    const asAdmin = await loginAs(await createUser({ role: 'admin' }))
    await asAdmin.get('/api/activity?area=passwords').expect(400)
    await asAdmin.get('/api/activity?from=05-01-2026').expect(400)
  })

  it('is for admins only', async () => {
    await request(app).get('/api/activity').expect(401)
    for (const role of ['manager', 'employee']) {
      await (await loginAs(await createUser({ role }))).get('/api/activity').expect(403)
    }
  })
})
