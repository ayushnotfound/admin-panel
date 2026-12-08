import { apiFetch, apiDownload, toQueryString } from './client'

// Talks to our server's /reports endpoints (see server/API.md, section 13).
//
// The Dashboard answers "how are we doing this month?". Reports answer "what happened
// between these two dates?" — and can hand the rows to a spreadsheet.
// Every number is NET: items that came back and money that went back don't count as sales.

// params: { from: 'YYYY-MM-DD', to: 'YYYY-MM-DD', person } (all optional → the last 30 days, and
// whatever the server decides this person's scope is)
// → { range, scope, person, summary, daily, topProducts, byCategory, byStaff?, byManager?, byPaymentMethod }
//
// Since Phase 24 a report covers your own scope: an employee's own work, a manager's team, an
// admin's shop — and `person` narrows that to one person inside it. `byStaff` is absent for one
// person (a one-row table only repeats the totals), and `byManager` comes only with the shop's
// own report. A report that isn't sent simply isn't drawn, exactly like a dashboard card.
export function getReports(params) {
  return apiFetch(`/reports${toQueryString(params)}`)
}

// One calendar week, Monday to Sunday (Phase 22).
// params: { week: '2026-W44', person } — the week left out, the server answers for the week we
// are in; `person` works exactly as it does above.
// → { week, scope, person, summary, previous, daily, topProducts, byStaff?, byCategory, needsReorder? }
// `needsReorder` only comes with the CURRENT week: an empty shelf is a fact about today, not
// about a week that is over.
export function getWeeklyReport(params) {
  return apiFetch(`/reports/weekly${toQueryString(params)}`)
}

// The downloads. Each one saves a file; they need the `export_data` permission, so only call
// them behind can('export_data'). The server picks the file name ("orders-2026-10-31.csv").
export const downloadOrdersCsv = (params) => apiDownload(`/reports/orders.csv${toQueryString(params)}`)
export const downloadProductsCsv = (params) => apiDownload(`/reports/products.csv${toQueryString(params)}`)
export const downloadCustomersCsv = (params) => apiDownload(`/reports/customers.csv${toQueryString(params)}`)
// `weekly.csv` takes the same `week` and `person` as the page, and all four files hold only
// what their page would show you — the server scopes them too (API.md, section 13).
export const downloadWeeklyCsv = (params) => apiDownload(`/reports/weekly.csv${toQueryString(params)}`)
