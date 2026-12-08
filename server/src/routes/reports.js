import { Router } from 'express'
import { z } from 'zod'
import {
  getReports,
  getWeeklyReport,
  exportOrders,
  exportProducts,
  exportCustomers,
  exportWeekly,
} from '../controllers/reportsController.js'
import { requireAuth } from '../middleware/requireAuth.js'
import { requirePermission } from '../middleware/requirePermission.js'
import { validate } from '../middleware/validate.js'
import { ORDER_STATUSES } from '../models/Order.js'
import { dateField, objectIdField } from '../validation/fields.js'

// How many days back the report looks when no dates are given
const DEFAULT_DAYS = 30
const DAY_MS = 24 * 60 * 60 * 1000
const dayText = (date) => date.toISOString().slice(0, 10) // "2026-10-31"

// `from` / `to` as whole UTC days, with sensible defaults: the last 30 days, ending today.
// `.refine` then checks the two make sense together — a report of 5 years of days would be a
// chart nobody can read (and a lot of rows to build).
// `person` narrows the report to ONE person (Phase 24). Who you may ask about is the server's
// decision — `resolvePerson` in utils/scope.js — not something this schema can check: an admin
// may name anybody, a manager only their own team, and an employee's own report is all there is,
// so the parameter is ignored for them rather than refused.
const MAX_DAYS = 366
const rangeSchema = z
  .object({
    from: dateField.default(() => dayText(new Date(Date.now() - (DEFAULT_DAYS - 1) * DAY_MS))),
    to: dateField.default(() => dayText(new Date())),
    person: objectIdField.optional(),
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

// A calendar week, ISO 8601 style: "2026-W44" (Phase 22). Left out = the week we are in.
// The regex only says it LOOKS like a week; whether that week exists is utils/weeks.js's job
// (most years have 52, some have 53), and it answers with a 400 of its own.
const weekSchema = z.object({
  week: z
    .string()
    .trim()
    .regex(/^\d{4}-W(0[1-9]|[1-4]\d|5[0-3])$/, 'Use a week like 2026-W44')
    .optional(),
  person: objectIdField.optional(), // as above
})

// All URLs here start with /api/reports (see app.js)
const router = Router()
router.use(requireAuth)

// Reading the reports needs the same permission as the Dashboard: they answer the same kind of
// question. Downloading a FILE of the raw rows is a step further, so it has its own permission.
//
// WHAT each person sees is their scope (Phase 24, utils/scope.js): an employee their own work, a
// manager their team's, an admin the shop's — and `?person=` narrows that to one person within
// it. The permission and the scope answer two different questions: "may you open this page?"
// and "whose numbers are on it?". The CSV files follow the very same scope, so a file can never
// be a way around the page.
router.get('/', requirePermission('view_reports'), validate({ query: rangeSchema }), getReports)
// The weekly report. Same permission, and the same scope, as the rest of Reports; the file of
// it needs `export_data` like the others.
router.get('/weekly', requirePermission('view_reports'), validate({ query: weekSchema }), getWeeklyReport)
router.get('/weekly.csv', requirePermission('export_data'), validate({ query: weekSchema }), exportWeekly)
router.get('/orders.csv', requirePermission('export_data'), validate({ query: exportOrdersSchema }), exportOrders)
router.get('/products.csv', requirePermission('export_data'), validate({ query: exportProductsSchema }), exportProducts)
router.get('/customers.csv', requirePermission('export_data'), validate({ query: exportCustomersSchema }), exportCustomers)

export default router
    