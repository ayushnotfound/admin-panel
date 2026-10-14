import { useTheme } from '../context/ThemeContext'
import { rolePermissions } from '../data/accounts'
import './Settings.css'

// All permissions that exist, with a readable name
const permissionNames = {
  view_reports: 'View dashboard & reports',
  view_users: 'View users',
  edit_users: 'Edit users',
  delete_users: 'Delete users',
  manage_settings: 'Open settings',
  manage_roles: "Change users' roles",
}
const roles = Object.keys(rolePermissions) // ['admin', 'manager', 'viewer']

// Settings page — only admins can open it (see App.jsx)
function Settings() {
  // Same context as the Topbar button — so both always stay in sync
  const { theme, toggleTheme } = useTheme()

  return (
    <div className="settings">
      <div className="card">
        <h2>Appearance</h2>

        <div className="settings-row">
          <div>
            <p className="settings-label">Dark mode</p>
            <p className="settings-hint">Your choice is saved in this browser.</p>
          </div>

          {/* A checkbox styled to look like an on/off switch */}
          <label className="switch">
            <input type="checkbox" checked={theme === 'dark'} onChange={toggleTheme} aria-label="Dark mode" />
            <span className="switch-slider" />
          </label>
        </div>
      </div>

      {/* Read-only overview of role-based access (built from data/accounts.js) */}
      <div className="card">
        <h2>Roles &amp; permissions</h2>
        <p className="settings-hint">What each role is allowed to do in this app.</p>

        <div className="table-wrapper">
          <table className="table">
            <thead>
              <tr>
                <th>Permission</th>
                {roles.map((role) => (
                  <th key={role} className="settings-role">
                    {role}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {Object.entries(permissionNames).map(([key, name]) => (
                <tr key={key}>
                  <td>{name}</td>
                  {roles.map((role) => (
                    <td key={role}>
                      {rolePermissions[role].includes(key) ? (
                        <span className="badge badge-up">✓ Yes</span>
                      ) : (
                        <span className="badge badge-neutral">✕ No</span>
                      )}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  )
}

export default Settings
