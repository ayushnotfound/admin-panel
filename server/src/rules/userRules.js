import User from '../models/User.js'
import { assignableRolesFor } from '../config/roles.js'
import { HttpError } from '../utils/HttpError.js'

// The safety rules for managing users (API.md, section 2). They used to live in the
// browser (Users.jsx), where anyone could skip them; now the server enforces them.
// Each function throws a readable HttpError when a rule is broken.

// "employee" + "viewer" → "employees and viewers"
function describeRoles(roles) {
  const plural = roles.map((role) => `${role}s`)
  return plural.length > 1 ? `${plural.slice(0, -1).join(', ')} and ${plural.at(-1)}` : plural[0]
}

// Rule 1 (rank): you can only manage people whose role you could hand out yourself.
// For admins that's everyone; for managers only employees and viewers.
export function ensureCanManage(actor, target) {
  const allowed = assignableRolesFor(actor.role)
  if (!allowed.includes(target.role)) {
    throw new HttpError(403, allowed.length ? `You can only manage ${describeRoles(allowed)}` : "You can't manage users")
  }
}

// Rule 1 again, for the role being GIVEN: a manager can't create (or promote someone to) a manager or admin
export function ensureCanAssignRole(actor, role) {
  if (!assignableRolesFor(actor.role).includes(role)) {
    throw new HttpError(403, `You can't give someone the ${role} role`)
  }
}

// Rule 2: some things you can never do to your own account
// (otherwise an admin could lock themselves out, or a demoted admin could re-promote themselves)
export function ensureNotSelf(actor, target, message) {
  if (actor.id === target.id) throw new HttpError(403, message)
}

// Rule 3: there must always be at least one active admin — otherwise nobody could ever
// manage users or settings again. Call this before demoting, deactivating or deleting an admin.
export async function ensureAnotherActiveAdmin(target, message) {
  const otherActiveAdmins = await User.countDocuments({ _id: { $ne: target._id }, role: 'admin', isActive: true })
  if (otherActiveAdmins === 0) throw new HttpError(409, message)
}
