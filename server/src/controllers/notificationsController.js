import Order from '../models/Order.js'
import Product, { runningLowFilter, DEFAULT_REORDER_LEVEL } from '../models/Product.js'
import StockMovement from '../models/StockMovement.js'
import Customer from '../models/Customer.js'
import WeeklyReport from '../models/WeeklyReport.js'
import User from '../models/User.js'
import { hasPermission } from '../config/roles.js'
import { scopedStaffIds } from '../utils/scope.js'

// The notification bell (API.md, section 15).
//
// ===== There is no `notifications` collection =====
// Nothing is written when something notable happens. The bell ASKS the orders, the
// returns and the stock movements "what has happened lately?" every time it is opened —
// exactly how the Customers page works out a customer from the orders that mention them
// (customersController.js).
//
// Why that way round? A stored notification is a copy, and a copy can disagree with the
// thing it was copied from: cancel the order and the "new order" message would still be
// sitting there. Worked out on the spot, the bell can't be out of date — and there is no
// fan-out to write ("one row per event per user" is 25 rows for 25 staff), no clean-up job
// and nothing to migrate.
//
// The cost is that "read" can't be a flag on each notification, because there is nothing to
// put a flag on. Instead each user carries ONE bookmark — `notificationsSeenAt` — and
// anything newer than it is unread. That is all a bell actually needs.
//
// Everyone gets a bell (no permission of its own), but each KIND of item is gated by the
// permission that would let you open the thing it points at, so a notification can never be
// a link to a page the person is not allowed to see. (That is why being handed a customer is
// behind `view_orders` even though the customer is yours: the Customers page it links to is.)

const DAY_MS = 24 * 60 * 60 * 1000

// How far back to look. Older than this isn't news any more, and the limit is also what
// keeps the three queries small and fast however many years of orders pile up.
const WINDOW_DAYS = 14

// At most this many of each kind, and this many in the end. A bell is a glance, not a list
// page — Orders, Products and Activity are there for the whole story.
const PER_KIND = 10
const MAX_ITEMS = 20

// ----- "Someone took an order" -----
// Your own sales are left out: you were there, you don't need telling.
async function placedOrders(me, since) {
  const orders = await Order.find({ createdAt: { $gte: since }, 'createdBy.id': { $ne: me._id } })
    .sort({ createdAt: -1 })
    .limit(PER_KIND)
    .select('orderNumber customer.name totalCents status createdBy.name createdAt')

  return orders.map((order) => ({
    // The id is what React uses as a key and what tells two items apart. It is built from
    // what the item IS, so the same event always has the same id between two refreshes.
    id: `order-placed-${order._id}`,
    kind: 'order_placed',
    at: order.createdAt,
    orderId: String(order._id),
    orderNumber: order.orderNumber,
    customerName: order.customer.name,
    totalCents: order.totalCents,
    status: order.status,
    actorName: order.createdBy.name,
  }))
}

// ----- "Something came back" -----
// A return is money going out of the shop, so it is the one kind that is always worth a look.
async function bookedReturns(me, since) {
  const orders = await Order.find({ 'returns.at': { $gte: since } })
    .sort({ updatedAt: -1 })
    .limit(PER_KIND)
    .select('orderNumber customer.name returns')

  // One order can hold several returns, and only the recent ones matter — so this walks the
  // array rather than trusting the match: finding the ORDER is not the same as finding which
  // of its returns was the recent one.
  return orders.flatMap((order) =>
    order.returns
      .filter((entry) => entry.at >= since && String(entry.by.id) !== String(me._id))
      .map((entry, index) => ({
        id: `order-returned-${order._id}-${entry.at.getTime()}-${index}`,
        kind: 'order_returned',
        at: entry.at,
        orderId: String(order._id),
        orderNumber: order.orderNumber,
        customerName: order.customer.name,
        itemCount: entry.items.reduce((sum, line) => sum + line.quantity, 0),
        refundCents: entry.refundCents,
        reason: entry.reason,
        restocked: entry.restocked,
        actorName: entry.by.name,
      })),
  )
}

// ----- "We're nearly out of something" -----
// This one is a STATE, not an event: what matters is the products that are low *now*. The
// stock movements are only used to find out WHEN each one dropped that far, so the item can
// be sorted among the others and counted as read or unread.
async function lowStock(since) {
  const products = await Product.find({ isActive: true, ...runningLowFilter })
    .sort({ stock: 1 }) // the emptiest shelves first
    .limit(PER_KIND)
    .select('name sku stock reorderLevel')

  if (products.length === 0) return []

  // The most recent movement that TOOK stock away (change < 0) for each of those products.
  // A delivery that arrived afterwards doesn't count as the moment it ran low.
  const drops = await StockMovement.aggregate([
    {
      $match: {
        product: { $in: products.map((product) => product._id) },
        createdAt: { $gte: since },
        change: { $lt: 0 },
      },
    },
    { $sort: { createdAt: -1 } },
    { $group: { _id: '$product', at: { $first: '$createdAt' }, stockAfter: { $first: '$stockAfter' } } },
  ])
  const dropByProduct = new Map(drops.map((drop) => [String(drop._id), drop]))

  // flatMap with [] / [item] is "map and drop some": a product that has been sitting low for
  // months has no recent drop, and that is not news — it is a job for the Products page.
  return products.flatMap((product) => {
    const drop = dropByProduct.get(String(product._id))
    const reorderLevel = product.reorderLevel ?? DEFAULT_REORDER_LEVEL
    if (!drop || drop.stockAfter > reorderLevel) return []

    return [
      {
        id: `low-stock-${product._id}`,
        kind: 'low_stock',
        at: drop.at,
        productId: String(product._id),
        name: product.name,
        sku: product.sku,
        stock: product.stock,
        reorderLevel,
      },
    ]
  })
}

// ----- "Someone gave me a customer" -----
// The only kind that is about YOU rather than about the shop, and the one that proves the "no
// notifications collection" rule can stretch: there is no event to read here, so it is worked
// out from the two fields the record itself keeps (`assignedBy`, `assignedAt` — Phase 23).
//
// "Who handed this to me, and when" is a fact about the record, not a copy of one: hand the
// customer on again and it is overwritten, which is exactly right, because the old hand-over
// has stopped being true.
async function assignedCustomers(me, since) {
  const records = await Customer.find({
    owner: me._id,
    assignedAt: { $gte: since },
    // Assigned it to yourself? You already know. (The same rule as your own orders.)
    'assignedBy.id': { $ne: me._id },
  })
    .sort({ assignedAt: -1 })
    .limit(PER_KIND)
    .select('name email assignedBy assignedAt')

  if (records.length === 0) return []

  // Lead or customer? That is never stored (customersController.js explains why), so it is the
  // same question asked here: has anybody with this email ever ordered? `distinct` answers for
  // all ten at once, on the `customer.email` index, instead of ten separate counts.
  const emails = records.map((record) => record.email)
  const haveOrdered = new Set(await Order.distinct('customer.email', { 'customer.email': { $in: emails } }))

  return records.map((record) => ({
    // The time is part of the id, so being handed the same customer twice is two items — the
    // second one really is news.
    id: `customer-assigned-${record._id}-${record.assignedAt.getTime()}`,
    kind: 'customer_assigned',
    at: record.assignedAt,
    customerId: String(record._id),
    email: record.email,
    name: record.name,
    status: haveOrdered.has(record.email) ? 'customer' : 'lead',
    actorName: record.assignedBy.name,
  }))
}

// ----- "Somebody's week is waiting for me" (Phase 25) -----
// A manager's half of the weekly report: the reports in their team that nobody has replied to
// yet. Like `low_stock` this is a STATE rather than an event — what matters is what is still
// unreviewed — and the submission time is used only to date the item, so it can be sorted
// among the others and counted as read or unread.
//
// It needs `review_reports`, which is the permission for the page it links to: the rule the
// whole bell follows is that an item can never be a link somewhere you may not go.
async function reportsToReview(me, since) {
  // Whose reports are mine to read? The same answer as everywhere else since Phase 24 —
  // `ids` is null for an admin, meaning "the whole shop".
  const { ids } = await scopedStaffIds(me)

  const reports = await WeeklyReport.find({
    createdAt: { $gte: since },
    review: { $exists: false },
    // Your own week isn't yours to review (the controller refuses it), so it isn't news either
    'author.id': { $ne: me._id, ...(ids ? { $in: ids } : {}) },
  })
    .sort({ createdAt: -1 })
    .limit(PER_KIND)
    .select('week author createdAt')

  return reports.map((report) => ({
    id: `report-submitted-${report._id}`,
    kind: 'report_submitted',
    at: report.createdAt,
    reportId: String(report._id),
    week: report.week,
    actorName: report.author.name,
  }))
}

// ----- "My week has been read" -----
// The other half, and the one that makes submitting a report feel like talking to somebody
// rather than filing a form. Worked out from the review the record already holds — no event,
// no second collection — and skipped when you reviewed it yourself, which can't happen
// anyway (the controller refuses it) but costs one line to say out loud.
async function reviewedReports(me, since) {
  const reports = await WeeklyReport.find({
    'author.id': me._id,
    'review.at': { $gte: since },
    'review.by.id': { $ne: me._id },
  })
    .sort({ 'review.at': -1 })
    .limit(PER_KIND)
    .select('week review')

  return reports.map((report) => ({
    id: `report-reviewed-${report._id}-${report.review.at.getTime()}`,
    kind: 'report_reviewed',
    at: report.review.at,
    reportId: String(report._id),
    week: report.week,
    comment: report.review.comment,
    actorName: report.review.by.name,
  }))
}

// GET /api/notifications
export async function getNotifications(req, res) {
  const me = req.user
  const since = new Date(Date.now() - WINDOW_DAYS * DAY_MS)
  const seenAt = me.notificationsSeenAt

  // Only ask for what this person is allowed to open. An employee — the lowest role there
  // is — can see orders and products, so in practice everyone gets both kinds; but the check
  // lives here rather than in the reader's head, so a future role with fewer permissions is
  // handled by itself.
  const jobs = []
  if (hasPermission(me.role, 'view_orders')) {
    jobs.push(placedOrders(me, since), bookedReturns(me, since), assignedCustomers(me, since))
  }
  if (hasPermission(me.role, 'view_products')) jobs.push(lowStock(since))
  // Your own week being read needs no permission: it is your own report (Phase 25). Replying to
  // somebody else's is what `review_reports` is for.
  jobs.push(reviewedReports(me, since))
  if (hasPermission(me.role, 'review_reports')) jobs.push(reportsToReview(me, since))

  // Promise.all runs them at the same time instead of one after another: six questions in
  // the time of the slowest one.
  const groups = await Promise.all(jobs)

  const items = groups
    .flat()
    .sort((a, b) => b.at - a.at) // newest first
    .slice(0, MAX_ITEMS)
    // Never looked? Then everything inside the window is new.
    .map((item) => ({ ...item, unread: !seenAt || item.at > seenAt }))

  res.json({
    items,
    unread: items.filter((item) => item.unread).length,
    seenAt: seenAt ?? null,
  })
}

// POST /api/notifications/seen
// Moves the bookmark to now, which is what clears the badge. `updateOne` rather than
// `save()` so nothing else about the user is written on the way past.
export async function markNotificationsSeen(req, res) {
  const seenAt = new Date()
  await User.updateOne({ _id: req.user._id }, { $set: { notificationsSeenAt: seenAt } })

  // Nothing is written to the activity log: looking at a bell changes nothing in the shop,
  // and an entry every time someone glanced at it would bury the entries that matter.
  res.json({ seenAt, unread: 0 })
}
