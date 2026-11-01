import { Router } from 'express'
import { z } from 'zod'
import {
  listCustomers,
  createCustomer,
  updateCustomer,
  deleteCustomer,
} from '../controllers/customersController.js'
import { requireAuth } from '../middleware/requireAuth.js'
import { requirePermission } from '../middleware/requirePermission.js'
import { validate } from '../middleware/validate.js'
import { emailField, nameField, phoneField } from '../validation/fields.js'
import { paginationFields } from '../utils/pagination.js'
import { CUSTOMER_SOURCES } from '../models/Customer.js'

// Where things get sent. Every part is optional — a customer who collects at the counter has
// no address at all — and the whole address is replaced at once (see the controller).
const addressSchema = z.object({
  line1: z.string().trim().max(100, 'Address line 1 can be at most 100 characters').optional(),
  line2: z.string().trim().max(100, 'Address line 2 can be at most 100 characters').optional(),
  city: z.string().trim().max(60, 'City can be at most 60 characters').optional(),
  postcode: z.string().trim().max(20, 'Postcode can be at most 20 characters').optional(),
  country: z.string().trim().max(60, 'Country can be at most 60 characters').optional(),
})

// The rules for each field of a customer record (the messages appear under the form fields)
const customerFields = {
  name: nameField,
  email: emailField,
  phone: phoneField,
  company: z.string().trim().max(80, 'Company can be at most 80 characters'),
  source: z.enum(CUSTOMER_SOURCES, 'Pick how you met them'),
  notes: z.string().trim().max(1000, 'Notes can be at most 1000 characters'),
  address: addressSchema,
}

const listCustomersSchema = z.object({
  search: z.string().trim().max(100).optional(),
  email: emailField.optional(), // exactly this customer (used to refresh one customer's totals)
  // Not stored anywhere: a lead is a record with no orders yet (see the controller)
  status: z.enum(['lead', 'customer']).optional(),
  sort: z.enum(['name', 'orderCount', 'spentCents', 'lastOrderAt', 'createdAt']).default('lastOrderAt'),
  ...paginationFields,
  order: z.enum(['asc', 'desc']).default('desc'), // most recent customers first
})

// Only the name and the email are required: a lead is often just a name, an email and a note.
const createCustomerSchema = z.object({
  ...customerFields,
  phone: customerFields.phone.optional(),
  company: customerFields.company.optional(),
  source: customerFields.source.optional(),
  notes: customerFields.notes.optional(),
  address: customerFields.address.optional(),
})

// Everything optional — send only what changes.
const updateCustomerSchema = z.object({
  name: customerFields.name.optional(),
  phone: customerFields.phone.optional(),
  company: customerFields.company.optional(),
  source: customerFields.source.optional(),
  notes: customerFields.notes.optional(),
  address: customerFields.address.optional(),
  // The email is this person's identity: every order carries a copy of it, and that copy is the
  // only thing joining their orders to this record. Changing it here wouldn't move the orders —
  // it would quietly cut the record loose from them. So it is refused outright, the same way a
  // discount code can't be renamed. (zod would silently DROP an unknown field, which would
  // answer 200 and ignore it, so it has to be listed in order to be refused. z.never() accepts
  // nothing at all; .optional() still allows leaving it out.)
  email: z
    .never("An email can't be changed: it's what joins the record to their orders. Add a new record instead.")
    .optional(),
})

// All URLs here start with /api/customers (see app.js).
//
// SEEING customers needs no permission of its own: the page shows the orders' own details,
// added up, to exactly the people who may already see the Orders list.
// CHANGING a record needs `manage_customers` — admins, managers AND employees, because the
// person at the counter is the one who hears "my new number is…" and who writes down the
// details of somebody who hasn't bought anything yet. (The same reasoning as `adjust_stock`:
// the work happens where the customers are.)
const router = Router()
router.use(requireAuth)

router.get('/', requirePermission('view_orders'), validate({ query: listCustomersSchema }), listCustomers)
router.post('/', requirePermission('manage_customers'), validate({ body: createCustomerSchema }), createCustomer)
router.patch('/:id', requirePermission('manage_customers'), validate({ body: updateCustomerSchema }), updateCustomer)
router.delete('/:id', requirePermission('manage_customers'), deleteCustomer)

export default router
