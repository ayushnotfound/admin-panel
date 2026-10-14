// Money travels and is stored in whole CENTS (2499 = $24.99), because computers can't store
// 0.1 exactly (0.1 + 0.2 = 0.30000000000000004) but whole numbers are always exact.
// These helpers convert at the edges: cents → text for showing, text → cents for saving.

const dollars = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' })

// 2499 → "$24.99"
export const formatMoney = (cents) => dollars.format(cents / 100)

// What someone typed in a price box → cents, or null if it isn't a valid amount.
//   "24.99" → 2499    "$1,250" → 125000    "abc" / "1.999" → null
export function toCents(text) {
  const cleaned = String(text).replace(/[$,\s]/g, '')
  if (!/^\d+(\.\d{1,2})?$/.test(cleaned)) return null
  // Math.round fixes tiny float errors: 19.99 * 100 = 1998.9999999999998 → 1999
  return Math.round(Number(cleaned) * 100)
}

// 2499 → "24.99", for filling a price box when editing
export const centsToInput = (cents) => (cents / 100).toFixed(2)
