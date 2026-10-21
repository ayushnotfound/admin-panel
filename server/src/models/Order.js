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

    // Worked out by the server when the order is created (never sent by the browser)
    totalCents: { type: Number, required: true, min: 0 },
    itemCount: { type: Number, required: true, min: 1 }, // total quantity, e.g. 2 mice + 1 cable = 3

    status: { type: String, enum: ORDER_STATUSES, default: 'pending' },
    createdBy: { type: personSchema, required: true },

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
        if (order.orderNumber) order.nextStatuses = NEXT_STATUSES[order.status]
        return order
      },
    },
  },
)

// Indexes = a book's index for the database: lists sorted by date and filtered by status
// can jump straight to the right orders instead of reading every single one.
orderSchema.index({ createdAt: -1 })
orderSchema.index({ status: 1, createdAt: -1 })
// ...and one customer's orders (the Customers page, which groups orders by email)
orderSchema.index({ 'customer.email': 1, createdAt: -1 })

const Order = mongoose.model('Order', orderSchema)

// 1001 → "ORD-01001"
export const formatOrderNumber = (seq) => `ORD-${String(1000 + seq).padStart(5, '0')}`

export default Order
