import { useEffect, useState } from 'react'
import StoreDetailsForm from '../components/StoreDetailsForm'
import { useTheme } from '../context/ThemeContext'
import { getRoles } from '../api/roles'
import './Settings.css'

// Settings page — only admins can open it (see App.jsx)
function Settings() {
  // Same context as the Topbar button — so both always stay in sync
  const { theme, toggleTheme } = useTheme()

  // The roles table comes from the server (GET /api/roles), the single source of truth:
  //   { roles: ['admin', ...], permissions: [{ key, label }], rolePermissions: { admin: [...], ... } }
  const [table, setTable] = useState(null)
  const [loadError, setLoadError] = useState('')

  useEffect(() => {
    let ignore = false // see AuthContext for why
    getRoles()
      .then((data) => {
        if (!ignore) setTable(data)
      })
      .catch((error) => {
        if (!ignore) setLoadError(error.message)
      })
    return () => {
      ignore = true
    }
  }, [])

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

      {/* The shop's own details — they end up on every invoice */}
      <div className="card">
        <h2>Shop details &amp; tax</h2>
        <p className="settings-hint">Printed at the top of every invoice, and the tax added to new orders.</p>
        <StoreDetailsForm />
      </div>

      {/* Read-only overview of role-based access */}
      <div className="card">
        <h2>Roles &amp; permissions</h2>
        <p className="settings-hint">What each role is allowed to do. The server checks these on every request.</p>

        {loadError && (
          <p className="alert alert-error settings-table-message" role="alert">
            Couldn't load the roles: {loadError}
          </p>
        )}
        {!table && !loadError && <p className="settings-hint settings-table-message">Loading…</p>}

        {table && (
          <div className="table-wrapper">
            <table className="table">
              <thead>
                <tr>
                  <th>Permission</th>
                  {table.roles.map((role) => (
                    <th key={role} className="settings-role">
                      {role}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {table.permissions.map(({ key, label }) => (
                  <tr key={key}>
                    <td>{label}</td>
                    {table.roles.map((role) => (
                      <td key={role}>
                        {table.rolePermissions[role].includes(key) ? (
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
        )}
      </div>
    </div>
  )
}

export default Settings
