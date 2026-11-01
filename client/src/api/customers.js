import { apiFetch, toQueryString } from './client'

// Talks to our server's /customers endpoints (see server/API.md, section 10).
//
// A customer is two halves put together by the server:
//   * the ORDERS half, added up from their orders — one customer per email address. Nobody
//     types these in, and there is no id: the EMAIL is what identifies a customer.
//   * the RECORD half (`record`, or null) — the details somebody wrote down: company, address,
//     how we met them, notes. A record HAS an id, and that id is what the writing calls below
//     need. A record with no orders yet is what the app calls a lead (`status: 'lead'`).

// One page of customers → { items, total, page, pages, limit, ordersWithoutEmail }
// Each item: { email, name, phone, status, orderCount, spentCents, firstOrderAt, lastOrderAt, record }
// params: { search, email (exact), status: '' | 'lead' | 'customer', sort, order, page, limit }
export function getCustomers(params) {
  return apiFetch(`/customers${toQueryString(params)}`)
}

// Write a new record down → the record.
// fields: { name, email, phone?, company?, source?, notes?, address? }
// Until an order with that email exists they are a lead, which is not a field — the server
// works it out from the orders every time it builds the list.
export async function createCustomer(fields) {
  const data = await apiFetch('/customers', { method: 'POST', body: fields })
  return data.customer
}

// Send only what changes → the saved record. `address` is replaced as a whole (all five parts
// together), and the EMAIL can't be changed: it's the only thing joining the record to their
// orders, so changing it would quietly cut it loose from them.
export async function updateCustomer(id, changes) {
  const data = await apiFetch(`/customers/${id}`, { method: 'PATCH', body: changes })
  return data.customer
}

// Remove the record. The orders are untouched: somebody who has bought something stays on the
// page, worked out from their orders again. A lead has no orders, so their row does disappear.
export function deleteCustomer(id) {
  return apiFetch(`/customers/${id}`, { method: 'DELETE' })
}
