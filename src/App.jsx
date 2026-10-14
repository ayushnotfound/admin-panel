import { Routes, Route, Navigate } from 'react-router-dom'
import Layout from './components/Layout'
import ProtectedRoute from './components/ProtectedRoute'
import Login from './pages/Login'
import Dashboard from './pages/Dashboard'
import Users from './pages/Users'
import Settings from './pages/Settings'
import Unauthorized from './pages/Unauthorized'
import NotFound from './pages/NotFound'

// App is the root component — here we map each URL to a page.
function App() {
  return (
    <Routes>
      {/* Public page — anyone can see it */}
      <Route path="/login" element={<Login />} />

      {/* Everything below needs a logged-in user */}
      <Route element={<ProtectedRoute />}>
        {/* ...and is shown inside the Layout frame */}
        <Route element={<Layout />}>
          {/* "/" has no page of its own, so send the user to the dashboard */}
          <Route path="/" element={<Navigate to="/dashboard" replace />} />

          {/* Each page also checks a permission (see data/accounts.js) */}
          <Route element={<ProtectedRoute permission="view_reports" />}>
            <Route path="/dashboard" element={<Dashboard />} />
          </Route>
          <Route element={<ProtectedRoute permission="view_users" />}>
            <Route path="/users" element={<Users />} />
          </Route>
          <Route element={<ProtectedRoute permission="manage_settings" />}>
            <Route path="/settings" element={<Settings />} />
          </Route>

          <Route path="/unauthorized" element={<Unauthorized />} />
          {/* "*" matches any URL not listed above */}
          <Route path="*" element={<NotFound />} />
        </Route>
      </Route>
    </Routes>
  )
}

export default App
