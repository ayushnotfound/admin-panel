import { Router } from 'express'
import { z } from 'zod'
import { getReports, exportOrders, exportProducts, exportCustomers } from '../controllers/reportsController.js'
import { requireAuth } from '../middleware/requireAuth.js'
import { requirePermission } from '../middleware/requirePermission.js'
import { validate } from '../middleware/validate.js'
import { ORDER_STATUSES } from '../models/Order.js'
import { dateField } from '../validation/fields.js'

// How many days back the report looks when no dates are given
const DEFAULT_DAYS = 30
const DAY_MS = 24 * 60 * 60 * 1000
const dayText = (date) => date.toISOString().slice(0, 10) // "2026-10-31"

// `from` / `to` as whole UTC days, with sensible defaults: the last 30 days, ending today.
// `.refine` then checks the two make sense together — a report of 5 years of days would be a
// chart nobody can read (and a lot of rows to build).
const MAX_DAYS = 366
const rangeSchema = z
  .object({
    from: dateField.default(() => dayText(new Date(Date.now() - (DEFAULT_DAYS - 1) * DAY_MS))),
    to: dateField.default(() => dayText(new Date())),
  })
  .refine((range) => range.from <= range.to, { message: "'from' must be on or before 'to'", path: ['from'] })
  .refine(
    (range) => (Date.parse(range.to) - Date.parse(range.from)) / DAY_MS < MAX_DAYS,
    { message: `A report can cover at most ${MAX_DAYS} days`, path: ['to'] },
  )

// The CSV downloads take the same filters as the list pages they mirror
const exportOrdersSchema = z.object({
  from: dateField.optional(),
  to: dateField.optional(),
  status: z.enum(ORDER_STATUSES).optional(),
})

const exportProductsSchema = z.object({
  search: z.string().trim().max(100).optional(),
  category: z.string().trim().max(40).optional(),
  archived: z.enum(['false', 'true', 'all']).default('false'),
})

const exportCustomersSchema = z.object({ from: dateField.optional(), to: dateField.optional() })

// All URLs here start with /api/reports (see app.js)
const router = Router()
router.use(requireAuth)

// Reading the reports needs the same permission as the Dashboard: they answer the same kind of
// question. Downloading a FILE of the raw rows is a step further, so it has its own permission.
router.get('/', requirePermission('view_reports'), validate({ query: rangeSchema }), getReports)
router.get('/orders.csv', requirePermission('export_data'), validate({ query: exportOrdersSchema }), exportOrders)
router.get('/products.csv', requirePermission('export_data'), validate({ query: exportProductsSchema }), exportProducts)
router.get('/customers.csv', requirePermission('export_data'), validate({ query: exportCustomersSchema }), exportCustomers)

export default router
