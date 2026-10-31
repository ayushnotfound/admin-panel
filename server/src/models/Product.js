import mongoose from 'mongoose'
import { toJSON } from './toJSON.js'

// A new product's reorder level when none is given
export const DEFAULT_REORDER_LEVEL = 5

// One product in the store's catalogue.
const productSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true, maxlength: 100 },

    // "Stock Keeping Unit": the store's own short code for a product, e.g. "WM-100".
    // unique → no two products share one; uppercase → "wm-100" and "WM-100" are the same.
    sku: { type: String, required: true, unique: true, trim: true, uppercase: true },

    category: { type: String, required: true, trim: true, maxlength: 40 },

    // Money is stored in whole CENTS (2499 = $24.99). Computers can't store 0.1 exactly
    // (0.1 + 0.2 = 0.30000000000000004), but whole numbers are always exact.
    priceCents: { type: Number, required: true, min: 0, validate: Number.isInteger },

    // How many are on the shelf. It never changes without a reason: orders take from it, cancelling
    // an order puts it back, and people use "Adjust stock". Each change is saved as a stock movement
    // (models/StockMovement.js), so the movements of a product always add up to this number.
    stock: { type: Number, required: true, min: 0, default: 0, validate: Number.isInteger },

    // At or below this, the product is "running low" and should be reordered. Each product has its
    // own: 3 laptops left is fine, 3 cables left is not.
    reorderLevel: { type: Number, min: 0, default: DEFAULT_REORDER_LEVEL, validate: Number.isInteger },

    // false = ARCHIVED: hidden from new orders, but kept so old orders still make sense.
    // Products are never deleted.
    isActive: { type: Boolean, default: true },
  },
  { timestamps: true, toJSON: toJSON() },
)

const Product = mongoose.model('Product', productSchema)

// A MongoDB filter for "running low": stock <= reorderLevel (out of stock included).
// It compares two fields OF THE SAME product, which a normal filter can't do — that's what
// $expr is for: it lets a filter use the same expressions as an aggregation.
// $ifNull: products saved before reorder levels existed have none yet, so they use the default.
// Used by the Products list (?stock=low) and the Dashboard's "Running low".
export const runningLowFilter = {
  $expr: { $lte: ['$stock', { $ifNull: ['$reorderLevel', DEFAULT_REORDER_LEVEL] }] },
}

export default Product
