import { apiFetch, toQueryString } from './client'

// Every number on the Dashboard, calculated by the server from the real orders (API.md, section 9):
//   { scope, person, stats: { users|teamSize, itemsSold, revenueCents, orders }, monthly: [...12 months],
//     lowStock, recentOrders, team? }
//
// params: { person } — optional, and only a manager or an admin has anybody to name (Phase 24).
// WHOSE numbers these are is the server's decision either way: it answers with `scope` and
// `person`, refuses somebody out of reach with a 404, and simply ignores the parameter for an
// employee, whose own world is one person already.
export function getDashboard(params) {
  return apiFetch(`/dashboard${toQueryString(params)}`)
}
