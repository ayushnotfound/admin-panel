import { useState } from 'react'
import Pagination from '../components/Pagination'
import SortHeader from '../components/SortHeader'
import ListPlaceholder from '../components/ListPlaceholder'
import ExportButton from '../components/ExportButton'
import CustomerDetailsModal from '../components/CustomerDetailsModal'
import CustomerFormModal from '../components/CustomerFormModal'
import { useAuth } from '../context/AuthContext'
import { useDebouncedValue } from '../hooks/useDebouncedValue'
import { usePagedList } from '../hooks/usePagedList'
import { getCustomers } from '../api/customers'
import { downloadCustomersCsv } from '../api/reports'
import { formatMoney } from '../utils/money'
import { nextSort } from '../utils/sorting'

const PAGE_SIZE = 10

const columns = [
  { key: 'name', label: 'Customer', sortable: true },
  { key: 'phone', label: 'Phone' },
  { key: 'orderCount', label: 'Orders', sortable: true, firstOrder: 'desc', numeric: true },
  { key: 'spentCents', label: 'Spent', sortable: true, firstOrder: 'desc', numeric: true },
  { key: 'lastOrderAt', label: 'Last order', sortable: true, firstOrder: 'desc' },
  { key: 'createdAt', label: 'Added', sortable: true, firstOrder: 'desc' },
]

const formatDate = (iso) => (iso ? new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' }).format(new Date(iso)) : '—')

// Customers page — everyone who can see orders.
//
// A row can come from either half of what the server knows (API.md, section 10):
//   * somebody's ORDERS, added up — they appear here with their first order, and have no
//     record at all until somebody writes one;
//   * a RECORD somebody typed in. A record with no orders yet is a LEAD, which is how a person
//     we have only spoken to gets onto this page in the first place.
// Most rows are both. Writing a record down (or editing one) needs `manage_customers`, which
// employees have too — the person at the counter is the one who hears the new phone number.
function Customers() {
  const { can } = useAuth()

  // --- What's chosen on screen (the server does the work). Most recent customers first. ---
  const [search, setSearch] = useState('')
  const debouncedSearch = useDebouncedValue(search.trim())
  const [status, setStatus] = useState('') // '' = everyone, 'customer' = has ordered, 'lead' = hasn't
  const [sort, setSort] = useState({ key: 'lastOrderAt', order: 'desc' })
  const [page, setPage] = useState(1)

  const { data, isLoading, error, reload } = usePagedList(getCustomers, {
    search: debouncedSearch,
    status,
    sort: sort.key,
    order: sort.order,
    page,
    limit: PAGE_SIZE,
  })

  const [openCustomer, setOpenCustomer] = useState(null) // the customer shown in the pop-up
  const [isAdding, setIsAdding] = useState(false)

  // Every filter change starts again at page 1 — page 3 of a different list is meaningless
  const handleSearch = (event) => {
    setSearch(event.target.value)
    setPage(1)
  }

  const handleStatus = (event) => {
    setStatus(event.target.value)
    setPage(1)
  }

  // A brand-new record is a lead, and a lead has no last order — so the default sort would put
  // it on the very last page, which looks exactly like nothing happened. Searching for its
  // email puts it on screen, and the search box says why only that one row is left.
  const handleAdded = (record) => {
    setSearch(record.email)
    setStatus('')
    setPage(1)
    reload()
  }

  const handleSort = (column) => {
    setSort((current) => nextSort(current, column))
    setPage(1)
  }

  if (!data) {
    return <ListPlaceholder loadingText="Loading customers…" error={error} onRetry={reload} what="customers" />
  }

  const emptyMessage = search
    ? 'No customers match this search.'
    : status === 'lead'
      ? 'No leads yet. Add somebody you have spoken to but who hasn’t bought anything.'
      : status === 'customer'
        ? 'Nobody has ordered yet.'
        : 'No customers yet. They appear with their first order — or add one you have spoken to.'

  return (
    <div className="card">
      <div className="list-toolbar">
        <div>
          <h2 className="list-title">Customers</h2>
          <p className="list-count">
            {data.total} {data.total === 1 ? 'customer' : 'customers'}
            {/* Orders without an email belong to nobody — say so, so the numbers don't look wrong */}
            {data.ordersWithoutEmail > 0 &&
              ` · ${data.ordersWithoutEmail} ${data.ordersWithoutEmail === 1 ? 'order' : 'orders'} without an email not included`}
            {isLoading && ' · loading…'}
          </p>
        </div>

        <div className="list-filters">
          <input
            className="input list-search"
            type="search"
            placeholder="Search name or email…"
            value={search}
            onChange={handleSearch}
            aria-label="Search customers"
          />
          <select className="input list-select" value={status} onChange={handleStatus} aria-label="Filter by status">
            <option value="">Everyone</option>
            <option value="customer">Customers</option>
            <option value="lead">Leads</option>
          </select>
          {/* The file holds every customer, not just the ones matching the search */}
          <ExportButton download={downloadCustomersCsv} params={{}} label="Export all" />
          {can('manage_customers') && (
            <button className="btn btn-primary" onClick={() => setIsAdding(true)}>
              Add customer
            </button>
          )}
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
            {/* No id on customers: the email is unique, so it works as the React key */}
            {data.items.map((customer) => (
              <tr key={customer.email}>
                <td>
                  <span className="cell-strong">
                    {customer.name}
                    {/* Only leads are marked. "Customer" is the normal case, and a badge on
                        every single row would just be noise. */}
                    {customer.status === 'lead' && <span className="badge badge-info cell-badge">Lead</span>}
                  </span>
                  <span className="cell-sub">
                    {customer.email}
                    {customer.record?.company && ` · ${customer.record.company}`}
                  </span>
                </td>
                <td>{customer.phone || '—'}</td>
                <td className="num">{customer.orderCount}</td>
                <td className="num">{customer.orderCount > 0 ? formatMoney(customer.spentCents) : '—'}</td>
                <td>{formatDate(customer.lastOrderAt)}</td>
                {/* "Added" is when the RECORD was written down. Somebody known only from their
                    orders has none — which is exactly what the dash says. */}
                <td>{formatDate(customer.record?.createdAt)}</td>
                <td>
                  <button className="btn btn-small" onClick={() => setOpenCustomer(customer)}>
                    View
                  </button>
                </td>
              </tr>
            ))}

            {data.items.length === 0 && (
              <tr>
                <td colSpan={columns.length + 1} className="list-empty">
                  {emptyMessage}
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

      {openCustomer && (
        <CustomerDetailsModal
          key={openCustomer.email}
          customer={openCustomer}
          onChanged={reload}
          onClose={() => setOpenCustomer(null)}
        />
      )}

      {isAdding && <CustomerFormModal onSaved={handleAdded} onClose={() => setIsAdding(false)} />}
    </div>
  )
}

export default Customers
