import { Router } from 'express'
import { getRoles } from '../controllers/rolesController.js'
import { requireAuth } from '../middleware/requireAuth.js'
import { requirePermission } from '../middleware/requirePermission.js'

// All URLs here start with /api/roles (see app.js)
const router = Router()

router.get('/', requireAuth, requirePermission('manage_settings'), getRoles)

export default router
