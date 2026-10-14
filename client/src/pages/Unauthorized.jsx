import { Link } from 'react-router-dom'
import { useAuth } from '../context/AuthContext'

// Shown when a logged-in user opens a page their role can't access
function Unauthorized() {
  const { user } = useAuth()

  return (
    <div className="card">
      <h2>403 — Access denied</h2>
      <p>
        Your role (<strong style={{ textTransform: 'capitalize' }}>{user.role}</strong>) doesn't have permission to
        open that page.
      </p>
      <p>
        <Link to="/dashboard" style={{ color: 'var(--primary)' }}>
          ← Back to Dashboard
        </Link>
      </p>
    </div>
  )
}

export default Unauthorized
