// The one place that talks to our API.
// Every request goes through apiFetch(), so the base URL, renewing an expired login
// and error handling are written once instead of in every component.

// Where our own Express API lives. Comes from the .env file; if that's missing we use
// "/api" (same website — in development Vite forwards it to the server).
const BASE_URL = import.meta.env.VITE_API_URL || '/api'

// How long we wait for the server before giving up (15 seconds).
// Without a limit, a stuck server would leave "Signing in…" spinning forever.
const REQUEST_TIMEOUT_MS = 15_000

// ----- Where are the login tokens? -----
// Not here! The server puts them in two httpOnly cookies. The browser stores them and
// sends them along with every request to our website by itself — our JavaScript can't
// even read them, so a malicious script can't steal them either.

// ----- "Session is over" alarm -----
// AuthContext plugs a function in here. We ring it when the login can't be renewed,
// so the app logs out and sends the user to /login.
let onSessionExpired = null

export function setSessionExpiredHandler(handler) {
  onSessionExpired = handler
}

// ----- One single request -----
// Sends the request once and returns the JSON, or throws an Error with:
//   error.message → readable text to show the user
//   error.status  → the HTTP status, e.g. 401
//   error.errors  → problems per form field, e.g. { email: 'Enter a valid email address' }
//   error.code    → a fixed word for special cases, e.g. 'PASSWORD_CHANGE_REQUIRED'
async function request(path, { method = 'GET', body } = {}) {
  const headers = {}
  if (body) headers['Content-Type'] = 'application/json'

  let response
  let data
  try {
    response = await fetch(`${BASE_URL}${path}`, {
      method,
      headers,
      body: body ? JSON.stringify(body) : undefined,
      // Send our login cookies with the request — but only to our own website.
      // ('same-origin' is the default; written out so you can see where cookies come in.)
      credentials: 'same-origin',
      // Like a kitchen timer: if the server hasn't finished answering in time, cancel the request
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    })

    // Some responses have no JSON (e.g. 204 "No Content") — don't crash on those (but a timeout still counts)
    data = await response.json().catch((error) => {
      if (error.name === 'TimeoutError') throw error
      return null
    })
  } catch (error) {
    if (error.name === 'TimeoutError') {
      throw new Error('The server is taking too long to answer. Please try again.')
    }
    // Otherwise there was no answer at all (offline)
    throw new Error("Can't reach the server. Check your internet connection.")
  }

  if (!response.ok) {
    // Our server always sends errors as { message, errors?, code? } (see server/API.md).
    // No message at all + 502/503/504 = the Vite proxy couldn't reach the Express server.
    const fallback =
      response.status >= 502 && response.status <= 504
        ? "The server isn't answering right now. Please try again in a moment."
        : `Request failed (${response.status})`
    const error = new Error(data?.message || fallback)
    error.status = response.status
    error.errors = data?.errors ?? {}
    error.code = data?.code
    throw error
  }

  return data
}

// ----- Renewing an expired login -----
// Like swapping an expired day pass for a new one at the front desk: the browser sends
// the refresh cookie and the server answers with fresh cookies.
// If 3 requests fail at the same moment, they all wait for this ONE refresh instead of starting 3.
let refreshInProgress = null

function refreshSession() {
  if (!refreshInProgress) {
    refreshInProgress = request('/auth/refresh', { method: 'POST' })
      .then(() => true)
      .catch(() => false) // refresh cookie missing, expired or cancelled → can't renew
      .finally(() => {
        refreshInProgress = null
      })
  }
  return refreshInProgress
}

// ----- Building "?search=ava&page=2" -----
// { search: 'ava', role: '', page: 2 } → "?search=ava&page=2"
// Empty values are left out, so the server uses its defaults for them.
// URLSearchParams also escapes special characters ("a&b" → "a%26b").
export function toQueryString(params) {
  const query = new URLSearchParams()
  for (const [key, value] of Object.entries(params)) {
    if (value !== '' && value !== null && value !== undefined) query.set(key, value)
  }
  const text = query.toString()
  return text ? `?${text}` : ''
}

// A 401 from these can't be fixed by renewing the login (e.g. a wrong password at login)
const NO_REFRESH_PATHS = ['/auth/login', '/auth/refresh', '/auth/logout']

// ----- The request helper every component uses -----
// Usage: const data = await apiFetch('/users/1', { method: 'PATCH', body: { name: 'Ana' } })
//  - `body` is a plain object; we turn it into JSON for you
//  - login expired (401)? We renew it once and repeat the request — the user never notices
//  - on failure it throws an Error (see request() above for what it contains)
export async function apiFetch(path, options) {
  try {
    return await request(path, options)
  } catch (error) {
    if (error.status !== 401 || NO_REFRESH_PATHS.includes(path)) throw error

    if (await refreshSession()) {
      return request(path, options) // try again, now with the new cookie
    }

    // Couldn't renew → the session is really over (the server already removed the cookies)
    onSessionExpired?.()
    throw error
  }
}
