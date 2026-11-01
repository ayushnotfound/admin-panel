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

    // For colleagues, never for the customer: notes are on no invoice and in no CSV export.
    notes: { type: String, trim: true, maxlength: 1000, default: '' },

    // Who wrote the record down — a COPY of the id and the name, like on an order, so it still
    // reads "added by Ella Employee" after Ella's account is deleted.
    createdBy: {
      id: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
      name: { type: String, required: true },
    },
  },
  { timestamps: true, toJSON: toJSON() },
)

// The list page searches the name, and sorts by it
customerSchema.index({ name: 1 })

const Customer = mongoose.model('Customer', customerSchema)

export default Customer
