import { useState } from 'react'
import Pagination from '../components/Pagination'
import SortHeader from '../components/SortHeader'
import ListPlaceholder from '../components/ListPlaceholder'
import ExportButton from '../components/ExportButton'
import CustomerDetailsModal from '../components/CustomerDetailsModal'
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
]

const formatDate = (iso) => new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' }).format(new Date(iso))

// Customers page — everyone who can see orders. The server builds each customer from their
// orders (one customer = one email address), so there's nothing to add or edit here:
// a customer appears with their first order.
function Customers() {
  // --- What's chosen on screen (the server does the work). Most recent customers first. ---
  const [search, setSearch] = useState('')
  const debouncedSearch = useDebouncedValue(search.trim())
  const [sort, setSort] = useState({ key: 'lastOrderAt', order: 'desc' })
  const [page, setPage] = useState(1)

  const { data, isLoading, error, reload } = usePagedList(getCustomers, {
    search: debouncedSearch,
    sort: sort.key,
    order: sort.order,
    page,
    limit: PAGE_SIZE,
  })

  const [openCustomer, setOpenCustomer] = useState(null) // the customer shown in the pop-up

  const handleSearch = (event) => {
    setSearch(event.target.value)
    setPage(1)
  }

  const handleSort = (column) => {
    setSort((current) => nextSort(current, column))
    setPage(1)
  }

  if (!data) {
    return <ListPlaceholder loadingText="Loading customers…" error={error} onRetry={reload} what="customers" />
  }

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
          {/* The file holds every customer, not just the ones matching the search */}
          <ExportButton download={downloadCustomersCsv} params={{}} label="Export all" />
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
                  <span className="cell-strong">{customer.name}</span>
                  <span className="cell-sub">{customer.email}</span>
                </td>
                <td>{customer.phone || '—'}</td>
                <td className="num">{customer.orderCount}</td>
                <td className="num">{formatMoney(customer.spentCents)}</td>
                <td>{formatDate(customer.lastOrderAt)}</td>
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
                  {search ? 'No customers match this search.' : 'No customers yet. They appear with their first order.'}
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
    </div>
  )
}

export default Customers
