import { Routes, Route, Navigate } from 'react-router-dom'
import Layout from './components/Layout'
import ProtectedRoute from './components/ProtectedRoute'
import { ChatProvider } from './context/ChatContext'
import Login from './pages/Login'
import ChangePassword from './pages/ChangePassword'
import Dashboard from './pages/Dashboard'
import Reports from './pages/Reports'
import WeeklyReport from './pages/WeeklyReport'
import Orders from './pages/Orders'
import Invoice from './pages/Invoice'
import Customers from './pages/Customers'
import Products from './pages/Products'
import Discounts from './pages/Discounts'
import Users from './pages/Users'
import Activity from './pages/Activity'
import Chat from './pages/Chat'
import Settings from './pages/Settings'
import MyTeam from './pages/MyTeam'
import Profile from './pages/Profile'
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
        {/* First login with a temporary password: a page of its own, without the sidebar */}
        <Route path="/change-password" element={<ChangePassword />} />

        {/* The printable invoice is also outside the Layout frame: there's no sidebar or
            top bar on it, so nothing but the invoice ends up on the paper. */}
        <Route element={<ProtectedRoute permission="view_orders" />}>
          <Route path="/orders/:id/invoice" element={<Invoice />} />
        </Route>

        {/* ...the rest is shown inside the Layout frame.
            ChatProvider wraps the whole frame rather than just the Chat page, because the
            unread badge in the sidebar has to be right while you are reading the Orders
            page — so the live connection has to outlive any one page. It is INSIDE
            ProtectedRoute, so it never opens a socket for somebody who isn't logged in. */}
        <Route
          element={
            <ChatProvider>
              <Layout />
            </ChatProvider>
          }
        >
          {/* "/" has no page of its own, so send the user to the dashboard */}
          <Route path="/" element={<Navigate to="/dashboard" replace />} />

          {/* Each page also checks a permission (the list comes from the server) */}
          {/* Reports answer the same kind of question as the Dashboard, so: same permission */}
          <Route element={<ProtectedRoute permission="view_reports" />}>
            <Route path="/dashboard" element={<Dashboard />} />
            <Route path="/reports" element={<Reports />} />
            {/* The weekly report is a Reports page about one calendar week (Phase 22). It
                stays INSIDE the Layout — unlike the invoice, which is its own bare route —
                because flipping back through weeks needs the navigation; its own stylesheet
                takes the frame off the paper when you print it. */}
            <Route path="/reports/weekly" element={<WeeklyReport />} />
          </Route>
          {/* Customers are built from orders, so whoever sees orders sees customers too */}
          <Route element={<ProtectedRoute permission="view_orders" />}>
            <Route path="/orders" element={<Orders />} />
            <Route path="/customers" element={<Customers />} />
          </Route>
          <Route element={<ProtectedRoute permission="view_products" />}>
            <Route path="/products" element={<Products />} />
          </Route>
          <Route element={<ProtectedRoute permission="manage_discounts" />}>
            <Route path="/discounts" element={<Discounts />} />
          </Route>
          <Route element={<ProtectedRoute permission="view_users" />}>
            <Route path="/users" element={<Users />} />
          </Route>
          <Route element={<ProtectedRoute permission="view_activity" />}>
            <Route path="/activity" element={<Activity />} />
          </Route>
          <Route element={<ProtectedRoute permission="manage_settings" />}>
            <Route path="/settings" element={<Settings />} />
          </Route>

          {/* Chat needs no permission of its own: everybody with an account can be
              messaged. Who may do WHAT inside a conversation is decided by membership, on
              the server (see server/src/services/chatService.js). */}
          <Route path="/chat" element={<Chat />} />

          {/* My team needs no permission: everybody has somebody to see on it — a manager
              their employees, an admin the managers, an employee the one person they report
              to — and the server never shows you anybody else's corner (API.md section 2). */}
          <Route path="/my-team" element={<MyTeam />} />

          {/* Everyone who is logged in has a profile */}
          <Route path="/profile" element={<Profile />} />

          <Route path="/unauthorized" element={<Unauthorized />} />
          {/* "*" matches any URL not listed above */}
          <Route path="*" element={<NotFound />} />
        </Route>
      </Route>
    </Routes>
  )
}

export default App
