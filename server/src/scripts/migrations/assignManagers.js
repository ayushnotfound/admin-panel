import User from '../../models/User.js'

// Phase 19: every employee reports to exactly one manager. This brings a database that
// predates the field up to that rule.
//
// ===== Why a migration rather than a required field =====
// Making `manager` required in the schema would reject every employee document that already
// exists — including, awkwardly, on the save that tried to fix them. So the invariant is
// enforced where employees are created and edited (rules/userRules.js), and an existing shop
// is brought up to it once, here, with the output in front of somebody who can judge it.
//
// ===== How employees are shared out =====
// Round-robin across the active managers, in name order. It is deterministic (run it on a
// copy of the database and you get the same answer) and it spreads the load, but it is a
// GUESS: this script does not know who actually works for whom. That is why it prints every
// assignment — the admin can then move anybody who landed on the wrong team, which is a
// couple of clicks on the Users page, rather than having to unpick a silent decision.
//
// ===== Safe to run twice =====
// It only looks at employees whose manager is missing, so a second run finds nothing and
// changes nothing — and it can never move somebody the admin has already placed by hand.
export async function assignManagers() {
  const managers = await User.find({ role: 'manager', isActive: true }).select('name').sort({ name: 1 })

  const orphans = await User.find({ role: 'employee', $or: [{ manager: null }, { manager: { $exists: false } }] })
    .select('name email')
    .sort({ name: 1 })

  if (orphans.length === 0) {
    console.log('Every employee already has a manager — nothing to do.')
    return
  }

  console.log(`${orphans.length} employee${orphans.length === 1 ? '' : 's'} with no manager.`)

  // Nothing can be done without somebody to report to, and inventing a manager would be a
  // much bigger decision than this script is allowed to make.
  if (managers.length === 0) {
    throw new Error(
      'There are no active managers to assign them to. Promote somebody to manager first ' +
        '(Users page, or npm run create-admin), then run this again.',
    )
  }

  console.log(`Sharing them between ${managers.length} manager${managers.length === 1 ? '' : 's'}: ${managers.map((m) => m.name).join(', ')}\n`)

  const writes = orphans.map((employee, index) => {
    const manager = managers[index % managers.length]
    console.log(`  ${employee.name.padEnd(20)} → ${manager.name}`)
    return { updateOne: { filter: { _id: employee._id }, update: { $set: { manager: manager._id } } } }
  })

  const result = await User.bulkWrite(writes)
  console.log(`\nAssigned ${result.modifiedCount} of them.`)
  console.log('Check the Users page and move anybody who landed on the wrong team.')

  // No activity entries: a migration has no actor to attribute them to (see removeViewers.js
  // for the same reasoning). Moves made afterwards through the API are logged as
  // `user.manager_changed`, with the person who made them.
}
