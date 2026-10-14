import { hasPermission } from '../config/roles.js'
import { HttpError } from '../utils/HttpError.js'

// Stops the request with 403 unless the user's role has this permission.
// Must come AFTER requireAuth (it needs req.user):
//
//   router.get('/', requireAuth, requirePermission('manage_settings'), getRoles)
//
// This is the REAL protection. React hiding a button is only for convenience —
// anyone can still send requests with curl or Postman, but they'll hit this check.
export function requirePermission(permission) {
  return (req, res, next) => {
    if (!hasPermission(req.user.role, permission)) {
      throw new HttpError(403, "You don't have permission to do that")
    }
    next()
  }
}
