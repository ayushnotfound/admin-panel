import { useState } from 'react'
import { Navigate, useLocation, useNavigate } from 'react-router-dom'
import { useAuth } from '../context/AuthContext'
import './Login.css'

function Login() {
  const { user, isLoading, login } = useAuth()
  const navigate = useNavigate()
  const location = useLocation()

  // "Controlled inputs": React state is the single source of truth for the fields
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')
  const [isSubmitting, setIsSubmitting] = useState(false) // waiting for the server?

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

  // `async` because logging in means waiting for the server to answer
  const handleSubmit = async (event) => {
    event.preventDefault() // stop the browser from reloading the page
    setError('')
    setIsSubmitting(true)

    try {
      await login(email, password)
      navigate(redirectTo, { replace: true })
    } catch (err) {
      // A field problem ("Enter a valid email address") if there is one,
      // otherwise the general message ("Wrong email or password", "Can't reach the server"…)
      setError(Object.values(err.errors ?? {})[0] || err.message)
      setIsSubmitting(false)
    }
  }

  return (
    <div className="login-page">
      <div className="card login-card">
        <p className="login-logo">⚡ AdminPanel</p>
        <h1 className="login-title">Sign in</h1>

        <form onSubmit={handleSubmit} className="login-form">
          <label className="login-field">
            <span>Email</span>
            {/* autoComplete="username" tells password managers "this is the login name" */}
            <input
              className="input"
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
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
      </div>
    </div>
  )
}

export default Login
