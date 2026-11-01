import User from '../models/User.js'
import { assignableRolesFor, isSupportedRole } from '../config/roles.js'
import { HttpError } from '../utils/HttpError.js'
import { scopeFor } from '../utils/scope.js'

// The safety rules for managing users (API.md, section 2). They used to live in the
// browser (Users.jsx), where anyone could skip them; now the server enforces them.
// Each function throws a readable HttpError when a rule is broken.

// ["employee"] → "employees"; ["manager", "employee"] → "managers and employees"
function describeRoles(roles) {
  const plural = roles.map((role) => `${role}s`)
  return plural.length > 1 ? `${plural.slice(0, -1).join(', ')} and ${plural.at(-1)}` : plural[0]
}

// Rule 1 (rank): you can only manage people whose role you could hand out yourself.
// For admins that's everyone; for managers only employees.
export function ensureCanManage(actor, target) {
  const allowed = assignableRolesFor(actor.role)
  if (allowed.includes(target.role)) {
    // Rule 1b (team), added in Phase 19: the rank rule says a manager may manage employees —
    // it does not say WHICH. A manager runs their own team, so their reach stops there;
    // another manager's employee is none of their business, and that applies to renaming,
    // deactivating, resetting a password and deleting alike (all three callers come through
    // here, which is the reason this check lives in this function and not in one of them).
    if (actor.role === 'manager' && target.role === 'employee' && String(target.manager ?? '') !== String(actor._id)) {
      throw new HttpError(403, 'You can only manage your own team')
    }
    return
  }

  // A LEGACY role (a `viewer` left over from before Phase 18) is in nobody's assignable
  // list, which would otherwise leave those accounts stranded — nobody could rename one, or
  // give it a real role. Admins can: they manage everybody by definition, and an account
  // with a role the app has retired is exactly an admin's problem to tidy up.
  if (!isSupportedRole(target.role) && actor.role === 'admin') return

  throw new HttpError(403, allowed.length ? `You can only manage ${describeRoles(allowed)}` : "You can't manage users")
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

// ===== The team hierarchy (Phase 19, API.md section 2) =====
//
// admin → managers → employees, and the rules that keep it a tree rather than a tangle.
// Everything here throws a readable HttpError; nothing here writes to the database, so the
// controller stays in charge of the order things happen in.

// How many people report to this manager — the question behind three different refusals
// (don't deactivate, don't demote, don't delete a manager with a team).
export const countEmployeesOf = (managerId) => User.countDocuments({ manager: managerId })

// "Move their 4 employees first." — the whole point of the message is the NUMBER: "this
// manager has a team" leaves the admin wondering how big the job is.
export async function ensureNoEmployees(target) {
  const employees = await countEmployeesOf(target._id)
  if (employees === 0) return
  throw new HttpError(409, `Move their ${employees} ${employees === 1 ? 'employee' : 'employees'} first.`)
}

// Check a manager id that came from a browser. Three ways it can be wrong, and all three are
// a 400 on the field rather than a 403, because they are bad DATA, not a permission problem.
export async function resolveManager(managerId, target = null) {
  const manager = await User.findById(managerId)

  if (!manager || !manager.isActive || manager.role !== 'manager') {
    throw new HttpError(400, 'Check the highlighted fields', { errors: { managerId: "That person isn't an active manager" } })
  }
  // A manager who is their own manager is a loop: their team would contain themselves, and
  // "everybody above me" would never terminate.
  if (target && String(manager._id) === String(target._id)) {
    throw new HttpError(400, 'Check the highlighted fields', { errors: { managerId: "Somebody can't be their own manager" } })
  }
  return manager
}

// ----- Who the new employee reports to -----
// Called by POST /users. Returns the manager's id, or null for a role that has none.
//
// The asymmetry is deliberate and is the heart of the phase: an ADMIN must choose a team,
// because they are organising the shop; a MANAGER doesn't get to choose, because the only
// team they can add to is their own. A manager who names somebody else is not making a
// mistake to be silently corrected — they are trying to put somebody on another team, which
// is exactly what rule 3 forbids, so it is a 403 and not a quiet override.
export async function managerForNewUser(actor, role, managerId) {
  if (role !== 'employee') {
    if (managerId) {
      throw new HttpError(400, 'Check the highlighted fields', { errors: { managerId: 'Only employees have a manager' } })
    }
    return null
  }

  if (actor.role === 'manager') {
    if (managerId && String(managerId) !== String(actor._id)) {
      throw new HttpError(403, "Only an admin can put somebody on another team")
    }
    return actor._id
  }

  if (!managerId) {
    throw new HttpError(400, 'Check the highlighted fields', { errors: { managerId: 'Choose a manager' } })
  }
  const manager = await resolveManager(managerId)
  return manager._id
}

// ----- What a role change does to the hierarchy -----
// A promotion or demotion moves somebody between levels, so their manager has to move with
// it. Working this out in one place is what stops the three callers from each getting a
// different corner of it wrong.
//
// Returns what `manager` should become, or `undefined` for "leave it alone".
export async function managerAfterRoleChange(target, newRole, managerId) {
  // Promoted out of being managed: a manager and an admin report to the admin, not to a field
  if (newRole !== 'employee') return null

  // Demoted INTO being managed: somebody has to be named, in the same request. Guessing a
  // manager for them would be inventing an organisation chart.
  if (target.role !== 'employee') {
    if (!managerId) {
      throw new HttpError(400, 'Check the highlighted fields', {
        errors: { managerId: 'Choose a manager for them' },
      })
    }
    const manager = await resolveManager(managerId, target)
    return manager._id
  }

  return undefined // employee → employee: this isn't a level change
}

// ----- Moving an employee between teams -----
// Admins only. A manager may edit their own employees (rename, deactivate) but may not hand
// one to somebody else — that is reorganising the shop, which is a level up from running a
// team.
export async function managerAfterMove(actor, target, managerId) {
  if (String(target.manager ?? '') === String(managerId)) return undefined // already there

  if (actor.role !== 'admin') {
    throw new HttpError(403, 'Only an admin can move somebody to another manager')
  }
  const manager = await resolveManager(managerId, target)
  return manager._id
}

// ----- Who may this person see? -----
// A filter for "the staff I'm allowed to look at": an admin everybody, a manager their own
// team and themselves, anybody else only themselves. Returned as a MongoDB filter rather
// than a list of ids so it can be merged into a query and applied by the database — a list
// fetched first and filtered afterwards is how a search or a page size ends up reaching past
// it.
//
// HOW WIDE each person's world is isn't decided here any more: `scopeFor` (utils/scope.js) is
// the one place that answers it, and the dashboard asks the very same question (Phase 21).
// This function only turns that answer into a filter on USERS — the dashboard turns it into a
// filter on ORDERS. Two shapes, one rule.
export function staffFilterFor(user) {
  switch (scopeFor(user)) {
    case 'shop':
      return {}
    case 'team':
      return { $or: [{ _id: user._id }, { manager: user._id }] }
    default:
      return { _id: user._id }
  }
}
