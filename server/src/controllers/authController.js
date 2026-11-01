import User from '../models/User.js'
import { permissionsFor, assignableRolesFor, isSupportedRole } from '../config/roles.js'
import { hashPassword, checkPassword, DUMMY_HASH } from '../utils/passwords.js'
import {
  ACCESS_COOKIE,
  REFRESH_COOKIE,
  setAuthCookies,
  clearAuthCookies,
  readRefreshToken,
} from '../utils/tokens.js'
import { userFromAccessToken } from '../middleware/requireAuth.js'
import { HttpError } from '../utils/HttpError.js'
import { logActivity, changedFields } from '../utils/activity.js'

// In the activity log, account entries are about yourself: you are both the actor and the target
const self = (user) => ({ id: user._id, label: user.name })

// The "session" answer used by login, /me and change-password (see API.md → "The session object").
// React needs all three: who you are, what you may do, and which roles you may hand out.
// Everything the browser needs to know about this login, in one shape — used by login,
// /auth/me and /auth/refresh, so those three can never disagree about what you may do.
//
// It is async because of `manager`: that is a reference on the user, and the browser needs a
// NAME. One extra query, and only on these three routes — not on every request, which is why
// it isn't done in requireAuth.
async function sessionFor(user) {
  // Only an employee has a manager; for a manager or an admin this is null, which is the
  // honest answer to "who do you report to?" for somebody who reports to the admin.
  const manager = user.manager ? await User.findById(user.manager).select('name email') : null

  return {
    user, // turned into safe JSON by the model's toJSON (no password hash)
    // Next to `user` rather than inside it, because it is resolved rather than stored:
    // `user.manager` in the database is an id, and this is what that id means.
    manager: manager && { id: manager.id, name: manager.name, email: manager.email },
    permissions: permissionsFor(user.role),
    assignableRoles: assignableRolesFor(user.role),
  }
}

// POST /api/auth/login
export async function login(req, res) {
  const { email, password } = req.valid.body

  // +passwordHash: the one place we need the hash (it's hidden by default)
  const user = await User.findOne({ email }).select('+passwordHash')

  // Always run bcrypt — even when no user has this email (see DUMMY_HASH)
  const passwordOk = await checkPassword(password, user?.passwordHash ?? DUMMY_HASH)

  // Same message for "no such email" and "wrong password", so attackers can't
  // use the login form to find out who has an account
  if (!user || !passwordOk) throw new HttpError(401, 'Wrong email or password')

  if (!user.isActive) throw new HttpError(403, 'This account has been deactivated. Ask an admin for help.')

  // An account whose role the app no longer supports (a `viewer`, removed in Phase 18) can't
  // come in, even if it somehow escaped the migration and is still marked active. Checked
  // here rather than left to the permission checks, because a session with no permissions at
  // all is a confusing way to be told "you can't use this" — and because `save()` below
  // would be the next thing to fail.
  if (!isSupportedRole(user.role)) {
    throw new HttpError(403, 'This account type is no longer supported. Ask an admin to give you a role.')
  }

  user.lastLoginAt = new Date()
  await user.save()
  // Only SUCCESSFUL sign-ins are logged (failed ones are handled by the rate limit)
  await logActivity(user, 'account.signed_in', self(user))

  setAuthCookies(res, user)
  res.json(await sessionFor(user))
}

// POST /api/auth/refresh — swap the membership card (refresh token) for a new day pass
export async function refresh(req, res) {
  const payload = readRefreshToken(req.cookies[REFRESH_COOKIE])
  const user = payload && (await User.findById(payload.sub))

  // tokenVersion is higher than the one in the token → it was cancelled (logout / password change)
  if (!user || !user.isActive || user.tokenVersion !== payload.ver) {
    clearAuthCookies(res)
    throw new HttpError(401, 'Your session has ended. Please log in again.')
  }

  // New passes for both cookies: the 7 days start again, so active users stay logged in
  setAuthCookies(res, user)
  res.status(204).end()
}

// POST /api/auth/logout — works even if the day pass already expired
export async function logout(req, res) {
  const payload = readRefreshToken(req.cookies[REFRESH_COOKIE])
  if (payload) {
    // Raise the version → every refresh token made before now stops working, on every device.
    // The `tokenVersion: payload.ver` condition means an already-cancelled token can't do this.
    await User.updateOne({ _id: payload.sub, tokenVersion: payload.ver }, { $inc: { tokenVersion: 1 } })
  }
  clearAuthCookies(res)
  res.status(204).end()
}

// GET /api/auth/me — "who am I?", asked by React when the app starts
export async function getMe(req, res) {
  const hasAccessCookie = Boolean(req.cookies[ACCESS_COOKIE])
  const hasRefreshCookie = Boolean(req.cookies[REFRESH_COOKIE])

  // No cookies at all = a first visit, or logged out. That's not an error, just "nobody here".
  if (!hasAccessCookie && !hasRefreshCookie) {
    return res.json({ user: null })
  }

  // Otherwise: throws 401 when the day pass is missing or expired → React refreshes and asks again.
  // (Also allowed while mustChangePassword is true — React needs to know to show that screen.)
  const user = await userFromAccessToken(req)
  res.json(await sessionFor(user))
}

// PATCH /api/auth/me — change your own name/phone (validation removed everything else)
export async function updateMe(req, res) {
  const before = req.user.toObject()
  Object.assign(req.user, req.valid.body)
  await req.user.save()

  const changes = changedFields(before, req.user, ['name', 'phone'])
  if (changes.length > 0) await logActivity(req.user, 'account.profile_updated', self(req.user), changes)

  res.json(await sessionFor(req.user))
}

// POST /api/auth/change-password
export async function changePassword(req, res) {
  const { currentPassword, newPassword } = req.valid.body
  const user = await User.findById(req.user.id).select('+passwordHash')

  // 400, not 401: the React app treats 401 as "your session expired" and would log you out
  if (!(await checkPassword(currentPassword, user.passwordHash))) {
    throw new HttpError(400, 'Please check the highlighted fields', {
      errors: { currentPassword: 'Current password is wrong' },
    })
  }
  if (newPassword === currentPassword) {
    throw new HttpError(400, 'Please check the highlighted fields', {
      errors: { newPassword: 'Choose a password different from the current one' },
    })
  }

  user.passwordHash = await hashPassword(newPassword)
  user.mustChangePassword = false
  user.tokenVersion += 1 // logs out every OTHER device (their refresh tokens have the old number)
  await user.save()
  await logActivity(user, 'account.password_changed', self(user)) // that it happened — never the password

  setAuthCookies(res, user) // ...but THIS device gets new passes with the new number
  res.json(await sessionFor(user))
}
