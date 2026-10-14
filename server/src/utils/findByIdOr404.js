import { HttpError } from './HttpError.js'

// Loads one document by id, or throws 404 — the same for an unknown id
// and a malformed one like "abc", so routes don't have to handle both.
//   const user = await findByIdOr404(User, req.params.id, 'User')
export async function findByIdOr404(Model, id, label) {
  // A MongoDB id is 24 hexadecimal characters
  const doc = /^[a-f\d]{24}$/i.test(id) ? await Model.findById(id) : null
  if (!doc) throw new HttpError(404, `${label} not found`)
  return doc
}
