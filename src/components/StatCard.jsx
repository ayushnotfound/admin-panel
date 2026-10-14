import './StatCard.css'

// Turns raw numbers into nice text:  48920 → "$48,920",  3560 → "3,560"
function formatValue(value, format) {
  if (format === 'currency') {
    return new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency: 'USD',
      maximumFractionDigits: 0,
    }).format(value)
  }
  return new Intl.NumberFormat('en-US').format(value)
}

// One small box on the dashboard: icon, label, big number and the change badge.
function StatCard({ label, value, change, format, icon }) {
  const isUp = change >= 0

  return (
    <div className="card stat-card">
      <div className="stat-card-top">
        <span className="stat-card-label">{label}</span>
        <span className="stat-card-icon" aria-hidden="true">
          {icon}
        </span>
      </div>

      <p className="stat-card-value">{formatValue(value, format)}</p>

      <p className="stat-card-change">
        {/* Arrow + color + text, so the meaning isn't shown by color alone */}
        <span className={isUp ? 'badge badge-up' : 'badge badge-down'}>
          {isUp ? '▲' : '▼'} {Math.abs(change)}%
        </span>
        <span className="stat-card-period">vs last month</span>
      </p>
    </div>
  )
}

export default StatCard
