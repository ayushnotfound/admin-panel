import { useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import StatCard from '../components/StatCard'
import BarChart from '../components/BarChart'
import ListPlaceholder from '../components/ListPlaceholder'
import ExportButton from '../components/ExportButton'
import PersonPicker from '../components/PersonPicker'
import MyWeeklyReport from '../components/MyWeeklyReport'
import TeamWeeklyReports from '../components/TeamWeeklyReports'
import { useAuth } from '../context/AuthContext'
import { usePagedList } from '../hooks/usePagedList'
import { getWeeklyReport, downloadWeeklyCsv } from '../api/reports'
import { formatMoney } from '../utils/money'
import { percentChange } from '../utils/stats'
import './WeeklyReport.css'

// The weekly report: one real calendar week, Monday to Sunday, with the week before it to
// compare against — the thing a shop actually looks at on a Monday morning.
//
// The server works the week out from the orders every time (nothing is stored), and it owns
// every number here. What lives on this page is the WORDING: the paragraph at the top is
// assembled from the figures, in the same split the rest of the app uses — the server sends
// facts, the browser writes the sentences.
//
// It is also meant to be printed or saved as a PDF. The @media print block in WeeklyReport.css
// takes the app's shell off the paper, so "Print" is the browser's own dialog and needs no
// library — the same trick the invoice uses.

const monthDay = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short', timeZone: 'UTC' })
const weekday = new Intl.DateTimeFormat(undefined, { weekday: 'short', timeZone: 'UTC' })

// "26 Oct – 1 Nov"
const formatSpan = (from, to) => `${monthDay.format(new Date(from))} – ${monthDay.format(new Date(to))}`

// "$54,900" style for the chart's axis (whole dollars)
const formatDollars = (value) => `$${new Intl.NumberFormat('en-US').format(Math.round(value))}`

// How the week went, in one sentence. `null` for "there is nothing honest to say" — which is
// what happens when the week before was empty, so there is no percentage to quote.
function describeChange(change) {
  if (change === null) return null
  if (change === 0) return 'exactly level with the week before'
  return `${change > 0 ? 'up' : 'down'} ${Math.abs(change)}% on the week before`
}

function WeeklyReport() {
  const { can, user } = useAuth()

  // Which week is on screen. Empty = "the week we are in", which is what the server answers
  // when it isn't told; the week it picked comes back in the answer, so the arrows below
  // always have something real to step from.
  // ----- A week that can arrive in the URL -----
  // The bell links here as `/reports/weekly?week=2026-W44` (Phase 25), so the page opens on the
  // week the notification was about. The arrows still own the value afterwards — the URL is
  // only ever a STARTING point, exactly as `?search=` is on Orders and Products.
  const [searchParams] = useSearchParams()
  const [week, setWeek] = useState(() => searchParams.get('week') ?? '')

  // ...and read again if the URL changes while this page is already open: following a second
  // bell link must move the week, not be ignored because the page happens to be mounted.
  // Adjusting state during render (React's own pattern) rather than in an effect, so the page
  // never paints the wrong week first.
  const urlWeek = searchParams.get('week')
  const [appliedUrlWeek, setAppliedUrlWeek] = useState(urlWeek)
  if (urlWeek !== appliedUrlWeek) {
    setAppliedUrlWeek(urlWeek)
    if (urlWeek !== null) setWeek(urlWeek)
  }

  // ...and whose week (Phase 24). '' is the whole scope the server gives you: your own work,
  // your team's, or the shop's.
  const [person, setPerson] = useState('')

  // The same hook the list pages use: it keeps the week on screen (faded) while the next one
  // loads, and ignores an answer that arrives after you have clicked on again.
  const { data, isLoading, error, reload } = usePagedList(getWeeklyReport, { ...(week ? { week } : {}), person })

  if (!data) {
    return <ListPlaceholder loadingText="Loading the week…" error={error} onRetry={reload} what="weekly report" />
  }

  const { week: info, summary, people, previous, daily, topProducts, byStaff, byCategory, needsReorder, person: about } = data

  // Every card compares with the SAME week before, so "+12%" always means one thing here
  const change = (now, before) => percentChange(now, before)
  const revenueChange = change(summary.revenueCents, previous.summary.revenueCents)
  const noComparison = `nothing to compare with in ${previous.week}`

  // Am I looking at a colleague's numbers? (The picker above; `about` is the server's answer.)
  // My own report has nothing to do with their week, so the panel at the bottom steps aside.
  const aboutSomebodyElse = Boolean(about && about.id !== user.id)
  // Has the week on screen begun? Answered from what the SERVER already said about it rather
  // than from the browser's clock: `isCurrent` is the week we are in, and `hasNext` means
  // there is a later week to step to — which only a week in the past has.
  const hasStarted = info.isCurrent || info.hasNext

  const best = topProducts[0]
  // `byStaff` is absent for ONE person's week — a table of one row would only repeat the
  // totals above it — so both the sentence and the table below check before using it.
  const busiest = byStaff?.[0]
  const revenueSentence = describeChange(revenueChange)

  const cards = [
    { id: 'revenue', label: 'Revenue', value: summary.revenueCents / 100, change: revenueChange, format: 'currency', icon: '💰', accent: true },
    { id: 'orders', label: 'Orders', value: summary.orders, change: change(summary.orders, previous.summary.orders), format: 'number', icon: '📦' },
    { id: 'items', label: 'Items sold', value: summary.itemsSold, change: change(summary.itemsSold, previous.summary.itemsSold), format: 'number', icon: '🛒' },
    { id: 'average', label: 'Average order', value: summary.averageOrderCents / 100, change: change(summary.averageOrderCents, previous.summary.averageOrderCents), format: 'currency', icon: '🧾' },
    // The people side of the week (Phase 25). "New customers" counts the RECORDS somebody sat
    // down and wrote; "Leads won" counts the people whose FIRST order landed in this week —
    // which is what Phase 23 decided winning a lead means, read as a date.
    { id: 'newCustomers', label: 'New customers', value: people.newCustomers, change: change(people.newCustomers, previous.people.newCustomers), format: 'number', icon: '🤝' },
    { id: 'leadsWon', label: 'Leads won', value: people.leadsWon, change: change(people.leadsWon, previous.people.leadsWon), format: 'number', icon: '🎯' },
  ]

  // Mon…Sun, labelled by day name — seven bars, so every one of them fits
  const dailyData = daily.map((day) => ({ label: weekday.format(new Date(day.date)), value: day.revenueCents / 100 }))

  return (
    <div className={isLoading ? 'weekly list-busy' : 'weekly'} aria-busy={isLoading}>
      {/* The toolbar is screen-only: on paper you already know which week you printed */}
      <div className="weekly-toolbar">
        <div className="weekly-nav" role="group" aria-label="Choose a week">
          <button className="btn btn-small" onClick={() => setWeek(info.previous)}>
            ← {info.previous.slice(5)}
          </button>
          <button className="btn btn-small" onClick={() => setWeek('')} disabled={info.isCurrent}>
            This week
          </button>
          {/* There is nothing after the week we are in, so the arrow stops there rather than
              showing a week of guaranteed zeros */}
          <button className="btn btn-small" onClick={() => setWeek(info.next)} disabled={!info.hasNext}>
            {info.next.slice(5)} →
          </button>
        </div>

        <div className="weekly-actions">
          <PersonPicker value={person} onChange={setPerson} everyoneLabel="Everyone" />
          <ExportButton download={downloadWeeklyCsv} params={{ week: info.key, person }} label="Export week" />
          {/* The browser's own print dialog — which is also how you save it as a PDF */}
          <button className="btn btn-small" onClick={() => window.print()}>
            Print
          </button>
        </div>
      </div>

      {error && (
        <div className="alert alert-error list-alert" role="alert">
          <span>Couldn't load that week: {error}</span>
          <button className="btn btn-small" onClick={reload}>
            Try again
          </button>
        </div>
      )}

      <div className="card weekly-sheet">
        <header className="weekly-head">
          <div>
            <h2 className="weekly-title">
              Week {info.number}, {info.year}
              {info.isCurrent && <span className="badge badge-info cell-badge">So far</span>}
            </h2>
            <p className="card-subtitle">
              {formatSpan(info.from, info.to)} · Monday to Sunday
              {/* Whose week, when it is one person's. The server sends the name (Phase 24), so
                  the printed sheet says whose report it is without the browser working it out. */}
              {about && <> · {about.name}</>}
            </p>
          </div>
        </header>

        {/* The week in words. Each sentence is only added when there is something to say, so
            an empty week reads as an empty week instead of as a row of zeros and blanks. */}
        <p className="weekly-summary">
          {summary.orders === 0 ? (
            <>No orders were taken in this week.</>
          ) : (
            <>
              <strong>{formatMoney(summary.revenueCents)}</strong> across{' '}
              <strong>
                {summary.orders} {summary.orders === 1 ? 'order' : 'orders'}
              </strong>
              {revenueSentence ? <> — {revenueSentence}.</> : <>, the first week with any orders to report.</>}{' '}
              {best && (
                <>
                  Best seller: <strong>{best.name}</strong> ({best.quantitySold}).{' '}
                </>
              )}
              {busiest && (
                <>
                  Busiest: <strong>{busiest.name}</strong>.{' '}
                </>
              )}
              {summary.ordersWithReturns > 0 && (
                <>
                  {summary.ordersWithReturns} {summary.ordersWithReturns === 1 ? 'order' : 'orders'} came back (
                  {formatMoney(summary.refundedCents)} refunded).{' '}
                </>
              )}
            </>
          )}
          {/* Only ever sent for the CURRENT week: what is low on the shelf today says nothing
              about a week that is over. */}
          {needsReorder > 0 && (
            <>
              <strong>{needsReorder}</strong> {needsReorder === 1 ? 'product needs' : 'products need'} reordering.
            </>
          )}
        </p>

        <section className="weekly-stats">
          {cards.map(({ id, ...card }) => (
            <StatCard
              key={id}
              {...card}
              period={`vs ${previous.week}`}
              // When the week before was empty there is no percentage — say which week we
              // couldn't compare with, rather than showing "New" as the Dashboard does
              note={noComparison}
            />
          ))}
        </section>

        <section className="weekly-chart">
          <div className="card-head">
            <div>
              <h3 className="card-title">Day by day</h3>
              <p className="card-subtitle">Revenue (USD) per day, Monday to Sunday</p>
            </div>
          </div>
          <BarChart data={dailyData} valueLabel="revenue" formatValue={formatDollars} height={200} />
        </section>

        <div className="weekly-tables">
          <section>
            <h3 className="card-title">Best sellers</h3>
            {topProducts.length === 0 ? (
              <p className="weekly-empty">Nothing sold this week.</p>
            ) : (
              <table className="table weekly-table">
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
                        <span className="cell-strong">{product.name}</span>
                        <span className="cell-sub">{product.sku}</span>
                      </td>
                      <td className="num">{product.quantitySold}</td>
                      <td className="num">{formatMoney(product.revenueCents)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </section>

          {byStaff && (
            <section>
              <h3 className="card-title">Who was on the till</h3>
              {byStaff.length === 0 ? (
                <p className="weekly-empty">Nobody took an order this week.</p>
              ) : (
                <table className="table weekly-table">
                  <thead>
                    <tr>
                      <th>Name</th>
                      <th className="num">Orders</th>
                      <th className="num">Revenue</th>
                    </tr>
                  </thead>
                  <tbody>
                    {byStaff.map((person) => (
                      <tr key={person.name}>
                        <td className="cell-strong">{person.name}</td>
                        <td className="num">{person.orders}</td>
                        <td className="num">{formatMoney(person.revenueCents)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
            )}
          </section>
          )}

          <section>
            <h3 className="card-title">By category</h3>
            {byCategory.length === 0 ? (
              <p className="weekly-empty">Nothing sold this week.</p>
            ) : (
              <table className="table weekly-table">
                <thead>
                  <tr>
                    <th>Category</th>
                    <th className="num">Sold</th>
                    <th className="num">Revenue</th>
                  </tr>
                </thead>
                <tbody>
                  {byCategory.map((row) => (
                    <tr key={row.category}>
                      <td className="cell-strong">{row.category}</td>
                      <td className="num">{row.quantitySold}</td>
                      <td className="num">{formatMoney(row.revenueCents)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </section>

          <section>
            <h3 className="card-title">The money</h3>
            {/* Tax isn't the shop's to keep, and a discount is money it chose not to take —
                so both are shown apart from the revenue rather than folded into it. */}
            <table className="table weekly-table">
              <tbody>
                <tr>
                  <td>Taken through the till</td>
                  <td className="num">{formatMoney(summary.grossCents)}</td>
                </tr>
                <tr>
                  <td>Refunded</td>
                  <td className="num">−{formatMoney(summary.refundedCents)}</td>
                </tr>
                <tr>
                  <td className="cell-strong">Revenue</td>
                  <td className="num cell-strong">{formatMoney(summary.revenueCents)}</td>
                </tr>
                <tr>
                  <td>of which tax</td>
                  <td className="num">{formatMoney(summary.taxCents)}</td>
                </tr>
                <tr>
                  <td>Given away in discounts</td>
                  <td className="num">{formatMoney(summary.discountCents)}</td>
                </tr>
              </tbody>
            </table>
          </section>
        </div>

        <footer className="weekly-foot">
          Worked out from the orders of {formatSpan(info.from, info.to)}. Cancelled orders are left out; items that came
          back and money that went back are subtracted from the week of the order they belong to.
        </footer>
      </div>

      {/* ----- The words (Phase 25) ----- */}
      {/* Everything above this line the server WORKS OUT from the orders. Everything below it
          is what people wrote: your own week, and — for whoever may reply to one — your
          team's. The two halves are joined by nothing but the week on screen, which is why a
          late return can correct the numbers without touching anybody's words.

          Your own panel is hidden while you are reading somebody ELSE's numbers: the report
          you would be writing is not the one on screen, and two different people's weeks in
          one place is how somebody ends up typing into the wrong one. */}
      {/* `key` is the week: changing it REMOUNTS the panel, which is how a half-typed report
          for one week can't end up on screen under another week's heading — and it saves the
          panel from having to reset its own form state in an effect. */}
      {!aboutSomebodyElse && <MyWeeklyReport key={info.key} week={info.key} hasStarted={hasStarted} />}

      {can('review_reports') && <TeamWeeklyReports week={info.key} />}
    </div>
  )
}

export default WeeklyReport
