import { Router } from 'express'
import { z } from 'zod'
import {
  listCustomers,
  createCustomer,
  updateCustomer,
  assignCustomer,
  deleteCustomer,
} from '../controllers/customersController.js'
import { requireAuth } from '../middleware/requireAuth.js'
import { requirePermission } from '../middleware/requirePermission.js'
import { validate } from '../middleware/validate.js'
import { emailField, nameField, phoneField, objectIdField } from '../validation/fields.js'
import { paginationFields } from '../utils/pagination.js'
import { CUSTOMER_SOURCES, LEAD_STAGES, STAGES } from '../models/Customer.js'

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

// How far a lead has got. Only the four LEAD stages can be sent, never `won`: "won" is not a
// stage somebody decides, it is what having an order MEANS (models/Customer.js). Without this
// a record could claim a sale that never happened, so the message says which way round it is.
//
// LEAD_STAGES is the list, shared with the model's own enum, so the two can never drift apart.
const stageField = z.enum(LEAD_STAGES, 'A lead is won by ordering something, not by being told so')

const listCustomersSchema = z.object({
  search: z.string().trim().max(100).optional(),
  email: emailField.optional(), // exactly this customer (used to refresh one customer's totals)
  // Not stored anywhere: a lead is a record with no orders yet (see the controller)
  status: z.enum(['lead', 'customer']).optional(),
  // `won` IS allowed to be asked for, even though it can't be set: "show me everybody we've
  // won" is a fair question, and the controller works that stage out for each row.
  stage: z.enum(STAGES).optional(),
  // Whose customers to show — WITHIN what you may already see, never beyond it. 'me' saves the
  // browser from having to know its own user id to ask the commonest question on the page.
  owner: z.union([z.literal('me'), objectIdField]).optional(),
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
  stage: stageField.optional(), // the model's default is 'new'
  // Who should look after them. Left out = you. Naming somebody else needs `assign_customers`,
  // which the controller checks, because writing a lead down FOR somebody is the same act as
  // handing them one.
  ownerId: objectIdField.optional(),
})

// Everything optional — send only what changes.
const updateCustomerSchema = z.object({
  name: customerFields.name.optional(),
  phone: customerFields.phone.optional(),
  company: customerFields.company.optional(),
  source: customerFields.source.optional(),
  notes: customerFields.notes.optional(),
  address: customerFields.address.optional(),
  stage: stageField.optional(),
  // Handing a customer to somebody else is a different act from correcting their phone number:
  // it moves work between people, it needs a different permission, and it deserves its own line
  // in the activity log. So it has its own endpoint below, and this one refuses the field
  // outright rather than silently dropping it (which is what zod does with anything unlisted).
  owner: z.never('Use Assign to change who looks after a customer').optional(),
  ownerId: z.never('Use Assign to change who looks after a customer').optional(),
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

// Handing a customer over: one field, the person who should have them now.
const assignCustomerSchema = z.object({ ownerId: objectIdField })

// All URLs here start with /api/customers (see app.js).
//
// SEEING customers needs no permission of its own: the page shows the orders' own details,
// added up, to exactly the people who may already see the Orders list. WHICH customers you see
// is decided by your scope instead (utils/scope.js): your own, your team's, or the shop's.
//
// CHANGING a record needs `manage_own_customers` — admins, managers AND employees, because the
// person at the counter is the one who hears "my new number is…" and who writes down the
// details of somebody who hasn't bought anything yet. (The same reasoning as `adjust_stock`:
// the work happens where the customers are.) The word OWN in it is the scope again — the
// permission says you may edit records, the scope says which ones — and a record outside your
// scope answers **404**, so this endpoint can't be used to find out whether an id exists.
//
// HANDING ONE OVER needs `assign_customers` (admins and managers): organising the shop's work
// is a step up from doing it, the same step as "only an admin may move an employee to another
// team".
const router = Router()
router.use(requireAuth)

router.get('/', requirePermission('view_orders'), validate({ query: listCustomersSchema }), listCustomers)
router.post('/', requirePermission('manage_own_customers'), validate({ body: createCustomerSchema }), createCustomer)
router.patch('/:id', requirePermission('manage_own_customers'), validate({ body: updateCustomerSchema }), updateCustomer)
router.post('/:id/assign', requirePermission('assign_customers'), validate({ body: assignCustomerSchema }), assignCustomer)
router.delete('/:id', requirePermission('manage_own_customers'), deleteCustomer)

export default router
