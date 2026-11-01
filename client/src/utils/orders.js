// Small helpers for the extra details an order carries (server/API.md, section 8).

// How the money arrived, in words. The keys are exactly the server's PAYMENT_METHODS
// (models/Order.js) — the one list both sides agree on.
export const paymentMethodLabels = {
  cash: 'Cash',
  card: 'Card',
  bank_transfer: 'Bank transfer',
  online: 'Online payment',
}

// The address helpers (emptyAddress, hasAddress, addressLines) moved to utils/address.js in
// Phase 20: a customer record carries the very same five parts, so the shape belongs to
// neither of the two on its own.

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
