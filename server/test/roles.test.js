import { describe, it, before, after, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import request from 'supertest'
import { app, openTestDB, clearTestDB, closeTestDB, createUser, loginAs } from './helpers.js'
import { ROLES, PERMISSIONS, permissionsFor, assignableRolesFor } from '../src/config/roles.js'

// Tests for the roles table (src/config/roles.js) and GET /api/roles.

before(openTestDB)
beforeEach(clearTestDB)
after(closeTestDB)

describe('the roles table', () => {
  // The exact table from API.md, section 2. If someone changes roles.js by accident, this fails.
  const expected = {
    admin: Object.keys(PERMISSIONS),
    manager: ['view_reports', 'view_products', 'manage_products', 'adjust_stock', 'view_orders', 'create_orders', 'update_orders', 'cancel_orders', 'manage_returns', 'manage_discounts', 'export_data', 'view_users', 'manage_users'],
    employee: ['view_reports', 'view_products', 'adjust_stock', 'view_orders', 'create_orders', 'update_orders'],
    viewer: ['view_reports', 'view_products', 'view_orders'],
  }

  for (const role of ROLES) {
    it(`gives ${role} exactly the permissions from API.md`, () => {
      assert.deepEqual([...permissionsFor(role)].sort(), [...expected[role]].sort())
    })
  }

  it('lets admins hand out every role, managers only lower ones, others none', () => {
    assert.deepEqual(assignableRolesFor('admin'), ['admin', 'manager', 'employee', 'viewer'])
    assert.deepEqual(assignableRolesFor('manager'), ['employee', 'viewer'])
    assert.deepEqual(assignableRolesFor('employee'), [])
    assert.deepEqual(assignableRolesFor('viewer'), [])
  })

  it('gives an unknown role no permissions at all', () => {
    assert.deepEqual(permissionsFor('superuser'), [])
  })
})

describe('GET /api/roles', () => {
  it('needs a login', async () => {
    await request(app).get('/api/roles').expect(401)
  })

  for (const role of ['manager', 'employee', 'viewer']) {
    it(`is forbidden for ${role}s`, async () => {
      const agent = await loginAs(await createUser({ role }))
      await agent.get('/api/roles').expect(403)
    })
  }

  it('returns the full table to admins', async () => {
    const agent = await loginAs(await createUser({ role: 'admin' }))
    const res = await agent.get('/api/roles').expect(200)

    assert.deepEqual(res.body.roles, ['admin', 'manager', 'employee', 'viewer'])
    assert.equal(res.body.permissions.length, Object.keys(PERMISSIONS).length)
    assert.deepEqual(res.body.permissions[0], { key: 'view_reports', label: 'View dashboard & reports' })
    assert.deepEqual(res.body.rolePermissions.viewer, ['view_reports', 'view_products', 'view_orders'])
  })
})
