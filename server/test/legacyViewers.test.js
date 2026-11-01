import { describe, it, before, after, beforeEach, mock } from 'node:test'
import assert from 'node:assert/strict'
import request from 'supertest'
import { app, openTestDB, clearTestDB, closeTestDB, createUser, loginAs, PASSWORD } from './helpers.js'
import User from '../src/models/User.js'
import Activity from '../src/models/Activity.js'
import { ROLES, LEGACY_ROLES, isSupportedRole, permissionsFor, roleRank, assignableRolesFor } from '../src/config/roles.js'
import { removeViewers } from '../src/scripts/migrations/removeViewers.js'

// Phase 18: the `viewer` role is gone (API.md, section 2).
//
// Two things are being tested, and the second is the harder one:
//  1. the role can't be created, assigned or used any more;
//  2. the accounts that HAD it are still there, with their history intact — because the
//     requirement was to retire them, not to erase people from the record.

before(openTestDB)
beforeEach(clearTestDB)
after(closeTestDB)

// A viewer account as it exists in a database that predates Phase 18. It has to be written
// straight through the model, because nothing in the API will make one any more — which is
// rather the point.
const createLegacyViewer = (overrides = {}) => createUser({ role: 'viewer', name: 'Vic Viewer', ...overrides })

describe('the role table', () => {
  it('has three roles, ranked employee < manager < admin', () => {
    assert.deepEqual(ROLES, ['admin', 'manager', 'employee'])
    assert.ok(roleRank('employee') < roleRank('manager'))
    assert.ok(roleRank('manager') < roleRank('admin'))
  })

  it('treats viewer as history: no rank, no permissions, assignable by nobody', () => {
    assert.deepEqual(LEGACY_ROLES, ['viewer'])
    assert.equal(isSupportedRole('viewer'), false)
    assert.equal(isSupportedRole('employee'), true)
    // Not just "fewer permissions" — none at all, so a legacy account that somehow reached a
    // request could still do nothing.
    assert.deepEqual(permissionsFor('viewer'), [])
    assert.equal(roleRank('viewer'), 0)
    for (const role of ROLES) {
      assert.equal(assignableRolesFor(role).includes('viewer'), false, `${role} must not be able to hand out viewer`)
    }
  })
})

describe('creating or assigning the role', () => {
  it('is refused with a 400 when adding a user', async () => {
    const asAdmin = await loginAs(await createUser({ role: 'admin' }))
    const res = await asAdmin
      .post('/api/users')
      .send({ name: 'No Viewer', email: 'noviewer@test.com', role: 'viewer' })
      .expect(400)

    assert.equal(res.body.errors.role, 'Choose a valid role')
    assert.equal(await User.countDocuments({ role: 'viewer' }), 0)
  })

  it('is refused with a 400 when editing a user', async () => {
    const asAdmin = await loginAs(await createUser({ role: 'admin' }))
    const employee = await createUser({ role: 'employee' })

    const res = await asAdmin.patch(`/api/users/${employee.id}`).send({ role: 'viewer' }).expect(400)
    assert.equal(res.body.errors.role, 'Choose a valid role')
    // The demotion really didn't happen
    assert.equal((await User.findById(employee.id)).role, 'employee')
  })

  it('is refused as a filter, too', async () => {
    const asAdmin = await loginAs(await createUser({ role: 'admin' }))
    await asAdmin.get('/api/users?role=viewer').expect(400)
  })

  it('is not in the roles the session hands out', async () => {
    const asAdmin = await loginAs(await createUser({ role: 'admin' }))
    const res = await asAdmin.get('/api/auth/me').expect(200)
    assert.deepEqual(res.body.assignableRoles, ['admin', 'manager', 'employee'])
  })
})

describe('a legacy viewer account', () => {
  it('cannot log in, even with the right password and an active account', async () => {
    // Deliberately still ACTIVE: this proves the refusal is about the role, not about the
    // migration having been run. An account the migration somehow missed is still shut out.
    const viewer = await createLegacyViewer({ isActive: true })

    const res = await request(app)
      .post('/api/auth/login')
      .send({ email: viewer.email, password: PASSWORD })
      .expect(403)

    assert.match(res.body.message, /no longer supported/i)
    // Nothing was handed out
    assert.equal(res.headers['set-cookie'], undefined)
    // ...and it wasn't recorded as a sign-in either
    assert.equal(await Activity.countDocuments({ action: 'account.signed_in' }), 0)
  })

  it('cannot log in once deactivated either', async () => {
    const viewer = await createLegacyViewer({ isActive: false })
    const res = await request(app).post('/api/auth/login').send({ email: viewer.email, password: PASSWORD }).expect(403)
    assert.match(res.body.message, /deactivated/i)
  })

  it('loses a session it already had, at its very next request', async () => {
    // The real-world case: somebody was logged in as an employee when the shop upgraded, and
    // their 15-minute access token is still in the browser.
    const person = await createUser({ role: 'employee' })
    const agent = await loginAs(person)
    await agent.get('/api/auth/me').expect(200) // works to begin with

    await User.updateOne({ _id: person._id }, { $set: { role: 'viewer' } })

    // requireAuth re-reads the user on every request, so the next one is the last one
    await agent.get('/api/products').expect(401)
    const me = await agent.get('/api/auth/me').expect(401)
    assert.match(me.body.message, /session has ended/i)
  })

  it('is still listed, with its old role, so an admin can see it', async () => {
    const viewer = await createLegacyViewer({ isActive: false })
    const asAdmin = await loginAs(await createUser({ role: 'admin' }))

    const res = await asAdmin.get('/api/users?search=Vic').expect(200)
    const found = res.body.items.find((user) => user.id === viewer.id)
    assert.ok(found, 'the account is still in the list')
    assert.equal(found.role, 'viewer')
    assert.equal(found.isActive, false)
  })

  it('can be given a real role by an admin — and nobody else', async () => {
    const viewer = await createLegacyViewer({ isActive: false })

    // A manager can't touch it: a retired role is in nobody's assignableRoles
    const asManager = await loginAs(await createUser({ role: 'manager' }))
    await asManager.patch(`/api/users/${viewer.id}`).send({ role: 'employee' }).expect(403)

    // An admin can, so these accounts aren't stranded for ever. Since Phase 19 the new role
    // comes with a team: an employee reports to somebody, including one rescued from history.
    const asAdmin = await loginAs(await createUser({ role: 'admin' }))
    const max = await createUser({ role: 'manager', name: 'Max Manager' })
    const res = await asAdmin
      .patch(`/api/users/${viewer.id}`)
      .send({ role: 'employee', isActive: true, managerId: max.id })
      .expect(200)
    assert.equal(res.body.user.role, 'employee')
    assert.equal(res.body.user.manager.name, 'Max Manager')

    // ...and now the account works again
    const login = await request(app).post('/api/auth/login').send({ email: viewer.email, password: PASSWORD }).expect(200)
    assert.equal(login.body.user.role, 'employee')
  })

  it('keeps its name on the history it was part of', async () => {
    const viewer = await createLegacyViewer({ isActive: false })
    // An entry from back when they were working here
    await Activity.create({
      area: 'orders',
      action: 'order.created',
      actor: { id: viewer._id, name: viewer.name },
      target: { id: viewer._id, label: 'ORD-01001' },
      changes: [],
    })

    const asAdmin = await loginAs(await createUser({ role: 'admin' }))
    const res = await asAdmin.get('/api/activity').expect(200)
    const entry = res.body.items.find((item) => item.target.label === 'ORD-01001')

    assert.ok(entry, 'the old entry is still there')
    assert.equal(entry.actor.name, 'Vic Viewer')
    assert.equal(entry.actor.id, viewer.id)
    // The account it points at still exists — that is the whole reason it wasn't deleted
    assert.ok(await User.findById(viewer._id))
  })
})

describe('the remove-viewers migration', () => {
  // The migration prints what it does, which is the point of it — but not in the test output
  beforeEach(() => mock.method(console, 'log', () => {}))

  it('deactivates viewers, revokes their sessions, and leaves everybody else alone', async () => {
    const viewerOne = await createLegacyViewer({ isActive: true, name: 'Vic One' })
    const viewerTwo = await createLegacyViewer({ isActive: true, name: 'Vic Two' })
    const employee = await createUser({ role: 'employee' })
    const admin = await createUser({ role: 'admin' })
    const alreadyOff = await createUser({ role: 'employee', isActive: false })

    await removeViewers()

    for (const viewer of [viewerOne, viewerTwo]) {
      const after = await User.findById(viewer._id)
      assert.equal(after.isActive, false, 'deactivated')
      assert.equal(after.role, 'viewer', 'the role is left as it was — it is what they were')
      assert.equal(after.tokenVersion, viewer.tokenVersion + 1, 'their refresh tokens are revoked')
      assert.equal(after.name, viewer.name, 'nothing else about them changed')
    }

    // Untouched: not viewers, so not this migration's business
    assert.equal((await User.findById(employee._id)).isActive, true)
    assert.equal((await User.findById(employee._id)).tokenVersion, employee.tokenVersion)
    assert.equal((await User.findById(admin._id)).isActive, true)
    assert.equal((await User.findById(alreadyOff._id)).isActive, false)
    assert.equal((await User.findById(alreadyOff._id)).tokenVersion, alreadyOff.tokenVersion)

    // Nobody was deleted
    assert.equal(await User.countDocuments(), 5)
  })

  it('changes nothing the second time it runs', async () => {
    const viewer = await createLegacyViewer({ isActive: true })
    await removeViewers()
    const afterFirst = await User.findById(viewer._id)

    await removeViewers()
    const afterSecond = await User.findById(viewer._id)

    // The giveaway would be tokenVersion creeping up on every run, which would log the
    // person out again each time somebody ran the migration "just in case".
    assert.equal(afterSecond.tokenVersion, afterFirst.tokenVersion)
    assert.equal(afterSecond.isActive, false)
    assert.equal(afterSecond.updatedAt.getTime(), afterFirst.updatedAt.getTime(), 'not even touched')
  })

  it('is happy when there are no viewers at all', async () => {
    await createUser({ role: 'employee' })
    await removeViewers() // must not throw
    assert.equal(await User.countDocuments({ isActive: true }), 1)
  })

  it('does not write an activity entry (a migration has no actor)', async () => {
    await createLegacyViewer({ isActive: true })
    await removeViewers()
    assert.equal(await Activity.countDocuments(), 0)
  })
})
