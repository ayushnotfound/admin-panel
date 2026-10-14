import { useState } from 'react'
import Modal from './Modal'
import OrderStatusBadge from './OrderStatusBadge'
import { useAuth } from '../context/AuthContext'
import { updateOrderStatus } from '../api/orders'
import { formatMoney } from '../utils/money'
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

  // The SERVER says which steps are possible now (order.nextStatuses);
  // we only hide the ones this person isn't allowed to take.
  const actions = order.nextStatuses.filter((status) =>
    status === 'cancelled' ? can('cancel_orders') : can('update_orders'),
  )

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
    <Modal title={`Order ${order.orderNumber}`} onClose={onClose} wide>
      <div className="order-summary">
        <OrderStatusBadge status={order.status} />
        <span>
          {formatDateTime(order.createdAt)} · taken by {order.createdBy.name}
        </span>
      </div>

      <section>
        <h3 className="order-heading">Customer</h3>
        <p className="cell-strong">{order.customer.name}</p>
        {order.customer.email && <p className="order-muted">{order.customer.email}</p>}
        {order.customer.phone && <p className="order-muted">{order.customer.phone}</p>}
      </section>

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
                  <td className="num">{item.quantity}</td>
                  {/* The price at the moment of purchase, not today's price */}
                  <td className="num">{formatMoney(item.priceCents)}</td>
                  <td className="num">{formatMoney(item.priceCents * item.quantity)}</td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr>
                <td colSpan={3}>Total</td>
                <td className="num">{formatMoney(order.totalCents)}</td>
              </tr>
            </tfoot>
          </table>
        </div>
      </section>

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
  )
}

export default OrderDetailsModal
