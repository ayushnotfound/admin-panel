import { ROLES, PERMISSIONS, rolePermissions } from '../config/roles.js'

// GET /api/roles — the whole "who may do what" table, for the Settings page
export function getRoles(req, res) {
  res.json({
    roles: ROLES,
    permissions: Object.entries(PERMISSIONS).map(([key, label]) => ({ key, label })),
    rolePermissions,
  })
}
