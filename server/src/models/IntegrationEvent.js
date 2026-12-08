import mongoose from 'mongoose'
import { toJSON } from './toJSON.js'

// THE DELIVERY LOG (API.md, section 18) — one row per request that arrives at a webhook.
//
// It is the postman's receipt book: what turned up, when, from where, and what we did with it.
// When a connected website says "we sent you that lead" and the shop says "we never got it",
// this is the only thing in the app that can settle the argument.
//
// ===== Why this isn't the activity log =====
// It looks like the activity log's job (models/Activity.js), and it deliberately isn't.
// An activity entry requires an `actor` — a real User id and a real name — because the whole
// point of that log is "who did this". A webhook has NOBODY: it is an unauthenticated POST
// from a machine in another building. Forcing a made-up actor in there would break the one
// promise every other entry in that log makes.
//
// So the two are kept apart, along an honest line:
//   * a PERSON connects, edits or deletes an integration  -> the activity log (area
//     `integrations`), because a person did it;
//   * a MACHINE delivers a lead                            -> here, with the raw payload, the
//     outcome and the reason, which an activity entry could not hold anyway.
//
// ===== Why it also IS the retry guard =====
// Webhook senders retry. That is correct of them — a dropped connection is indistinguishable
// from a refusal — but it means the SAME lead can arrive two, three, five times. The unique
// index at the bottom of this file is what makes that harmless: the second delivery finds the
// first one's row and we replay the answer we already gave, instead of creating a second lead.
// It is exactly the trick the chat uses for a re-sent message (`Message.clientId`).

// What happened to a delivery. `received` is the state a row is BORN in, before anything has
// been decided — see the note about it below, it is load-bearing rather than tidy.
export const EVENT_OUTCOMES = [
  'received', // written down, not yet processed
  'created', // became a new lead
  'updated', // filled in an existing one
  'ignored', // already knew them, policy says leave it alone
  'flagged', // already knew them, policy says have a look
  'rejected', // refused on purpose: bad key, bad JSON, no email in it
  'failed', // our fault: something threw on the way through
]

// How long a row is kept. The payload of every contact form ever submitted is not something a
// shop should hoard: it is personal data with no further use once somebody has looked at it,
// and it grows without limit. A month is long enough to debug a broken mapping and to settle
// the argument above. The running totals on the integration itself are what survive (see
// models/Integration.js), so pruning this never changes a reported number.
export const EVENT_RETENTION_DAYS = 30

const integrationEventSchema = new mongoose.Schema(
  {
    integration: { type: mongoose.Schema.Types.ObjectId, ref: 'Integration', required: true, index: true },

    outcome: { type: String, enum: EVENT_OUTCOMES, default: 'received' },

    // The HTTP status we answered with. Kept because it is the one thing the OTHER side can
    // see, so it is what they will quote when something is wrong.
    statusCode: { type: Number, default: null },

    // The readable reason, for the row in the log: "no email in the payload",
    // "signature did not match". Written for a person to act on, never a stack trace.
    reason: { type: String, trim: true, maxlength: 300, default: '' },

    // ----- What makes two requests the same delivery -----
    // The sender's own id for the lead when they send one (the best possible key: they are
    // telling us "this is the same thing I sent before"), otherwise a hash of the raw body.
    //
    // A hash is weaker on purpose: the same person submitting the same form twice an hour
    // apart really is two deliveries, and a body-hash would call it one. That is why it is the
    // FALLBACK and why `externalId` is in the mapping allow-list — a site that can send an id
    // gets proper retry handling, a site that can't gets a best effort.
    dedupeKey: { type: String, default: undefined, maxlength: 128 },

    // The sender's id as it arrived, kept separately from the key above because the key may be
    // a hash. This is what the admin sees, and what lands on the lead's `origin.externalId`.
    externalId: { type: String, trim: true, maxlength: 128, default: '' },

    // ----- The payload, exactly as it arrived -----
    // "Mixed" = any shape at all, which is the honest type for something another company
    // designed. It is bounded by the webhook's own 32 kB body limit (section 18), so one row
    // can't grow without end.
    //
    // Two rules about this field, both of which the webhook controller enforces before writing
    // here (Phase 4): the keys are stripped of anything MongoDB treats as special (a leading
    // $, or a dot), and nothing in it is ever used to build a query. It is EVIDENCE, not
    // instructions — the same suspicion every other external string in this app gets.
    payload: { type: mongoose.Schema.Types.Mixed, default: null },

    // What their words turned into in our language, after the mapping ran. Stored next to the
    // payload because "we received X and read it as Y" is the whole of what somebody debugging
    // a mapping needs, and guessing Y from X by hand is exactly the work this saves.
    mapped: { type: mongoose.Schema.Types.Mixed, default: null },

    // The lead this delivery created or touched, when it got that far. A reference rather than
    // a copy, because it is a pointer for a human to follow ("show me that lead"), not a
    // receipt — and if the record is later deleted, a dangling pointer is the truth.
    customer: { type: mongoose.Schema.Types.ObjectId, ref: 'Customer', default: null },

    // Who posted it. Useful when a form is being hammered, and the only identifying thing we
    // have about a sender that failed authentication.
    ip: { type: String, trim: true, maxlength: 60, default: '' },
  },
  // Both timestamps, unlike the activity log: a row here IS updated once, from `received` to
  // whatever really happened.
  { timestamps: true, toJSON: toJSON() },
)

// The log page for one integration: newest first, a page at a time (`_id` breaks ties, the
// same as every other list in the app).
integrationEventSchema.index({ integration: 1, createdAt: -1, _id: -1 })

// ----- The retry guard -----
// One row per dedupe key per integration. Two different sites may of course both call their
// lead "42", hence the integration in the key.
//
// `partialFilterExpression` rather than `sparse`, for the reason spelled out on
// `Message.clientId`: a sparse COMPOUND index still indexes a document that has only one of
// the two fields, so every delivery without a key would be stored as (integration, null) and
// the second one would collide with the first. A partial index covers only the rows that
// really carry a string key and ignores the rest.
integrationEventSchema.index(
  { integration: 1, dedupeKey: 1 },
  { unique: true, partialFilterExpression: { dedupeKey: { $type: 'string' } } },
)

// ----- Self-pruning -----
// A TTL ("time to live") index: MongoDB itself deletes a row once it is older than this, with
// no clean-up script to remember to run. The only one in the app, because this is the only
// collection that fills up by itself with data nobody asked for.
integrationEventSchema.index({ createdAt: 1 }, { expireAfterSeconds: EVENT_RETENTION_DAYS * 24 * 60 * 60 })

const IntegrationEvent = mongoose.model('IntegrationEvent', integrationEventSchema)

export default IntegrationEvent
