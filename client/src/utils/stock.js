// Small helpers for stock and stock movements (server/API.md, section 7).

// "Running low" = at or below the product's OWN reorder level (out of stock included).
// The same rule as the server's Products filter and the Dashboard.
export const isRunningLow = (product) => product.stock <= product.reorderLevel

// Each movement's reason, in words — the first four are the ones a person picks in "Adjust stock",
// the last three are written by the server itself
export const stockReasonLabels = {
  received: 'Delivery received',
  damaged: 'Damaged',
  lost: 'Lost or stolen',
  count: 'Shelf count',
  initial: 'Starting stock',
  sold: 'Sold',
  cancelled: 'Order cancelled',
  returned: 'Returned by customer',
}

// What the stock WILL be after an adjustment — for the live "42 → 54" preview.
// (The server does the real change; this only mirrors its rules so you can see it before saving.)
export function stockAfterAdjust(stock, reason, quantity) {
  if (reason === 'received') return stock + quantity // a delivery adds
  if (reason === 'count') return quantity // a count REPLACES the number
  return stock - quantity // damaged / lost remove
}

// +12 / −2 / 0 — with a real minus sign (−), which lines up better than a hyphen (-)
export function formatChange(change) {
  if (change > 0) return `+${change}`
  if (change < 0) return `−${Math.abs(change)}`
  return '0'
}
