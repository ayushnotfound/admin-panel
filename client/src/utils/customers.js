// Wording for customers and leads (server/API.md, section 10).
//
// The same split as the stock reasons and the return reasons: the SERVER owns the lists
// (CUSTOMER_SOURCES in server/src/models/Customer.js, and `status`, which it works out from the
// orders), and the words people read live only here. That way rewording a label never means
// touching a database field, and the database never holds a sentence.

// How we first met somebody
export const customerSourceLabels = {
  walk_in: 'Walked in',
  referral: 'Referral',
  website: 'Website',
  phone: 'Phoned',
  other: 'Other',
}

// Customer = has ordered at least once. Lead = written down, hasn't bought anything yet.
export const customerStatusLabels = { customer: 'Customer', lead: 'Lead' }

// How far a lead has got (Phase 23). In the order they happen, which is the order the
// drop-downs show them in.
export const customerStageLabels = {
  new: 'New',
  contacted: 'Contacted',
  interested: 'Interested',
  won: 'Won',
  lost: 'Lost',
}

// The four a person can actually CHOOSE. `won` is missing on purpose: it is what having an order
// means, not something anybody ticks, and the server refuses it (API.md, section 10). Keeping
// the two lists apart here is what stops a dropdown from offering a value that always fails.
export const choosableStages = Object.keys(customerStageLabels).filter((stage) => stage !== 'won')

// The one-line summary under a customer's name on the list and in the pop-up:
//   "Customer · 7 orders" / "Lead · Referral" / "Customer · 1 order · Blake Joinery"
export function describeCustomer(customer) {
  const parts = [customerStatusLabels[customer.status] ?? customer.status]

  if (customer.orderCount > 0) {
    parts.push(`${customer.orderCount} ${customer.orderCount === 1 ? 'order' : 'orders'}`)
  } else if (customer.record) {
    // A lead has no orders to describe, so say how far they have got and how we met them
    parts.push(customerStageLabels[customer.stage] ?? customer.stage)
    parts.push(customerSourceLabels[customer.record.source] ?? customer.record.source)
  }

  if (customer.record?.company) parts.push(customer.record.company)
  return parts.join(' · ')
}
