import StatCard from '../components/StatCard'
import BarChart from '../components/BarChart'
import LineChart from '../components/LineChart'
import { useAuth } from '../context/AuthContext'
import { stats, monthlySales } from '../data/dashboardData'
import './Dashboard.css'

// "$54,900" style formatting for the revenue chart
const formatDollars = (value) => `$${new Intl.NumberFormat('en-US').format(value)}`

// Reshape the data into the { label, value } format the charts expect
const salesData = monthlySales.map((m) => ({ label: m.month, value: m.sales }))
const revenueData = monthlySales.map((m) => ({ label: m.month, value: m.revenue }))

function Dashboard() {
  const { user } = useAuth()

  return (
    <div className="dashboard">
      <p className="dashboard-welcome">
        Welcome back, <strong>{user.name}</strong> 👋
      </p>

      {/* 4 stat cards — .map() turns each data object into a <StatCard> */}
      <section className="dashboard-stats">
        {stats.map((stat) => (
          <StatCard key={stat.id} {...stat} />
        ))}
      </section>

      {/* Reports */}
      <section className="dashboard-charts">
        <div className="card">
          <h2 className="dashboard-chart-title">Monthly sales</h2>
          <p className="dashboard-chart-subtitle">Items sold per month, this year</p>
          <BarChart data={salesData} valueLabel="items sold" />
        </div>

        <div className="card">
          <h2 className="dashboard-chart-title">Monthly revenue</h2>
          <p className="dashboard-chart-subtitle">Money earned per month (USD), this year</p>
          <LineChart data={revenueData} valueLabel="revenue" formatValue={formatDollars} />
        </div>
      </section>
    </div>
  )
}

export default Dashboard
