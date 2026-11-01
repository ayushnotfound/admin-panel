import mongoose from 'mongoose'
import { ROLES, LEGACY_ROLES } from '../config/roles.js'
import { toJSON } from './toJSON.js'

// A "schema" describes what one document in the `users` collection looks like.
// MongoDB itself would accept anything; Mongoose checks these rules before saving.
const userSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true, maxlength: 80 },

    // unique → MongoDB builds an index that refuses a second user with the same email.
    // lowercase → "Ava@Demo.com" and "ava@demo.com" are the same person.
    email: { type: String, required: true, unique: true, trim: true, lowercase: true },

    // We NEVER store the password itself — only a bcrypt "hash" of it (see utils/passwords.js).
    // select: false → it's left out of every query unless asked for with .select('+passwordHash')
    passwordHash: { type: String, required: true, select: false },

    // The enum is about what the DATABASE may hold, which is not the same question as what
    // the app may hand out: LEGACY_ROLES keeps `viewer` readable and saveable for the
    // accounts that still have it (so an admin editing one doesn't hit a validation error),
    // while ROLES — what zod and the dropdowns use — no longer offers it.
    role: { type: String, enum: [...ROLES, ...LEGACY_ROLES], default: 'employee' },
    phone: { type: String, trim: true, maxlength: 30, default: '' },

    // Deactivated users can't log in, but stay in the database (their orders still point to them)
    isActive: { type: Boolean, default: true },

    // true = they got a temporary password from an admin and must pick their own first
    mustChangePassword: { type: Boolean, default: true },

    // Goes up by 1 on logout / password change. Refresh tokens remember the number they were
    // made with, so raising it cancels ALL older refresh tokens at once (see utils/tokens.js).
    tokenVersion: { type: Number, default: 0 },

    // ----- Who they report to (Phase 19) -----
    // admin → managers → employees. Only an EMPLOYEE has a manager; a manager reports to the
    // admin, and that is the one relationship in the shop that needs no field.
    //
    // A reference, not a copy of the name — which is the opposite of what orders and stock
    // movements do, on purpose. Those are receipts of something that happened, so a copied
    // name is exactly right: it must still read correctly years later. A reporting line is a
    // CURRENT fact, and a copy of it would quietly go stale the day the manager is renamed.
    //
    // Not `required`, because this field arrived in a database that already had employees in
    // it. The invariant ("an employee has exactly one active manager") is enforced where
    // users are created and edited — rules/userRules.js — and an existing database is brought
    // up to it by `npm run migrate -w server -- assign-managers`.
    manager: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },

    lastLoginAt: { type: Date, default: null },

    // When this person last opened the notification bell. Everything that happened
    // AFTER this moment counts as unread (controllers/notificationsController.js).
    //
    // One timestamp per person, rather than a "read" flag on every notification: the
    // notifications aren't stored anywhere to put a flag ON — they are worked out from
    // the orders, returns and stock movements that already exist, the same way the
    // Customers page is worked out from orders. A bookmark is all that's needed.
    notificationsSeenAt: { type: Date, default: null },
  },
  {
    // Adds createdAt + updatedAt and keeps them up to date automatically
    timestamps: true,

    // What the user looks like when sent as JSON (res.json(user)):
    // `_id` becomes `id`, and private fields are removed so they can never leak by accident.
    // notificationsSeenAt is hidden too: it's the bell's bookmark, not part of who
    // someone is, and GET /notifications hands it back on its own.
    toJSON: toJSON(['passwordHash', 'tokenVersion', 'notificationsSeenAt']),
  },
)

// A "model" = the schema + the methods to read/write the collection: User.find(), User.create()...
// "Who is on this manager's team?" — the query the Users list, /team and the
// can't-deactivate-a-manager-with-employees rule all make.
userSchema.index({ manager: 1, name: 1 })

const User = mongoose.model('User', userSchema)

export default User
