import { formatMoney } from './money'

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
  isActive: 'status',
  sku: 'SKU',
  category: 'category',
  priceCents: 'price',
  stock: 'stock',
  customer: 'customer',
  totalCents: 'total',
  status: 'status',
}

// One value as text: money as dollars, true/false as words, nothing as "(none)"
function formatValue(area, field, value) {
  if (value === null || value === undefined || value === '') return '(none)'
  if (field.endsWith('Cents')) return formatMoney(value)
  if (field === 'isActive') {
    // An inactive user is "deactivated"; an inactive product is "archived"
    if (area === 'products') return value ? 'available' : 'archived'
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
    case 'user.password_reset':
      return { text: `reset the password of ${target.label}`, details: [] }
    case 'user.deleted':
      return { text: `deleted user ${target.label}`, details: [] }

    case 'product.created':
      return { text: `added product ${target.label}`, details }
    case 'product.updated':
      if (onlyActiveChange) return { text: `${onlyActiveChange.to ? 'restored' : 'archived'} ${target.label}`, details: [] }
      return { text: `edited product ${target.label}`, details }

    case 'order.created':
      return { text: `created order ${target.label}`, details }
    case 'order.status_changed': {
      const { from, to } = changes[0] ?? {}
      if (to === 'cancelled') return { text: `cancelled ${target.label}`, details: [] }
      return { text: `moved ${target.label} from ${from} to ${to}`, details: [] }
    }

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
