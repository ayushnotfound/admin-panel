import Product, { runningLowFilter } from '../models/Product.js'
import StockMovement, { ADJUST_REASONS } from '../models/StockMovement.js'
import { paginate, containsText } from '../utils/pagination.js'
import { findByIdOr404 } from '../utils/findByIdOr404.js'
import { HttpError } from '../utils/HttpError.js'
import { logActivity, changedFields, startingValues } from '../utils/activity.js'
import { recordStockMovements, stockAdjustedChanges } from '../utils/stockMovements.js'

// The Products endpoints (API.md, section 7).

// The fields an edit can change — and so the ones the activity log compares.
// (Not stock: that only changes with a reason, through adjustStock below.)
const EDITABLE_FIELDS = ['name', 'sku', 'category', 'priceCents', 'reorderLevel', 'isActive']

// GET /api/products?search=&category=&archived=&stock=&sort=&order=&page=&limit=
export async function listProducts(req, res) {
  const { search, category, archived, stock, sort, order, page, limit } = req.valid.query

  const filter = {}
  if (search) filter.$or = [{ name: containsText(search) }, { sku: containsText(search) }]
  if (category) filter.category = category
  // archived: 'false' (default) = only active products, 'true' = only archived, 'all' = both
  if (archived !== 'all') filter.isActive = archived === 'false'
  // stock: 'low' = at or below its own reorder level (out of stock too), 'out' = none left
  if (stock === 'low') Object.assign(filter, runningLowFilter)
  if (stock === 'out') filter.stock = 0

  res.json(await paginate(Product, filter, { page, limit, sort, order }))
}

// GET /api/products/categories — every category in use, A→Z (for the filter drop-down)
export async function listCategories(req, res) {
  const categories = await Product.distinct('category')
  categories.sort((a, b) => a.localeCompare(b))
  res.json({ categories })
}

// GET /api/products/:id
export async function getProduct(req, res) {
  res.json({ product: await findByIdOr404(Product, req.params.id, 'Product') })
}

// POST /api/products — `stock` is the starting stock
export async function createProduct(req, res) {
  // A duplicate SKU is caught by the unique index → 409 "That sku is already in use"
  const product = await Product.create(req.valid.body)

  // The first line of its stock history (nothing to write when it starts empty)
  if (product.stock > 0) {
    await recordStockMovements(req.user, [
      { product: product._id, reason: 'initial', change: product.stock, stockAfter: product.stock },
    ])
  }
  await logActivity(
    req.user,
    'product.created',
    { id: product._id, label: product.name },
    startingValues({ priceCents: product.priceCents, stock: product.stock }),
  )
  res.status(201).json({ product })
}

// PATCH /api/products/:id — any of the fields except stock, plus isActive (archive / restore)
export async function updateProduct(req, res) {
  const product = await findByIdOr404(Product, req.params.id, 'Product')
  const before = product.toObject() // a plain copy of the values, taken before we change anything

  Object.assign(product, req.valid.body)
  await product.save()

  // Log only what really changed. Saving the same values again writes no entry.
  const changes = changedFields(before, product, EDITABLE_FIELDS)
  if (changes.length > 0) {
    await logActivity(req.user, 'product.updated', { id: product._id, label: product.name }, changes)
  }

  res.json({ product })
}

// POST /api/products/:id/adjust-stock — { reason, quantity, note? }
// Works on archived products too: a shelf count or a breakage still happens.
export async function adjustStock(req, res) {
  const { reason, quantity, note = '' } = req.valid.body
  const product = await findByIdOr404(Product, req.params.id, 'Product')

  // Each kind of change happens in ONE MongoDB step (check + change together), so two people
  // adjusting the same product at the same moment can't get in each other's way.
  let updated // the product after the change
  let change // +12, −2 or 0

  switch (ADJUST_REASONS[reason]) {
    case 'add':
      updated = await Product.findOneAndUpdate(
        { _id: product._id },
        { $inc: { stock: quantity } },
        { returnDocument: 'after' },
      )
      change = quantity
      break

    case 'remove':
      // Only if at least that many are left — the same trick orders use, so two people can't
      // both write off the last one and push the stock below zero
      updated = await Product.findOneAndUpdate(
        { _id: product._id, stock: { $gte: quantity } },
        { $inc: { stock: -quantity } },
        { returnDocument: 'after' },
      )
      if (!updated) {
        const current = await Product.findById(product._id)
        throw new HttpError(
          409,
          current.stock === 0 ? `${current.name} has no stock to remove` : `Only ${current.stock} left of ${current.name}`,
        )
      }
      change = -quantity
      break

    case 'set': {
      // A shelf count: the stock BECOMES what was counted. We ask for the product as it was just
      // BEFORE the update, so the difference is right even if an order took stock a moment ago.
      const before = await Product.findOneAndUpdate(
        { _id: product._id },
        { $set: { stock: quantity } },
        { returnDocument: 'before' },
      )
      change = quantity - before.stock
      updated = before
      updated.stock = quantity // what it is now (only for the answer — the database already has it)
      break
    }
  }

  const movement = { reason, change, stockAfter: updated.stock, note }
  await recordStockMovements(req.user, [{ product: updated._id, ...movement }])
  await logActivity(
    req.user,
    'product.stock_adjusted',
    { id: updated._id, label: updated.name },
    stockAdjustedChanges(movement),
  )

  res.json({ product: updated })
}

// GET /api/products/:id/stock-history?page=&limit= — that product's movements, newest first
export async function getStockHistory(req, res) {
  const { page, limit } = req.valid.query
  const product = await findByIdOr404(Product, req.params.id, 'Product')
  res.json(await paginate(StockMovement, { product: product._id }, { page, limit, sort: 'createdAt', order: 'desc' }))
}
