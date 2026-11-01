import { useCallback, useEffect, useState } from 'react'
import { Outlet, useLocation } from 'react-router-dom'
import Header from './Header'
import Sidebar from './Sidebar'
import './Layout.css'

// Where the "rail folded away?" choice is remembered, so it survives a refresh —
// the same trick the theme switch uses (see ThemeContext).
const COLLAPSED_KEY = 'sidebar-collapsed'

// The title shown for each page
const pageTitles = {
  '/dashboard': 'Dashboard',
  '/reports': 'Reports',
  '/reports/weekly': 'Weekly report',
  '/orders': 'Orders',
  '/customers': 'Customers',
  '/products': 'Products',
  '/discounts': 'Discounts',
  '/users': 'Users',
  '/activity': 'Activity',
  '/chat': 'Chat',
  '/settings': 'Settings',
  '/my-team': 'My team',
  '/profile': 'My profile',
  '/unauthorized': 'Access Denied',
}

// Layout = the page "frame": the glass rail down the left, the header across
// the top of what's left, and the page under that.
function Layout() {
  // useLocation tells us the current URL, e.g. { pathname: '/users' }
  const { pathname } = useLocation()
  const title = pageTitles[pathname] || 'Page Not Found'

  // Is the sidebar drawer open? Only ever true on a narrow screen — on a wide
  // one the sidebar is simply always there and this is ignored.
  //
  // It lives HERE rather than in the Sidebar because the ☰ button that flips
  // it is in the Header. Two components that have to agree on one value need
  // it to live in the parent they share.
  const [isNavOpen, setIsNavOpen] = useState(false)

  const toggleNav = () => setIsNavOpen((open) => !open)

  // Is the rail folded down to icons only? This is a WIDE-screen choice: below
  // 1024px the rail is a drawer, and a drawer you had to open on purpose should
  // never show up with its labels hidden, so the CSS simply ignores this there.
  //
  // Passing a function to useState means it reads localStorage once, on the
  // first render, instead of on every single one.
  const [isCollapsed, setIsCollapsed] = useState(() => localStorage.getItem(COLLAPSED_KEY) === 'true')

  const toggleCollapsed = () => setIsCollapsed((collapsed) => !collapsed)

  // Remember the choice. It's in an effect rather than in the click handler so
  // there is one place that writes it, however the state came to change.
  useEffect(() => {
    localStorage.setItem(COLLAPSED_KEY, String(isCollapsed))
  }, [isCollapsed])

  // useCallback keeps this the SAME function between renders. The Sidebar
  // hands it to a useEffect that listens for Escape; if it were a brand-new
  // function every render, that effect would tear itself down and set itself
  // up again on every single render.
  const closeNav = useCallback(() => setIsNavOpen(false), [])

  // Note there is no effect here watching the URL to close the drawer. The
  // links close it themselves on click, which is the event that actually
  // caused the change — reacting to a change we made ourselves would just
  // cost an extra render on every single navigation.

  return (
    /* The grid's first column is as wide as the rail, so the class that folds
       the rail away has to be on the grid itself — otherwise the column would
       keep the space the rail no longer fills. */
    <div className={isCollapsed ? 'layout is-collapsed' : 'layout'}>
      <Sidebar isOpen={isNavOpen} onClose={closeNav} isCollapsed={isCollapsed} onToggleCollapse={toggleCollapsed} />

      {/* The second grid column: everything that isn't the rail. */}
      <div className="layout-main">
        <Header title={title} isNavOpen={isNavOpen} onMenuToggle={toggleNav} />

        <main className="layout-content">
          {/* <Outlet /> is the empty "slot" where the current page appears */}
          <Outlet />
        </main>
      </div>
    </div>
  )
}

export default Layout
