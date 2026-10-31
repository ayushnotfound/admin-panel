import { useState } from 'react'
import Modal from './Modal'
import FormField from './FormField'
import { createReturn } from '../api/orders'
import { formatMoney } from '../utils/money'
import { returnReasonLabels, returnableQuantity } from '../utils/orders'
import './ReturnModal.css'

// "Take a return": some of a delivered order came back and the customer gets money back.
//
// Opened from OrderDetailsModal as a SIBLING pop-up (see StockModal for why).
// The amount is only a PREVIEW here — the server works the real refund out from the prices
// stored on the order, so a price change since then can never pay the customer more.
//
// Props: order, onReturned(updatedOrder), onClose()
function ReturnModal({ order, onReturned, onClose }) {
  // Only lines that still have something left to come back
  const lines = order.items.filter((item) => returnableQuantity(item) > 0)

  // How many of each line are being returned, keyed by product id: { '6710…': 2 }
  const [quantities, setQuantities] = useState({})
  const [reason, setReason] = useState('not_needed')
  const [note, setNote] = useState('')
  // Damaged goods can't be sold again, so "back on the shelf" starts off for that reason.
  // It stays a real choice, though — the person at the counter can see the item.
  const [restock, setRestock] = useState(true)
  const [errors, setErrors] = useState({})
  const [generalError, setGeneralError] = useState('')
  const [isSaving, setIsSaving] = useState(false)

  const setQuantity = (productId, value) => {
    setQuantities((prev) => ({ ...prev, [productId]: value }))
  }

  const handleReason = (event) => {
    const next = event.target.value
    setReason(next)
    setRestock(next !== 'damaged') // a sensible default, still changeable
  }

  // The chosen lines, and what they'd add up to
  const chosen = lines
    .map((item) => ({ item, quantity: Number(quantities[item.product] ?? 0) }))
    .filter(({ quantity }) => quantity > 0)
  const refundPreview = chosen.reduce((sum, { item, quantity }) => sum + item.priceCents * quantity, 0)

  const handleSubmit = async (event) => {
    event.preventDefault()
    setErrors({})
    setGeneralError('')

    if (chosen.length === 0) {
      setGeneralError('Choose at least one item to return.')
      return
    }

    setIsSaving(true)
    try {
      const updated = await createReturn(order.id, {
        items: chosen.map(({ item, quantity }) => ({ productId: item.product, quantity })),
        reason,
        note,
        restock,
      })
      onReturned(updated)
    } catch (error) {
      setErrors(error.errors ?? {})
      setGeneralError(Object.keys(error.errors ?? {}).length ? '' : error.message)
      setIsSaving(false)
    }
  }

  return (
    <Modal title={`Return · ${order.orderNumber}`} onClose={onClose}>
      <form className="form" onSubmit={handleSubmit}>
        <p className="field-hint">
          Choose what came back. The refund is worked out from the prices on this order, not today's
          prices.
        </p>

        <div className="return-lines">
          {lines.map((item) => {
            const left = returnableQuantity(item)
            return (
              <div key={item.product} className="return-line">
                <div>
                  <span className="cell-strong">{item.name}</span>
                  <span className="cell-sub">
                    {formatMoney(item.priceCents)} each · {left} of {item.quantity} can come back
                  </span>
                </div>
                <input
                  className="input return-qty"
                  type="number"
                  min="0"
                  max={left}
                  step="1"
                  value={quantities[item.product] ?? ''}
                  placeholder="0"
                  onChange={(event) => setQuantity(item.product, event.target.value)}
                  aria-label={`How many ${item.name} came back`}
                />
              </div>
            )
          })}
        </div>

        <FormField label="Reason" error={errors.reason}>
          <select className="input" value={reason} onChange={handleReason}>
            {Object.entries(returnReasonLabels).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </FormField>

        <label className="form-check">
          <input type="checkbox" checked={restock} onChange={(event) => setRestock(event.target.checked)} />
          <span>Put the items back on the shelf (leave off for damaged goods)</span>
        </label>

        <FormField label="Note" error={errors.note} hint="Optional — shown in the stock history too">
          <input className="input" value={note} onChange={(event) => setNote(event.target.value)} maxLength={200} />
        </FormField>

        {/* What the customer gets back, as you type */}
        <p className="return-preview">
          Refund <strong>{formatMoney(refundPreview)}</strong>
          {order.refundedCents > 0 && (
            <span className="return-preview-note"> · {formatMoney(order.refundedCents)} was already refunded</span>
          )}
        </p>

        {generalError && (
          <p className="alert alert-error" role="alert">
            {generalError}
          </p>
        )}

        <div className="form-actions">
          <button type="button" className="btn" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="btn btn-primary" disabled={isSaving}>
            {isSaving ? 'Saving…' : 'Take the return'}
          </button>
        </div>
      </form>
    </Modal>
  )
}

export default ReturnModal
