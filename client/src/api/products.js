import { apiFetch, toQueryString } from './client'

// Talks to our server's /products endpoints (see server/API.md, section 7).
// Prices are in whole cents: priceCents 2499 = $24.99 (see utils/money.js).

// One page of products → { items, total, page, pages, limit }
// params: { search, category, archived: 'false' | 'true' | 'all', sort, order, page, limit }
export function getProducts(params) {
  return apiFetch(`/products${toQueryString(params)}`)
}

// Every category in use, A→Z
export async function getProductCategories() {
  const data = await apiFetch('/products/categories')
  return data.categories
}

// fields: { name, sku, category, priceCents, stock } → the new product
export async function createProduct(fields) {
  const data = await apiFetch('/products', { method: 'POST', body: fields })
  return data.product
}

// Send only what changed (isActive: false = archive) → the saved product
export async function updateProduct(id, changes) {
  const data = await apiFetch(`/products/${id}`, { method: 'PATCH', body: changes })
  return data.product
}
