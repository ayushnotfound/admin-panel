import { apiFetch, toQueryString } from './client'

// Talks to our server's /orders endpoints (see server/API.md, section 8).
// Each order includes `nextStatuses`: the statuses it may move to now (the server decides).

// One page of orders → { items, total, page, pages, limit }
// params: { search, customerEmail (exact), status, from: 'YYYY-MM-DD', to: 'YYYY-MM-DD', sort, order, page, limit }
export function getOrders(params) {
  return apiFetch(`/orders${toQueryString(params)}`)
}

// One order on its own → the order (used by the invoice page, which is opened by URL)
export async function getOrder(id) {
  const data = await apiFetch(`/orders/${id}`)
  return data.order
}

// { customer: { name, email, phone }, items: [{ productId, quantity }], shippingAddress?,
//   paymentMethod?, notes? } → the new order.
// No prices are sent: the server looks them up itself.
export async function createOrder(fields) {
  const data = await apiFetch('/orders', { method: 'POST', body: fields })
  return data.order
}

// The paperwork around an order: { shippingAddress?, paymentMethod?, trackingNumber?, carrier?, notes? }
// → the updated order. Never the items or the total: those are the receipt.
// Sending `shippingAddress` REPLACES the whole address, so send all five parts.
export async function updateOrder(id, fields) {
  const data = await apiFetch(`/orders/${id}`, { method: 'PATCH', body: fields })
  return data.order
}

// 'paid' | 'shipped' | 'delivered' | 'cancelled' → the updated order
export async function updateOrderStatus(id, status) {
  const data = await apiFetch(`/orders/${id}/status`, { method: 'PATCH', body: { status } })
  return data.order
}

// Book a return: { items: [{ productId, quantity }], reason, note?, restock } → the updated order.
// Only a delivered order can have one, and the server works the refund out from the order's
// own prices — the browser never sends an amount.
export async function createReturn(id, fields) {
  const data = await apiFetch(`/orders/${id}/returns`, { method: 'POST', body: fields })
  return data.order
}
