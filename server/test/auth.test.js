import { describe, it, before, after, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import request from 'supertest'
import jwt from 'jsonwebtoken'
import { app, openTestDB, clearTestDB, closeTestDB, createUser, loginAs, cookieFrom, PASSWORD } from './helpers.js'
import { env } from '../src/config/env.js'
import User from '../src/models/User.js'

// Tests for everything under /api/auth (see API.md, section 4).
// Run them with: npm test

before(openTestDB)
beforeEach(clearTestDB)
after(closeTestDB)

describe('GET /api/health', () => {
  it('says the server and database are up', async () => {
    const res = await request(app).get('/api/health').expect(200)
    assert.deepEqual(res.body, { status: 'ok', database: 'connected' })
  })
})

describe('errors', () => {
  it('answers unknown routes with a JSON 404', async () => {
    const res = await request(app).get('/api/does-not-exist').expect(404)
    assert.match(res.body.message, /Route not found/)
  })

  it('answers broken JSON with a 400', async () => {
    const res = await request(app)
      .post('/api/auth/login')
      .set('Content-Type', 'application/json')
      .send('{"email": ')
      .expect(400)
    assert.equal(res.body.message, 'The request body is not valid JSON')
  })
})

describe('POST /api/auth/login', () => {
  it('logs in and returns the session, without the password hash', async () => {
    const user = await createUser({ role: 'manager', email: 'max@test.com' })
    const res = await request(app).post('/api/auth/login').send({ email: 'max@test.com', password: PASSWORD }).expect(200)

    assert.equal(res.body.user.id, user.id)
    assert.equal(res.body.user.role, 'manager')
    assert.equal(res.body.user.passwordHash, undefined)
    assert.equal(res.body.user.tokenVersion, undefined)
    assert.ok(res.body.permissions.includes('manage_users'))
    assert.ok(!res.body.permissions.includes('delete_users'))
    assert.deepEqual(res.body.assignableRoles, ['employee', 'viewer'])
  })

  it('sets two httpOnly, SameSite=Strict cookies — the refresh one only for /api/auth', async () => {
    const user = await createUser()
    const res = await request(app).post('/api/auth/login').send({ email: user.email, password: PASSWORD })
    const [access, refresh] = ['access_token', 'refresh_token'].map((name) =>
      res.headers['set-cookie'].find((c) => c.startsWith(`${name}=`)),
    )
    assert.match(access, /HttpOnly/)
    assert.match(access, /SameSite=Strict/)
    assert.match(access, /Path=\/;/)
    assert.match(refresh, /HttpOnly/)
    assert.match(refresh, /Path=\/api\/auth/)
  })

  it('ignores spaces and capital letters in the email', async () => {
    await createUser({ email: 'ava@test.com' })
    await request(app).post('/api/auth/login').send({ email: '  AVA@Test.com ', password: PASSWORD }).expect(200)
  })

  it('gives the same 401 for a wrong password and an unknown email', async () => {
    const user = await createUser()
    const wrongPassword = await request(app).post('/api/auth/login').send({ email: user.email, password: 'nope' })
    const unknownEmail = await request(app).post('/api/auth/login').send({ email: 'ghost@test.com', password: PASSWORD })

    assert.equal(wrongPassword.status, 401)
    assert.equal(unknownEmail.status, 401)
    assert.equal(wrongPassword.body.message, unknownEmail.body.message)
    assert.equal(wrongPassword.headers['set-cookie'], undefined)
  })

  it('explains which fields are wrong (400)', async () => {
    const res = await request(app).post('/api/auth/login').send({ email: 'not-an-email' }).expect(400)
    assert.equal(res.body.errors.email, 'Enter a valid email address')
    assert.equal(res.body.errors.password, 'Password is required')
  })

  it('refuses a MongoDB operator instead of an email (NoSQL injection)', async () => {
    await createUser()
    await request(app).post('/api/auth/login').send({ email: { $ne: '' }, password: PASSWORD }).expect(400)
  })

  it('refuses deactivated accounts (403)', async () => {
    const user = await createUser({ isActive: false })
    const res = await request(app).post('/api/auth/login').send({ email: user.email, password: PASSWORD }).expect(403)
    assert.match(res.body.message, /deactivated/)
  })
})

describe('GET /api/auth/me', () => {
  it('returns { user: null } (not an error) when there are no cookies at all', async () => {
    const res = await request(app).get('/api/auth/me').expect(200)
    assert.deepEqual(res.body, { user: null })
  })

  it('returns the logged-in user', async () => {
    const user = await createUser({ role: 'employee' })
    const agent = await loginAs(user)
    const res = await agent.get('/api/auth/me').expect(200)
    assert.equal(res.body.user.email, user.email)
    assert.deepEqual(res.body.assignableRoles, [])
  })

  it('reads the role from the database on every request, so changes apply at once', async () => {
    const user = await createUser({ role: 'manager' })
    const agent = await loginAs(user)
    await User.updateOne({ _id: user.id }, { role: 'viewer' })

    const res = await agent.get('/api/auth/me').expect(200)
    assert.equal(res.body.user.role, 'viewer')
    assert.ok(!res.body.permissions.includes('manage_users'))
  })

  it('stops working as soon as the user is deactivated', async () => {
    const user = await createUser()
    const agent = await loginAs(user)
    await User.updateOne({ _id: user.id }, { isActive: false })
    await agent.get('/api/auth/me').expect(401)
  })

  it('rejects an expired access token with 401 (so React refreshes)', async () => {
    const user = await createUser()
    const expired = jwt.sign({}, env.jwtAccessSecret, { subject: user.id, expiresIn: -10 })
    await request(app).get('/api/auth/me').set('Cookie', `access_token=${expired}`).expect(401)
  })

  it('rejects a token signed with the wrong secret (a forgery)', async () => {
    const user = await createUser({ role: 'admin' })
    const forged = jwt.sign({}, 'guessed-secret', { subject: user.id, expiresIn: '15m' })
    await request(app).get('/api/auth/me').set('Cookie', `access_token=${forged}`).expect(401)
  })
})

describe('POST /api/auth/refresh', () => {
  it('gives new cookies when the refresh token is valid', async () => {
    const user = await createUser()
    const login = await request(app).post('/api/auth/login').send({ email: user.email, password: PASSWORD })
    const refreshCookie = cookieFrom(login, 'refresh_token')

    const res = await request(app).post('/api/auth/refresh').set('Cookie', refreshCookie).expect(204)
    const newAccess = cookieFrom(res, 'access_token')
    assert.ok(newAccess)

    // The new day pass works
    const me = await request(app).get('/api/auth/me').set('Cookie', newAccess).expect(200)
    assert.equal(me.body.user.id, user.id)
  })

  it('says 401 without a refresh cookie', async () => {
    await request(app).post('/api/auth/refresh').expect(401)
  })

  it('refuses deactivated users', async () => {
    const user = await createUser()
    const login = await request(app).post('/api/auth/login').send({ email: user.email, password: PASSWORD })
    await User.updateOne({ _id: user.id }, { isActive: false })
    await request(app).post('/api/auth/refresh').set('Cookie', cookieFrom(login, 'refresh_token')).expect(401)
  })
})

describe('POST /api/auth/logout', () => {
  it('clears the cookies and cancels the old refresh token on every device', async () => {
    const user = await createUser()
    const login = await request(app).post('/api/auth/login').send({ email: user.email, password: PASSWORD })
    const stolenRefresh = cookieFrom(login, 'refresh_token') // imagine someone copied it

    const res = await request(app).post('/api/auth/logout').set('Cookie', stolenRefresh).expect(204)
    assert.match(cookieFrom(res, 'access_token'), /^access_token=$/) // emptied

    // The copied refresh token no longer works
    await request(app).post('/api/auth/refresh').set('Cookie', stolenRefresh).expect(401)
  })

  it('works even when not logged in', async () => {
    await request(app).post('/api/auth/logout').expect(204)
  })
})

describe('PATCH /api/auth/me', () => {
  it('changes your own name and phone, but never your role', async () => {
    const user = await createUser({ role: 'viewer' })
    const agent = await loginAs(user)
    const res = await agent
      .patch('/api/auth/me')
      .send({ name: '  Vic Viewer ', phone: '+1 555 0100', role: 'admin', isActive: false })
      .expect(200)

    assert.equal(res.body.user.name, 'Vic Viewer')
    assert.equal(res.body.user.phone, '+1 555 0100')
    assert.equal(res.body.user.role, 'viewer')
    assert.equal(res.body.user.isActive, true)
  })

  it('needs a login', async () => {
    await request(app).patch('/api/auth/me').send({ name: 'Nobody' }).expect(401)
  })
})

describe('POST /api/auth/change-password', () => {
  it('changes the password; the old one stops working', async () => {
    const user = await createUser()
    const agent = await loginAs(user)
    await agent.post('/api/auth/change-password').send({ currentPassword: PASSWORD, newPassword: 'Br4nd-new-pass' }).expect(200)

    await request(app).post('/api/auth/login').send({ email: user.email, password: PASSWORD }).expect(401)
    await request(app).post('/api/auth/login').send({ email: user.email, password: 'Br4nd-new-pass' }).expect(200)
  })

  it('keeps this device logged in but logs out the others', async () => {
    const user = await createUser()
    const otherDevice = await request(app).post('/api/auth/login').send({ email: user.email, password: PASSWORD })
    const thisDevice = await loginAs(user)

    await thisDevice.post('/api/auth/change-password').send({ currentPassword: PASSWORD, newPassword: 'Br4nd-new-pass' }).expect(200)

    await thisDevice.get('/api/auth/me').expect(200)
    await request(app).post('/api/auth/refresh').set('Cookie', cookieFrom(otherDevice, 'refresh_token')).expect(401)
  })

  it('answers a wrong current password with 400 (not 401, which would log the user out)', async () => {
    const user = await createUser()
    const agent = await loginAs(user)
    const res = await agent
      .post('/api/auth/change-password')
      .send({ currentPassword: 'wrong', newPassword: 'Br4nd-new-pass' })
      .expect(400)
    assert.equal(res.body.errors.currentPassword, 'Current password is wrong')
  })

  it('enforces the password rule', async () => {
    const user = await createUser()
    const agent = await loginAs(user)
    const cases = [
      ['short1', 'Password must be at least 8 characters'],
      ['onlyletters', 'Password needs at least one number'],
      ['12345678', 'Password needs at least one letter'],
      [`a1${'x'.repeat(71)}`, 'Password is too long (72 characters at most)'],
    ]
    for (const [newPassword, message] of cases) {
      const res = await agent.post('/api/auth/change-password').send({ currentPassword: PASSWORD, newPassword }).expect(400)
      assert.equal(res.body.errors.newPassword, message)
    }
  })

  it('refuses a new password equal to the current one', async () => {
    const user = await createUser()
    const agent = await loginAs(user)
    const res = await agent.post('/api/auth/change-password').send({ currentPassword: PASSWORD, newPassword: PASSWORD }).expect(400)
    assert.match(res.body.errors.newPassword, /different/)
  })
})

describe('temporary passwords (mustChangePassword)', () => {
  it('only allows /me and change-password until a new password is chosen', async () => {
    const user = await createUser({ role: 'admin', mustChangePassword: true })
    const agent = await loginAs(user)

    const me = await agent.get('/api/auth/me').expect(200)
    assert.equal(me.body.user.mustChangePassword, true)

    const blocked = await agent.get('/api/roles').expect(403)
    assert.equal(blocked.body.code, 'PASSWORD_CHANGE_REQUIRED')
    await agent.patch('/api/auth/me').send({ name: 'New Name' }).expect(403)

    const changed = await agent
      .post('/api/auth/change-password')
      .send({ currentPassword: PASSWORD, newPassword: 'My-0wn-password' })
      .expect(200)
    assert.equal(changed.body.user.mustChangePassword, false)

    await agent.get('/api/roles').expect(200)
  })
})
