import { describe, it, before, after, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { openTestDB, clearTestDB, closeTestDB, createUser, createProduct, loginAs } from './helpers.js'
import Order from '../src/models/Order.js'

// Tests for GET /api/dashboard (API.md, section 9).

before(openTestDB)
beforeEach(clearTestDB)
after(closeTestDB)

const DAY = 24 * 60 * 60 * 1000

// First moment of a month in UTC (offset -1 = last month)
const monthStart = (offset = 0) => {
  const now = new Date()
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + offset, 1))
}

let orderCount = 0
function makeOrder({ createdAt, totalCents, itemCount = 1, status = 'delivered', refundedCents = 0, returnedCount = 0 }) {
  orderCount += 1
  return {
    orderNumber: `ORD-${90000 + orderCount}`,
    customer: { name: 'Test Customer' },
    items: [{ product: '6710c0ffee0000000000a001', name: 'P', sku: 'P', priceCents: totalCents, quantity: itemCount }],
    totalCents,
    itemCount,
    status,
    refundedCents,
    returnedCount,
    createdBy: { id: '6710c0ffee0000000000a001', name: 'Tester' },
    createdAt,
  }
}

describe('GET /api/dashboard', () => {
  it('adds up orders per month (12 months, oldest first), leaving out cancelled ones', async () => {
    const asViewer = await loginAs(await createUser({ role: 'viewer' }))
    const thisMonth = monthStart()
    const lastMonth = monthStart(-1)

    await Order.create([
      makeOrder({ createdAt: thisMonth, totalCents: 1000, itemCount: 2 }),
      makeOrder({ createdAt: thisMonth, totalCents: 500, itemCount: 1 }),
      makeOrder({ createdAt: thisMonth, totalCents: 9999, itemCount: 9, status: 'cancelled' }), // ignored
      makeOrder({ createdAt: lastMonth, totalCents: 1000, itemCount: 1 }),
      makeOrder({ createdAt: monthStart(-12), totalCents: 7777 }), // 13 months ago: too old
    ])

    const res = await asViewer.get('/api/dashboard').expect(200)
    const { monthly } = res.body

    assert.equal(monthly.length, 12)
    assert.equal(monthly.at(-1).month, thisMonth.toISOString().slice(0, 7))
    assert.deepEqual(
      { orders: monthly.at(-1).orders, revenueCents: monthly.at(-1).revenueCents, itemsSold: monthly.at(-1).itemsSold },
      { orders: 2, revenueCents: 1500, itemsSold: 3 },
    )
    assert.equal(monthly.at(-2).revenueCents, 1000)
    assert.equal(monthly.reduce((sum, m) => sum + m.revenueCents, 0), 2500) // nothing older than 12 months
    assert.match(monthly[0].label, /^[A-Z][a-z]{2}$/) // "Nov"
  })

  it('compares this month so far with the SAME days of last month', async () => {
    const asViewer = await loginAs(await createUser({ role: 'viewer' }))
    const now = Date.now()
    const thisMonth = monthStart()
    const lastMonth = monthStart(-1)
    const elapsed = now - thisMonth.getTime()
    // A moment in last month that is LATER than "today's point" (if last month still has days left)
    const later = lastMonth.getTime() + elapsed + DAY
    const lastMonthHasLaterDays = later < thisMonth.getTime()

    await Order.create([
      makeOrder({ createdAt: thisMonth, totalCents: 3000 }),
      // Inside "the same days of last month" → counts for the comparison
      makeOrder({ createdAt: lastMonth, totalCents: 2000 }),
      // Later in last month than today's point → must NOT count for the comparison
      ...(lastMonthHasLaterDays ? [makeOrder({ createdAt: new Date(later), totalCents: 50000 })] : []),
    ])

    const res = await asViewer.get('/api/dashboard').expect(200)
    const { revenueCents } = res.body.stats
    assert.equal(revenueCents.value, 3000)
    assert.equal(revenueCents.change, 50) // 3000 vs 2000 — the 50000 order is outside the window
  })

  it('subtracts refunds: revenue and items sold are what the shop really kept', async () => {
    const asViewer = await loginAs(await createUser({ role: 'viewer' }))
    await Order.create([
      makeOrder({ createdAt: monthStart(), totalCents: 5000, itemCount: 4 }),
      // Half of this one came back, so only half of it counts
      makeOrder({ createdAt: monthStart(), totalCents: 2000, itemCount: 2, refundedCents: 1000, returnedCount: 1 }),
    ])

    const res = await asViewer.get('/api/dashboard').expect(200)
    assert.equal(res.body.stats.revenueCents.value, 5000 + 2000 - 1000)
    assert.equal(res.body.stats.itemsSold.value, 4 + 2 - 1)
    // ...and the same in the monthly chart
    assert.equal(res.body.monthly.at(-1).revenueCents, 6000)
    assert.equal(res.body.monthly.at(-1).itemsSold, 5)
  })

  it('gives null (not Infinity) when last month had nothing to compare with', async () => {
    const asViewer = await loginAs(await createUser({ role: 'viewer' }))
    await Order.create(makeOrder({ createdAt: monthStart(), totalCents: 100 }))
    const res = await asViewer.get('/api/dashboard').expect(200)
    assert.equal(res.body.stats.orders.change, null)
  })

  it('lists products running low (each by its OWN reorder level), lowest first, and the newest orders', async () => {
    const asViewer = await loginAs(await createUser({ role: 'viewer' }))
    await createProduct({ name: 'Almost gone', stock: 1 }) // default reorder level: 5
    await createProduct({ name: 'Cables', stock: 12, reorderLevel: 20 }) // 12 is plenty for most, not for cables
    await createProduct({ name: 'Laptops', stock: 3, reorderLevel: 2 }) // 3 laptops are fine
    await createProduct({ name: 'Plenty', stock: 100 })
    await createProduct({ name: 'Archived', stock: 0, isActive: false })
    await Order.create(makeOrder({ createdAt: new Date(), totalCents: 100 }))

    const res = await asViewer.get('/api/dashboard').expect(200)
    assert.deepEqual(res.body.lowStock.map((p) => p.name), ['Almost gone', 'Cables'])
    assert.equal(res.body.lowStock[1].reorderLevel, 20)
    assert.equal(res.body.lowStockLimit, undefined) // gone: there's no single limit any more
    assert.equal(res.body.recentOrders.length, 1)
  })

  it('counts active users', async () => {
    const asViewer = await loginAs(await createUser({ role: 'viewer' }))
    await createUser({ isActive: false })
    const res = await asViewer.get('/api/dashboard').expect(200)
    assert.equal(res.body.stats.users.value, 1)
  })
})
