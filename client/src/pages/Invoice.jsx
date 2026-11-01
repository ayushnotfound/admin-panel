import { useEffect, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import OrderStatusBadge from '../components/OrderStatusBadge'
import { getOrder } from '../api/orders'
import { getSettings } from '../api/settings'
import { formatMoney, formatRate } from '../utils/money'
import { paymentMethodLabels, netPaidCents, returnReasonLabels } from '../utils/orders'
import { addressLines, hasAddress } from '../utils/address'
import './Invoice.css'

// The printable invoice for one order: /orders/:id/invoice
//
// It has a page of its own instead of a pop-up, and sits OUTSIDE the Layout frame
// (see App.jsx), so there's no sidebar or top bar to print. The "Print" button calls the
// browser's own print dialog, and the CSS file hides everything that isn't the invoice
// (@media print). Printing to PDF is the same dialog, so "save as PDF" works too.
//
// Everything on it comes from the server: the order (a receipt, with the prices as they were
// at the time) and the shop's own details from Settings.

const formatDate = (iso) => new Intl.DateTimeFormat(undefined, { dateStyle: 'long' }).format(new Date(iso))

function Invoice() {
  const { id } = useParams() // the ":id" part of the URL
  const [data, setData] = useState(null) // { order, settings }
  const [error, setError] = useState('')

  useEffect(() => {
    let ignore = false // see AuthContext for why
    // Both at once: neither needs the other
    Promise.all([getOrder(id), getSettings()])
      .then(([order, settings]) => {
        if (!ignore) setData({ order, settings })
      })
      .catch((err) => {
        if (!ignore) setError(err.message)
      })
    return () => {
      ignore = true
    }
  }, [id])

  if (error) {
    return (
      <div className="invoice-page">
        <p className="alert alert-error" role="alert">
          Couldn't load the invoice: {error}
        </p>
        <Link className="btn" to="/orders">
          Back to orders
        </Link>
      </div>
    )
  }

  if (!data) return <p className="invoice-page invoice-loading">Loading the invoice…</p>

  const { order, settings } = data
  const shipTo = addressLines(order.shippingAddress)

  return (
    <div className="invoice-page">
      {/* Buttons: on screen only — the print CSS hides them */}
      <div className="invoice-toolbar">
        <Link className="btn" to="/orders">
          ← Back to orders
        </Link>
        <button className="btn btn-primary" onClick={() => window.print()}>
          Print / save as PDF
        </button>
      </div>

      {/* The sheet of paper */}
      <article className="invoice">
        <header className="invoice-header">
          <div>
            <h1 className="invoice-store">{settings.storeName}</h1>
            {/* The address is one text box, so each line is shown as its own line */}
            {settings.storeAddress.split('\n').map((line) => (
              <p key={line} className="invoice-muted">
                {line}
              </p>
            ))}
            {settings.storeEmail && <p className="invoice-muted">{settings.storeEmail}</p>}
            {settings.storePhone && <p className="invoice-muted">{settings.storePhone}</p>}
          </div>

          <div className="invoice-meta">
            <h2 className="invoice-title">Invoice</h2>
            <p className="invoice-number">{order.orderNumber}</p>
            <p className="invoice-muted">{formatDate(order.createdAt)}</p>
            <p className="invoice-status">
              <OrderStatusBadge status={order.status} />
            </p>
          </div>
        </header>

        <section className="invoice-parties">
          <div>
            <h3 className="invoice-label">Billed to</h3>
            <p className="invoice-strong">{order.customer.name}</p>
            {order.customer.email && <p className="invoice-muted">{order.customer.email}</p>}
            {order.customer.phone && <p className="invoice-muted">{order.customer.phone}</p>}
          </div>

          <div>
            <h3 className="invoice-label">Shipped to</h3>
            {hasAddress(order.shippingAddress) ? (
              shipTo.map((line) => (
                <p key={line} className="invoice-muted">
                  {line}
                </p>
              ))
            ) : (
              <p className="invoice-muted">Collected at the counter</p>
            )}
          </div>

          <div>
            <h3 className="invoice-label">Payment</h3>
            <p className="invoice-muted">{paymentMethodLabels[order.paymentMethod] ?? order.paymentMethod}</p>
            {order.carrier && <p className="invoice-muted">{order.carrier}</p>}
            {order.trackingNumber && <p className="invoice-muted">Tracking: {order.trackingNumber}</p>}
          </div>
        </section>

        <table className="invoice-items">
          <thead>
            <tr>
              <th>Item</th>
              <th className="num">Qty</th>
              <th className="num">Price</th>
              <th className="num">Amount</th>
            </tr>
          </thead>
          <tbody>
            {order.items.map((item) => (
              <tr key={item.product}>
                <td>
                  <span className="invoice-strong">{item.name}</span>
                  <span className="invoice-sku">{item.sku}</span>
                </td>
                <td className="num">{item.quantity}</td>
                {/* The price at the moment of purchase, not today's price */}
                <td className="num">{formatMoney(item.priceCents)}</td>
                <td className="num">{formatMoney(item.priceCents * item.quantity)}</td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            {/* An invoice has to show HOW the total was reached, whenever it isn't just
                the lines added up — that's the point of the paperwork. */}
            {(order.discountCents > 0 || order.taxCents > 0) && (
              <>
                <tr>
                  <td colSpan={3}>Subtotal</td>
                  <td className="num">{formatMoney(order.subtotalCents)}</td>
                </tr>
                {order.discountCents > 0 && (
                  <tr>
                    <td colSpan={3}>Discount{order.discount && ` (${order.discount.code})`}</td>
                    <td className="num">−{formatMoney(order.discountCents)}</td>
                  </tr>
                )}
                {order.taxCents > 0 && (
                  <tr>
                    {/* The shop's name for its tax ("VAT", "Sales tax"), from the settings */}
                    <td colSpan={3}>
                      {settings.taxLabel} ({formatRate(order.taxRateBasisPoints)})
                    </td>
                    <td className="num">{formatMoney(order.taxCents)}</td>
                  </tr>
                )}
              </>
            )}
            <tr>
              <td colSpan={3}>Total</td>
              <td className="num">{formatMoney(order.totalCents)}</td>
            </tr>
            {/* A refunded invoice has to show it, or the paperwork wouldn't match the money */}
            {order.refundedCents > 0 && (
              <>
                <tr>
                  <td colSpan={3}>Refunded</td>
                  <td className="num">−{formatMoney(order.refundedCents)}</td>
                </tr>
                <tr>
                  <td colSpan={3}>Amount paid</td>
                  <td className="num">{formatMoney(netPaidCents(order))}</td>
                </tr>
              </>
            )}
          </tfoot>
        </table>

        {order.returns.length > 0 && (
          <section className="invoice-returns">
            <h3 className="invoice-label">Returns</h3>
            {order.returns.map((entry, index) => (
              <p key={index} className="invoice-muted">
                {formatDate(entry.at)} · {entry.items.map((item) => `${item.quantity} × ${item.name}`).join(', ')} ·{' '}
                {returnReasonLabels[entry.reason] ?? entry.reason} · {formatMoney(entry.refundCents)} refunded
              </p>
            ))}
          </section>
        )}

        <footer className="invoice-footer">
          {settings.invoiceFooter && <p>{settings.invoiceFooter}</p>}
          <p className="invoice-muted">Served by {order.createdBy.name}</p>
        </footer>
      </article>
    </div>
  )
}

export default Invoice
