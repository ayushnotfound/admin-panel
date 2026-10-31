import { useState } from 'react'
import StatCard from '../components/StatCard'
import BarChart from '../components/BarChart'
import LineChart from '../components/LineChart'
import ListPlaceholder from '../components/ListPlaceholder'
import { useAuth } from '../context/AuthContext'
import { usePagedList } from '../hooks/usePagedList'
import { getReports, downloadOrdersCsv, downloadProductsCsv, downloadCustomersCsv } from '../api/reports'
import { formatMoney } from '../utils/money'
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

function Reports() {
  const { can } = useAuth()
  const canExport = can('export_data')

  const [range, setRange] = useState(quickRanges[1].range) // the last 30 days
  // The same hook the list pages use: it asks again whenever the dates change, keeps the old
  // numbers on screen (faded) while the new ones load, and ignores outdated answers.
  const { data, isLoading, error, reload } = usePagedList(getReports, range)

  // Which download is running, and anything that went wrong with it
  const [busyExport, setBusyExport] = useState('')
  const [exportError, setExportError] = useState('')

  const changeDate = (field) => (event) => {
    const value = event.target.value
    if (value) setRange((current) => ({ ...current, [field]: value }))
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

  const { summary, daily, topProducts, byCategory, byStaff, byPaymentMethod } = data

  return (
    <div className={isLoading ? 'reports list-busy' : 'reports'} aria-busy={isLoading}>
      {/* ----- Which period? ----- */}
      <div className="card">
        <div className="reports-toolbar">
          <div>
            <h2 className="list-title">
              {formatDay(data.range.from)} → {formatDay(data.range.to)}
            </h2>
            <p className="list-count">
              {summary.orders} {summary.orders === 1 ? 'order' : 'orders'}
              {isLoading && ' · loading…'}
            </p>
          </div>

          <div className="list-filters">
            {quickRanges.map((quick) => (
              <button key={quick.label} className="btn btn-small" onClick={() => setRange(quick.range())}>
                {quick.label}
              </button>
            ))}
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
      {/* `change={null}` on purpose: a free period has nothing fixed to compare with, so the
          cards show "New" instead of a made-up percentage. */}
      <div className="reports-stats">
        <StatCard label="Net revenue" value={summary.revenueCents / 100} change={null} format="currency" icon="💰" />
        <StatCard label="Orders" value={summary.orders} change={null} icon="🧾" />
        <StatCard label="Items sold" value={summary.itemsSold} change={null} icon="📦" />
        <StatCard label="Average order" value={summary.averageOrderCents / 100} change={null} format="currency" icon="📈" />
      </div>

      {/* What was taken, and what went back */}
      <div className="card reports-money">
        <div>
          <span className="reports-money-label">Sold</span>
          <strong>{formatMoney(summary.grossCents)}</strong>
        </div>
        <div>
          <span className="reports-money-label">Refunded</span>
          <strong className="reports-refund">−{formatMoney(summary.refundedCents)}</strong>
        </div>
        <div>
          <span className="reports-money-label">Kept</span>
          <strong>{formatMoney(summary.revenueCents)}</strong>
        </div>
        <div>
          <span className="reports-money-label">Orders with a return</span>
          <strong>{summary.ordersWithReturns}</strong>
        </div>
      </div>

      {/* ----- Day by day ----- */}
      <div className="card">
        <h3 className="reports-heading">Revenue per day</h3>
        <LineChart
          data={daily.map((day) => ({ label: shortDay(day.date), value: day.revenueCents / 100 }))}
          valueLabel="Revenue"
          formatValue={(value) => formatMoney(value * 100)}
        />
      </div>

      {/* ----- What sold ----- */}
      <div className="reports-columns">
        <div className="card">
          <h3 className="reports-heading">Top products</h3>
          {topProducts.length === 0 ? (
            <p className="list-empty">Nothing was sold in this period.</p>
          ) : (
            <>
              <BarChart
                data={topProducts.map((product) => ({ label: product.sku, value: product.revenueCents / 100 }))}
                valueLabel="Revenue"
                formatValue={(value) => formatMoney(value * 100)}
              />
              <div className="table-wrapper">
                <table className="table">
                  <thead>
                    <tr>
                      <th>Product</th>
                      <th className="num">Sold</th>
                      <th className="num">Revenue</th>
                    </tr>
                  </thead>
                  <tbody>
                    {topProducts.map((product) => (
                      <tr key={product.productId}>
                        <td>
                          {product.name}
                          <span className="cell-sub">{product.sku}</span>
                        </td>
                        <td className="num">{product.quantitySold}</td>
                        <td className="num">{formatMoney(product.revenueCents)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </div>

        <div className="card">
          <h3 className="reports-heading">By category</h3>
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
                    <th className="num">Share</th>
                  </tr>
                </thead>
                <tbody>
                  {byCategory.map((row) => (
                    <tr key={row.category}>
                      <td>{row.category}</td>
                      <td className="num">{row.quantitySold}</td>
                      <td className="num">{formatMoney(row.revenueCents)}</td>
                      <td className="num">
                        {/* Of the money that came from product lines, not of the order totals */}
                        {Math.round((row.revenueCents / byCategory.reduce((sum, other) => sum + other.revenueCents, 0)) * 100)}%
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>

      {/* ----- Who sold it, and how it was paid ----- */}
      <div className="reports-columns">
        <div className="card">
          <h3 className="reports-heading">By staff member</h3>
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
                    <td>{row.name}</td>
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

        <div className="card">
          <h3 className="reports-heading">By payment method</h3>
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
                    <td>{paymentMethodLabels[row.method] ?? row.method}</td>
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
          <h3 className="reports-heading">Download as CSV</h3>
          <p className="field-hint">
            Opens in Excel, Numbers or Google Sheets. Orders and customers follow the dates above;
            products are the catalogue as it is today.
          </p>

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
