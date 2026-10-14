import jwt from 'jsonwebtoken'
import { env } from '../config/env.js'

// Login works with two signed "passes" (JWTs), stored in cookies:
//  - access token  = a DAY PASS: shown on every request, expires after 15 minutes
//  - refresh token = the MEMBERSHIP CARD: shown at the front desk (/api/auth/refresh)
//                    to get a new day pass, lasts 7 days
// "Signed" means the server stamps them with a secret key. Anyone can read a JWT,
// but nobody can change or forge one without the key.

export const ACCESS_COOKIE = 'access_token'
export const REFRESH_COOKIE = 'refresh_token'

const ACCESS_TOKEN_MINUTES = 15
const REFRESH_TOKEN_DAYS = 7

// Shared cookie settings:
//  httpOnly         → JavaScript in the browser can't read the cookie, so a malicious script can't steal it
//  sameSite strict  → the browser only sends it with requests that come from OUR website (blocks CSRF attacks)
//  secure           → only sent over HTTPS (on in production; local development uses plain http)
const baseCookie = { httpOnly: true, sameSite: 'strict', secure: env.isProduction }
const accessCookie = { ...baseCookie, path: '/', maxAge: ACCESS_TOKEN_MINUTES * 60 * 1000 }
// The refresh cookie only travels to /api/auth/... — the fewer places a key goes, the safer
const refreshCookie = { ...baseCookie, path: '/api/auth', maxAge: REFRESH_TOKEN_DAYS * 24 * 60 * 60 * 1000 }

// Give the browser fresh passes (after login, a password change, or a refresh)
export function setAuthCookies(res, user) {
  // `subject` (sub) = whose pass this is. The role is NOT put in the token:
  // it's read from the database on every request, so changes apply immediately.
  const accessToken = jwt.sign({}, env.jwtAccessSecret, {
    subject: user.id,
    expiresIn: `${ACCESS_TOKEN_MINUTES}m`,
  })
  // `ver` = the user's tokenVersion right now. Raising tokenVersion later cancels this token.
  const refreshToken = jwt.sign({ ver: user.tokenVersion }, env.jwtRefreshSecret, {
    subject: user.id,
    expiresIn: `${REFRESH_TOKEN_DAYS}d`,
  })

  res.cookie(ACCESS_COOKIE, accessToken, accessCookie)
  res.cookie(REFRESH_COOKIE, refreshToken, refreshCookie)
}

// Tell the browser to delete both cookies (it needs the same path to find them)
export function clearAuthCookies(res) {
  res.clearCookie(ACCESS_COOKIE, accessCookie)
  res.clearCookie(REFRESH_COOKIE, refreshCookie)
}

// Check a token's signature and expiry date.
// Returns what's inside ({ sub, ver?, iat, exp }), or null if it's missing, fake or expired.
export function readAccessToken(token) {
  return readToken(token, env.jwtAccessSecret)
}

export function readRefreshToken(token) {
  return readToken(token, env.jwtRefreshSecret)
}

function readToken(token, secret) {
  if (!token) return null
  try {
    // Only accept the algorithm we sign with — never let the token choose its own
    return jwt.verify(token, secret, { algorithms: ['HS256'] })
  } catch {
    return null
  }
}
