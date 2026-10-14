import { Link } from 'react-router-dom'

// Shown when the URL doesn't match any page (e.g. /abc)
function NotFound() {
  return (
    <div className="card">
      <h2>404 — Page not found</h2>
      <p>The page you are looking for doesn't exist.</p>
      <p>
        <Link to="/dashboard" style={{ color: 'var(--primary)' }}>
          ← Back to Dashboard
        </Link>
      </p>
    </div>
  )
}

export default NotFound
