import { describe, it, before, after, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import request from 'supertest'
import { app, openTestDB, clearTestDB, closeTestDB, createUser, createProduct, loginAs } from './helpers.js'
import Order from '../src/models/Order.js'
import { weekKey, weekStart, weekFromKey, weekInfo, currentWeekKey } from '../src/utils/weeks.js'

// Tests for the weekly report (API.md, section 13): real calendar weeks, Monday to Sunday,
// worked out from the orders every time.
//
// The ones that count orders log in as an ADMIN, whose scope is the whole shop. The subject
// here is which days land in which week, and since Phase 24 a report only covers your own
// scope — an employee asking about orders a stand-in id took would get seven empty days and
// prove nothing about weeks. WHO SEES WHAT has tests of its own, in `scope.test.js`.

before(openTestDB)
beforeEach(clearTestDB)
after(closeTestDB)

const DAY_MS = 24 * 60 * 60 * 1000
const at = (iso) => new Date(`${iso}T12:00:00.000Z`) // midday, so no time zone can shift the day

let orderCount = 0
function makeOrder({ createdAt, totalCents = 1000, itemCount = 1, status = 'delivered', by = 'Tester', refundedCents = 0, returnedCount = 0, product }) {
  orderCount += 1
  return {
    orderNumber: `ORD-${70000 + orderCount}`,
    customer: { name: 'Week Customer' },
    items: [
      {
        product: product?._id ?? '6710c0ffee0000000000b001',
        name: product?.name ?? 'Thing',
        sku: product?.sku ?? 'THING',
        priceCents: Math.round(totalCents / itemCount),
        quantity: itemCount,
        returnedQuantity: returnedCount,
      },
    ],
    totalCents,
    itemCount,
    status,
    refundedCents,
    returnedCount,
    createdBy: { id: '6710c0ffee0000000000b001', name: by },
    createdAt,
  }
}

// ----- The arithmetic, on its own -----
describe('ISO weeks (utils/weeks.js)', () => {
  it('a week runs Monday to Sunday, whichever day you ask about', () => {
    // 2026-10-26 is a Monday; 2026-11-01 is the Sunday that ends the same week
    for (const day of ['2026-10-26', '2026-10-28', '2026-11-01']) {
      assert.equal(weekStart(at(day)).toISOString().slice(0, 10), '2026-10-26', day)
    }
    // ...and the Monday after starts a new one
    assert.equal(weekStart(at('2026-11-02')).toISOString().slice(0, 10), '2026-11-02')
  })

  it('a week belongs to the year of its Thursday', () => {
    // 1 January 2027 is a Friday, so it is still week 53 of 2026
    assert.equal(weekKey(at('2027-01-01')), '2026-W53')
    assert.equal(weekKey(at('2026-12-28')), '2026-W53') // the Monday of that same week
    // 4 January is always in week 1 (that is the rule that decides where a year starts)
    assert.equal(weekKey(at('2027-01-04')), '2027-W01')
  })

  it('numbers the weeks of a year from its first Thursday’s week', () => {
    assert.equal(weekKey(at('2026-01-01')), '2026-W01') // a Thursday itself
    assert.equal(weekKey(at('2026-10-26')), '2026-W44')
    assert.equal(weekKey(at('2025-12-29')), '2026-W01') // last December, first week of 2026
  })

  it('turns a key back into the Monday it came from (both ways round)', () => {
    assert.equal(weekFromKey('2026-W44').toISOString(), '2026-10-26T00:00:00.000Z')
    for (const key of ['2026-W01', '2026-W44', '2026-W53', '2027-W01']) {
      assert.equal(weekKey(weekFromKey(key)), key)
    }
  })

  it('refuses a week that does not exist (a 53rd week of a 52-week year)', () => {
    // 2027 has 52 weeks, so "2027-W53" is not a date — it is a typo
    assert.throws(() => weekFromKey('2027-W53'), (error) => error.status === 400 && /not a real week/.test(error.message))
    // ...while 2026 really does have one
    assert.equal(weekFromKey('2026-W53').toISOString().slice(0, 10), '2026-12-28')
  })

  it('knows the week either side, and that there is nothing after the current one', () => {
    const info = weekInfo('2026-W44')
    assert.deepEqual([info.previous, info.next], ['2026-W43', '2026-W45'])
    assert.deepEqual([info.from, info.to], ['2026-10-26', '2026-11-01'])
    // `end` is the NEXT Monday, i.e. exclusive — that is what a $gte / $lt filter wants
    assert.equal(info.end.getTime() - info.start.getTime(), 7 * DAY_MS)

    const now = weekInfo(currentWeekKey())
    assert.equal(now.isCurrent, true)
    assert.equal(now.hasNext, false) // the week after this one hasn't happened
    assert.equal(weekInfo(now.previous).hasNext, true)
  })

  it('crosses a year end without a gap or a repeat', () => {
    // Every Monday from mid-December to mid-January gets its own key, in order
    const keys = []
    for (let day = Date.parse('2026-12-14T12:00:00.000Z'); day < Date.parse('2027-01-25T12:00:00.000Z'); day += 7 * DAY_MS) {
      keys.push(weekKey(new Date(day)))
    }
    assert.deepEqual(keys, ['2026-W51', '2026-W52', '2026-W53', '2027-W01', '2027-W02', '2027-W03'])
  })
})

// ----- The endpoint -----
describe('GET /api/reports/weekly', () => {
  it('adds up one calendar week and the week before it, and leaves the neighbours out', async () => {
    const asAdmin = await loginAs(await createUser({ role: 'admin' }))
    await Order.create([
      // The week of 26 Oct – 1 Nov
      makeOrder({ createdAt: at('2026-10-26'), totalCents: 1000, itemCount: 2 }),
      makeOrder({ createdAt: at('2026-11-01'), totalCents: 500 }), // the Sunday still counts
      makeOrder({ createdAt: at('2026-10-28'), totalCents: 9999, status: 'cancelled' }), // never counts
      // The week before
      makeOrder({ createdAt: at('2026-10-21'), totalCents: 2000 }),
      // The week after — must not leak in
      makeOrder({ createdAt: at('2026-11-02'), totalCents: 7777 }),
    ])

    const res = await asAdmin.get('/api/reports/weekly?week=2026-W44').expect(200)

    assert.deepEqual(res.body.week.from, '2026-10-26')
    assert.deepEqual(res.body.week.to, '2026-11-01')
    assert.equal(res.body.week.number, 44)
    assert.equal(res.body.summary.orders, 2)
    assert.equal(res.body.summary.revenueCents, 1500)
    assert.equal(res.body.summary.itemsSold, 3)
    assert.equal(res.body.summary.averageOrderCents, 750)
    // The week before comes back in the same answer, as numbers rather than as a percentage
    assert.equal(res.body.previous.week, '2026-W43')
    assert.equal(res.body.previous.summary.revenueCents, 2000)
    assert.equal(res.body.previous.from, '2026-10-19')
  })

  it('answers for the current week when none is given', async () => {
    const asEmployee = await loginAs(await createUser({ role: 'employee' }))
    const res = await asEmployee.get('/api/reports/weekly').expect(200)
    assert.equal(res.body.week.key, currentWeekKey())
    assert.equal(res.body.week.isCurrent, true)
    assert.equal(res.body.week.hasNext, false)
  })

  it('gives all seven days, in order, including the closed ones', async () => {
    const asAdmin = await loginAs(await createUser({ role: 'admin' }))
    await Order.create([
      makeOrder({ createdAt: at('2026-10-26'), totalCents: 1000, itemCount: 2 }),
      makeOrder({ createdAt: at('2026-10-30'), totalCents: 500 }),
    ])

    const { daily } = (await asAdmin.get('/api/reports/weekly?week=2026-W44').expect(200)).body

    assert.equal(daily.length, 7)
    assert.deepEqual(daily.map((day) => day.date), [
      '2026-10-26', '2026-10-27', '2026-10-28', '2026-10-29', '2026-10-30', '2026-10-31', '2026-11-01',
    ])
    // A quiet day is a zero, not a missing row — the same shape every day
    assert.deepEqual(daily[1], { date: '2026-10-27', orders: 0, revenueCents: 0, itemsSold: 0 })
    assert.deepEqual(daily[0], { date: '2026-10-26', orders: 1, revenueCents: 1000, itemsSold: 2 })
  })

  it('ranks the week’s best sellers, its staff and its categories', async () => {
    const asAdmin = await loginAs(await createUser({ role: 'admin' }))
    const mouse = await createProduct({ name: 'Wireless Mouse', sku: 'WM-100', category: 'Accessories' })
    const laptop = await createProduct({ name: 'Laptop', sku: 'LP-1', category: 'Computers' })
    await Order.create([
      makeOrder({ createdAt: at('2026-10-26'), totalCents: 400, itemCount: 4, product: mouse, by: 'Ella Employee' }),
      makeOrder({ createdAt: at('2026-10-27'), totalCents: 5000, itemCount: 1, product: laptop, by: 'Max Manager' }),
      makeOrder({ createdAt: at('2026-10-28'), totalCents: 200, itemCount: 2, product: mouse, by: 'Ella Employee' }),
    ])

    const res = await asAdmin.get('/api/reports/weekly?week=2026-W44').expect(200)

    assert.deepEqual(res.body.topProducts.map((p) => [p.name, p.quantitySold, p.revenueCents]), [
      ['Laptop', 1, 5000],
      ['Wireless Mouse', 6, 600],
    ])
    assert.deepEqual(res.body.byStaff.map((s) => [s.name, s.orders, s.revenueCents]), [
      ['Max Manager', 1, 5000],
      ['Ella Employee', 2, 600],
    ])
    assert.deepEqual(res.body.byCategory.map((c) => [c.category, c.revenueCents]), [
      ['Computers', 5000],
      ['Accessories', 600],
    ])
  })

  it('counts a return against the week of the order it belongs to', async () => {
    const asAdmin = await loginAs(await createUser({ role: 'admin' }))
    // Sold in week 44 and 1 of the 2 came back (whenever that happened): week 44 is what changes
    await Order.create(makeOrder({ createdAt: at('2026-10-26'), totalCents: 2000, itemCount: 2, refundedCents: 1000, returnedCount: 1 }))

    const res = await asAdmin.get('/api/reports/weekly?week=2026-W44').expect(200)
    assert.equal(res.body.summary.revenueCents, 1000) // 2000 taken, 1000 given back
    assert.equal(res.body.summary.itemsSold, 1)
    assert.equal(res.body.summary.refundedCents, 1000)
    assert.equal(res.body.summary.ordersWithReturns, 1)
    assert.equal(res.body.daily[0].revenueCents, 1000)
  })

  it('a week with no orders answers with zeros, not with gaps', async () => {
    const asAdmin = await loginAs(await createUser({ role: 'admin' }))
    const res = await asAdmin.get('/api/reports/weekly?week=2026-W10').expect(200)

    assert.equal(res.body.summary.orders, 0)
    assert.equal(res.body.summary.revenueCents, 0)
    assert.equal(res.body.summary.averageOrderCents, 0) // not NaN, and nothing divided by zero
    assert.equal(res.body.daily.length, 7)
    assert.deepEqual(res.body.topProducts, [])
    assert.deepEqual(res.body.byStaff, [])
  })

  it('tells you what needs reordering only for the week you are in', async () => {
    const asEmployee = await loginAs(await createUser({ role: 'employee' }))
    await createProduct({ name: 'Almost gone', stock: 1 }) // default reorder level: 5
    await createProduct({ name: 'Plenty', stock: 99 })

    // An empty shelf is a fact about today, so it belongs on this week's report...
    const now = await asEmployee.get('/api/reports/weekly').expect(200)
    assert.equal(now.body.needsReorder, 1)

    // ...and not on a report about a week that is over
    const past = await asEmployee.get('/api/reports/weekly?week=2026-W10').expect(200)
    assert.equal('needsReorder' in past.body, false)
  })

  it('refuses a week that is misspelt (400) or impossible (400)', async () => {
    const asEmployee = await loginAs(await createUser({ role: 'employee' }))
    for (const bad of ['last-week', '2026-44', '2026-W00', '2026-W54', '2026W44']) {
      const res = await asEmployee.get(`/api/reports/weekly?week=${bad}`).expect(400)
      assert.ok(res.body.errors?.week ?? res.body.message)
    }
    // Looks right, but 2027 only has 52 weeks
    const impossible = await asEmployee.get('/api/reports/weekly?week=2027-W53').expect(400)
    assert.match(impossible.body.message, /not a real week/)
  })

  it('needs a login', async () => {
    await request(app).get('/api/reports/weekly').expect(401)
  })
})

describe('GET /api/reports/weekly.csv', () => {
  it('sends the week as seven rows, one per day', async () => {
    const asAdmin = await loginAs(await createUser({ role: 'admin' }))
    await Order.create([
      makeOrder({ createdAt: at('2026-10-26'), totalCents: 1000, itemCount: 2 }),
      makeOrder({ createdAt: at('2026-10-26'), totalCents: 500 }),
    ])

    const res = await asAdmin.get('/api/reports/weekly.csv?week=2026-W44').expect(200)

    assert.match(res.headers['content-type'], /text\/csv/)
    assert.match(res.headers['content-disposition'], /attachment; filename="week-2026-W44-\d{4}-\d{2}-\d{2}\.csv"/)

    const lines = res.text.trim().split('\r\n')
    assert.equal(lines.length, 8) // a header and seven days
    assert.match(lines[0], /^﻿?Date,Day,Orders,Items sold,Revenue$/)
    assert.equal(lines[1], '2026-10-26,Mon,2,3,15.00') // money as a plain number, so it can be summed
    assert.equal(lines[2], '2026-10-27,Tue,0,0,0.00')
    assert.match(lines[7], /^2026-11-01,Sun,/)
  })

  it('needs export_data: an employee may read the report but not take the file', async () => {
    const asEmployee = await loginAs(await createUser({ role: 'employee' }))
    await asEmployee.get('/api/reports/weekly').expect(200)
    await asEmployee.get('/api/reports/weekly.csv').expect(403)
  })
})
