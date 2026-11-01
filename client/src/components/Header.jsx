import { Link } from 'react-router-dom'
import NotificationBell from './NotificationBell'
import { useTheme } from '../context/ThemeContext'
import { useAuth } from '../context/AuthContext'
import { initialsFrom } from '../utils/people'
import './Header.css'

/**
 * The strip across the top of the page.
 *
 * It used to hold the navigation as well, which made it the busiest component
 * in the app. Now that the links live in the Sidebar next door, this is back
 * to being a thin title bar: what page you are on, on the left; the bell, the
 * theme switch and your avatar on the right.
 *
 * The bell keeps itself to itself — it asks the server what has happened and
 * owns its own panel — so all the header does is give it a place to stand.
 *
 * The one piece of navigation left here is the hamburger, and it doesn't own
 * the menu — it only reports the click up to Layout, which is the parent the
 * header and the sidebar have in common.
 */
function Header({ title, isNavOpen, onMenuToggle }) {
  const { theme, toggleTheme } = useTheme()
  const { user } = useAuth()

  // "Ava Admin" → "AA" for the round avatar (the sidebar footer uses the same helper)
  const initials = initialsFrom(user.name)

  return (
    <header className="header">
      {/* ☰ — only visible on narrow screens, where the sidebar is a drawer
          rather than a column that is always there (see the CSS). */}
      <button
        className="header-menu-btn"
        onClick={onMenuToggle}
        aria-label={isNavOpen ? 'Close menu' : 'Open menu'}
        aria-expanded={isNavOpen}
      >
        {isNavOpen ? '✕' : '☰'}
      </button>

      {/* The name of the current page. This used to sit on the page itself,
          under the header; with the nav row gone there is room for it here,
          which is also where the eye looks for it. */}
      <h1 className="header-title">{title}</h1>

      <div className="header-user">
        {/* Furthest from the avatar, because it is about the shop rather than
            about you — and first in the tab order of the three, since it is the
            one with something new to say. */}
        <NotificationBell />

        <button
          className="header-theme-btn"
          onClick={toggleTheme}
          aria-label={theme === 'light' ? 'Switch to dark mode' : 'Switch to light mode'}
          title={theme === 'light' ? 'Dark mode' : 'Light mode'}
        >
          {theme === 'light' ? '🌙' : '☀️'}
        </button>

        {/* The avatar is a shortcut to "My profile". The name and role are not
            repeated here — they are in the sidebar footer, always visible. */}
        {/* The initials are decorative ("AA" tells a screen reader nothing),
            so they are hidden and the link carries the real name instead. */}
        <Link to="/profile" className="header-profile-link" title="My profile" aria-label="My profile">
          <span className="header-avatar" aria-hidden="true">
            {initials}
          </span>
        </Link>
      </div>
    </header>
  )
}

export default Header
