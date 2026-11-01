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
//  - note:   what to say INSTEAD of a badge when change is null. The Dashboard leaves this
//            out and gets "New" (the month really is new); the Reports page passes its own
//            wording, because "New" would be nonsense about a period you chose by hand.
//            A made-up percentage is never shown — if there is nothing to compare with, the
//            card says so.
//  - accent: marks this as THE card of the row — it gets the violet gradient and the glow
//            (see .card-accent in index.css). Only ever pass it to one card in a group: if
//            everything glows, nothing does, and the row turns into fairy lights.
function StatCard({ label, value, change, format, icon, period = 'vs last month', note, accent = false }) {
  const isUp = change >= 0

  return (
    <div className={accent ? 'card card-accent stat-card' : 'card stat-card'}>
      <div className="stat-card-top">
        <span className="stat-card-label">{label}</span>
        <span className="stat-card-icon" aria-hidden="true">
          {icon}
        </span>
      </div>

      <p className="stat-card-value">{formatValue(value, format)}</p>

      <p className="stat-card-change">
        {change === null ? (
          // Nothing to compare against: either say why in the caller's own words,
          // or fall back to "New" (the Dashboard's case — the month just started).
          note ? (
            <span className="stat-card-period">{note}</span>
          ) : (
            <>
              <span className="badge badge-neutral">New</span>
              <span className="stat-card-period">nothing to compare with yet</span>
            </>
          )
        ) : (
          // Arrow + color + text, so the meaning isn't shown by color alone
          <>
            <span className={isUp ? 'badge badge-up' : 'badge badge-down'}>
              {isUp ? '▲' : '▼'} {Math.abs(change)}%
            </span>
            <span className="stat-card-period">{period}</span>
          </>
        )}
      </p>
    </div>
  )
}

export default StatCard
