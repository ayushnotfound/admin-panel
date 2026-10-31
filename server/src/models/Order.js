import mongoose from 'mongoose'
import { toJSON } from './toJSON.js'

// ----- The order "life cycle" -----
// Which status can follow which. Anything not listed is refused (409):
//   pending → paid → shipped → delivered
//   pending / paid → cancelled   (cancelling puts the stock back)
//   delivered and cancelled are final.
export const NEXT_STATUSES = {
  pending: ['paid', 'cancelled'],
  paid: ['shipped', 'cancelled'],
  shipped: ['delivered'],
  delivered: [],
  cancelled: [],
}
export const ORDER_STATUSES = Object.keys(NEXT_STATUSES)

// ----- How the customer paid -----
// One list, used by the model, the route's validation and the drop-down in React.
// (The shop doesn't take the money itself — this is just a note of how it arrived.)
export const PAYMENT_METHODS = ['cash', 'card', 'bank_transfer', 'online']

// ----- Why something came back -----
// The reasons a person picks when booking a return. The wording people read lives in
// client/src/utils/orders.js, the same split as the stock reasons.
export const RETURN_REASONS = ['damaged', 'wrong_item', 'not_needed', 'other']

// Where the parcel goes. Every part is optional: someone buying at the counter
// takes it home themselves, so a walk-in sale has no address at all.
const addressSchema = new mongoose.Schema(
  {
    line1: { type: String, trim: true, maxlength: 100, default: '' },
    line2: { type: String, trim: true, maxlength: 100, default: '' },
    city: { type: String, trim: true, maxlength: 60, default: '' },
    postcode: { type: String, trim: true, maxlength: 20, default: '' },
    country: { type: String, trim: true, maxlength: 60, default: '' },
  },
  { _id: false },
)

// The parts of an address that were filled in, as one line:
//   { line1: '12 Main St', city: 'Bristol' } → "12 Main St, Bristol"
// Used on the invoice, and in the activity log (one readable "from → to" instead of five).
export const formatAddress = (address) =>
  [address?.line1, address?.line2, address?.city, address?.postcode, address?.country].filter(Boolean).join(', ')

// "Who did it" — a copy of the person's id AND name, so the order still says
// "created by Ella Employee" even if Ella's account is deleted one day.
const personSchema = new mongoose.Schema(
  {
    id: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    name: { type: String, required: true },
  },
  { _id: false }, // small embedded pieces don't need their own ids
)

// One line of the order. Name, SKU and price are COPIED from the product at the moment
// of purchase — like a printed receipt — so changing a product's price later
// never changes what old orders cost.
const itemSchema = new mongoose.Schema(
  {
    product: { type: mongoose.Schema.Types.ObjectId, ref: 'Product', required: true },
    name: { type: String, required: true },
    sku: { type: String, required: true },
    priceCents: { type: Number, required: true, min: 0 },
    quantity: { type: Number, required: true, min: 1 },
    // How many of this line came back. Never more than `quantity`, and it only grows:
    // a return is booked, never un-booked (a mistake is fixed by selling the item again).
    returnedQuantity: { type: Number, default: 0, min: 0 },
  },
  { _id: false },
)

// One return: some of the items came back, and the customer got money back.
// Like the order's history, it's a list that only ever grows — a customer can return
// two items today and one more next week.
const returnSchema = new mongoose.Schema(
  {
    items: [
      new mongoose.Schema(
        {
          product: { type: mongoose.Schema.Types.ObjectId, ref: 'Product', required: true },
          // Copied, like on the order's own lines, so the return still reads correctly later
          name: { type: String, required: true },
          sku: { type: String, required: true },
          quantity: { type: Number, required: true, min: 1 },
          refundCents: { type: Number, required: true, min: 0 },
        },
        { _id: false },
      ),
    ],
    reason: { type: String, enum: RETURN_REASONS, required: true },
    note: { type: String, trim: true, maxlength: 200, default: '' },
    // Did the items go back on the shelf? Damaged goods can't be sold again, so they don't.
    restocked: { type: Boolean, required: true },
    refundCents: { type: Number, required: true, min: 0 }, // the whole return
    by: { type: personSchema, required: true },
    at: { type: Date, default: Date.now },
  },
  { _id: false },
)

const orderSchema = new mongoose.Schema(
  {
    orderNumber: { type: String, required: true, unique: true }, // "ORD-01001"

    // The customer is stored inside the order (there's no separate customers collection).
    // The Customers page adds up all orders with the same email (customersController.js).
    customer: {
      name: { type: String, required: true, trim: true },
      email: { type: String, trim: true, lowercase: true, default: '' },
      phone: { type: String, trim: true, default: '' },
    },

    items: { type: [itemSchema], required: true },

    // ----- The money, all worked out by the server (never sent by the browser) -----
    // What the lines add up to, before anything is taken off or added on
    subtotalCents: { type: Number, min: 0 },
    // What the discount code took off, and a COPY of the code itself — like the prices, so the
    // order still explains itself after the code is switched off or changed.
    discountCents: { type: Number, default: 0, min: 0 },
    discount: {
      type: new mongoose.Schema(
        {
          code: { type: String, required: true },
          type: { type: String, required: true },
          value: { type: Number, required: true },
          description: { type: String, default: '' },
        },
        { _id: false },
      ),
      default: null,
    },
    // The tax added on, and the rate it was worked out with (a copy again: if the shop's rate
    // changes next year, this order still says what was charged)
    taxCents: { type: Number, default: 0, min: 0 },
    taxRateBasisPoints: { type: Number, default: 0, min: 0 },
    // subtotal − discount + tax: what the customer actually pays
    totalCents: { type: Number, required: true, min: 0 },
    itemCount: { type: Number, required: true, min: 1 }, // total quantity, e.g. 2 mice + 1 cable = 3

    status: { type: String, enum: ORDER_STATUSES, default: 'pending' },
    createdBy: { type: personSchema, required: true },

    // ----- What the staff need AFTER the order is placed (all added later, with PATCH /orders/:id) -----
    // Where it's being sent (empty for a sale at the counter)
    shippingAddress: { type: addressSchema, default: () => ({}) },
    // How the customer paid. Orders saved before this existed get 'cash' when they're read.
    paymentMethod: { type: String, enum: PAYMENT_METHODS, default: 'cash' },
    // The parcel's number with the delivery company, and which company it is
    trackingNumber: { type: String, trim: true, maxlength: 60, default: '' },
    carrier: { type: String, trim: true, maxlength: 40, default: '' },
    // A note for colleagues ("ring the bell twice", "gift wrap"). The customer never sees it.
    notes: { type: String, trim: true, maxlength: 500, default: '' },

    // ----- Returns and refunds (only possible once the order was delivered) -----
    returns: { type: [returnSchema], default: [] },
    // Running totals, kept here so lists and the Dashboard don't have to add up every return:
    // the money paid back, and how many items came back.
    refundedCents: { type: Number, default: 0, min: 0 },
    returnedCount: { type: Number, default: 0, min: 0 },

    // Every status change: who, what, when — an "audit trail"
    history: [
      new mongoose.Schema(
        { status: { type: String, enum: ORDER_STATUSES }, by: personSchema, at: { type: Date, default: Date.now } },
        { _id: false },
      ),
    ],
  },
  {
    timestamps: true,
    toJSON: {
      // Same clean-up as the other models, plus `nextStatuses`: the server tells the browser
      // which buttons make sense right now, so the life-cycle rules live in ONE place.
      transform(doc, ret) {
        const order = toJSON().transform(doc, ret)
        // (only on the order itself — history entries also have a `status`)
        if (order.orderNumber) {
          order.nextStatuses = NEXT_STATUSES[order.status]
          // Orders saved before discounts and tax existed have no subtotal of their own:
          // back then the lines WERE the total. (Same idea as reorderLevel on products.)
          order.subtotalCents ??= order.totalCents
          // 'none' / 'partial' / 'full' — worked out HERE, in one place, so the browser never
          // has to compare numbers itself to decide what badge to show.
          order.returnState = returnStateOf(order)
        }
        return order
      },
    },
  },
)

// Did anything come back, and was it everything? (used by toJSON above)
export function returnStateOf({ returnedCount = 0, itemCount = 0 }) {
  if (returnedCount === 0) return 'none'
  return returnedCount >= itemCount ? 'full' : 'partial'
}

// How many of one line may still come back
export const returnableQuantity = (item) => item.quantity - (item.returnedQuantity ?? 0)

// Indexes = a book's index for the database: lists sorted by date and filtered by status
// can jump straight to the right orders instead of reading every single one.
orderSchema.index({ createdAt: -1 })
orderSchema.index({ status: 1, createdAt: -1 })
// ...and one customer's orders (the Customers page, which groups orders by email)
orderSchema.index({ 'customer.email': 1, createdAt: -1 })
// ...and "which orders had something returned?" (?returned=true)
orderSchema.index({ returnedCount: 1, createdAt: -1 })

const Order = mongoose.model('Order', orderSchema)

// 1001 → "ORD-01001"
export const formatOrderNumber = (seq) => `ORD-${String(1000 + seq).padStart(5, '0')}`

export default Order
