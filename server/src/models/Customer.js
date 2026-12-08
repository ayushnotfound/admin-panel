import mongoose from 'mongoose'
import { toJSON } from './toJSON.js'
import { addressSchema } from './address.js'

// A CUSTOMER RECORD (API.md, section 10) — what the shop knows about a person, as opposed to
// what one receipt happens to say about them.
//
// Up to now a "customer" was worked out entirely from the orders: all orders with the same
// email, added up. That still happens, and it still has to: an order keeps its own COPY of the
// name, phone and address, like a printed receipt, and a receipt is never rewritten.
//
// This collection sits BESIDE that, and it answers the two things a pile of receipts can't:
//   * things nobody can buy their way into — a company name, how we met them, notes such as
//     "prefers a call before delivery";
//   * somebody who has NOT ordered yet. That is a LEAD: a record with no orders against its
//     email. "Lead" is therefore not a field anybody can set (and get wrong) — it is simply
//     what we call a record with an order count of zero (see customersController.js).
//
// A record is optional. Somebody who walks in, gives an email and buys something appears on
// the Customers page from their order alone, with no record at all; adding one later only ever
// adds detail. Nothing in the app creates a record behind your back — a record is a deliberate
// thing a person fills in.

// How we first met them. The server owns the list; the wording lives in client/src/utils/customers.js,
// the same split as the stock reasons and the return reasons.
export const CUSTOMER_SOURCES = ['walk_in', 'referral', 'website', 'phone', 'other']

// ----- How far a lead has got (Phase 23) -----
// These four, and only these four, are ever STORED: they are the steps a person takes a lead
// through by talking to them.
export const LEAD_STAGES = ['new', 'contacted', 'interested', 'lost']

// ...and this is the list the Customers page shows, in the order it shows them. `won` is in it
// but is NOT in the list above, because `won` can't be typed in: it is what having an order
// MEANS. The controller works the stage out as `orderCount > 0 ? 'won' : stage`, exactly as it
// already works `status` out, so a lead's first order promotes them with nothing written down —
// and cancelling that order quietly puts them back at the stage they were at.
export const STAGES = ['new', 'contacted', 'interested', 'won', 'lost']

const customerSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true, maxlength: 80 },

    // The email is this person's IDENTITY, not just a way to reach them: every order carries a
    // copy of it, and that copy is the only thing joining an order to this record. So it is
    // unique, always lower-cased (as the Order schema lower-cases its copy, or the two would
    // never meet), and it can never be CHANGED — see routes/customers.js, which refuses it the
    // same way a discount code refuses being renamed. Changing it wouldn't move the orders;
    // it would quietly cut the record loose from them.
    email: { type: String, required: true, unique: true, trim: true, lowercase: true },

    phone: { type: String, trim: true, maxlength: 30, default: '' },
    company: { type: String, trim: true, maxlength: 80, default: '' },

    // Where they usually want things sent. The same five parts as an order's shipping address
    // (models/address.js) — so "use the customer's address" is a copy, not a conversion.
    address: { type: addressSchema, default: () => ({}) },

    source: { type: String, enum: CUSTOMER_SOURCES, default: 'other' },

    // ----- Which door they came through (Phase 26) -----
    // `source` above is how we MET them, as a person would describe it ("they walked in", "a
    // referral"). This is the machine's half of the same question: a lead that arrived by
    // itself through a connected website or app (API.md, section 18) says so here.
    //
    // All three parts are missing on every record a person typed in, which is most of them —
    // so a dash on the screen is the normal answer, not a gap in the data.
    origin: {
      // A REFERENCE, like `owner` below and for the same reason: which site a lead came from
      // is a fact we read NOW, and renaming the integration must rename it here too. (A
      // deleted integration leaves a dangling pointer, which is the honest outcome: the lead
      // still came from somewhere, we just no longer have that letterbox.)
      integration: { type: mongoose.Schema.Types.ObjectId, ref: 'Integration', index: true },
      // The sender's own id for this lead, when they bothered to send one. Ours is `_id`;
      // theirs is only ever used to recognise the same lead arriving twice.
      externalId: { type: String, trim: true, maxlength: 128 },
      receivedAt: { type: Date },
    },

    // Somebody tried to tell us about this person a second time, with different details, and
    // the integration is set to keep ours and have a human look (`flag`, see
    // models/Integration.js). It is a sticky note on the record, not a state in a workflow:
    // anybody who may edit the record can clear it once they have looked.
    //
    // Why a flag instead of a second record? Because the email is unique, deliberately — see
    // the comment on `email` above. Two records for one person would both claim their orders.
    needsReview: { type: Boolean, default: false },

    // How far a lead has got. Meaningless once they have ordered (they are 'won' then, worked
    // out rather than stored), but kept rather than cleared: cancel that first order and the
    // stage they had reached is still here.
    stage: { type: String, enum: LEAD_STAGES, default: 'new' },

    // ----- Whose job this person is (Phase 23) -----
    // A REFERENCE, not a copied name — and the field right below it, `createdBy`, is the
    // opposite on purpose. The difference is history versus now:
    //
    //   createdBy  "Ella wrote this down"      — history. It must still read correctly in a
    //                                            year, even if Ella has left, so it is a COPY.
    //   owner      "Ella looks after them"     — a fact about today. Rename Ella and the record
    //                                            must say the new name; hand the customer on and
    //                                            the old name must not linger. So it is a LINK.
    //
    // This is the same exception `User.manager` makes (Phase 19), and for the same reason.
    // Records written before Phase 23 have none until the migration fills them in, which is why
    // this isn't `required` — demanding it would make saving one of those old records fail.
    owner: { type: mongoose.Schema.Types.ObjectId, ref: 'User', index: true },

    // Who last handed this customer to somebody, and when. A COPY, like createdBy: it is the
    // story of something that happened. These two are the whole of what the notification bell
    // needs to say "Max assigned you a lead" — there is no notifications collection to write to
    // (API.md, section 15), so the fact has to live on the thing it happened to.
    assignedBy: {
      id: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
      name: { type: String },
    },
    assignedAt: { type: Date },

    // For colleagues, never for the customer: notes are on no invoice and in no CSV export.
    notes: { type: String, trim: true, maxlength: 1000, default: '' },

    // Who wrote the record down — a COPY of the id and the name, like on an order, so it still
    // reads "added by Ella Employee" after Ella's account is deleted.
    //
    // The `id` is optional (Phase 26), and only for one reason: a lead delivered by a connected
    // website was not written down by a PERSON, so there is no user to point at. Such a record
    // carries the letterbox's name instead — "added by Acme Website" — which is the true
    // answer and reads correctly with no change anywhere else. The `name` stays required,
    // because "somebody or something wrote this" must always be answerable.
    //
    // (The machine half of the same story is `origin` above: the name here is a copy and so
    // stays readable for ever, the link there is a current fact. The same pairing as
    // `assignedBy` next to `owner`.)
    createdBy: {
      id: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
      name: { type: String, required: true },
    },
  },
  { timestamps: true, toJSON: toJSON() },
)

// The list page searches the name, and sorts by it
customerSchema.index({ name: 1 })

// The bell asks "what was handed to me lately?" on every poll — newest first, per person
customerSchema.index({ owner: 1, assignedAt: -1 })

const Customer = mongoose.model('Customer', customerSchema)

export default Customer
