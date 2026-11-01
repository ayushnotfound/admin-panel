import User from '../models/User.js'
import { isSupportedRole } from '../config/roles.js'
import { ACCESS_COOKIE, readAccessToken } from '../utils/tokens.js'
import { HttpError } from '../utils/HttpError.js'

// Finds the logged-in user from the access_token cookie.
// Throws 401 if the token is missing, fake or expired, or if the account
// no longer exists or was deactivated.
export async function userFromAccessToken(req) {
  const token = req.cookies[ACCESS_COOKIE]
  if (!token) throw new HttpError(401, 'Please log in')

  const payload = readAccessToken(token)
  if (!payload) throw new HttpError(401, 'Your session has expired. Please log in again.')

  // Load the user fresh from the database on EVERY request. A little more work, but if an admin
  // changes someone's role or deactivates them, it applies on their very next click —
  // not 15 minutes later when the token runs out.
  const user = await User.findById(payload.sub)
  if (!user || !user.isActive) throw new HttpError(401, 'Your session has ended. Please log in again.')

  // Same reason the role is loaded fresh: a `viewer` whose role the app dropped in Phase 18
  // may still be holding a 15-minute access token from before the upgrade. It dies here, at
  // their very next request, rather than lingering as a session with no permissions.
  if (!isSupportedRole(user.role)) throw new HttpError(401, 'Your session has ended. Please log in again.')

  return user
}

// Makes a "security guard" middleware that puts the user in req.user, or stops the request.
function makeRequireAuth({ allowTemporaryPassword }) {
  return async function requireAuth(req, res, next) {
    req.user = await userFromAccessToken(req)

    // Someone with a temporary password must choose their own before doing anything else
    if (req.user.mustChangePassword && !allowTemporaryPassword) {
      throw new HttpError(403, 'Please choose a new password first', { code: 'PASSWORD_CHANGE_REQUIRED' })
    }
    next()
  }
}

// The normal guard, used by almost every route
export const requireAuth = makeRequireAuth({ allowTemporaryPassword: false })

// For the one route a user with a temporary password still needs: changing it
export const requireAuthAllowTemporaryPassword = makeRequireAuth({ allowTemporaryPassword: true })
