import mongoose from 'mongoose'
import { toJSON } from './toJSON.js'

// A stock movement: one change to one product's stock, and WHY it happened.
// Like a line on a bank statement: "+12 · Delivery received", "−2 · Sold (ORD-01543)".
// Add up all the lines of a product and you get its stock, just like the lines of a statement
// add up to the balance. (API.md, section 7. Written by utils/stockMovements.js.)

// The reasons a PERSON can pick in "Adjust stock", and what each one does to the stock.
// This is the ONE list of them: the route's validation and the controller both read it.
export const ADJUST_REASONS = {
  received: 'add', // a delivery arrived
  damaged: 'remove', // broken, can't be sold
  lost: 'remove', // lost or stolen
  count: 'set', // someone counted the shelf: the stock BECOMES that number
}

// ...and the ones only the SERVER writes, when something else moves stock
const SERVER_REASONS = [
  'initial', // a new product's starting stock
  'sold', // an order took it
  'cancelled', // a cancelled order put it back
  'returned', // a delivered order came back and went on the shelf again
]

export const STOCK_REASONS = [...Object.keys(ADJUST_REASONS), ...SERVER_REASONS]

// "Who did it" and "which order" — copies, like on orders, so a movement still reads
// "Ella Employee" after Ella's account is deleted
const personSchema = new mongoose.Schema(
  {
    id: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    name: { type: String, required: true },
  },
  { _id: false },
)
const orderRefSchema = new mongoose.Schema(
  {
    id: { type: mongoose.Schema.Types.ObjectId, ref: 'Order', required: true },
    orderNumber: { type: String, required: true },
  },
  { _id: false },
)

const stockMovementSchema = new mongoose.Schema(
  {
    product: { type: mongoose.Schema.Types.ObjectId, ref: 'Product', required: true },
    reason: { type: String, enum: STOCK_REASONS, required: true },

    // +12 (in), −2 (out), or 0 (a shelf count that found exactly what the computer said)
    change: { type: Number, required: true, validate: Number.isInteger },

    // The stock right after this change — the "balance" column of the statement
    stockAfter: { type: Number, required: true, min: 0 },

    note: { type: String, trim: true, maxlength: 200, default: '' }, // e.g. "Delivery from TechSupply"

    // Only on 'sold', 'cancelled' and 'returned': the order that moved the stock
    // (left out on the others)
    order: orderRefSchema,

    by: { type: personSchema, required: true },
  },
  {
    // Movements are never edited (a mistake is fixed with a NEW movement), so only createdAt
    timestamps: { createdAt: true, updatedAt: false },
    toJSON: toJSON(),
  },
)

// One product's history, newest first (the Stock pop-up)
stockMovementSchema.index({ product: 1, createdAt: -1 })

const StockMovement = mongoose.model('StockMovement', stockMovementSchema)

export default StockMovement
