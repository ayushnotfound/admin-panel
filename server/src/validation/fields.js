import { z } from 'zod'

// Reusable rules for form fields, written with zod.
// A zod "schema" checks a value AND cleans it up (trims spaces, lower-cases emails...).
// Each message is what the user sees under the field.

// Trim + lower-case FIRST, then check the format — so " Ava@Demo.com " is accepted as "ava@demo.com".
// (.pipe() = "pass the cleaned value on to the next check")
export const emailField = z
  .string('Email is required')
  .trim()
  .toLowerCase()
  .pipe(z.email('Enter a valid email address').max(254, 'Email is too long'))

export const nameField = z
  .string('Name is required')
  .trim()
  .min(2, 'Name must be at least 2 characters')
  .max(80, 'Name can be at most 80 characters')

export const phoneField = z.string().trim().max(30, 'Phone can be at most 30 characters')

// The rule for any NEW password.
// Why a maximum? bcrypt only looks at the first 72 bytes, so a longer password would be
// silently cut — "...and the rest" would never be checked. (Emoji/accents use several bytes each.)
export const newPasswordField = z
  .string('Password is required')
  .min(8, 'Password must be at least 8 characters')
  .refine((password) => Buffer.byteLength(password, 'utf8') <= 72, 'Password is too long (72 characters at most)')
  .refine((password) => /[A-Za-z]/.test(password), 'Password needs at least one letter')
  .refine((password) => /[0-9]/.test(password), 'Password needs at least one number')

// A day, as <input type="date"> sends it: "2026-10-14" (used by the From/To filters of lists)
export const dateField = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use the format YYYY-MM-DD')

// A MongoDB id: 24 hexadecimal characters
export const objectIdField = z.string('Id is required').regex(/^[a-f\d]{24}$/i, 'Invalid id')

// When TYPING an existing password (login, "current password") we don't apply the rules —
// we only check it isn't empty or absurdly long.
export const existingPasswordField = z
  .string('Password is required')
  .min(1, 'Password is required')
  .max(200, 'Password is too long')
