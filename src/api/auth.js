import { apiFetch, SESSION_MINUTES } from './client'
import { roleFromApi } from '../data/accounts'

// Step 1 of logging in: send username + password, get back the tokens.
// Returns { accessToken, refreshToken }. Throws "Invalid credentials" if wrong.
export async function loginRequest(username, password) {
  const data = await apiFetch('/auth/login', {
    method: 'POST',
    body: { username: username.trim().toLowerCase(), password, expiresInMins: SESSION_MINUTES },
  })
  return { accessToken: data.accessToken, refreshToken: data.refreshToken }
}

// Step 2: "who am I?" — uses the saved token and returns the user WITH their role.
export async function getMe() {
  const apiUser = await apiFetch('/auth/me')
  return toAuthUser(apiUser)
}

// /auth/me returns lots of (fake) private data: password, bank, ssn...
// Like photocopying only the name + photo from an ID card, we copy just what the app needs.
function toAuthUser(apiUser) {
  return {
    id: apiUser.id,
    username: apiUser.username,
    name: `${apiUser.firstName} ${apiUser.lastName}`,
    email: apiUser.email,
    // Translate the API's role name into ours. Unknown role → the safest one (viewer).
    role: roleFromApi[apiUser.role] ?? 'viewer',
    image: apiUser.image,
  }
}
