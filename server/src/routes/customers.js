import { Router } from 'express'
import { z } from 'zod'
import { listCustomers } from '../controllers/customersController.js'
import { requireAuth } from '../middleware/requireAuth.js'
import { requirePermission } from '../middleware/requirePermission.js'
import { validate } from '../middleware/validate.js'
import { emailField } from '../validation/fields.js'
import { paginationFields } from '../utils/pagination.js'

const listCustomersSchema = z.object({
  search: z.string().trim().max(100).optional(),
  email: emailField.optional(), // exactly this customer (used to refresh one customer's totals)
  sort: z.enum(['name', 'orderCount', 'spentCents', 'lastOrderAt']).default('lastOrderAt'),
  ...paginationFields,
  order: z.enum(['asc', 'desc']).default('desc'), // most recent customers first
})

// All URLs here start with /api/customers (see app.js).
// Customers are built from orders and show nothing the Orders page doesn't already show,
// so seeing them needs the same permission as seeing orders.
const router = Router()

router.get('/', requireAuth, requirePermission('view_orders'), validate({ query: listCustomersSchema }), listCustomers)

export default router
