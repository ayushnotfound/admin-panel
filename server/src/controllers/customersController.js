import mongoose from 'mongoose'
import Order from '../models/Order.js'
import Customer from '../models/Customer.js'
import User from '../models/User.js'
import { formatAddress } from '../models/address.js'
import { containsText, listResponse } from '../utils/pagination.js'
import { logActivity, changedFields, startingValues } from '../utils/activity.js'
import { hasPermission } from '../config/roles.js'
import { HttpError } from '../utils/HttpError.js'
import { scopedStaffIds } from '../utils/scope.js'
import { findCustomerInScope, resolveOwner } from '../rules/customerRules.js'

// The Customers endpoints (API.md, section 10).
//
// A customer has TWO halves, and the point of this file is that they stay apart:
//
//   * the ORDERS half — how many, how much, when. Nobody types these in: they are added up
//     from the orders themselves, every time. Think of a pile of receipts sorted into one pile
//     per email address: count each pile and add up its totals.
//   * the RECORD half (models/Customer.js) — the name, phone, company, address, how we met
//     them, the notes, and since Phase 23 who looks after them and how far a lead has got.
//     This is typed in, and it can be edited without touching a receipt.
//
// Either half can be missing. Somebody who bought something and gave an email has orders and
// no record; somebody we have only spoken to has a record and no orders, and that is what the
// app calls a LEAD. So `status` is not stored anywhere — it is `orderCount > 0 ? 'customer' :
// 'lead'`, worked out below. A stored status would be a second copy of something the orders
// already know, and a copy is a thing that can disagree with what it was copied from.
//
// Phase 23 added a second field that follows exactly the same rule: `stage`. The four stages a
// person can type in are the LEAD ones (new → contacted → interested, or lost); `won` is never
// stored, because having an order IS being won. So a lead's first order promotes them with
// nothing written down, and cancelling it puts them back where they were.

// The fields an edit may change — and so the ones the activity log compares.
// Not `email`: it is the customer's identity (models/Customer.js) and the route refuses it.
// Not `owner` either: handing somebody over has its own endpoint, its own permission and its
// own kind of log entry (see assignCustomer at the bottom).
// Not `address`: five fields would make five dull log lines, so it is compared separately
// below and logged as ONE readable line, exactly as an order's address is.
// Not `stage`: it changes on its own, as `customer.stage_changed`, so that "who worked this
// lead, and when" reads as its own story in the log rather than being mixed in with a
// corrected phone number.
const EDITABLE_FIELDS = ['name', 'phone', 'company', 'source', 'notes']

// A person, as this API talks about one: an id and a name, nothing else. Used for the owner,
// which is a LINK to a user (models/Customer.js explains why it is a link and `createdBy` is a
// copy) and so has to be looked up before it can be sent.
const shapeOwner = (user) => (user ? { id: user._id, name: user.name } : null)

// The record, field by field, as the API sends it. A fixed list on purpose: whatever gets added
// to the model later can't leak out of here by accident. `owner` arrives already looked up,
// because the two callers find it in two different ways — the list resolves twenty of them in
// one `$lookup`, a single write just populates the one.
const shapeRecord = (doc, owner = null) =>
  doc && {
    id: doc._id,
    name: doc.name,
    email: doc.email,
    phone: doc.phone,
    company: doc.company,
    address: doc.address,
    source: doc.source,
    stage: doc.stage,
    owner,
    // A fresh record has an `assignedBy` sub-document with nothing in it, which would be an
    // empty object on the wire and read as "somebody assigned this" by the bell. Nobody has.
    assignedBy: doc.assignedBy?.id ? { id: doc.assignedBy.id, name: doc.assignedBy.name } : null,
    assignedAt: doc.assignedAt ?? null,
    notes: doc.notes,
    createdBy: doc.createdBy,
    createdAt: doc.createdAt,
    updatedAt: doc.updatedAt,
  }

// One record, with its owner's name, ready to send back from a write endpoint.
async function recordResponse(customer) {
  await customer.populate({ path: 'owner', select: 'name' })
  return shapeRecord(customer, shapeOwner(customer.owner))
}

// GET /api/customers?search=&email=&status=&stage=&owner=&sort=&order=&page=&limit=
export async function listCustomers(req, res) {
  const { search, email, status, stage, owner, sort, order, page, limit } = req.valid.query
  const direction = order === 'desc' ? -1 : 1

  // WHOSE CUSTOMERS MAY I SEE? (Phase 23.) `ids` is null for an admin, meaning "no filter at
  // all" — see utils/scope.js, the one place that decides how wide somebody's world is.
  const { ids } = await scopedStaffIds(req.user)

  // 'me' saves the browser from having to know its own user id to ask the commonest question
  // on the page ("show me mine").
  const ownerId = owner === 'me' ? req.user._id : owner && new mongoose.Types.ObjectId(owner)

  // Asked for ONE customer? Then only their orders, and only their record.
  const emailFilter = email ?? { $nin: ['', null] }

  // An aggregation is a "pipeline", like a factory line: each stage passes its result to the next.
  const pipeline = [
    // ----- The orders half -----
    // 1. Only orders with an email belong to a customer (walk-in sales have '').
    //    One email → the `customer.email` index makes that quick.
    //
    //    Note what is NOT here: a filter on who took the order. A customer's totals are facts
    //    about the CUSTOMER ("they have spent $412 with us"), not about one colleague's work,
    //    so they are always the whole truth. The scope decides which customers are LISTED
    //    (step 6b), not what each of them is worth — the same decision as Phase 16's "everyone
    //    may read the shop's numbers".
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
        // Everybody who has ever served this customer. This is the second half of "is this
        // customer mine?" (rules/customerRules.js): a walk-in who gave an email has no record
        // and so no owner, and without this they would drop off the page of the very person
        // who served them. $addToSet = a list with no repeats.
        staffIds: { $addToSet: '$createdBy.id' },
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
            staffIds: [],
            orderCount: 0,
            spentCents: 0,
            firstOrderAt: null,
            lastOrderAt: null,
          },
          '$merged',
        ],
      },
    },

    // 6b. WHOSE CUSTOMERS AM I ALLOWED TO SEE? Either half of them can make a customer mine:
    //     I own the record, or my scope took one of their orders. It has to sit here — after
    //     both halves have met — and it has to be a stage in the pipeline rather than a check
    //     in JavaScript afterwards, or a search term or a page size would quietly reach past it.
    ...(ids ? [{ $match: { $or: [{ 'record.owner': { $in: ids } }, { staffIds: { $in: ids } }] } }] : []),

    // 7. The worked-out fields. `name` has to exist before the search below can look at it, and
    //    it and `createdAt` have to be at the TOP level before the sort in step 9 can use
    //    them: a sort can only name a field, not work one out. `createdAt` is when the RECORD
    //    was written down, which is null for somebody who only has orders.
    {
      $set: {
        name: { $ifNull: ['$record.name', '$orderName'] },
        status: { $cond: [{ $gt: ['$orderCount', 0] }, 'customer', 'lead'] },
        // The same trick as `status`, for the same reason: one order and they are won, with
        // nothing written to the record. Somebody with no record at all has no stage.
        stage: { $cond: [{ $gt: ['$orderCount', 0] }, 'won', { $ifNull: ['$record.stage', null] }] },
        createdAt: { $ifNull: ['$record.createdAt', null] },
      },
    },

    // 8. The search (on the name as shown, and on the email) and the filters. `owner` NARROWS
    //    what step 6b already allowed — it can never widen it, which is why an employee asking
    //    for a colleague's customers gets an empty page rather than somebody else's work.
    ...(search ? [{ $match: { $or: [{ name: containsText(search) }, { _id: containsText(search) }] } }] : []),
    ...(status ? [{ $match: { status } }] : []),
    ...(stage ? [{ $match: { stage } }] : []),
    ...(ownerId ? [{ $match: { 'record.owner': ownerId } }] : []),

    // 9. One page AND the total number of customers, in one trip: $facet runs two pipelines on
    //    the same rows. `_id` (the email) breaks ties, so pages never overlap — see
    //    utils/pagination.js.
    {
      $facet: {
        items: [
          { $sort: { [sort]: direction, _id: direction } },
          { $skip: (page - 1) * limit },
          { $limit: limit },
          // The owner's NAME, looked up here rather than copied onto the record (the model
          // explains why). It is the last stage on purpose: by now there are at most `limit`
          // rows left, so this reads twenty users instead of all of them.
          {
            $lookup: {
              from: 'users',
              localField: 'record.owner',
              foreignField: '_id',
              as: 'ownerDoc',
              pipeline: [{ $project: { name: 1 } }],
            },
          },
        ],
        total: [{ $count: 'count' }],
      },
    },
  ]

  const [[result], ordersWithoutEmail] = await Promise.all([
    // Sort names the way people expect: "ava" next to "Ava", not after every capital letter
    Order.aggregate(pipeline).collation({ locale: 'en', strength: 2 }),
    // Shown on the page, so nobody wonders why some orders aren't on anyone's list. Scoped the
    // same way the list is: an employee is told about the walk-ins THEY served.
    Order.countDocuments({
      'customer.email': { $in: ['', null] },
      ...(ids ? { 'createdBy.id': { $in: ids } } : {}),
    }),
  ])

  const items = result.items.map((row) => {
    const owner = shapeOwner(row.ownerDoc?.[0])
    return {
      email: row._id,
      name: row.name,
      // The record's number is the current one; otherwise the newest receipt that had one
      phone: row.record?.phone || row.phones.findLast((phone) => phone) || '',
      status: row.status,
      // Lifted out of `record` so a list row needn't dig for the two things every row shows.
      // Both are null for somebody known only from their orders: nobody has written them down,
      // so nobody owns them and no lead was ever worked.
      stage: row.stage,
      owner,
      orderCount: row.orderCount,
      spentCents: row.spentCents,
      firstOrderAt: row.firstOrderAt,
      lastOrderAt: row.lastOrderAt,
      record: shapeRecord(row.record, owner),
    }
  })
  const total = result.total[0]?.count ?? 0 // $count gives nothing at all when there are no rows

  res.json({ ...listResponse(items, total, { page, limit }), ordersWithoutEmail })
}

// POST /api/customers — write a new record down (a lead, until they order something)
export async function createCustomer(req, res) {
  const { ownerId, ...fields } = req.valid.body

  // WHO LOOKS AFTER THEM? You, unless you said otherwise — and saying otherwise is the same act
  // as the /assign endpoint below, so it needs the same permission and the same rules about who
  // you may name. Writing a lead down FOR somebody is how a manager hands work out.
  let owner = req.user
  if (ownerId && String(ownerId) !== String(req.user._id)) {
    if (!hasPermission(req.user.role, 'assign_customers')) {
      throw new HttpError(403, "You can only add customers for yourself")
    }
    owner = await resolveOwner(req.user, ownerId)
  }
  const handedOver = String(owner._id) !== String(req.user._id)

  // A second record for the same email is caught by the unique index → 409 "That email is
  // already in use". It has to be: two records for one person would both claim their orders.
  const customer = await Customer.create({
    ...fields,
    owner: owner._id,
    // Written down for somebody else? Then it was also HANDED to them, and their bell should
    // say so — the bell reads these two fields (API.md, section 15).
    ...(handedOver ? { assignedBy: { id: req.user._id, name: req.user.name }, assignedAt: new Date() } : {}),
    createdBy: { id: req.user._id, name: req.user.name },
  })

  await logActivity(
    req.user,
    'customer.created',
    { id: customer._id, label: customer.name },
    startingValues({ email: customer.email, source: customer.source, stage: customer.stage, owner: owner.name }),
  )
  res.status(201).json({ customer: await recordResponse(customer) })
}

// PATCH /api/customers/:id — any field except the email and the owner. Sending `address`
// replaces the WHOLE address (all five parts together), exactly like an order's shipping address.
export async function updateCustomer(req, res) {
  // Not findByIdOr404: a record outside my scope must look exactly like one that doesn't exist
  // (rules/customerRules.js explains why that is a 404 and not a 403).
  const customer = await findCustomerInScope(req.user, req.params.id)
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

  // Moving a lead along is its own event, not an edit — so one PATCH can write two entries,
  // and "contacted → interested" reads as a step in the story of this lead rather than as a
  // line in a list of corrected fields.
  if (customer.stage !== before.stage) {
    await logActivity(
      req.user,
      'customer.stage_changed',
      { id: customer._id, label: customer.name },
      [{ field: 'stage', from: before.stage, to: customer.stage }],
    )
  }

  res.json({ customer: await recordResponse(customer) })
}

// POST /api/customers/:id/assign — hand this customer to somebody (`assign_customers`)
//
// Its own endpoint rather than a field on PATCH, because it is a different kind of act: it moves
// WORK between people rather than correcting what we know about a customer. Hence its own
// permission (admins and managers), its own line in the activity log, and the two fields that
// let somebody's bell tell them about it.
export async function assignCustomer(req, res) {
  const customer = await findCustomerInScope(req.user, req.params.id)
  const owner = await resolveOwner(req.user, req.valid.body.ownerId)

  // Already theirs? Then nothing happened — and an activity entry saying "owner: Ella → Ella"
  // would be a line of noise in a log somebody has to read.
  if (String(customer.owner ?? '') === String(owner._id)) {
    return res.json({ customer: await recordResponse(customer) })
  }

  // The name of whoever had them before, for the log. Looked up now, because the record only
  // keeps the link — and a record written before Phase 23 may have had nobody at all.
  const previous = customer.owner ? await User.findById(customer.owner).select('name') : null

  customer.owner = owner._id
  customer.assignedBy = { id: req.user._id, name: req.user.name }
  customer.assignedAt = new Date()
  await customer.save()

  // The two NAMES, like `user.manager_changed` — an id in the log would need looking up by
  // whoever reads it, and the whole point of the log is that it reads as sentences.
  await logActivity(
    req.user,
    'customer.assigned',
    { id: customer._id, label: customer.name },
    [{ field: 'owner', from: previous?.name ?? null, to: owner.name }],
  )

  res.json({ customer: await recordResponse(customer) })
}

// DELETE /api/customers/:id — removes the RECORD, nothing else.
// The orders stay exactly as they were, so somebody who has bought something doesn't vanish
// from the page: they simply go back to being worked out from their orders, as they were before
// this phase. A lead has no orders, so their row really does disappear — there was nothing
// else to them.
export async function deleteCustomer(req, res) {
  const customer = await findCustomerInScope(req.user, req.params.id)
  await customer.deleteOne()
  // The record is gone, but its name was copied into the entry — the log still reads correctly
  await logActivity(req.user, 'customer.deleted', { id: customer._id, label: customer.name })
  res.status(204).end() // 204 = "done, nothing to send back"
}
