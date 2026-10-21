import { apiFetch, toQueryString } from './client'

// Talks to our server's /activity endpoint (see server/API.md, section 11). Admins only.
// The log is read-only: the server writes an entry by itself whenever something changes.

// One page of entries, newest first → { items, total, page, pages, limit }
// Each entry: { id, area, action, actor: { id, name }, target: { id, label }, changes: [{ field, from, to }], createdAt }
// params: { area, search, from: 'YYYY-MM-DD', to: 'YYYY-MM-DD', page, limit }
export function getActivity(params) {
  return apiFetch(`/activity${toQueryString(params)}`)
}
