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
//  - change: % difference (e.g. 12.5 or -3.1), or null when there's nothing to compare with
//  - period: what the change compares against, e.g. "vs same days last month"
function StatCard({ label, value, change, format, icon, period = 'vs last month' }) {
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
        {change === null ? (
          // Last period was 0 → a % change would be "infinite", so say so plainly
          <span className="badge badge-neutral">New</span>
        ) : (
          // Arrow + color + text, so the meaning isn't shown by color alone
          <span className={isUp ? 'badge badge-up' : 'badge badge-down'}>
            {isUp ? '▲' : '▼'} {Math.abs(change)}%
          </span>
        )}
        <span className="stat-card-period">{change === null ? 'nothing to compare with yet' : period}</span>
      </p>
    </div>
  )
}

export default StatCard
