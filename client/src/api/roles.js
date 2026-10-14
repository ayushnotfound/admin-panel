import { apiFetch } from './client'

// The whole "who may do what" table, for the Settings page (admins only):
//   { roles: ['admin', ...], permissions: [{ key, label }], rolePermissions: { admin: [...], ... } }
export function getRoles() {
  return apiFetch('/roles')
}
