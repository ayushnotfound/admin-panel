import { describe, it, before, after, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { app, openTestDB, clearTestDB, closeTestDB, createUser, loginAs } from './helpers.js'
import request from 'supertest'
import Setting, { SETTINGS_ID } from '../src/models/Setting.js'
import Activity from '../src/models/Activity.js'

// The shop's own details, printed on invoices (API.md, section 12).
// The special thing about this model: there is only ever ONE document.

before(openTestDB)
beforeEach(clearTestDB)
after(closeTestDB)

describe('GET /api/settings', () => {
  it('creates the one document with its defaults the first time anyone asks', async () => {
    assert.equal(await Setting.countDocuments(), 0)

    const agent = await loginAs(await createUser({ role: 'employee' }))
    const res = await agent.get('/api/settings').expect(200)

    assert.equal(res.body.settings.storeName, 'My Store')
    assert.equal(res.body.settings.storeAddress, '')
    // The id means nothing to the browser, so it isn't sent
    assert.equal(res.body.settings.id, undefined)
    assert.equal(await Setting.countDocuments(), 1)
  })

  it('never ends up with two documents, however often it is asked', async () => {
    const agent = await loginAs(await createUser({ role: 'employee' }))
    // Five at the same moment: "update it, or insert it" is one step inside MongoDB,
    // so they can't each create their own
    await Promise.all(Array.from({ length: 5 }, () => agent.get('/api/settings').expect(200)))

    assert.equal(await Setting.countDocuments(), 1)
    assert.equal(String((await Setting.findOne())._id), String(SETTINGS_ID))
  })

  it('needs a login', async () => {
    await request(app).get('/api/settings').expect(401)
  })
})

describe('PATCH /api/settings', () => {
  it('saves the shop details and logs what changed', async () => {
    const admin = await createUser({ role: 'admin' })
    const agent = await loginAs(admin)
    await Activity.deleteMany({}) // logging in wrote an entry

    const res = await agent
      .patch('/api/settings')
      .send({ storeName: 'Bright Electronics', storeAddress: '12 Main Street\nBristol', storeEmail: ' Shop@Bright.COM ' })
      .expect(200)

    assert.equal(res.body.settings.storeName, 'Bright Electronics')
    assert.equal(res.body.settings.storeEmail, 'shop@bright.com') // trimmed and lower-cased
    assert.equal(res.body.settings.storePhone, '') // untouched fields keep their value

    const entries = await Activity.find({ action: 'settings.updated' })
    assert.equal(entries.length, 1)
    assert.equal(entries[0].area, 'settings')
    assert.equal(entries[0].target.label, 'Store details')
    assert.deepEqual(
      entries[0].changes.map((change) => change.field).sort(),
      ['storeAddress', 'storeEmail', 'storeName'],
    )
  })

  it('writes no log entry when nothing actually changed', async () => {
    const agent = await loginAs(await createUser({ role: 'admin' }))
    await agent.patch('/api/settings').send({ storeName: 'Same Name' }).expect(200)
    await Activity.deleteMany({})

    await agent.patch('/api/settings').send({ storeName: 'Same Name' }).expect(200)
    assert.equal(await Activity.countDocuments({ action: 'settings.updated' }), 0)
  })

  it('allows clearing a line, but refuses a name that is too short or a broken email', async () => {
    const agent = await loginAs(await createUser({ role: 'admin' }))
    await agent.patch('/api/settings').send({ storeAddress: '' }).expect(200)

    const short = await agent.patch('/api/settings').send({ storeName: 'A' }).expect(400)
    assert.match(short.body.errors.storeName, /at least 2/)

    const email = await agent.patch('/api/settings').send({ storeEmail: 'not-an-email' }).expect(400)
    assert.match(email.body.errors.storeEmail, /valid email/)
  })

  it('is admin-only — a manager gets 403', async () => {
    const agent = await loginAs(await createUser({ role: 'manager' }))
    await agent.patch('/api/settings').send({ storeName: 'Nope' }).expect(403)
  })
})
