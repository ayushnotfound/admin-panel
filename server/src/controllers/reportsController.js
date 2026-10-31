import Order from '../models/Order.js'
import Product from '../models/Product.js'
import { dateRangeFilter, containsText } from '../utils/pagination.js'
import { toCsv, sendCsv, csvDateTime, csvMoney } from '../utils/csv.js'

// The Reports endpoints (API.md, section 13): what sold, for whom, and by whom — over a
// period you choose. The Dashboard answers "how are we doing this month?"; Reports answers
// "what happened between these two dates?" and hands the numbers to a spreadsheet.
//
// Everything here is NET, exactly like the Dashboard: items that came back and money that
// went back don't count as sales. Cancelled orders never count at all.
//
// `revenueCents` is what the shop actually TOOK IN (tax included, discounts already off,
// refunds subtracted) — the money that went through the till. `discountCents` and `taxCents`
// are reported next to it, because tax isn't the shop's to keep.
//
// How a line's net sale is worked out: each order line keeps `returnedQuantity`, so
//   sold = quantity − returnedQuantity        revenue = priceCents × sold
// That's the same subtraction for one product, one category or the whole shop.

// At most this many rows in one CSV. A small shop will never reach it; the limit is there so
// one click can't try to hold a million rows in memory at once.
const CSV_LIMIT = 5000

// Orders that count as sales in a period
const soldFilter = (from, to) => {
  const filter = { status: { $ne: 'cancelled' } }
  const range = dateRangeFilter(from, to)
  if (range) filter.createdAt = range
  return filter
}

// The pieces of the pipeline that work on one order LINE at a time, used by the
// "top products" and "by category" reports below.
const perLine = [
  { $unwind: '$items' },
  {
    $addFields: {
      // What's really sold of this line, once returns are taken off
      lineSold: { $subtract: ['$items.quantity', { $ifNull: ['$items.returnedQuantity', 0] }] },
    },
  },
  { $addFields: { lineRevenue: { $multiply: ['$items.priceCents', '$lineSold'] } } },
]

// GET /api/reports?from=&to=
export async function getReports(req, res) {
  const { from, to } = req.valid.query
  const match = { $match: soldFilter(from, to) }

  // ONE trip to the database. $facet runs several pipelines over the same orders —
  // like asking one group of people six different questions at the same time.
  const [report] = await Order.aggregate([
    match,
    {
      $facet: {
        summary: [
          {
            $group: {
              _id: null,
              orders: { $sum: 1 },
              grossCents: { $sum: '$totalCents' },
              refundedCents: { $sum: { $ifNull: ['$refundedCents', 0] } },
              // What the shop took off with codes, and the tax it collected (Phase 17).
              // Tax isn't the shop's money — it's owed on — so an accountant needs it apart.
              discountCents: { $sum: { $ifNull: ['$discountCents', 0] } },
              taxCents: { $sum: { $ifNull: ['$taxCents', 0] } },
              itemsSold: { $sum: { $subtract: ['$itemCount', { $ifNull: ['$returnedCount', 0] }] } },
              // How many orders had something come back
              ordersWithReturns: { $sum: { $cond: [{ $gt: [{ $ifNull: ['$returnedCount', 0] }, 0] }, 1, 0] } },
            },
          },
        ],

        // One row per day, for the chart
        daily: [
          {
            $group: {
              _id: { $dateToString: { format: '%Y-%m-%d', date: '$createdAt' } },
              orders: { $sum: 1 },
              revenueCents: { $sum: { $subtract: ['$totalCents', { $ifNull: ['$refundedCents', 0] }] } },
            },
          },
          { $sort: { _id: 1 } },
        ],

        // The 10 products that brought in the most money
        topProducts: [
          ...perLine,
          {
            $group: {
              _id: '$items.product',
              name: { $last: '$items.name' },
              sku: { $last: '$items.sku' },
              quantitySold: { $sum: '$lineSold' },
              revenueCents: { $sum: '$lineRevenue' },
            },
          },
          { $sort: { revenueCents: -1 } },
          { $limit: 10 },
        ],

        // Money per category. The order lines don't store the category (a receipt doesn't
        // need it), so $lookup fetches it from the product — like following a reference.
        byCategory: [
          ...perLine,
          { $lookup: { from: 'products', localField: 'items.product', foreignField: '_id', as: 'product' } },
          {
            $group: {
              // A product that somehow no longer exists ends up under "Unknown"
              _id: { $ifNull: [{ $first: '$product.category' }, 'Unknown'] },
              quantitySold: { $sum: '$lineSold' },
              revenueCents: { $sum: '$lineRevenue' },
            },
          },
          { $sort: { revenueCents: -1 } },
        ],

        // Who took the orders. The NAME is grouped on, not the id: it's the copy stored on
        // the order, so it still reads correctly after someone's account is deleted.
        byStaff: [
          {
            $group: {
              _id: '$createdBy.name',
              orders: { $sum: 1 },
              revenueCents: { $sum: { $subtract: ['$totalCents', { $ifNull: ['$refundedCents', 0] }] } },
            },
          },
          { $sort: { revenueCents: -1 } },
        ],

        // How the money arrived
        byPaymentMethod: [
          {
            $group: {
              _id: { $ifNull: ['$paymentMethod', 'cash'] }, // orders from before this field existed
              orders: { $sum: 1 },
              revenueCents: { $sum: { $subtract: ['$totalCents', { $ifNull: ['$refundedCents', 0] }] } },
            },
          },
          { $sort: { revenueCents: -1 } },
        ],
      },
    },
  ])

  const totals = report.summary[0] ?? {
    orders: 0,
    grossCents: 0,
    refundedCents: 0,
    discountCents: 0,
    taxCents: 0,
    itemsSold: 0,
    ordersWithReturns: 0,
  }
  const revenueCents = totals.grossCents - totals.refundedCents

  res.json({
    range: { from, to },
    summary: {
      orders: totals.orders,
      revenueCents,
      grossCents: totals.grossCents,
      refundedCents: totals.refundedCents,
      discountCents: totals.discountCents,
      taxCents: totals.taxCents,
      itemsSold: totals.itemsSold,
      ordersWithReturns: totals.ordersWithReturns,
      // The average order, worked out here so every screen shows the same number
      averageOrderCents: totals.orders ? Math.round(revenueCents / totals.orders) : 0,
    },
    // Every day in the range, including the quiet ones — a chart with gaps lies about the shape
    daily: fillDays(from, to, report.daily),
    topProducts: report.topProducts.map(({ _id, ...row }) => ({ productId: _id, ...row })),
    byCategory: report.byCategory.map(({ _id, ...row }) => ({ category: _id, ...row })),
    byStaff: report.byStaff.map(({ _id, ...row }) => ({ name: _id, ...row })),
    byPaymentMethod: report.byPaymentMethod.map(({ _id, ...row }) => ({ method: _id, ...row })),
  })
}

// MongoDB only answers for days that HAVE orders. The chart needs every day, so the quiet
// ones are filled in with zeros — otherwise a week with one busy day looks like a week of them.
const DAY_MS = 24 * 60 * 60 * 1000
function fillDays(from, to, rows) {
  const byDay = new Map(rows.map((row) => [row._id, row]))
  const days = []
  for (let time = Date.parse(`${from}T00:00:00.000Z`); time <= Date.parse(`${to}T00:00:00.000Z`); time += DAY_MS) {
    const date = new Date(time).toISOString().slice(0, 10)
    const row = byDay.get(date)
    days.push({ date, orders: row?.orders ?? 0, revenueCents: row?.revenueCents ?? 0 })
  }
  return days
}

// ----- The CSV downloads -----
// Each one answers the same question as a list page, but as a file for a spreadsheet.
// They respect the same filters, so "what you see is what you get".

// GET /api/reports/orders.csv?from=&to=&status=
export async function exportOrders(req, res) {
  const { from, to, status } = req.valid.query
  const filter = {}
  const range = dateRangeFilter(from, to)
  if (range) filter.createdAt = range
  // Cancelled orders are INCLUDED here unless filtered out: an accountant wants to see them
  if (status) filter.status = status

  const orders = await Order.find(filter).sort({ createdAt: -1 }).limit(CSV_LIMIT)

  const csv = toCsv(orders, [
    { header: 'Order', value: (order) => order.orderNumber },
    { header: 'Date', value: (order) => csvDateTime(order.createdAt) },
    { header: 'Status', value: (order) => order.status },
    { header: 'Customer', value: (order) => order.customer.name },
    { header: 'Email', value: (order) => order.customer.email },
    { header: 'Phone', value: (order) => order.customer.phone },
    { header: 'Items', value: (order) => order.itemCount },
    { header: 'Subtotal', value: (order) => csvMoney(order.subtotalCents ?? order.totalCents) },
    { header: 'Discount code', value: (order) => order.discount?.code ?? '' },
    { header: 'Discount', value: (order) => csvMoney(order.discountCents) },
    { header: 'Tax', value: (order) => csvMoney(order.taxCents) },
    { header: 'Total', value: (order) => csvMoney(order.totalCents) },
    { header: 'Refunded', value: (order) => csvMoney(order.refundedCents) },
    // The plain key ('bank_transfer'), exactly like `status` above: the wording for people
    // lives in React, and a spreadsheet is easier to filter on fixed values anyway
    { header: 'Payment', value: (order) => order.paymentMethod },
    { header: 'Shipped to', value: (order) => order.shippingAddress?.city ?? '' },
    { header: 'Tracking', value: (order) => order.trackingNumber },
    { header: 'Taken by', value: (order) => order.createdBy.name },
    // One cell listing the lines, so a single row still says what was sold
    { header: 'Products', value: (order) => order.items.map((item) => `${item.quantity} x ${item.name}`).join('; ') },
  ])
  sendCsv(res, 'orders', csv)
}

// GET /api/reports/products.csv?search=&category=&archived=
export async function exportProducts(req, res) {
  const { search, category, archived } = req.valid.query
  const filter = {}
  if (search) filter.$or = [{ name: containsText(search) }, { sku: containsText(search) }]
  if (category) filter.category = category
  if (archived !== 'all') filter.isActive = archived === 'false'

  const products = await Product.find(filter).sort({ name: 1 }).collation({ locale: 'en', strength: 2 }).limit(CSV_LIMIT)

  const csv = toCsv(products, [
    { header: 'Name', value: (product) => product.name },
    { header: 'SKU', value: (product) => product.sku },
    { header: 'Category', value: (product) => product.category },
    { header: 'Price', value: (product) => csvMoney(product.priceCents) },
    { header: 'Stock', value: (product) => product.stock },
    { header: 'Reorder level', value: (product) => product.reorderLevel },
    { header: 'Running low', value: (product) => (product.stock <= product.reorderLevel ? 'yes' : 'no') },
    { header: 'Status', value: (product) => (product.isActive ? 'active' : 'archived') },
    // Stock × price: what's standing on the shelves, in money
    { header: 'Stock value', value: (product) => csvMoney(product.priceCents * product.stock) },
  ])
  sendCsv(res, 'products', csv)
}

// GET /api/reports/customers.csv?from=&to=
// The same grouping as GET /customers: a customer IS all the orders with one email address.
export async function exportCustomers(req, res) {
  const { from, to } = req.valid.query
  const match = { 'customer.email': { $ne: '' } }
  const range = dateRangeFilter(from, to)
  if (range) match.createdAt = range

  const customers = await Order.aggregate([
    { $match: match },
    { $sort: { createdAt: 1 } },
    {
      $group: {
        _id: '$customer.email',
        name: { $last: '$customer.name' },
        phone: { $last: '$customer.phone' },
        orderCount: { $sum: 1 },
        // Cancelled orders aren't money spent; refunds are money given back
        spentCents: {
          $sum: {
            $cond: [{ $eq: ['$status', 'cancelled'] }, 0, { $subtract: ['$totalCents', { $ifNull: ['$refundedCents', 0] }] }],
          },
        },
        firstOrderAt: { $first: '$createdAt' },
        lastOrderAt: { $last: '$createdAt' },
      },
    },
    { $sort: { spentCents: -1 } },
    { $limit: CSV_LIMIT },
  ])

  const csv = toCsv(customers, [
    { header: 'Name', value: (customer) => customer.name },
    { header: 'Email', value: (customer) => customer._id },
    { header: 'Phone', value: (customer) => customer.phone },
    { header: 'Orders', value: (customer) => customer.orderCount },
    { header: 'Spent', value: (customer) => csvMoney(customer.spentCents) },
    { header: 'First order', value: (customer) => csvDateTime(customer.firstOrderAt) },
    { header: 'Last order', value: (customer) => csvDateTime(customer.lastOrderAt) },
  ])
  sendCsv(res, 'customers', csv)
}
