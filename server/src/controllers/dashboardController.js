import Order from '../models/Order.js'
import Product from '../models/Product.js'
import User from '../models/User.js'

// GET /api/dashboard (API.md, section 9) — every number on the Dashboard, calculated from
// the real orders in MongoDB. Cancelled orders never count. Months are calendar months in UTC.

// Products with this many or fewer in stock show up in "Running low"
const LOW_STOCK_LIMIT = 5

// First moment of a month in UTC. offset -1 = last month, -11 = eleven months ago.
const monthStart = (date, offset = 0) => new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + offset, 1))

// % difference, rounded to 1 decimal: (120 vs 100) → 20. Nothing to compare with → null.
function percentChange(current, previous) {
  if (!previous) return null
  return Math.round(((current - previous) / previous) * 1000) / 10
}

const monthLabel = new Intl.DateTimeFormat('en-US', { month: 'short', timeZone: 'UTC' })

export async function getDashboard(req, res) {
  const now = new Date()
  const thisMonth = monthStart(now)
  const lastMonth = monthStart(now, -1)
  const firstMonth = monthStart(now, -11) // 12 months in total, including this one

  // A fair comparison: this month SO FAR vs the SAME number of days of last month.
  // (On the 14th, comparing half a month with a whole one would always look like a drop.)
  // Capped at the end of last month, e.g. 31 March → compared with all of February.
  const lastMonthSamePoint = new Date(Math.min(lastMonth.getTime() + (now - thisMonth), thisMonth.getTime()))

  // ONE trip to the database, two answers: $facet runs two "pipelines" on the same orders.
  // A pipeline is like a factory line: each stage ($match, $group) passes its result to the next.
  const [orderStats] = await Order.aggregate([
    { $match: { status: { $ne: 'cancelled' }, createdAt: { $gte: firstMonth } } },
    {
      $facet: {
        // Totals per month: "2026-10" → { orders, revenueCents, itemsSold }
        monthly: [
          {
            $group: {
              _id: { $dateToString: { format: '%Y-%m', date: '$createdAt' } },
              orders: { $sum: 1 },
              revenueCents: { $sum: '$totalCents' },
              itemsSold: { $sum: '$itemCount' },
            },
          },
        ],
        // Totals for last month, up to the same day and time as today
        lastMonthSoFar: [
          { $match: { createdAt: { $gte: lastMonth, $lt: lastMonthSamePoint } } },
          {
            $group: {
              _id: null,
              orders: { $sum: 1 },
              revenueCents: { $sum: '$totalCents' },
              itemsSold: { $sum: '$itemCount' },
            },
          },
        ],
      },
    },
  ])

  // Turn the groups into exactly 12 months, oldest first — months without orders get zeros
  const byMonth = new Map(orderStats.monthly.map((row) => [row._id, row]))
  const monthly = Array.from({ length: 12 }, (_, i) => {
    const start = monthStart(now, i - 11)
    const key = start.toISOString().slice(0, 7) // "2026-10"
    const row = byMonth.get(key)
    return {
      month: key,
      label: monthLabel.format(start), // "Oct"
      orders: row?.orders ?? 0,
      revenueCents: row?.revenueCents ?? 0,
      itemsSold: row?.itemsSold ?? 0,
    }
  })

  const current = monthly.at(-1) // this month so far
  const previous = orderStats.lastMonthSoFar[0] ?? { orders: 0, revenueCents: 0, itemsSold: 0 }

  // These four don't depend on each other, so we ask for them all at the same time
  const [activeUsers, activeUsersAtMonthStart, lowStock, recentOrders] = await Promise.all([
    User.countDocuments({ isActive: true }),
    User.countDocuments({ isActive: true, createdAt: { $lt: thisMonth } }),
    Product.find({ isActive: true, stock: { $lte: LOW_STOCK_LIMIT } }).sort({ stock: 1, name: 1 }).limit(5),
    Order.find().sort({ createdAt: -1 }).limit(5),
  ])

  res.json({
    stats: {
      users: { value: activeUsers, change: percentChange(activeUsers, activeUsersAtMonthStart) },
      itemsSold: { value: current.itemsSold, change: percentChange(current.itemsSold, previous.itemsSold) },
      revenueCents: { value: current.revenueCents, change: percentChange(current.revenueCents, previous.revenueCents) },
      orders: { value: current.orders, change: percentChange(current.orders, previous.orders) },
    },
    monthly,
    lowStock,
    lowStockLimit: LOW_STOCK_LIMIT,
    recentOrders,
  })
}
