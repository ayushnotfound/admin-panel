import { apiFetch, toQueryString } from './client'

// Talks to our server's /discounts endpoints (see server/API.md, section 14).
//
// A code's `value` means something different per type:
//   percent → basis points (1000 = 10%)
//   fixed   → cents (500 = $5.00 off)

// One page of codes → { items, total, page, pages, limit }
// params: { search, status: '' | 'active' | 'off', sort, order, page, limit }
export function getDiscounts(params) {
  return apiFetch(`/discounts${toQueryString(params)}`)
}

// { code, description, type, value, minSubtotalCents, startsAt, endsAt, maxUses, isActive } → the new code
export async function createDiscount(fields) {
  const data = await apiFetch('/discounts', { method: 'POST', body: fields })
  return data.discount
}

// Send only what changes → the updated code. The code itself can't be renamed:
// old orders name it, so switch it off and make a new one instead.
export async function updateDiscount(id, fields) {
  const data = await apiFetch(`/discounts/${id}`, { method: 'PATCH', body: fields })
  return data.discount
}

// "Would this code work on an order of this much?" → { discount, discountCents }.
// It only asks: nothing is used up until the order is really created (and the server
// checks again then, with the same rules).
export function checkDiscount(code, subtotalCents) {
  return apiFetch('/discounts/check', { method: 'POST', body: { code, subtotalCents } })
}
