import User from '../../models/User.js'

// Phase 18: the `viewer` role is gone. This retires the accounts that had it.
//
// ===== Deactivate, don't delete =====
// A viewer's name is on things: orders they were listed on, stock movements, activity
// entries, chat messages. Those records keep a COPY of the name (that is the convention
// throughout this app), but they also keep the id — and deleting the user would leave every
// one of them pointing at nobody, which is how an audit trail quietly stops being one.
//
// So the account stays, exactly as it was, with two changes:
//   isActive: false   — it can't be used (login refuses it twice over: deactivated, and a
//                       role the app no longer supports)
//   tokenVersion + 1  — refresh tokens remember the number they were made with, so raising
//                       it cancels every session that account already had. This is the same
//                       thing that happens when an admin deactivates somebody by hand; a
//                       migration that left live sessions running would be a half-measure.
//
// The role itself is left as `viewer` ON PURPOSE. It is what that account WAS, and rewriting
// it to `employee` would be a lie about history — and a nasty surprise if anybody ever
// reactivated it, since they would silently come back with an employee's permissions.
//
// ===== Safe to run twice =====
// The filter is "viewers who are still active", so a second run matches nothing and changes
// nothing. It also means the migration can never touch a user who isn't a viewer, or undo an
// admin's own later decision to reactivate one of these accounts after giving them a role.
export async function removeViewers() {
  // Read first, so the output can name them. `lean()` because these are for printing, not
  // saving — and `.role` has to be read straight from the document rather than through a
  // model that no longer lists `viewer` as a role it hands out.
  const viewers = await User.find({ role: 'viewer' }).select('name email isActive').lean()

  if (viewers.length === 0) {
    console.log('No viewer accounts — nothing to do.')
    return
  }

  const active = viewers.filter((user) => user.isActive)
  console.log(`Found ${viewers.length} viewer account${viewers.length === 1 ? '' : 's'}:`)
  for (const user of viewers) {
    console.log(`  ${user.isActive ? 'active   ' : 'inactive '} ${user.name} <${user.email}>`)
  }

  if (active.length === 0) {
    console.log('\nAll of them are already deactivated — nothing to change.')
    return
  }

  const result = await User.updateMany(
    { role: 'viewer', isActive: true },
    { $set: { isActive: false }, $inc: { tokenVersion: 1 } },
  )

  console.log(`\nDeactivated ${result.modifiedCount} of them and revoked their sessions.`)
  console.log('Their records, orders and activity entries are untouched.')

  // No activity-log entry is written. Every entry needs an actor (`{ id, name }` of the
  // person who did it — see utils/activity.js), and a migration run from a terminal has no
  // person behind it. Inventing a fake actor would put something in the audit trail that
  // nobody did; the accounts themselves now carry `isActive: false`, and this output is the
  // record of the run.
}
