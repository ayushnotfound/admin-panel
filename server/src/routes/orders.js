import { Router } from 'express'
import { z } from 'zod'
import { listOrders, getOrder, createOrder, updateOrderStatus } from '../controllers/ordersController.js'
import { requireAuth } from '../middleware/requireAuth.js'
import { requirePermission } from '../middleware/requirePermission.js'
import { validate } from '../middleware/validate.js'
import { ORDER_STATUSES } from '../models/Order.js'
import { emailField, phoneField, objectIdField, dateField } from '../validation/fields.js'
import { paginationFields } from '../utils/pagination.js'

const listOrdersSchema = z.object({
  search: z.string().trim().max(100).optional(),
  customerEmail: emailField.optional(), // one customer's orders (lower-cased, like the stored emails)
  status: z.enum(ORDER_STATUSES).optional(),
  from: dateField.optional(),
  to: dateField.optional(),
  sort: z.enum(['createdAt', 'totalCents', 'orderNumber']).default('createdAt'),
  ...paginationFields,
  order: z.enum(['asc', 'desc']).default('desc'), // newest orders first
})

const createOrderSchema = z.object({
  customer: z.object(
    {
      name: z
        .string('Customer name is required')
        .trim()
        .min(2, 'Customer name must be at least 2 characters')
        .max(80, 'Customer name can be at most 80 characters'),
      email: z.literal('').or(emailField).default(''), // optional: '' or a valid email
      phone: phoneField.default(''),
    },
    'Customer details are required',
  ),
  items: z
    .array(
      z.object({
        productId: objectIdField,
        quantity: z.number('Quantity is required').int('Quantity must be a whole number').min(1, 'Quantity must be at least 1').max(1000, 'Quantity can be at most 1000'),
      }),
      'Add at least one product',
    )
    .min(1, 'Add at least one product')
    .max(20, 'An order can have at most 20 lines')
    // Two lines with the same product would make the stock check confusing — combine them instead
    .refine((items) => new Set(items.map((item) => item.productId)).size === items.length, 'Each product can only be added once'),
})

const updateStatusSchema = z.object({
  status: z.enum(ORDER_STATUSES, 'Choose a valid status'),
})

// All URLs here start with /api/orders (see app.js)
const router = Router()
router.use(requireAuth)

router.get('/', requirePermission('view_orders'), validate({ query: listOrdersSchema }), listOrders)
router.get('/:id', requirePermission('view_orders'), getOrder)
router.post('/', requirePermission('create_orders'), validate({ body: createOrderSchema }), createOrder)
// update_orders lets you move an order forward; the controller also asks for cancel_orders to cancel
router.patch('/:id/status', requirePermission('update_orders'), validate({ body: updateStatusSchema }), updateOrderStatus)

export default router
