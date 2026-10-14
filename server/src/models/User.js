import mongoose from 'mongoose'
import { ROLES } from '../config/roles.js'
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

    role: { type: String, enum: ROLES, default: 'viewer' },
    phone: { type: String, trim: true, maxlength: 30, default: '' },

    // Deactivated users can't log in, but stay in the database (their orders still point to them)
    isActive: { type: Boolean, default: true },

    // true = they got a temporary password from an admin and must pick their own first
    mustChangePassword: { type: Boolean, default: true },

    // Goes up by 1 on logout / password change. Refresh tokens remember the number they were
    // made with, so raising it cancels ALL older refresh tokens at once (see utils/tokens.js).
    tokenVersion: { type: Number, default: 0 },

    lastLoginAt: { type: Date, default: null },
  },
  {
    // Adds createdAt + updatedAt and keeps them up to date automatically
    timestamps: true,

    // What the user looks like when sent as JSON (res.json(user)):
    // `_id` becomes `id`, and private fields are removed so they can never leak by accident.
    toJSON: toJSON(['passwordHash', 'tokenVersion']),
  },
)

// A "model" = the schema + the methods to read/write the collection: User.find(), User.create()...
const User = mongoose.model('User', userSchema)

export default User
