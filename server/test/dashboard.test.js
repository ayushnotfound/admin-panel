import { describe, it, before, after, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import request from 'supertest'
import { app, openTestDB, clearTestDB, closeTestDB, createUser, createProduct, loginAs } from './helpers.js'
import Order from '../src/models/Order.js'
import User from '../src/models/User.js'

// Tests for GET /api/dashboard (API.md, section 9).
//
// Since Phase 21 there are THREE dashboards behind the one endpoint, and which one you get is
// decided by the server from who is asking: an employee sees their own work (`scope: 'own'`), a
// manager their team's (`'team'`), an admin the shop's (`'shop'`). So the sums below are tested
// as an ADMIN — the shop-wide numbers they always were — and the scoping has its own block.

before(openTestDB)
beforeEach(clearTestDB)
after(closeTestDB)

const DAY = 24 * 60 * 60 * 1000
const SOMEBODY = '6710c0ffee0000000000a001' // "taken by somebody else", for the shop-wide sums

// First moment of a month in UTC (offset -1 = last month)
const monthStart = (offset = 0) => {
  const now = new Date()
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + offset, 1))
}

let orderCount = 0
function makeOrder({ createdAt, totalCents, itemCount = 1, status = 'delivered', refundedCents = 0, returnedCount = 0, by = SOMEBODY }) {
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
    // Who took the order. This is what the three dashboards are scoped by (utils/scope.js).
    createdBy: { id: by._id ?? by, name: by.name ?? 'Tester' },
    createdAt,
  }
}

describe('GET /api/dashboard', () => {
  it('adds up orders per month (12 months, oldest first), leaving out cancelled ones', async () => {
    const asAdmin = await loginAs(await createUser({ role: 'admin' }))
    const thisMonth = monthStart()
    const lastMonth = monthStart(-1)

    await Order.create([
      makeOrder({ createdAt: thisMonth, totalCents: 1000, itemCount: 2 }),
      makeOrder({ createdAt: thisMonth, totalCents: 500, itemCount: 1 }),
      makeOrder({ createdAt: thisMonth, totalCents: 9999, itemCount: 9, status: 'cancelled' }), // ignored
      makeOrder({ createdAt: lastMonth, totalCents: 1000, itemCount: 1 }),
      makeOrder({ createdAt: monthStart(-12), totalCents: 7777 }), // 13 months ago: too old
    ])

    const res = await asAdmin.get('/api/dashboard').expect(200)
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
    const asAdmin = await loginAs(await createUser({ role: 'admin' }))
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

    const res = await asAdmin.get('/api/dashboard').expect(200)
    const { revenueCents } = res.body.stats
    assert.equal(revenueCents.value, 3000)
    assert.equal(revenueCents.change, 50) // 3000 vs 2000 — the 50000 order is outside the window
  })

  it('subtracts refunds: revenue and items sold are what the shop really kept', async () => {
    const asAdmin = await loginAs(await createUser({ role: 'admin' }))
    await Order.create([
      makeOrder({ createdAt: monthStart(), totalCents: 5000, itemCount: 4 }),
      // Half of this one came back, so only half of it counts
      makeOrder({ createdAt: monthStart(), totalCents: 2000, itemCount: 2, refundedCents: 1000, returnedCount: 1 }),
    ])

    const res = await asAdmin.get('/api/dashboard').expect(200)
    assert.equal(res.body.stats.revenueCents.value, 5000 + 2000 - 1000)
    assert.equal(res.body.stats.itemsSold.value, 4 + 2 - 1)
    // ...and the same in the monthly chart
    assert.equal(res.body.monthly.at(-1).revenueCents, 6000)
    assert.equal(res.body.monthly.at(-1).itemsSold, 5)
  })

  it('gives null (not Infinity) when last month had nothing to compare with', async () => {
    const asAdmin = await loginAs(await createUser({ role: 'admin' }))
    await Order.create(makeOrder({ createdAt: monthStart(), totalCents: 100 }))
    const res = await asAdmin.get('/api/dashboard').expect(200)
    assert.equal(res.body.stats.orders.change, null)
  })

  it('lists products running low (each by its OWN reorder level), lowest first, and the newest orders', async () => {
    const asAdmin = await loginAs(await createUser({ role: 'admin' }))
    await createProduct({ name: 'Almost gone', stock: 1 }) // default reorder level: 5
    await createProduct({ name: 'Cables', stock: 12, reorderLevel: 20 }) // 12 is plenty for most, not for cables
    await createProduct({ name: 'Laptops', stock: 3, reorderLevel: 2 }) // 3 laptops are fine
    await createProduct({ name: 'Plenty', stock: 100 })
    await createProduct({ name: 'Archived', stock: 0, isActive: false })
    await Order.create(makeOrder({ createdAt: new Date(), totalCents: 100 }))

    const res = await asAdmin.get('/api/dashboard').expect(200)
    assert.deepEqual(res.body.lowStock.map((p) => p.name), ['Almost gone', 'Cables'])
    assert.equal(res.body.lowStock[1].reorderLevel, 20)
    assert.equal(res.body.lowStockLimit, undefined) // gone: there's no single limit any more
    assert.equal(res.body.recentOrders.length, 1)
  })

  it('counts active users', async () => {
    const asAdmin = await loginAs(await createUser({ role: 'admin' }))
    await createUser({ isActive: false })
    const res = await asAdmin.get('/api/dashboard').expect(200)
    assert.equal(res.body.stats.users.value, 1)
  })
})

describe('the three dashboards (Phase 21)', () => {
  // One little shop: a manager with two employees, a second manager with one, and an admin.
  async function makeShop() {
    const admin = await createUser({ role: 'admin', name: 'Ava Admin' })
    const max = await createUser({ role: 'manager', name: 'Max Manager' })
    const ella = await createUser({ role: 'employee', name: 'Ella Employee', manager: max._id })
    const sam = await createUser({ role: 'employee', name: 'Sam Shopfloor', manager: max._id })
    const other = await createUser({ role: 'manager', name: 'Other Manager' })
    const theirs = await createUser({ role: 'employee', name: 'Not My Team', manager: other._id })
    return { admin, max, ella, sam, other, theirs }
  }

  it('an employee sees only the orders they took themselves, and no management cards', async () => {
    const { max, ella } = await makeShop()
    await Order.create([
      makeOrder({ createdAt: monthStart(), totalCents: 1000, itemCount: 2, by: ella }),
      makeOrder({ createdAt: monthStart(), totalCents: 500, itemCount: 1, by: ella }),
      makeOrder({ createdAt: monthStart(), totalCents: 9000, itemCount: 9, by: max }), // her manager's
    ])

    const res = await (await loginAs(ella)).get('/api/dashboard').expect(200)

    assert.equal(res.body.scope, 'own')
    assert.equal(res.body.stats.revenueCents.value, 1500)
    assert.equal(res.body.stats.orders.value, 2)
    assert.equal(res.body.stats.itemsSold.value, 3)
    assert.equal(res.body.monthly.at(-1).revenueCents, 1500) // the chart is hers too
    // Nothing that isn't about her: no active-user count, no team size, no team table
    assert.equal(res.body.stats.users, undefined)
    assert.equal(res.body.stats.teamSize, undefined)
    assert.equal(res.body.team, undefined)
    // ...and her latest orders are only hers
    assert.equal(res.body.recentOrders.length, 2)
    assert.ok(res.body.recentOrders.every((order) => order.createdBy.name === 'Ella Employee'))
  })

  it('a manager sees their own work plus their team’s — and nobody else’s', async () => {
    const { max, ella, sam, theirs } = await makeShop()
    await Order.create([
      makeOrder({ createdAt: monthStart(), totalCents: 2000, itemCount: 2, by: max }), // their own counts
      makeOrder({ createdAt: monthStart(), totalCents: 1000, itemCount: 1, by: ella }),
      makeOrder({ createdAt: monthStart(), totalCents: 500, itemCount: 1, by: sam }),
      makeOrder({ createdAt: monthStart(), totalCents: 7777, itemCount: 7, by: theirs }), // another team
      makeOrder({ createdAt: monthStart(), totalCents: 400, itemCount: 1, by: ella, status: 'cancelled' }), // never counts
    ])

    const res = await (await loginAs(max)).get('/api/dashboard').expect(200)

    assert.equal(res.body.scope, 'team')
    assert.equal(res.body.stats.revenueCents.value, 3500) // 2000 + 1000 + 500
    assert.equal(res.body.stats.orders.value, 3)
    assert.equal(res.body.stats.teamSize.value, 3) // two employees, plus themselves
    assert.equal(res.body.stats.teamSize.change, null) // a team size has no % growth
    assert.equal(res.body.stats.users, undefined) // that card is the admin's
  })

  it('the team table: busiest first, everybody listed even with nothing, and the rows add up', async () => {
    const { max, ella } = await makeShop()
    // Sam isn't named below on purpose: he took nothing this month, and the point of the test
    // is that he is on the table anyway. Ella's order from last month doesn't belong on it.
    await Order.create([
      makeOrder({ createdAt: monthStart(), totalCents: 1000, itemCount: 2, by: ella }),
      makeOrder({ createdAt: monthStart(), totalCents: 2000, itemCount: 1, by: max }),
      makeOrder({ createdAt: monthStart(-1), totalCents: 9999, itemCount: 9, by: ella }),
    ])

    const res = await (await loginAs(max)).get('/api/dashboard').expect(200)
    const { team, stats } = res.body

    assert.deepEqual(team.map((row) => row.name), ['Max Manager', 'Ella Employee', 'Sam Shopfloor'])
    assert.deepEqual(team.map((row) => row.revenueCents), [2000, 1000, 0])
    assert.deepEqual(team.map((row) => row.orders), [1, 1, 0])
    // The manager is in the table as well as in the totals, so the two agree
    assert.equal(team.find((row) => row.isYou).name, 'Max Manager')
    assert.equal(team.reduce((sum, row) => sum + row.revenueCents, 0), stats.revenueCents.value)
    // A row carries what a manager already sees on the Users page — and nothing more
    assert.deepEqual(Object.keys(team[0]).sort(), ['id', 'isActive', 'isYou', 'itemsSold', 'lastLoginAt', 'name', 'orders', 'revenueCents', 'role'])
  })

  it('a deactivated employee is still on their manager’s dashboard', async () => {
    const { max, ella } = await makeShop()
    await Order.create(makeOrder({ createdAt: monthStart(), totalCents: 1000, by: ella }))
    await User.findByIdAndUpdate(ella._id, { isActive: false })

    const res = await (await loginAs(max)).get('/api/dashboard').expect(200)
    const row = res.body.team.find((person) => person.name === 'Ella Employee')
    assert.equal(row.isActive, false)
    assert.equal(row.revenueCents, 1000) // the work she did still counts for the team
  })

  it('an admin sees the whole shop, with no team table', async () => {
    const { admin, ella, theirs } = await makeShop()
    await Order.create([
      makeOrder({ createdAt: monthStart(), totalCents: 1000, by: ella }),
      makeOrder({ createdAt: monthStart(), totalCents: 7777, by: theirs }),
      makeOrder({ createdAt: monthStart(), totalCents: 300 }), // taken by somebody long gone
    ])

    const res = await (await loginAs(admin)).get('/api/dashboard').expect(200)

    assert.equal(res.body.scope, 'shop')
    assert.equal(res.body.stats.revenueCents.value, 1000 + 7777 + 300)
    assert.equal(res.body.stats.users.value, 6)
    assert.equal(res.body.stats.teamSize, undefined)
    assert.equal(res.body.team, undefined)
  })

  it('an order moves with the person: it counts for whoever they report to NOW', async () => {
    const { max, ella, other } = await makeShop()
    await Order.create(makeOrder({ createdAt: monthStart(), totalCents: 1000, by: ella }))

    // Max's team to start with...
    let res = await (await loginAs(max)).get('/api/dashboard').expect(200)
    assert.equal(res.body.stats.revenueCents.value, 1000)

    // ...then Ella moves to the other manager's team. The ORDER is not touched: who took it is
    // a receipt, but whose team they are on is a current fact (utils/scope.js).
    await User.findByIdAndUpdate(ella._id, { manager: other._id })

    res = await (await loginAs(max)).get('/api/dashboard').expect(200)
    assert.equal(res.body.stats.revenueCents.value, 0)
    assert.deepEqual(res.body.team.map((row) => row.name), ['Max Manager', 'Sam Shopfloor'])

    res = await (await loginAs(other)).get('/api/dashboard').expect(200)
    assert.equal(res.body.stats.revenueCents.value, 1000)
  })

  it('“running low” is the same for everybody: it is about the shelves, not about a person', async () => {
    const { ella } = await makeShop()
    await createProduct({ name: 'Almost gone', stock: 1 })

    // Ella has taken no orders at all, so every number of hers is zero...
    const res = await (await loginAs(ella)).get('/api/dashboard').expect(200)
    assert.equal(res.body.stats.orders.value, 0)
    assert.equal(res.body.stats.revenueCents.change, null)
    // ...but she is exactly the person who unpacks the delivery
    assert.deepEqual(res.body.lowStock.map((p) => p.name), ['Almost gone'])
  })

  it('needs a login: there is no dashboard without somebody to scope it to', async () => {
    await request(app).get('/api/dashboard').expect(401)
  })
})
