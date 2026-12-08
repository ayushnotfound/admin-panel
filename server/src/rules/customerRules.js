import Order from '../models/Order.js'
import User from '../models/User.js'
import Customer from '../models/Customer.js'
import { HttpError } from '../utils/HttpError.js'
import { findByIdOr404 } from '../utils/findByIdOr404.js'
import { scopedStaffIds } from '../utils/scope.js'

// The safety rules for customer records (API.md, section 10, Phase 23).
//
// Two questions live here, and they are deliberately apart from the controller: the controller
// knows how to read and write a record, these functions know whose record it is.
//
//   1. Is this customer in my world at all?        → customerInScope / findCustomerInScope
//   2. May I hand them to this particular person?  → resolveOwner
//
// Same shape as rules/userRules.js — every function either returns quietly or throws a readable
// HttpError, and none of them touch the database beyond looking things up.

// ----- 1. Is this customer mine to look at? -----
//
// A customer has two halves (the record, and the pile of orders with that email), so there are
// two ways they can be yours, and EITHER is enough:
//
//   a) you own the record — you, or anybody in your scope, is the `owner`;
//   b) your scope took one of their orders.
//
// (b) is the half that is easy to forget and painful to leave out. Somebody who walks in, gives
// an email and buys something has no record at all, so nobody owns them — and without (b) they
// would vanish from the page of the very person who just served them.
//
// `ids` is what scopedStaffIds answers: a list of user ids, or **null** meaning "the whole
// shop", which is an admin and needs no check.
export async function customerInScope(customer, ids) {
  if (!ids) return true

  // Do I own them? `owner` may be missing on a record written before Phase 23 (see the model),
  // in which case this half simply doesn't apply and (b) decides.
  if (customer.owner && ids.some((id) => id.equals(customer.owner))) return true

  // Did my scope serve them? `exists` stops at the first match — we only need yes or no, and
  // the `customer.email` index makes it a cheap question.
  const served = await Order.exists({ 'customer.email': customer.email, 'createdBy.id': { $in: ids } })
  return Boolean(served)
}

// Load one record, or 404 — and 404 for one that exists but isn't in my scope, with the SAME
// message as a record that doesn't exist at all.
//
// That sameness is the point, and it is the rule the chat already follows (API.md, section 16):
// a 403 would confirm "there is a customer with this id, you just can't see them", and which
// customers another team is working is not a question this app answers. An id guessed by
// another team's employee must look exactly like an id that was never real.
export async function findCustomerInScope(user, id) {
  const customer = await findByIdOr404(Customer, id, 'Customer')
  const { ids } = await scopedStaffIds(user)
  if (!(await customerInScope(customer, ids))) throw new HttpError(404, 'Customer not found')
  return customer
}

// ----- 2. May I hand them to this person? -----
//
// `assign_customers` says you may hand customers over at all; this says to whom. An admin is
// organising the whole shop, so anybody active will do. A manager runs one team, so the list is
// their own employees plus themselves — exactly the same reach `ensureCanManage` gives them over
// users, and the same reason: a manager may run their team, they may not reorganise the shop.
//
// All three refusals are a 400 on the `ownerId` FIELD rather than a 403, because they are bad
// data rather than a permission problem — the browser offered a drop-down, and the value in it
// turned out to be wrong. (resolveManager in rules/userRules.js does the same.)
export async function resolveOwner(actor, ownerId) {
  const fieldError = (message) => new HttpError(400, 'Check the highlighted fields', { errors: { ownerId: message } })

  const owner = await User.findById(ownerId)
  if (!owner || !owner.isActive) throw fieldError("That person isn't an active member of staff")

  if (actor.role !== 'admin') {
    const isMe = String(owner._id) === String(actor._id)
    const isMine = String(owner.manager ?? '') === String(actor._id)
    if (!isMe && !isMine) throw fieldError("That person isn't on your team")
  }

  return owner
}
