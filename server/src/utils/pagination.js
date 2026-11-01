import { z } from 'zod'

// Shared pieces for list endpoints (?page=2&limit=20&sort=name&order=asc).

// zod fields for the page number and page size. Query values arrive as TEXT ("2"),
// so z.coerce turns them into numbers first.
export const paginationFields = {
  page: z.coerce.number().int().min(1, 'page starts at 1').default(1),
  limit: z.coerce.number().int().min(1).max(100, 'limit can be at most 100').default(20),
  order: z.enum(['asc', 'desc']).default('asc'),
}

// Runs the query for ONE page and counts ALL matches, both at the same time.
// Returns the list shape from API.md: { items, total, page, pages, limit }
//
// Like a library catalogue: "show me books 21–40 (skip 20, take 20), and tell me how many there are in total".
// `populate` (optional) pulls in a referenced document for every row — e.g. each user's
// manager. It is one extra query for the whole page, not one per row, which is why it belongs
// in here rather than in a loop in a controller.
export async function paginate(Model, filter, { page, limit, sort, order, populate }) {
  const direction = order === 'desc' ? -1 : 1
  const [items, total] = await Promise.all([
    Model.find(filter)
      // `_id` as a tie-breaker: without it, rows with the same value (e.g. two users named "Sam")
      // can swap places between page 1 and page 2 — one shows twice, the other never.
      .sort({ [sort]: direction, _id: direction })
      // Sort text the way people expect: "ava" next to "Ava", not after every capital letter
      .collation({ locale: 'en', strength: 2 })
      .skip((page - 1) * limit)
      .limit(limit)
      .populate(populate ?? []),
    Model.countDocuments(filter),
  ])
  return listResponse(items, total, { page, limit })
}

// The list shape every list endpoint answers with. Used by paginate() above, and by lists that
// are built with an aggregation instead of a plain find() (e.g. GET /customers).
// 57 results, 20 per page → 3 pages. No results still counts as 1 (empty) page.
export function listResponse(items, total, { page, limit }) {
  return { items, total, page, pages: Math.max(1, Math.ceil(total / limit)), limit }
}

// From/To filters ("2026-10-01" … "2026-10-14", either may be missing) → a filter on createdAt,
// or undefined when neither is given. Days are in UTC, and `to` includes that whole day,
// so we stop just before the next one starts.
const DAY_MS = 24 * 60 * 60 * 1000
export function dateRangeFilter(from, to) {
  if (!from && !to) return undefined
  const range = {}
  if (from) range.$gte = new Date(`${from}T00:00:00.000Z`)
  if (to) range.$lt = new Date(new Date(`${to}T00:00:00.000Z`).getTime() + DAY_MS)
  return range
}

// Search text → a safe "contains, ignoring case" pattern.
// Escaping matters: typed as-is, "a.*" or "(" would be read as regex commands (or crash).
export function containsText(text) {
  const escaped = text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  return new RegExp(escaped, 'i')
}
