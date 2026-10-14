import { useEffect, useRef, useState } from 'react'
import './EditUserModal.css'

// A pop-up form to edit one user.
// Uses the browser's built-in <dialog> element: it handles the dark backdrop,
// the Esc key and keeping keyboard focus inside the pop-up for us.
//  - canChangeRole:    show the Role field at all? (only people with 'manage_roles')
//  - roleLockedReason: if not '', the Role field is locked and this text says why
//  - onSave:           async — if it throws, we stay open and show the error
function EditUserModal({ user, canChangeRole, roleLockedReason, onSave, onClose }) {
  const dialogRef = useRef(null)

  // A copy of the user that we can change without touching the real list
  // until the user presses "Save"
  const [form, setForm] = useState(user)
  const [isSaving, setIsSaving] = useState(false)
  const [error, setError] = useState('')

  // Open the dialog as soon as this component appears
  useEffect(() => {
    const dialog = dialogRef.current
    if (!dialog.open) dialog.showModal()
  }, [])

  // One change handler for every field — uses the input's `name` attribute
  const handleChange = (event) => {
    const { name, value } = event.target
    setForm((prev) => ({ ...prev, [name]: value }))
  }

  const handleSubmit = async (event) => {
    event.preventDefault()
    setError('')
    setIsSaving(true)
    try {
      await onSave({ ...form, name: form.name.trim(), email: form.email.trim() })
      // Success → the parent closes the pop-up, nothing else to do here
    } catch (err) {
      setError(`Couldn't save: ${err.message}`)
      setIsSaving(false)
    }
  }

  // Clicking the dark backdrop (outside the box) closes the dialog
  const handleBackdropClick = (event) => {
    if (event.target === dialogRef.current) onClose()
  }

  return (
    <dialog ref={dialogRef} className="modal" onClose={onClose} onClick={handleBackdropClick}>
      <form className="modal-body" onSubmit={handleSubmit}>
        <h2 className="modal-title">Edit user</h2>

        <label className="modal-field">
          <span>Name</span>
          <input className="input" name="name" value={form.name} onChange={handleChange} required />
        </label>

        <label className="modal-field">
          <span>Email</span>
          <input className="input" type="email" name="email" value={form.email} onChange={handleChange} required />
        </label>

        {/* Managers don't see the Role field at all */}
        {canChangeRole && (
          <label className="modal-field">
            <span>Role</span>
            {/* `value` is what we store ("manager"), the text is what people see ("Manager") */}
            <select
              className="input"
              name="role"
              value={form.role}
              onChange={handleChange}
              disabled={Boolean(roleLockedReason)}
            >
              <option value="admin">Admin</option>
              <option value="manager">Manager</option>
              <option value="viewer">Viewer</option>
            </select>
            {roleLockedReason && <small className="modal-hint">{roleLockedReason}</small>}
          </label>
        )}

        {error && (
          <p className="modal-error" role="alert">
            {error}
          </p>
        )}

        <div className="modal-actions">
          <button type="button" className="btn" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="btn btn-primary" disabled={isSaving}>
            {isSaving ? 'Saving…' : 'Save changes'}
          </button>
        </div>
      </form>
    </dialog>
  )
}

export default EditUserModal
