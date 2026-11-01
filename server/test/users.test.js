import { describe, it, before, after, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import request from 'supertest'
import { app, openTestDB, clearTestDB, closeTestDB, createUser, loginAs, cookieFrom, PASSWORD } from './helpers.js'
import User from '../src/models/User.js'
import { ensureAnotherActiveAdmin } from '../src/rules/userRules.js'

// Tests for /api/users and the user-management rules (API.md, sections 2 and 6).

before(openTestDB)
beforeEach(clearTestDB)
after(closeTestDB)

// A logged-in admin and manager, created fresh for every test
async function setup() {
  const admin = await createUser({ role: 'admin', name: 'Ava Admin' })
  const manager = await createUser({ role: 'manager', name: 'Max Manager' })
  return { admin, manager, asAdmin: await loginAs(admin), asManager: await loginAs(manager) }
}

// Since Phase 19 an employee belongs to exactly one manager, and a manager may only manage
// their own team — so a test about what a manager may do needs an employee ON that team.
const employeeOf = (manager, fields = {}) => createUser({ role: 'employee', manager: manager._id, ...fields })

describe('GET /api/users', () => {
  it('lists users page by page, with the total', async () => {
    const { asAdmin } = await setup()
    for (let i = 0; i < 23; i++) await createUser({ name: `Person ${String(i).padStart(2, '0')}` })

    const res = await asAdmin.get('/api/users?limit=10&page=3').expect(200)
    assert.equal(res.body.total, 25) // 23 + admin + manager
    assert.equal(res.body.pages, 3)
    assert.equal(res.body.page, 3)
    assert.equal(res.body.items.length, 5)
    assert.equal(res.body.items[0].passwordHash, undefined)
  })

  it('searches name and email, ignoring capitals', async () => {
    const { asAdmin } = await setup()
    await createUser({ name: 'Ella Employee', email: 'ella@test.com' })
    await createUser({ name: 'Someone Else', email: 'ELLA.backup@test.com' })

    const res = await asAdmin.get('/api/users?search=eLLa').expect(200)
    assert.equal(res.body.total, 2)
  })

  it('treats regex symbols in the search as plain text', async () => {
    const { asAdmin } = await setup()
    const res = await asAdmin.get(`/api/users?search=${encodeURIComponent('a.*(')}`).expect(200)
    assert.equal(res.body.total, 0)
  })

  it('filters by role and by status', async () => {
    const { asAdmin } = await setup()
    await createUser({ role: 'employee' })
    await createUser({ role: 'employee', isActive: false })

    const employees = await asAdmin.get('/api/users?role=employee').expect(200)
    assert.equal(employees.body.total, 2)
    const inactive = await asAdmin.get('/api/users?status=inactive').expect(200)
    assert.equal(inactive.body.total, 1)
  })

  it('sorts, ignoring capital letters', async () => {
    const { asAdmin } = await setup()
    await createUser({ name: 'bob' })
    await createUser({ name: 'Zed' })

    const res = await asAdmin.get('/api/users?sort=name&order=desc').expect(200)
    assert.deepEqual(
      res.body.items.map((u) => u.name),
      ['Zed', 'Max Manager', 'bob', 'Ava Admin'],
    )
  })

  it('rejects unknown sort fields and huge pages (400)', async () => {
    const { asAdmin } = await setup()
    await asAdmin.get('/api/users?sort=passwordHash').expect(400)
    await asAdmin.get('/api/users?limit=5000').expect(400)
  })
})

describe('POST /api/users', () => {
  it('creates a user with a one-time temporary password', async () => {
    const { asAdmin, manager } = await setup()
    const res = await asAdmin
      .post('/api/users')
      .send({ name: 'Ella Employee', email: 'Ella@Test.com', role: 'employee', managerId: manager.id })
      .expect(201)

    assert.equal(res.body.user.email, 'ella@test.com')
    assert.equal(res.body.user.manager.name, 'Max Manager') // Phase 19: they joined a team
    assert.equal(res.body.user.mustChangePassword, true)
    assert.match(res.body.temporaryPassword, /^[\w]{4}-[\w]{4}-[\w]{4}$/)

    // The new person can log in with it — and must change it first
    const login = await request(app)
      .post('/api/auth/login')
      .send({ email: 'ella@test.com', password: res.body.temporaryPassword })
      .expect(200)
    assert.equal(login.body.user.mustChangePassword, true)
  })

  it('lets a manager add employees, but not managers or admins', async () => {
    const { asManager } = await setup()
    await asManager.post('/api/users').send({ name: 'New Employee', email: 'v@test.com', role: 'employee' }).expect(201)

    for (const role of ['manager', 'admin']) {
      const res = await asManager.post('/api/users').send({ name: 'Too High', email: `${role}@test.com`, role }).expect(403)
      assert.equal(res.body.message, `You can't give someone the ${role} role`)
    }
  })

  it('refuses an email that is already in use (409)', async () => {
    const { asAdmin, manager } = await setup()
    await createUser({ email: 'taken@test.com' })
    const res = await asAdmin
      .post('/api/users')
      .send({ name: 'Copy Cat', email: 'TAKEN@test.com', role: 'employee', managerId: manager.id })
      .expect(409)
    assert.equal(res.body.errors.email, 'That email is already in use')
  })

  it('explains missing fields (400)', async () => {
    const { asAdmin } = await setup()
    const res = await asAdmin.post('/api/users').send({ email: 'x@test.com', role: 'boss' }).expect(400)
    assert.equal(res.body.errors.name, 'Name is required')
    assert.equal(res.body.errors.role, 'Choose a valid role')
  })
})

describe('PATCH /api/users/:id', () => {
  it('updates details and role within the rules', async () => {
    const { asManager, manager } = await setup()
    const ella = await employeeOf(manager)

    const res = await asManager.patch(`/api/users/${ella.id}`).send({ name: 'Ella E.', role: 'employee' }).expect(200)
    assert.equal(res.body.user.name, 'Ella E.')
    assert.equal(res.body.user.role, 'employee')
  })

  it('stops a manager from touching admins, other managers, or promoting anyone', async () => {
    const { admin, manager, asManager } = await setup()
    const otherManager = await createUser({ role: 'manager' })
    // On the acting manager's OWN team, so the only thing standing in the way of the
    // promotion below is the rank rule — which is what this test is about. (An employee from
    // another team would be refused by the Phase 19 team rule instead, which is tested in
    // team.test.js.)
    const employee = await employeeOf(manager)

    const onAdmin = await asManager.patch(`/api/users/${admin.id}`).send({ name: 'Hacked' }).expect(403)
    assert.equal(onAdmin.body.message, 'You can only manage employees')
    await asManager.patch(`/api/users/${otherManager.id}`).send({ name: 'Hacked' }).expect(403)
    await asManager.patch(`/api/users/${employee.id}`).send({ role: 'manager' }).expect(403)

    assert.equal((await User.findById(admin.id)).name, 'Ava Admin') // nothing changed
  })

  it('lets admins manage other admins', async () => {
    const { asAdmin } = await setup()
    const otherAdmin = await createUser({ role: 'admin' })
    await asAdmin.patch(`/api/users/${otherAdmin.id}`).send({ role: 'manager' }).expect(200)
  })

  it("doesn't let anyone change their own role or deactivate themselves", async () => {
    const { admin, asAdmin } = await setup()
    await createUser({ role: 'admin' }) // so the last-admin rule isn't what stops it

    const role = await asAdmin.patch(`/api/users/${admin.id}`).send({ role: 'employee' }).expect(403)
    assert.equal(role.body.message, "You can't change your own role")
    const active = await asAdmin.patch(`/api/users/${admin.id}`).send({ isActive: false }).expect(403)
    assert.equal(active.body.message, "You can't deactivate yourself")

    // ...but an admin may fix their own name/email here
    await asAdmin.patch(`/api/users/${admin.id}`).send({ name: 'Ava A.' }).expect(200)
  })

  it('deactivating someone ends their session at once, and they can no longer log in', async () => {
    const { asAdmin } = await setup()
    const employee = await createUser({ role: 'employee' })
    const asEmployee = await loginAs(employee)

    await asAdmin.patch(`/api/users/${employee.id}`).send({ isActive: false }).expect(200)

    await asEmployee.get('/api/auth/me').expect(401)
    await request(app).post('/api/auth/login').send({ email: employee.email, password: PASSWORD }).expect(403)
  })

  it('answers 404 for unknown and malformed ids', async () => {
    const { asAdmin } = await setup()
    await asAdmin.patch('/api/users/6710c0ffee0000000000a001').send({ name: 'Nobody' }).expect(404)
    await asAdmin.patch('/api/users/not-an-id').send({ name: 'Nobody' }).expect(404)
  })

  it('refuses an email that belongs to someone else (409)', async () => {
    const { asAdmin } = await setup()
    await createUser({ email: 'taken@test.com' })
    const other = await createUser()
    await asAdmin.patch(`/api/users/${other.id}`).send({ email: 'taken@test.com' }).expect(409)
  })
})

describe('POST /api/users/:id/reset-password', () => {
  it('gives a new temporary password and logs the person out everywhere', async () => {
    const { asManager, manager } = await setup()
    const employee = await employeeOf(manager)
    const oldLogin = await request(app).post('/api/auth/login').send({ email: employee.email, password: PASSWORD })

    const res = await asManager.post(`/api/users/${employee.id}/reset-password`).expect(200)
    const { temporaryPassword } = res.body

    // Old password and old session: gone
    await request(app).post('/api/auth/login').send({ email: employee.email, password: PASSWORD }).expect(401)
    await request(app).post('/api/auth/refresh').set('Cookie', cookieFrom(oldLogin, 'refresh_token')).expect(401)

    // New temporary password: works, and must be changed
    const login = await request(app).post('/api/auth/login').send({ email: employee.email, password: temporaryPassword }).expect(200)
    assert.equal(login.body.user.mustChangePassword, true)
  })

  it('is refused for yourself and for people above your rank', async () => {
    const { admin, manager, asManager } = await setup()
    const self = await asManager.post(`/api/users/${manager.id}/reset-password`).expect(403)
    assert.equal(self.body.message, 'You can only manage employees') // rank check comes first
    await asManager.post(`/api/users/${admin.id}/reset-password`).expect(403)

    const asAdmin = await loginAs(admin)
    const ownReset = await asAdmin.post(`/api/users/${admin.id}/reset-password`).expect(403)
    assert.equal(ownReset.body.message, 'To change your own password, use My profile')
  })
})

describe('DELETE /api/users/:id', () => {
  it('deletes a user for good', async () => {
    const { asAdmin } = await setup()
    const employee = await createUser()
    await asAdmin.delete(`/api/users/${employee.id}`).expect(204)
    assert.equal(await User.findById(employee.id), null)
  })

  it("doesn't let you delete yourself", async () => {
    const { admin, asAdmin } = await setup()
    const res = await asAdmin.delete(`/api/users/${admin.id}`).expect(403)
    assert.equal(res.body.message, "You can't delete your own account")
  })

  it('is admin-only', async () => {
    const { asManager } = await setup()
    const employee = await createUser()
    await asManager.delete(`/api/users/${employee.id}`).expect(403)
  })
})

describe('the last-admin rule', () => {
  // Through the API this can't actually happen (the acting admin is always a second active admin,
  // and nobody can demote or delete themselves), so we test the rule itself: it's a safety net.
  it('refuses when no other active admin would be left', async () => {
    const onlyAdmin = await createUser({ role: 'admin' })
    await createUser({ role: 'admin', isActive: false }) // an inactive admin doesn't count

    await assert.rejects(ensureAnotherActiveAdmin(onlyAdmin, 'Keep one admin'), { status: 409, message: 'Keep one admin' })
  })

  it('allows it when another active admin exists', async () => {
    const admin = await createUser({ role: 'admin' })
    await createUser({ role: 'admin' })
    await ensureAnotherActiveAdmin(admin, 'Keep one admin') // no error
  })
})
