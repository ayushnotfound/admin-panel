import User from '../models/User.js'
import { hashPassword, generateTemporaryPassword } from '../utils/passwords.js'
import { paginate, containsText } from '../utils/pagination.js'
import { findByIdOr404 } from '../utils/findByIdOr404.js'
import {
  ensureCanManage,
  ensureCanAssignRole,
  ensureNotSelf,
  ensureAnotherActiveAdmin,
  ensureNoEmployees,
  managerForNewUser,
  managerAfterRoleChange,
  managerAfterMove,
  staffFilterFor,
} from '../rules/userRules.js'
import { logActivity, changedFields, startingValues } from '../utils/activity.js'

// The Users endpoints (API.md, section 6). The routes already checked the login, the permission
// and the input, so these functions only apply the user-management rules and do the work.

// The fields PATCH /users/:id can change — and so the ones the activity log compares.
// (Never passwordHash or tokenVersion: those must not end up in the log.)
//
// `manager` is deliberately NOT in this list. changedFields would log it as a pair of object
// ids, which tells a human nothing; a move gets its own entry with the two NAMES instead
// (user.manager_changed, below).
const EDITABLE_FIELDS = ['name', 'email', 'phone', 'role', 'isActive']

// What the browser is told about somebody's manager: the name and email, resolved from the
// reference. `populate` is one extra query for the whole page, not one per row.
const WITH_MANAGER = { path: 'manager', select: 'name email' }

// How a user is named in the activity log
const asTarget = (user) => ({ id: user._id, label: user.name })

// GET /api/users?search=&role=&status=&manager=&sort=&order=&page=&limit=
export async function listUsers(req, res) {
  const { search, role, status, manager, sort, order, page, limit } = req.valid.query

  // WHO you may see comes first, and it is a database filter rather than something applied to
  // the rows afterwards: a manager asking for page 9 of a 500-name search still only gets
  // their own team, because the other names were never fetched. (Phase 19; staffFilterFor is
  // in userRules.js with the rest of the hierarchy.)
  const scope = staffFilterFor(req.user)
  const filter = { ...scope }

  // `$and` rather than overwriting `$or`: the scope for a manager already uses `$or`, and a
  // search does too. Two `$or`s in one object would silently lose the first.
  const conditions = []
  if (search) conditions.push({ $or: [{ name: containsText(search) }, { email: containsText(search) }] })
  if (role) conditions.push({ role })
  if (status) conditions.push({ isActive: status === 'active' })
  if (manager) conditions.push({ manager })
  if (conditions.length > 0) filter.$and = conditions

  res.json(await paginate(User, filter, { page, limit, sort, order, populate: WITH_MANAGER }))
}

// POST /api/users — the server makes up the temporary password and shows it ONCE
export async function createUser(req, res) {
  const { name, email, role, phone, managerId } = req.valid.body
  ensureCanAssignRole(req.user, role)

  // Which team they join. An admin must say; a manager gets their own team and may not name
  // anybody else's (see managerForNewUser).
  const manager = await managerForNewUser(req.user, role, managerId)

  const temporaryPassword = generateTemporaryPassword()
  const user = await User.create({
    name,
    email,
    role,
    phone,
    manager,
    passwordHash: await hashPassword(temporaryPassword),
    mustChangePassword: true, // they must pick their own password at first login
  })
  // The temporary password is NOT logged — only that the account exists, with which role
  await logActivity(req.user, 'user.created', asTarget(user), startingValues({ role: user.role, email: user.email }))
  await user.populate(WITH_MANAGER)

  // 201 = "Created". The password is never stored in plain text, so this is the only chance to see it.
  res.status(201).json({ user, temporaryPassword })
}

// PATCH /api/users/:id — any of { name, email, phone, role, isActive, managerId }
export async function updateUser(req, res) {
  const target = await findByIdOr404(User, req.params.id, 'User')
  const { managerId, ...changes } = req.valid.body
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

  // ----- A manager with a team can't be taken out of it (Phase 19) -----
  // Demoting them would leave their employees reporting to an employee; deactivating them
  // would leave a team reporting to somebody who can't log in. Either way the fix is the
  // same and the admin has to do it first, so the message says how many people that is.
  const losesTheTeam = target.role === 'manager' && ((roleChanges && changes.role !== 'manager') || deactivates)
  if (losesTheTeam) await ensureNoEmployees(target)

  // ----- Where they sit in the hierarchy afterwards -----
  // A role change moves somebody between levels, so their manager moves with it; a plain
  // `managerId` is a move between teams, which is an admin's job. Both answer with "what
  // `manager` should become", or undefined for "leave it alone".
  let nextManager
  if (roleChanges) {
    nextManager = await managerAfterRoleChange(target, changes.role, managerId)
  } else if (managerId !== undefined) {
    nextManager = await managerAfterMove(req.user, target, managerId)
  }

  // The OLD manager's name, read before anything changes — an id in the log tells nobody
  // anything, and after the save the old value is gone.
  const previousManager = target.manager ? await User.findById(target.manager).select('name') : null

  const before = target.toObject() // a plain copy of the values, taken before we change anything
  Object.assign(target, changes)
  if (nextManager !== undefined) target.manager = nextManager
  // Deactivated → cancel their refresh tokens too, so reactivating later needs a fresh login
  if (deactivates) target.tokenVersion += 1
  await target.save()

  // Log only what really changed. Saving the same values again writes no entry.
  const changed = changedFields(before, target, EDITABLE_FIELDS)
  if (changed.length > 0) await logActivity(req.user, 'user.updated', asTarget(target), changed)

  // A move gets an entry of its OWN, with the two names in it: "Ella moved from Max to
  // Priya" is what somebody reading the log wants, and it would be unreadable as a pair of
  // object ids buried in user.updated.
  const moved = nextManager !== undefined && String(before.manager ?? '') !== String(target.manager ?? '')
  if (moved) {
    const newManager = target.manager ? await User.findById(target.manager).select('name') : null
    await logActivity(req.user, 'user.manager_changed', asTarget(target), [
      { field: 'manager', from: previousManager?.name ?? null, to: newManager?.name ?? null },
    ])
  }

  await target.populate(WITH_MANAGER)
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
  // Deleting a manager who still has a team would leave those employees pointing at a user
  // who no longer exists — a broken reference is worse than a tidy-up job.
  if (target.role === 'manager') await ensureNoEmployees(target)

  await target.deleteOne()
  // The account is gone, but its name was copied into the entry — the log still reads correctly
  await logActivity(req.user, 'user.deleted', asTarget(target))
  res.status(204).end() // 204 = "done, nothing to send back"
}
