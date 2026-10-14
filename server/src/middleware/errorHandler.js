import mongoose from 'mongoose'
import { HttpError } from '../utils/HttpError.js'

// Runs when no route matched the URL → a JSON 404 instead of Express's default HTML page
export function notFound(req, res, next) {
  next(new HttpError(404, `Route not found: ${req.method} ${req.originalUrl}`))
}

// The ONE place that turns errors into JSON answers, so every error has the same shape:
//   { message: 'Readable text', errors?: { field: 'problem' }, code?: 'SOME_CODE' }
// Express knows this is an error handler because it has 4 parameters.
// (`_next` is unused, but Express needs to see all 4.)
export function errorHandler(err, req, res, _next) {
  const { status, body } = toErrorResponse(err)

  // 500 = a bug on our side. Log the details for us, but never send them to the browser
  // (they can reveal file paths, database info, etc.)
  if (status >= 500) console.error(err)

  res.status(status).json(body)
}

function toErrorResponse(err) {
  // Our own, expected errors (thrown with `new HttpError(...)`)
  if (err instanceof HttpError) {
    return { status: err.status, body: { message: err.message, errors: err.errors, code: err.code } }
  }

  // express.json() couldn't read the body, e.g. '{"email": ' (cut off)
  if (err.type === 'entity.parse.failed') {
    return { status: 400, body: { message: 'The request body is not valid JSON' } }
  }
  if (err.type === 'entity.too.large') {
    return { status: 413, body: { message: 'The request is too large' } }
  }

  // MongoDB "duplicate key": a unique field (like email) already has this value.
  // The unique index is the final guard, even if two requests arrive at the same moment.
  if (err.code === 11000) {
    const field = Object.keys(err.keyValue ?? {})[0] ?? 'value'
    const message = `That ${field} is already in use`
    return { status: 409, body: { message, errors: { [field]: message } } }
  }

  // A value MongoDB can't convert, e.g. /api/users/abc ("abc" is not a valid id)
  if (err instanceof mongoose.Error.CastError) {
    return { status: 400, body: { message: `Invalid ${err.path === '_id' ? 'id' : err.path}` } }
  }

  // A model's own rules failed (normally zod catches problems before we get this far)
  if (err instanceof mongoose.Error.ValidationError) {
    const errors = Object.fromEntries(Object.entries(err.errors).map(([field, e]) => [field, e.message]))
    return { status: 400, body: { message: 'Please check the highlighted fields', errors } }
  }

  // Anything else is a bug
  return { status: 500, body: { message: 'Something went wrong on the server. Please try again.' } }
}
