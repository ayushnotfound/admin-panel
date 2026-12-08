import { Router } from 'express'
import { z } from 'zod'
import {
  listWeeklyReports,
  getMyWeeklyReport,
  createWeeklyReport,
  updateWeeklyReport,
  reviewWeeklyReport,
} from '../controllers/weeklyReportsController.js'
import { requireAuth } from '../middleware/requireAuth.js'
import { requirePermission } from '../middleware/requirePermission.js'
import { validate } from '../middleware/validate.js'
import { objectIdField } from '../validation/fields.js'
import { paginationFields } from '../utils/pagination.js'

// Submitted weekly reports (API.md, section 17 — Phase 25). The NUMBERS are at
// /api/reports/weekly (section 13); these are the words somebody wrote about the week.

// '2026-W44'. The same shape the weekly report endpoint takes, and for the same reason: a week
// is one thing with one name. Whether that week is REAL (`2027-W53` isn't) and whether it has
// started yet are questions for `utils/weeks.js`, in the controller — a regular expression
// can't count the weeks in a year.
const weekField = z
  .string()
  .trim()
  .regex(/^\d{4}-W(0[1-9]|[1-4]\d|5[0-3])$/, 'Use a week like 2026-W44')

// What a person writes. All three optional: a quiet week may really have nothing to say under
// one of them, and a required field only teaches people to type "n/a".
const paragraph = (label) => z.string().trim().max(2000, `${label} can be at most 2000 characters`)
const words = {
  highlights: paragraph('Highlights'),
  challenges: paragraph('Challenges'),
  nextWeek: paragraph('Next week'),
}

const listSchema = z.object({
  week: weekField.optional(),
  // One person's reports, within what you may already see — the same parameter, and the same
  // rules, as the dashboard and the reports pages (utils/scope.js).
  person: objectIdField.optional(),
  status: z.enum(['submitted', 'reviewed']).optional(),
  ...paginationFields,
})

const mineSchema = z.object({ week: weekField.optional() })

const createSchema = z.object({
  week: weekField,
  highlights: words.highlights.optional(),
  challenges: words.challenges.optional(),
  nextWeek: words.nextWeek.optional(),
})

// An edit can't move a report to another week (that would be a different report) and can't name
// an author — `z.never()` says so out loud, because zod would otherwise just drop the field and
// the caller would never learn that nothing happened. The same guard as a discount code's name.
const updateSchema = z.object({
  week: z.never('A report belongs to its week and can’t be moved').optional(),
  author: z.never('A report is always written by whoever is signed in').optional(),
  highlights: words.highlights.optional(),
  challenges: words.challenges.optional(),
  nextWeek: words.nextWeek.optional(),
})

const reviewSchema = z.object({ comment: paragraph('Comment').optional() })

// All URLs here start with /api/weekly-reports (see app.js)
const router = Router()
router.use(requireAuth)

// Reading and writing your OWN report needs no permission beyond being signed in — well,
// `view_reports`, which every role has: a weekly report is part of the job, not a privilege.
// Replying to somebody else's is the step up, and that is `review_reports` (admins and
// managers), exactly as `assign_customers` sits above `manage_own_customers`.
router.get('/', requirePermission('view_reports'), validate({ query: listSchema }), listWeeklyReports)
router.get('/mine', requirePermission('view_reports'), validate({ query: mineSchema }), getMyWeeklyReport)
router.post('/', requirePermission('view_reports'), validate({ body: createSchema }), createWeeklyReport)
router.patch('/:id', requirePermission('view_reports'), validate({ body: updateSchema }), updateWeeklyReport)
router.post('/:id/review', requirePermission('review_reports'), validate({ body: reviewSchema }), reviewWeeklyReport)

export default router
