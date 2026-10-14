import { useState } from 'react'
import { Navigate, useLocation, useNavigate } from 'react-router-dom'
import { useAuth } from '../context/AuthContext'
import { testAccounts } from '../data/accounts'
import './Login.css'

function Login() {
  const { user, isLoading, login } = useAuth()
  const navigate = useNavigate()
  const location = useLocation()

  // "Controlled inputs": React state is the single source of truth for the fields
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')
  const [isSubmitting, setIsSubmitting] = useState(false) // waiting for the API?

  // The page the user wanted before being sent to login (or the dashboard)
  const redirectTo = location.state?.from || '/dashboard'

  // Still checking a saved login? Don't flash the form.
  if (isLoading) {
    return <p className="page-loading">Loading…</p>
  }

  // Already logged in? No need to see this page.
  if (user) {
    return <Navigate to={redirectTo} replace />
  }

  // `async` because logging in now means waiting for the API to answer
  const handleSubmit = async (event) => {
    event.preventDefault() // stop the browser from reloading the page
    setError('')
    setIsSubmitting(true)

    try {
      await login(username, password)
      navigate(redirectTo, { replace: true })
    } catch (err) {
      // 400 = the API said "Invalid credentials". Anything else (offline...) → show its message.
      setError(
        err.status === 400 ? 'Wrong username or password. Try one of the test accounts below.' : err.message,
      )
      setIsSubmitting(false)
    }
  }

  // Fill the form with a test account (handy for demos)
  const fillAccount = (account) => {
    setUsername(account.username)
    setPassword(account.password)
    setError('')
  }

  return (
    <div className="login-page">
      <div className="card login-card">
        <p className="login-logo">⚡ AdminPanel</p>
        <h1 className="login-title">Sign in</h1>

        <form onSubmit={handleSubmit} className="login-form">
          <label className="login-field">
            <span>Username</span>
            <input
              className="input"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              autoComplete="username"
              required
            />
          </label>

          <label className="login-field">
            <span>Password</span>
            <input
              className="input"
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              autoComplete="current-password"
              required
            />
          </label>

          {error && (
            <p className="login-error" role="alert">
              {error}
            </p>
          )}

          {/* Disabled while waiting, so a double-click can't send two logins */}
          <button type="submit" className="btn btn-primary" disabled={isSubmitting}>
            {isSubmitting ? 'Signing in…' : 'Sign in'}
          </button>
        </form>

        <div className="login-accounts">
          <p className="login-accounts-title">Test accounts</p>
          {testAccounts.map((account) => (
            <div key={account.username} className="login-account">
              <div>
                <span className="login-account-role">{account.role}</span>
                <span className="login-account-creds">
                  {account.username} / {account.password}
                </span>
              </div>
              <button type="button" className="btn btn-small" onClick={() => fillAccount(account)}>
                Use
              </button>
            </div>
          ))}
        </div>
      </div>
    </div>
  )
}

export default Login
