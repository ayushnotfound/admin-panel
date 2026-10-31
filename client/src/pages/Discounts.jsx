import { useState } from 'react'
import Pagination from '../components/Pagination'
import SortHeader from '../components/SortHeader'
import ListPlaceholder from '../components/ListPlaceholder'
import DiscountFormModal from '../components/DiscountFormModal'
import { useDebouncedValue } from '../hooks/useDebouncedValue'
import { usePagedList } from '../hooks/usePagedList'
import { getDiscounts } from '../api/discounts'
import { formatMoney } from '../utils/money'
import { describeDiscount, discountState, describeUses } from '../utils/discounts'
import { nextSort } from '../utils/sorting'
// (no Discounts.css: this page only uses the shared "List pages" styles in index.css)

const PAGE_SIZE = 10

const columns = [
  { key: 'code', label: 'Code', sortable: true, firstOrder: 'asc' },
  { key: 'value', label: 'Takes off' },
  { key: 'minSubtotalCents', label: 'Minimum', numeric: true },
  { key: 'usedCount', label: 'Used', sortable: true, firstOrder: 'desc', numeric: true },
  { key: 'endsAt', label: 'Runs until', sortable: true, firstOrder: 'asc' },
  { key: 'status', label: 'Status' },
]

const formatDate = (iso) => new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' }).format(new Date(iso))

// Discount codes — admins and managers (see App.jsx). The server checks again on every request.
function Discounts() {
  const [search, setSearch] = useState('')
  const debouncedSearch = useDebouncedValue(search.trim())
  const [status, setStatus] = useState('')
  const [sort, setSort] = useState({ key: 'createdAt', order: 'desc' })
  const [page, setPage] = useState(1)

  const { data, isLoading, error, reload } = usePagedList(getDiscounts, {
    search: debouncedSearch,
    status,
    sort: sort.key,
    order: sort.order,
    page,
    limit: PAGE_SIZE,
  })

  // { discount } while the pop-up is open (discount null = adding a new code)
  const [modal, setModal] = useState(null)

  const changeFilter = (setter) => (event) => {
    setter(event.target.value)
    setPage(1)
  }

  const handleSort = (column) => {
    setSort((current) => nextSort(current, column))
    setPage(1)
  }

  const handleSaved = () => {
    setModal(null)
    reload()
  }

  if (!data) {
    return <ListPlaceholder loadingText="Loading discount codes…" error={error} onRetry={reload} what="discount codes" />
  }

  const hasFilters = search || status

  return (
    <div className="card">
      <div className="list-toolbar">
        <div>
          <h2 className="list-title">Discount codes</h2>
          <p className="list-count">
            {data.total} {data.total === 1 ? 'code' : 'codes'}
            {isLoading && ' · loading…'}
          </p>
        </div>

        <div className="list-filters">
          <input
            className="input list-search"
            type="search"
            placeholder="Search code or description…"
            value={search}
            onChange={changeFilter(setSearch)}
            aria-label="Search discount codes"
          />
          <select className="input list-select" value={status} onChange={changeFilter(setStatus)} aria-label="Filter by status">
            <option value="">All codes</option>
            <option value="active">Active</option>
            <option value="off">Switched off</option>
          </select>
          {hasFilters && (
            <button
              className="btn btn-small"
              onClick={() => {
                setSearch('')
                setStatus('')
                setPage(1)
              }}
            >
              Clear
            </button>
          )}
          <button className="btn btn-primary" onClick={() => setModal({ discount: null })}>
            + New code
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
              {columns.map((col) => (
                <SortHeader key={col.key} column={col} sort={sort} onSort={handleSort} />
              ))}
              <th>
                <span className="visually-hidden">Actions</span>
              </th>
            </tr>
          </thead>

          <tbody>
            {data.items.map((discount) => {
              // null = usable right now; otherwise the reason it isn't
              const problem = discountState(discount)
              return (
                <tr key={discount.id} className={problem ? 'row-muted' : undefined}>
                  <td className="cell-strong">
                    {discount.code}
                    {discount.description && <span className="cell-sub">{discount.description}</span>}
                  </td>
                  <td>{describeDiscount(discount)}</td>
                  <td className="num">{discount.minSubtotalCents ? formatMoney(discount.minSubtotalCents) : '—'}</td>
                  <td className="num">{describeUses(discount)}</td>
                  <td>{discount.endsAt ? formatDate(discount.endsAt) : '—'}</td>
                  <td>
                    {problem ? (
                      <span className="badge badge-neutral">{problem}</span>
                    ) : (
                      <span className="badge badge-up">Usable</span>
                    )}
                  </td>
                  <td>
                    <div className="row-actions">
                      <button className="btn btn-small" onClick={() => setModal({ discount })}>
                        Edit
                      </button>
                    </div>
                  </td>
                </tr>
              )
            })}

            {data.items.length === 0 && (
              <tr>
                <td colSpan={columns.length + 1} className="list-empty">
                  {hasFilters ? 'No codes match these filters.' : 'No discount codes yet.'}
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

      {modal && <DiscountFormModal discount={modal.discount} onSaved={handleSaved} onClose={() => setModal(null)} />}
    </div>
  )
}

export default Discounts
