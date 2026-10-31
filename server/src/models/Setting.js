import mongoose from 'mongoose'

// The shop's own details: the name and address printed on an invoice.
// (API.md, section 12.)
//
// Unlike every other model, there is only ever ONE of these — like the sign above the door.
// The trick: instead of a random id, it always gets this ONE fixed id, so asking for
// "the settings" can never find two different documents. (An id is 24 hex characters;
// "…001" is as valid as any, and no random one will ever look like it.)
export const SETTINGS_ID = new mongoose.Types.ObjectId('000000000000000000000001')

const settingSchema = new mongoose.Schema(
  {
    _id: { type: mongoose.Schema.Types.ObjectId, default: () => SETTINGS_ID },

    // Printed at the top of every invoice
    storeName: { type: String, trim: true, maxlength: 80, default: 'My Store' },
    // One text box, so a shop can lay its address out the way it likes (several lines allowed)
    storeAddress: { type: String, trim: true, maxlength: 200, default: '' },
    storeEmail: { type: String, trim: true, lowercase: true, maxlength: 254, default: '' },
    storePhone: { type: String, trim: true, maxlength: 30, default: '' },
    // Shown under the invoice total ("Thanks for shopping with us!", return policy, …)
    invoiceFooter: { type: String, trim: true, maxlength: 200, default: '' },

    // ----- Tax (Phase 17) -----
    // Kept in BASIS POINTS: hundredths of a percent, as a whole number. 850 = 8.5%, 2000 = 20%.
    // Why not 8.5? For the same reason money is in cents: whole numbers are always exact, and
    // 8.5 + 0.1 would not be. 0 = this shop doesn't charge tax, and then no tax line is printed.
    taxRateBasisPoints: { type: Number, default: 0, min: 0, max: 10000, validate: Number.isInteger },
    // What it's called on the invoice: "Sales tax", "VAT", "GST"…
    taxLabel: { type: String, trim: true, maxlength: 30, default: 'Tax' },
  },
  {
    timestamps: true,
    toJSON: {
      // The other models turn `_id` into `id`. Here the id is always the same and means
      // nothing to the browser, so we simply drop it.
      transform(doc, ret) {
        const { _id, __v, ...rest } = ret
        return rest
      },
    },
  },
)

const Setting = mongoose.model('Setting', settingSchema)

// Read the one settings document — and create it with the defaults the first time anyone asks.
// `upsert: true` = "update it, or insert it if it isn't there yet", in ONE step, so two requests
// arriving together can't both create it. `$setOnInsert` only applies when it really is created.
export const getSettings = () =>
  Setting.findOneAndUpdate(
    { _id: SETTINGS_ID },
    { $setOnInsert: { _id: SETTINGS_ID } },
    { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true },
  )

export default Setting
