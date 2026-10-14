import mongoose from 'mongoose'
import { toJSON } from './toJSON.js'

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

    // How many are on the shelf. Orders take from it; cancelling an order puts it back.
    stock: { type: Number, required: true, min: 0, default: 0, validate: Number.isInteger },

    // false = ARCHIVED: hidden from new orders, but kept so old orders still make sense.
    // Products are never deleted.
    isActive: { type: Boolean, default: true },
  },
  { timestamps: true, toJSON: toJSON() },
)

const Product = mongoose.model('Product', productSchema)

export default Product
