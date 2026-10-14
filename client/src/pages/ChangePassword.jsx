import { Navigate } from 'react-router-dom'
import ChangePasswordForm from '../components/ChangePasswordForm'
import { useAuth } from '../context/AuthContext'
import './Login.css' // same centred-card look as the login page
import './ChangePassword.css'

// Shown after logging in with a TEMPORARY password (given by an admin).
// ProtectedRoute sends the user here and nowhere else until they choose their own password —
// the server blocks every other request until then, too.
function ChangePassword() {
  const { user, logout } = useAuth()

  // Nothing to do here once the password is changed (or for everyone else).
  // This is also how the page "moves on" after success: the session updates,
  // mustChangePassword becomes false, and we go to the start page.
  if (!user.mustChangePassword) {
    return <Navigate to="/" replace />
  }

  const firstName = user.name.split(' ')[0]

  return (
    <div className="login-page">
      <div className="card login-card">
        <p className="login-logo">⚡ AdminPanel</p>
        <h1 className="login-title">Choose your password</h1>
        <p className="change-password-intro">
          Welcome, {firstName}! You signed in with a temporary password. Please choose your own to continue.
        </p>

        <ChangePasswordForm currentLabel="Temporary password" submitLabel="Save and continue" />

        <button type="button" className="btn change-password-logout" onClick={logout}>
          Log out
        </button>
      </div>
    </div>
  )
}

export default ChangePassword
