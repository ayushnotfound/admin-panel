import { Navigate, Outlet, useLocation } from 'react-router-dom'
import { useAuth } from '../context/AuthContext'

// A "security guard" in front of pages.
//  - Still checking the login?        → wait (show "Loading…")
//  - Not logged in?                   → send to /login (and remember where they wanted to go)
//  - Has a temporary password?        → send to /change-password first
//  - Missing the permission?          → send to /unauthorized
//  - Otherwise                        → show the page (<Outlet />)
// (This guard is about a nice experience. The real protection is on the server,
//  which checks the same things again on every request.)
function ProtectedRoute({ permission }) {
  const { user, isLoading, can } = useAuth()
  const location = useLocation()

  // Without this, a page refresh would send logged-in users to /login
  // for a split second, before the server answers "yes, you're Ava".
  if (isLoading) {
    return <p className="page-loading">Loading…</p>
  }

  if (!user) {
    return <Navigate to="/login" replace state={{ from: location.pathname }} />
  }

  // Got a temporary password from an admin? Choosing their own comes before anything else.
  if (user.mustChangePassword && location.pathname !== '/change-password') {
    return <Navigate to="/change-password" replace />
  }

  if (permission && !can(permission)) {
    return <Navigate to="/unauthorized" replace />
  }

  return <Outlet />
}

export default ProtectedRoute
