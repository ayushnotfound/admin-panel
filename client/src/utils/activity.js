import { formatMoney, formatRate } from './money'
import { customerSourceLabels, customerStageLabels } from './customers'
import { integrationPlatformLabels, authModeLabels, assignmentModeLabels, duplicatePolicyLabels } from './integrations'

// Turns an activity log entry into words for people. The server stores DATA
// ({ action: 'product.updated', changes: [{ field: 'priceCents', from: 2499, to: 1999 }] }),
// and the wording lives here, in one place:
//
//   describeActivity(entry) → { text: 'edited product Wireless Mouse', details: ['price: $24.99 → $19.99'] }
//
// `text` leaves out WHO did it — the Activity page shows the person in its own column.

// Field names → the words people use
const fieldNames = {
  name: 'name',
  email: 'email',
  phone: 'phone',
  role: 'role',
  manager: 'manager', // Phase 19 (the from/to are names, not ids)
  isActive: 'status',
  sku: 'SKU',
  category: 'category',
  priceCents: 'price',
  stock: 'stock',
  reorderLevel: 'reorder level',
  note: 'note',
  customer: 'customer',
  totalCents: 'total',
  status: 'status',
  // The paperwork around an order (Phase 14)
  shippingAddress: 'shipping address',
  paymentMethod: 'payment',
  trackingNumber: 'tracking number',
  carrier: 'carrier',
  notes: 'note',
  // The shop's own details (Settings)
  storeName: 'shop name',
  storeAddress: 'shop address',
  storeEmail: 'shop email',
  storePhone: 'shop phone',
  invoiceFooter: 'invoice footer',
  // Returns (Phase 15)
  refundedCents: 'refunded',
  returnedCount: 'items returned',
  reason: 'reason',
  restocked: 'back on the shelf',
  // Customer records (Phase 20), owners and stages (Phase 23)
  company: 'company',
  source: 'how we met them',
  address: 'address',
  stage: 'stage',
  owner: 'owner',
  // Discounts and tax (Phase 17)
  type: 'kind',
  value: 'value',
  minSubtotalCents: 'minimum order',
  maxUses: 'maximum uses',
  startsAt: 'starts',
  endsAt: 'ends',
  discount: 'discount code',
  taxRateBasisPoints: 'tax rate',
  taxLabel: 'tax name',
  // Connected websites and apps (Phase 26)
  platform: 'platform',
  authMode: 'authentication',
  assignmentMode: 'who picks it up',
  onDuplicate: 'duplicates',
  mapping: 'mapped fields',
}

// One value as text: money as dollars, true/false as words, nothing as "(none)"
function formatValue(area, field, value) {
  if (value === null || value === undefined || value === '') return '(none)'
  if (field.endsWith('Cents')) return formatMoney(value)
  if (field === 'restocked') return value ? 'yes' : 'no' // true/false reads badly here
  if (field === 'taxRateBasisPoints') return formatRate(value) // 2000 → "20%"
  // `source` holds the server's own value ('walk_in'); customerSourceLabels owns the wording
  if (field === 'source') return customerSourceLabels[value] ?? value
  if (field === 'stage') return customerStageLabels[value] ?? value
  // Integrations (Phase 26) — the same split one more time: the server stores 'round_robin',
  // and utils/integrations.js owns what that is called on screen.
  if (field === 'platform') return integrationPlatformLabels[value] ?? value
  if (field === 'authMode') return authModeLabels[value] ?? value
  if (field === 'assignmentMode') return assignmentModeLabels[value] ?? value
  if (field === 'onDuplicate') return duplicatePolicyLabels[value] ?? value
  // `mapping` is logged as a COUNT rather than as the table itself: "mapped fields: 3 → 4" is
  // what somebody reading the log wants, and the whole table would bury every other entry.
  if (field === 'mapping') return `${value} field${value === 1 ? '' : 's'}`
  // A date field holds a full timestamp; only the day is interesting here
  if (field === 'startsAt' || field === 'endsAt') return new Date(value).toLocaleDateString()
  if (field === 'isActive') {
    // An inactive user is "deactivated"; an inactive product is "archived"
    if (area === 'products') return value ? 'available' : 'archived'
    // A switched-off integration isn't "deactivated staff", it is a letterbox nailed shut
    if (area === 'integrations') return value ? 'on' : 'switched off'
    return value ? 'active' : 'deactivated'
  }
  return String(value)
}

// "price: $24.99 → $19.99" — or, for something new (from: null), just "price: $24.99"
function describeChange(area, { field, from, to }) {
  const name = fieldNames[field] ?? field
  if (from === null) return `${name}: ${formatValue(area, field, to)}`
  return `${name}: ${formatValue(area, field, from)} → ${formatValue(area, field, to)}`
}

// "received 12 × Wireless Mouse", "counted Wireless Mouse: 52 on the shelf"...
// The entry's changes are [stock from → to, reason, note?] (server: utils/stockMovements.js).
// The reason goes into the sentence, so the details only show the stock and the note.
function describeStockAdjusted(target, changes) {
  const find = (field) => changes.find((change) => change.field === field)
  const stock = find('stock')
  const reason = find('reason')?.to
  const details = changes.filter((change) => change.field !== 'reason').map((change) => describeChange('products', change))
  const amount = stock ? Math.abs(stock.to - stock.from) : '?'

  switch (reason) {
    case 'received':
      return { text: `received ${amount} × ${target.label}`, details }
    case 'damaged':
      return { text: `wrote off ${amount} × ${target.label} as damaged`, details }
    case 'lost':
      return { text: `wrote off ${amount} × ${target.label} as lost`, details }
    case 'count':
      return { text: `counted ${target.label}: ${stock?.to} on the shelf`, details }
    default:
      return { text: `adjusted the stock of ${target.label}`, details }
  }
}

// "refunded $25.00 on ORD-01584 (no longer needed)" — the entry's changes are
// [refundedCents from → to, returnedCount from → to, reason, restocked, note?]
// (server: controllers/ordersController.js). The amount of THIS return is the difference.
function describeReturn(target, changes) {
  const find = (field) => changes.find((change) => change.field === field)
  const refunded = find('refundedCents')
  const amount = refunded ? refunded.to - refunded.from : null
  const reasonWords = {
    damaged: 'arrived damaged',
    wrong_item: 'wrong item',
    not_needed: 'no longer needed',
    other: 'other reason',
  }
  const reason = reasonWords[find('reason')?.to] ?? find('reason')?.to

  return {
    text: `refunded ${amount === null ? 'something' : formatMoney(amount)} on ${target.label}${reason ? ` (${reason})` : ''}`,
    // The running totals are already in the sentence, so the details only add the rest
    details: changes
      .filter((change) => !['refundedCents', 'reason'].includes(change.field))
      .map((change) => describeChange('orders', change)),
  }
}

export function describeActivity({ area, action, target, changes }) {
  const details = changes.map((change) => describeChange(area, change))
  // Only one change, and it's the on/off switch? Then a single verb says it best ("archived X")
  const onlyActiveChange = changes.length === 1 && changes[0].field === 'isActive' ? changes[0] : null

  switch (action) {
    case 'user.created':
      return { text: `added user ${target.label}`, details }
    case 'user.updated':
      if (onlyActiveChange) return { text: `${onlyActiveChange.to ? 'reactivated' : 'deactivated'} ${target.label}`, details: [] }
      return { text: `edited user ${target.label}`, details }
    // Phase 19: the two managers are in `changes` as NAMES, so the sentence can read the way
    // somebody would say it out loud — "moved Ella Employee from Max Manager to Priya Patel".
    case 'user.manager_changed': {
      const move = changes.find((change) => change.field === 'manager')
      if (!move) return { text: `changed the manager of ${target.label}`, details: [] }
      if (!move.from) return { text: `put ${target.label} on ${move.to}'s team`, details: [] }
      if (!move.to) return { text: `took ${target.label} off ${move.from}'s team`, details: [] }
      return { text: `moved ${target.label} from ${move.from} to ${move.to}`, details: [] }
    }
    case 'user.password_reset':
      return { text: `reset the password of ${target.label}`, details: [] }
    case 'user.deleted':
      return { text: `deleted user ${target.label}`, details: [] }

    case 'product.created':
      return { text: `added product ${target.label}`, details }
    case 'product.updated':
      if (onlyActiveChange) return { text: `${onlyActiveChange.to ? 'restored' : 'archived'} ${target.label}`, details: [] }
      return { text: `edited product ${target.label}`, details }
    case 'product.stock_adjusted':
      return describeStockAdjusted(target, changes)

    case 'order.created':
      return { text: `created order ${target.label}`, details }
    case 'order.updated':
      return { text: `updated the details of ${target.label}`, details }
    case 'order.returned':
      return describeReturn(target, changes)
    case 'order.status_changed': {
      const { from, to } = changes[0] ?? {}
      if (to === 'cancelled') return { text: `cancelled ${target.label}`, details: [] }
      return { text: `moved ${target.label} from ${from} to ${to}`, details: [] }
    }

    // Customer records (Phase 20). "record" is in every sentence on purpose: deleting a
    // record is not deleting a customer — their orders, and so the customer, stay.
    case 'customer.created':
      return { text: `added customer record for ${target.label}`, details }
    case 'customer.updated':
      return { text: `edited the record of ${target.label}`, details }
    case 'customer.deleted':
      return { text: `deleted the record of ${target.label}`, details: [] }

    // Phase 23. Both of these read as one sentence rather than as "a field changed", because
    // they are things that HAPPENED to a lead: somebody worked it, or somebody handed it on.
    case 'customer.stage_changed': {
      const { from, to } = changes[0] ?? {}
      const stage = (value) => customerStageLabels[value] ?? value
      return { text: `moved ${target.label} from ${stage(from)} to ${stage(to)}`, details: [] }
    }
    case 'customer.assigned': {
      const { from, to } = changes[0] ?? {}
      // The two NAMES come straight from the entry, so this still reads correctly years later,
      // after a rename or after somebody has left — the same as `user.manager_changed`.
      return {
        text: from ? `moved ${target.label} from ${from} to ${to}` : `gave ${target.label} to ${to}`,
        details: [],
      }
    }

    // A weekly report (Phase 25). `target.label` is the WEEK, and the entry already says who
    // the actor was — so "Ella Employee submitted her week 2026-W44" needs nothing looked up.
    case 'weekly_report.submitted':
      return { text: `submitted a weekly report for ${target.label}`, details: [] }
    case 'weekly_report.updated':
      return { text: `edited their weekly report for ${target.label}`, details }
    case 'weekly_report.reviewed': {
      // The author's NAME comes with the entry, like the two names on `customer.assigned`, so
      // this still reads correctly after that person has left.
      const author = changes[0]?.to
      return { text: author ? `reviewed ${author}'s report for ${target.label}` : `reviewed a report for ${target.label}`, details: [] }
    }

    // Connected websites and apps (Phase 26). The KEY never appears in any of these — not the
    // secret, not its length, not its first characters. The entry only says that one was made,
    // exactly as a password reset only says that it happened.
    case 'integration.created':
      return { text: `connected ${target.label}`, details }
    case 'integration.updated':
      if (onlyActiveChange) {
        return { text: `${onlyActiveChange.to ? 'switched on' : 'switched off'} the ${target.label} integration`, details: [] }
      }
      return { text: `edited the ${target.label} integration`, details }
    case 'integration.secret_regenerated':
      return { text: `generated a new key for ${target.label}`, details: [] }
    case 'integration.deleted':
      return { text: `removed the ${target.label} integration`, details: [] }

    case 'discount.created':
      return { text: `created discount code ${target.label}`, details }
    case 'discount.updated':
      if (onlyActiveChange) {
        return { text: `${onlyActiveChange.to ? 'switched on' : 'switched off'} code ${target.label}`, details: [] }
      }
      return { text: `edited discount code ${target.label}`, details }

    case 'settings.updated':
      return { text: 'changed the shop details', details }

    case 'account.signed_in':
      return { text: 'signed in', details: [] }
    case 'account.password_changed':
      return { text: 'changed their own password', details: [] }
    case 'account.profile_updated':
      return { text: 'updated their profile', details }

    // A kind of entry this version of the app doesn't know yet: show what we have, rather than nothing
    default:
      return { text: `${action} — ${target.label}`, details }
  }
}
