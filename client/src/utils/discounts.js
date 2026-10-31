import { formatMoney, formatRate } from './money'

// Small helpers for discount codes (server/API.md, section 14).

export const discountTypeLabels = { percent: 'Percentage', fixed: 'Fixed amount' }

// What a code takes off, in words. `value` means basis points for 'percent' and cents
// for 'fixed', so one function keeps that rule in one place:
//   { type: 'percent', value: 1000 } → "10% off"
//   { type: 'fixed', value: 500 }    → "$5.00 off"
export const describeDiscount = ({ type, value }) =>
  type === 'percent' ? `${formatRate(value)} off` : `${formatMoney(value)} off`

// Why a code can't be used right now — or null when it's fine.
// The server has the final word (models/Discount.js has the same list); this is only so the
// list page can show "Expired" or "Used up" next to each row.
export function discountState(discount, now = new Date()) {
  if (!discount.isActive) return 'Switched off'
  if (discount.startsAt && now < new Date(discount.startsAt)) return 'Not started'
  if (discount.endsAt && now > new Date(discount.endsAt)) return 'Expired'
  if (discount.maxUses > 0 && discount.usedCount >= discount.maxUses) return 'Used up'
  return null // usable
}

// "12 of 50" / "12" when there's no limit
export const describeUses = ({ usedCount, maxUses }) => (maxUses > 0 ? `${usedCount} of ${maxUses}` : String(usedCount))
