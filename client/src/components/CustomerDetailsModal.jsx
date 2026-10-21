import { useState } from 'react'
import Modal from './Modal'
import Pagination from './Pagination'
import OrderStatusBadge from './OrderStatusBadge'
import OrderDetailsModal from './OrderDetailsModal'
import { usePagedList } from '../hooks/usePagedList'
import { getOrders } from '../api/orders'
import { getCustomers } from '../api/customers'
import { formatMoney } from '../utils/money'
import './CustomerDetailsModal.css'

const PAGE_SIZE = 5

const formatDate = (iso) => new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' }).format(new Date(iso))

// One customer: their totals and their orders, newest first.
// "View" on an order opens the usual order pop-up ON TOP of this one; closing it brings you back here.
// Props: customer (a row from the Customers list), onChanged() — one of their orders changed, onClose()
function CustomerDetailsModal({ customer: initialCustomer, onChanged, onClose }) {
  // Starts as the row we were given; replaced by fresh totals after an order changes
  const [customer, setCustomer] = useState(initialCustomer)
  const [page, setPage] = useState(1)
  const [openOrder, setOpenOrder] = useState(null)

  // The same hook as the list pages: this customer's orders, one page at a time
  const { data, isLoading, error, reload } = usePagedList(getOrders, {
    customerEmail: customer.email,
    sort: 'createdAt',
    order: 'desc',
    page,
    limit: PAGE_SIZE,
  })

  // An order was changed in the pop-up on top (e.g. cancelled). Now three things are out of date:
  // the order's row here, this customer's totals ("spent"), and the Customers list behind us.
  const handleOrderChanged = () => {
    reload()
    onChanged()
    getCustomers({ email: customer.email })
      .then((result) => {
        if (result.items[0]) setCustomer(result.items[0])
      })
      .catch(() => {}) // not essential: the totals are fresh again the next time this pop-up opens
  }

  return (
    // Two pop-ups side by side, not one inside the other: the order pop-up is a separate <dialog>
    // that the browser puts on top. Nested inside, its events (click, close) would also reach this one.
    <>
      <Modal title={customer.name} onClose={onClose} wide>
        <p className="customer-contact">
          {customer.email}
          {customer.phone && ` · ${customer.phone}`}
        </p>

        {/* <dl> = a list of "term → value" pairs, which is exactly what these are */}
        <dl className="customer-stats">
          <div>
            <dt>Orders</dt>
            <dd>{customer.orderCount}</dd>
          </div>
          <div>
            <dt>Spent</dt>
            <dd title="Cancelled orders are not included">{formatMoney(customer.spentCents)}</dd>
          </div>
          <div>
            <dt>Customer since</dt>
            <dd>{formatDate(customer.firstOrderAt)}</dd>
          </div>
          <div>
            <dt>Last order</dt>
            <dd>{formatDate(customer.lastOrderAt)}</dd>
          </div>
        </dl>

        <section>
          <h3 className="customer-heading">Orders</h3>

          {!data && !error && <p className="field-hint">Loading orders…</p>}
          {error && (
            <div className="alert alert-error list-alert" role="alert">
              <span>Couldn't load the orders: {error}</span>
              <button className="btn btn-small" onClick={reload}>
                Try again
              </button>
            </div>
          )}

          {data && (
            <>
              <div className={isLoading ? 'table-wrapper list-busy' : 'table-wrapper'} aria-busy={isLoading}>
                <table className="table customer-orders">
                  <thead>
                    <tr>
                      <th>Order</th>
                      <th>Date</th>
                      <th>Status</th>
                      <th className="num">Total</th>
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
                          <OrderStatusBadge status={order.status} />
                        </td>
                        <td className="num">{formatMoney(order.totalCents)}</td>
                        <td>
                          <button className="btn btn-small" onClick={() => setOpenOrder(order)}>
                            View
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {/* Most customers fit on one page — then the page buttons are just noise */}
              {data.pages > 1 && (
                <Pagination
                  currentPage={data.page}
                  totalPages={data.pages}
                  totalItems={data.total}
                  pageSize={data.limit}
                  onPageChange={setPage}
                />
              )}
            </>
          )}
        </section>

        <div className="form-actions">
          <button className="btn" onClick={onClose}>
            Close
          </button>
        </div>
      </Modal>

      {openOrder && (
        <OrderDetailsModal
          key={openOrder.id}
          order={openOrder}
          onChanged={handleOrderChanged}
          onClose={() => setOpenOrder(null)}
        />
      )}
    </>
  )
}

export default CustomerDetailsModal
