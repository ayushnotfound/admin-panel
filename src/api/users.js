import { apiFetch } from './client'
import { roleFromApi, roleToApi } from '../data/accounts'

// Only ask for the fields the table needs (DummyJSON sends ~30 per user otherwise)
const USER_FIELDS = 'firstName,lastName,email,role,phone,company'

// All users in one go. `limit=0` means "no limit" → all 208.
// We then search / sort / paginate them in the browser, like before.
export async function getUsers() {
  const data = await apiFetch(`/users?limit=0&select=${USER_FIELDS}`)
  return data.users.map(toAppUser)
}

// Save changes to one user. `changes` uses OUR shape: { name, email, role? }
// (leave `role` out when it must not change). Returns the updated user from the API.
// ⚠️ DummyJSON only pretends to save — the change is gone after a page refresh.
export async function updateUser(id, changes) {
  // Our single "name" field → the API's firstName + lastName ("Olivia Wilson-Test" → "Olivia" + "Wilson-Test")
  const [firstName, ...rest] = changes.name.trim().split(/\s+/)
  const body = { firstName, lastName: rest.join(' '), email: changes.email }
  if (changes.role) body.role = roleToApi[changes.role] // 'manager' → 'moderator'

  const apiUser = await apiFetch(`/users/${id}`, { method: 'PATCH', body })
  return toAppUser(apiUser)
}

// Delete one user. ⚠️ Also only pretended by DummyJSON.
export async function deleteUser(id) {
  await apiFetch(`/users/${id}`, { method: 'DELETE' })
}

// The "adapter": turns a DummyJSON user into the shape our pages use.
// If the API ever changes, only this function needs updating — not every component.
//   { firstName: 'Olivia', lastName: 'Wilson', role: 'moderator', company: { name: 'Acme' } }
//   → { name: 'Olivia Wilson', role: 'manager', company: 'Acme' }
function toAppUser(apiUser) {
  return {
    id: apiUser.id,
    name: `${apiUser.firstName} ${apiUser.lastName}`,
    email: apiUser.email,
    role: roleFromApi[apiUser.role] ?? 'viewer', // unknown role → the safest one
    phone: apiUser.phone ?? '',
    company: apiUser.company?.name ?? '',
  }
}
