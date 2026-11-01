// Who may do what. This file is the SINGLE source of truth for permissions:
// the routes check it, and React receives the logged-in user's list from
// GET /api/auth/me — the browser never keeps its own copy.
// (Full table with explanations: server/API.md, section 2.)

// Highest first — the order used in tables and role drop-downs
export const ROLES = ['admin', 'manager', 'employee']

// ----- Roles that no longer exist, but are still in the database -----
// `viewer` was a fourth, read-only role until Phase 18. The accounts that had it were
// DEACTIVATED, not deleted: their orders, stock movements and activity entries name them,
// and deleting the user would leave all of that history pointing at nobody.
//
// So the value lives on in the `role` field of those documents, and this list is how the rest
// of the app recognises it as history rather than as a role:
//   * it is not in ROLES, so it is in no dropdown and no `assignableRoles`;
//   * zod validates against ROLES, so `role: "viewer"` is a 400;
//   * `rolePermissions` has no entry for it, so `permissionsFor('viewer')` is [];
//   * login and requireAuth refuse it outright.
export const LEGACY_ROLES = ['viewer']

// Is this a role the app still supports? Anything else is history (see LEGACY_ROLES).
export const isSupportedRole = (role) => ROLES.includes(role)

// A role's "rank" decides who may manage whom: you can only manage people ranked below you
// (admins are the exception — see assignableRolesFor below). A legacy role has no rank at
// all, which is deliberate: it cannot be above or below anybody.
const RANK = { employee: 1, manager: 2, admin: 3 }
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
  manage_customers: 'Add & edit customer records',
  manage_discounts: 'Create & edit discount codes',
  export_data: 'Download CSV exports',
  view_users: 'View users',
  manage_users: 'Add, edit & deactivate users',
  delete_users: 'Delete users',
  view_activity: 'View activity log',
  create_chat_groups: 'Create group chats',
  manage_settings: 'Open settings',
}

// Each role builds on the one below it, like levels in a game:
// a manager can do everything an employee can, plus a bit more.
//
// Employee is the floor now that `viewer` is gone, and it is a WORKING floor: everybody who
// can log in can take an order and move it along. adjust_stock sits here too — in a real
// shop, the people unpacking deliveries and counting shelves are the employees. Prices and
// archiving (manage_products) stay with managers.
// manage_customers is here for the same reason as adjust_stock: the person at the counter is
// the one who hears "my new number is...", and who writes down the details of somebody who
// hasn't bought anything yet. SEEING customers isn't in any of these lists, because the
// Customers page has no permission of its own — it uses view_orders (API.md, section 10).
const employee = ['view_reports', 'view_products', 'view_orders', 'create_orders', 'update_orders', 'adjust_stock', 'manage_customers']
// Taking a return means paying money back, so it stops at manager — the same level as cancelling
// A CSV holds hundreds of customers' details in one file that leaves the building, so
// downloading one stops at manager — even though everyone can SEE the same numbers on screen.
// Chat itself needs no permission — everybody with an account can be messaged, or a shop
// has a broken phone. STARTING A GROUP is the part that stops at manager: a group is a thing
// with members and a name that somebody has to look after.
const manager = [...employee, 'manage_products', 'cancel_orders', 'manage_returns', 'manage_discounts', 'export_data', 'view_users', 'manage_users', 'create_chat_groups']
const admin = Object.keys(PERMISSIONS) // everything

// No `viewer` key on purpose: permissionsFor falls back to [], so a legacy account can do
// nothing at all even if one somehow reached a request.
export const rolePermissions = { admin, manager, employee }

export const permissionsFor = (role) => rolePermissions[role] ?? []

export const hasPermission = (role, permission) => permissionsFor(role).includes(permission)

// The roles this person may give to other users:
//  - admin   → every role (admins can manage everyone, even other admins)
//  - manager → only the roles below their own: employee
//  - anyone without 'manage_users' → none
export function assignableRolesFor(role) {
  if (role === 'admin') return [...ROLES]
  if (!hasPermission(role, 'manage_users')) return []
  return ROLES.filter((r) => roleRank(r) < roleRank(role))
}
