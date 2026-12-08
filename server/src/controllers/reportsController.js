import Order from '../models/Order.js'
import Product, { runningLowFilter } from '../models/Product.js'
import Customer from '../models/Customer.js'
import { dateRangeFilter, containsText } from '../utils/pagination.js'
import { toCsv, sendCsv, csvDateTime, csvMoney } from '../utils/csv.js'
import { weekInfo, currentWeekKey } from '../utils/weeks.js'
import { resolvePerson, scopedBusiness } from '../utils/scope.js'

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

// ----- WHO IS IN THE REPORT -----
// Every pipeline below starts with the same two things: the period, and WHOSE orders count.
// The second comes from utils/scope.js, which is the one place that decides it (the dashboard,
// the Orders list and the Customers page ask the same function), so a new report can't quietly
// be written without a scope.
//
// `byManager`, for an admin: one row per TEAM. An order belongs to a team through the person who
// took it, looked up now — the same argument Phase 19 makes about `User.manager` and Phase 21
// about the dashboard: a team is a current fact, so moving somebody moves their past orders with
// them. A manager's own sales land in their own team's row; an admin's in a row of their own.
const byManagerPipeline = (match) => [
  match,
  {
    $lookup: {
      from: 'users',
      localField: 'createdBy.id',
      foreignField: '_id',
      as: 'staff',
      pipeline: [{ $project: { name: 1, manager: 1 } }],
    },
  },
  { $set: { staffDoc: { $first: '$staff' } } },
  // Their manager, or themselves when they haven't got one (a manager, or the admin)
  { $set: { teamId: { $ifNull: ['$staffDoc.manager', '$staffDoc._id'] } } },
  {
    $group: {
      _id: '$teamId',
      orders: { $sum: 1 },
      revenueCents: { $sum: { $subtract: ['$totalCents', { $ifNull: ['$refundedCents', 0] }] } },
    },
  },
  // ...and the team's name, which is the manager's name
  {
    $lookup: {
      from: 'users',
      localField: '_id',
      foreignField: '_id',
      as: 'manager',
      pipeline: [{ $project: { name: 1 } }],
    },
  },
  { $set: { name: { $ifNull: [{ $first: '$manager.name' }, 'Nobody'] } } },
  { $project: { _id: 0, name: 1, orders: 1, revenueCents: 1 } },
  { $sort: { revenueCents: -1 } },
]

// ----- A PERIOD'S TOTALS, DEFINED ONCE -----
// Both the Reports page (any two dates) and the weekly report (one calendar week) need exactly
// these sums. Written out twice, the two screens would one day disagree about what the shop
// earned, and there would be no way to tell which of them was right.
const summaryGroup = {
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
}

// A period with no orders at all still has to answer with numbers, not with gaps
const EMPTY_TOTALS = {
  orders: 0,
  grossCents: 0,
  refundedCents: 0,
  discountCents: 0,
  taxCents: 0,
  itemsSold: 0,
  ordersWithReturns: 0,
}

// The group above, turned into what the API sends
function shapeSummary(totals = EMPTY_TOTALS) {
  const revenueCents = totals.grossCents - totals.refundedCents
  return {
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
  }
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

// GET /api/reports?from=&to=&person=
export async function getReports(req, res) {
  const { from, to, person: personId } = req.valid.query

  // Whose orders count. An employee always gets their own; a manager their team, or one person
  // on it; an admin the shop, or anybody in it. Out of reach is a 404 (never a 403, which would
  // confirm the person exists).
  const { scope, person, filter } = await resolvePerson(req.user, personId)
  const match = { $match: { ...soldFilter(from, to), ...filter } }

  // ONE trip to the database. $facet runs several pipelines over the same orders —
  // like asking one group of people six different questions at the same time.
  const [report] = await Order.aggregate([
    match,
    {
      $facet: {
        summary: [{ $group: summaryGroup }],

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
        //
        // Left out entirely for ONE person's report (Phase 24): a table with a single row that
        // repeats the totals above it is not a table, and a report that isn't sent simply
        // isn't rendered — the same rule the dashboard's fourth stat card follows.
        ...(person
          ? {}
          : {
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
            }),

        // One row per TEAM — only for the shop's own report, because a manager's view IS one
        // team and an employee's is one person.
        ...(scope === 'shop' && !person ? { byManager: byManagerPipeline(match) } : {}),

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

  res.json({
    range: { from, to },
    // Whose report this is: the scope it was read with, and the one person it is about (or null
    // for a whole team or shop). The page builds its heading from these rather than from a role.
    scope,
    person,
    summary: shapeSummary(report.summary[0]),
    // Every day in the range, including the quiet ones — a chart with gaps lies about the shape
    daily: fillDays(from, to, report.daily),
    topProducts: report.topProducts.map(({ _id, ...row }) => ({ productId: _id, ...row })),
    byCategory: report.byCategory.map(({ _id, ...row }) => ({ category: _id, ...row })),
    ...(report.byStaff ? { byStaff: report.byStaff.map(({ _id, ...row }) => ({ name: _id, ...row })) } : {}),
    ...(report.byManager ? { byManager: report.byManager } : {}),
    byPaymentMethod: report.byPaymentMethod.map(({ _id, ...row }) => ({ method: _id, ...row })),
  })
}

// MongoDB only answers for days that HAVE orders. The chart needs every day, so the quiet
// ones are filled in with zeros — otherwise a week with one busy day looks like a week of them.
const DAY_MS = 24 * 60 * 60 * 1000
function fillDays(from, to, rows, fields = ['orders', 'revenueCents']) {
  const byDay = new Map(rows.map((row) => [row._id, row]))
  const days = []
  for (let time = Date.parse(`${from}T00:00:00.000Z`); time <= Date.parse(`${to}T00:00:00.000Z`); time += DAY_MS) {
    const date = new Date(time).toISOString().slice(0, 10)
    const row = byDay.get(date)
    // Only the fields this report asked for, so the shape of a day never depends on whether
    // that particular day happened to have orders
    days.push({ date, ...Object.fromEntries(fields.map((field) => [field, row?.[field] ?? 0])) })
  }
  return days
}

// ----- THE WEEKLY REPORT (Phase 22) -----
// GET /api/reports/weekly?week=2026-W44 (the current week when no week is given).
//
// The Reports page answers "what happened between these two dates?". This answers the question
// a shop actually asks on a Monday morning: "how did last week go, and was it better than the
// week before?" — and it answers it about a real calendar week, Monday to Sunday (utils/weeks.js),
// not about "the last 7 days", which on a Wednesday is half of one week and half of another.
//
// Nothing is stored. The week is worked out from the orders every time it is asked for, like
// everything else in this app, which has a quiet advantage: a return booked late lands in the
// week of the order it belongs to, so last week's figure corrects itself instead of a saved
// snapshot and the orders disagreeing for ever.
//
// Like the rest of Reports, it is SHOP-WIDE for everybody who may read it. The dashboard is the
// scoped one (Phase 21) — that is about relevance in the morning, not about hiding numbers.

// One week's worth of a facet: narrow the fortnight below down to that single week first
const inWeek = (week) => ({ $match: { createdAt: { $gte: week.start, $lt: week.end } } })

const dailyGroup = {
  _id: { $dateToString: { format: '%Y-%m-%d', date: '$createdAt' } },
  orders: { $sum: 1 },
  revenueCents: { $sum: { $subtract: ['$totalCents', { $ifNull: ['$refundedCents', 0] }] } },
  itemsSold: { $sum: { $subtract: ['$itemCount', { $ifNull: ['$returnedCount', 0] }] } },
}

// ----- THE TWO NUMBERS THAT AREN'T ABOUT ORDERS (Phase 25) -----
// A week has a second half to it: not only "what did we sell", but "who did we meet".
//
//   newCustomers — customer RECORDS written down during the week (models/Customer.js). A
//                   record is something a person sat down and typed, which is exactly why it is
//                   the honest measure of "somebody new was taken on" — unlike an order, which
//                   a stranger can place without anybody learning anything about them.
//   leadsWon     — people whose FIRST order fell in this week. Phase 23 decided that a lead is
//                   won by ordering something, not by being told so, and this is the same rule
//                   read as a date: a lead is won on the day of their first order. Nothing is
//                   stored for it, so a cancelled first order quietly un-wins them — which is
//                   the behaviour anybody would expect, and impossible with a saved flag.
//
// Both are scoped by the record's OWNER rather than by who took the order: these are numbers
// about looking after people, and that is what `owner` means (Phase 23). `staff` is null for an
// admin, which as always means "don't filter".
async function peopleOfWeek(staff, week) {
  const ownerFilter = staff ? { owner: { $in: staff.map((member) => member._id) } } : {}

  const [newCustomers, emails] = await Promise.all([
    Customer.countDocuments({ ...ownerFilter, createdAt: { $gte: week.start, $lt: week.end } }),
    // Whose first order might count for me. A shop has hundreds of records, not millions, so
    // one list of emails is the honest shape for this — the same decision `scopedBusiness`
    // makes for the Orders list.
    Customer.distinct('email', ownerFilter),
  ])

  // The FIRST order per customer, then "did that first one fall in this week?". Asked in that
  // order on purpose: filtering the orders to the week first and counting what is left would
  // count a regular who happens to have bought something this week as newly won.
  const [won] = await Order.aggregate([
    { $match: { status: { $ne: 'cancelled' }, 'customer.email': { $in: emails } } },
    { $group: { _id: '$customer.email', firstOrderAt: { $min: '$createdAt' } } },
    { $match: { firstOrderAt: { $gte: week.start, $lt: week.end } } },
    { $count: 'leadsWon' },
  ])

  return { newCustomers, leadsWon: won?.leadsWon ?? 0 }
}

export async function getWeeklyReport(req, res) {
  // An unknown or impossible week ("2026-W53" in a 52-week year) is a 400 from weekInfo
  const week = weekInfo(req.valid.query.week ?? currentWeekKey())
  const before = weekInfo(week.previous)

  // ...and whose week it is (Phase 24), the same question the rest of Reports asks
  const { scope, staff, person, filter } = await resolvePerson(req.user, req.valid.query.person)

  // ONE trip for BOTH weeks: the match below covers the fortnight ending with this week, and
  // each facet then narrows to the week it is about. (The Reports page asks its endpoint twice
  // instead, because there the period is anything the user types; a calendar week always has
  // exactly one week before it, so it can come back in the same answer.)
  const [report] = await Order.aggregate([
    { $match: { status: { $ne: 'cancelled' }, createdAt: { $gte: before.start, $lt: week.end }, ...filter } },
    {
      $facet: {
        summary: [inWeek(week), { $group: summaryGroup }],
        previous: [inWeek(before), { $group: summaryGroup }],

        // One row per day, for the bar chart and the CSV
        daily: [inWeek(week), { $group: dailyGroup }, { $sort: { _id: 1 } }],

        // The week's best sellers — 5, not the Reports page's 10: this is a page somebody reads
        // in a minute, not a spreadsheet
        topProducts: [
          inWeek(week),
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
          { $limit: 5 },
        ],

        // Who was on the till. The NAME is grouped on, not the id: it's the copy stored on the
        // order, so it still reads correctly after somebody's account is deleted.
        // Left out for one person's week, like the Reports page's own table.
        ...(person
          ? {}
          : {
              byStaff: [
                inWeek(week),
                {
                  $group: {
                    _id: '$createdBy.name',
                    orders: { $sum: 1 },
                    revenueCents: { $sum: { $subtract: ['$totalCents', { $ifNull: ['$refundedCents', 0] }] } },
                  },
                },
                { $sort: { revenueCents: -1 } },
              ],
            }),

        // Money per category. Order lines don't store the category (a receipt doesn't need
        // one), so $lookup fetches it from the product.
        byCategory: [
          inWeek(week),
          ...perLine,
          { $lookup: { from: 'products', localField: 'items.product', foreignField: '_id', as: 'product' } },
          {
            $group: {
              _id: { $ifNull: [{ $first: '$product.category' }, 'Unknown'] },
              quantitySold: { $sum: '$lineSold' },
              revenueCents: { $sum: '$lineRevenue' },
            },
          },
          { $sort: { revenueCents: -1 } },
        ],
      },
    },
  ])

  // "3 products need reordering" is a fact about the shelves RIGHT NOW, not about that week —
  // so it is only sent for the week we are in. Looking back at week 40 and being told what is
  // low today would read as history, which it isn't.
  const needsReorder = week.isCurrent
    ? await Product.countDocuments({ isActive: true, ...runningLowFilter })
    : undefined

  // The people side of both weeks (Phase 25), so the page can compare them exactly as it
  // compares the money. `staff` is the people whose customers count — one person's when the
  // report was narrowed with `?person=`.
  const [people, peopleBefore] = await Promise.all([peopleOfWeek(staff, week), peopleOfWeek(staff, before)])

  res.json({
    scope,
    person,
    // `start` and `end` are Date objects for the pipeline; the API sends the days as text
    week: {
      key: week.key,
      year: week.year,
      number: week.number,
      from: week.from,
      to: week.to,
      isCurrent: week.isCurrent,
      previous: week.previous,
      next: week.next,
      hasNext: week.hasNext,
    },
    summary: shapeSummary(report.summary[0]),
    // Who we met this week, beside what we sold (Phase 25)
    people,
    // The week before, for the comparison. Not a percentage: the browser works those out for
    // its own cards, and sending both numbers means nothing has to be taken on trust.
    previous: {
      week: before.key,
      from: before.from,
      to: before.to,
      summary: shapeSummary(report.previous[0]),
      people: peopleBefore,
    },
    // All seven days, including the closed ones — a chart with gaps lies about the shape
    daily: fillDays(week.from, week.to, report.daily, ['orders', 'revenueCents', 'itemsSold']),
    topProducts: report.topProducts.map(({ _id, ...row }) => ({ productId: _id, ...row })),
    ...(report.byStaff ? { byStaff: report.byStaff.map(({ _id, ...row }) => ({ name: _id, ...row })) } : {}),
    byCategory: report.byCategory.map(({ _id, ...row }) => ({ category: _id, ...row })),
    ...(needsReorder === undefined ? {} : { needsReorder }),
  })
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

  // The same scope as the Orders list (Phase 24), so a file can never show more than the page
  // it mirrors: a manager's file is their team's orders and their customers'.
  const { filter: scopeFilter } = await scopedBusiness(req.user)

  const orders = await Order.find({ ...filter, ...scopeFilter }).sort({ createdAt: -1 }).limit(CSV_LIMIT)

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
  // Scoped like the Orders list it is built from (Phase 24): a manager's file holds the
  // customers their team has served, not the shop's whole address book.
  const { filter: scopeFilter } = await scopedBusiness(req.user)
  const match = { 'customer.email': { $ne: '' }, ...scopeFilter }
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

// GET /api/reports/weekly.csv?week=2026-W44
// The week as a small table: one row per day. Unlike the other three downloads, this file
// isn't a list of records — it is the report itself, which is what somebody pasting last week
// into a spreadsheet actually wants. Seven rows, so there is nothing to cap.
export async function exportWeekly(req, res) {
  const week = weekInfo(req.valid.query.week ?? currentWeekKey())
  // The same week, for the same people, as the page itself (Phase 24)
  const { filter } = await resolvePerson(req.user, req.valid.query.person)

  const rows = await Order.aggregate([
    { $match: { status: { $ne: 'cancelled' }, createdAt: { $gte: week.start, $lt: week.end }, ...filter } },
    { $group: dailyGroup },
    { $sort: { _id: 1 } },
  ])
  const days = fillDays(week.from, week.to, rows, ['orders', 'revenueCents', 'itemsSold'])

  // "Mon", "Tue"… in UTC, so the day name matches the date beside it
  const dayName = new Intl.DateTimeFormat('en-US', { weekday: 'short', timeZone: 'UTC' })

  const csv = toCsv(days, [
    { header: 'Date', value: (day) => day.date },
    { header: 'Day', value: (day) => dayName.format(new Date(day.date)) },
    { header: 'Orders', value: (day) => day.orders },
    { header: 'Items sold', value: (day) => day.itemsSold },
    { header: 'Revenue', value: (day) => csvMoney(day.revenueCents) },
  ])
  // "week-2026-W44-2026-11-01.csv" — the week it is about, and the day it was taken
  sendCsv(res, `week-${week.key}`, csv)
}
