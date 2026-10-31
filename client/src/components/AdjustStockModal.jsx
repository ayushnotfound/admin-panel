import { useState } from 'react'
import Modal from './Modal'
import FormField from './FormField'
import { adjustStock } from '../api/products'
import { stockReasonLabels, stockAfterAdjust, formatChange } from '../utils/stock'
import './AdjustStockModal.css'

// The reasons a person can pick, with the words that change along with them.
// (The server has the same four in models/StockMovement.js and decides what each one does.)
const options = [
  {
    reason: 'received',
    hint: 'A delivery arrived: adds to the stock',
    quantityLabel: 'How many arrived?',
    notePlaceholder: 'e.g. Delivery from TechSupply',
  },
  {
    reason: 'damaged',
    hint: "Broken, can't be sold: removes from the stock",
    quantityLabel: 'How many are damaged?',
    notePlaceholder: 'e.g. Box crushed in delivery',
  },
  {
    reason: 'lost',
    hint: 'Missing or stolen: removes from the stock',
    quantityLabel: 'How many are missing?',
    notePlaceholder: 'e.g. Not found after the weekend',
  },
  {
    reason: 'count',
    hint: 'You counted the shelf: the stock becomes that number',
    quantityLabel: 'How many did you count?',
    notePlaceholder: 'e.g. Monthly shelf count',
  },
]

// The pop-up for changing a product's stock WITH A REASON. It talks to the API itself.
// Props: product, onSaved(product) — the product with its new stock, onClose()
function AdjustStockModal({ product, onSaved, onClose }) {
  const [reason, setReason] = useState('received')
  const [quantity, setQuantity] = useState('') // text while typing, like the price in ProductFormModal
  const [note, setNote] = useState('')
  const [errors, setErrors] = useState({})
  const [generalError, setGeneralError] = useState('')
  const [isSaving, setIsSaving] = useState(false)

  const option = options.find((o) => o.reason === reason)

  // The live preview: "42 → 54 (+12)". Only once the quantity is a whole number.
  const amount = /^\d+$/.test(quantity.trim()) ? Number(quantity) : null
  const after = amount === null ? null : stockAfterAdjust(product.stock, reason, amount)
  // Removing more than there is: we still let you send it (the stock may have changed since this
  // pop-up opened, and the server has the final word), but the preview warns you first.
  const tooMany = after !== null && after < 0

  const handleSubmit = async (event) => {
    event.preventDefault()
    setGeneralError('')

    if (amount === null) {
      setErrors({ quantity: 'Enter a whole number, like 12' })
      return
    }
    setErrors({})

    setIsSaving(true)
    try {
      // An empty note is simply left out
      onSaved(await adjustStock(product.id, { reason, quantity: amount, ...(note.trim() && { note }) }))
      onClose()
    } catch (error) {
      // e.g. 409 "Only 3 left of Wireless Mouse" (no field errors) → shown in the red box
      setErrors(error.errors ?? {})
      if (Object.keys(error.errors ?? {}).length === 0) setGeneralError(error.message)
    } finally {
      setIsSaving(false)
    }
  }

  return (
    <Modal title={`Adjust stock · ${product.name}`} onClose={onClose}>
      <form className="form" onSubmit={handleSubmit}>
        {/* <fieldset> + <legend> = a labelled group, so screen readers say "Reason" for all four choices */}
        <fieldset className="adjust-reasons">
          <legend>Reason</legend>
          {options.map((o) => (
            <label key={o.reason} className={o.reason === reason ? 'adjust-reason adjust-reason-active' : 'adjust-reason'}>
              <input type="radio" name="reason" value={o.reason} checked={o.reason === reason} onChange={() => setReason(o.reason)} />
              <span>
                <span className="cell-strong">{stockReasonLabels[o.reason]}</span>
                <span className="cell-sub">{o.hint}</span>
              </span>
            </label>
          ))}
          {errors.reason && <small className="field-error">{errors.reason}</small>}
        </fieldset>

        <FormField label={option.quantityLabel} error={errors.quantity}>
          <input
            className="input"
            type="number"
            min="0"
            step="1"
            inputMode="numeric"
            value={quantity}
            onChange={(event) => setQuantity(event.target.value)}
            aria-invalid={Boolean(errors.quantity)}
            required
          />
        </FormField>

        <FormField label="Note (optional)" error={errors.note}>
          <input
            className="input"
            value={note}
            maxLength={200}
            placeholder={option.notePlaceholder}
            onChange={(event) => setNote(event.target.value)}
            aria-invalid={Boolean(errors.note)}
          />
        </FormField>

        {/* aria-live: screen readers read the new numbers out when they change */}
        <p className={tooMany ? 'adjust-preview adjust-preview-warning' : 'adjust-preview'} aria-live="polite">
          In stock: <strong>{product.stock}</strong>
          {after !== null && (
            <>
              {' → '}
              <strong>{after}</strong> ({formatChange(after - product.stock)})
            </>
          )}
          {tooMany && <span> · there are only {product.stock}</span>}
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
            {isSaving ? 'Saving…' : 'Save'}
          </button>
        </div>
      </form>
    </Modal>
  )
}

export default AdjustStockModal
