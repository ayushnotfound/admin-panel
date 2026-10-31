import mongoose from 'mongoose'
import { toJSON } from './toJSON.js'

// A discount code the customer says at the till: "SAVE10", "WELCOME5".
// (API.md, section 14.)

// The two kinds of discount. `value` means something different for each — see below.
export const DISCOUNT_TYPES = ['percent', 'fixed']

const discountSchema = new mongoose.Schema(
  {
    // Stored in CAPITALS, so "save10" and "SAVE10" are the same code. `unique` is the final
    // guard against two of them, even if two admins save at the same moment.
    code: { type: String, required: true, unique: true, trim: true, uppercase: true, maxlength: 24 },

    // What the staff see in the list ("10% off everything, autumn campaign")
    description: { type: String, trim: true, maxlength: 120, default: '' },

    type: { type: String, enum: DISCOUNT_TYPES, required: true },

    // What `value` holds depends on `type`:
    //   percent → BASIS POINTS, hundredths of a percent: 1000 = 10%, 750 = 7.5%
    //   fixed   → CENTS: 500 = $5.00 off
    // Both are whole numbers, so there's never a fraction to round wrongly.
    value: { type: Number, required: true, min: 1, validate: Number.isInteger },

    // The code only works on an order of at least this much (0 = no minimum)
    minSubtotalCents: { type: Number, default: 0, min: 0, validate: Number.isInteger },

    // When it may be used. Either end may be empty: no start = "already running",
    // no end = "runs until someone switches it off".
    startsAt: { type: Date, default: null },
    endsAt: { type: Date, default: null },

    // How many times it may be used in total (0 = as often as you like), and how often it
    // has been. `usedCount` is only ever changed by the server, when an order claims the code.
    maxUses: { type: Number, default: 0, min: 0, validate: Number.isInteger },
    usedCount: { type: Number, default: 0, min: 0 },

    // false = switched off. Codes are never deleted, because old orders point at them.
    isActive: { type: Boolean, default: true },
  },
  { timestamps: true, toJSON: toJSON() },
)

// The list page: newest first, and searching by code
discountSchema.index({ createdAt: -1 })

const Discount = mongoose.model('Discount', discountSchema)

// ----- The one place that works out what a code takes off -----
// Used when an order is created AND by the "check this code" endpoint, so the preview in the
// New order form can never disagree with what the order ends up costing.
//
//   discountAmountCents({ type: 'percent', value: 1000 }, 4998) → 500   (10% of $49.98, rounded)
//   discountAmountCents({ type: 'fixed', value: 500 }, 300)     → 300   (never more than the order)
export function discountAmountCents(discount, subtotalCents) {
  const raw =
    discount.type === 'percent'
      ? // value is in basis points: 1000/10000 = 10%. Math.round because a tenth of a cent
        // doesn't exist, and the customer should never be charged a fraction.
        Math.round((subtotalCents * discount.value) / 10000)
      : discount.value
  // A $5 code on a $3 order makes it free, not −$2
  return Math.min(raw, subtotalCents)
}

// Why a code can't be used right now — or null when it's fine.
// One list of reasons, so the check endpoint and the order both answer the same thing.
export function discountProblem(discount, subtotalCents, now = new Date()) {
  if (!discount.isActive) return `Code ${discount.code} is no longer active`
  if (discount.startsAt && now < discount.startsAt) return `Code ${discount.code} isn't valid yet`
  if (discount.endsAt && now > discount.endsAt) return `Code ${discount.code} has expired`
  if (discount.maxUses > 0 && discount.usedCount >= discount.maxUses) return `Code ${discount.code} has been used up`
  if (subtotalCents < discount.minSubtotalCents) {
    return `Code ${discount.code} needs an order of at least ${(discount.minSubtotalCents / 100).toFixed(2)}`
  }
  return null
}

export default Discount
