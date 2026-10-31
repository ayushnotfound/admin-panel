import { useId, useState } from 'react'
import Modal from './Modal'
import FormField from './FormField'
import { createProduct, updateProduct } from '../api/products'
import { toCents, centsToInput } from '../utils/money'

// The pop-up for ADDING or EDITING a product. It talks to the API itself.
// The stock can only be typed in for a NEW product (its starting stock). After that, every change
// needs a reason, so it goes through the Stock pop-up's "Adjust stock" instead.
// Props:
//  - product:    the product to edit, or null to add a new one
//  - categories: existing categories, offered as suggestions (a new one can be typed)
//  - onSaved(product), onClose()
function ProductFormModal({ product, categories, onSaved, onClose }) {
  const isNew = !product
  const categoryListId = useId() // links the category box to its suggestion list

  // Price, stock and reorder level are kept as TEXT while typing ("24.9" is fine half-way through
  // "24.99") and only turned into numbers when saving.
  const [form, setForm] = useState(() => ({
    name: product?.name ?? '',
    sku: product?.sku ?? '',
    category: product?.category ?? '',
    price: product ? centsToInput(product.priceCents) : '',
    stock: '0', // only used when adding
    reorderLevel: product ? String(product.reorderLevel) : '5',
    isActive: product?.isActive ?? true,
  }))
  const [errors, setErrors] = useState({})
  const [generalError, setGeneralError] = useState('')
  const [isSaving, setIsSaving] = useState(false)

  const handleChange = (event) => {
    const { name, type, value, checked } = event.target
    setForm((prev) => ({ ...prev, [name]: type === 'checkbox' ? checked : value }))
  }

  const handleSubmit = async (event) => {
    event.preventDefault()
    setGeneralError('')

    // Turn the typed text into the numbers the server expects — and catch typos here
    const wholeNumber = (text) => (/^\d+$/.test(text.trim()) ? Number(text) : null)
    const priceCents = toCents(form.price)
    const stock = wholeNumber(form.stock)
    const reorderLevel = wholeNumber(form.reorderLevel)
    const localErrors = {}
    if (priceCents === null) localErrors.priceCents = 'Enter a price like 24.99'
    if (isNew && stock === null) localErrors.stock = 'Enter a whole number, like 25'
    if (reorderLevel === null) localErrors.reorderLevel = 'Enter a whole number, like 5'
    setErrors(localErrors)
    if (Object.keys(localErrors).length > 0) return

    const values = { name: form.name, sku: form.sku, category: form.category, priceCents, reorderLevel }
    setIsSaving(true)
    try {
      if (isNew) {
        onSaved(await createProduct({ ...values, stock }))
      } else {
        // Send only what changed
        const all = { ...values, isActive: form.isActive }
        const changes = Object.fromEntries(Object.entries(all).filter(([key, value]) => value !== product[key]))
        if (Object.keys(changes).length > 0) onSaved(await updateProduct(product.id, changes))
      }
      onClose()
    } catch (error) {
      setErrors(error.errors ?? {})
      if (Object.keys(error.errors ?? {}).length === 0) setGeneralError(error.message)
    } finally {
      setIsSaving(false)
    }
  }

  return (
    <Modal title={isNew ? 'Add product' : `Edit ${product.name}`} onClose={onClose}>
      <form className="form" onSubmit={handleSubmit}>
        <FormField label="Name" error={errors.name}>
          <input className="input" name="name" value={form.name} onChange={handleChange} aria-invalid={Boolean(errors.name)} required />
        </FormField>

        <div className="form-row">
          <FormField label="SKU" error={errors.sku} hint="Your own short code, e.g. WM-100">
            <input className="input" name="sku" value={form.sku} onChange={handleChange} aria-invalid={Boolean(errors.sku)} required />
          </FormField>

          <FormField label="Category" error={errors.category}>
            {/* <datalist> = suggestions while typing, but any new category is allowed too */}
            <input
              className="input"
              name="category"
              list={categoryListId}
              value={form.category}
              onChange={handleChange}
              aria-invalid={Boolean(errors.category)}
              required
            />
            <datalist id={categoryListId}>
              {categories.map((category) => (
                <option key={category} value={category} />
              ))}
            </datalist>
          </FormField>
        </div>

        <div className="form-row">
          <FormField label="Price ($)" error={errors.priceCents}>
            {/* inputMode="decimal" shows a number keyboard with a dot on phones */}
            <input
              className="input"
              name="price"
              inputMode="decimal"
              placeholder="0.00"
              value={form.price}
              onChange={handleChange}
              aria-invalid={Boolean(errors.priceCents)}
              required
            />
          </FormField>

          <FormField label="Reorder level" error={errors.reorderLevel} hint="“Running low” at or below this">
            <input
              className="input"
              name="reorderLevel"
              type="number"
              min="0"
              step="1"
              value={form.reorderLevel}
              onChange={handleChange}
              aria-invalid={Boolean(errors.reorderLevel)}
              required
            />
          </FormField>
        </div>

        {isNew ? (
          <FormField label="Starting stock" error={errors.stock} hint="Later changes go through Stock → Adjust stock, with a reason">
            <input
              className="input"
              name="stock"
              type="number"
              min="0"
              step="1"
              value={form.stock}
              onChange={handleChange}
              aria-invalid={Boolean(errors.stock)}
              required
            />
          </FormField>
        ) : (
          <p className="field-hint">
            In stock: <strong>{product.stock}</strong>. To change it, use <strong>Stock → Adjust stock</strong>, so every
            change has a reason.
          </p>
        )}

        {!isNew && (
          <div className="form-section">
            <label className="form-check">
              <input type="checkbox" name="isActive" checked={form.isActive} onChange={handleChange} />
              <span>Available for new orders</span>
            </label>
            <small className="field-hint">
              Untick to archive it: it disappears from new orders but stays on old ones. Products are never deleted.
            </small>
          </div>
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
            {isSaving ? 'Saving…' : isNew ? 'Add product' : 'Save changes'}
          </button>
        </div>
      </form>
    </Modal>
  )
}

export default ProductFormModal
