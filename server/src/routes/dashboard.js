import { Router } from 'express'
import { z } from 'zod'
import { getDashboard } from '../controllers/dashboardController.js'
import { requireAuth } from '../middleware/requireAuth.js'
import { requirePermission } from '../middleware/requirePermission.js'
import { validate } from '../middleware/validate.js'
import { objectIdField } from '../validation/fields.js'

// One person's dashboard instead of your whole scope (Phase 24). WHO you may ask about is
// decided by the server (`resolvePerson` in utils/scope.js): an admin anybody, a manager their
// own team, and an employee nobody at all — their own world is already one person, so the
// parameter is ignored rather than refused. Out of reach is a 404, never a 403.
const dashboardSchema = z.object({ person: objectIdField.optional() })

// All URLs here start with /api/dashboard (see app.js)
const router = Router()

router.get('/', requireAuth, requirePermission('view_reports'), validate({ query: dashboardSchema }), getDashboard)

export default router
