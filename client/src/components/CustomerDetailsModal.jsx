import { useState } from 'react'
import Modal from './Modal'
import Pagination from './Pagination'
import OrderStatusBadge from './OrderStatusBadge'
import OrderDetailsModal from './OrderDetailsModal'
import CustomerFormModal from './CustomerFormModal'
import AssignCustomerModal from './AssignCustomerModal'
import { useAuth } from '../context/AuthContext'
import { usePagedList } from '../hooks/usePagedList'
import { getOrders } from '../api/orders'
import { getCustomers, deleteCustomer, updateCustomer } from '../api/customers'
import { formatMoney } from '../utils/money'
import { addressLines, hasAddress } from '../utils/address'
import { customerSourceLabels, customerStageLabels, choosableStages, describeCustomer } from '../utils/customers'
import './CustomerDetailsModal.css'

const PAGE_SIZE = 5

const formatDate = (iso) => (iso ? new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' }).format(new Date(iso)) : '—')

// One customer: what we know about them, their totals, and their orders (newest first).
//
// The top half is the RECORD — company, address, how we met them, notes — which only exists if
// somebody wrote it down. The bottom half is the orders, which are added up by the server and
// can't be edited here: an order is a receipt. A LEAD has the top half and nothing else.
//
// "View" on an order opens the usual order pop-up ON TOP of this one; closing it brings you back.
// Props: customer (a row from the Customers list), onChanged() — something changed, onClose()
function CustomerDetailsModal({ customer: initialCustomer, onChanged, onClose }) {
  const { can } = useAuth()

  // Starts as the row we were given; replaced by fresh numbers after anything changes
  const [customer, setCustomer] = useState(initialCustomer)
  const [page, setPage] = useState(1)
  const [openOrder, setOpenOrder] = useState(null)
  const [isEditing, setIsEditing] = useState(false)
  const [isAssigning, setIsAssigning] = useState(false)
  const [actionError, setActionError] = useState('')
  const [isDeleting, setIsDeleting] = useState(false)
  const [isMovingStage, setIsMovingStage] = useState(false)

  const record = customer.record

  // The same hook as the list pages: this customer's orders, one page at a time
  const { data, isLoading, error, reload } = usePagedList(getOrders, {
    customerEmail: customer.email,
    sort: 'createdAt',
    order: 'desc',
    page,
    limit: PAGE_SIZE,
  })

  // Ask the server for this one customer again — both halves, freshly put together
  const refreshCustomer = () =>
    getCustomers({ email: customer.email })
      .then((result) => {
        if (result.items[0]) setCustomer(result.items[0])
      })
      .catch(() => {}) // not essential: it's fresh again the next time this pop-up opens

  // An order was changed in the pop-up on top (e.g. cancelled). Now three things are out of date:
  // the order's row here, this customer's totals ("spent"), and the Customers list behind us.
  const handleOrderChanged = () => {
    reload()
    onChanged()
    refreshCustomer()
  }

  // The record was added or edited. The orders didn't move, so only the record half is stale.
  const handleRecordSaved = () => {
    onChanged()
    refreshCustomer()
  }

  // Moving a lead along is the commonest thing anybody does to one, so it is a drop-down right
  // here rather than a trip through the edit form. The server logs it as its own kind of event
  // (`customer.stage_changed`), which is why this doesn't go through the form either.
  const handleStage = async (event) => {
    const stage = event.target.value
    setActionError('')
    setIsMovingStage(true)
    try {
      await updateCustomer(record.id, { stage })
      onChanged()
      await refreshCustomer()
    } catch (err) {
      setActionError(`Couldn't move them along: ${err.message}`)
    }
    setIsMovingStage(false)
  }

  const handleDelete = async () => {
    const ok = window.confirm(
      `Delete the record for ${record.name}?\n\n` +
        (customer.orderCount > 0
          ? "Their orders are not touched — they stay on this page, built from their orders, exactly as before anybody wrote a record.\n\nWhat is lost is the company, address, notes and how you met them."
          : "They haven't ordered anything, so this removes them from the page completely."),
    )
    if (!ok) return

    setActionError('')
    setIsDeleting(true)
    try {
      await deleteCustomer(record.id)
      onChanged()
      onClose() // the row behind us has changed shape (or gone) — start again from the list
    } catch (err) {
      setActionError(`Couldn't delete the record: ${err.message}`)
      setIsDeleting(false)
    }
  }

  return (
    // Pop-ups side by side, not one inside the other: each is a separate <dialog> that the
    // browser puts on top. Nested inside, their events (click, close) would also reach this one.
    <>
      <Modal title={customer.name} onClose={onClose} wide>
        <p className="customer-contact">
          {describeCustomer(customer)}
          {' · '}
          {customer.email}
          {customer.phone && ` · ${customer.phone}`}
        </p>

        <section className="customer-record">
          <div className="card-head">
            <h3 className="customer-heading">What we know</h3>
            {can('manage_own_customers') &&
              (record ? (
                <div className="row-actions">
                  {/* Handing somebody over is a different act from correcting their details, so
                      it is a different button and a different permission (admins and managers). */}
                  {can('assign_customers') && (
                    <button className="btn btn-small" onClick={() => setIsAssigning(true)}>
                      Assign
                    </button>
                  )}
                  <button className="btn btn-small" onClick={() => setIsEditing(true)}>
                    Edit
                  </button>
                  <button className="btn btn-small btn-danger" onClick={handleDelete} disabled={isDeleting}>
                    {isDeleting ? 'Deleting…' : 'Delete record'}
                  </button>
                </div>
              ) : (
                <button className="btn btn-small" onClick={() => setIsEditing(true)}>
                  Add record
                </button>
              ))}
          </div>

          {record ? (
            <dl className="customer-record-fields">
              <div>
                <dt>Company</dt>
                <dd>{record.company || '—'}</dd>
              </div>
              <div>
                <dt>How we met</dt>
                <dd>{customerSourceLabels[record.source] ?? record.source}</dd>
              </div>
              <div>
                <dt>Looked after by</dt>
                <dd>
                  {record.owner?.name ?? 'nobody yet'}
                  {/* Only shown while it is recent news; after that it is just history */}
                  {record.assignedBy && (
                    <span className="cell-sub">
                      given by {record.assignedBy.name} on {formatDate(record.assignedAt)}
                    </span>
                  )}
                </dd>
              </div>
              <div>
                <dt>Stage</dt>
                <dd>
                  {/* A customer is `won` by definition (they have ordered), and that is not a
                      choice anybody gets to change — so they see the word, not a drop-down. */}
                  {customer.status === 'customer' || !can('manage_own_customers') ? (
                    customerStageLabels[customer.stage] ?? customer.stage
                  ) : (
                    <select
                      className="input list-select"
                      value={record.stage}
                      onChange={handleStage}
                      disabled={isMovingStage}
                      aria-label="Stage"
                    >
                      {choosableStages.map((value) => (
                        <option key={value} value={value}>
                          {customerStageLabels[value]}
                        </option>
                      ))}
                    </select>
                  )}
                </dd>
              </div>
              <div>
                <dt>Address</dt>
                <dd>
                  {hasAddress(record.address) ? (
                    addressLines(record.address).map((line) => <span key={line}>{line}</span>)
                  ) : (
                    '—'
                  )}
                </dd>
              </div>
              <div>
                <dt>Notes</dt>
                <dd>{record.notes || '—'}</dd>
              </div>
              <div className="customer-record-added">
                <dt>Written down</dt>
                <dd>
                  {formatDate(record.createdAt)} by {record.createdBy?.name ?? 'somebody'}
                </dd>
              </div>
            </dl>
          ) : (
            <p className="field-hint">
              Nobody has written anything down about this customer yet — everything below comes from their orders.
            </p>
          )}
        </section>

        {actionError && (
          <p className="alert alert-error" role="alert">
            {actionError}
          </p>
        )}

        {/* <dl> = a list of "term → value" pairs, which is exactly what these are */}
        <dl className="customer-stats">
          <div>
            <dt>Orders</dt>
            <dd>{customer.orderCount}</dd>
          </div>
          <div>
            <dt>Spent</dt>
            <dd title="Cancelled orders are not included">
              {customer.orderCount > 0 ? formatMoney(customer.spentCents) : '—'}
            </dd>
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

          {data && data.total === 0 && (
            <p className="field-hint">
              No orders yet. {customer.status === 'lead' && 'They become a customer with their first one.'}
            </p>
          )}

          {data && data.total > 0 && (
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

      {isAssigning && (
        <AssignCustomerModal
          customer={customer}
          onAssigned={handleRecordSaved}
          onClose={() => setIsAssigning(false)}
        />
      )}

      {isEditing && (
        <CustomerFormModal
          record={record}
          // Adding a record for somebody who already has orders: the email is theirs and fixed,
          // because that email is the only thing that joins the two halves together.
          knownEmail={customer.email}
          knownName={customer.name}
          onSaved={handleRecordSaved}
          onClose={() => setIsEditing(false)}
        />
      )}
    </>
  )
}

export default CustomerDetailsModal
