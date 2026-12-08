import { useState } from 'react'
import ReviewReportModal from './ReviewReportModal'
import { usePagedList } from '../hooks/usePagedList'
import { getWeeklyReports } from '../api/weeklyReports'
import { timeAgo } from '../utils/dates'
import './MyWeeklyReport.css'

// A MANAGER'S MONDAY MORNING (Phase 25): everybody's week, for the week on screen, with the
// ones nobody has replied to yet first in the eye.
//
// WHOSE reports these are is the server's scope, not a filter this component passes — a
// manager gets their team's, an admin the shop's — which is the same rule as the Orders list
// and the Customers page. So there is nothing here to get wrong, and nothing to hide.
//
// It is rendered only behind `can('review_reports')` (see WeeklyReport.jsx): to an employee,
// other people's weeks are simply not part of the page.
function TeamWeeklyReports({ week }) {
  const { data, isLoading, error, reload } = usePagedList(getWeeklyReports, { week, limit: 50 })
  const [reviewing, setReviewing] = useState(null)

  if (!data) return isLoading ? <p className="row-muted">Loading your team’s reports…</p> : null

  return (
    <section className="card team-reports">
      <div className="card-head">
        <div>
          <h3 className="card-title">Reports from your team</h3>
          <p className="card-subtitle">
            {data.total === 0 ? 'Nobody has written this week up yet.' : `${data.total} submitted · ${week}`}
          </p>
        </div>
      </div>

      {error && (
        <div className="alert alert-error" role="alert">
          {error.message}
        </div>
      )}

      {data.items.length > 0 && (
        <div className="table-wrapper">
          <table className="table">
            <thead>
              <tr>
                <th>Who</th>
                <th>Submitted</th>
                <th>Reply</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {data.items.map((report) => (
                <tr key={report.id}>
                  <td className="cell-strong">
                    {report.author.name}
                    {/* `status` is worked out by the server from whether a review exists, so
                        this badge can never disagree with the Review button beside it. */}
                    {report.status === 'submitted' && <span className="badge badge-warning cell-badge">Waiting</span>}
                  </td>
                  <td className="row-muted">{timeAgo(report.createdAt)}</td>
                  <td className="row-muted">
                    {report.review ? `${report.review.by.name} · ${timeAgo(report.review.at)}` : '—'}
                  </td>
                  <td className="row-actions">
                    <button className="btn btn-small" onClick={() => setReviewing(report)}>
                      {report.review ? 'Read' : 'Review'}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* The pop-up reports back, and the list re-reads itself — so the badge and the reply
          column are right without this component knowing how reviewing works. */}
      {reviewing && (
        <ReviewReportModal
          report={reviewing}
          onReviewed={() => {
            setReviewing(null)
            reload()
          }}
          onClose={() => setReviewing(null)}
        />
      )}
    </section>
  )
}

export default TeamWeeklyReports
