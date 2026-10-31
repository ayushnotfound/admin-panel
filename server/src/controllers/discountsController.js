import Discount, { discountAmountCents, discountProblem } from '../models/Discount.js'
import { paginate, containsText } from '../utils/pagination.js'
import { findByIdOr404 } from '../utils/findByIdOr404.js'
import { HttpError } from '../utils/HttpError.js'
import { logActivity, changedFields, startingValues } from '../utils/activity.js'

// The Discounts endpoints (API.md, section 14).

// The fields an edit can change — and so the ones the activity log compares.
// Not `code` (old orders name it) and not `usedCount` (only the server counts up).
const EDITABLE_FIELDS = ['description', 'type', 'value', 'minSubtotalCents', 'startsAt', 'endsAt', 'maxUses', 'isActive']

// GET /api/discounts?search=&status=&sort=&order=&page=&limit=
export async function listDiscounts(req, res) {
  const { search, status, sort, order, page, limit } = req.valid.query

  const filter = {}
  if (search) filter.$or = [{ code: containsText(search) }, { description: containsText(search) }]
  // 'active' / 'off' is the switch; whether a code is usable TODAY also depends on its dates
  // and how often it's been used, which the list shows per row instead of filtering on.
  if (status === 'active') filter.isActive = true
  if (status === 'off') filter.isActive = false

  res.json(await paginate(Discount, filter, { page, limit, sort, order }))
}

// POST /api/discounts
export async function createDiscount(req, res) {
  // A duplicate code is caught by the unique index → 409 "That code is already in use"
  const discount = await Discount.create(req.valid.body)

  await logActivity(
    req.user,
    'discount.created',
    { id: discount._id, label: discount.code },
    startingValues({ type: discount.type, value: discount.value }),
  )
  res.status(201).json({ discount })
}

// PATCH /api/discounts/:id — everything except the code itself
export async function updateDiscount(req, res) {
  const discount = await findByIdOr404(Discount, req.params.id, 'Discount')
  const before = discount.toObject() // a plain copy of the values, taken before we change anything

  Object.assign(discount, req.valid.body)
  await discount.save()

  const changes = changedFields(before, discount, EDITABLE_FIELDS)
  if (changes.length > 0) {
    await logActivity(req.user, 'discount.updated', { id: discount._id, label: discount.code }, changes)
  }

  res.json({ discount })
}

// POST /api/discounts/check — { code, subtotalCents }
// "Would this code work, and what would it take off?" Used by the New order form so the
// person at the till sees the price before saving. It changes nothing and claims nothing:
// the code is only really used when the order is created (and checked again there).
//
// Permission: create_orders — whoever may take an order may try a code on it.
export async function checkDiscount(req, res) {
  const { code, subtotalCents } = req.valid.body

  const discount = await Discount.findOne({ code })
  if (!discount) throw new HttpError(404, `There's no code ${code}`)

  const problem = discountProblem(discount, subtotalCents)
  if (problem) throw new HttpError(409, problem)

  res.json({
    discount: { code: discount.code, type: discount.type, value: discount.value, description: discount.description },
    discountCents: discountAmountCents(discount, subtotalCents),
  })
}
