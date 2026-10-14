// Shared "how does a document look as JSON?" settings for every model.
// res.json(doc) calls doc.toJSON(), which runs this transform:
//   - `_id` becomes `id` (a plain string), so the frontend never sees MongoDB's naming
//   - `__v` (Mongoose's internal version counter) is dropped
//   - any `hidden` fields are dropped too, so secrets can never leak by accident
//
//   new mongoose.Schema({...}, { toJSON: toJSON(['passwordHash']) })
export function toJSON(hidden = []) {
  return {
    transform(doc, ret) {
      // Sub-documents created with { _id: false } have no _id — leave them as they are
      const out = ret._id ? { id: ret._id.toString(), ...ret } : { ...ret }
      for (const key of ['_id', '__v', ...hidden]) delete out[key]
      return out
    },
  }
}
