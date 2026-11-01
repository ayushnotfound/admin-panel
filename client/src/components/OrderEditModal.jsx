import { useState } from 'react'
import Modal from './Modal'
import FormField from './FormField'
import { updateOrder } from '../api/orders'
import { paymentMethodLabels } from '../utils/orders'
import { emptyAddress } from '../utils/address'
import './OrderEditModal.css'

// The paperwork around an order: where it goes, how it was paid, which parcel it's in,
// and a note for colleagues. NOT the items or the total — those are the receipt, and a
// receipt isn't rewritten (the server refuses that too).
//
// Opened from OrderDetailsModal as a SIBLING pop-up, never nested inside it
// (a nested <dialog> would also pass its clicks and Esc to the outer one).
//
// Props: order, onSaved(updatedOrder), onClose()
function OrderEditModal({ order, onSaved, onClose }) {
  // A cancelled order is finished: the server only lets its note change
  const isCancelled = order.status === 'cancelled'

  const [form, setForm] = useState({
    // ...order.shippingAddress makes sure every part has a value, even on older orders
    shippingAddress: { ...emptyAddress, ...order.shippingAddress },
    paymentMethod: order.paymentMethod,
    trackingNumber: order.trackingNumber,
    carrier: order.carrier,
    notes: order.notes,
  })
  const [errors, setErrors] = useState({})
  const [generalError, setGeneralError] = useState('')
  const [isSaving, setIsSaving] = useState(false)

  const handleChange = (event) => {
    const { name, value } = event.target
    setForm((prev) => ({ ...prev, [name]: value }))
  }

  const handleAddressChange = (event) => {
    const { name, value } = event.target
    setForm((prev) => ({ ...prev, shippingAddress: { ...prev.shippingAddress, [name]: value } }))
  }

  const handleSubmit = async (event) => {
    event.preventDefault()
    setErrors({})
    setGeneralError('')
    setIsSaving(true)
    try {
      // On a cancelled order, only the note may be sent — anything else would be a 409
      const updated = await updateOrder(order.id, isCancelled ? { notes: form.notes } : form)
      onSaved(updated)
    } catch (error) {
      setErrors(error.errors ?? {})
      setGeneralError(Object.keys(error.errors ?? {}).length ? '' : error.message)
      setIsSaving(false)
    }
  }

  return (
    <Modal title={`Edit ${order.orderNumber}`} onClose={onClose}>
      <form className="form" onSubmit={handleSubmit}>
        {isCancelled && (
          <p className="field-hint order-edit-locked">
            This order is cancelled, so only the note can still be changed.
          </p>
        )}

        {!isCancelled && (
          <>
            <div className="form-section">
              <h3 className="order-edit-heading">Shipping address</h3>
              <p className="field-hint">Leave empty for a sale at the counter.</p>
            </div>
            <FormField label="Address line 1" error={errors['shippingAddress.line1']}>
              <input
                className="input"
                name="line1"
                value={form.shippingAddress.line1}
                onChange={handleAddressChange}
                autoComplete="off"
              />
            </FormField>
            <FormField label="Address line 2" error={errors['shippingAddress.line2']} hint="Optional">
              <input className="input" name="line2" value={form.shippingAddress.line2} onChange={handleAddressChange} />
            </FormField>
            <div className="form-row">
              <FormField label="City" error={errors['shippingAddress.city']}>
                <input className="input" name="city" value={form.shippingAddress.city} onChange={handleAddressChange} />
              </FormField>
              <FormField label="Postcode" error={errors['shippingAddress.postcode']}>
                <input
                  className="input"
                  name="postcode"
                  value={form.shippingAddress.postcode}
                  onChange={handleAddressChange}
                />
              </FormField>
            </div>
            <FormField label="Country" error={errors['shippingAddress.country']}>
              <input className="input" name="country" value={form.shippingAddress.country} onChange={handleAddressChange} />
            </FormField>

            <div className="form-section">
              <h3 className="order-edit-heading">Payment &amp; parcel</h3>
            </div>
            <FormField label="Paid by" error={errors.paymentMethod}>
              <select className="input" name="paymentMethod" value={form.paymentMethod} onChange={handleChange}>
                {Object.entries(paymentMethodLabels).map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </select>
            </FormField>
            <div className="form-row">
              <FormField label="Carrier" error={errors.carrier} hint="Who delivers it">
                <input className="input" name="carrier" value={form.carrier} onChange={handleChange} />
              </FormField>
              <FormField label="Tracking number" error={errors.trackingNumber} hint="Optional">
                <input className="input" name="trackingNumber" value={form.trackingNumber} onChange={handleChange} />
              </FormField>
            </div>
          </>
        )}

        <FormField label="Internal note" error={errors.notes} hint="For colleagues — the customer never sees it">
          <textarea className="input" name="notes" rows={3} value={form.notes} onChange={handleChange} maxLength={500} />
        </FormField>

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
            {isSaving ? 'Saving…' : 'Save details'}
          </button>
        </div>
      </form>
    </Modal>
  )
}

export default OrderEditModal
