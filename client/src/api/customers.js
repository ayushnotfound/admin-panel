import { apiFetch, toQueryString } from './client'

// Talks to our server's /customers endpoint (see server/API.md, section 10).
// There's no customers table on the server: a customer = all orders with the same email,
// added up. So a customer has no id — the email is what identifies them.

// One page of customers → { items, total, page, pages, limit, ordersWithoutEmail }
// Each item: { email, name, phone, orderCount, spentCents, firstOrderAt, lastOrderAt }
// params: { search, email (exact), sort, order, page, limit }
export function getCustomers(params) {
  return apiFetch(`/customers${toQueryString(params)}`)
}
