import { Router } from 'express'
import { z } from 'zod'
import {
  listOrders,
  getOrder,
  createOrder,
  updateOrder,
  updateOrderStatus,
  createReturn,
} from '../controllers/ordersController.js'
import { requireAuth } from '../middleware/requireAuth.js'
import { requirePermission } from '../middleware/requirePermission.js'
import { validate } from '../middleware/validate.js'
import { ORDER_STATUSES, PAYMENT_METHODS, RETURN_REASONS } from '../models/Order.js'
import { emailField, phoneField, objectIdField, dateField } from '../validation/fields.js'
import { paginationFields } from '../utils/pagination.js'

const listOrdersSchema = z.object({
  search: z.string().trim().max(100).optional(),
  customerEmail: emailField.optional(), // one customer's orders (lower-cased, like the stored emails)
  status: z.enum(ORDER_STATUSES).optional(),
  returned: z.enum(['true']).optional(), // only orders something came back from
  from: dateField.optional(),
  to: dateField.optional(),
  sort: z.enum(['createdAt', 'totalCents', 'orderNumber']).default('createdAt'),
  ...paginationFields,
  order: z.enum(['asc', 'desc']).default('desc'), // newest orders first
})

// ----- The paperwork around an order (API.md, section 8) -----
// A whole address at once, so sending it REPLACES the old one. Every part may be left out
// or empty: a sale at the counter has no address at all.
const text = (max, label) => z.string(`${label} must be text`).trim().max(max, `${label} can be at most ${max} characters`)
const addressSchema = z.object({
  line1: text(100, 'Address line 1').default(''),
  line2: text(100, 'Address line 2').default(''),
  city: text(60, 'City').default(''),
  postcode: text(20, 'Postcode').default(''),
  country: text(60, 'Country').default(''),
})

const orderDetailFields = {
  shippingAddress: addressSchema.optional(),
  paymentMethod: z.enum(PAYMENT_METHODS, 'Choose how the order was paid').optional(),
  notes: text(500, 'Note').optional(),
}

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
  // The details that are already known at the till. A tracking number isn't: the parcel doesn't
  // exist yet, so that one is only accepted by PATCH /orders/:id below.
  ...orderDetailFields,
  // A discount code the customer said at the till. The server looks it up, checks it and
  // works out what it takes off — the browser never sends an amount.
  discountCode: z
    .string('Code must be text')
    .trim()
    .regex(/^[A-Za-z0-9-]{3,24}$/, 'Code: 3–24 letters, digits or dashes')
    .toUpperCase()
    .optional(),
})

// Everything optional — send only what changes
const updateOrderSchema = z.object({
  ...orderDetailFields,
  trackingNumber: text(60, 'Tracking number').optional(),
  carrier: text(40, 'Carrier').optional(),
})

// POST /:id/returns — which items came back, why, and whether they go on the shelf again
const createReturnSchema = z.object({
  items: z
    .array(
      z.object({
        productId: objectIdField,
        quantity: z
          .number('Quantity is required')
          .int('Quantity must be a whole number')
          .min(1, 'Quantity must be at least 1')
          .max(1000, 'Quantity can be at most 1000'),
      }),
      'Choose at least one item',
    )
    .min(1, 'Choose at least one item')
    .max(20, 'A return can have at most 20 lines')
    // Two lines for the same product would make "how many are left to return" confusing
    .refine((items) => new Set(items.map((item) => item.productId)).size === items.length, 'Each product can only be added once'),
  reason: z.enum(RETURN_REASONS, 'Pick a reason'),
  note: text(200, 'Note').optional(),
  // A real choice, not guessed from the reason: the person at the counter can see whether
  // the item is still sellable.
  restock: z.boolean('Say whether the items go back on the shelf'),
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
// The paperwork (address, payment, tracking, note) — not the items or the total
router.patch('/:id', requirePermission('update_orders'), validate({ body: updateOrderSchema }), updateOrder)
// update_orders lets you move an order forward; the controller also asks for cancel_orders to cancel
router.patch('/:id/status', requirePermission('update_orders'), validate({ body: updateStatusSchema }), updateOrderStatus)
// Taking a return pays money back, so it needs its own permission (admins and managers)
router.post('/:id/returns', requirePermission('manage_returns'), validate({ body: createReturnSchema }), createReturn)

export default router
