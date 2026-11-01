import { describe, it, before, after, beforeEach, mock } from 'node:test'
import assert from 'node:assert/strict'
import request from 'supertest'
import { app, openTestDB, clearTestDB, closeTestDB, createUser, loginAs } from './helpers.js'
import User from '../src/models/User.js'
import Activity from '../src/models/Activity.js'
import { assignManagers } from '../src/scripts/migrations/assignManagers.js'

// Phase 19: the shop has a shape — admin → managers → employees (API.md, section 2).
//
// The question behind most of these tests is "where does a manager's authority stop?", and
// the answer is always the same: at the edge of their own team. The rank rule alone (a
// manager may manage employees) is not enough, because it doesn't say WHICH employees.

before(openTestDB)
beforeEach(clearTestDB)
after(closeTestDB)

// Two teams and an admin — the smallest shop in which "another manager's employee" means
// anything at all.
async function shop() {
  const admin = await createUser({ role: 'admin', name: 'Ava Admin' })
  const max = await createUser({ role: 'manager', name: 'Max Manager' })
  const priya = await createUser({ role: 'manager', name: 'Priya Patel' })
  const ella = await createUser({ role: 'employee', name: 'Ella Employee', manager: max._id })
  const sam = await createUser({ role: 'employee', name: 'Sam Stock', manager: priya._id })

  return {
    admin,
    max,
    priya,
    ella,
    sam,
    asAdmin: await loginAs(admin),
    asMax: await loginAs(max),
    asPriya: await loginAs(priya),
    asElla: await loginAs(ella),
  }
}

describe('GET /api/team', () => {
  it('tells an employee who they report to, and nothing else', async () => {
    const { asElla, max } = await shop()
    const res = await asElla.get('/api/team').expect(200)

    assert.equal(res.body.manager.id, max.id)
    assert.equal(res.body.manager.name, 'Max Manager')
    assert.equal(res.body.manager.email, max.email)
    // An employee has nobody under them, and this is not a back door to the directory
    assert.deepEqual(res.body.members, [])
    assert.equal(res.body.counts.members, 0)
  })

  it('gives a manager their own team — and only their own', async () => {
    const { asMax, max, ella } = await shop()
    // A second person on Max's team, deactivated: still his to manage, so still listed
    const quiet = await createUser({ role: 'employee', name: 'Quiet Quinn', manager: max._id, isActive: false })

    const res = await asMax.get('/api/team').expect(200)

    assert.equal(res.body.manager, null, 'a manager reports to the admin, which is not a field')
    assert.deepEqual(
      res.body.members.map((member) => member.name),
      ['Ella Employee', 'Quiet Quinn'],
    )
    assert.equal(res.body.counts.members, 2)
    assert.ok(res.body.members.some((member) => member.id === ella.id))
    assert.ok(res.body.members.some((member) => member.id === quiet.id))
    // Nobody from Priya's team
    assert.equal(res.body.members.some((member) => member.name === 'Sam Stock'), false)
  })

  it('gives an admin the managers', async () => {
    const { asAdmin } = await shop()
    const res = await asAdmin.get('/api/team').expect(200)

    assert.deepEqual(
      res.body.members.map((member) => member.name),
      ['Max Manager', 'Priya Patel'],
    )
    assert.equal(res.body.manager, null)
  })

  it('answers an employee with no manager honestly', async () => {
    const stray = await createUser({ role: 'employee', name: 'Stray Sam' })
    const agent = await loginAs(stray)
    const res = await agent.get('/api/team').expect(200)
    assert.equal(res.body.manager, null)
  })

  it('needs a login', async () => {
    await request(app).get('/api/team').expect(401)
  })
})

describe('the session', () => {
  it('carries the manager for an employee and null for everybody else', async () => {
    const { asElla, asMax, asAdmin, max } = await shop()

    const ella = await asElla.get('/api/auth/me').expect(200)
    assert.deepEqual(ella.body.manager, { id: max.id, name: 'Max Manager', email: max.email })

    assert.equal((await asMax.get('/api/auth/me').expect(200)).body.manager, null)
    assert.equal((await asAdmin.get('/api/auth/me').expect(200)).body.manager, null)
  })
})

describe('adding somebody', () => {
  it('makes an admin choose a team for an employee', async () => {
    const { asAdmin, max } = await shop()

    const without = await asAdmin
      .post('/api/users')
      .send({ name: 'No Team', email: 'noteam@test.com', role: 'employee' })
      .expect(400)
    assert.equal(without.body.errors.managerId, 'Choose a manager')

    const withTeam = await asAdmin
      .post('/api/users')
      .send({ name: 'New Person', email: 'new@test.com', role: 'employee', managerId: max.id })
      .expect(201)
    assert.equal(withTeam.body.user.manager.id, max.id)
    assert.equal(withTeam.body.user.manager.name, 'Max Manager')
  })

  it('puts a manager’s new employee on the manager’s own team, without being asked', async () => {
    const { asMax, max } = await shop()

    const res = await asMax
      .post('/api/users')
      .send({ name: 'Mine Now', email: 'mine@test.com', role: 'employee' })
      .expect(201)

    assert.equal(res.body.user.manager.id, max.id)
    assert.equal((await User.findById(res.body.user.id)).manager.toString(), max.id)
  })

  it('refuses to let a manager add somebody to another team', async () => {
    const { asMax, priya } = await shop()
    const res = await asMax
      .post('/api/users')
      .send({ name: 'Not Yours', email: 'notyours@test.com', role: 'employee', managerId: priya.id })
      .expect(403)
    assert.match(res.body.message, /only an admin/i)
    assert.equal(await User.countDocuments({ email: 'notyours@test.com' }), 0)
  })

  it('refuses a manager for somebody who cannot have one', async () => {
    const { asAdmin, max } = await shop()
    const res = await asAdmin
      .post('/api/users')
      .send({ name: 'Top Dog', email: 'top@test.com', role: 'manager', managerId: max.id })
      .expect(400)
    assert.equal(res.body.errors.managerId, 'Only employees have a manager')
  })

  it('refuses anybody who is not an active manager', async () => {
    const { asAdmin, ella, admin } = await shop()
    const dormant = await createUser({ role: 'manager', isActive: false })

    for (const [label, id] of [
      ['an employee', ella.id],
      ['an admin', admin.id],
      ['a deactivated manager', dormant.id],
      ['somebody who does not exist', '6710c0ffee0000000000a001'],
    ]) {
      const res = await asAdmin
        .post('/api/users')
        .send({ name: 'Nope', email: `nope-${id}@test.com`, role: 'employee', managerId: id })
        .expect(400)
      assert.equal(res.body.errors.managerId, "That person isn't an active manager", `for ${label}`)
    }
  })
})

describe('a manager’s reach', () => {
  it('covers their own employees', async () => {
    const { asMax, ella } = await shop()
    const res = await asMax.patch(`/api/users/${ella.id}`).send({ name: 'Ella E.' }).expect(200)
    assert.equal(res.body.user.name, 'Ella E.')
  })

  it('stops at another manager’s employee — for every kind of change', async () => {
    const { asMax, sam } = await shop()

    const renamed = await asMax.patch(`/api/users/${sam.id}`).send({ name: 'Hacked' }).expect(403)
    assert.equal(renamed.body.message, 'You can only manage your own team')
    await asMax.patch(`/api/users/${sam.id}`).send({ isActive: false }).expect(403)
    await asMax.post(`/api/users/${sam.id}/reset-password`).expect(403)
    await asMax.delete(`/api/users/${sam.id}`).expect(403) // (admin-only anyway, but doubly so)

    assert.equal((await User.findById(sam._id)).name, 'Sam Stock')
  })

  it('does not include handing their own employee to somebody else', async () => {
    const { asMax, ella, priya, max } = await shop()
    const res = await asMax.patch(`/api/users/${ella.id}`).send({ managerId: priya.id }).expect(403)
    assert.match(res.body.message, /only an admin can move/i)
    assert.equal((await User.findById(ella._id)).manager.toString(), max.id)
  })

  it('does not include cutting an employee loose', async () => {
    const { asMax, ella, max } = await shop()
    // `managerId: null` isn't a valid id, so it never reaches the rules
    await asMax.patch(`/api/users/${ella.id}`).send({ managerId: null }).expect(400)
    assert.equal((await User.findById(ella._id)).manager.toString(), max.id)
  })
})

describe('an admin moving somebody between teams', () => {
  it('moves them and writes an entry naming both managers', async () => {
    const { asAdmin, ella, priya } = await shop()
    await Activity.deleteMany({}) // the logins above each wrote one

    const res = await asAdmin.patch(`/api/users/${ella.id}`).send({ managerId: priya.id }).expect(200)
    assert.equal(res.body.user.manager.id, priya.id)
    assert.equal((await User.findById(ella._id)).manager.toString(), priya.id)

    const entries = await Activity.find({ action: 'user.manager_changed' })
    assert.equal(entries.length, 1)
    assert.equal(entries[0].area, 'users')
    assert.equal(entries[0].actor.name, 'Ava Admin')
    assert.equal(entries[0].target.label, 'Ella Employee')
    // Names, not ids — an id in the log tells a reader nothing.
    // (Mapped to plain objects first: `changes` off a Mongoose document is a DocumentArray,
    // which deepEqual refuses to match against a plain array however equal the contents.)
    assert.deepEqual(
      entries[0].changes.map(({ field, from, to }) => ({ field, from, to })),
      [{ field: 'manager', from: 'Max Manager', to: 'Priya Patel' }],
    )
  })

  it('writes nothing when they are already on that team', async () => {
    const { asAdmin, ella, max } = await shop()
    await Activity.deleteMany({})

    await asAdmin.patch(`/api/users/${ella.id}`).send({ managerId: max.id }).expect(200)
    assert.equal(await Activity.countDocuments({ action: 'user.manager_changed' }), 0)
  })

  it('refuses to make somebody their own manager', async () => {
    const { asAdmin } = await shop()
    // Somebody has to be an employee to have a manager at all, so this is a demotion that
    // names itself. A manager with NO team, because the "move their employees first" guard
    // comes earlier — deliberately, since it is the cheaper thing to tell somebody.
    const spare = await createUser({ role: 'manager', name: 'Spare Manager' })

    const res = await asAdmin
      .patch(`/api/users/${spare.id}`)
      .send({ role: 'employee', managerId: spare.id })
      .expect(400)
    assert.equal(res.body.errors.managerId, "Somebody can't be their own manager")
    assert.equal((await User.findById(spare._id)).role, 'manager', 'nothing changed')
  })
})

describe('a role change moves somebody between levels', () => {
  it('clears the manager when an employee is promoted', async () => {
    const { asAdmin, ella } = await shop()
    const res = await asAdmin.patch(`/api/users/${ella.id}`).send({ role: 'manager' }).expect(200)

    assert.equal(res.body.user.manager, null)
    assert.equal((await User.findById(ella._id)).manager, null)
  })

  it('clears it for a promotion to admin too', async () => {
    const { asAdmin, ella } = await shop()
    await asAdmin.patch(`/api/users/${ella.id}`).send({ role: 'admin' }).expect(200)
    assert.equal((await User.findById(ella._id)).manager, null)
  })

  it('demands a manager when somebody is demoted to employee', async () => {
    const { asAdmin, priya, max } = await shop() // Priya has one employee…
    const sam = await User.findOne({ name: 'Sam Stock' })
    await asAdmin.patch(`/api/users/${sam.id}`).send({ managerId: max.id }).expect(200) // …move them away first

    const without = await asAdmin.patch(`/api/users/${priya.id}`).send({ role: 'employee' }).expect(400)
    assert.equal(without.body.errors.managerId, 'Choose a manager for them')

    const withManager = await asAdmin
      .patch(`/api/users/${priya.id}`)
      .send({ role: 'employee', managerId: max.id })
      .expect(200)
    assert.equal(withManager.body.user.manager.id, max.id)
  })
})

describe('a manager who still has a team', () => {
  it('cannot be deactivated, demoted or deleted — and the message says how many', async () => {
    const { asAdmin, max } = await shop() // Max has Ella
    await createUser({ role: 'employee', name: 'Second Person', manager: max._id })

    for (const [what, send] of [
      ['deactivated', { isActive: false }],
      ['demoted', { role: 'employee' }],
    ]) {
      const res = await asAdmin.patch(`/api/users/${max.id}`).send(send).expect(409)
      assert.equal(res.body.message, 'Move their 2 employees first.', `when being ${what}`)
    }

    const deleted = await asAdmin.delete(`/api/users/${max.id}`).expect(409)
    assert.equal(deleted.body.message, 'Move their 2 employees first.')

    // Nothing happened to him
    const after = await User.findById(max._id)
    assert.equal(after.isActive, true)
    assert.equal(after.role, 'manager')
  })

  it('says "employee" when there is only one', async () => {
    const { asAdmin, max } = await shop()
    const res = await asAdmin.patch(`/api/users/${max.id}`).send({ isActive: false }).expect(409)
    assert.equal(res.body.message, 'Move their 1 employee first.')
  })

  it('can be retired once the team has been moved', async () => {
    const { asAdmin, max, ella, priya } = await shop()

    await asAdmin.patch(`/api/users/${ella.id}`).send({ managerId: priya.id }).expect(200)
    await asAdmin.patch(`/api/users/${max.id}`).send({ isActive: false }).expect(200)

    assert.equal((await User.findById(max._id)).isActive, false)
  })
})

describe('GET /api/users', () => {
  it('shows an admin everybody, with each person’s manager', async () => {
    const { asAdmin, max } = await shop()
    const res = await asAdmin.get('/api/users').expect(200)

    assert.equal(res.body.total, 5)
    const ella = res.body.items.find((user) => user.name === 'Ella Employee')
    assert.deepEqual(ella.manager, { id: max.id, name: 'Max Manager', email: max.email })
    // A manager has none, and says so rather than leaving the field out
    assert.equal(res.body.items.find((user) => user.name === 'Max Manager').manager, null)
  })

  it('shows a manager their own team and themselves, and nobody else', async () => {
    const { asMax } = await shop()
    const res = await asMax.get('/api/users').expect(200)

    assert.deepEqual(
      res.body.items.map((user) => user.name).sort(),
      ['Ella Employee', 'Max Manager'],
    )
    assert.equal(res.body.total, 2)
  })

  it('does not let a search or a filter reach outside the team', async () => {
    const { asMax } = await shop()

    // Searching for somebody on another team finds nothing — the scope is in the query, so
    // there is no page or search term that gets past it
    const search = await asMax.get('/api/users?search=Sam').expect(200)
    assert.deepEqual(search.body.items, [])

    // Asking for another manager's team gives you your own scope back: empty
    const priya = await User.findOne({ name: 'Priya Patel' })
    const filtered = await asMax.get(`/api/users?manager=${priya.id}`).expect(200)
    assert.deepEqual(filtered.body.items, [])

    // Filtering by role can't reveal the other managers either
    const managers = await asMax.get('/api/users?role=manager').expect(200)
    assert.deepEqual(
      managers.body.items.map((user) => user.name),
      ['Max Manager'],
    )
  })

  it('lets an admin filter by team', async () => {
    const { asAdmin, max } = await shop()
    const res = await asAdmin.get(`/api/users?manager=${max.id}`).expect(200)
    assert.deepEqual(
      res.body.items.map((user) => user.name),
      ['Ella Employee'],
    )
  })

  it('is still closed to employees', async () => {
    const { asElla } = await shop()
    await asElla.get('/api/users').expect(403)
  })
})

describe('the assign-managers migration', () => {
  beforeEach(() => mock.method(console, 'log', () => {}))

  it('shares employees with no manager between the active managers', async () => {
    const max = await createUser({ role: 'manager', name: 'Max Manager' })
    const priya = await createUser({ role: 'manager', name: 'Priya Patel' })
    await createUser({ role: 'manager', name: 'Dormant Dan', isActive: false }) // not a candidate
    const names = ['Anna', 'Ben', 'Cara', 'Dev']
    for (const name of names) await createUser({ role: 'employee', name })

    await assignManagers()

    const assigned = await User.find({ role: 'employee' }).sort({ name: 1 })
    // Round-robin in name order across the two ACTIVE managers (sorted by name)
    assert.deepEqual(
      assigned.map((user) => String(user.manager)),
      [String(max._id), String(priya._id), String(max._id), String(priya._id)],
    )
  })

  it('leaves alone anybody who already has a manager', async () => {
    const max = await createUser({ role: 'manager', name: 'Max Manager' })
    const priya = await createUser({ role: 'manager', name: 'Priya Patel' })
    const placed = await createUser({ role: 'employee', name: 'Already Placed', manager: priya._id })
    await createUser({ role: 'employee', name: 'Needs One' })

    await assignManagers()

    assert.equal((await User.findById(placed._id)).manager.toString(), priya.id)
    assert.equal((await User.findById((await User.findOne({ name: 'Needs One' }))._id)).manager.toString(), max.id)
  })

  it('changes nothing the second time', async () => {
    await createUser({ role: 'manager', name: 'Max Manager' })
    const employee = await createUser({ role: 'employee', name: 'Anna' })

    await assignManagers()
    const first = await User.findById(employee._id)
    await assignManagers()
    const second = await User.findById(employee._id)

    assert.equal(String(second.manager), String(first.manager))
    assert.equal(second.updatedAt.getTime(), first.updatedAt.getTime(), 'not even touched')
  })

  it('refuses to guess when there are no managers at all', async () => {
    await createUser({ role: 'employee', name: 'Anna' })
    await assert.rejects(() => assignManagers(), /no active managers/i)
    // ...and nobody was left half-assigned
    assert.equal((await User.findOne({ name: 'Anna' })).manager, null)
  })

  it('is happy when every employee already has a manager', async () => {
    const max = await createUser({ role: 'manager' })
    await createUser({ role: 'employee', manager: max._id })
    await assignManagers() // must not throw
  })
})
