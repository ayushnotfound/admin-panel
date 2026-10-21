import Activity from '../models/Activity.js'
import { paginate, containsText, dateRangeFilter } from '../utils/pagination.js'

// The Activity log endpoint (API.md, section 11). Reading only — entries are written by
// utils/activity.js whenever something changes, and the API offers no way to edit or delete them.

// GET /api/activity?area=&search=&from=&to=&page=&limit=
export async function listActivity(req, res) {
  const { area, search, from, to, page, limit } = req.valid.query

  const filter = {}
  if (area) filter.area = area
  // "Who" or "what": the person's name, or the user/product/order it was done to
  if (search) filter.$or = [{ 'actor.name': containsText(search) }, { 'target.label': containsText(search) }]
  if (from || to) filter.createdAt = dateRangeFilter(from, to)

  // A log reads newest first, always
  res.json(await paginate(Activity, filter, { page, limit, sort: 'createdAt', order: 'desc' }))
}
