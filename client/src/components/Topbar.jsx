import { useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { useTheme } from '../context/ThemeContext'
import { useAuth } from '../context/AuthContext'
import './Topbar.css'

function Topbar({ title, onMenuClick, isSidebarOpen }) {
  // Read the theme and the logged-in user straight from context — no props needed
  const { theme, toggleTheme } = useTheme()
  const { user, logout } = useAuth()
  const navigate = useNavigate()
  const [isLoggingOut, setIsLoggingOut] = useState(false)

  // "Ava Admin" → "AA" for the round avatar (at most 2 letters)
  const initials = user.name
    .split(' ')
    .map((word) => word[0])
    .join('')
    .slice(0, 2)

  // Wait for the server to end the session BEFORE leaving, so the cookies are really gone
  const handleLogout = async () => {
    setIsLoggingOut(true)
    await logout()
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

        {/* Name + avatar are a shortcut to "My profile" */}
        <Link to="/profile" className="topbar-profile-link" title="My profile">
          <div className="topbar-user-info">
            <span className="topbar-user-name">{user.name}</span>
            <span className="topbar-user-role">{user.role}</span>
          </div>
          <div className="topbar-avatar" aria-hidden="true">
            {initials}
          </div>
        </Link>

        <button className="btn btn-small" onClick={handleLogout} disabled={isLoggingOut}>
          {isLoggingOut ? 'Logging out…' : 'Log out'}
        </button>
      </div>
    </header>
  )
}

export default Topbar
