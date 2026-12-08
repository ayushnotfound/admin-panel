import User from '../models/User.js'
import Customer from '../models/Customer.js'
import { HttpError } from './HttpError.js'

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
// Phase 24 brought the Reports page, the Orders list and the CSV files in here too, so this
// file now answers the question for the whole app. That changed the Phase 16 decision
// deliberately: "everyone may read the shop's numbers" became "everyone may read THEIR OWN
// numbers", because once an employee has their own customers (Phase 23), a shop-wide report is
// no longer the thing they came to read.
//
// TWO different questions are asked of this file, and keeping them apart is the whole job:
//
//   "whose WORK was this?"     — `scopedOrders`, for the numbers (dashboard, reports). An order
//                                counts for exactly ONE person: whoever took it. That is what
//                                makes the per-person rows add up to the team's total.
//   "whose BUSINESS is this?"  — `scopedBusiness`, for the Orders list and the order pop-up. An
//                                order is also yours when it is YOUR CUSTOMER's, even if a
//                                colleague served them that day — you are the one who will be
//                                asked about it.
//
// Written as one rule, either the Orders list would hide an employee's own customers or the
// reports would count one order twice.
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

// WHOSE WORK COUNTS, and the matching filter on orders. Phase 23 split this in two — the list
// of people, and the filter built from it — because the Customers page needs the plain list of
// ids: it asks the same question inside an aggregation, on a different collection.
//
// An order belongs to a team through `createdBy.id` — who took it — looked up NOW rather than
// copied onto the order when it was placed. That is deliberate, and it is the same argument
// Phase 19 makes about `User.manager`: a reporting line is a *current* fact. Move Ella to
// another team and her past orders move with her, because the question a manager asks is
// "how is my team doing", not "who used to report to me in March".
//
// `staff` is null for an admin, meaning "don't filter at all" — which is NOT the same as a list
// of every user in the shop, and is why every caller checks for null instead of building a
// filter out of 25 ids.
export async function scopedStaff(user) {
  const scope = scopeFor(user)
  if (scope === 'shop') return { scope, staff: null }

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

  return { scope, staff: [user, ...employees] }
}

// The same answer as a filter on ORDERS, ready to merge into any query on that collection.
//
// Returns { scope, staff, filter }:
//   staff  — the people whose work counts, or null for "the whole shop"
//   filter — the MongoDB filter ({} for the whole shop, so it can always be spread in)
export async function scopedOrders(user) {
  const { scope, staff } = await scopedStaff(user)
  if (!staff) return { scope, staff: null, filter: {} }
  return { scope, staff, filter: { 'createdBy.id': { $in: staff.map((person) => person._id) } } }
}

// ...and the same answer as a plain list of ids, which is what an aggregation stage needs
// ($in can't take a Mongoose document). null still means "the whole shop".
export async function scopedStaffIds(user) {
  const { scope, staff } = await scopedStaff(user)
  return { scope, ids: staff && staff.map((person) => person._id) }
}

// ----- "Whose business is this order?" (Phase 24) -----
// Wider than `scopedOrders` on purpose — see the note at the top of this file. Two ways an
// order can be yours:
//
//   a) you (or your team) took it;
//   b) it belongs to a customer you (or your team) look after (Phase 23's `owner`).
//
// (b) is one extra question to the database — the emails of the customers in your scope — and
// a shop has tens of staff with hundreds of customers, not millions, so one `$in` is the honest
// shape for it. An admin needs neither question: nothing is filtered.
export async function scopedBusiness(user) {
  const { scope, staff } = await scopedStaff(user)
  if (!staff) return { scope, filter: {} }

  const ids = staff.map((person) => person._id)
  const mine = await Customer.distinct('email', { owner: { $in: ids } })

  return {
    scope,
    // $or, not two fields: "mine OR my customer's". It is returned as a ONE-KEY object so a
    // caller can merge it into a filter that already has an `$or` of its own (the Orders list
    // searches with one) — see how listOrders collects conditions into `$and`.
    filter: { $or: [{ 'createdBy.id': { $in: ids } }, ...(mine.length ? [{ 'customer.email': { $in: mine } }] : [])] },
  }
}

// ----- "Whose numbers am I looking at?" (Phase 24) -----
// The dashboard and the reports can be narrowed to ONE person with `?person=<id>`, and this is
// the one place that decides whether you may:
//
//   an EMPLOYEE  — their own world is one person already, so a `person` they send is simply
//                   ignored. Not a refusal: there is nothing to refuse, and answering 403 to
//                   "show me my own numbers" would be a lie about what happened.
//   a MANAGER    — themselves or somebody on their team. Anybody else is a **404**, not a 403:
//                   "is there a user with this id?" is not a question another team may ask.
//   an ADMIN     — anybody who exists.
//
// Returns { scope, staff, person, filter }:
//   scope  — still the ASKER's own scope ('own' | 'team' | 'shop'), because that is what the
//            screen's wording is built from; narrowing doesn't make an admin an employee.
//   person — { id, name } when these numbers are about one person, else null.
export async function resolvePerson(actor, personId) {
  const { scope, staff } = await scopedStaff(actor)
  const filterFor = (people) => (people ? { 'createdBy.id': { $in: people.map((p) => p._id) } } : {})

  // An employee: one person, themselves, whatever was asked for.
  if (scope === 'own') {
    return { scope, staff, person: { id: actor._id, name: actor.name }, filter: filterFor(staff) }
  }
  if (!personId) return { scope, staff, person: null, filter: filterFor(staff) }

  const person = await User.findById(personId).select('name role manager isActive')
  const outOfReach = !person || (staff && !staff.some((member) => member._id.equals(person._id)))
  if (outOfReach) throw new HttpError(404, 'Person not found')

  return {
    scope,
    staff: [person],
    person: { id: person._id, name: person.name },
    filter: { 'createdBy.id': person._id },
  }
}
