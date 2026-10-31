import { apiFetch, toQueryString } from './client'

// Talks to our server's /products endpoints (see server/API.md, section 7).
// Prices are in whole cents: priceCents 2499 = $24.99 (see utils/money.js).

// One page of products → { items, total, page, pages, limit }
// params: { search, category, archived: 'false' | 'true' | 'all', stock: '' | 'low' | 'out', sort, order, page, limit }
export function getProducts(params) {
  return apiFetch(`/products${toQueryString(params)}`)
}

// Every category in use, A→Z
export async function getProductCategories() {
  const data = await apiFetch('/products/categories')
  return data.categories
}

// fields: { name, sku, category, priceCents, stock (the starting stock), reorderLevel } → the new product
export async function createProduct(fields) {
  const data = await apiFetch('/products', { method: 'POST', body: fields })
  return data.product
}

// Send only what changed (isActive: false = archive) → the saved product.
// Not the stock: that only changes with a reason (adjustStock below).
export async function updateProduct(id, changes) {
  const data = await apiFetch(`/products/${id}`, { method: 'PATCH', body: changes })
  return data.product
}

// Change the stock WITH A REASON → the product with its new stock
// fields: { reason: 'received' | 'damaged' | 'lost' | 'count', quantity, note? }
export async function adjustStock(id, fields) {
  const data = await apiFetch(`/products/${id}/adjust-stock`, { method: 'POST', body: fields })
  return data.product
}

// One page of a product's stock movements, newest first → { items, total, page, pages, limit }
// params: { productId, page, limit } (one object, so it works with usePagedList)
export function getStockHistory({ productId, ...params }) {
  return apiFetch(`/products/${productId}/stock-history${toQueryString(params)}`)
}
