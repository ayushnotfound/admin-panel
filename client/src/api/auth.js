import { apiFetch } from './client'

// Talks to our server's /auth endpoints (see server/API.md, section 4).
// Login, "who am I?", profile and password changes all answer with the same "session":
//   { user: { id, name, email, role, phone, ... }, permissions: [...], assignableRoles: [...] }
// The server sets/clears the login cookies itself — there's nothing to store here.

export function loginRequest(email, password) {
  return apiFetch('/auth/login', { method: 'POST', body: { email, password } })
}

// "Who am I?" → the session, or { user: null } when nobody is logged in
export function getSession() {
  return apiFetch('/auth/me')
}

export function logoutRequest() {
  return apiFetch('/auth/logout', { method: 'POST' })
}

// Change your own name / phone → the updated session
export function updateProfileRequest(changes) {
  return apiFetch('/auth/me', { method: 'PATCH', body: changes })
}

// → the updated session (and new cookies; other devices get logged out)
export function changePasswordRequest(currentPassword, newPassword) {
  return apiFetch('/auth/change-password', { method: 'POST', body: { currentPassword, newPassword } })
}
