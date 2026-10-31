import { useEffect, useState } from 'react'
import FormField from './FormField'
import { getSettings, updateSettings } from '../api/settings'
import { toBasisPoints, basisPointsToInput } from '../utils/money'

// The shop's own details and its tax rate, as printed on every invoice (server/API.md, section 12).
// Lives on the Settings page, which only admins can open — and the server checks that again.
//
// There is only ONE of these on the server (one shop, one sign above the door), so this form
// reads it, lets you change it, and saves it back.
function StoreDetailsForm() {
  const [form, setForm] = useState(null) // null = still loading
  // The tax rate is typed as a percentage ("8.5") but STORED in basis points (850), the same
  // trick prices use: whole numbers can't drift, 8.5 can.
  const [taxRateInput, setTaxRateInput] = useState('')
  const [loadError, setLoadError] = useState('')
  const [errors, setErrors] = useState({})
  const [generalError, setGeneralError] = useState('')
  const [isSaving, setIsSaving] = useState(false)
  const [savedAt, setSavedAt] = useState(null) // shows "Saved" for a moment after saving

  useEffect(() => {
    let ignore = false // see AuthContext for why
    getSettings()
      .then((settings) => {
        if (ignore) return
        setForm(settings)
        setTaxRateInput(basisPointsToInput(settings.taxRateBasisPoints))
      })
      .catch((error) => {
        if (!ignore) setLoadError(error.message)
      })
    return () => {
      ignore = true
    }
  }, [])

  const handleChange = (event) => {
    const { name, value } = event.target
    setForm((prev) => ({ ...prev, [name]: value }))
    setSavedAt(null)
  }

  const handleSubmit = async (event) => {
    event.preventDefault()
    setErrors({})
    setGeneralError('')

    const taxRateBasisPoints = toBasisPoints(taxRateInput)
    if (taxRateBasisPoints === null) {
      setErrors({ taxRateBasisPoints: 'Enter a percentage, e.g. 8.5 (or 0 for no tax)' })
      return
    }

    setIsSaving(true)
    try {
      const saved = await updateSettings({
        storeName: form.storeName,
        storeAddress: form.storeAddress,
        storeEmail: form.storeEmail,
        storePhone: form.storePhone,
        invoiceFooter: form.invoiceFooter,
        taxRateBasisPoints,
        taxLabel: form.taxLabel,
      })
      setForm(saved)
      setTaxRateInput(basisPointsToInput(saved.taxRateBasisPoints))
      setSavedAt(Date.now())
    } catch (error) {
      setErrors(error.errors ?? {})
      setGeneralError(Object.keys(error.errors ?? {}).length ? '' : error.message)
    } finally {
      setIsSaving(false)
    }
  }

  if (loadError) {
    return (
      <p className="alert alert-error" role="alert">
        Couldn't load the shop details: {loadError}
      </p>
    )
  }
  if (!form) return <p className="settings-hint settings-table-message">Loading…</p>

  return (
    <form className="form" onSubmit={handleSubmit}>
      <FormField label="Shop name" error={errors.storeName}>
        <input
          className="input"
          name="storeName"
          value={form.storeName}
          onChange={handleChange}
          aria-invalid={Boolean(errors.storeName)}
          required
        />
      </FormField>

      <FormField label="Address" error={errors.storeAddress} hint="One line per line — printed as you type it">
        <textarea className="input" name="storeAddress" rows={3} value={form.storeAddress} onChange={handleChange} maxLength={200} />
      </FormField>

      <div className="form-row">
        <FormField label="Email" error={errors.storeEmail} hint="Optional">
          <input
            className="input"
            type="email"
            name="storeEmail"
            value={form.storeEmail}
            onChange={handleChange}
            aria-invalid={Boolean(errors.storeEmail)}
          />
        </FormField>
        <FormField label="Phone" error={errors.storePhone} hint="Optional">
          <input className="input" type="tel" name="storePhone" value={form.storePhone} onChange={handleChange} />
        </FormField>
      </div>

      <FormField label="Invoice footer" error={errors.invoiceFooter} hint="Shown under the total, e.g. your returns policy">
        <textarea className="input" name="invoiceFooter" rows={2} value={form.invoiceFooter} onChange={handleChange} maxLength={200} />
      </FormField>

      <div className="form-section">
        <p className="settings-label">Tax</p>
        <p className="settings-hint">
          Added to every NEW order, on the amount left after any discount. Each order keeps the rate it
          was charged, so changing this never changes an old order.
        </p>
      </div>
      <div className="form-row">
        <FormField label="Tax rate" error={errors.taxRateBasisPoints} hint="A percentage, e.g. 8.5 — use 0 for no tax">
          <input
            className="input"
            value={taxRateInput}
            onChange={(event) => {
              setTaxRateInput(event.target.value)
              setSavedAt(null)
            }}
            inputMode="decimal"
            aria-invalid={Boolean(errors.taxRateBasisPoints)}
          />
        </FormField>
        <FormField label="What it's called" error={errors.taxLabel} hint="Printed on the invoice: VAT, Sales tax…">
          <input className="input" name="taxLabel" value={form.taxLabel} onChange={handleChange} maxLength={30} />
        </FormField>
      </div>

      {generalError && (
        <p className="alert alert-error" role="alert">
          {generalError}
        </p>
      )}
      {savedAt && (
        <p className="alert alert-success" role="status">
          Saved. New invoices will show these details.
        </p>
      )}

      <div className="form-actions">
        <button type="submit" className="btn btn-primary" disabled={isSaving}>
          {isSaving ? 'Saving…' : 'Save shop details'}
        </button>
      </div>
    </form>
  )
}

export default StoreDetailsForm
