import { Router } from 'express'
import { z } from 'zod'
import {
  listProducts,
  listCategories,
  getProduct,
  createProduct,
  updateProduct,
  adjustStock,
  getStockHistory,
} from '../controllers/productsController.js'
import { requireAuth } from '../middleware/requireAuth.js'
import { requirePermission } from '../middleware/requirePermission.js'
import { validate } from '../middleware/validate.js'
import { paginationFields } from '../utils/pagination.js'
import { ADJUST_REASONS } from '../models/StockMovement.js'

// The rules for each product field (the messages appear under the form fields)
const productFields = {
  name: z
    .string('Name is required')
    .trim()
    .min(2, 'Name must be at least 2 characters')
    .max(100, 'Name can be at most 100 characters'),
  // Letters, digits and dashes only — and stored in capitals ("wm-100" → "WM-100")
  sku: z
    .string('SKU is required')
    .trim()
    .regex(/^[A-Za-z0-9-]{2,30}$/, 'SKU: 2–30 letters, digits or dashes')
    .toUpperCase(),
  category: z
    .string('Category is required')
    .trim()
    .min(2, 'Category must be at least 2 characters')
    .max(40, 'Category can be at most 40 characters'),
  // Whole cents only, up to $1,000,000.00
  priceCents: z
    .number('Price is required')
    .int('Price must be in whole cents')
    .min(0, "Price can't be negative")
    .max(100_000_000, 'Price is too high'),
  stock: z
    .number('Stock is required')
    .int('Stock must be a whole number')
    .min(0, "Stock can't be negative")
    .max(1_000_000, 'Stock is too high'),
  // At or below this, the product is "running low"
  reorderLevel: z
    .number('Reorder level must be a number')
    .int('Reorder level must be a whole number')
    .min(0, "Reorder level can't be negative")
    .max(1_000_000, 'Reorder level is too high'),
}

const listProductsSchema = z.object({
  search: z.string().trim().max(100).optional(),
  category: z.string().trim().max(40).optional(),
  archived: z.enum(['false', 'true', 'all']).default('false'),
  stock: z.enum(['low', 'out']).optional(), // low = running low (out of stock included), out = out of stock only
  sort: z.enum(['name', 'sku', 'category', 'priceCents', 'stock', 'createdAt']).default('name'),
  ...paginationFields,
})

// `stock` here is the STARTING stock (saved as an "initial" stock movement). No reorder level → 5.
const createProductSchema = z.object({ ...productFields, reorderLevel: productFields.reorderLevel.optional() })

// Everything optional — send only what changes. isActive: false = archive.
const updateProductSchema = z.object({
  name: productFields.name.optional(),
  sku: productFields.sku.optional(),
  category: productFields.category.optional(),
  priceCents: productFields.priceCents.optional(),
  reorderLevel: productFields.reorderLevel.optional(),
  isActive: z.boolean('Must be true or false').optional(),
  // Stock can't be edited here: every change needs a reason (POST /:id/adjust-stock).
  // zod would silently drop an unknown field, so `stock` is listed only to refuse it with a clear
  // message. (z.never() accepts nothing at all; .optional() still allows leaving it out.)
  stock: z.never("Stock can't be typed in here: use Adjust stock, so every change has a reason").optional(),
})

// POST /:id/adjust-stock — { reason, quantity, note? }
const adjustStockSchema = z
  .object({
    reason: z.enum(Object.keys(ADJUST_REASONS), 'Pick a reason'),
    // How many arrived / broke / went missing — or, for a shelf count, how many were counted
    quantity: z
      .number('Quantity is required')
      .int('Quantity must be a whole number')
      .min(0, "Quantity can't be negative")
      .max(1_000_000, 'Quantity is too high'),
    note: z.string('Note must be text').trim().max(200, 'Note can be at most 200 characters').optional(),
  })
  // Receiving or removing 0 items makes no sense, but counting 0 on the shelf does
  // (the refine only runs once every field above is fine)
  .refine((body) => body.reason === 'count' || body.quantity >= 1, {
    message: 'Quantity must be at least 1',
    path: ['quantity'],
  })

// GET /:id/stock-history — always newest first, so only the page
const stockHistorySchema = z.object({ page: paginationFields.page, limit: paginationFields.limit })

// All URLs here start with /api/products (see app.js)
const router = Router()
router.use(requireAuth)

router.get('/', requirePermission('view_products'), validate({ query: listProductsSchema }), listProducts)
// Must come BEFORE '/:id' — otherwise "categories" would be taken for an id
router.get('/categories', requirePermission('view_products'), listCategories)
router.get('/:id', requirePermission('view_products'), getProduct)
router.post('/', requirePermission('manage_products'), validate({ body: createProductSchema }), createProduct)
router.patch('/:id', requirePermission('manage_products'), validate({ body: updateProductSchema }), updateProduct)
// Stock: everyone who sees products sees the history; changing it needs adjust_stock (employees too)
router.post('/:id/adjust-stock', requirePermission('adjust_stock'), validate({ body: adjustStockSchema }), adjustStock)
router.get('/:id/stock-history', requirePermission('view_products'), validate({ query: stockHistorySchema }), getStockHistory)

export default router
