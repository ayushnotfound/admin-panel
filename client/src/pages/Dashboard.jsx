import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import StatCard from '../components/StatCard'
import BarChart from '../components/BarChart'
import LineChart from '../components/LineChart'
import ListPlaceholder from '../components/ListPlaceholder'
import OrderStatusBadge from '../components/OrderStatusBadge'
import { useAuth } from '../context/AuthContext'
import { getDashboard } from '../api/dashboard'
import { formatMoney } from '../utils/money'
import './Dashboard.css'

// "$54,900" style formatting for the revenue chart (whole dollars)
const formatDollars = (value) => `$${new Intl.NumberFormat('en-US').format(Math.round(value))}`

const formatDate = (iso) => new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' }).format(new Date(iso))

function Dashboard() {
  const { user, can } = useAuth()

  // Every number comes from the server (GET /api/dashboard), calculated from the real orders
  const [data, setData] = useState(null)
  const [error, setError] = useState('')
  const [reloadCount, setReloadCount] = useState(0)

  useEffect(() => {
    let ignore = false // see AuthContext for why
    getDashboard()
      .then((result) => {
        if (!ignore) setData(result)
      })
      .catch((err) => {
        if (!ignore) setError(err.message)
      })
    return () => {
      ignore = true
    }
  }, [reloadCount])

  const retry = () => {
    setError('')
    setReloadCount((count) => count + 1)
  }

  if (!data) {
    return <ListPlaceholder loadingText="Loading the dashboard…" error={error} onRetry={retry} what="dashboard" />
  }

  const { stats, monthly, lowStock, recentOrders } = data
  const sameDays = 'vs same days last month'

  // The 4 cards. Revenue arrives in cents → dollars for showing.
  const cards = [
    { id: 'revenue', label: 'Revenue', value: stats.revenueCents.value / 100, change: stats.revenueCents.change, format: 'currency', icon: '💰', period: sameDays },
    { id: 'orders', label: 'Orders', value: stats.orders.value, change: stats.orders.change, format: 'number', icon: '📦', period: sameDays },
    { id: 'items', label: 'Items sold', value: stats.itemsSold.value, change: stats.itemsSold.change, format: 'number', icon: '🛒', period: sameDays },
    { id: 'users', label: 'Active users', value: stats.users.value, change: stats.users.change, format: 'number', icon: '👥', period: 'since the 1st' },
  ]

  // Reshape the months into the { label, value } format the charts expect
  const salesData = monthly.map((m) => ({ label: m.label, value: m.itemsSold }))
  const revenueData = monthly.map((m) => ({ label: m.label, value: m.revenueCents / 100 }))

  return (
    <div className="dashboard">
      <p className="dashboard-welcome">
        Welcome back, <strong>{user.name}</strong> 👋 Here's this month so far.
      </p>

      {/* 4 stat cards — .map() turns each object into a <StatCard> */}
      <section className="dashboard-stats">
        {cards.map(({ id, ...card }) => (
          <StatCard key={id} {...card} />
        ))}
      </section>

      {/* Reports for the last 12 months (cancelled orders not counted) */}
      <section className="dashboard-charts">
        <div className="card">
          <h2 className="dashboard-chart-title">Items sold</h2>
          <p className="dashboard-chart-subtitle">Per month, last 12 months</p>
          <BarChart data={salesData} valueLabel="items sold" />
        </div>

        <div className="card">
          <h2 className="dashboard-chart-title">Revenue</h2>
          <p className="dashboard-chart-subtitle">Per month (USD), last 12 months</p>
          <LineChart data={revenueData} valueLabel="revenue" formatValue={formatDollars} />
        </div>
      </section>

      <section className="dashboard-lists">
        <div className="card">
          <div className="dashboard-list-header">
            <h2 className="dashboard-chart-title">Latest orders</h2>
            {can('view_orders') && <Link to="/orders" className="dashboard-link">All orders →</Link>}
          </div>
          {recentOrders.length === 0 ? (
            <p className="dashboard-empty">No orders yet.</p>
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
          <div className="dashboard-list-header">
            <h2 className="dashboard-chart-title">Running low</h2>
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
