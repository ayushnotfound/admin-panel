import { Router } from 'express'
import { z } from 'zod'
import { listActivity } from '../controllers/activityController.js'
import { requireAuth } from '../middleware/requireAuth.js'
import { requirePermission } from '../middleware/requirePermission.js'
import { validate } from '../middleware/validate.js'
import { AREAS } from '../models/Activity.js'
import { dateField } from '../validation/fields.js'
import { paginationFields } from '../utils/pagination.js'

const listActivitySchema = z.object({
  area: z.enum(AREAS).optional(),
  search: z.string().trim().max(100).optional(),
  from: dateField.optional(),
  to: dateField.optional(),
  page: paginationFields.page,
  limit: paginationFields.limit,
  // (no sort or order: the log is always newest first)
})

// All URLs here start with /api/activity (see app.js).
// Admins only: the log also shows what every other admin did.
const router = Router()

router.get('/', requireAuth, requirePermission('view_activity'), validate({ query: listActivitySchema }), listActivity)

export default router
