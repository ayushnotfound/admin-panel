import { useState } from 'react'
import Modal from './Modal'
import FormField from './FormField'
import { createDiscount, updateDiscount } from '../api/discounts'
import { toCents, centsToInput, toBasisPoints, basisPointsToInput } from '../utils/money'
import { discountTypeLabels } from '../utils/discounts'

// Add or edit a discount code. Props: discount (null = adding), onSaved(), onClose()
//
// The one thing to understand here: `value` means two different things, so the form asks
// for it in the unit a person thinks in and converts at the edge, exactly like prices.
//   percent → "10"    becomes 1000 basis points
//   fixed   → "5.00"  becomes 500 cents
function DiscountFormModal({ discount, onSaved, onClose }) {
  const isEditing = Boolean(discount)

  // Dates come back from the server as full timestamps; <input type="date"> wants "2026-12-01"
  const dateInput = (value) => (value ? String(value).slice(0, 10) : '')

  const [form, setForm] = useState({
    code: discount?.code ?? '',
    description: discount?.description ?? '',
    type: discount?.type ?? 'percent',
    // Shown in the unit that matches the type
    value: discount
      ? discount.type === 'percent'
        ? basisPointsToInput(discount.value)
        : centsToInput(discount.value)
      : '',
    minSubtotal: discount?.minSubtotalCents ? centsToInput(discount.minSubtotalCents) : '',
    startsAt: dateInput(discount?.startsAt),
    endsAt: dateInput(discount?.endsAt),
    maxUses: discount?.maxUses ? String(discount.maxUses) : '',
    isActive: discount?.isActive ?? true,
  })
  const [errors, setErrors] = useState({})
  const [generalError, setGeneralError] = useState('')
  const [isSaving, setIsSaving] = useState(false)

  const handleChange = (event) => {
    const { name, value, type, checked } = event.target
    setForm((prev) => ({ ...prev, [name]: type === 'checkbox' ? checked : value }))
  }

  const handleSubmit = async (event) => {
    event.preventDefault()
    setErrors({})
    setGeneralError('')

    // Turn what was typed into the whole numbers the server stores
    const value = form.type === 'percent' ? toBasisPoints(form.value) : toCents(form.value)
    if (value === null || value < 1) {
      setErrors({ value: form.type === 'percent' ? 'Enter a percentage, e.g. 10 or 7.5' : 'Enter an amount, e.g. 5.00' })
      return
    }
    const minSubtotalCents = form.minSubtotal ? toCents(form.minSubtotal) : 0
    if (minSubtotalCents === null) {
      setErrors({ minSubtotal: 'Enter an amount, e.g. 50.00' })
      return
    }

    const fields = {
      description: form.description,
      type: form.type,
      value,
      minSubtotalCents,
      startsAt: form.startsAt,
      endsAt: form.endsAt,
      maxUses: form.maxUses ? Number(form.maxUses) : 0,
      isActive: form.isActive,
    }

    setIsSaving(true)
    try {
      // The code is only sent when adding — it can't be renamed afterwards
      if (isEditing) await updateDiscount(discount.id, fields)
      else await createDiscount({ ...fields, code: form.code })
      onSaved()
    } catch (error) {
      setErrors(error.errors ?? {})
      setGeneralError(Object.keys(error.errors ?? {}).length ? '' : error.message)
      setIsSaving(false)
    }
  }

  return (
    <Modal title={isEditing ? `Edit ${discount.code}` : 'New discount code'} onClose={onClose}>
      <form className="form" onSubmit={handleSubmit}>
        {isEditing ? (
          <FormField label="Code" hint="A code can't be renamed — switch it off and make a new one">
            <input className="input" value={discount.code} disabled />
          </FormField>
        ) : (
          <FormField label="Code" error={errors.code} hint="3–24 letters, digits or dashes — saved in capitals">
            <input
              className="input"
              name="code"
              value={form.code}
              onChange={handleChange}
              aria-invalid={Boolean(errors.code)}
              autoComplete="off"
              required
            />
          </FormField>
        )}

        <FormField label="Description" error={errors.description} hint="What the staff see in the list">
          <input className="input" name="description" value={form.description} onChange={handleChange} maxLength={120} />
        </FormField>

        <div className="form-row">
          <FormField label="Kind" error={errors.type}>
            <select className="input" name="type" value={form.type} onChange={handleChange}>
              {Object.entries(discountTypeLabels).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </FormField>
          <FormField
            label={form.type === 'percent' ? 'Percentage off' : 'Amount off'}
            error={errors.value}
            hint={form.type === 'percent' ? 'e.g. 10 for 10%' : 'e.g. 5.00'}
          >
            <input
              className="input"
              name="value"
              value={form.value}
              onChange={handleChange}
              aria-invalid={Boolean(errors.value)}
              inputMode="decimal"
              required
            />
          </FormField>
        </div>

        <div className="form-row">
          <FormField label="Minimum order" error={errors.minSubtotalCents ?? errors.minSubtotal} hint="Empty = no minimum">
            <input className="input" name="minSubtotal" value={form.minSubtotal} onChange={handleChange} inputMode="decimal" />
          </FormField>
          <FormField label="Maximum uses" error={errors.maxUses} hint="Empty = as often as you like">
            <input className="input" name="maxUses" type="number" min="0" step="1" value={form.maxUses} onChange={handleChange} />
          </FormField>
        </div>

        <div className="form-row">
          <FormField label="Starts" error={errors.startsAt} hint="Empty = already running">
            <input className="input" type="date" name="startsAt" value={form.startsAt} onChange={handleChange} />
          </FormField>
          <FormField label="Ends" error={errors.endsAt} hint="Empty = until switched off">
            <input className="input" type="date" name="endsAt" value={form.endsAt} onChange={handleChange} />
          </FormField>
        </div>

        <label className="form-check">
          <input type="checkbox" name="isActive" checked={form.isActive} onChange={handleChange} />
          <span>Active (customers can use this code)</span>
        </label>

        {isEditing && discount.usedCount > 0 && (
          <p className="field-hint">
            Used {discount.usedCount} {discount.usedCount === 1 ? 'time' : 'times'} so far. Orders keep their own copy of
            the code, so changing it here doesn't change what they cost.
          </p>
        )}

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
            {isSaving ? 'Saving…' : isEditing ? 'Save changes' : 'Create code'}
          </button>
        </div>
      </form>
    </Modal>
  )
}

export default DiscountFormModal
