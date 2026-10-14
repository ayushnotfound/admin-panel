// One DummyJSON test account per role, shown on the Login page for quick demos.
// These are public practice accounts (listed on dummyjson.com) — the real
// password check happens on the API, not here.
// ⚠️ Never put real passwords in frontend code.
export const testAccounts = [
  { username: 'emilys', password: 'emilyspass', name: 'Emily Johnson', role: 'admin' },
  { username: 'oliviaw', password: 'oliviawpass', name: 'Olivia Wilson', role: 'manager' },
  { username: 'averyp', password: 'averyppass', name: 'Avery Perez', role: 'viewer' },
]

// What each role is allowed to do.
// Components ask "can the user do X?" instead of checking role names everywhere.
export const rolePermissions = {
  admin: ['view_reports', 'view_users', 'edit_users', 'delete_users', 'manage_settings', 'manage_roles'],
  manager: ['view_reports', 'view_users', 'edit_users'],
  viewer: ['view_reports', 'view_users'],
}

// DummyJSON calls the roles differently, so we translate them in this ONE place.
//   API role  →  our role
export const roleFromApi = {
  admin: 'admin',
  moderator: 'manager',
  user: 'viewer',
}

// The opposite direction, for sending a role change back to the API: 'manager' → 'moderator'
export const roleToApi = Object.fromEntries(
  Object.entries(roleFromApi).map(([apiRole, ourRole]) => [ourRole, apiRole]),
)
