import { apiFetch, toQueryString } from './client'

// Talks to our server's /weekly-reports endpoints (see server/API.md, section 17).
//
// Two halves make one weekly report, and they are deliberately kept apart:
//   * the NUMBERS come from `/reports/weekly` (api/reports.js) and are worked out from the
//     orders every time, so a late return corrects the week by itself;
//   * the WORDS live here — what somebody wrote about their week, and their manager's reply.
// Nothing here copies a number, which is why the two can never disagree.

// The reports in your scope: your own, your team's, or the shop's (the server decides).
// params: { week, person, status: 'submitted' | 'reviewed', page, limit }
// → { items, total, page, pages, limit, scope, person }
export function getWeeklyReports(params) {
  return apiFetch(`/weekly-reports${toQueryString(params)}`)
}

// My own report for one week → { week, report: null | {...} }
// `null` is the normal answer at the start of a week, not an error.
export function getMyWeeklyReport(params) {
  return apiFetch(`/weekly-reports/mine${toQueryString(params)}`)
}

// fields: { week, highlights?, challenges?, nextWeek? } → the saved report.
// You always write your OWN: there is no person to pass, so nobody can file one in somebody
// else's name. A second report for the same week is a 409 with `errors.week`.
export async function submitWeeklyReport(fields) {
  const data = await apiFetch('/weekly-reports', { method: 'POST', body: fields })
  return data.report
}

// Send only what changed. Allowed while nobody has replied yet; afterwards the server answers
// 409 — a manager's comment would otherwise be answering words that have since been rewritten.
export async function updateWeeklyReport(id, changes) {
  const data = await apiFetch(`/weekly-reports/${id}`, { method: 'PATCH', body: changes })
  return data.report
}

// A manager's reply → the report, now `status: 'reviewed'`. Needs `review_reports`, so only
// call it behind can('review_reports'); the server checks again, and also refuses your own.
export async function reviewWeeklyReport(id, comment) {
  const data = await apiFetch(`/weekly-reports/${id}/review`, { method: 'POST', body: { comment } })
  return data.report
}
