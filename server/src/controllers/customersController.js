import Order from '../models/Order.js'
import Customer from '../models/Customer.js'
import { formatAddress } from '../models/address.js'
import { containsText, listResponse } from '../utils/pagination.js'
import { findByIdOr404 } from '../utils/findByIdOr404.js'
import { logActivity, changedFields, startingValues } from '../utils/activity.js'

// The Customers endpoints (API.md, section 10).
//
// A customer has TWO halves, and the point of this file is that they stay apart:
//
//   * the ORDERS half — how many, how much, when. Nobody types these in: they are added up
//     from the orders themselves, every time. Think of a pile of receipts sorted into one pile
//     per email address: count each pile and add up its totals.
//   * the RECORD half (models/Customer.js) — the name, phone, company, address, how we met
//     them and the notes. This is typed in, and it can be edited without touching a receipt.
//
// Either half can be missing. Somebody who bought something and gave an email has orders and
// no record; somebody we have only spoken to has a record and no orders, and that is what the
// app calls a LEAD. So `status` is not stored anywhere — it is `orderCount > 0 ? 'customer' :
// 'lead'`, worked out below. A stored status would be a second copy of something the orders
// already know, and a copy is a thing that can disagree with what it was copied from.

// The fields an edit may change — and so the ones the activity log compares.
// Not `email`: it is the customer's identity (models/Customer.js) and the route refuses it.
// Not `address` either: five fields would make five dull log lines, so it is compared
// separately below and logged as ONE readable line, exactly as an order's address is.
const EDITABLE_FIELDS = ['name', 'phone', 'company', 'source', 'notes']

// The record, field by field, as the API sends it. A fixed list on purpose: whatever gets added
// to the model later can't leak out of here by accident.
const shapeRecord = (doc) =>
  doc && {
    id: doc._id,
    name: doc.name,
    email: doc.email,
    phone: doc.phone,
    company: doc.company,
    address: doc.address,
    source: doc.source,
    notes: doc.notes,
    createdBy: doc.createdBy,
    createdAt: doc.createdAt,
    updatedAt: doc.updatedAt,
  }

// GET /api/customers?search=&email=&status=&sort=&order=&page=&limit=
export async function listCustomers(req, res) {
  const { search, email, status, sort, order, page, limit } = req.valid.query
  const direction = order === 'desc' ? -1 : 1

  // Asked for ONE customer? Then only their orders, and only their record.
  const emailFilter = email ?? { $nin: ['', null] }

  // An aggregation is a "pipeline", like a factory line: each stage passes its result to the next.
  const pipeline = [
    // ----- The orders half -----
    // 1. Only orders with an email belong to a customer (walk-in sales have '').
    //    One email → the `customer.email` index makes that quick.
    { $match: { 'customer.email': emailFilter } },

    // 2. Oldest first, so that "$last" in the next stage means "from the newest order"
    { $sort: { createdAt: 1 } },

    // 3. One group per email. `_id` is the email — that is what both halves are joined on.
    {
      $group: {
        _id: '$customer.email',
        // The name as the newest RECEIPT spells it. Only used when there is no record: a
        // record is somebody keeping this person's details up to date, which beats a copy
        // printed on paper months ago.
        orderName: { $last: '$customer.name' },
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

    // ----- The records half -----
    // 4. $unionWith = "and now also read that collection", like tipping a second box of cards
    //    onto the same table. Each record becomes a row with the SAME `_id` (its email) and
    //    one single field, `record` — deliberately no field name in common with the groups
    //    above, which is what makes step 5 safe. A lead arrives here as a row of its own, with
    //    no matching group: that is how somebody who has never ordered gets onto the page.
    {
      $unionWith: {
        coll: 'customers',
        pipeline: [{ $match: email ? { email } : {} }, { $project: { _id: '$email', record: '$$ROOT' } }],
      },
    },

    // 5. Fold the (at most) two rows for one email back into one. $mergeObjects joins objects
    //    the way { ...a, ...b } does in JavaScript — and because the two kinds of row share no
    //    field but `_id`, it doesn't matter which of them lands on top.
    { $group: { _id: '$_id', merged: { $mergeObjects: '$$ROOT' } } },

    // 6. Fill in the half that wasn't there. A lead has no orders (so 0 and null, rather than
    //    a missing field), and a customer who has never been written down has no record.
    {
      $replaceWith: {
        $mergeObjects: [
          {
            record: null,
            orderName: null,
            phones: [],
            orderCount: 0,
            spentCents: 0,
            firstOrderAt: null,
            lastOrderAt: null,
          },
          '$merged',
        ],
      },
    },

    // 7. The worked-out fields. `name` has to exist before the search below can look at it, and
    //    both it and `createdAt` have to be at the TOP level before the sort in step 9 can use
    //    them: a sort can only name a field, not work one out. `createdAt` is when the RECORD
    //    was written down, which is null for somebody who only has orders.
    {
      $set: {
        name: { $ifNull: ['$record.name', '$orderName'] },
        status: { $cond: [{ $gt: ['$orderCount', 0] }, 'customer', 'lead'] },
        createdAt: { $ifNull: ['$record.createdAt', null] },
      },
    },

    // 8. The search (on the name as shown, and on the email) and the Leads / Customers filter
    ...(search ? [{ $match: { $or: [{ name: containsText(search) }, { _id: containsText(search) }] } }] : []),
    ...(status ? [{ $match: { status } }] : []),

    // 9. One page AND the total number of customers, in one trip: $facet runs two pipelines on
    //    the same rows. `_id` (the email) breaks ties, so pages never overlap — see
    //    utils/pagination.js.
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

  const items = result.items.map((row) => ({
    email: row._id,
    name: row.name,
    // The record's number is the current one; otherwise the newest receipt that had one
    phone: row.record?.phone || row.phones.findLast((phone) => phone) || '',
    status: row.status,
    orderCount: row.orderCount,
    spentCents: row.spentCents,
    firstOrderAt: row.firstOrderAt,
    lastOrderAt: row.lastOrderAt,
    record: shapeRecord(row.record),
  }))
  const total = result.total[0]?.count ?? 0 // $count gives nothing at all when there are no rows

  res.json({ ...listResponse(items, total, { page, limit }), ordersWithoutEmail })
}

// POST /api/customers — write a new record down (a lead, until they order something)
export async function createCustomer(req, res) {
  // A second record for the same email is caught by the unique index → 409 "That email is
  // already in use". It has to be: two records for one person would both claim their orders.
  const customer = await Customer.create({
    ...req.valid.body,
    createdBy: { id: req.user._id, name: req.user.name },
  })

  await logActivity(
    req.user,
    'customer.created',
    { id: customer._id, label: customer.name },
    startingValues({ email: customer.email, source: customer.source }),
  )
  res.status(201).json({ customer })
}

// PATCH /api/customers/:id — any field except the email. Sending `address` replaces the WHOLE
// address (all five parts together), exactly like an order's shipping address.
export async function updateCustomer(req, res) {
  const customer = await findByIdOr404(Customer, req.params.id, 'Customer')
  const before = customer.toObject() // a plain copy of the values, taken before we change anything

  Object.assign(customer, req.valid.body)
  await customer.save()

  // Log only what really changed. Saving the same values again writes no entry.
  const changes = changedFields(before, customer, EDITABLE_FIELDS)
  const addressBefore = formatAddress(before.address)
  const addressAfter = formatAddress(customer.address)
  if (addressBefore !== addressAfter) changes.push({ field: 'address', from: addressBefore, to: addressAfter })

  if (changes.length > 0) {
    await logActivity(req.user, 'customer.updated', { id: customer._id, label: customer.name }, changes)
  }

  res.json({ customer })
}

// DELETE /api/customers/:id — removes the RECORD, nothing else.
// The orders stay exactly as they were, so somebody who has bought something doesn't vanish
// from the page: they simply go back to being worked out from their orders, as they were before
// this phase. A lead has no orders, so their row really does disappear — there was nothing
// else to them.
export async function deleteCustomer(req, res) {
  const customer = await findByIdOr404(Customer, req.params.id, 'Customer')
  await customer.deleteOne()
  // The record is gone, but its name was copied into the entry — the log still reads correctly
  await logActivity(req.user, 'customer.deleted', { id: customer._id, label: customer.name })
  res.status(204).end() // 204 = "done, nothing to send back"
}
