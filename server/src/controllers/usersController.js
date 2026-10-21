import User from '../models/User.js'
import { hashPassword, generateTemporaryPassword } from '../utils/passwords.js'
import { paginate, containsText } from '../utils/pagination.js'
import { findByIdOr404 } from '../utils/findByIdOr404.js'
import { ensureCanManage, ensureCanAssignRole, ensureNotSelf, ensureAnotherActiveAdmin } from '../rules/userRules.js'
import { logActivity, changedFields, startingValues } from '../utils/activity.js'

// The Users endpoints (API.md, section 6). The routes already checked the login, the permission
// and the input, so these functions only apply the user-management rules and do the work.

// The fields PATCH /users/:id can change — and so the ones the activity log compares.
// (Never passwordHash or tokenVersion: those must not end up in the log.)
const EDITABLE_FIELDS = ['name', 'email', 'phone', 'role', 'isActive']

// How a user is named in the activity log
const asTarget = (user) => ({ id: user._id, label: user.name })

// GET /api/users?search=&role=&status=&sort=&order=&page=&limit=
export async function listUsers(req, res) {
  const { search, role, status, sort, order, page, limit } = req.valid.query

  // Build the MongoDB filter from the options that were given
  const filter = {}
  if (search) filter.$or = [{ name: containsText(search) }, { email: containsText(search) }]
  if (role) filter.role = role
  if (status) filter.isActive = status === 'active'

  res.json(await paginate(User, filter, { page, limit, sort, order }))
}

// POST /api/users — the server makes up the temporary password and shows it ONCE
export async function createUser(req, res) {
  const { name, email, role, phone } = req.valid.body
  ensureCanAssignRole(req.user, role)

  const temporaryPassword = generateTemporaryPassword()
  const user = await User.create({
    name,
    email,
    role,
    phone,
    passwordHash: await hashPassword(temporaryPassword),
    mustChangePassword: true, // they must pick their own password at first login
  })
  // The temporary password is NOT logged — only that the account exists, with which role
  await logActivity(req.user, 'user.created', asTarget(user), startingValues({ role: user.role, email: user.email }))

  // 201 = "Created". The password is never stored in plain text, so this is the only chance to see it.
  res.status(201).json({ user, temporaryPassword })
}

// PATCH /api/users/:id — any of { name, email, phone, role, isActive }
export async function updateUser(req, res) {
  const target = await findByIdOr404(User, req.params.id, 'User')
  const changes = req.valid.body
  ensureCanManage(req.user, target)

  const roleChanges = changes.role !== undefined && changes.role !== target.role
  const deactivates = changes.isActive === false && target.isActive

  if (roleChanges) {
    ensureNotSelf(req.user, target, "You can't change your own role")
    ensureCanAssignRole(req.user, changes.role)
  }
  if (deactivates) {
    ensureNotSelf(req.user, target, "You can't deactivate yourself")
  }

  // Would this leave the system without an active admin?
  const stopsBeingActiveAdmin =
    target.role === 'admin' && target.isActive && ((roleChanges && changes.role !== 'admin') || deactivates)
  if (stopsBeingActiveAdmin) {
    await ensureAnotherActiveAdmin(target, 'The last active admin must stay an active admin')
  }

  const before = target.toObject() // a plain copy of the values, taken before we change anything
  Object.assign(target, changes)
  // Deactivated → cancel their refresh tokens too, so reactivating later needs a fresh login
  if (deactivates) target.tokenVersion += 1
  await target.save()

  // Log only what really changed. Saving the same values again writes no entry.
  const changed = changedFields(before, target, EDITABLE_FIELDS)
  if (changed.length > 0) await logActivity(req.user, 'user.updated', asTarget(target), changed)

  res.json({ user: target })
}

// POST /api/users/:id/reset-password — for when someone forgot their password
export async function resetUserPassword(req, res) {
  const target = await findByIdOr404(User, req.params.id, 'User')
  ensureCanManage(req.user, target)
  // Resetting your own would give you a temporary password and log you out — use My profile instead
  ensureNotSelf(req.user, target, 'To change your own password, use My profile')

  const temporaryPassword = generateTemporaryPassword()
  target.passwordHash = await hashPassword(temporaryPassword)
  target.mustChangePassword = true
  target.tokenVersion += 1 // logs them out on every device
  await target.save()
  await logActivity(req.user, 'user.password_reset', asTarget(target)) // that it happened — never the password

  res.json({ temporaryPassword })
}

// DELETE /api/users/:id — permanent! Deactivating is usually the better choice.
export async function deleteUser(req, res) {
  const target = await findByIdOr404(User, req.params.id, 'User')
  ensureNotSelf(req.user, target, "You can't delete your own account")
  ensureCanManage(req.user, target)

  if (target.role === 'admin' && target.isActive) {
    await ensureAnotherActiveAdmin(target, "The last active admin can't be deleted")
  }

  await target.deleteOne()
  // The account is gone, but its name was copied into the entry — the log still reads correctly
  await logActivity(req.user, 'user.deleted', asTarget(target))
  res.status(204).end() // 204 = "done, nothing to send back"
}
