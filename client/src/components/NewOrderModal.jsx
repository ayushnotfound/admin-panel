import { useEffect, useState } from 'react'
import Modal from './Modal'
import FormField from './FormField'
import { useDebouncedValue } from '../hooks/useDebouncedValue'
import { getProducts } from '../api/products'
import { createOrder } from '../api/orders'
import { getCustomers } from '../api/customers'
import { checkDiscount } from '../api/discounts'
import { getSettings } from '../api/settings'
import { formatMoney, formatRate } from '../utils/money'
import { paymentMethodLabels } from '../utils/orders'
import { emptyAddress } from '../utils/address'
import './NewOrderModal.css'

const MAX_LINES = 20 // the server's limit too

// Each order line needs a stable `key` for React, even after lines are removed
let lastLineKey = 0
const newLine = () => ({ key: ++lastLineKey, productId: '', quantity: '1' })

// The "New order" pop-up. Props: onCreated(order), onClose()
function NewOrderModal({ onCreated, onClose }) {
  // The products you can sell: active ones, A→Z. 100 is plenty for this shop; a big shop would
  // search as you type instead of loading every product into one drop-down.
  const [products, setProducts] = useState(null)
  const [loadError, setLoadError] = useState('')
  // The shop's tax rate, so the total on screen matches what the server will charge
  const [taxRateBasisPoints, setTaxRate] = useState(0)

  useEffect(() => {
    let ignore = false
    // Both at once: the catalogue, and the shop's tax rate
    Promise.all([getProducts({ archived: 'false', sort: 'name', limit: 100 }), getSettings()])
      .then(([data, settings]) => {
        if (ignore) return
        setProducts(data.items)
        setTaxRate(settings.taxRateBasisPoints)
      })
      .catch((error) => {
        if (!ignore) setLoadError(error.message)
      })
    return () => {
      ignore = true
    }
  }, [])

  const [customer, setCustomer] = useState({ name: '', email: '', phone: '' })
  // The delivery details. Most sales happen at the counter, so the address starts closed
  // and empty — "Deliver this order" opens it.
  const [isDelivery, setIsDelivery] = useState(false)
  const [shippingAddress, setShippingAddress] = useState(emptyAddress)
  const [paymentMethod, setPaymentMethod] = useState('cash')
  const [notes, setNotes] = useState('')
  const [lines, setLines] = useState(() => [newLine()])
  const [errors, setErrors] = useState({})
  const [generalError, setGeneralError] = useState('')
  const [isSaving, setIsSaving] = useState(false)

  // --- The discount code ---
  // `applied` holds the server's answer to "would this code work?" ({ discount, discountCents }).
  // Asking uses nothing up: the code is only really claimed when the order is created, and the
  // server checks it again then.
  const [codeInput, setCodeInput] = useState('')
  const [applied, setApplied] = useState(null)
  const [codeError, setCodeError] = useState('')
  const [isChecking, setIsChecking] = useState(false)

  const productById = new Map((products ?? []).map((product) => [product.id, product]))

  const handleCustomerChange = (event) => {
    const { name, value } = event.target
    setCustomer((prev) => ({ ...prev, [name]: value }))
  }

  // --- "Returning customer?" suggestions while typing the name ---
  // Once typing pauses, ask the server for up to 5 customers matching the name. Each answer is
  // stored WITH the text it answers, so a slow, outdated answer never shows under newer text.
  const typedName = useDebouncedValue(customer.name.trim())
  const [suggestions, setSuggestions] = useState({ query: '', items: [] })

  useEffect(() => {
    if (typedName.length < 2) return // one letter would match half the customers
    let ignore = false
    getCustomers({ search: typedName, limit: 5 })
      .then((data) => {
        if (!ignore) setSuggestions({ query: typedName, items: data.items })
      })
      .catch(() => {}) // only a convenience — typing the details by hand still works
    return () => {
      ignore = true
    }
  }, [typedName])

  // Hide them when they're for older text, and leave out the customer already filled in
  const shownSuggestions =
    typedName.length >= 2 && suggestions.query === typedName
      ? suggestions.items.filter((item) => item.email !== customer.email)
      : []

  const fillCustomer = ({ name, email, phone }) => setCustomer({ name, email, phone })

  const handleAddressChange = (event) => {
    const { name, value } = event.target
    setShippingAddress((prev) => ({ ...prev, [name]: value }))
  }

  // Change one field of one line (lines are replaced, never edited in place — React needs new objects)
  const updateLine = (key, field, value) => {
    setLines((prev) => prev.map((line) => (line.key === key ? { ...line, [field]: value } : line)))
  }
  const removeLine = (key) => setLines((prev) => prev.filter((line) => line.key !== key))
  const addLine = () => setLines((prev) => [...prev, newLine()])

  // The running numbers, just for showing — the server works the real ones out from its own
  // prices and tax rate, with exactly the same sum (moneyFor in ordersController.js).
  const subtotal = lines.reduce((sum, line) => {
    const product = productById.get(line.productId)
    const quantity = Number(line.quantity)
    return product && quantity > 0 ? sum + product.priceCents * quantity : sum
  }, 0)

  // Worked out from the CODE, not from the server's earlier answer: if a line is removed after
  // the code was applied, the preview has to follow the smaller basket.
  const discountCents = applied
    ? Math.min(
        applied.discount.type === 'percent' ? Math.round((subtotal * applied.discount.value) / 10000) : applied.discount.value,
        subtotal,
      )
    : 0
  // Tax is charged on what's left after the discount
  const taxCents = Math.round(((subtotal - discountCents) * taxRateBasisPoints) / 10000)
  const total = subtotal - discountCents + taxCents

  const handleApplyCode = async () => {
    const code = codeInput.trim()
    setCodeError('')
    if (!code) {
      setApplied(null)
      return
    }
    if (subtotal === 0) {
      setCodeError('Choose the products first, so the code can be checked against the order.')
      return
    }

    setIsChecking(true)
    try {
      setApplied(await checkDiscount(code, subtotal))
    } catch (error) {
      setApplied(null)
      setCodeError(error.message) // e.g. "Code SAVE5 needs an order of at least 50.00"
    } finally {
      setIsChecking(false)
    }
  }

  const removeCode = () => {
    setApplied(null)
    setCodeInput('')
    setCodeError('')
  }

  const handleSubmit = async (event) => {
    event.preventDefault()
    setErrors({})
    setGeneralError('')

    const chosen = lines.filter((line) => line.productId)
    if (chosen.length === 0) {
      setGeneralError('Choose at least one product.')
      return
    }

    setIsSaving(true)
    try {
      const order = await createOrder({
        customer,
        // Only ids and quantities — never prices (the server would ignore them anyway)
        items: chosen.map((line) => ({ productId: line.productId, quantity: Number(line.quantity) })),
        // A sale at the counter sends no address at all
        ...(isDelivery ? { shippingAddress } : {}),
        paymentMethod,
        notes,
        // Just the code — the server looks up what it takes off
        ...(applied ? { discountCode: applied.discount.code } : {}),
      })
      onCreated(order)
    } catch (error) {
      const fieldErrors = error.errors ?? {}
      setErrors(fieldErrors)
      // Customer field errors appear under those fields; anything else (stock, items) up here
      const otherProblems = Object.entries(fieldErrors)
        .filter(([field]) => !field.startsWith('customer.'))
        .map(([, message]) => message)
      setGeneralError(otherProblems[0] ?? (Object.keys(fieldErrors).length ? '' : error.message))
      setIsSaving(false)
    }
  }

  return (
    <Modal title="New order" onClose={onClose} wide>
      {!products && !loadError && <p className="field-hint">Loading products…</p>}
      {loadError && (
        <p className="alert alert-error" role="alert">
          Couldn't load the products: {loadError}
        </p>
      )}

      {products && (
        <form className="form" onSubmit={handleSubmit}>
          <h3 className="new-order-heading">Customer</h3>
          <FormField label="Name" error={errors['customer.name']}>
            <input
              className="input"
              name="name"
              value={customer.name}
              onChange={handleCustomerChange}
              aria-invalid={Boolean(errors['customer.name'])}
              autoComplete="off"
              required
            />
          </FormField>
          {shownSuggestions.length > 0 && (
            <div className="new-order-suggestions" role="group" aria-label="Returning customers">
              <span>Returning customer?</span>
              {shownSuggestions.map((item) => (
                <button key={item.email} type="button" className="btn btn-small" onClick={() => fillCustomer(item)}>
                  {item.name} <span className="new-order-suggestion-email">{item.email}</span>
                </button>
              ))}
            </div>
          )}
          <div className="form-row">
            <FormField label="Email" error={errors['customer.email']} hint="Optional">
              <input
                className="input"
                type="email"
                name="email"
                value={customer.email}
                onChange={handleCustomerChange}
                aria-invalid={Boolean(errors['customer.email'])}
              />
            </FormField>
            <FormField label="Phone" error={errors['customer.phone']} hint="Optional">
              <input className="input" type="tel" name="phone" value={customer.phone} onChange={handleCustomerChange} />
            </FormField>
          </div>

          <h3 className="new-order-heading">Delivery &amp; payment</h3>
          <label className="form-check">
            <input type="checkbox" checked={isDelivery} onChange={(e) => setIsDelivery(e.target.checked)} />
            <span>Deliver this order (otherwise it's collected at the counter)</span>
          </label>

          {isDelivery && (
            <div className="new-order-address">
              <FormField label="Address line 1" error={errors['shippingAddress.line1']}>
                <input className="input" name="line1" value={shippingAddress.line1} onChange={handleAddressChange} autoComplete="off" />
              </FormField>
              <FormField label="Address line 2" error={errors['shippingAddress.line2']} hint="Optional">
                <input className="input" name="line2" value={shippingAddress.line2} onChange={handleAddressChange} />
              </FormField>
              <div className="form-row">
                <FormField label="City" error={errors['shippingAddress.city']}>
                  <input className="input" name="city" value={shippingAddress.city} onChange={handleAddressChange} />
                </FormField>
                <FormField label="Postcode" error={errors['shippingAddress.postcode']}>
                  <input className="input" name="postcode" value={shippingAddress.postcode} onChange={handleAddressChange} />
                </FormField>
              </div>
              <FormField label="Country" error={errors['shippingAddress.country']}>
                <input className="input" name="country" value={shippingAddress.country} onChange={handleAddressChange} />
              </FormField>
            </div>
          )}

          <div className="form-row">
            <FormField label="Paid by" error={errors.paymentMethod}>
              <select className="input" value={paymentMethod} onChange={(e) => setPaymentMethod(e.target.value)}>
                {Object.entries(paymentMethodLabels).map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </select>
            </FormField>
            <FormField label="Internal note" error={errors.notes} hint="Optional — colleagues only">
              <input className="input" value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={500} />
            </FormField>
          </div>

          <h3 className="new-order-heading">Products</h3>
          <div className="new-order-lines">
            {lines.map((line, index) => {
              const product = productById.get(line.productId)
              // Products already used on another line can't be picked twice
              const usedElsewhere = new Set(lines.filter((other) => other.key !== line.key).map((other) => other.productId))
              return (
                <div key={line.key} className="new-order-line">
                  <select
                    className="input"
                    value={line.productId}
                    onChange={(e) => updateLine(line.key, 'productId', e.target.value)}
                    aria-label={`Product ${index + 1}`}
                  >
                    <option value="">Choose a product…</option>
                    {products.map((option) => (
                      <option key={option.id} value={option.id} disabled={option.stock === 0 || usedElsewhere.has(option.id)}>
                        {option.name} — {formatMoney(option.priceCents)}
                        {option.stock === 0 ? ' (out of stock)' : ` (${option.stock} in stock)`}
                      </option>
                    ))}
                  </select>
                  <input
                    className="input new-order-qty"
                    type="number"
                    min="1"
                    max={product?.stock ?? 1000}
                    step="1"
                    value={line.quantity}
                    onChange={(e) => updateLine(line.key, 'quantity', e.target.value)}
                    aria-label={`Quantity ${index + 1}`}
                    required
                  />
                  <span className="new-order-line-total num">
                    {product ? formatMoney(product.priceCents * (Number(line.quantity) || 0)) : '—'}
                  </span>
                  <button
                    type="button"
                    className="btn btn-small"
                    onClick={() => removeLine(line.key)}
                    disabled={lines.length === 1}
                    aria-label={`Remove line ${index + 1}`}
                  >
                    ✕
                  </button>
                </div>
              )
            })}
          </div>

          <div className="new-order-footer">
            <button type="button" className="btn btn-small" onClick={addLine} disabled={lines.length >= MAX_LINES}>
              + Add another product
            </button>
          </div>

          <div className="new-order-code">
            <FormField label="Discount code" error={codeError} hint="Optional - the customer says it at the till">
              <div className="new-order-code-row">
                <input
                  className="input"
                  value={codeInput}
                  onChange={(event) => setCodeInput(event.target.value)}
                  disabled={Boolean(applied)}
                  autoComplete="off"
                  aria-invalid={Boolean(codeError)}
                />
                {applied ? (
                  <button type="button" className="btn btn-small" onClick={removeCode}>
                    Remove
                  </button>
                ) : (
                  <button type="button" className="btn btn-small" onClick={handleApplyCode} disabled={isChecking}>
                    {isChecking ? 'Checking...' : 'Apply'}
                  </button>
                )}
              </div>
            </FormField>
            {applied && (
              <p className="field-hint">
                {applied.discount.code} applied{applied.discount.description && ` - ${applied.discount.description}`}
              </p>
            )}
          </div>

          {/* What it comes to. Only the lines that say something are shown. */}
          <dl className="new-order-totals">
            <div>
              <dt>Subtotal</dt>
              <dd>{formatMoney(subtotal)}</dd>
            </div>
            {discountCents > 0 && (
              <div>
                <dt>Discount</dt>
                <dd className="new-order-discount">-{formatMoney(discountCents)}</dd>
              </div>
            )}
            {taxRateBasisPoints > 0 && (
              <div>
                <dt>Tax ({formatRate(taxRateBasisPoints)})</dt>
                <dd>{formatMoney(taxCents)}</dd>
              </div>
            )}
            <div className="new-order-grand">
              <dt>Total</dt>
              <dd>{formatMoney(total)}</dd>
            </div>
          </dl>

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
              {isSaving ? 'Creating…' : 'Create order'}
            </button>
          </div>
        </form>
      )}
    </Modal>
  )
}

export default NewOrderModal
