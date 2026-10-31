import { Router } from 'express'
import { z } from 'zod'
import { listDiscounts, createDiscount, updateDiscount, checkDiscount } from '../controllers/discountsController.js'
import { requireAuth } from '../middleware/requireAuth.js'
import { requirePermission } from '../middleware/requirePermission.js'
import { validate } from '../middleware/validate.js'
import { DISCOUNT_TYPES } from '../models/Discount.js'
import { paginationFields } from '../utils/pagination.js'

// The rules for each field (the messages appear under the form fields)
const discountFields = {
  // Letters, digits and dashes, stored in capitals: "save10" → "SAVE10"
  code: z
    .string('Code is required')
    .trim()
    .regex(/^[A-Za-z0-9-]{3,24}$/, 'Code: 3–24 letters, digits or dashes')
    .toUpperCase(),
  description: z.string('Description must be text').trim().max(120, 'Description can be at most 120 characters'),
  type: z.enum(DISCOUNT_TYPES, 'Choose percent or a fixed amount'),
  // What `value` means depends on `type`: basis points for percent (1000 = 10%), cents for fixed.
  // The .refine below is what stops a "110% off" code.
  value: z.number('Value is required').int('Value must be a whole number').min(1, 'Value must be at least 1'),
  minSubtotalCents: z
    .number('Minimum must be a number')
    .int('Minimum must be in whole cents')
    .min(0, "Minimum can't be negative")
    .max(100_000_000, 'Minimum is too high'),
  // <input type="date"> sends "2026-12-01"; z.coerce.date turns it into a real Date.
  // '' or null means "no limit at this end".
  startsAt: z.literal('').or(z.null()).or(z.coerce.date('Enter a valid date')),
  endsAt: z.literal('').or(z.null()).or(z.coerce.date('Enter a valid date')),
  maxUses: z
    .number('Uses must be a number')
    .int('Uses must be a whole number')
    .min(0, "Uses can't be negative")
    .max(1_000_000, 'Uses is too high'),
  isActive: z.boolean('Must be true or false'),
}

// '' → null, so "no date" is stored the same way however the form sends it
const emptyToNull = (value) => (value === '' ? null : value)

// The two rules that need more than one field, so they live on the whole object
const addCrossChecks = (schema) =>
  schema
    .refine((body) => body.type !== 'percent' || body.value <= 10000, {
      message: "A percentage can't be more than 100% (10000 basis points)",
      path: ['value'],
    })
    .refine((body) => !body.startsAt || !body.endsAt || body.startsAt <= body.endsAt, {
      message: 'The start must be before the end',
      path: ['endsAt'],
    })

const createDiscountSchema = addCrossChecks(
  z.object({
    code: discountFields.code,
    description: discountFields.description.default(''),
    type: discountFields.type,
    value: discountFields.value,
    minSubtotalCents: discountFields.minSubtotalCents.default(0),
    startsAt: discountFields.startsAt.default(null).transform(emptyToNull),
    endsAt: discountFields.endsAt.default(null).transform(emptyToNull),
    maxUses: discountFields.maxUses.default(0),
    isActive: discountFields.isActive.default(true),
  }),
)

// Everything optional — send only what changes. The CODE can't be changed: old orders name it,
// and a code that quietly becomes a different one would make them lie.
const updateDiscountSchema = addCrossChecks(
  z.object({
    description: discountFields.description.optional(),
    type: discountFields.type.optional(),
    value: discountFields.value.optional(),
    minSubtotalCents: discountFields.minSubtotalCents.optional(),
    startsAt: discountFields.startsAt.optional().transform(emptyToNull),
    endsAt: discountFields.endsAt.optional().transform(emptyToNull),
    maxUses: discountFields.maxUses.optional(),
    isActive: discountFields.isActive.optional(),
    code: z.never('A code can’t be renamed: switch this one off and make a new one').optional(),
  }),
)

const listDiscountsSchema = z.object({
  search: z.string().trim().max(100).optional(),
  status: z.enum(['active', 'off']).optional(),
  sort: z.enum(['code', 'createdAt', 'usedCount', 'endsAt']).default('createdAt'),
  ...paginationFields,
  order: z.enum(['asc', 'desc']).default('desc'), // newest codes first
})

// POST /check — "would this code work on an order of this much?"
const checkDiscountSchema = z.object({
  code: discountFields.code,
  subtotalCents: z
    .number('Subtotal is required')
    .int('Subtotal must be in whole cents')
    .min(0, "Subtotal can't be negative")
    .max(100_000_000, 'Subtotal is too high'),
})

// All URLs here start with /api/discounts (see app.js)
const router = Router()
router.use(requireAuth)

// Must come BEFORE '/:id' would match "check" as an id (there's no GET /:id here, but
// keeping the fixed path first is the habit that avoids that bug — see products/categories)
router.post('/check', requirePermission('create_orders'), validate({ body: checkDiscountSchema }), checkDiscount)

router.get('/', requirePermission('manage_discounts'), validate({ query: listDiscountsSchema }), listDiscounts)
router.post('/', requirePermission('manage_discounts'), validate({ body: createDiscountSchema }), createDiscount)
router.patch('/:id', requirePermission('manage_discounts'), validate({ body: updateDiscountSchema }), updateDiscount)

export default router
