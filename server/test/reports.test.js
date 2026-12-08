import { describe, it, before, after, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { openTestDB, clearTestDB, closeTestDB, createUser, createProduct, loginAs } from './helpers.js'
import Order from '../src/models/Order.js'

// Reports and CSV exports (API.md, section 13).
// The thing worth testing hardest: every number is NET — returns and refunds are subtracted,
// and cancelled orders don't count at all.
//
// These log in as an ADMIN, whose scope is the whole shop. The subject here is the ARITHMETIC
// of a report, and since Phase 24 a report only covers your own scope — an employee asking
// about orders a stand-in id took would get a page of zeros and prove nothing. WHO SEES WHAT
// has tests of its own, in `scope.test.js`.

before(openTestDB)
beforeEach(clearTestDB)
after(closeTestDB)

const DAY_MS = 24 * 60 * 60 * 1000
const dayText = (date) => date.toISOString().slice(0, 10)
const today = dayText(new Date())
const daysAgo = (days) => new Date(Date.now() - days * DAY_MS)

let orderCount = 0

// An order written straight to the database, so a test can place it on any date
function makeOrder({ lines, createdAt = new Date(), status = 'delivered', paymentMethod = 'card', staff = 'Ella Employee', refundedCents = 0, returnedCount = 0 }) {
  orderCount += 1
  const items = lines.map(({ product, quantity, returnedQuantity = 0 }) => ({
    product: product._id,
    name: product.name,
    sku: product.sku,
    priceCents: product.priceCents,
    quantity,
    returnedQuantity,
  }))
  return {
    orderNumber: `ORD-${70000 + orderCount}`,
    customer: { name: 'Report Customer', email: 'report@example.com' },
    items,
    totalCents: items.reduce((sum, item) => sum + item.priceCents * item.quantity, 0),
    itemCount: items.reduce((sum, item) => sum + item.quantity, 0),
    status,
    paymentMethod,
    refundedCents,
    returnedCount,
    createdBy: { id: product0Id, name: staff },
    createdAt,
  }
}
// Any valid id works for "who took it" — the reports group on the stored NAME
const product0Id = '6710c0ffee0000000000a001'

describe('GET /api/reports', () => {
  it('sums up a period: net revenue, items sold and the average order', async () => {
    const asAdmin = await loginAs(await createUser({ role: 'admin' }))
    const mouse = await createProduct({ name: 'Mouse', priceCents: 2500 })
    const cable = await createProduct({ name: 'Cable', priceCents: 1000 })

    await Order.create([
      // $50 + $10 = $60
      makeOrder({ lines: [{ product: mouse, quantity: 2 }, { product: cable, quantity: 1 }], createdAt: daysAgo(3) }),
      // $25, but one came back → counts as nothing sold and no money
      makeOrder({
        lines: [{ product: mouse, quantity: 1, returnedQuantity: 1 }],
        createdAt: daysAgo(2),
        refundedCents: 2500,
        returnedCount: 1,
      }),
      // Cancelled → ignored completely
      makeOrder({ lines: [{ product: mouse, quantity: 10 }], createdAt: daysAgo(1), status: 'cancelled' }),
    ])

    const res = await asAdmin.get('/api/reports').expect(200)
    const { summary } = res.body

    assert.equal(summary.orders, 2) // the cancelled one isn't counted
    assert.equal(summary.grossCents, 6000 + 2500)
    assert.equal(summary.refundedCents, 2500)
    assert.equal(summary.revenueCents, 6000) // gross − refunded
    assert.equal(summary.itemsSold, 3) // 2 mice + 1 cable; the returned mouse doesn't count
    assert.equal(summary.ordersWithReturns, 1)
    assert.equal(summary.averageOrderCents, 3000) // 6000 / 2
  })

  it('defaults to the last 30 days and leaves older orders out', async () => {
    const asAdmin = await loginAs(await createUser({ role: 'admin' }))
    const product = await createProduct({ priceCents: 1000 })

    await Order.create([
      makeOrder({ lines: [{ product, quantity: 1 }], createdAt: daysAgo(5) }),
      makeOrder({ lines: [{ product, quantity: 1 }], createdAt: daysAgo(90) }), // too old
    ])

    const res = await asAdmin.get('/api/reports').expect(200)
    assert.equal(res.body.summary.orders, 1)
    assert.equal(res.body.range.to, today)
    assert.equal(res.body.daily.length, 30) // one row per day, including the quiet ones
  })

  it('honours from/to and gives every day in the range, zeros included', async () => {
    const asAdmin = await loginAs(await createUser({ role: 'admin' }))
    const product = await createProduct({ priceCents: 500 })
    await Order.create(makeOrder({ lines: [{ product, quantity: 2 }], createdAt: new Date('2026-03-02T10:00:00Z') }))

    const res = await asAdmin.get('/api/reports?from=2026-03-01&to=2026-03-05').expect(200)
    assert.equal(res.body.daily.length, 5)
    assert.deepEqual(
      res.body.daily.map((day) => day.revenueCents),
      [0, 1000, 0, 0, 0],
    )
    assert.equal(res.body.daily[1].date, '2026-03-02')
  })

  it('ranks the top products and groups money by category', async () => {
    const asAdmin = await loginAs(await createUser({ role: 'admin' }))
    const laptop = await createProduct({ name: 'Laptop', category: 'Computers', priceCents: 50000 })
    const mouse = await createProduct({ name: 'Mouse', category: 'Accessories', priceCents: 2500 })
    const pad = await createProduct({ name: 'Pad', category: 'Accessories', priceCents: 1000 })

    await Order.create([
      makeOrder({ lines: [{ product: laptop, quantity: 1 }], createdAt: daysAgo(2) }),
      makeOrder({ lines: [{ product: mouse, quantity: 4 }, { product: pad, quantity: 2 }], createdAt: daysAgo(1) }),
    ])

    const res = await asAdmin.get('/api/reports').expect(200)

    assert.deepEqual(
      res.body.topProducts.map((row) => [row.name, row.quantitySold, row.revenueCents]),
      [
        ['Laptop', 1, 50000],
        ['Mouse', 4, 10000],
        ['Pad', 2, 2000],
      ],
    )
    assert.deepEqual(
      res.body.byCategory.map((row) => [row.category, row.quantitySold, row.revenueCents]),
      [
        ['Computers', 1, 50000],
        ['Accessories', 6, 12000],
      ],
    )
  })

  it('takes returned items off a product and its category', async () => {
    const asAdmin = await loginAs(await createUser({ role: 'admin' }))
    const mouse = await createProduct({ name: 'Mouse', category: 'Accessories', priceCents: 2500 })

    await Order.create(
      makeOrder({
        lines: [{ product: mouse, quantity: 4, returnedQuantity: 1 }],
        createdAt: daysAgo(1),
        refundedCents: 2500,
        returnedCount: 1,
      }),
    )

    const res = await asAdmin.get('/api/reports').expect(200)
    assert.equal(res.body.topProducts[0].quantitySold, 3) // not 4
    assert.equal(res.body.topProducts[0].revenueCents, 7500)
    assert.equal(res.body.byCategory[0].revenueCents, 7500)
  })

  it('groups by the staff name stored on the order, and by payment method', async () => {
    const asAdmin = await loginAs(await createUser({ role: 'admin' }))
    const product = await createProduct({ priceCents: 1000 })

    await Order.create([
      makeOrder({ lines: [{ product, quantity: 3 }], createdAt: daysAgo(2), staff: 'Ella Employee', paymentMethod: 'card' }),
      makeOrder({ lines: [{ product, quantity: 1 }], createdAt: daysAgo(1), staff: 'Max Manager', paymentMethod: 'cash' }),
      makeOrder({ lines: [{ product, quantity: 1 }], createdAt: daysAgo(1), staff: 'Max Manager', paymentMethod: 'card' }),
    ])

    const res = await asAdmin.get('/api/reports').expect(200)
    assert.deepEqual(
      res.body.byStaff.map((row) => [row.name, row.orders, row.revenueCents]),
      [
        ['Ella Employee', 1, 3000],
        ['Max Manager', 2, 2000],
      ],
    )
    assert.deepEqual(
      res.body.byPaymentMethod.map((row) => [row.method, row.orders, row.revenueCents]),
      [
        ['card', 2, 4000],
        ['cash', 1, 1000],
      ],
    )
  })

  it('answers with zeros, not an error, when nothing happened', async () => {
    const asAdmin = await loginAs(await createUser({ role: 'admin' }))
    const res = await asAdmin.get('/api/reports?from=2020-01-01&to=2020-01-03').expect(200)

    assert.deepEqual(res.body.summary, {
      orders: 0,
      revenueCents: 0,
      grossCents: 0,
      refundedCents: 0,
      discountCents: 0,
      taxCents: 0,
      itemsSold: 0,
      ordersWithReturns: 0,
      averageOrderCents: 0,
    })
    assert.equal(res.body.daily.length, 3)
    assert.deepEqual(res.body.topProducts, [])
  })

  it('refuses a backwards or far too long range', async () => {
    const asAdmin = await loginAs(await createUser({ role: 'admin' }))

    const backwards = await asAdmin.get('/api/reports?from=2026-05-01&to=2026-04-01').expect(400)
    assert.match(backwards.body.errors.from, /on or before/)

    const tooLong = await asAdmin.get('/api/reports?from=2020-01-01&to=2026-01-01').expect(400)
    assert.match(tooLong.body.errors.to, /at most 366 days/)

    await asAdmin.get('/api/reports?from=01-05-2026').expect(400)
  })
})

describe('the CSV downloads', () => {
  // The header, then the rows, as a list of lines (without the BOM Excel needs)
  const csvLines = (text) => text.replace(/^﻿/, '').trim().split('\r\n')

  it('exports orders as a spreadsheet file', async () => {
    const asAdmin = await loginAs(await createUser({ role: 'admin' }))
    const product = await createProduct({ name: 'Mouse', sku: 'WM-1', priceCents: 2500 })
    await Order.create(
      makeOrder({ lines: [{ product, quantity: 2 }], createdAt: new Date('2026-03-02T10:05:00Z'), paymentMethod: 'card' }),
    )

    const res = await asAdmin.get('/api/reports/orders.csv').expect(200)

    // It must arrive as a FILE, not as something the browser shows
    assert.match(res.headers['content-type'], /text\/csv/)
    assert.match(res.headers['content-disposition'], /attachment; filename="orders-\d{4}-\d{2}-\d{2}\.csv"/)
    assert.ok(res.text.startsWith('﻿'), 'needs the byte order mark so Excel reads it correctly')

    const [header, row] = csvLines(res.text)
    assert.equal(
      header,
      'Order,Date,Status,Customer,Email,Phone,Items,Subtotal,Discount code,Discount,Tax,Total,Refunded,Payment,Shipped to,Tracking,Taken by,Products',
    )
    assert.match(
      row,
      /^ORD-\d+,2026-03-02 10:05,delivered,Report Customer,report@example\.com,,2,50\.00,,0\.00,0\.00,50\.00,0\.00,card,,,Ella Employee,2 x Mouse$/,
    )
  })

  it('wraps cells that contain a comma or a quote, and defuses formulas', async () => {
    const asAdmin = await loginAs(await createUser({ role: 'admin' }))
    const product = await createProduct({ name: 'Cable, 3m "long"', sku: 'CB-1', priceCents: 500 })
    const order = makeOrder({ lines: [{ product, quantity: 1 }] })
    // A name that Excel would otherwise run as a formula
    order.customer = { name: '=1+1', email: '', phone: '' }
    await Order.create(order)

    const row = csvLines((await asAdmin.get('/api/reports/orders.csv').expect(200)).text)[1]
    assert.match(row, /"1 x Cable, 3m ""long"""/) // the comma and the doubled quotes
    assert.match(row, /,'=1\+1,/) // a single quote in front, so it stays text
  })

  it('exports products, with the stock value worked out', async () => {
    const asAdmin = await loginAs(await createUser({ role: 'admin' }))
    await createProduct({ name: 'Mouse', sku: 'WM-1', category: 'Acc', priceCents: 2500, stock: 4, reorderLevel: 10 })
    await createProduct({ name: 'Gone', sku: 'OLD-1', priceCents: 100, isActive: false })

    const lines = csvLines((await asAdmin.get('/api/reports/products.csv').expect(200)).text)
    assert.equal(lines.length, 2) // only the active one by default
    assert.equal(lines[0], 'Name,SKU,Category,Price,Stock,Reorder level,Running low,Status,Stock value')
    assert.equal(lines[1], 'Mouse,WM-1,Acc,25.00,4,10,yes,active,100.00') // 4 × $25

    const all = csvLines((await asAdmin.get('/api/reports/products.csv?archived=all').expect(200)).text)
    assert.equal(all.length, 3)
  })

  it('exports customers, grouped by email, with refunds taken off', async () => {
    const asAdmin = await loginAs(await createUser({ role: 'admin' }))
    const product = await createProduct({ priceCents: 1000 })

    const two = makeOrder({ lines: [{ product, quantity: 2 }], createdAt: daysAgo(5), refundedCents: 500 })
    const one = makeOrder({ lines: [{ product, quantity: 1 }], createdAt: daysAgo(1) })
    const walkIn = makeOrder({ lines: [{ product, quantity: 1 }] })
    walkIn.customer = { name: 'Walk-in', email: '', phone: '' } // belongs to nobody
    await Order.create([two, one, walkIn])

    const lines = csvLines((await asAdmin.get('/api/reports/customers.csv').expect(200)).text)
    assert.equal(lines.length, 2) // one customer, plus the header — the walk-in isn't one
    assert.equal(lines[0], 'Name,Email,Phone,Orders,Spent,First order,Last order')
    assert.match(lines[1], /^Report Customer,report@example\.com,,2,25\.00,/) // $20 + $10 − $5
  })

  it('needs export_data: an employee can read the reports but not download them', async () => {
    // The one test here that really is about a role rather than about arithmetic
    const asEmployee = await loginAs(await createUser({ role: 'employee' }))
    await asEmployee.get('/api/reports').expect(200)
    await asEmployee.get('/api/reports/orders.csv').expect(403)
    await asEmployee.get('/api/reports/products.csv').expect(403)
    await asEmployee.get('/api/reports/customers.csv').expect(403)
  })
})
