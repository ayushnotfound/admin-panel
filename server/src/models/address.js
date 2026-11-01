import mongoose from 'mongoose'

// One postal address, in the five parts a form asks for.
//
// It lives in its own little file because TWO models need exactly the same shape: an order's
// `shippingAddress` (where that parcel went) and a customer record's `address` (where this
// person usually wants things sent). Written twice, the two would drift apart — one would grow
// a "county" field and the other wouldn't — and then the form that fills both couldn't be shared.
//
// Every part is optional: somebody buying at the counter takes it home themselves, so a
// walk-in sale has no address at all.
export const addressSchema = new mongoose.Schema(
  {
    line1: { type: String, trim: true, maxlength: 100, default: '' },
    line2: { type: String, trim: true, maxlength: 100, default: '' },
    city: { type: String, trim: true, maxlength: 60, default: '' },
    postcode: { type: String, trim: true, maxlength: 20, default: '' },
    country: { type: String, trim: true, maxlength: 60, default: '' },
  },
  { _id: false }, // small embedded pieces don't need their own ids
)

// The parts of an address that were filled in, as one line:
//   { line1: '12 Main St', city: 'Bristol' } → "12 Main St, Bristol"
// Used on the invoice, and in the activity log (one readable "from → to" instead of five).
export const formatAddress = (address) =>
  [address?.line1, address?.line2, address?.city, address?.postcode, address?.country].filter(Boolean).join(', ')
