import Customer from '../../models/Customer.js'
import Order from '../../models/Order.js'
import User from '../../models/User.js'

// Phase 23: every customer record says who looks after them. This brings a database written
// before that field existed up to the rule.
//
// ===== Why a migration rather than a required field =====
// The same reason as `assignManagers`: making `owner` required in the schema would reject every
// record that already exists — including on the very save that tried to give it an owner. So
// the invariant is enforced where records are created (customersController.js, which always
// sets one) and an existing shop is brought up to it once, here.
//
// ===== Who gets each customer =====
// Whoever has served them most. The people in a shop already know who "their" customers are;
// the orders are the only written record of it, so they are the best guess available:
//
//   1. the staff member who took the most of that customer's orders (ties → the most recent);
//   2. failing that — a lead, with no orders at all — whoever wrote the record down.
//
// It is still a GUESS, which is why every assignment is printed. "Most orders" is not the same
// as "looks after them", and an admin reading the list can move anybody who landed wrongly
// (Customers page → Assign), rather than having to unpick a silent decision.
//
// ===== Safe to run twice =====
// It only looks at records with no owner, so a second run finds nothing. It can never move
// somebody an admin has already assigned by hand.
export async function assignCustomerOwners() {
  const orphans = await Customer.find({ $or: [{ owner: null }, { owner: { $exists: false } }] })
    .select('name email createdBy')
    .sort({ email: 1 })

  if (orphans.length === 0) {
    console.log('Every customer record already has an owner — nothing to do.')
    return
  }

  console.log(`${orphans.length} customer record${orphans.length === 1 ? '' : 's'} with no owner.\n`)

  // Who took how many of these customers' orders? One aggregation for all of them rather than
  // one query each: `$sortByCount` would lose the date, so this groups by email + staff member
  // and keeps both the count and the latest order, then sorts so the best candidate per email
  // comes first.
  const emails = orphans.map((customer) => customer.email)
  const counts = await Order.aggregate([
    { $match: { 'customer.email': { $in: emails } } },
    {
      $group: {
        _id: { email: '$customer.email', staffId: '$createdBy.id' },
        orders: { $sum: 1 },
        lastAt: { $max: '$createdAt' },
      },
    },
    // Most orders wins; a tie goes to whoever served them most recently.
    { $sort: { orders: -1, lastAt: -1 } },
    { $group: { _id: '$_id.email', staffId: { $first: '$_id.staffId' }, orders: { $first: '$orders' } } },
  ])
  const bestByEmail = new Map(counts.map((row) => [row._id, row]))

  // Only hand a customer to somebody who still works here. A former colleague's name is fine
  // on an order (that is history) but not as an owner (that is a job somebody has to do), so
  // their customers fall through to rule 2, or stay ownerless for an admin to place.
  const activeIds = new Set(
    (await User.find({ isActive: true }).select('_id')).map((user) => String(user._id)),
  )
  const names = new Map((await User.find().select('name')).map((user) => [String(user._id), user.name]))

  const writes = []
  let unplaced = 0

  for (const customer of orphans) {
    const best = bestByEmail.get(customer.email)
    const candidates = [
      best && { id: best.staffId, why: `${best.orders} order${best.orders === 1 ? '' : 's'}` },
      customer.createdBy?.id && { id: customer.createdBy.id, why: 'wrote the record' },
    ]
    const chosen = candidates.find((candidate) => candidate && activeIds.has(String(candidate.id)))

    if (!chosen) {
      unplaced += 1
      console.log(`  ${customer.email.padEnd(32)} → nobody active to give them to`)
      continue
    }

    console.log(`  ${customer.email.padEnd(32)} → ${names.get(String(chosen.id))} (${chosen.why})`)
    writes.push({ updateOne: { filter: { _id: customer._id }, update: { $set: { owner: chosen.id } } } })
  }

  if (writes.length > 0) {
    const result = await Customer.bulkWrite(writes)
    console.log(`\nGave ${result.modifiedCount} record${result.modifiedCount === 1 ? '' : 's'} an owner.`)
  }
  if (unplaced > 0) {
    console.log(
      `${unplaced} record${unplaced === 1 ? '' : 's'} left without one: everybody who dealt with them has left. ` +
        'Assign those by hand on the Customers page.',
    )
  }
  console.log('Check the Customers page and re-assign anybody who landed with the wrong person.')

  // No activity entries: a migration has no actor to attribute them to (see assignManagers.js
  // for the same reasoning). Hand-overs made afterwards through the API are logged as
  // `customer.assigned`, with the person who made them.
}
