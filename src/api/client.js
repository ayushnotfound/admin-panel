// The one place that talks to the API.
// Every request goes through apiFetch(), so the base URL, the login token,
// renewing expired tokens and error handling are written once instead of in every component.

// Comes from the .env file. Switching to a real backend = change that one line.
const BASE_URL = import.meta.env.VITE_API_URL

// How long an access token lasts before it expires (and gets renewed automatically)
export const SESSION_MINUTES = 60

// How long we wait for the server before giving up (15 seconds).
// Without a limit, a stuck server would leave "Signing in…" spinning forever.
const REQUEST_TIMEOUT_MS = 15_000

// ----- Token storage -----
// The "pass" we get after logging in. We keep ONLY the tokens in localStorage,
// never the user — the user (and their role) is always asked fresh from the API.
// (A real app would use an httpOnly cookie set by its own server.)
const ACCESS_TOKEN_KEY = 'accessToken'
const REFRESH_TOKEN_KEY = 'refreshToken'

export function saveTokens({ accessToken, refreshToken }) {
  localStorage.setItem(ACCESS_TOKEN_KEY, accessToken)
  localStorage.setItem(REFRESH_TOKEN_KEY, refreshToken)
}

export function clearTokens() {
  localStorage.removeItem(ACCESS_TOKEN_KEY)
  localStorage.removeItem(REFRESH_TOKEN_KEY)
}

export const getAccessToken = () => localStorage.getItem(ACCESS_TOKEN_KEY)
const getRefreshToken = () => localStorage.getItem(REFRESH_TOKEN_KEY)

// ----- "Session is over" alarm -----
// AuthContext plugs a function in here. We ring it when the tokens can't be renewed,
// so the app logs out and sends the user to /login.
let onSessionExpired = null

export function setSessionExpiredHandler(handler) {
  onSessionExpired = handler
}

// ----- One single request -----
// Sends the request once and returns the JSON, or throws an Error with a readable
// message and the HTTP `status` (e.g. error.status === 401).
async function request(path, { method = 'GET', body } = {}) {
  const headers = {}
  if (body) headers['Content-Type'] = 'application/json'

  // Read the token at call time, so a retry after a refresh uses the NEW token
  const token = getAccessToken()
  if (token) headers.Authorization = `Bearer ${token}`

  let response
  let data
  try {
    response = await fetch(`${BASE_URL}${path}`, {
      method,
      headers,
      body: body ? JSON.stringify(body) : undefined,
      // Like a kitchen timer: if the server hasn't finished answering in time, cancel the request
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    })

    // Some responses may not be JSON — don't crash on those (but a timeout still counts)
    data = await response.json().catch((error) => {
      if (error.name === 'TimeoutError') throw error
      return null
    })
  } catch (error) {
    if (error.name === 'TimeoutError') {
      throw new Error('The server is taking too long to answer. Please try again.')
    }
    // Otherwise there was no answer at all (offline, server down)
    throw new Error("Can't reach the server. Check your internet connection.")
  }

  if (!response.ok) {
    // DummyJSON errors look like { message: "Invalid credentials" }
    const error = new Error(data?.message || `Request failed (${response.status})`)
    error.status = response.status
    throw error
  }

  return data
}

// ----- Renewing an expired token -----
// Like swapping an expired day-pass for a new one at the front desk, using the refresh token.
// If 3 requests fail at the same moment, they all wait for this ONE refresh
// instead of starting 3 (many real servers only accept each refresh token once).
let refreshInProgress = null

function refreshSession() {
  const refreshToken = getRefreshToken()
  if (!refreshToken) return Promise.resolve(false)

  if (!refreshInProgress) {
    refreshInProgress = request('/auth/refresh', {
      method: 'POST',
      body: { refreshToken, expiresInMins: SESSION_MINUTES },
    })
      .then((tokens) => {
        saveTokens(tokens)
        return true
      })
      .catch(() => false) // refresh token expired or fake → can't renew
      .finally(() => {
        refreshInProgress = null
      })
  }
  return refreshInProgress
}

// ----- The request helper every component uses -----
// Usage: const data = await apiFetch('/users/1', { method: 'PATCH', body: { firstName: 'Ana' } })
//  - `body` is a plain object; we turn it into JSON for you
//  - if we have a token, it's sent as "Authorization: Bearer <token>"
//  - token expired (401)? We renew it once and repeat the request — the user never notices
//  - on failure it throws an Error with a readable message and the HTTP `status`
export async function apiFetch(path, options) {
  try {
    return await request(path, options)
  } catch (error) {
    // Only an expired/invalid token (401) is worth a refresh. A wrong password at login isn't.
    if (error.status !== 401 || path === '/auth/login') throw error

    if (await refreshSession()) {
      return request(path, options) // try again, now with the new token
    }

    // Couldn't renew → the session is really over
    clearTokens()
    onSessionExpired?.()
    throw error
  }
}
