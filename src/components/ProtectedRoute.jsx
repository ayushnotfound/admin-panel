import { Navigate, Outlet, useLocation } from 'react-router-dom'
import { useAuth } from '../context/AuthContext'

// A "security guard" in front of pages.
//  - Still checking the login? → wait (show "Loading…")
//  - Not logged in?            → send to /login (and remember where they wanted to go)
//  - Missing the permission?   → send to /unauthorized
//  - Otherwise                 → show the page (<Outlet />)
function ProtectedRoute({ permission }) {
  const { user, isLoading, can } = useAuth()
  const location = useLocation()

  // Without this, a page refresh would send logged-in users to /login
  // for a split second, before the API answers "yes, you're Emily".
  if (isLoading) {
    return <p className="page-loading">Loading…</p>
  }

  if (!user) {
    return <Navigate to="/login" replace state={{ from: location.pathname }} />
  }

  if (permission && !can(permission)) {
    return <Navigate to="/unauthorized" replace />
  }

  return <Outlet />
}

export default ProtectedRoute
