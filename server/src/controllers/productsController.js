import Product from '../models/Product.js'
import { paginate, containsText } from '../utils/pagination.js'
import { findByIdOr404 } from '../utils/findByIdOr404.js'

// The Products endpoints (API.md, section 7).

// GET /api/products?search=&category=&archived=&sort=&order=&page=&limit=
export async function listProducts(req, res) {
  const { search, category, archived, sort, order, page, limit } = req.valid.query

  const filter = {}
  if (search) filter.$or = [{ name: containsText(search) }, { sku: containsText(search) }]
  if (category) filter.category = category
  // archived: 'false' (default) = only active products, 'true' = only archived, 'all' = both
  if (archived !== 'all') filter.isActive = archived === 'false'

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

// POST /api/products
export async function createProduct(req, res) {
  // A duplicate SKU is caught by the unique index → 409 "That sku is already in use"
  const product = await Product.create(req.valid.body)
  res.status(201).json({ product })
}

// PATCH /api/products/:id — any of the fields, plus isActive (archive / restore)
export async function updateProduct(req, res) {
  const product = await findByIdOr404(Product, req.params.id, 'Product')
  Object.assign(product, req.valid.body)
  await product.save()
  res.json({ product })
}
