import { useNavigate } from 'react-router-dom'
import { useTheme } from '../context/ThemeContext'
import { useAuth } from '../context/AuthContext'
import './Topbar.css'

function Topbar({ title, onMenuClick, isSidebarOpen }) {
  // Read the theme and the logged-in user straight from context — no props needed
  const { theme, toggleTheme } = useTheme()
  const { user, logout } = useAuth()
  const navigate = useNavigate()

  // "Emily Johnson" → "EJ" for the round avatar
  const initials = user.name
    .split(' ')
    .map((word) => word[0])
    .join('')

  const handleLogout = () => {
    logout()
    navigate('/login', { replace: true })
  }

  return (
    <header className="topbar">
      <div className="topbar-left">
        {/* ☰ Hamburger button — only visible on mobile (see CSS) */}
        <button
          className="topbar-menu-btn"
          onClick={onMenuClick}
          aria-label="Open menu"
          aria-expanded={isSidebarOpen}
        >
          ☰
        </button>
        <h1 className="topbar-title">{title}</h1>
      </div>

      <div className="topbar-user">
        <button
          className="topbar-theme-btn"
          onClick={toggleTheme}
          aria-label={theme === 'light' ? 'Switch to dark mode' : 'Switch to light mode'}
          title={theme === 'light' ? 'Dark mode' : 'Light mode'}
        >
          {theme === 'light' ? '🌙' : '☀️'}
        </button>

        <div className="topbar-user-info">
          <span className="topbar-user-name">{user.name}</span>
          <span className="topbar-user-role">{user.role}</span>
        </div>
        <div className="topbar-avatar" aria-hidden="true">
          {initials}
        </div>

        <button className="btn btn-small" onClick={handleLogout}>
          Log out
        </button>
      </div>
    </header>
  )
}

export default Topbar
