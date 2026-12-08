import { useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import Pagination from '../components/Pagination'
import SortHeader from '../components/SortHeader'
import ListPlaceholder from '../components/ListPlaceholder'
import OrderStatusBadge from '../components/OrderStatusBadge'
import OrderDetailsModal from '../components/OrderDetailsModal'
import NewOrderModal from '../components/NewOrderModal'
import ExportButton from '../components/ExportButton'
import { useAuth } from '../context/AuthContext'
import { useDebouncedValue } from '../hooks/useDebouncedValue'
import { usePagedList } from '../hooks/usePagedList'
import { getOrders } from '../api/orders'
import { downloadOrdersCsv } from '../api/reports'
import { formatMoney } from '../utils/money'
import { returnStateLabels } from '../utils/orders'
import { nextSort } from '../utils/sorting'
// (no Orders.css: this page only uses the shared "List pages" styles in index.css)

const PAGE_SIZE = 10

const columns = [
  { key: 'orderNumber', label: 'Order', sortable: true, firstOrder: 'desc' },
  { key: 'createdAt', label: 'Date', sortable: true, firstOrder: 'desc' },
  { key: 'customer', label: 'Customer' },
  { key: 'itemCount', label: 'Items', numeric: true },
  { key: 'totalCents', label: 'Total', sortable: true, firstOrder: 'desc', numeric: true },
  { key: 'status', label: 'Status' },
  { key: 'createdBy', label: 'Taken by' },
]

const statusOptions = ['pending', 'paid', 'shipped', 'delivered', 'cancelled']

const formatDate = (iso) => new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' }).format(new Date(iso))

// Orders page — everyone can see orders; employees and up can create them and move them forward
// WHOSE ORDERS ARE ON THIS PAGE (Phase 24). The server sends `scope` — 'own' for an employee
// (the orders they took, plus their own customers'), 'team' for a manager, 'shop' for an admin
// — and decides it from the login, so there is no parameter here to get wrong. All the browser
// does is give that answer a name, exactly as the Dashboard does with its `scopeWords`.
//
// "Your orders" is honest about what an employee is looking at. Leaving it as plain "Orders"
// would quietly suggest the list is the whole shop's and that the shop had three.
const scopeTitles = {
  own: 'Your orders',
  team: "Your team's orders",
  shop: 'Orders',
}

function Orders() {
  const { can } = useAuth()
  const canCreate = can('create_orders')

  // --- What's chosen on screen (the server does the work). Newest orders first. ---
  // ----- A search that can arrive in the URL -----
  // The notification bell links here as `?search=ORD-01234`, so the page opens with that
  // already in the box. The box itself still owns the value (typing doesn't rewrite the URL);
  // the URL is only ever a STARTING point (see the block below the page state).
  const [searchParams] = useSearchParams()
  const [search, setSearch] = useState(() => searchParams.get('search') ?? '')

  const debouncedSearch = useDebouncedValue(search.trim())
  const [status, setStatus] = useState('')
  const [returned, setReturned] = useState('') // '' = all orders, 'true' = only ones with a return
  const [from, setFrom] = useState('') // "YYYY-MM-DD" — exactly what <input type="date"> gives
  const [to, setTo] = useState('')
  const [sort, setSort] = useState({ key: 'createdAt', order: 'desc' })
  const [page, setPage] = useState(1)
  // The URL is read again if it changes while this page is already open — following a second
  // bell link to /orders?search=… must move the box, not be ignored because the page happens
  // to be mounted already.
  //
  // This is done DURING RENDER rather than in an effect, which is React's own advice for
  // "adjust some state when something outside changes". The trick is the remembered copy
  // below: the moment the URL differs from the one we last acted on, we copy the new value
  // into the box and start again at page 1. React notices the state changed mid-render,
  // throws this render away and immediately renders again with the new values — so nothing
  // half-finished is ever painted, and there is no extra round trip to the server.
  //
  // In an effect it would work too, but the page would first render with the OLD search,
  // then re-render with the new one — a visible flicker of the wrong list.
  const urlSearch = searchParams.get('search')
  const [appliedUrlSearch, setAppliedUrlSearch] = useState(urlSearch)

  if (urlSearch !== appliedUrlSearch) {
    setAppliedUrlSearch(urlSearch)
    // Only when the link actually carries a search. Navigating to a plain /orders leaves
    // whatever someone had typed alone.
    if (urlSearch !== null) {
      setSearch(urlSearch)
      setPage(1)
    }
  }

  const { data, isLoading, error, reload } = usePagedList(getOrders, {
    search: debouncedSearch,
    status,
    returned,
    from,
    to,
    sort: sort.key,
    order: sort.order,
    page,
    limit: PAGE_SIZE,
  })

  const [openOrder, setOpenOrder] = useState(null) // the order shown in the details pop-up
  const [isCreating, setIsCreating] = useState(false)

  const changeFilter = (setter) => (event) => {
    setter(event.target.value)
    setPage(1)
  }

  const handleSort = (column) => {
    setSort((current) => nextSort(current, column))
    setPage(1)
  }

  const clearFilters = () => {
    setSearch('')
    setStatus('')
    setReturned('')
    setFrom('')
    setTo('')
    setPage(1)
  }

  // A new order was created → refresh the list and open it, so the next step is one click away
  const handleCreated = (order) => {
    setIsCreating(false)
    reload()
    setOpenOrder(order)
  }

  if (!data) {
    return <ListPlaceholder loadingText="Loading orders…" error={error} onRetry={reload} what="orders" />
  }

  const hasFilters = search || status || returned || from || to

  return (
    <div className="card">
      <div className="list-toolbar">
        <div>
          <h2 className="list-title">{scopeTitles[data.scope] ?? 'Orders'}</h2>
          <p className="list-count">
            {data.total} {data.total === 1 ? 'order' : 'orders'}
            {isLoading && ' · loading…'}
          </p>
        </div>

        <div className="list-filters">
          <input
            className="input list-search"
            type="search"
            placeholder="Order number or customer…"
            value={search}
            onChange={changeFilter(setSearch)}
            aria-label="Search orders"
          />
          <select className="input list-select" value={status} onChange={changeFilter(setStatus)} aria-label="Filter by status">
            <option value="">Any status</option>
            {statusOptions.map((option) => (
              <option key={option} value={option}>
                {option}
              </option>
            ))}
          </select>
          <select
            className="input list-select"
            value={returned}
            onChange={changeFilter(setReturned)}
            aria-label="Filter by returns"
          >
            <option value="">Any return</option>
            <option value="true">With a return</option>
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
          <ExportButton download={downloadOrdersCsv} params={{ status, from, to }} />
          {canCreate && (
            <button className="btn btn-primary" onClick={() => setIsCreating(true)}>
              + New order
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
            {data.items.map((order) => (
              <tr key={order.id} className={order.status === 'cancelled' ? 'row-muted' : undefined}>
                <td className="cell-strong">{order.orderNumber}</td>
                <td>{formatDate(order.createdAt)}</td>
                <td>
                  {order.customer.name}
                  {order.customer.email && <span className="cell-sub">{order.customer.email}</span>}
                </td>
                <td className="num">{order.itemCount}</td>
                <td className="num">
                  {formatMoney(order.totalCents)}
                  {order.refundedCents > 0 && <span className="cell-sub">−{formatMoney(order.refundedCents)} refunded</span>}
                </td>
                <td>
                  <OrderStatusBadge status={order.status} />
                  {/* The server works out `returnState` ('none' | 'partial' | 'full') */}
                  {order.returnState !== 'none' && (
                    <span className="badge badge-warning order-return-badge">{returnStateLabels[order.returnState]}</span>
                  )}
                </td>
                <td>{order.createdBy.name}</td>
                <td>
                  <button className="btn btn-small" onClick={() => setOpenOrder(order)}>
                    View
                  </button>
                </td>
              </tr>
            ))}

            {data.items.length === 0 && (
              <tr>
                <td colSpan={columns.length + 1} className="list-empty">
                  {hasFilters ? 'No orders match these filters.' : 'No orders yet.'}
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

      {openOrder && (
        <OrderDetailsModal key={openOrder.id} order={openOrder} onChanged={reload} onClose={() => setOpenOrder(null)} />
      )}
      {isCreating && <NewOrderModal onCreated={handleCreated} onClose={() => setIsCreating(false)} />}
    </div>
  )
}

export default Orders
