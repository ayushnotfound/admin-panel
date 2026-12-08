import Order, { NEXT_STATUSES, formatOrderNumber, returnableQuantity } from '../models/Order.js'
import { formatAddress } from '../models/address.js'
import Product from '../models/Product.js'
import { nextSequence } from '../models/Counter.js'
import Discount, { discountAmountCents, discountProblem } from '../models/Discount.js'
import { getSettings } from '../models/Setting.js'
import { hasPermission } from '../config/roles.js'
import { paginate, containsText, dateRangeFilter } from '../utils/pagination.js'
import { findByIdOr404 } from '../utils/findByIdOr404.js'
import { scopedBusiness } from '../utils/scope.js'
import { HttpError } from '../utils/HttpError.js'
import { logActivity, startingValues, changedFields } from '../utils/activity.js'
import { recordStockMovements } from '../utils/stockMovements.js'

// The Orders endpoints (API.md, section 8).

// "Who did it", stored inside the order
const personFrom = (user) => ({ id: user._id, name: user.name })

// ----- WHOSE ORDERS AM I ALLOWED TO TOUCH? (Phase 24) -----
// One order, or a 404 — and a 404 with the SAME message for an order that exists but isn't in
// my scope, exactly as a customer record out of scope answers (rules/customerRules.js). A 403
// would confirm the order number exists, which is something another team's employee shouldn't
// be able to find out.
//
// `scopedBusiness` is the wider of the two scope questions (utils/scope.js): an order is mine
// when I took it OR when it belongs to a customer I look after. Everything that reaches one
// order by its id comes through here — reading it, editing the paperwork, moving its status,
// taking a return — because "I can't see it but I can cancel it" would be a strange shop.
async function findOrderInScope(user, id) {
  const order = await findByIdOr404(Order, id, 'Order')
  const { filter } = await scopedBusiness(user)

  // An admin's filter is {} — nothing to check. For everybody else, ask the database whether
  // THIS order is one of theirs, rather than rebuilding the rule here in JavaScript.
  if (Object.keys(filter).length > 0 && !(await Order.exists({ _id: order._id, ...filter }))) {
    throw new HttpError(404, 'Order not found')
  }
  return order
}

// ----- The money on an order (API.md, section 8) -----
// Worked out in one place, so an order's four numbers always fit together:
//   subtotal − discount + tax = total
// Tax is charged on what the customer really pays, so AFTER the discount: a 10% code on a
// $100 order with 8.5% tax gives $100 − $10 + $7.65 = $97.65, not $108.50 − $10.
function moneyFor(subtotalCents, discountCents, taxRateBasisPoints) {
  const taxableCents = subtotalCents - discountCents
  // Basis points are hundredths of a percent: 850/10000 = 8.5%. Rounded, because a tenth
  // of a cent doesn't exist.
  const taxCents = Math.round((taxableCents * taxRateBasisPoints) / 10000)
  return { subtotalCents, discountCents, taxCents, taxRateBasisPoints, totalCents: taxableCents + taxCents }
}

// Take one use of a discount code, or explain why it can't be used.
// The `$expr` condition is the important part: "maxUses is 0 (unlimited), OR usedCount is still
// below it". Checking first and then counting up would let two tills past the last use.
async function claimDiscount(code, subtotalCents) {
  const discount = await Discount.findOne({ code })
  if (!discount) throw new HttpError(400, `There's no code ${code}`, { errors: { discountCode: `There's no code ${code}` } })

  const problem = discountProblem(discount, subtotalCents)
  if (problem) throw new HttpError(409, problem)

  const claimed = await Discount.findOneAndUpdate(
    {
      _id: discount._id,
      isActive: true,
      $expr: { $or: [{ $eq: ['$maxUses', 0] }, { $lt: ['$usedCount', '$maxUses'] }] },
    },
    { $inc: { usedCount: 1 } },
    { returnDocument: 'after' },
  )
  if (!claimed) throw new HttpError(409, `Code ${discount.code} has been used up`)

  return {
    // A COPY on the order, like the prices: switching the code off later mustn't change what
    // this order says it cost.
    discount: { code: claimed.code, type: claimed.type, value: claimed.value, description: claimed.description },
    discountCents: discountAmountCents(claimed, subtotalCents),
  }
}

// GET /api/orders?search=&customerEmail=&status=&returned=&from=&to=&sort=&order=&page=&limit=
export async function listOrders(req, res) {
  const { search, customerEmail, status, returned, from, to, sort, order, page, limit } = req.valid.query

  const filter = {}
  if (returned === 'true') filter.returnedCount = { $gt: 0 } // orders something came back from
  // An EXACT match, not "contains": "ann@example.com" must not also bring Joann's orders
  if (customerEmail) filter['customer.email'] = customerEmail
  if (status) filter.status = status
  // Dates arrive as "2026-10-14" (see dateRangeFilter for how `to` includes the whole day)
  if (from || to) filter.createdAt = dateRangeFilter(from, to)

  // WHOSE ORDERS (Phase 24). The scope is a filter the DATABASE applies, not a check done
  // afterwards — so no search term and no page size can reach past it.
  const { scope, filter: scopeFilter } = await scopedBusiness(req.user)

  // Both the search and the scope want an `$or`, and one object can only have one key of that
  // name — the second would silently replace the first, which here would mean a search that
  // ignored the scope. `$and` is how you say "both of these, each with its own $or".
  const and = []
  if (search) {
    const text = containsText(search)
    and.push({ $or: [{ orderNumber: text }, { 'customer.name': text }, { 'customer.email': text }] })
  }
  if (Object.keys(scopeFilter).length > 0) and.push(scopeFilter)
  if (and.length > 0) filter.$and = and

  // `scope` is sent so the page can say whose orders these are ('own' | 'team' | 'shop')
  res.json({ ...(await paginate(Order, filter, { page, limit, sort, order })), scope })
}

// GET /api/orders/:id
export async function getOrder(req, res) {
  res.json({ order: await findOrderInScope(req.user, req.params.id) })
}

// POST /api/orders — { customer, items, shippingAddress?, paymentMethod?, notes?, discountCode? }
export async function createOrder(req, res) {
  // The extra details are optional: a sale at the counter has no address and is paid in cash.
  // (A tracking number isn't here — the parcel doesn't exist yet. It's added later with PATCH.)
  const { customer, items, discountCode, ...details } = req.valid.body

  // 1. Look up every product at once. PRICES COME FROM THE DATABASE — never from the browser,
  //    or anyone could send "priceCents: 1" and buy everything for a cent.
  const products = await Product.find({ _id: { $in: items.map((item) => item.productId) } })
  const productById = new Map(products.map((product) => [product.id, product]))

  for (const item of items) {
    const product = productById.get(item.productId)
    if (!product) throw new HttpError(400, 'A product in this order no longer exists')
    if (!product.isActive) throw new HttpError(400, `${product.name} is archived and can't be ordered`)
  }

  // 2. Take the stock, one line at a time. Each update only succeeds if enough is left
  //    ("stock >= quantity" is checked and changed in ONE step inside MongoDB), so two people
  //    can never both buy the last item.
  //    If a later line fails, we give back what earlier lines took — like putting items back on
  //    the shelf when the till says one is sold out. (Local MongoDB can't do "transactions",
  //    which would undo everything automatically; a hosted cluster like Atlas can.)
  //    findOneAndUpdate (instead of updateOne) also answers with the product AFTER the change,
  //    so we know the stock it was left with — the "stockAfter" of its stock movement.
  const taken = [] // { productId, quantity, stockAfter }
  try {
    for (const item of items) {
      const updated = await Product.findOneAndUpdate(
        { _id: item.productId, isActive: true, stock: { $gte: item.quantity } },
        { $inc: { stock: -item.quantity } },
        { returnDocument: 'after' },
      )
      if (!updated) {
        const product = await Product.findById(item.productId)
        throw new HttpError(409, product.stock === 0 ? `${product.name} is out of stock` : `Only ${product.stock} left of ${product.name}`)
      }
      taken.push({ ...item, stockAfter: updated.stock })
    }

    // 3. Work out the money: the lines, then the code, then the tax
    const lines = items.map((item) => {
      const product = productById.get(item.productId)
      return { product: product._id, name: product.name, sku: product.sku, priceCents: product.priceCents, quantity: item.quantity }
    })
    const subtotalCents = lines.reduce((sum, line) => sum + line.priceCents * line.quantity, 0)

    // A discount code is CLAIMED here, after the stock is safely ours: `usedCount` goes up by
    // one, and only while the code hasn't run out — check and change in one MongoDB step, so a
    // "first 50 customers" code can never be used 51 times. If this throws, the catch below
    // puts the stock back, so nothing is half-done.
    const { discount, discountCents } = discountCode
      ? await claimDiscount(discountCode, subtotalCents)
      : { discount: null, discountCents: 0 }

    // The shop's tax rate, copied onto the order: if it changes next year, this order still
    // says what was charged.
    const { taxRateBasisPoints } = await getSettings()
    const money = moneyFor(subtotalCents, discountCents, taxRateBasisPoints)

    const by = personFrom(req.user)
    const order = await Order.create({
      orderNumber: formatOrderNumber(await nextSequence('order')),
      customer,
      items: lines,
      ...money,
      discount,
      itemCount: lines.reduce((sum, line) => sum + line.quantity, 0),
      status: 'pending',
      createdBy: by,
      history: [{ status: 'pending', by, at: new Date() }],
      ...details, // shippingAddress / paymentMethod / notes, when they were given
    })

    // The order is saved, so the stock it took is for real now: one "sold" line per product in
    // their stock histories. (Lines given back in the catch below never get one: for them, nothing
    // really happened.) recordStockMovements and logActivity never throw, so they can't wrongly
    // trigger the "put the stock back" below.
    const orderRef = { id: order._id, orderNumber: order.orderNumber }
    await recordStockMovements(
      req.user,
      taken.map((item) => ({ product: item.productId, reason: 'sold', change: -item.quantity, stockAfter: item.stockAfter, order: orderRef })),
    )

    await logActivity(
      req.user,
      'order.created',
      { id: order._id, label: order.orderNumber },
      startingValues({
        customer: order.customer.name,
        totalCents: order.totalCents,
        // Only mentioned when a code was actually used
        ...(order.discount ? { discount: order.discount.code } : {}),
      }),
    )

    res.status(201).json({ order })
  } catch (error) {
    // Something failed → put back everything this order had taken, then report the error
    await Promise.all(taken.map((item) => Product.updateOne({ _id: item.productId }, { $inc: { stock: item.quantity } })))
    throw error
  }
}

// The fields an edit can change — and so the ones the activity log compares.
// (The address is compared on its own below: five fields would make five log lines.)
const EDITABLE_FIELDS = ['paymentMethod', 'trackingNumber', 'carrier', 'notes']

// PATCH /api/orders/:id — { shippingAddress?, paymentMethod?, trackingNumber?, carrier?, notes? }
// The paperwork around an order, filled in after it was placed. Never the items or the total:
// those are the receipt, and a receipt isn't rewritten (API.md, section 8).
export async function updateOrder(req, res) {
  const body = req.valid.body
  const order = await findOrderInScope(req.user, req.params.id)

  // A cancelled order is finished: there's nothing to pack or send any more. A NOTE is still
  // allowed, because "customer changed their mind" is exactly what a colleague wants to read.
  if (order.status === 'cancelled' && Object.keys(body).some((field) => field !== 'notes')) {
    throw new HttpError(409, 'A cancelled order can only have its note changed')
  }

  const before = order.toObject() // a plain copy of the values, taken before we change anything
  Object.assign(order, body)
  await order.save()

  // Log only what really changed. Saving the same values again writes no entry.
  const changes = changedFields(before, order, EDITABLE_FIELDS)
  const addressBefore = formatAddress(before.shippingAddress)
  const addressAfter = formatAddress(order.shippingAddress)
  if (addressBefore !== addressAfter) {
    changes.push({ field: 'shippingAddress', from: addressBefore, to: addressAfter })
  }
  if (changes.length > 0) {
    await logActivity(req.user, 'order.updated', { id: order._id, label: order.orderNumber }, changes)
  }

  res.json({ order })
}

// PATCH /api/orders/:id/status — { status }
export async function updateOrderStatus(req, res) {
  const { status } = req.valid.body
  const order = await findOrderInScope(req.user, req.params.id)

  // Moving an order forward needs update_orders (checked by the route);
  // cancelling needs cancel_orders on top of that
  if (status === 'cancelled' && !hasPermission(req.user.role, 'cancel_orders')) {
    throw new HttpError(403, "You don't have permission to cancel orders")
  }
  if (!NEXT_STATUSES[order.status].includes(status)) {
    throw new HttpError(409, `A ${order.status} order can't be changed to ${status}`)
  }

  // Change it ONLY if nobody else changed it since we looked: the `status: order.status`
  // condition makes the check and the update one single step. Without it, two people clicking
  // "Cancel" at the same moment could put the stock back twice.
  const by = personFrom(req.user)
  const updated = await Order.findOneAndUpdate(
    { _id: order._id, status: order.status },
    { $set: { status }, $push: { history: { status, by, at: new Date() } } },
    { returnDocument: 'after' },
  )
  if (!updated) throw new HttpError(409, 'Someone else just changed this order. Reload it and try again.')

  // Cancelled → the items go back on the shelf, and each product's stock history says why
  if (status === 'cancelled') {
    const restocked = await Promise.all(
      order.items.map((item) =>
        Product.findOneAndUpdate({ _id: item.product }, { $inc: { stock: item.quantity } }, { returnDocument: 'after' }),
      ),
    )
    const orderRef = { id: order._id, orderNumber: order.orderNumber }
    await recordStockMovements(
      req.user,
      // flatMap: one movement per line, or none when the product is gone ([] = skip). That can't
      // happen (products are never deleted), but the order is already cancelled, so no reason to crash.
      order.items.flatMap((item, index) =>
        restocked[index]
          ? [{ product: item.product, reason: 'cancelled', change: item.quantity, stockAfter: restocked[index].stock, order: orderRef }]
          : [],
      ),
    )
  }

  await logActivity(req.user, 'order.status_changed', { id: order._id, label: order.orderNumber }, [
    { field: 'status', from: order.status, to: status },
  ])

  res.json({ order: updated })
}

// POST /api/orders/:id/returns — { items: [{ productId, quantity }], reason, note?, restock }
// Something came back and the customer gets money back (API.md, section 8).
//
// Only a DELIVERED order can have a return: before that there's nothing in the customer's hands,
// and a mistake is still fixed by cancelling (which puts the whole order's stock back).
// A return is never un-booked — like a receipt, it's added to, never rubbed out. That's also why
// an order can have several: two items back today, one more next week.
export async function createReturn(req, res) {
  const { items, reason, note = '', restock } = req.valid.body
  const order = await findOrderInScope(req.user, req.params.id)

  if (order.status !== 'delivered') {
    throw new HttpError(409, `Only delivered orders can be returned — this one is ${order.status}`)
  }

  // What the customer really paid per dollar of goods. With a discount or tax on the order,
  // the shelf price isn't what they handed over: a $100 order with a 10% code and 8.5% tax
  // cost $97.65, so returning half the goods gives half of $97.65 back — not half of $100.
  // (Orders from before discounts and tax existed have no subtotal of their own: then the
  // lines WERE the total, and this ratio is 1.)
  const subtotalCents = order.subtotalCents ?? order.totalCents
  const paidRatio = subtotalCents > 0 ? order.totalCents / subtotalCents : 1

  // Match each returned line to the order's own lines, and check it was really bought
  // (and not already sent back). The PRICE comes from the order, so a refund can never be
  // larger than what was actually paid.
  const lines = items.map(({ productId, quantity }) => {
    const index = order.items.findIndex((item) => String(item.product) === productId)
    if (index === -1) throw new HttpError(400, 'That product is not on this order')

    const item = order.items[index]
    const left = returnableQuantity(item)
    if (quantity > left) {
      throw new HttpError(
        409,
        left === 0
          ? `${item.name} has already been returned`
          : `Only ${left} of ${item.name} can still be returned`,
      )
    }
    return {
      index,
      product: item.product,
      name: item.name,
      sku: item.sku,
      quantity,
      refundCents: Math.round(item.priceCents * quantity * paidRatio),
    }
  })

  let refundCents = lines.reduce((sum, line) => sum + line.refundCents, 0)
  const returnedCount = lines.reduce((sum, line) => sum + line.quantity, 0)

  // ----- The last return settles up -----
  // Each line is rounded on its own, so three returns of a $10.72 order can add up to $10.71
  // (or $10.73) — a cent lost or one too many. So when this return brings the WHOLE order back,
  // it gives back exactly what is still unrefunded: everything in, everything out, to the cent.
  // The difference lands on the last line, so the lines still add up to the return.
  const stillRefundableCents = order.totalCents - order.refundedCents
  const isEverythingBack = order.returnedCount + returnedCount >= order.itemCount
  if (isEverythingBack || refundCents > stillRefundableCents) {
    const last = lines.at(-1)
    last.refundCents = Math.max(0, last.refundCents + (stillRefundableCents - refundCents))
    refundCents = lines.reduce((sum, line) => sum + line.refundCents, 0)
  }
  const by = personFrom(req.user)
  const entry = {
    // Everything but `index`, which was only needed for the "$inc" keys below
    items: lines.map(({ index: _index, ...line }) => line),
    reason,
    note,
    restocked: restock,
    refundCents,
    by,
    at: new Date(),
  }

  // Write it in ONE step, and only if nothing changed since we looked. `returns: { $size: n }`
  // is the guard: if someone else booked a return a moment ago, the list is longer than we
  // think and this update simply doesn't happen — so a double click can't refund twice.
  const updated = await Order.findOneAndUpdate(
    { _id: order._id, status: 'delivered', returns: { $size: order.returns.length } },
    {
      $push: { returns: entry },
      $inc: {
        refundedCents: refundCents,
        returnedCount,
        // "items.2.returnedQuantity": 1 — we know each line's position, so no array filters needed
        ...Object.fromEntries(lines.map((line) => [`items.${line.index}.returnedQuantity`, line.quantity])),
      },
    },
    { returnDocument: 'after' },
  )
  if (!updated) throw new HttpError(409, 'Someone else just changed this order. Reload it and try again.')

  // The return is booked, so now the items may go back on the shelf. The stock follows the
  // paperwork here (the other way round from creating an order, where the stock is taken first):
  // if this failed, the customer would still rightly have their refund.
  if (restock) {
    const orderRef = { id: order._id, orderNumber: order.orderNumber }
    const restocked = await Promise.all(
      lines.map((line) =>
        Product.findOneAndUpdate({ _id: line.product }, { $inc: { stock: line.quantity } }, { returnDocument: 'after' }),
      ),
    )
    await recordStockMovements(
      req.user,
      // flatMap: one movement per line, or none if the product is gone ([] = skip)
      lines.flatMap((line, index) =>
        restocked[index]
          ? [
              {
                product: line.product,
                reason: 'returned',
                change: line.quantity,
                stockAfter: restocked[index].stock,
                note,
                order: orderRef,
              },
            ]
          : [],
      ),
    )
  }

  await logActivity(req.user, 'order.returned', { id: order._id, label: order.orderNumber }, [
    { field: 'refundedCents', from: order.refundedCents, to: updated.refundedCents },
    { field: 'returnedCount', from: order.returnedCount, to: updated.returnedCount },
    { field: 'reason', from: null, to: reason },
    { field: 'restocked', from: null, to: restock },
    ...(note ? [{ field: 'note', from: null, to: note }] : []),
  ])

  res.status(201).json({ order: updated })
}
