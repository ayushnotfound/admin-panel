import User from '../models/User.js'

// HOW WIDE IS THIS PERSON'S VIEW OF THE SHOP? (Phase 21)
//
// Three answers, and they are the same three as `GET /team` (controllers/teamController.js),
// because they come from the same place: the hierarchy Phase 19 introduced.
//
//   own   — an employee: the work they did themselves
//   team  — a manager: their own work plus their employees'
//   shop  — an admin: everything
//
// This file is the ONE place that split is written down. The Users list asks it (through
// `staffFilterFor` in rules/userRules.js) and the dashboard asks it; written out twice, the two
// would eventually disagree, and the difference would be somebody seeing a number that isn't
// theirs to see.
//
// Note what is NOT here: the Reports page. It is shop-wide for everybody on purpose (the
// decision from Phase 16 — everyone may read the shop's numbers on screen; only `export_data`
// lets a file of them leave the building). Scoping the dashboard is about RELEVANCE: what you
// need when you open the app in the morning.
export const SCOPES = ['own', 'team', 'shop']

export function scopeFor(user) {
  if (user.role === 'admin') return 'shop'
  if (user.role === 'manager') return 'team'
  return 'own'
}

// What is safe to say here about a colleague: enough for a row in the manager's team table.
// `lastLoginAt` is included, unlike in `GET /team`: there the asker may be an *employee*
// looking at their manager, while here the asker is a manager looking at their own team — and
// the Users page already shows them a "Last login" column for exactly those people.
const TEAM_FIELDS = 'name role isActive lastLoginAt'

// WHOSE WORK COUNTS, and the matching filter on orders.
//
// An order belongs to a team through `createdBy.id` — who took it — looked up NOW rather than
// copied onto the order when it was placed. That is deliberate, and it is the same argument
// Phase 19 makes about `User.manager`: a reporting line is a *current* fact. Move Ella to
// another team and her past orders move with her, because the question a manager asks is
// "how is my team doing", not "who used to report to me in March".
//
// Returns { scope, staff, filter }:
//   staff  — the people whose work counts, or null for "the whole shop"
//   filter — a MongoDB filter to merge into any query on orders ({} for the whole shop)
export async function scopedOrders(user) {
  const scope = scopeFor(user)
  if (scope === 'shop') return { scope, staff: null, filter: {} }

  // A manager's own orders count too, exactly as they do in `staffFilterFor`: a manager who
  // serves a customer is working for their own team. (It also keeps the per-person rows in the
  // dashboard's team table adding up to the team's totals above it, which they wouldn't if the
  // manager's own sales were in the total but in nobody's row.)
  const employees =
    scope === 'team'
      ? await User.find({ manager: user._id })
          .select(TEAM_FIELDS)
          .sort({ name: 1 })
          .collation({ locale: 'en', strength: 2 })
      : []

  const staff = [user, ...employees]
  return { scope, staff, filter: { 'createdBy.id': { $in: staff.map((person) => person._id) } } }
}
