import { useState } from 'react'
import { Outlet, useLocation } from 'react-router-dom'
import Sidebar from './Sidebar'
import Topbar from './Topbar'
import './Layout.css'

// The title shown in the top bar for each URL
const pageTitles = {
  '/dashboard': 'Dashboard',
  '/reports': 'Reports',
  '/orders': 'Orders',
  '/customers': 'Customers',
  '/products': 'Products',
  '/discounts': 'Discounts',
  '/users': 'Users',
  '/activity': 'Activity',
  '/settings': 'Settings',
  '/profile': 'My profile',
  '/unauthorized': 'Access Denied',
}

// Layout = the page "frame": sidebar on the left, top bar + content on the right.
function Layout() {
  // Only matters on small screens: is the sidebar slid open?
  const [isSidebarOpen, setIsSidebarOpen] = useState(false)

  // useLocation tells us the current URL, e.g. { pathname: '/users' }
  const { pathname } = useLocation()
  const title = pageTitles[pathname] || 'Page Not Found'

  const openSidebar = () => setIsSidebarOpen(true)
  const closeSidebar = () => setIsSidebarOpen(false)

  return (
    <div className="layout">
      <Sidebar isOpen={isSidebarOpen} onClose={closeSidebar} />

      {/* Dark see-through layer behind the open sidebar (mobile only).
          Clicking it closes the sidebar. */}
      {isSidebarOpen && <div className="layout-backdrop" onClick={closeSidebar} />}

      <div className="layout-main">
        <Topbar title={title} onMenuClick={openSidebar} isSidebarOpen={isSidebarOpen} />
        <main className="layout-content">
          {/* <Outlet /> is the empty "slot" where the current page appears */}
          <Outlet />
        </main>
      </div>
    </div>
  )
}

export default Layout
