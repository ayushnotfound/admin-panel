import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import StatCard from '../components/StatCard'
import BarChart from '../components/BarChart'
import LineChart from '../components/LineChart'
import ListPlaceholder from '../components/ListPlaceholder'
import OrderStatusBadge from '../components/OrderStatusBadge'
import PersonPicker from '../components/PersonPicker'
import { useAuth } from '../context/AuthContext'
import { getDashboard } from '../api/dashboard'
import { formatMoney } from '../utils/money'
import { timeAgo } from '../utils/dates'
import './Dashboard.css'

// "$54,900" style formatting for the revenue chart (whole dollars)
const formatDollars = (value) => `$${new Intl.NumberFormat('en-US').format(Math.round(value))}`

const formatDate = (iso) => new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' }).format(new Date(iso))

// ----- THREE DASHBOARDS, AND ONLY THE WORDING LIVES HERE (Phase 21) -----
// The server decides which dashboard this is and sends `scope`: 'own' for an employee (the work
// they did themselves), 'team' for a manager, 'shop' for an admin. It also sends only the cards
// that belong to that scope, so this page shows whatever arrived.
//
// Reading `data.scope` is NOT the same thing as comparing a role name — which this app never
// does. The scope is the server's own answer about how wide this person's view is (the same
// answer `GET /team` gives), and all that is left for the browser is what to call it. The usual
// split, exactly like the stock reasons and the customer sources.
const scopeWords = {
  own: {
    intro: "Here's your month so far.",
    cards: { revenue: 'Your sales', orders: 'Your orders', items: 'Items you sold' },
    itemsChart: 'Items you sold',
    revenueChart: 'Your sales',
    ordersCard: 'Your latest orders',
    ordersEmpty: "You haven't taken any orders yet.",
  },
  team: {
    intro: "Here's how your team's month is going.",
    cards: { revenue: 'Team sales', orders: 'Team orders', items: 'Items sold' },
    itemsChart: 'Items your team sold',
    revenueChart: "Your team's sales",
    ordersCard: "Your team's latest orders",
    ordersEmpty: 'Nobody on your team has taken an order yet.',
  },
  shop: {
    intro: "Here's this month so far.",
    cards: { revenue: 'Revenue', orders: 'Orders', items: 'Items sold' },
    itemsChart: 'Items sold',
    revenueChart: 'Revenue',
    ordersCard: 'Latest orders',
    ordersEmpty: 'No orders yet.',
  },
}

function Dashboard() {
  const { user, manager, can } = useAuth()

  // Every number comes from the server (GET /api/dashboard), calculated from the real orders
  const [data, setData] = useState(null)
  const [error, setError] = useState('')
  const [reloadCount, setReloadCount] = useState(0)
  // Whose numbers to ask for: '' is "my whole scope" (Phase 24). An employee never sees the
  // picker, so for them this stays empty and the server answers with their own work.
  const [person, setPerson] = useState('')

  useEffect(() => {
    let ignore = false // see AuthContext for why
    getDashboard({ person })
      .then((result) => {
        if (!ignore) setData(result)
      })
      .catch((err) => {
        if (!ignore) setError(err.message)
      })
    return () => {
      ignore = true
    }
  }, [reloadCount, person])

  const retry = () => {
    setError('')
    setReloadCount((count) => count + 1)
  }

  if (!data) {
    return <ListPlaceholder loadingText="Loading the dashboard…" error={error} onRetry={retry} what="dashboard" />
  }

  const { scope, stats, monthly, lowStock, recentOrders, team, person: about } = data
  // Fall back to the shop's wording for a scope this version of the app doesn't know yet
  const words = scopeWords[scope] ?? scopeWords.shop
  // Looking at ONE colleague (never at yourself — then the ordinary wording is already right):
  // their name replaces every "your team" in the headings, because these are not your numbers.
  const oneElse = about && about.id !== user.id ? about.name : null
  const about3rd = (theirs, mine) => (oneElse ? `${oneElse}'s ${theirs}` : mine)
  const sameDays = 'vs same days last month'

  // The cards. Revenue arrives in cents → dollars for showing.
  // `accent: true` gives the first card the violet gradient + glow. Only one card in the row
  // may have it — that is what makes it mean "look here first".
  const cards = [
    { id: 'revenue', label: about3rd('sales', words.cards.revenue), value: stats.revenueCents.value / 100, change: stats.revenueCents.change, format: 'currency', icon: '💰', period: sameDays, accent: true },
    { id: 'orders', label: about3rd('orders', words.cards.orders), value: stats.orders.value, change: stats.orders.change, format: 'number', icon: '📦', period: sameDays },
    { id: 'items', label: about3rd('items sold', words.cards.items), value: stats.itemsSold.value, change: stats.itemsSold.change, format: 'number', icon: '🛒', period: sameDays },
  ]

  // The fourth card is whichever one the server sent — the admin gets the shop's staff count,
  // a manager the size of their team, and an employee a row of three.
  if (stats.users) {
    cards.push({ id: 'users', label: 'Active users', value: stats.users.value, change: stats.users.change, format: 'number', icon: '👥', period: 'since the 1st' })
  }
  if (stats.teamSize) {
    // A team's size has no sensible % growth, so `note` says what the number is instead of a
    // badge. StatCard never invents a percentage.
    cards.push({ id: 'teamSize', label: 'Team size', value: stats.teamSize.value, change: null, format: 'number', icon: '🤝', note: 'people on your team, including you' })
  }

  // Reshape the months into the { label, value } format the charts expect
  const salesData = monthly.map((m) => ({ label: m.label, value: m.itemsSold }))
  const revenueData = monthly.map((m) => ({ label: m.label, value: m.revenueCents / 100 }))

  return (
    <div className="dashboard">
      <p className="dashboard-welcome">
        Welcome back, <strong>{user.name}</strong> 👋 {words.intro}
        {/* Where you sit in the shop (Phase 19). An employee is told who to ask; anybody with
            a team gets a way through to it. Both come from what the page already has — the
            session for the manager, and the link needs nothing at all — so this costs no
            extra request. */}
        {manager && (
          <>
            {' '}
            You report to <strong>{manager.name}</strong>.
          </>
        )}
      </p>

      {/* Whose numbers? The picker shows itself only to somebody who has colleagues to pick
          between (Phase 24) — and it is the server's own `GET /users` scope that decides that,
          so this page never compares a role name. */}
      <div className="dashboard-toolbar">
        <PersonPicker value={person} onChange={setPerson} everyoneLabel={scope === 'shop' ? 'Whole shop' : 'Whole team'} />
      </div>

      {/* The stat cards — .map() turns each object into a <StatCard> */}
      <section className="dashboard-stats">
        {cards.map(({ id, ...card }) => (
          <StatCard key={id} {...card} />
        ))}
      </section>

      {/* The last 12 months of whatever this dashboard is about (cancelled orders not counted) */}
      <section className="dashboard-charts">
        <div className="card">
          {/* .card-head / .card-title / .card-subtitle are shared with the
              Reports page (index.css), so a card title is the same size and sits
              the same distance from its chart everywhere in the app. */}
          <div className="card-head">
            <div>
              <h2 className="card-title">{about3rd('items sold', words.itemsChart)}</h2>
              <p className="card-subtitle">Per month, last 12 months</p>
            </div>
          </div>
          <BarChart data={salesData} valueLabel="items sold" />
        </div>

        <div className="card">
          <div className="card-head">
            <div>
              <h2 className="card-title">{about3rd('sales', words.revenueChart)}</h2>
              <p className="card-subtitle">Per month (USD), last 12 months</p>
            </div>
          </div>
          <LineChart data={revenueData} valueLabel="revenue" formatValue={formatDollars} />
        </div>
      </section>

      {/* A manager's team, this month. The server sends `team` only to somebody who has one,
          so there is nothing to hide here — the section simply isn't rendered. */}
      {team && (
        <section>
          <div className="card">
            <div className="card-head dashboard-list-header">
              <div>
                <h2 className="card-title">Your team this month</h2>
                <p className="card-subtitle">Everybody is listed, even a quiet month</p>
              </div>
              {/* /my-team needs no permission — everybody is entitled to their own corner
                  of the hierarchy (Phase 19), so there is nothing to gate here. */}
              <Link to="/my-team" className="dashboard-link">
                My team →
              </Link>
            </div>

            <div className="table-wrapper">
              <table className="table dashboard-team">
                <thead>
                  <tr>
                    <th>Name</th>
                    <th className="num">Orders</th>
                    <th className="num">Items</th>
                    <th className="num">Sales</th>
                    <th>Last seen</th>
                  </tr>
                </thead>
                <tbody>
                  {team.map((person) => (
                    <tr key={person.id} className={person.isActive ? undefined : 'row-muted'}>
                      <td>
                        <span className="cell-strong">
                          {person.name}
                          {person.isYou && <span className="badge badge-info cell-badge">You</span>}
                          {!person.isActive && <span className="badge badge-neutral cell-badge">Deactivated</span>}
                        </span>
                      </td>
                      <td className="num">{person.orders}</td>
                      <td className="num">{person.itemsSold}</td>
                      <td className="num">{formatMoney(person.revenueCents)}</td>
                      {/* "Last seen" is about recency, so it reads "today" / "6 days ago" —
                          the same sentence the notification bell uses (utils/dates.js). */}
                      <td className="dashboard-team-seen">{timeAgo(person.lastLoginAt)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </section>
      )}

      <section className="dashboard-lists">
        <div className="card">
          <div className="card-head dashboard-list-header">
            <h2 className="card-title">{about3rd('latest orders', words.ordersCard)}</h2>
            {can('view_orders') && <Link to="/orders" className="dashboard-link">All orders →</Link>}
          </div>
          {recentOrders.length === 0 ? (
            <p className="dashboard-empty">{words.ordersEmpty}</p>
          ) : (
            <ul className="dashboard-list">
              {recentOrders.map((order) => (
                <li key={order.id}>
                  <div>
                    <span className="cell-strong">{order.orderNumber}</span>
                    <span className="cell-sub">
                      {order.customer.name} · {formatDate(order.createdAt)}
                    </span>
                  </div>
                  <div className="dashboard-list-end">
                    <span>{formatMoney(order.totalCents)}</span>
                    <OrderStatusBadge status={order.status} />
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="card">
          <div className="card-head dashboard-list-header">
            {/* Not scoped, and that is deliberate: an empty shelf is the shop's problem, and
                the person who unpacks the delivery is usually the employee. */}
            <h2 className="card-title">Running low</h2>
            {can('view_products') && <Link to="/products" className="dashboard-link">All products →</Link>}
          </div>
          {lowStock.length === 0 ? (
            <p className="dashboard-empty">Nothing is running low. 👍</p>
          ) : (
            <ul className="dashboard-list">
              {lowStock.map((product) => (
                <li key={product.id}>
                  <div>
                    <span className="cell-strong">{product.name}</span>
                    {/* Each product has its own reorder level: 3 laptops is fine, 3 cables is not */}
                    <span className="cell-sub">
                      {product.sku} · reorder level {product.reorderLevel}
                    </span>
                  </div>
                  <span className={product.stock === 0 ? 'badge badge-down' : 'badge badge-warning'}>
                    {product.stock === 0 ? 'Out of stock' : `${product.stock} left`}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </section>
    </div>
  )
}

export default Dashboard
