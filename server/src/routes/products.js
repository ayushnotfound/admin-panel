import { Router } from 'express'
import { z } from 'zod'
import {
  listProducts,
  listCategories,
  getProduct,
  createProduct,
  updateProduct,
} from '../controllers/productsController.js'
import { requireAuth } from '../middleware/requireAuth.js'
import { requirePermission } from '../middleware/requirePermission.js'
import { validate } from '../middleware/validate.js'
import { paginationFields } from '../utils/pagination.js'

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
}

const listProductsSchema = z.object({
  search: z.string().trim().max(100).optional(),
  category: z.string().trim().max(40).optional(),
  archived: z.enum(['false', 'true', 'all']).default('false'),
  sort: z.enum(['name', 'sku', 'category', 'priceCents', 'stock', 'createdAt']).default('name'),
  ...paginationFields,
})

const createProductSchema = z.object(productFields)

// Everything optional — send only what changes. isActive: false = archive.
const updateProductSchema = z.object({
  name: productFields.name.optional(),
  sku: productFields.sku.optional(),
  category: productFields.category.optional(),
  priceCents: productFields.priceCents.optional(),
  stock: productFields.stock.optional(),
  isActive: z.boolean('Must be true or false').optional(),
})

// All URLs here start with /api/products (see app.js)
const router = Router()
router.use(requireAuth)

router.get('/', requirePermission('view_products'), validate({ query: listProductsSchema }), listProducts)
// Must come BEFORE '/:id' — otherwise "categories" would be taken for an id
router.get('/categories', requirePermission('view_products'), listCategories)
router.get('/:id', requirePermission('view_products'), getProduct)
router.post('/', requirePermission('manage_products'), validate({ body: createProductSchema }), createProduct)
router.patch('/:id', requirePermission('manage_products'), validate({ body: updateProductSchema }), updateProduct)

export default router
