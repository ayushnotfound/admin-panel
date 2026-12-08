import { describe, it, before, after, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { openTestDB, clearTestDB, closeTestDB, createUser, createProduct, loginAs } from './helpers.js'
import Order from '../src/models/Order.js'
import Discount from '../src/models/Discount.js'
import Customer from '../src/models/Customer.js'
import WeeklyReport from '../src/models/WeeklyReport.js'

// The PERMISSION MATRIX: every role × every protected endpoint.
// It answers one question per cell: "is this role let through the door, or stopped with 403?"
// If someone changes a permission by accident, a cell here turns red.
//
// Every case gets fresh things to act on: an *employee* (the lowest rank there is, so the
// user rank rules never get in the way), a product with stock, and a pending order. That way
// a 403 can only come from the permission check itself.

before(openTestDB)
beforeEach(clearTestDB)
after(closeTestDB)

const ALL = ['admin', 'manager', 'employee']
const STAFF = ['admin', 'manager']
const SELLERS = ['admin', 'manager', 'employee']
let unique = 0

async function makeTargets(actor) {
  // A spare manager, so there is somebody to be the new employee's boss
  const manager = await createUser({ role: 'manager', name: `Spare Manager ${++unique}` })
  // The employee being acted ON. Since Phase 19 a manager may only manage THEIR OWN team, so
  // when the actor is a manager the target has to be on it — otherwise every manager row in
  // this matrix would fail on the team rule and tell us nothing about the permission.
  const user = await createUser({
    role: 'employee',
    manager: actor.role === 'manager' ? actor._id : manager._id,
  })
  const product = await createProduct({ stock: 100 })
  const discount = await Discount.create({ code: `MXD-${++unique}`, type: 'percent', value: 500 })
  // Owned by the ACTOR, for the same reason the employee above is on their team: since Phase 23
  // a record outside your scope answers 404, so without this every manager and employee row
  // below would fail on the scope rule and tell us nothing about the permission.
  const customer = await Customer.create({
    name: `Matrix Record ${++unique}`,
    email: `matrix.record${unique}@test.com`,
    owner: actor._id,
    createdBy: { id: user._id, name: user.name },
  })
  // Taken by the ACTOR, for the third time the same reason: since Phase 24 an order outside
  // your scope answers 404, and a 404 would tell us nothing about whether the role is allowed
  // through the door. (An employee's own order is in everybody's scope above them, because the
  // employee here reports to the manager when the actor is one.)
  const order = await Order.create({
    orderNumber: `ORD-${80000 + ++unique}`,
    customer: { name: 'Matrix Customer' },
    items: [{ product: product._id, name: product.name, sku: product.sku, priceCents: 100, quantity: 1 }],
    totalCents: 100,
    itemCount: 1,
    createdBy: { id: actor._id, name: actor.name },
  })
  // A weekly report written by somebody ELSE (the employee above), because you can never
  // review your own — that is a rule about the action, not about the role, and a 403 from it
  // would look exactly like the permission being missing (Phase 25).
  const report = await WeeklyReport.create({
    week: '2026-W44',
    author: { id: user._id, name: user.name },
    highlights: 'Matrix week',
  })
  return { user, manager, product, order, discount, customer, report }
}

const endpoints = [
  // Settings & users
  { method: 'get', path: () => '/api/roles', allowed: ['admin'] },
  { method: 'get', path: () => '/api/users', allowed: STAFF },
  {
    method: 'post',
    path: () => '/api/users',
    // A manager must NOT name a manager (their new employee joins their own team, and naming
    // somebody else is a 403 by design); an admin must name one. So the body depends on the
    // actor — which is why the builder gets it.
    body: (t, actor) => ({
      name: 'New Person',
      email: `new${++unique}@test.com`,
      role: 'employee',
      managerId: actor.role === 'manager' ? undefined : t.manager.id,
    }),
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

  // Customers: SEEING them is the same permission as viewing orders (the page shows the
  // orders' own details, added up). Writing a RECORD down needs `manage_own_customers`, which
  // employees have too — the person at the counter is the one who hears the new phone number.
  { method: 'get', path: () => '/api/customers', allowed: ALL },
  {
    method: 'post',
    path: () => '/api/customers',
    body: () => ({ name: 'Matrix Lead', email: `matrix.lead${++unique}@test.com` }),
    allowed: SELLERS,
  },
  {
    method: 'patch',
    path: (t) => `/api/customers/${t.customer.id}`,
    body: () => ({ company: 'Matrix Ltd' }),
    allowed: SELLERS,
  },
  // Handing one over is a step up: organising the shop's work rather than doing it.
  {
    method: 'post',
    path: (t) => `/api/customers/${t.customer.id}/assign`,
    body: (t) => ({ ownerId: t.user.id }),
    allowed: STAFF,
  },
  { method: 'delete', path: (t) => `/api/customers/${t.customer.id}`, allowed: SELLERS },

  // Weekly reports (Phase 25). WRITING your own needs nothing beyond `view_reports`, which
  // every role has — reading a colleague's week and replying to it is the step up.
  { method: 'get', path: () => '/api/weekly-reports', allowed: ALL },
  { method: 'post', path: () => '/api/weekly-reports', body: () => ({ week: '2026-W44', highlights: 'Mine' }), allowed: ALL },
  {
    method: 'post',
    path: (t) => `/api/weekly-reports/${t.report.id}/review`,
    body: () => ({ comment: 'Read it' }),
    allowed: STAFF,
  },

  // Dashboard
  { method: 'get', path: () => '/api/dashboard', allowed: ALL },

  // Reports: everyone may read the numbers, but a CSV file leaves the building
  { method: 'get', path: () => '/api/reports', allowed: ALL },
  { method: 'get', path: () => '/api/reports/orders.csv', allowed: STAFF },
  { method: 'get', path: () => '/api/reports/products.csv', allowed: STAFF },
  { method: 'get', path: () => '/api/reports/customers.csv', allowed: STAFF },
  // The weekly report reads like the rest of Reports; its file leaves the building like the rest
  { method: 'get', path: () => '/api/reports/weekly', allowed: ALL },
  { method: 'get', path: () => '/api/reports/weekly.csv', allowed: STAFF },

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

  // The notification bell. Open to everyone who can log in — on purpose: it has no
  // permission of its own, and instead each KIND of item inside it is gated by the
  // permission for the page it links to (notificationsController.js). These two rows are
  // here so that stays a deliberate decision rather than something nobody noticed.
  { method: 'get', path: () => '/api/notifications', allowed: ALL },
  { method: 'post', path: () => '/api/notifications/seen', allowed: ALL },

  // ----- Chat -----
  // Everybody may chat: there is no `use_chat` permission, because a shop where some staff
  // can't be messaged has a broken phone. What is gated by ROLE is starting a GROUP; and
  // everything else about a conversation is gated by MEMBERSHIP, which this matrix can't
  // ask about (a non-member gets 404, not 403 — see chat.test.js for those).
  { method: 'get', path: () => '/api/chat/conversations', allowed: ALL },
  { method: 'get', path: () => '/api/chat/users', allowed: ALL },
  { method: 'get', path: () => '/api/chat/search?search=hello', allowed: ALL },
  {
    method: 'post',
    path: () => '/api/chat/conversations/direct',
    body: (t) => ({ userId: t.user.id }),
    allowed: ALL,
  },
  {
    method: 'post',
    path: () => '/api/chat/conversations/group',
    body: (t) => ({ name: `Matrix group ${++unique}`, memberIds: [t.user.id] }),
    allowed: STAFF,
  },

  // Shop details: everyone may read them (the invoice needs them), only admins may change them
  { method: 'get', path: () => '/api/settings', allowed: ALL },
  { method: 'patch', path: () => '/api/settings', body: () => ({ storeName: 'Matrix Store' }), allowed: ['admin'] },
]

// The path with ":id" placeholders, for the test names
const placeholders = {
  user: { id: ':id' },
  manager: { id: ':managerId' },
  product: { id: ':id' },
  order: { id: ':id' },
  discount: { id: ':id', code: 'CODE' },
  customer: { id: ':id' },
  report: { id: ':id' },
}

describe('permission matrix', () => {
  for (const endpoint of endpoints) {
    for (const role of ALL) {
      const shouldPass = endpoint.allowed.includes(role)
      const label = `${endpoint.method.toUpperCase()} ${endpoint.path(placeholders)} ${endpoint.label ?? ''}`.trim()

      it(`${label} — ${role} ${shouldPass ? 'is allowed' : 'gets 403'}`, async () => {
        const actor = await createUser({ role })
        const agent = await loginAs(actor)
        // The actor is handed over because some rows depend on who is asking: a manager
        // creating an employee gets their own team automatically, while an admin has to name
        // one (Phase 19).
        const targets = await makeTargets(actor)

        let req = agent[endpoint.method](endpoint.path(targets))
        if (endpoint.body) req = req.send(endpoint.body(targets, actor))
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
