// An Error that also carries an HTTP status code.
// Throw it anywhere in a route or middleware:
//
//   throw new HttpError(404, 'User not found')
//   throw new HttpError(400, 'Please check the highlighted fields', { errors: { email: 'Enter a valid email' } })
//
// Express 5 passes thrown errors (even from async functions) to the error handler,
// which turns this into the JSON answer { message, errors?, code? } — see middleware/errorHandler.js.
export class HttpError extends Error {
  constructor(status, message, { errors, code } = {}) {
    super(message)
    this.status = status
    this.errors = errors // { field: 'what is wrong' } for form errors
    this.code = code // a fixed word a program can check, e.g. 'PASSWORD_CHANGE_REQUIRED'
  }
}
