import Activity, { ACTION_AREAS } from '../models/Activity.js'

// Writing to the activity log (models/Activity.js, API.md section 11).
//
// Called by the controllers AFTER a change has succeeded:
//   await logActivity(req.user, 'product.updated', { id: product._id, label: product.name }, changes)
//
// "Best effort": if writing the entry fails, the error is logged on the server, but the user's
// change still counts — it has already happened, and without transactions the two can't be
// one single step anyway. So this function NEVER throws, and callers don't need a try/catch.
export async function logActivity(actor, action, target, changes = []) {
  try {
    await Activity.create({
      area: ACTION_AREAS[action],
      action,
      actor: { id: actor._id, name: actor.name },
      target: { id: target.id, label: target.label },
      changes,
    })
  } catch (error) {
    console.error(`⚠️ Couldn't write the activity log entry "${action}":`, error)
  }
}

// Compares a document before and after an edit, and lists ONLY the fields that changed:
//   changedFields({ priceCents: 2499, stock: 5 }, { priceCents: 1999, stock: 5 }, ['priceCents', 'stock'])
//   → [{ field: 'priceCents', from: 2499, to: 1999 }]
// `fields` is a fixed list on purpose: secrets like passwordHash can never end up in the log.
export function changedFields(before, after, fields) {
  return fields
    .filter((field) => before[field] !== after[field])
    .map((field) => ({ field, from: before[field], to: after[field] }))
}

// The starting values of something new, written as changes "from nothing":
//   startingValues({ role: 'employee', email: 'a@b.com' }) → [{ field: 'role', from: null, to: 'employee' }, ...]
export function startingValues(values) {
  return Object.entries(values).map(([field, to]) => ({ field, from: null, to }))
}
