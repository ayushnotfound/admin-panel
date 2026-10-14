import { apiFetch, toQueryString } from './client'

// Talks to our server's /users endpoints (see server/API.md, section 6).
// The server does the searching, sorting and paging, and checks every rule —
// the page only shows what it's given.

// One page of users → { items, total, page, pages, limit }
// params: { search, role, status, sort, order, page, limit } (empty ones are left out)
export function getUsers(params) {
  return apiFetch(`/users${toQueryString(params)}`)
}

// fields: { name, email, role, phone } → { user, temporaryPassword }
// The temporary password is made up by the server and shown only this once.
export function createUser(fields) {
  return apiFetch('/users', { method: 'POST', body: fields })
}

// Send only the fields that changed → the saved user
export async function updateUser(id, changes) {
  const data = await apiFetch(`/users/${id}`, { method: 'PATCH', body: changes })
  return data.user
}

// → a new temporary password (the person is logged out everywhere)
export async function resetUserPassword(id) {
  const data = await apiFetch(`/users/${id}/reset-password`, { method: 'POST' })
  return data.temporaryPassword
}

export function deleteUser(id) {
  return apiFetch(`/users/${id}`, { method: 'DELETE' })
}
