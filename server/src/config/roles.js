// Who may do what. This file is the SINGLE source of truth for permissions:
// the routes check it, and React receives the logged-in user's list from
// GET /api/auth/me — the browser never keeps its own copy.
// (Full table with explanations: server/API.md, section 2.)

// Highest first — the order used in tables and role drop-downs
export const ROLES = ['admin', 'manager', 'employee', 'viewer']

// A role's "rank" decides who may manage whom: you can only manage people ranked below you
// (admins are the exception — see assignableRolesFor below).
const RANK = { viewer: 1, employee: 2, manager: 3, admin: 4 }
export const roleRank = (role) => RANK[role] ?? 0

// Every permission, with the readable name shown on the Settings page
export const PERMISSIONS = {
  view_reports: 'View dashboard & reports',
  view_products: 'View products',
  manage_products: 'Add, edit & archive products',
  adjust_stock: 'Adjust stock (deliveries, damage, counts)',
  view_orders: 'View orders',
  create_orders: 'Create orders',
  update_orders: 'Update order status',
  cancel_orders: 'Cancel orders',
  manage_returns: 'Take returns & refund',
  manage_discounts: 'Create & edit discount codes',
  export_data: 'Download CSV exports',
  view_users: 'View users',
  manage_users: 'Add, edit & deactivate users',
  delete_users: 'Delete users',
  view_activity: 'View activity log',
  manage_settings: 'Open settings',
}

// Each role builds on the one below it, like levels in a game:
// an employee can do everything a viewer can, plus a bit more.
const viewer = ['view_reports', 'view_products', 'view_orders']
// adjust_stock starts at employee: in a real shop, the people unpacking deliveries and counting
// shelves are employees. Prices and archiving (manage_products) stay with managers.
const employee = [...viewer, 'create_orders', 'update_orders', 'adjust_stock']
// Taking a return means paying money back, so it stops at manager — the same level as cancelling
// A CSV holds hundreds of customers' details in one file that leaves the building, so
// downloading one stops at manager — even though everyone can SEE the same numbers on screen.
const manager = [...employee, 'manage_products', 'cancel_orders', 'manage_returns', 'manage_discounts', 'export_data', 'view_users', 'manage_users']
const admin = Object.keys(PERMISSIONS) // everything

export const rolePermissions = { admin, manager, employee, viewer }

export const permissionsFor = (role) => rolePermissions[role] ?? []

export const hasPermission = (role, permission) => permissionsFor(role).includes(permission)

// The roles this person may give to other users:
//  - admin   → every role (admins can manage everyone, even other admins)
//  - manager → only the roles below their own: employee, viewer
//  - anyone without 'manage_users' → none
export function assignableRolesFor(role) {
  if (role === 'admin') return [...ROLES]
  if (!hasPermission(role, 'manage_users')) return []
  return ROLES.filter((r) => roleRank(r) < roleRank(role))
}
