import mongoose from 'mongoose'
import { toJSON } from './toJSON.js'

// The activity log: one entry per change made through the API — who did what, to what, and when.
// Like the visitor book at a front desk: the server writes in it, nobody edits or tears out a page.
// (API.md, section 11. Entries are written by utils/activity.js.)

// Every kind of entry, and the area of the app it belongs to.
// This list is the ONE place both are defined: logActivity() looks the area up here,
// so an entry can never end up in the wrong area.
export const ACTION_AREAS = {
  'user.created': 'users',
  'user.updated': 'users',
  'user.manager_changed': 'users', // moved to another manager's team (Phase 19)
  'user.password_reset': 'users',
  'user.deleted': 'users',
  'product.created': 'products',
  'product.updated': 'products',
  'product.stock_adjusted': 'products',
  'order.created': 'orders',
  'order.status_changed': 'orders',
  'order.updated': 'orders',
  'order.returned': 'orders',
  // A customer RECORD (Phase 20). Nothing here is written when an order is placed: an order
  // carries its own copy of the customer, and the order entry already says who it was for.
  'customer.created': 'customers',
  'customer.updated': 'customers',
  'customer.stage_changed': 'customers',
  'customer.assigned': 'customers',
  'customer.deleted': 'customers',
  'account.signed_in': 'account',
  'account.password_changed': 'account',
  'account.profile_updated': 'account',
  // A weekly report (Phase 25) — the WORDS somebody wrote about a week, not its numbers.
  // `target.label` is the week key ('2026-W44'), because the entry already says who wrote it.
  'weekly_report.submitted': 'reports',
  'weekly_report.updated': 'reports',
  'weekly_report.reviewed': 'reports',
  'settings.updated': 'settings',
  'discount.created': 'discounts',
  'discount.updated': 'discounts',
  // Connecting an external website (Phase 26). Only the things a PERSON does to an
  // integration are here — the deliveries themselves have nowhere to put an actor, because
  // nobody is logged in when a machine posts a lead at us, so they go in their own log
  // (models/IntegrationEvent.js). `target.label` is the integration's name.
  'integration.created': 'integrations',
  'integration.updated': 'integrations',
  'integration.secret_regenerated': 'integrations',
  'integration.deleted': 'integrations',
}
export const AREAS = [...new Set(Object.values(ACTION_AREAS))] // ['users', 'products', 'orders', 'customers', 'account', 'reports', 'settings', 'discounts', 'integrations']

const activitySchema = new mongoose.Schema(
  {
    area: { type: String, enum: AREAS, required: true },
    action: { type: String, enum: Object.keys(ACTION_AREAS), required: true },

    // Who did it, and to what — COPIES of the names at that moment (like on orders), so the entry
    // still reads "Max Manager edited Wireless Mouse" after Max's account is deleted.
    actor: {
      id: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
      name: { type: String, required: true },
    },
    target: {
      id: { type: mongoose.Schema.Types.ObjectId, required: true },
      label: { type: String, required: true }, // a user's, product's or customer's name, or an order number
    },

    // Only the fields that really changed: [{ field: 'priceCents', from: 2499, to: 1999 }].
    // "Mixed" = any type (text, number, true/false), because different fields hold different things.
    changes: [
      new mongoose.Schema(
        { field: { type: String, required: true }, from: mongoose.Schema.Types.Mixed, to: mongoose.Schema.Types.Mixed },
        { _id: false },
      ),
    ],
  },
  {
    // Entries are never edited, so only createdAt (no updatedAt)
    timestamps: { createdAt: true, updatedAt: false },
    toJSON: toJSON(),
  },
)

// The page always lists newest first — overall, or within one area
activitySchema.index({ createdAt: -1 })
activitySchema.index({ area: 1, createdAt: -1 })

const Activity = mongoose.model('Activity', activitySchema)

export default Activity
