import Order, { NEXT_STATUSES, formatOrderNumber } from '../models/Order.js'
import Product from '../models/Product.js'
import { nextSequence } from '../models/Counter.js'
import { hasPermission } from '../config/roles.js'
import { paginate, containsText, dateRangeFilter } from '../utils/pagination.js'
import { findByIdOr404 } from '../utils/findByIdOr404.js'
import { HttpError } from '../utils/HttpError.js'
import { logActivity, startingValues } from '../utils/activity.js'

// The Orders endpoints (API.md, section 8).

// "Who did it", stored inside the order
const personFrom = (user) => ({ id: user._id, name: user.name })

// GET /api/orders?search=&customerEmail=&status=&from=&to=&sort=&order=&page=&limit=
export async function listOrders(req, res) {
  const { search, customerEmail, status, from, to, sort, order, page, limit } = req.valid.query

  const filter = {}
  if (search) {
    const text = containsText(search)
    filter.$or = [{ orderNumber: text }, { 'customer.name': text }, { 'customer.email': text }]
  }
  // An EXACT match, not "contains": "ann@example.com" must not also bring Joann's orders
  if (customerEmail) filter['customer.email'] = customerEmail
  if (status) filter.status = status
  // Dates arrive as "2026-10-14" (see dateRangeFilter for how `to` includes the whole day)
  if (from || to) filter.createdAt = dateRangeFilter(from, to)

  res.json(await paginate(Order, filter, { page, limit, sort, order }))
}

// GET /api/orders/:id
export async function getOrder(req, res) {
  res.json({ order: await findByIdOr404(Order, req.params.id, 'Order') })
}

// POST /api/orders — { customer: { name, email?, phone? }, items: [{ productId, quantity }] }
export async function createOrder(req, res) {
  const { customer, items } = req.valid.body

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
  const taken = []
  try {
    for (const item of items) {
      const result = await Product.updateOne(
        { _id: item.productId, isActive: true, stock: { $gte: item.quantity } },
        { $inc: { stock: -item.quantity } },
      )
      if (result.modifiedCount === 0) {
        const product = await Product.findById(item.productId)
        throw new HttpError(409, product.stock === 0 ? `${product.name} is out of stock` : `Only ${product.stock} left of ${product.name}`)
      }
      taken.push(item)
    }

    // 3. Write the order, with a copy of each product's name and price right now
    const lines = items.map((item) => {
      const product = productById.get(item.productId)
      return { product: product._id, name: product.name, sku: product.sku, priceCents: product.priceCents, quantity: item.quantity }
    })
    const by = personFrom(req.user)
    const order = await Order.create({
      orderNumber: formatOrderNumber(await nextSequence('order')),
      customer,
      items: lines,
      totalCents: lines.reduce((sum, line) => sum + line.priceCents * line.quantity, 0),
      itemCount: lines.reduce((sum, line) => sum + line.quantity, 0),
      status: 'pending',
      createdBy: by,
      history: [{ status: 'pending', by, at: new Date() }],
    })

    // (logActivity never throws, so it can't wrongly trigger the "put the stock back" below)
    await logActivity(
      req.user,
      'order.created',
      { id: order._id, label: order.orderNumber },
      startingValues({ customer: order.customer.name, totalCents: order.totalCents }),
    )

    res.status(201).json({ order })
  } catch (error) {
    // Something failed → put back everything this order had taken, then report the error
    await Promise.all(taken.map((item) => Product.updateOne({ _id: item.productId }, { $inc: { stock: item.quantity } })))
    throw error
  }
}

// PATCH /api/orders/:id/status — { status }
export async function updateOrderStatus(req, res) {
  const { status } = req.valid.body
  const order = await findByIdOr404(Order, req.params.id, 'Order')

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

  // Cancelled → the items go back on the shelf
  if (status === 'cancelled') {
    await Promise.all(
      order.items.map((item) => Product.updateOne({ _id: item.product }, { $inc: { stock: item.quantity } })),
    )
  }

  await logActivity(req.user, 'order.status_changed', { id: order._id, label: order.orderNumber }, [
    { field: 'status', from: order.status, to: status },
  ])

  res.json({ order: updated })
}
