import { HttpError } from '../utils/HttpError.js'

// Checks the request against zod schemas BEFORE the route's code runs — like a bouncer
// checking IDs at the door, so the code inside can trust what it receives.
//
//   router.post('/login', validate({ body: loginSchema }), login)
//
// The cleaned-up values (trimmed, lower-cased, unknown fields removed) are put in
// req.valid.body / req.valid.query / req.valid.params.
// Why not overwrite req.body? In Express 5 req.query is read-only, so we keep all three
// in one consistent place instead.
//
// Bonus: zod only lets plain strings/numbers through, so nobody can sneak in a MongoDB
// operator like { "email": { "$ne": "" } } (a "NoSQL injection").
export function validate(schemas) {
  return (req, res, next) => {
    req.valid = {}
    for (const [part, schema] of Object.entries(schemas)) {
      const result = schema.safeParse(req[part] ?? {})
      if (!result.success) {
        throw new HttpError(400, 'Please check the highlighted fields', { errors: toFieldErrors(result.error) })
      }
      req.valid[part] = result.data
    }
    next()
  }
}

// zod's list of problems → { email: 'Enter a valid email address', password: '...' }
// (only the first problem per field, so the form shows one message at a time)
function toFieldErrors(zodError) {
  const errors = {}
  for (const issue of zodError.issues) {
    const field = issue.path.join('.') || 'body'
    errors[field] ??= issue.message
  }
  return errors
}
