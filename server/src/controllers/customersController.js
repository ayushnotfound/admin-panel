import Order from '../models/Order.js'
import { containsText, listResponse } from '../utils/pagination.js'

// The Customers endpoint (API.md, section 10).
//
// There's no customers collection. Every order keeps its own copy of the customer, like a
// receipt, and a "customer" is simply every order with the same email address, added up.
// Think of a pile of receipts sorted into one pile per email: count each pile, add up its
// totals, and read the name off the newest receipt.

// GET /api/customers?search=&email=&sort=&order=&page=&limit=
export async function listCustomers(req, res) {
  const { search, email, sort, order, page, limit } = req.valid.query
  const direction = order === 'desc' ? -1 : 1

  // The search runs AFTER grouping, on the customer's current name (from their newest order).
  // After $group, the email lives in `_id`.
  const searchFilter = search ? { $or: [{ name: containsText(search) }, { _id: containsText(search) }] } : {}

  // An aggregation is a "pipeline", like a factory line: each stage passes its result to the next.
  const pipeline = [
    // 1. Only orders with an email belong to a customer (walk-in sales have '').
    //    Asked for ONE customer? Then take just their orders — the customer.email index makes that quick.
    { $match: { 'customer.email': email ?? { $nin: ['', null] } } },

    // 2. Oldest first, so that "$last" in the next stage means "from the newest order"
    { $sort: { createdAt: 1 } },

    // 3. One group per email
    {
      $group: {
        _id: '$customer.email',
        name: { $last: '$customer.name' },
        // Every phone number, oldest → newest. Some orders have none (''), so the newest
        // non-empty one is picked below, in JavaScript, where it's easier to read.
        phones: { $push: '$customer.phone' },
        orderCount: { $sum: 1 },
        // Cancelled orders count as orders, but not as money spent (like the dashboard)
        spentCents: { $sum: { $cond: [{ $eq: ['$status', 'cancelled'] }, 0, '$totalCents'] } },
        firstOrderAt: { $min: '$createdAt' },
        lastOrderAt: { $max: '$createdAt' },
      },
    },

    // 4. The search (if any)
    { $match: searchFilter },

    // 5. One page AND the total number of customers, in one trip: $facet runs two pipelines on
    //    the same groups. `_id` (the email) breaks ties, so pages never overlap — see utils/pagination.js.
    {
      $facet: {
        items: [{ $sort: { [sort]: direction, _id: direction } }, { $skip: (page - 1) * limit }, { $limit: limit }],
        total: [{ $count: 'count' }],
      },
    },
  ]

  const [[result], ordersWithoutEmail] = await Promise.all([
    // Sort names the way people expect: "ava" next to "Ava", not after every capital letter
    Order.aggregate(pipeline).collation({ locale: 'en', strength: 2 }),
    // Shown on the page, so nobody wonders why some orders aren't on anyone's list
    Order.countDocuments({ 'customer.email': { $in: ['', null] } }),
  ])

  const items = result.items.map((group) => ({
    email: group._id,
    name: group.name,
    phone: group.phones.findLast((phone) => phone) ?? '', // the newest one that isn't empty
    orderCount: group.orderCount,
    spentCents: group.spentCents,
    firstOrderAt: group.firstOrderAt,
    lastOrderAt: group.lastOrderAt,
  }))
  const total = result.total[0]?.count ?? 0 // $count gives nothing at all when there are no groups

  res.json({ ...listResponse(items, total, { page, limit }), ordersWithoutEmail })
}
