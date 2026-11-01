import User from '../models/User.js'

// GET /api/team (API.md, section 2 and 6).
//
// One endpoint, three answers, because "my team" means something different at each level of
// the shop — and the thing they have in common is that you only ever get YOUR OWN corner of
// the hierarchy. There is no id to pass, so there is nothing to tamper with: the answer is
// worked out entirely from who is asking.
//
//   employee → the one person they report to (and nothing else about anybody)
//   manager  → their own employees
//   admin    → the managers, which is who reports to them
//
// It needs no permission beyond being logged in: everybody is entitled to know who they
// report to, and an employee's answer is exactly one colleague's contact details.

// What is safe to say about a colleague here: a name, how to reach them, their role. Not
// their last login, not whether they must change their password.
const TEAM_FIELDS = 'name email phone role isActive createdAt'

export async function getTeam(req, res) {
  const me = req.user

  // Who do I report to? Only an employee has an answer stored; a manager and an admin both
  // report to the admin, which is a fact about the shop rather than a field on the user.
  const manager = me.manager ? await User.findById(me.manager).select(TEAM_FIELDS) : null

  // Who reports to me?
  let members = []
  if (me.role === 'manager') {
    // Inactive employees are included on purpose: they are still on the team as far as the
    // manager is concerned, and hiding them would make the "move their 4 employees first"
    // refusal look wrong when one of the four has been deactivated.
    members = await User.find({ manager: me._id }).select(TEAM_FIELDS).sort({ name: 1 }).collation({ locale: 'en', strength: 2 })
  } else if (me.role === 'admin') {
    members = await User.find({ role: 'manager' }).select(TEAM_FIELDS).sort({ name: 1 }).collation({ locale: 'en', strength: 2 })
  }

  res.json({
    manager,
    members,
    counts: { members: members.length },
  })
}
