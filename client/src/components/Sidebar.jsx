import { NavLink } from 'react-router-dom'
import { useAuth } from '../context/AuthContext'
import './Sidebar.css'

// Small inline SVG icons (no icon library needed).
// Each one is just a few lines drawn on a 24x24 grid.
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
  settings: (
    <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2">
      <circle cx="12" cy="12" r="3" />
      <path d="M12 2v3M12 19v3M2 12h3M19 12h3M4.9 4.9l2.1 2.1M17 17l2.1 2.1M4.9 19.1 7 17M17 7l2.1-2.1" />
    </svg>
  ),
  profile: (
    <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2">
      <circle cx="12" cy="12" r="10" />
      <circle cx="12" cy="10" r="3" />
      <path d="M6.2 18.6c1.2-2 3.3-3.1 5.8-3.1s4.6 1.1 5.8 3.1" />
    </svg>
  ),
}

// The menu items. `permission` = what the user needs to see the link
// (no permission = everyone who is logged in sees it).
const navItems = [
  { label: 'Dashboard', icon: 'dashboard', path: '/dashboard', permission: 'view_reports' },
  { label: 'Reports', icon: 'reports', path: '/reports', permission: 'view_reports' },
  { label: 'Orders', icon: 'orders', path: '/orders', permission: 'view_orders' },
  { label: 'Customers', icon: 'customers', path: '/customers', permission: 'view_orders' },
  { label: 'Products', icon: 'products', path: '/products', permission: 'view_products' },
  { label: 'Discounts', icon: 'discounts', path: '/discounts', permission: 'manage_discounts' },
  { label: 'Users', icon: 'users', path: '/users', permission: 'view_users' },
  { label: 'Activity', icon: 'activity', path: '/activity', permission: 'view_activity' },
  { label: 'Settings', icon: 'settings', path: '/settings', permission: 'manage_settings' },
  { label: 'My profile', icon: 'profile', path: '/profile' },
]

function Sidebar({ isOpen, onClose }) {
  const { can } = useAuth()
  // Hide links the user isn't allowed to open
  const visibleItems = navItems.filter((item) => !item.permission || can(item.permission))

  return (
    <aside className={isOpen ? 'sidebar open' : 'sidebar'}>
      <div className="sidebar-header">
        <span className="sidebar-logo">⚡ AdminPanel</span>
        {/* Close button — only visible on mobile (see CSS) */}
        <button className="sidebar-close" onClick={onClose} aria-label="Close menu">
          ✕
        </button>
      </div>

      <nav className="sidebar-nav">
        {/* NavLink = a link that changes the URL without reloading the page.
            It adds the "active" class by itself when its path matches the URL. */}
        {visibleItems.map((item) => (
          <NavLink key={item.path} to={item.path} className="sidebar-link" onClick={onClose}>
            {icons[item.icon]}
            <span>{item.label}</span>
          </NavLink>
        ))}
      </nav>
    </aside>
  )
}

export default Sidebar
