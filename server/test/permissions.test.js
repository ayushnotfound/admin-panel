import { describe, it, before, after, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { openTestDB, clearTestDB, closeTestDB, createUser, createProduct, loginAs } from './helpers.js'
import Order from '../src/models/Order.js'
import Discount from '../src/models/Discount.js'

// The PERMISSION MATRIX: every role × every protected endpoint.
// It answers one question per cell: "is this role let through the door, or stopped with 403?"
// If someone changes a permission by accident, a cell here turns red.
//
// Every case gets fresh things to act on: a *viewer* (the lowest rank, so the user rank rules
// never get in the way), a product with stock, and a pending order. That way a 403 can only
// come from the permission check itself.

before(openTestDB)
beforeEach(clearTestDB)
after(closeTestDB)

const ALL = ['admin', 'manager', 'employee', 'viewer']
const STAFF = ['admin', 'manager']
const SELLERS = ['admin', 'manager', 'employee']
let unique = 0

async function makeTargets() {
  const user = await createUser({ role: 'viewer' })
  const product = await createProduct({ stock: 100 })
  const discount = await Discount.create({ code: `MXD-${++unique}`, type: 'percent', value: 500 })
  const order = await Order.create({
    orderNumber: `ORD-${80000 + ++unique}`,
    customer: { name: 'Matrix Customer' },
    items: [{ product: product._id, name: product.name, sku: product.sku, priceCents: 100, quantity: 1 }],
    totalCents: 100,
    itemCount: 1,
    createdBy: { id: user._id, name: user.name },
  })
  return { user, product, order, discount }
}

const endpoints = [
  // Settings & users
  { method: 'get', path: () => '/api/roles', allowed: ['admin'] },
  { method: 'get', path: () => '/api/users', allowed: STAFF },
  {
    method: 'post',
    path: () => '/api/users',
    body: () => ({ name: 'New Person', email: `new${++unique}@test.com`, role: 'viewer' }),
    allowed: STAFF,
  },
  { method: 'patch', path: (t) => `/api/users/${t.user.id}`, body: () => ({ name: 'Renamed' }), allowed: STAFF },
  { method: 'post', path: (t) => `/api/users/${t.user.id}/reset-password`, allowed: STAFF },
  { method: 'delete', path: (t) => `/api/users/${t.user.id}`, allowed: ['admin'] },

  // Products
  { method: 'get', path: () => '/api/products', allowed: ALL },
  { method: 'get', path: () => '/api/products/categories', allowed: ALL },
  { method: 'get', path: (t) => `/api/products/${t.product.id}`, allowed: ALL },
  {
    method: 'post',
    path: () => '/api/products',
    body: () => ({ name: 'Matrix Product', sku: `MX-${++unique}`, category: 'Tests', priceCents: 100, stock: 1 }),
    allowed: STAFF,
  },
  { method: 'patch', path: (t) => `/api/products/${t.product.id}`, body: () => ({ priceCents: 777 }), allowed: STAFF },
  // Stock: employees adjust it too (they unpack the deliveries); everyone can read the history
  {
    method: 'post',
    path: (t) => `/api/products/${t.product.id}/adjust-stock`,
    body: () => ({ reason: 'received', quantity: 5 }),
    allowed: SELLERS,
  },
  { method: 'get', path: (t) => `/api/products/${t.product.id}/stock-history`, allowed: ALL },

  // Orders
  { method: 'get', path: () => '/api/orders', allowed: ALL },
  { method: 'get', path: (t) => `/api/orders/${t.order.id}`, allowed: ALL },
  {
    method: 'post',
    path: () => '/api/orders',
    body: (t) => ({ customer: { name: 'Matrix Customer' }, items: [{ productId: t.product.id, quantity: 1 }] }),
    allowed: SELLERS,
  },
  { method: 'patch', path: (t) => `/api/orders/${t.order.id}`, body: () => ({ notes: 'Matrix note' }), allowed: SELLERS },
  { method: 'patch', path: (t) => `/api/orders/${t.order.id}/status`, body: () => ({ status: 'paid' }), allowed: SELLERS, label: '(paid)' },
  { method: 'patch', path: (t) => `/api/orders/${t.order.id}/status`, body: () => ({ status: 'cancelled' }), allowed: STAFF, label: '(cancel)' },
  // Taking a return pays money back: admins and managers only. The order is `pending` here, so
  // the ones who ARE allowed get a 409 ("only delivered orders") — still not a 403, which is
  // what this matrix asks about.
  {
    method: 'post',
    path: (t) => `/api/orders/${t.order.id}/returns`,
    body: (t) => ({ items: [{ productId: t.product.id, quantity: 1 }], reason: 'damaged', restock: false }),
    allowed: STAFF,
    expectWhenAllowed: 409,
  },

  // Customers (built from orders, so the same permission as viewing orders)
  { method: 'get', path: () => '/api/customers', allowed: ALL },

  // Dashboard
  { method: 'get', path: () => '/api/dashboard', allowed: ALL },

  // Reports: everyone may read the numbers, but a CSV file leaves the building
  { method: 'get', path: () => '/api/reports', allowed: ALL },
  { method: 'get', path: () => '/api/reports/orders.csv', allowed: STAFF },
  { method: 'get', path: () => '/api/reports/products.csv', allowed: STAFF },
  { method: 'get', path: () => '/api/reports/customers.csv', allowed: STAFF },

  // Discount codes: managing them is for admins and managers; "would this code work?" is for
  // anyone who may take an order
  { method: 'get', path: () => '/api/discounts', allowed: STAFF },
  {
    method: 'post',
    path: () => '/api/discounts',
    body: () => ({ code: `MATRIX-${++unique}`, type: 'percent', value: 500 }),
    allowed: STAFF,
  },
  { method: 'patch', path: (t) => `/api/discounts/${t.discount.id}`, body: () => ({ isActive: false }), allowed: STAFF },
  {
    method: 'post',
    path: () => '/api/discounts/check',
    body: (t) => ({ code: t.discount.code, subtotalCents: 1000 }),
    allowed: SELLERS,
  },

  // Activity log
  { method: 'get', path: () => '/api/activity', allowed: ['admin'] },

  // Shop details: everyone may read them (the invoice needs them), only admins may change them
  { method: 'get', path: () => '/api/settings', allowed: ALL },
  { method: 'patch', path: () => '/api/settings', body: () => ({ storeName: 'Matrix Store' }), allowed: ['admin'] },
]

// The path with ":id" placeholders, for the test names
const placeholders = {
  user: { id: ':id' },
  product: { id: ':id' },
  order: { id: ':id' },
  discount: { id: ':id', code: 'CODE' },
}

describe('permission matrix', () => {
  for (const endpoint of endpoints) {
    for (const role of ALL) {
      const shouldPass = endpoint.allowed.includes(role)
      const label = `${endpoint.method.toUpperCase()} ${endpoint.path(placeholders)} ${endpoint.label ?? ''}`.trim()

      it(`${label} — ${role} ${shouldPass ? 'is allowed' : 'gets 403'}`, async () => {
        const agent = await loginAs(await createUser({ role }))
        const targets = await makeTargets()

        let req = agent[endpoint.method](endpoint.path(targets))
        if (endpoint.body) req = req.send(endpoint.body(targets))
        const res = await req

        if (shouldPass) {
          // Normally "allowed" means any success. A few endpoints can't succeed on a fresh
          // target (you can't return a pending order), so they say which status to expect —
          // the point is that the door was open, not that the action made sense.
          if (endpoint.expectWhenAllowed) {
            assert.equal(res.status, endpoint.expectWhenAllowed, `got ${res.status}: ${res.body.message}`)
          } else {
            assert.ok(res.status < 400, `expected success, got ${res.status}: ${res.body.message}`)
          }
        } else {
          assert.equal(res.status, 403)
        }
      })
    }
  }
})
