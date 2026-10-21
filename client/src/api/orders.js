import { apiFetch, toQueryString } from './client'

// Talks to our server's /orders endpoints (see server/API.md, section 8).
// Each order includes `nextStatuses`: the statuses it may move to now (the server decides).

// One page of orders → { items, total, page, pages, limit }
// params: { search, customerEmail (exact), status, from: 'YYYY-MM-DD', to: 'YYYY-MM-DD', sort, order, page, limit }
export function getOrders(params) {
  return apiFetch(`/orders${toQueryString(params)}`)
}

// { customer: { name, email, phone }, items: [{ productId, quantity }] } → the new order.
// No prices are sent: the server looks them up itself.
export async function createOrder(fields) {
  const data = await apiFetch('/orders', { method: 'POST', body: fields })
  return data.order
}

// 'paid' | 'shipped' | 'delivered' | 'cancelled' → the updated order
export async function updateOrderStatus(id, status) {
  const data = await apiFetch(`/orders/${id}/status`, { method: 'PATCH', body: { status } })
  return data.order
}
