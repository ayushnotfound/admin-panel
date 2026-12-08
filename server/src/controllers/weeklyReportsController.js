import WeeklyReport from '../models/WeeklyReport.js'
import { weekInfo, currentWeekKey } from '../utils/weeks.js'
import { scopedStaffIds, resolvePerson } from '../utils/scope.js'
import { paginate } from '../utils/pagination.js'
import { findByIdOr404 } from '../utils/findByIdOr404.js'
import { HttpError } from '../utils/HttpError.js'
import { logActivity, startingValues, changedFields } from '../utils/activity.js'

// SUBMITTING A WEEKLY REPORT, AND REVIEWING ONE (API.md, section 17 — Phase 25).
//
// The numbers live in `reportsController.js` and are worked out from the orders every time
// (Phase 22). This file is only about the words: what somebody wrote about their week, and what
// their manager wrote back. One row per person per week (`models/WeeklyReport.js`).
//
// Everything about WHO may see WHOSE comes from `utils/scope.js`, like the rest of the app
// since Phase 24 — an employee their own, a manager their team's, an admin the shop's — and a
// report out of your scope is a **404**, the same as an order or a customer record out of it.

// The fields a person may write, and the only ones an edit is logged for: a fixed list, so a
// change to the schema can never quietly start logging something that shouldn't be logged.
const WRITABLE = ['highlights', 'challenges', 'nextWeek']

// One report by its id, if it is in your scope — or a 404 that says nothing about whether it
// exists. (`staff` is null for an admin, which means "no filter at all".)
async function findReportInScope(user, id) {
  const report = await findByIdOr404(WeeklyReport, id, 'Report')
  const { ids } = await scopedStaffIds(user)
  const outOfScope = ids && !ids.some((staffId) => staffId.equals(report.author.id))
  if (outOfScope) throw new HttpError(404, 'Report not found')
  return report
}

// A week somebody may report on: one that exists, and one that has started. `weekInfo` throws a
// 400 for a week that isn't real (`2027-W53`), and this adds the other half — you cannot write
// up a week that hasn't happened yet, which is the kind of row nobody would ever correct.
function reportableWeek(key) {
  const week = weekInfo(key)
  if (week.start.getTime() > Date.now()) throw new HttpError(400, `${key} hasn't started yet`, { errors: { week: `${key} hasn't started yet` } })
  return week
}

// GET /api/weekly-reports?week=&person=&status=&page=&limit=
// The reports in your scope, newest first. For a manager this is "my team's week": the list a
// Monday morning is actually spent on.
export async function listWeeklyReports(req, res) {
  const { week, person: personId, status, page, limit } = req.valid.query

  // The same two questions as the rest of Reports: how wide is this person's world, and are
  // they looking at one person inside it? `resolvePerson` answers both, and 404s for somebody
  // out of reach — so there is no id here the browser can tamper with.
  const { scope, staff, person } = await resolvePerson(req.user, personId)

  const filter = {}
  if (week) filter.week = week
  if (staff) filter['author.id'] = { $in: staff.map((member) => member._id) }
  // 'submitted' / 'reviewed' is worked out from the review itself (models/WeeklyReport.js), so
  // the FILTER has to ask the same question of the database rather than of a stored field.
  if (status === 'reviewed') filter.review = { $exists: true }
  if (status === 'submitted') filter.review = { $exists: false }

  res.json({
    ...(await paginate(WeeklyReport, filter, { page, limit, sort: 'createdAt', order: 'desc' })),
    scope,
    person,
  })
}

// GET /api/weekly-reports/mine?week=
// My own report for one week, or `null` — which is what the form on the page needs to know
// whether to offer "submit" or to show what was submitted. `null` is not an error: most weeks
// start with nothing written.
export async function getMyWeeklyReport(req, res) {
  const week = req.valid.query.week ?? currentWeekKey()
  const report = await WeeklyReport.findOne({ 'author.id': req.user._id, week })
  res.json({ week, report })
}

// POST /api/weekly-reports — { week, highlights?, challenges?, nextWeek? }
// You always write your OWN report: there is no `person` to send, so nobody can file one in
// somebody else's name. (A manager filling in for an absent colleague would be a different
// feature with a different name on it.)
export async function createWeeklyReport(req, res) {
  const { week: key, ...words } = req.valid.body
  const week = reportableWeek(key)

  // One week, one report. The unique index in the model is what really guarantees that — two
  // tabs submitting at the same moment can only both get past this check, and the second one
  // then fails on the index. This look-up is here for the WORDING: the index's own 409 says
  // "that author.id is already in use", which is true and no help to anybody.
  if (await WeeklyReport.exists({ 'author.id': req.user._id, week: week.key })) {
    const message = `You have already submitted a report for ${week.key}`
    throw new HttpError(409, message, { errors: { week: message } })
  }

  const report = await WeeklyReport.create({
    week: week.key,
    author: { id: req.user._id, name: req.user.name },
    ...words,
  })

  // The week is the label, not the person: the log already says who did it, and "Ella Employee
  // submitted 2026-W44" is the sentence somebody reading the log wants.
  await logActivity(req.user, 'weekly_report.submitted', { id: report._id, label: week.key }, startingValues(words))

  res.status(201).json({ report })
}

// PATCH /api/weekly-reports/:id — your own words, while nobody has replied to them yet.
// Once a manager has reviewed it, it is a conversation rather than a draft: changing what they
// replied to would leave their comment answering something that is no longer there.
export async function updateWeeklyReport(req, res) {
  const report = await findReportInScope(req.user, req.params.id)
  if (!report.author.id.equals(req.user._id)) throw new HttpError(403, 'You can only edit your own report')
  if (report.review) throw new HttpError(409, 'This report has been reviewed, so it can no longer be changed')

  const before = report.toObject()
  Object.assign(report, req.valid.body)
  const changes = changedFields(before, report, WRITABLE)
  if (changes.length === 0) return res.json({ report }) // nothing changed, nothing logged

  await report.save()
  await logActivity(req.user, 'weekly_report.updated', { id: report._id, label: report.week }, changes)

  res.json({ report })
}

// POST /api/weekly-reports/:id/review — { comment? }
// Permission: `review_reports` (admins and managers). Reading somebody's week and replying to
// it is the manager's half of this feature, and the scope decides WHOSE: `findReportInScope`
// gives a manager their own team and nobody else's.
export async function reviewWeeklyReport(req, res) {
  const report = await findReportInScope(req.user, req.params.id)

  // Not your own. A report reviewed by the person who wrote it is a loop, not a review — and an
  // admin writes one too, so this is a rule about the action rather than about a role.
  if (report.author.id.equals(req.user._id)) throw new HttpError(403, "You can't review your own report")
  // Reviewed once. A second opinion would quietly overwrite the first one's comment, and the
  // author would never know what the first one said.
  if (report.review) throw new HttpError(409, `${report.review.by.name} has already reviewed this report`)

  report.review = {
    by: { id: req.user._id, name: req.user.name },
    comment: req.valid.body.comment ?? '',
    at: new Date(),
  }
  await report.save()

  // The two NAMES, like `customer.assigned` and `user.manager_changed`: the log reads as a
  // sentence, and nobody has to look an id up to understand it.
  await logActivity(req.user, 'weekly_report.reviewed', { id: report._id, label: report.week }, [
    { field: 'author', from: null, to: report.author.name },
  ])

  res.json({ report })
}
