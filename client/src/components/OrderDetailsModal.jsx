import { useState } from 'react'
import { Link } from 'react-router-dom'
import Modal from './Modal'
import OrderStatusBadge from './OrderStatusBadge'
import OrderEditModal from './OrderEditModal'
import ReturnModal from './ReturnModal'
import { useAuth } from '../context/AuthContext'
import { updateOrderStatus } from '../api/orders'
import { formatMoney, formatRate } from '../utils/money'
import { paymentMethodLabels, returnReasonLabels, netPaidCents } from '../utils/orders'
import { addressLines, hasAddress } from '../utils/address'
import './OrderDetailsModal.css'

// The button text for each next step
const actionLabels = {
  paid: 'Mark as paid',
  shipped: 'Mark as shipped',
  delivered: 'Mark as delivered',
  cancelled: 'Cancel order',
}

const formatDateTime = (iso) => new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(iso))

// Everything about one order, plus the buttons to move it to its next status.
// Props: order, onChanged(updatedOrder), onClose()
function OrderDetailsModal({ order: initialOrder, onChanged, onClose }) {
  const { can } = useAuth()
  const [order, setOrder] = useState(initialOrder) // replaced by the server's answer after a change
  const [busyStatus, setBusyStatus] = useState('') // which button is waiting for the server
  const [error, setError] = useState('')
  const [isEditing, setIsEditing] = useState(false) // the "Edit details" pop-up on top of this one
  const [isReturning, setIsReturning] = useState(false) // ...and the "Take a return" one

  // The SERVER says which steps are possible now (order.nextStatuses);
  // we only hide the ones this person isn't allowed to take.
  const actions = order.nextStatuses.filter((status) =>
    status === 'cancelled' ? can('cancel_orders') : can('update_orders'),
  )

  // The paperwork was changed → show the new values here, and refresh the list behind
  const handleSaved = (updated) => {
    setOrder(updated)
    onChanged(updated)
    setIsEditing(false)
  }

  // Something came back → the order now has a return and a refund on it
  const handleReturned = (updated) => {
    setOrder(updated)
    onChanged(updated)
    setIsReturning(false)
  }

  // Only a delivered order can have a return, and only until everything has come back
  const canTakeReturn = can('manage_returns') && order.status === 'delivered' && order.returnState !== 'full'

  const handleStatus = async (status) => {
    if (status === 'cancelled' && !window.confirm(`Cancel ${order.orderNumber}? The items go back into stock.`)) return

    setError('')
    setBusyStatus(status)
    try {
      const updated = await updateOrderStatus(order.id, status)
      setOrder(updated)
      onChanged(updated)
    } catch (err) {
      setError(err.message)
    } finally {
      setBusyStatus('')
    }
  }

  return (
    // Two pop-ups side by side, not one inside the other: nested, the inner one's clicks
    // and Esc would reach this <dialog> too and close both (the same trick as StockModal)
    <>
      <Modal title={`Order ${order.orderNumber}`} onClose={onClose} wide>
        <div className="order-summary">
          <OrderStatusBadge status={order.status} />
          <span>
            {formatDateTime(order.createdAt)} · taken by {order.createdBy.name}
          </span>
        </div>

        {/* Three short columns: who it's for, where it goes, how it was paid */}
        <section className="order-grid">
          <div>
            <h3 className="order-heading">Customer</h3>
            <p className="cell-strong">{order.customer.name}</p>
            {order.customer.email && <p className="order-muted">{order.customer.email}</p>}
            {order.customer.phone && <p className="order-muted">{order.customer.phone}</p>}
          </div>

          <div>
            <h3 className="order-heading">Shipping</h3>
            {hasAddress(order.shippingAddress) ? (
              addressLines(order.shippingAddress).map((line) => (
                <p key={line} className="order-muted">
                  {line}
                </p>
              ))
            ) : (
              <p className="order-muted">Collected at the counter</p>
            )}
            {order.carrier && (
              <p className="order-muted">
                {order.carrier}
                {order.trackingNumber && ` · ${order.trackingNumber}`}
              </p>
            )}
          </div>

          <div>
            <h3 className="order-heading">Payment</h3>
            <p className="order-muted">{paymentMethodLabels[order.paymentMethod] ?? order.paymentMethod}</p>
          </div>
        </section>

        {order.notes && (
          <section>
            <h3 className="order-heading">Internal note</h3>
            {/* A note may have line breaks, and `white-space: pre-line` in the CSS keeps them */}
            <p className="order-note">{order.notes}</p>
          </section>
        )}

        <section>
          <h3 className="order-heading">Items</h3>
          <div className="table-wrapper">
            <table className="table order-items">
              <thead>
                <tr>
                  <th>Product</th>
                  <th className="num">Qty</th>
                  <th className="num">Price</th>
                  <th className="num">Total</th>
                </tr>
              </thead>
              <tbody>
                {order.items.map((item) => (
                  <tr key={item.product}>
                    <td>
                      {item.name}
                      <span className="cell-sub">{item.sku}</span>
                    </td>
                    <td className="num">
                    {item.quantity}
                    {item.returnedQuantity > 0 && <span className="cell-sub">{item.returnedQuantity} returned</span>}
                  </td>
                    {/* The price at the moment of purchase, not today's price */}
                    <td className="num">{formatMoney(item.priceCents)}</td>
                    <td className="num">{formatMoney(item.priceCents * item.quantity)}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                {/* Subtotal, discount and tax are only worth a line when they say something:
                    without a code and without tax, the subtotal IS the total. */}
                {(order.discountCents > 0 || order.taxCents > 0) && (
                  <>
                    <tr>
                      <td colSpan={3}>Subtotal</td>
                      <td className="num">{formatMoney(order.subtotalCents)}</td>
                    </tr>
                    {order.discountCents > 0 && (
                      <tr>
                        <td colSpan={3}>Discount{order.discount && ` · ${order.discount.code}`}</td>
                        <td className="num order-refund">−{formatMoney(order.discountCents)}</td>
                      </tr>
                    )}
                    {order.taxCents > 0 && (
                      <tr>
                        <td colSpan={3}>Tax ({formatRate(order.taxRateBasisPoints)})</td>
                        <td className="num">{formatMoney(order.taxCents)}</td>
                      </tr>
                    )}
                  </>
                )}
                <tr>
                  <td colSpan={3}>Total</td>
                  <td className="num">{formatMoney(order.totalCents)}</td>
                </tr>
                {/* Only once something has been refunded: what went back, and what's left */}
                {order.refundedCents > 0 && (
                  <>
                    <tr>
                      <td colSpan={3}>Refunded</td>
                      <td className="num order-refund">−{formatMoney(order.refundedCents)}</td>
                    </tr>
                    <tr>
                      <td colSpan={3}>Kept</td>
                      <td className="num">{formatMoney(netPaidCents(order))}</td>
                    </tr>
                  </>
                )}
              </tfoot>
            </table>
          </div>
        </section>

        {order.returns.length > 0 && (
          <section>
            <h3 className="order-heading">Returns</h3>
            <ul className="order-returns">
              {order.returns.map((entry, index) => (
                <li key={index}>
                  <p>
                    <span className="cell-strong">{formatMoney(entry.refundCents)} refunded</span>{' '}
                    <span className="badge badge-neutral">{returnReasonLabels[entry.reason] ?? entry.reason}</span>{' '}
                    {entry.restocked ? (
                      <span className="badge badge-up">Back on the shelf</span>
                    ) : (
                      <span className="badge badge-warning">Not resold</span>
                    )}
                  </p>
                  <p className="order-muted">
                    {entry.items.map((item) => `${item.quantity} × ${item.name}`).join(', ')}
                  </p>
                  <p className="order-muted">
                    {formatDateTime(entry.at)} · {entry.by.name}
                    {entry.note && ` · ${entry.note}`}
                  </p>
                </li>
              ))}
            </ul>
          </section>
        )}

        <section>
          <h3 className="order-heading">History</h3>
          <ol className="order-history">
            {order.history.map((step, index) => (
              <li key={index}>
                <OrderStatusBadge status={step.status} />
                <span className="order-muted">
                  {formatDateTime(step.at)} · {step.by.name}
                </span>
              </li>
            ))}
          </ol>
        </section>

        {error && (
          <p className="alert alert-error" role="alert">
            {error}
          </p>
        )}

        <div className="form-actions order-actions">
          {/* Everyone who may see an order may print its invoice. A real link, so it can also be
              opened in a new tab (middle-click), leaving this pop-up where it is. */}
          <Link className="btn" to={`/orders/${order.id}/invoice`}>
            Invoice
          </Link>
          {can('update_orders') && (
            <button className="btn" onClick={() => setIsEditing(true)}>
              Edit details
            </button>
          )}
          {canTakeReturn && (
            <button className="btn" onClick={() => setIsReturning(true)}>
              Take a return
            </button>
          )}
          {actions.map((status) => (
            <button
              key={status}
              className={status === 'cancelled' ? 'btn btn-danger' : 'btn btn-primary'}
              onClick={() => handleStatus(status)}
              disabled={Boolean(busyStatus)}
            >
              {busyStatus === status ? 'Saving…' : actionLabels[status]}
            </button>
          ))}
          <button className="btn" onClick={onClose}>
            Close
          </button>
        </div>
      </Modal>

      {isEditing && <OrderEditModal order={order} onSaved={handleSaved} onClose={() => setIsEditing(false)} />}
      {isReturning && <ReturnModal order={order} onReturned={handleReturned} onClose={() => setIsReturning(false)} />}
    </>
  )
}

export default OrderDetailsModal
