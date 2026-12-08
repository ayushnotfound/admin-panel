import Order from '../models/Order.js'
import Product, { runningLowFilter } from '../models/Product.js'
import User from '../models/User.js'
import { resolvePerson } from '../utils/scope.js'

// GET /api/dashboard (API.md, section 9) — every number on the Dashboard, calculated from
// the real orders in MongoDB. Cancelled orders never count. Months are calendar months in UTC.
//
// Revenue and items sold are NET: money paid back and items that came back are subtracted
// (Phase 15). A refund counts against the month of the ORDER, not the month it was paid back,
// so each month keeps showing what the shop really earned from the orders it took.
// ($ifNull: orders saved before returns existed have no refundedCents field at all.)
//
// ----- THREE DASHBOARDS, ONE ENDPOINT (Phase 21) -----
// An employee opening the app doesn't need the shop's revenue; they need to know how their own
// month is going and what has run out. A manager needs that for their team. An admin needs the
// shop. So the SERVER decides which of the three it is (`scopedOrders`, utils/scope.js) and
// says so in `scope`; the browser renders whatever came back and never compares a role name.
//
// The important part is how little actually differs: it is the SAME pipeline every time, with
// one extra `$match` on who took the order. Anything that is really about the shop rather than
// about a person — which products have run out — is not scoped at all, because an employee is
// exactly who unpacks the delivery.

// First moment of a month in UTC. offset -1 = last month, -11 = eleven months ago.
const monthStart = (date, offset = 0) => new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + offset, 1))

// % difference, rounded to 1 decimal: (120 vs 100) → 20. Nothing to compare with → null.
function percentChange(current, previous) {
  if (!previous) return null
  return Math.round(((current - previous) / previous) * 1000) / 10
}

const monthLabel = new Intl.DateTimeFormat('en-US', { month: 'short', timeZone: 'UTC' })

// The same net sums in three places below, so they are written once here.
const netRevenue = { $sum: { $subtract: ['$totalCents', { $ifNull: ['$refundedCents', 0] }] } }
const netItems = { $sum: { $subtract: ['$itemCount', { $ifNull: ['$returnedCount', 0] }] } }

export async function getDashboard(req, res) {
  const now = new Date()
  const thisMonth = monthStart(now)
  const lastMonth = monthStart(now, -1)
  const firstMonth = monthStart(now, -11) // 12 months in total, including this one

  // Whose work is this dashboard about? `filter` is {} for an admin, "orders I took" for an
  // employee, and "orders my team or I took" for a manager — or ONE person's orders when
  // `?person=` named somebody this asker is allowed to ask about (Phase 24).
  const { scope, staff, person, filter } = await resolvePerson(req.user, req.valid.query.person)

  // Narrowed to one person? Then the cards that describe a WHOLE scope don't belong on it: a
  // team table of one row, or "6 people including you" next to one person's sales, would both
  // be answers to a question nobody asked.
  const isOnePerson = Boolean(person)

  // A fair comparison: this month SO FAR vs the SAME number of days of last month.
  // (On the 14th, comparing half a month with a whole one would always look like a drop.)
  // Capped at the end of last month, e.g. 31 March → compared with all of February.
  const lastMonthSamePoint = new Date(Math.min(lastMonth.getTime() + (now - thisMonth), thisMonth.getTime()))

  // ONE trip to the database, two or three answers: $facet runs several "pipelines" on the same
  // orders. A pipeline is like a factory line: each stage ($match, $group) passes its result on.
  const [orderStats] = await Order.aggregate([
    { $match: { status: { $ne: 'cancelled' }, createdAt: { $gte: firstMonth }, ...filter } },
    {
      $facet: {
        // Totals per month: "2026-10" → { orders, revenueCents, itemsSold }
        monthly: [
          {
            $group: {
              _id: { $dateToString: { format: '%Y-%m', date: '$createdAt' } },
              orders: { $sum: 1 },
              revenueCents: netRevenue,
              itemsSold: netItems,
            },
          },
        ],
        // Totals for last month, up to the same day and time as today
        lastMonthSoFar: [
          { $match: { createdAt: { $gte: lastMonth, $lt: lastMonthSamePoint } } },
          { $group: { _id: null, orders: { $sum: 1 }, revenueCents: netRevenue, itemsSold: netItems } },
        ],
        // A manager's team table: this month, per person who took the orders. Only asked for
        // when somebody has a team — an employee has nobody to list, and the shop-wide version
        // of this already exists as `byStaff` on the Reports page.
        ...(scope === 'team'
          ? {
              byStaff: [
                { $match: { createdAt: { $gte: thisMonth } } },
                { $group: { _id: '$createdBy.id', orders: { $sum: 1 }, revenueCents: netRevenue, itemsSold: netItems } },
              ],
            }
          : {}),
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

  const [lowStock, recentOrders] = await Promise.all([
    // NOT scoped: "running low" is a fact about the shop's shelves, and the person who
    // unpacks the delivery is usually the employee.
    // "Running low" = at or below each product's OWN reorder level (models/Product.js)
    Product.find({ isActive: true, ...runningLowFilter }).sort({ stock: 1, name: 1 }).limit(5),
    // Scoped, and all statuses (a cancelled order is news too)
    Order.find(filter).sort({ createdAt: -1 }).limit(5),
  ])

  const stats = {
    itemsSold: { value: current.itemsSold, change: percentChange(current.itemsSold, previous.itemsSold) },
    revenueCents: { value: current.revenueCents, change: percentChange(current.revenueCents, previous.revenueCents) },
    orders: { value: current.orders, change: percentChange(current.orders, previous.orders) },
  }

  // The fourth card is different per dashboard, and a card that isn't sent simply isn't shown.
  if (scope === 'shop' && !isOnePerson) {
    const [activeUsers, activeUsersAtMonthStart] = await Promise.all([
      User.countDocuments({ isActive: true }),
      User.countDocuments({ isActive: true, createdAt: { $lt: thisMonth } }),
    ])
    stats.users = { value: activeUsers, change: percentChange(activeUsers, activeUsersAtMonthStart) }
  }
  if (scope === 'team' && !isOnePerson) {
    // "6 people, including you". There is no sensible % change for the size of a team, so it
    // has none — StatCard shows the caller's own wording instead of inventing one.
    stats.teamSize = { value: staff.length, change: null }
  }

  res.json({
    scope,
    // Whose numbers these are, when they are one person's: an employee's always are (they are
    // the only person in their world), and anybody else's only when they asked.
    person,
    stats,
    monthly,
    lowStock,
    recentOrders,
    // One row per person, built from `staff` rather than from the groups, so somebody who took
    // nothing this month still appears (with zeros) instead of quietly dropping off their
    // manager's dashboard. Busiest first.
    ...(scope === 'team' && !isOnePerson ? { team: teamRows(staff, orderStats.byStaff, req.user) } : {}),
  })
}

// The manager's team table: each person, with what they took this month.
function teamRows(staff, byStaff, me) {
  const totals = new Map(byStaff.map((row) => [String(row._id), row]))

  return staff
    .map((person) => {
      const row = totals.get(String(person._id))
      return {
        id: person._id,
        name: person.name,
        role: person.role,
        isActive: person.isActive,
        lastLoginAt: person.lastLoginAt,
        isYou: String(person._id) === String(me._id),
        orders: row?.orders ?? 0,
        itemsSold: row?.itemsSold ?? 0,
        revenueCents: row?.revenueCents ?? 0,
      }
    })
    // Busiest first, and by name when two people are level (so the order never wobbles)
    .sort((a, b) => b.revenueCents - a.revenueCents || a.name.localeCompare(b.name))
}
