import { describe, it, before, after } from 'node:test'
import assert from 'node:assert/strict'
import request from 'supertest'
import { app, openTestDB, clearTestDB, closeTestDB, createUser, PASSWORD } from './helpers.js'

// Lives in its own file on purpose: each test file runs in a fresh process,
// so the login counter starts at 0 here and the other files never hit the limit.

before(async () => {
  await openTestDB()
  await clearTestDB()
})
after(closeTestDB)

describe('login rate limit', () => {
  it('blocks the 11th failed login within 15 minutes (429)', async () => {
    const user = await createUser()

    // A successful login doesn't count
    await request(app).post('/api/auth/login').send({ email: user.email, password: PASSWORD }).expect(200)

    for (let attempt = 1; attempt <= 10; attempt++) {
      await request(app).post('/api/auth/login').send({ email: user.email, password: 'wrong' }).expect(401)
    }

    // Now even the RIGHT password is refused — the attacker can't keep guessing
    const res = await request(app).post('/api/auth/login').send({ email: user.email, password: PASSWORD }).expect(429)
    assert.match(res.body.message, /Too many login attempts/)
  })
})
