import { useState } from 'react'
import StatCard from '../components/StatCard'
import BarChart from '../components/BarChart'
import LineChart from '../components/LineChart'
import ListPlaceholder from '../components/ListPlaceholder'
import PersonPicker from '../components/PersonPicker'
import { useAuth } from '../context/AuthContext'
import { usePagedList } from '../hooks/usePagedList'
import { getReports, downloadOrdersCsv, downloadProductsCsv, downloadCustomersCsv } from '../api/reports'
import { formatMoney } from '../utils/money'
import { percentChange } from '../utils/stats'
import { paymentMethodLabels } from '../utils/orders'
import './Reports.css'

// The Reports page: pick two dates and see what happened between them, then take the rows
// to a spreadsheet. The Dashboard is about *this month*; this page is about any period.
//
// Everything the server sends is NET — items that came back and money that went back don't
// count as sales — so the numbers here always match the Dashboard's.

const DAY_MS = 24 * 60 * 60 * 1000
const dayText = (date) => date.toISOString().slice(0, 10) // "2026-10-31"
const daysAgo = (days) => dayText(new Date(Date.now() - days * DAY_MS))

// The quick buttons above the date boxes. Each one works out its own from/to.
const quickRanges = [
  { label: 'Last 7 days', range: () => ({ from: daysAgo(6), to: dayText(new Date()) }) },
  { label: 'Last 30 days', range: () => ({ from: daysAgo(29), to: dayText(new Date()) }) },
  {
    label: 'This month',
    range: () => {
      const now = new Date()
      return { from: dayText(new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1))), to: dayText(now) }
    },
  },
  { label: 'Last 90 days', range: () => ({ from: daysAgo(89), to: dayText(new Date()) }) },
]

const formatDay = (date) => new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeZone: 'UTC' }).format(new Date(date))

// "2026-10-31" → "31 Oct", for the chart's axis
const shortDay = (date) =>
  new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short', timeZone: 'UTC' }).format(new Date(date))

// How many days a range covers, counting both ends ("the 1st to the 1st" = 1 day)
const dayCount = ({ from, to }) => Math.round((Date.parse(to) - Date.parse(from)) / DAY_MS) + 1

// The same number of days, immediately BEFORE the chosen range. This is what the cards
// compare against, so "+12%" always means "against the period just before this one" —
// never against a number we invented.
function previousRangeOf(range) {
  const days = dayCount(range)
  const endTime = Date.parse(range.from) - DAY_MS // the day before the range starts
  return { from: dayText(new Date(endTime - (days - 1) * DAY_MS)), to: dayText(new Date(endTime)) }
}

function Reports() {
  const { can } = useAuth()
  const canExport = can('export_data')

  const [range, setRange] = useState(() => quickRanges[1].range()) // the last 30 days
  // Whose numbers (Phase 24): '' means "my whole scope" — an employee's own work, a manager's
  // team, an admin's shop. The picker itself only appears for somebody with colleagues in it.
  const [person, setPerson] = useState('')
  // Which quick button is the current choice ('' once the dates are edited by hand). It is
  // kept next to the dates rather than worked out from them: "This month" and "Last 30 days"
  // can be the exact same two dates on the 30th, and the button you pressed is the honest
  // answer to "which one is selected?".
  const [preset, setPreset] = useState(quickRanges[1].label)

  // The same hook the list pages use: it asks again whenever the dates change, keeps the old
  // numbers on screen (faded) while the new ones load, and ignores outdated answers.
  // `person` travels with the dates, so changing either asks the same question again.
  const query = { ...range, person }
  const { data, isLoading, error, reload } = usePagedList(getReports, query)

  // A second, identical question about the period just before this one. Same endpoint, same
  // hook — so the comparison on the cards is real data, not an estimate.
  const previous = usePagedList(getReports, { ...previousRangeOf(range), person })

  // Which download is running, and anything that went wrong with it
  const [busyExport, setBusyExport] = useState('')
  const [exportError, setExportError] = useState('')

  const chooseQuickRange = (quick) => () => {
    setRange(quick.range())
    setPreset(quick.label)
  }

  const changeDate = (field) => (event) => {
    const value = event.target.value
    if (value) {
      setRange((current) => ({ ...current, [field]: value }))
      setPreset('') // typed dates are nobody's preset any more
    }
  }

  const handleExport = (name, download) => async () => {
    setExportError('')
    setBusyExport(name)
    try {
      // Products aren't about a period, so that file ignores the dates
      await download(name === 'products' ? {} : range)
    } catch (err) {
      setExportError(err.message)
    } finally {
      setBusyExport('')
    }
  }

  if (!data) {
    return <ListPlaceholder loadingText="Loading the report…" error={error} onRetry={reload} what="reports" />
  }

  const { summary, daily, topProducts, byCategory, byStaff, byManager, byPaymentMethod, person: about } = data
  // Two tables come and go with the scope, and the rule is the app's usual one: what the
  // server didn't send isn't drawn. `byStaff` is missing for ONE person's report (a single row
  // would only repeat the totals above it), and `byManager` — a row per team — arrives only
  // with the shop's own report, because a manager's view already *is* one team.

  // ----- The comparison with the period before -----
  const days = dayCount(range)
  const dayWord = days === 1 ? 'day' : 'days'
  const before = previous.data?.summary
  // Only compare against a period that actually had orders in it
  const comparable = Boolean(before && before.orders > 0)
  const comparisonPeriod = `vs previous ${days} ${dayWord}`
  // `change` is a real percentage or null; `note` is what a card says in the null case, and
  // each of these lines is a different reason for there being no percentage to show.
  const comparisonNote = () => {
    if (previous.isLoading) return 'comparing…'
    if (previous.error) return 'no comparison available'
    if (!comparable) return `no orders in the previous ${days} ${dayWord}`
    // The period did have orders, but this particular figure was 0 in it — and you can't
    // divide by nothing, so there is no percentage for this one card.
    return `nothing to compare with in the previous ${days} ${dayWord}`
  }
  const noComparison = comparisonNote()
  const compare = (now, was) => (comparable ? percentChange(now, was) : null)

  // The share column needs the total of the column, worked out ONCE rather than once per row
  const categoryTotalCents = byCategory.reduce((sum, row) => sum + row.revenueCents, 0)
  // The widest bar in "top products", so the little bars can be drawn as a share of it
  const topRevenueCents = topProducts.length > 0 ? topProducts[0].revenueCents : 0

  return (
    <div className={isLoading ? 'reports list-busy' : 'reports'} aria-busy={isLoading}>
      {/* ----- Which period? ----- */}
      <div className="card reports-range">
        <div className="reports-toolbar">
          <div>
            <h2 className="list-title">
              {formatDay(data.range.from)} → {formatDay(data.range.to)}
            </h2>
            <p className="list-count">
              {/* Whose report this is, in the server's own words: it sends `person` when the
                  numbers are about one person, and null for a whole team or shop. */}
              {about ? `${about.name} · ` : ''}
              {days} {dayWord} · {summary.orders} {summary.orders === 1 ? 'order' : 'orders'}
              {isLoading && ' · loading…'}
            </p>
          </div>

          <div className="list-filters">
            {/* One group of buttons where one of them is the current choice.
                `aria-pressed` is what makes that state real: the accent fill in
                index.css hangs off the same attribute a screen reader reads, so
                the two can never disagree. */}
            <div className="reports-presets" role="group" aria-label="Quick date ranges">
              {quickRanges.map((quick) => (
                <button
                  key={quick.label}
                  className="btn btn-small"
                  aria-pressed={preset === quick.label}
                  onClick={chooseQuickRange(quick)}
                >
                  {quick.label}
                </button>
              ))}
            </div>

            <PersonPicker value={person} onChange={setPerson} everyoneLabel="Everyone" />

            <label className="list-date">
              <span>From</span>
              <input className="input" type="date" value={range.from} max={range.to} onChange={changeDate('from')} />
            </label>
            <label className="list-date">
              <span>To</span>
              <input className="input" type="date" value={range.to} min={range.from} onChange={changeDate('to')} />
            </label>
          </div>
        </div>

        {error && (
          <div className="alert alert-error list-alert" role="alert">
            <span>Couldn't refresh the report: {error}</span>
          </div>
        )}
      </div>

      {/* ----- The totals ----- */}
      {/* The percentages are measured against the same number of days immediately before the
          chosen range (see previousRangeOf). When that period had no orders, the card says so
          instead of showing a figure nothing supports. */}
      <div className="reports-stats">
        {/* `accent` singles this one out with the violet gradient and glow —
            revenue is the number people come to this page for. Exactly one
            card in the row gets it; see StatCard. */}
        <StatCard
          label="Net revenue"
          value={summary.revenueCents / 100}
          change={compare(summary.revenueCents, before?.revenueCents)}
          period={comparisonPeriod}
          note={noComparison}
          format="currency"
          icon="💰"
          accent
        />
        <StatCard
          label="Orders"
          value={summary.orders}
          change={compare(summary.orders, before?.orders)}
          period={comparisonPeriod}
          note={noComparison}
          icon="🧾"
        />
        <StatCard
          label="Items sold"
          value={summary.itemsSold}
          change={compare(summary.itemsSold, before?.itemsSold)}
          period={comparisonPeriod}
          note={noComparison}
          icon="📦"
        />
        <StatCard
          label="Average order"
          value={summary.averageOrderCents / 100}
          change={compare(summary.averageOrderCents, before?.averageOrderCents)}
          period={comparisonPeriod}
          note={noComparison}
          format="currency"
          icon="📈"
        />
      </div>

      {/* What was taken, and what went back */}
      <div className="card">
        <div className="card-head">
          <div>
            <h3 className="card-title">Revenue breakdown</h3>
            <p className="card-subtitle">What was rung up, what went back, and what the shop kept.</p>
          </div>
        </div>

        <dl className="reports-money">
          <div className="reports-money-item">
            <dt className="reports-money-label">Sold</dt>
            <dd className="reports-money-value">{formatMoney(summary.grossCents)}</dd>
          </div>
          <div className="reports-money-item">
            <dt className="reports-money-label">Refunded</dt>
            <dd className="reports-money-value reports-refund">−{formatMoney(summary.refundedCents)}</dd>
          </div>
          {/* The one the eye should land on: it is the other two added up */}
          <div className="reports-money-item is-total">
            <dt className="reports-money-label">Kept</dt>
            <dd className="reports-money-value">{formatMoney(summary.revenueCents)}</dd>
          </div>
          <div className="reports-money-item">
            <dt className="reports-money-label">Orders with a return</dt>
            <dd className="reports-money-value">{summary.ordersWithReturns}</dd>
          </div>
        </dl>
      </div>

      {/* ----- Day by day ----- */}
      <div className="card">
        <div className="card-head">
          <div>
            <h3 className="card-title">Revenue per day</h3>
            <p className="card-subtitle">
              Net of refunds · {days} {dayWord}
            </p>
          </div>
          <span className="reports-chart-total">{formatMoney(summary.revenueCents)}</span>
        </div>
        <LineChart
          data={daily.map((day) => ({ label: shortDay(day.date), value: day.revenueCents / 100 }))}
          valueLabel="Revenue"
          formatValue={(value) => formatMoney(value * 100)}
          height={300}
        />
      </div>

      {/* ----- What sold ----- */}
      <div className="reports-columns">
        <div className="card">
          <div className="card-head">
            <div>
              <h3 className="card-title">Top products</h3>
              <p className="card-subtitle">By revenue, best first</p>
            </div>
          </div>

          {topProducts.length === 0 ? (
            <p className="list-empty">Nothing was sold in this period.</p>
          ) : (
            <>
              <BarChart
                data={topProducts.map((product) => ({ label: product.sku, value: product.revenueCents / 100 }))}
                valueLabel="Revenue"
                formatValue={(value) => formatMoney(value * 100)}
                height={220}
              />
              <div className="table-wrapper">
                <table className="table">
                  <thead>
                    <tr>
                      {/* The rank is a number, but it is not data to compare — it is the row's
                          position, so it gets a narrow column of its own rather than a heading */}
                      <th className="reports-rank-col">
                        <span className="visually-hidden">Rank</span>#
                      </th>
                      <th>Product</th>
                      <th className="num">Sold</th>
                      <th className="num">Revenue</th>
                    </tr>
                  </thead>
                  <tbody>
                    {topProducts.map((product, index) => (
                      <tr key={product.productId}>
                        <td className="reports-rank-col">
                          <span className={index === 0 ? 'reports-rank is-first' : 'reports-rank'}>{index + 1}</span>
                        </td>
                        <td>
                          <span className="cell-strong reports-product-name">{product.name}</span>
                          <span className="cell-sub">{product.sku}</span>
                          {/* A bar as wide as this product's share of the best seller: the
                              table's own numbers, drawn so the shape is readable at a glance */}
                          <span
                            className="reports-share-bar"
                            style={{ '--share': `${topRevenueCents ? (product.revenueCents / topRevenueCents) * 100 : 0}%` }}
                            aria-hidden="true"
                          />
                        </td>
                        <td className="num">{product.quantitySold}</td>
                        <td className="num cell-strong">{formatMoney(product.revenueCents)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </div>

        <div className="card">
          <div className="card-head">
            <div>
              <h3 className="card-title">By category</h3>
              <p className="card-subtitle">Share of the money from product lines</p>
            </div>
          </div>

          {byCategory.length === 0 ? (
            <p className="list-empty">Nothing to show for this period.</p>
          ) : (
            <div className="table-wrapper">
              <table className="table">
                <thead>
                  <tr>
                    <th>Category</th>
                    <th className="num">Sold</th>
                    <th className="num">Revenue</th>
                    <th className="num reports-share-col">Share</th>
                  </tr>
                </thead>
                <tbody>
                  {byCategory.map((row) => {
                    // Of the money that came from product lines, not of the order totals
                    const share = categoryTotalCents ? (row.revenueCents / categoryTotalCents) * 100 : 0

                    return (
                      <tr key={row.category}>
                        <td className="cell-strong">{row.category}</td>
                        <td className="num">{row.quantitySold}</td>
                        <td className="num">{formatMoney(row.revenueCents)}</td>
                        <td className="num reports-share-col">
                          <span className="reports-share">
                            <span className="reports-share-track" aria-hidden="true">
                              <span className="reports-share-fill" style={{ width: `${share}%` }} />
                            </span>
                            <span className="reports-share-text">{share.toFixed(1)}%</span>
                          </span>
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>

      {/* ----- Who sold it, and how it was paid ----- */}
      <div className="reports-columns">
        {byStaff && (
          <div className="card">
            <div className="card-head">
              <h3 className="card-title">By staff member</h3>
            </div>
            <div className="table-wrapper">
              <table className="table">
                <thead>
                  <tr>
                    <th>Taken by</th>
                    <th className="num">Orders</th>
                    <th className="num">Revenue</th>
                  </tr>
                </thead>
                <tbody>
                  {byStaff.map((row) => (
                    <tr key={row.name}>
                      <td className="cell-strong">{row.name}</td>
                      <td className="num">{row.orders}</td>
                      <td className="num">{formatMoney(row.revenueCents)}</td>
                    </tr>
                  ))}
                  {byStaff.length === 0 && (
                    <tr>
                      <td colSpan={3} className="list-empty">
                        No orders in this period.
                      </td>
                    </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
        )}

        {/* One row per TEAM, for the shop's own report only. A team is who reports to whom
            NOW, so moving somebody moves their past orders with them — the same rule as the
            dashboard's scope, worked out by the server. */}
        {byManager && (
          <div className="card">
            <div className="card-head">
              <h3 className="card-title">By team</h3>
            </div>
            <div className="table-wrapper">
              <table className="table">
                <thead>
                  <tr>
                    <th>Manager</th>
                    <th className="num">Orders</th>
                    <th className="num">Revenue</th>
                  </tr>
                </thead>
                <tbody>
                  {byManager.map((row) => (
                    <tr key={row.name}>
                      <td className="cell-strong">{row.name}</td>
                      <td className="num">{row.orders}</td>
                      <td className="num">{formatMoney(row.revenueCents)}</td>
                    </tr>
                  ))}
                  {byManager.length === 0 && (
                    <tr>
                      <td colSpan={3} className="list-empty">
                        No orders in this period.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}

        <div className="card">
          <div className="card-head">
            <h3 className="card-title">By payment method</h3>
          </div>
          <div className="table-wrapper">
            <table className="table">
              <thead>
                <tr>
                  <th>Paid by</th>
                  <th className="num">Orders</th>
                  <th className="num">Revenue</th>
                </tr>
              </thead>
              <tbody>
                {byPaymentMethod.map((row) => (
                  <tr key={row.method}>
                    <td className="cell-strong">{paymentMethodLabels[row.method] ?? row.method}</td>
                    <td className="num">{row.orders}</td>
                    <td className="num">{formatMoney(row.revenueCents)}</td>
                  </tr>
                ))}
                {byPaymentMethod.length === 0 && (
                  <tr>
                    <td colSpan={3} className="list-empty">
                      No orders in this period.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      {/* ----- Take it to a spreadsheet ----- */}
      {canExport && (
        <div className="card">
          <div className="card-head">
            <div>
              <h3 className="card-title">Download as CSV</h3>
              <p className="card-subtitle">
                Opens in Excel, Numbers or Google Sheets. Orders and customers follow the dates above;
                products are the catalogue as it is today.
              </p>
            </div>
          </div>

          <div className="reports-exports">
            <button className="btn" onClick={handleExport('orders', downloadOrdersCsv)} disabled={Boolean(busyExport)}>
              {busyExport === 'orders' ? 'Preparing…' : 'Orders'}
            </button>
            <button className="btn" onClick={handleExport('products', downloadProductsCsv)} disabled={Boolean(busyExport)}>
              {busyExport === 'products' ? 'Preparing…' : 'Products'}
            </button>
            <button className="btn" onClick={handleExport('customers', downloadCustomersCsv)} disabled={Boolean(busyExport)}>
              {busyExport === 'customers' ? 'Preparing…' : 'Customers'}
            </button>
          </div>

          {exportError && (
            <p className="alert alert-error" role="alert">
              {exportError}
            </p>
          )}
        </div>
      )}
    </div>
  )
}

export default Reports
