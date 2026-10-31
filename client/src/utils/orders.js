// Small helpers for the extra details an order carries (server/API.md, section 8).

// How the money arrived, in words. The keys are exactly the server's PAYMENT_METHODS
// (models/Order.js) — the one list both sides agree on.
export const paymentMethodLabels = {
  cash: 'Cash',
  card: 'Card',
  bank_transfer: 'Bank transfer',
  online: 'Online payment',
}

// An empty address for a new form: all five parts, so React inputs always have a value
export const emptyAddress = { line1: '', line2: '', city: '', postcode: '', country: '' }

// Was anything filled in at all? A sale at the counter has no address.
export const hasAddress = (address) => Object.values(address ?? {}).some(Boolean)

// The parts that were filled in, as lines for the screen:
//   { line1: '12 Main St', city: 'Bristol', postcode: 'BS1 4ST' } → ['12 Main St', 'Bristol BS1 4ST']
// City and postcode share a line, the way an envelope is written.
export function addressLines(address) {
  if (!address) return []
  const cityLine = [address.city, address.postcode].filter(Boolean).join(' ')
  return [address.line1, address.line2, cityLine, address.country].filter(Boolean)
}

// ----- Returns and refunds -----
// Why something came back. The keys are exactly the server's RETURN_REASONS (models/Order.js);
// the wording lives here, like the stock reasons.
export const returnReasonLabels = {
  damaged: 'Arrived damaged',
  wrong_item: 'Wrong item',
  not_needed: 'No longer needed',
  other: 'Other reason',
}

// Did anything come back? The server works this out (`returnState`), we only name it.
export const returnStateLabels = { partial: 'Partly returned', full: 'Returned' }

// How many of one order line may still come back (the same subtraction the server does)
export const returnableQuantity = (item) => item.quantity - (item.returnedQuantity ?? 0)

// What the customer really paid in the end: the total minus everything refunded
export const netPaidCents = (order) => order.totalCents - order.refundedCents
