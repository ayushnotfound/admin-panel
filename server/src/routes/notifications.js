import { Router } from 'express'
import { getNotifications, markNotificationsSeen } from '../controllers/notificationsController.js'
import { requireAuth } from '../middleware/requireAuth.js'

// All URLs here start with /api/notifications (see app.js).
//
// No `requirePermission`: the bell itself belongs to everyone who can log in. What it is
// ALLOWED TO SAY is decided inside the controller, one kind of notification at a time, from
// the same permissions the pages use — so nobody is ever shown a link to a page they can't
// open. (Same idea as /customers, which has no permission of its own either and leans on
// view_orders.)
//
// There is nothing to validate: the list takes no filters, and "mark as read" has no body —
// the server uses its own clock for the bookmark rather than a time sent by the browser,
// which could be wrong or made up.
const router = Router()

router.use(requireAuth)

router.get('/', getNotifications)
router.post('/seen', markNotificationsSeen)

export default router
