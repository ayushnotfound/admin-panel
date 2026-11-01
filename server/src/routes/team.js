import { Router } from 'express'
import { getTeam } from '../controllers/teamController.js'
import { requireAuth } from '../middleware/requireAuth.js'

// GET /api/team (see app.js).
//
// No permission and no parameters: the answer is worked out from who is asking, so there is
// nothing to pass and nothing to tamper with. Everybody is entitled to know who they report
// to — that is not a privilege, it is how a shop works.
const router = Router()

router.get('/', requireAuth, getTeam)

export default router
