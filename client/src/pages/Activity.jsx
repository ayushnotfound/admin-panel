import { useState } from 'react'
import Pagination from '../components/Pagination'
import ListPlaceholder from '../components/ListPlaceholder'
import { useDebouncedValue } from '../hooks/useDebouncedValue'
import { usePagedList } from '../hooks/usePagedList'
import { getActivity } from '../api/activity'
import { describeActivity } from '../utils/activity'
import './Activity.css'

const PAGE_SIZE = 20

const areaOptions = ['users', 'products', 'orders', 'customers', 'account', 'reports', 'settings', 'discounts', 'integrations'] // the same areas as the server

const formatDateTime = (iso) => new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(iso))

// Activity page — admins only (see App.jsx). A read-only timeline of who did what, newest first.
// The server writes the entries by itself whenever something changes; nobody can edit them.
function Activity() {
  // --- What's chosen on screen (the server does the filtering and paging) ---
  const [search, setSearch] = useState('')
  const debouncedSearch = useDebouncedValue(search.trim())
  const [area, setArea] = useState('')
  const [from, setFrom] = useState('') // "YYYY-MM-DD", like on the Orders page
  const [to, setTo] = useState('')
  const [page, setPage] = useState(1)

  const { data, isLoading, error, reload } = usePagedList(getActivity, {
    area,
    search: debouncedSearch,
    from,
    to,
    page,
    limit: PAGE_SIZE,
  })

  const changeFilter = (setter) => (event) => {
    setter(event.target.value)
    setPage(1)
  }

  const clearFilters = () => {
    setSearch('')
    setArea('')
    setFrom('')
    setTo('')
    setPage(1)
  }

  if (!data) {
    return <ListPlaceholder loadingText="Loading the activity log…" error={error} onRetry={reload} what="activity log" />
  }

  const hasFilters = search || area || from || to

  return (
    <div className="card">
      <div className="list-toolbar">
        <div>
          <h2 className="list-title">Activity</h2>
          <p className="list-count">
            {data.total} {data.total === 1 ? 'entry' : 'entries'}
            {isLoading && ' · loading…'}
          </p>
        </div>

        <div className="list-filters">
          <input
            className="input list-search"
            type="search"
            placeholder="Person, user, product or order…"
            value={search}
            onChange={changeFilter(setSearch)}
            aria-label="Search the activity log"
          />
          <select className="input list-select" value={area} onChange={changeFilter(setArea)} aria-label="Filter by area">
            <option value="">All areas</option>
            {areaOptions.map((option) => (
              <option key={option} value={option}>
                {option}
              </option>
            ))}
          </select>
          <label className="list-date">
            <span>From</span>
            <input className="input" type="date" value={from} max={to || undefined} onChange={changeFilter(setFrom)} />
          </label>
          <label className="list-date">
            <span>To</span>
            <input className="input" type="date" value={to} min={from || undefined} onChange={changeFilter(setTo)} />
          </label>
          {hasFilters && (
            <button className="btn btn-small" onClick={clearFilters}>
              Clear
            </button>
          )}
          {/* New entries appear while other people work — this fetches the latest without leaving the page */}
          <button className="btn btn-small" onClick={reload} disabled={isLoading}>
            Refresh
          </button>
        </div>
      </div>

      {error && (
        <div className="alert alert-error list-alert" role="alert">
          <span>Couldn't refresh the list: {error}</span>
          <button className="btn btn-small" onClick={reload}>
            Try again
          </button>
        </div>
      )}

      <div className={isLoading ? 'table-wrapper list-busy' : 'table-wrapper'} aria-busy={isLoading}>
        <table className="table">
          <thead>
            <tr>
              <th>When</th>
              <th>Who</th>
              <th>Area</th>
              <th>What</th>
            </tr>
          </thead>

          <tbody>
            {data.items.map((entry) => {
              const { text, details } = describeActivity(entry)
              return (
                <tr key={entry.id}>
                  <td className="activity-when">{formatDateTime(entry.createdAt)}</td>
                  <td className="cell-strong">{entry.actor.name}</td>
                  <td>
                    <span className="badge badge-neutral activity-area">{entry.area}</span>
                  </td>
                  <td>
                    {text}
                    {details.length > 0 && <span className="cell-sub">{details.join(' · ')}</span>}
                  </td>
                </tr>
              )
            })}

            {data.items.length === 0 && (
              <tr>
                <td colSpan={4} className="list-empty">
                  {hasFilters ? 'Nothing matches these filters.' : 'Nothing has happened yet.'}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      <Pagination
        currentPage={data.page}
        totalPages={data.pages}
        totalItems={data.total}
        pageSize={data.limit}
        onPageChange={setPage}
      />
    </div>
  )
}

export default Activity
