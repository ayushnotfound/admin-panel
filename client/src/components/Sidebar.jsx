import { useEffect, useState } from 'react'
import { Link, NavLink, useNavigate } from 'react-router-dom'
import { useAuth } from '../context/AuthContext'
import { useChat } from '../context/ChatContext'
import { initialsFrom } from '../utils/people'
import './Sidebar.css'

// Small inline SVG icons (no icon library needed).
// Each one is just a few lines drawn on a 24x24 grid.
// `stroke="currentColor"` means they take the colour of their link's text,
// so they light up with the link when it's the active page.
const icons = {
  dashboard: (
    <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2">
      <rect x="3" y="3" width="7" height="9" rx="1" />
      <rect x="14" y="3" width="7" height="5" rx="1" />
      <rect x="14" y="12" width="7" height="9" rx="1" />
      <rect x="3" y="16" width="7" height="5" rx="1" />
    </svg>
  ),
  reports: (
    <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2">
      <path d="M3 3v18h18" />
      <path d="M7 15l4-5 3 3 5-7" />
    </svg>
  ),
  // A little calendar page, for the weekly report
  week: (
    <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2">
      <rect x="3" y="5" width="18" height="16" rx="2" />
      <path d="M3 10h18M8 3v4M16 3v4" />
    </svg>
  ),
  orders: (
    <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2">
      <path d="M5 3h14v18l-3-2-2 2-2-2-2 2-2-2-3 2z" />
      <path d="M9 8h6M9 12h6M9 16h3" />
    </svg>
  ),
  customers: (
    <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2">
      <rect x="3" y="4" width="18" height="16" rx="2" />
      <circle cx="9" cy="10.5" r="2.5" />
      <path d="M5.5 16.5c.6-1.7 1.9-2.6 3.5-2.6s2.9.9 3.5 2.6M15 9h3M15 13h3" />
    </svg>
  ),
  products: (
    <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2">
      <path d="M12 2 3 7v10l9 5 9-5V7z" />
      <path d="M3 7l9 5 9-5M12 12v10" />
    </svg>
  ),
  discounts: (
    <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2">
      <path d="M20.6 13.4 13.4 20.6a2 2 0 0 1-2.8 0l-7.2-7.2A2 2 0 0 1 3 12V4a1 1 0 0 1 1-1h8a2 2 0 0 1 1.4.6l7.2 7.2a2 2 0 0 1 0 2.6z" />
      <circle cx="7.5" cy="7.5" r="1.5" />
    </svg>
  ),
  users: (
    <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2">
      <circle cx="9" cy="8" r="4" />
      <path d="M2 21c0-4 3-6 7-6s7 2 7 6" />
      <path d="M16 4a4 4 0 0 1 0 8M22 21c0-3-2-5-4-5.5" />
    </svg>
  ),
  activity: (
    <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2">
      <path d="M3 12a9 9 0 1 0 2.6-6.4L3 8" />
      <path d="M3 3v5h5" />
      <path d="M12 7v5l3 2" />
    </svg>
  ),
  chat: (
    <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2">
      <path d="M21 11.5a8.4 8.4 0 0 1-9 8.4 9.9 9.9 0 0 1-3.6-.6L3 21l1.4-4.2A8.4 8.4 0 0 1 3 11.5 8.4 8.4 0 0 1 12 3a8.4 8.4 0 0 1 9 8.5z" />
    </svg>
  ),
  settings: (
    <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2">
      <circle cx="12" cy="12" r="3" />
      <path d="M12 2v3M12 19v3M2 12h3M19 12h3M4.9 4.9l2.1 2.1M17 17l2.1 2.1M4.9 19.1 7 17M17 7l2.1-2.1" />
    </svg>
  ),
  team: (
    <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2">
      <circle cx="12" cy="7" r="3.2" />
      <path d="M6.5 20c0-3 2.5-4.8 5.5-4.8s5.5 1.8 5.5 4.8" />
      <path d="M4.5 12.5A2.5 2.5 0 1 0 4.5 8M19.5 12.5A2.5 2.5 0 1 1 19.5 8" />
    </svg>
  ),
  profile: (
    <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2">
      <circle cx="12" cy="12" r="10" />
      <circle cx="12" cy="10" r="3" />
      <path d="M6.2 18.6c1.2-2 3.3-3.1 5.8-3.1s4.6 1.1 5.8 3.1" />
    </svg>
  ),
  logout: (
    <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2">
      <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" />
      <path d="M16 17l5-5-5-5M21 12H9" />
    </svg>
  ),
  // The two chevrons for the fold-away button: « when the rail is open, » when
  // it is folded. One shape, drawn mirrored, so they can never look mismatched.
  collapse: (
    <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2">
      <path d="M15 6l-6 6 6 6" />
    </svg>
  ),
  expand: (
    <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2">
      <path d="M9 6l6 6-6 6" />
    </svg>
  ),
}

// ===== The menu =====
// A tall sidebar has room to SORT the links, which one row across the top
// never had. So instead of one flat list of nine, the links sit in named
// groups: the pages you live in all day first, then the "set things up" pages
// under their own heading.
//
// `permission` = what the user needs to see the link (no permission = everyone
// sees it). The server decides who has what; we only ask `can(...)`, we never
// compare role names.
const navGroups = [
  {
    // No heading on the first group. A heading above the very first item would
    // only be a label for "the obvious ones".
    heading: null,
    items: [
      { label: 'Dashboard', icon: 'dashboard', path: '/dashboard', permission: 'view_reports' },
      { label: 'Orders', icon: 'orders', path: '/orders', permission: 'view_orders' },
      { label: 'Customers', icon: 'customers', path: '/customers', permission: 'view_orders' },
      { label: 'Products', icon: 'products', path: '/products', permission: 'view_products' },
      { label: 'Reports', icon: 'reports', path: '/reports', permission: 'view_reports' },
      { label: 'Weekly report', icon: 'week', path: '/reports/weekly', permission: 'view_reports' },
      // No permission: everybody with an account can be messaged, or the shop has a broken
      // phone. `badge: 'chat'` is what puts the unread count on this one link.
      { label: 'Chat', icon: 'chat', path: '/chat', badge: 'chat' },
    ],
  },
  {
    heading: 'Manage',
    items: [
      { label: 'Discounts', icon: 'discounts', path: '/discounts', permission: 'manage_discounts' },
      { label: 'Users', icon: 'users', path: '/users', permission: 'view_users' },
      { label: 'Activity', icon: 'activity', path: '/activity', permission: 'view_activity' },
      { label: 'Settings', icon: 'settings', path: '/settings', permission: 'manage_settings' },
    ],
  },
  {
    heading: 'Account',
    items: [
      // No permission: everybody has somebody to see here (their team, the managers, or the
      // one person they report to), and the server only ever shows your own corner.
      { label: 'My team', icon: 'team', path: '/my-team' },
      { label: 'My profile', icon: 'profile', path: '/profile' },
    ],
  },
]

/**
 * The navigation rail down the left-hand side.
 *
 * On a wide screen it is simply always there, sitting in the first column of
 * the Layout grid. On a narrow screen there is no room for a permanent column,
 * so the very same element slides in over the page as a drawer instead.
 *
 * `isOpen` is what decides which of the two it is being right now, and it
 * comes from Layout rather than from here, because the button that flips it
 * (the hamburger) lives in the Header next door. When two components need to
 * agree on one piece of state, it has to live in the parent they share.
 *
 * `isCollapsed` is the wide-screen version of the same idea: the rail folds
 * down to a strip of icons, giving a wide table the space back. It also lives
 * in Layout, because the grid column that has to shrink with it is Layout's.
 */
function Sidebar({ isOpen, onClose, isCollapsed, onToggleCollapse }) {
  const { user, logout, can } = useAuth()
  // How many unread chat messages there are, kept up to date by the live connection
  // (ChatContext). The rail is the one place it is visible from every page.
  const { totalUnread } = useChat()
  const navigate = useNavigate()
  const [isLoggingOut, setIsLoggingOut] = useState(false)
  const initials = initialsFrom(user.name)

  // Drop the links this person isn't allowed to open, then drop any group left
  // with nothing in it — otherwise an employee would see a "Manage" heading with
  // an empty space underneath.
  const visibleGroups = navGroups
    .map((group) => ({
      ...group,
      items: group.items.filter((item) => !item.permission || can(item.permission)),
    }))
    .filter((group) => group.items.length > 0)

  // While the drawer is open, Escape should close it. We only listen while it
  // is actually open, and the cleanup function removes the listener again.
  useEffect(() => {
    if (!isOpen) return

    const onKeyDown = (event) => {
      if (event.key === 'Escape') onClose()
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [isOpen, onClose])

  // Wait for the server to end the session BEFORE leaving, so the cookies are really gone
  const handleLogout = async () => {
    setIsLoggingOut(true)
    await logout()
    navigate('/login', { replace: true })
  }

  return (
    <>
      {/* The dimmed layer behind the open drawer. Tapping it closes the menu.
          It only exists while the drawer is open, and the CSS hides it on wide
          screens, where the sidebar is an ordinary column and not a drawer. */}
      {isOpen && <div className="sidebar-backdrop" onClick={onClose} />}

      {/* Two independent flags, so the class list is built from a list rather
          than from a nest of ?: that gets unreadable at the third option. */}
      <aside className={['sidebar', isOpen && 'is-open', isCollapsed && 'is-collapsed'].filter(Boolean).join(' ')}>
        <div className="sidebar-top">
          <Link to="/dashboard" className="sidebar-logo" onClick={onClose} title="AdminPanel">
            <span className="sidebar-logo-mark" aria-hidden="true">
              ⚡
            </span>
            {/* Clipped rather than removed when the rail is folded, so a screen
                reader still reads the link's name out (see the CSS). */}
            <span className="sidebar-label">AdminPanel</span>
          </Link>

          {/* Only shown on wide screens: on a phone the rail is a drawer, and
              folding a drawer into icons would make no sense. */}
          <button
            className="sidebar-collapse-btn"
            onClick={onToggleCollapse}
            aria-label={isCollapsed ? 'Expand the menu' : 'Collapse the menu'}
            title={isCollapsed ? 'Expand the menu' : 'Collapse the menu'}
          >
            {isCollapsed ? icons.expand : icons.collapse}
          </button>
        </div>

        {/* NavLink adds the "active" class by itself when its path matches the
            URL, so we never compare URLs here. */}
        <nav className="sidebar-nav" aria-label="Main">
          {visibleGroups.map((group) => (
            <div className="sidebar-group" key={group.heading ?? 'main'}>
              {group.heading && <p className="sidebar-heading">{group.heading}</p>}

              {group.items.map((item) => (
                /* Opening a link also closes the drawer — otherwise it would
                   stay spread over the page you just asked for. On a wide
                   screen there is nothing open, so this costs nothing.

                   `title` gives the folded rail its tooltips: with the label
                   clipped away, hovering an icon is the only way to check what
                   it is. Expanded, the label is right there, so there is no
                   tooltip to get in the way. */
                <NavLink
                  key={item.path}
                  to={item.path}
                  // `end` = light up only on an EXACT match. Without it, NavLink treats a path
                  // as a prefix, so standing on /reports/weekly would light up *Reports* as
                  // well as *Weekly report* — two current pages at once (Phase 22).
                  end
                  className="sidebar-link"
                  onClick={onClose}
                  title={isCollapsed ? item.label : undefined}
                >
                  <span className="sidebar-icon">
                    {icons[item.icon]}
                    {/* Folded to icons only, the count has nowhere to sit beside the label,
                        so it becomes a dot on the icon instead. */}
                    {item.badge === 'chat' && totalUnread > 0 && isCollapsed && (
                      <span className="sidebar-dot" aria-hidden="true" />
                    )}
                  </span>
                  <span className="sidebar-label">{item.label}</span>
                  {item.badge === 'chat' && totalUnread > 0 && (
                    <>
                      <span className="sidebar-badge" aria-hidden="true">
                        {totalUnread > 99 ? '99+' : totalUnread}
                      </span>
                      {/* The number is decorative; this is what a screen reader reads */}
                      <span className="visually-hidden">
                        {totalUnread} unread {totalUnread === 1 ? 'message' : 'messages'}
                      </span>
                    </>
                  )}
                </NavLink>
              ))}
            </div>
          ))}
        </nav>

        {/* `margin-top: auto` in the CSS pins this to the bottom of the rail,
            however many links happen to be above it. */}
        <div className="sidebar-footer">
          <div className="sidebar-who">
            {/* Initials stand in for the name when the rail is folded: a round
                badge still reads at 40px wide, two lines of text do not.

                They are handed over as a `data-` attribute because the CSS
                draws the circle with a ::before and pulls the letters out of
                the attribute — that way the 40px alignment box and the 30px
                circle inside it are two separate things without a second tag
                in the markup. It is decorative (the name is right next to it),
                hence aria-hidden. */}
            <span className="sidebar-who-avatar" data-initials={initials} aria-hidden="true" />
            <span className="sidebar-who-text">
              <span className="sidebar-who-name">{user.name}</span>
              <span className="sidebar-who-role">{user.role}</span>
            </span>
          </div>

          <button
            className="sidebar-link sidebar-logout"
            onClick={handleLogout}
            disabled={isLoggingOut}
            title={isCollapsed ? 'Log out' : undefined}
          >
            <span className="sidebar-icon">{icons.logout}</span>
            <span className="sidebar-label">{isLoggingOut ? 'Logging out…' : 'Log out'}</span>
          </button>
        </div>
      </aside>
    </>
  )
}

export default Sidebar
