import mongoose from 'mongoose'
import { toJSON } from './toJSON.js'
import { CUSTOMER_SOURCES, LEAD_STAGES } from './Customer.js'

// AN INTEGRATION (API.md, section 18) — one connected website or application that sends us
// leads by itself, so nobody has to type them in or import a spreadsheet.
//
// Think of it as a labelled letterbox nailed to the wall of the shop. Each connected site gets
// its OWN box (its own webhook URL and its own key), and this document is the label on it:
// who it belongs to, how to tell a real delivery from a prank, what the words on their form
// mean in our language, and who should pick the letter up.
//
// What it deliberately is NOT is a second kind of lead. A lead that arrives through here
// becomes an ordinary customer record (models/Customer.js) — the same collection, the same
// owner, the same stages, the same page. The only trace of how it arrived is `origin` on that
// record. One kind of lead means one Customers page, one set of permissions and one scope; a
// separate "web leads" collection would need all three written a second time, and the second
// copy is always the one that goes wrong.

// ----- What kind of thing is on the other end -----
// This changes nothing about how the webhook behaves — it is a label for the people reading
// the list, and a hint for which auth mode is realistic (see below). Kept as a fixed list
// anyway, because a free-text "platform" field ends up holding "wordpress", "WordPress",
// "wp" and "Wordpress site (old)".
export const INTEGRATION_PLATFORMS = ['website_form', 'wordpress', 'custom_html', 'react', 'crm', 'other']

// ----- How we know a delivery is really from them -----
// Three modes, because the premise of this feature is that NOT every platform can do the same
// thing. Picking the wrong one isn't a style choice, it is the difference between a locked
// letterbox and an open one:
//
//   hmac        The sender signs the exact bytes of the body with a shared secret, and sends
//               the signature plus a timestamp in a header. The best of the three: the secret
//               itself never travels, and the timestamp lets us refuse a replayed delivery.
//               Needs a server on their side (WordPress hooks, a CRM, our own Node script).
//   token       The secret itself travels in a header, and we compare it. Weaker — anybody who
//               sees one request sees the key — but it is all many plug-ins can manage, and
//               over HTTPS it is honest enough for a contact form.
//   public_form A form that posts straight from the VISITOR'S BROWSER, with no server of their
//               own in between (a plain HTML page, a React site on static hosting). There is
//               no such thing as a secret here: whatever we gave them would sit in the page
//               source for anyone to read. So this mode is openly UNAUTHENTICATED — it is
//               guarded by an origin allow-list and a much tighter rate limit instead, and
//               `token`/`hmac` must never be used this way under the impression it is safe.
export const AUTH_MODES = ['hmac', 'token', 'public_form']

// ----- Which of our own fields a mapping may write into -----
// THE most important list in this file. An external site chooses the names on the LEFT of a
// mapping ("full_name"), and the admin chooses the name on the RIGHT — but only from here.
//
// Without this list, a mapping could point at `owner` or `stage`, and then a stranger filling
// in a contact form could hand themselves to a member of staff, or mark themselves as a sale
// we never made. It is the same guard zod gives every other route by dropping unknown keys,
// and the same guard `changedFields()` gives the activity log with a fixed field list: the
// data decides the VALUES, never which fields exist.
//
// `externalId` is the odd one out: it isn't a field on a customer record. It is the sender's
// own id for the lead, and it lands on `origin.externalId` (plus it makes the best dedupe key
// there is — see models/IntegrationEvent.js).
export const MAPPABLE_FIELDS = ['name', 'email', 'phone', 'company', 'notes', 'externalId']

// ----- What makes two deliveries "the same person" -----
// The email always counts, and it is the only one of the two that is GUARANTEED, because the
// email is unique in the database (models/Customer.js). The phone is a best-effort extra
// question asked before inserting: useful, but two deliveries arriving in the same millisecond
// could still slip past it, so it is a convenience and not a promise.
export const MATCHABLE_FIELDS = ['email', 'phone']

// ----- ...and what to do when it IS the same person -----
//   ignore  Keep what we have and do nothing. The safest default: a shop would rather miss a
//           corrected phone number than have a form overwrite a colleague's notes.
//   update  Fill in the record from the new delivery (only the mapped fields, only where the
//           delivery actually said something).
//   flag    Keep the record exactly as it is, but set `needsReview` on it so somebody looks.
//
// Note what `flag` does NOT do: it does not create a second record. It can't — the email is
// unique, deliberately, because every order carries a COPY of that email and that copy is the
// only thing joining a person to their orders. Two records for one email would both claim the
// same orders, and the Customers page would fold them back into one row anyway. So "keep the
// duplicate" is stored where a duplicate belongs: on the delivery log, which keeps the whole
// payload (models/IntegrationEvent.js).
export const DUPLICATE_POLICIES = ['ignore', 'update', 'flag']

// ----- Who picks the lead up -----
//   unassigned   Nobody owns it yet; it waits for an admin to hand it out.
//   fixed        Always the same person.
//   round_robin  Taken in turn by the people on one manager's team, so a busy form doesn't
//                all land on whoever happens to be named in the config.
//
// Whichever is chosen, the person is put through `resolveOwner()` (rules/customerRules.js) —
// the same rule the Customers page obeys — so an integration can never hand a lead to
// somebody a manager wouldn't be allowed to hand it to.
export const ASSIGNMENT_MODES = ['unassigned', 'fixed', 'round_robin']

// How long a signed delivery may take to reach us before we call it a replay (see AUTH_MODES).
// Five minutes is generous for a slow network and short enough that a captured request is
// stale by the time somebody tries it again.
export const DEFAULT_TOLERANCE_SECONDS = 300

// One row of the translation table: "their word" -> "our field".
// `_id: false` because a mapping row has no identity of its own — it is a pair of words, and
// the pair IS the row. (The shared toJSON helper leaves such sub-documents alone.)
const mappingSchema = new mongoose.Schema(
  {
    // The field name as the OTHER side sends it. Dotted paths are allowed ("contact.email"),
    // because plenty of forms post nested JSON.
    from: { type: String, required: true, trim: true, maxlength: 120 },

    // Which of OUR fields it fills in. The enum is the allow-list above, so this is the line
    // that stops a form writing into `owner` or `stage`.
    to: { type: String, required: true, enum: MAPPABLE_FIELDS },

    // What to use when the delivery leaves this field out or sends it empty. Handy for a form
    // that has no "company" box but always belongs to one ("Website visitor").
    defaultValue: { type: String, trim: true, maxlength: 200, default: '' },
  },
  { _id: false },
)

const integrationSchema = new mongoose.Schema(
  {
    // How the admin tells two letterboxes apart — in the list, in a drop-down and in the
    // activity log. Unique, so "Website" can't quietly become two different things.
    name: { type: String, required: true, unique: true, trim: true, maxlength: 80 },

    platform: { type: String, enum: INTEGRATION_PLATFORMS, required: true },

    // false = the letterbox is nailed shut. Deliveries are refused with 403 and counted, so a
    // site that keeps posting after being switched off is visible rather than silent.
    // Integrations are switched off rather than deleted for the same reason products are
    // archived: leads already point at them.
    isActive: { type: Boolean, default: true },

    auth: {
      mode: { type: String, enum: AUTH_MODES, default: 'hmac' },

      // ----- The secret -----
      // This one CANNOT be hashed, and that is worth being clear about. A password is only
      // ever compared, so bcrypt can throw the original away; an HMAC signature has to be
      // RECOMPUTED from the same secret, so the server must still know it. bcrypt here would
      // simply make the feature impossible.
      //
      // So it is protected the way a secret that must stay readable has to be:
      //   * select: false — it is left out of every query unless somebody asks for it by name,
      //     exactly like User.passwordHash. `Integration.withSecret(id)` is the one place that
      //     asks (see the bottom of this file), so a grep finds every use.
      //   * deleted in toJSON below, as a second lock on the same door.
      //   * shown to the admin EXACTLY ONCE, when it is created or regenerated, the same way a
      //     new user's temporary password is (section 6). After that there is no way to read
      //     it back out of the app — a lost key is regenerated, never recovered.
      secret: { type: String, required: true, select: false },

      // The last few characters of the secret, which are safe to show: enough for an admin to
      // check that the key in WordPress is the key we think it is, useless on its own.
      keyHint: { type: String, default: '' },

      // Which header the signature (or the token) arrives in. Configurable because every
      // platform has its own idea: X-Hub-Signature-256, X-Signature, X-Webhook-Token...
      signatureHeader: { type: String, trim: true, maxlength: 60, default: 'x-signature' },

      // The header carrying the time the delivery was signed, and how old a signature may be.
      // Only meaningful for `hmac` — the other two modes have nothing to date.
      timestampHeader: { type: String, trim: true, maxlength: 60, default: 'x-timestamp' },
      toleranceSeconds: {
        type: Number,
        default: DEFAULT_TOLERANCE_SECONDS,
        min: 0,
        max: 3600,
        validate: Number.isInteger,
      },

      // Only for `public_form`: which websites a browser may post from. Empty means "none",
      // NOT "anyone" — a list nobody filled in must fail closed, or switching the mode on
      // would quietly open the letterbox to the whole internet.
      allowedOrigins: { type: [String], default: [] },
    },

    // Their words -> our fields. Empty is allowed and simply means "the form already uses our
    // names" (name, email, phone...), which is what our own example snippets will do.
    mapping: { type: [mappingSchema], default: [] },

    // What to write on a lead that this letterbox delivers, where the form says nothing.
    // `source` is one of the SHOP's own answers to "how did we meet them" — the integration is
    // not a new kind of source, it is which door they came through, and that is `origin`.
    defaults: {
      source: { type: String, enum: CUSTOMER_SOURCES, default: 'website' },
      stage: { type: String, enum: LEAD_STAGES, default: 'new' },
    },

    assignment: {
      mode: { type: String, enum: ASSIGNMENT_MODES, default: 'unassigned' },
      // For `fixed`: the one person. For `round_robin`: whose team takes turns.
      user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
      manager: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
      // Where the round-robin has got to. Moved with an atomic $inc rather than read-then-write
      // (the same trick as Counter.nextSequence and Discount.usedCount), so two deliveries
      // arriving together can't both be given to the same person.
      cursor: { type: Number, default: 0, min: 0, validate: Number.isInteger },
    },

    dedupe: {
      matchOn: { type: [String], enum: MATCHABLE_FIELDS, default: ['email'] },
      onDuplicate: { type: String, enum: DUPLICATE_POLICIES, default: 'ignore' },
    },

    // ----- Running totals -----
    // Counters, not a count of rows, for the same reason an order keeps `refundedCents`: the
    // delivery log is pruned after a month (models/IntegrationEvent.js), and "leads received"
    // must still be the real total next year. Every one is moved with $inc.
    stats: {
      received: { type: Number, default: 0, min: 0 }, // deliveries that got past the lock
      created: { type: Number, default: 0, min: 0 }, // ...and became a new lead
      updated: { type: Number, default: 0, min: 0 },
      ignored: { type: Number, default: 0, min: 0 },
      flagged: { type: Number, default: 0, min: 0 },
      rejected: { type: Number, default: 0, min: 0 }, // refused on purpose (bad key, no email)
      failed: { type: Number, default: 0, min: 0 }, // our fault: something threw
      lastSuccessAt: { type: Date, default: null }, // "last successful sync" on the page
      lastErrorAt: { type: Date, default: null },
      // The readable sentence only, never a stack trace and never the payload: this string is
      // shown on screen, and section 1's rule about not sending internals applies to a field
      // just as much as to an error response.
      lastError: { type: String, maxlength: 200, default: '' },
    },

    // Who connected it — a COPY of the id and the name, like `createdBy` on an order, so the
    // list still reads "added by Ava Admin" after Ava's account is gone.
    createdBy: {
      id: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
      name: { type: String, required: true },
    },
  },
  {
    timestamps: true,

    // The shared transform (`_id` -> `id`, drop `__v`) plus one targeted deletion. The helper
    // can only hide TOP-LEVEL fields, and the secret lives one level down in `auth`.
    //
    // Two locks on one door is deliberate. `select: false` means a normal query never loads
    // the secret, so this line usually has nothing to do — but the day somebody writes
    // `.select('+auth.secret')` and then sends the document on, this is what stops the key
    // going out to the browser.
    toJSON: {
      transform(doc, ret) {
        const out = toJSON().transform(doc, ret)
        if (out.auth) delete out.auth.secret
        return out
      },
    },
  },
)

// The list page: newest first
integrationSchema.index({ createdAt: -1 })

// ----- Reading the secret on purpose -----
// The ONLY way to get at it, so that "who can see the key?" is a question `grep withSecret`
// answers completely. Same idea as .select('+passwordHash') in the auth controller, given a
// name because this one is easy to write by accident.
integrationSchema.statics.withSecret = function withSecret(id) {
  return this.findById(id).select('+auth.secret')
}

const Integration = mongoose.model('Integration', integrationSchema)

export default Integration
