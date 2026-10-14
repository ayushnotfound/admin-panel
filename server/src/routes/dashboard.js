import { Router } from 'express'
import { getDashboard } from '../controllers/dashboardController.js'
import { requireAuth } from '../middleware/requireAuth.js'
import { requirePermission } from '../middleware/requirePermission.js'

// All URLs here start with /api/dashboard (see app.js)
const router = Router()

router.get('/', requireAuth, requirePermission('view_reports'), getDashboard)

export default router
