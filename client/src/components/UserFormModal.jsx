import { useState } from 'react'
import Modal from './Modal'
import FormField from './FormField'
import TemporaryPassword from './TemporaryPassword'
import { createUser, updateUser, resetUserPassword } from '../api/users'
import './UserFormModal.css'

// The fields this form edits, in the order we compare them
const FIELDS = ['name', 'email', 'phone', 'role', 'isActive']

// The pop-up for ADDING a user or EDITING one. It talks to the API itself.
// Props:
//  - user:            the user to edit, or null to add a new one
//  - currentUserId:   who is logged in (your own role and status are locked)
//  - assignableRoles: the roles you may give out (from the server's session)
//  - onChanged(user): something was saved → the page reloads its list
//  - onClose()
// The server checks every rule again; the locks here only save people from a pointless error.
function UserFormModal({ user, currentUserId, assignableRoles, onChanged, onClose }) {
  const isNew = !user
  const isSelf = user?.id === currentUserId

  // A new user starts with the lowest role you can give (the last in the list, e.g. "viewer")
  const [form, setForm] = useState(() =>
    isNew
      ? { name: '', email: '', phone: '', role: assignableRoles.at(-1), isActive: true }
      : { name: user.name, email: user.email, phone: user.phone, role: user.role, isActive: user.isActive },
  )
  const [errors, setErrors] = useState({}) // per field, from the server
  const [generalError, setGeneralError] = useState('')
  const [isSaving, setIsSaving] = useState(false)
  const [isResetting, setIsResetting] = useState(false)
  const [temporaryPassword, setTemporaryPassword] = useState('') // after a password reset
  const [created, setCreated] = useState(null) // after adding: { user, temporaryPassword }

  // One change handler for every field. Checkboxes keep their value in `checked`, not `value`.
  const handleChange = (event) => {
    const { name, type, value, checked } = event.target
    setForm((prev) => ({ ...prev, [name]: type === 'checkbox' ? checked : value }))
  }

  // Shared error handling: field problems under their fields, anything else in the red box
  const showError = (error) => {
    setErrors(error.errors ?? {})
    setGeneralError(Object.keys(error.errors ?? {}).length ? '' : error.message)
  }

  const handleSubmit = async (event) => {
    event.preventDefault()
    setErrors({})
    setGeneralError('')
    setIsSaving(true)

    try {
      if (isNew) {
        const { name, email, phone, role } = form
        const result = await createUser({ name, email, phone, role })
        setCreated(result) // switch to the "User added" view with the temporary password
        onChanged(result.user)
      } else {
        // Send only what actually changed (your own role/status can't change anyway)
        const changes = Object.fromEntries(FIELDS.filter((key) => form[key] !== user[key]).map((key) => [key, form[key]]))
        if (isSelf) {
          delete changes.role
          delete changes.isActive
        }
        if (Object.keys(changes).length > 0) onChanged(await updateUser(user.id, changes))
        onClose()
      }
    } catch (error) {
      showError(error)
    } finally {
      setIsSaving(false)
    }
  }

  const handleResetPassword = async () => {
    const ok = window.confirm(
      `Reset ${user.name}'s password?\n\nThey'll be logged out everywhere and must log in with the new temporary password.`,
    )
    if (!ok) return

    setGeneralError('')
    setIsResetting(true)
    try {
      setTemporaryPassword(await resetUserPassword(user.id))
      onChanged(user)
    } catch (error) {
      showError(error)
    } finally {
      setIsResetting(false)
    }
  }

  // ----- After adding: show the temporary password once -----
  if (created) {
    return (
      <Modal title="User added" onClose={onClose}>
        <p>
          <strong>{created.user.name}</strong> can now log in as <strong>{created.user.email}</strong>.
        </p>
        <TemporaryPassword password={created.temporaryPassword} />
        <div className="form-actions">
          <button type="button" className="btn btn-primary" onClick={onClose}>
            Done
          </button>
        </div>
      </Modal>
    )
  }

  // ----- The form -----
  return (
    <Modal title={isNew ? 'Add user' : `Edit ${user.name}`} onClose={onClose}>
      <form className="form" onSubmit={handleSubmit}>
        <FormField label="Name" error={errors.name}>
          <input
            className="input"
            name="name"
            value={form.name}
            onChange={handleChange}
            aria-invalid={Boolean(errors.name)}
            required
          />
        </FormField>

        <FormField label="Email" error={errors.email} hint={isNew ? 'They will log in with this email.' : undefined}>
          <input
            className="input"
            type="email"
            name="email"
            value={form.email}
            onChange={handleChange}
            aria-invalid={Boolean(errors.email)}
            required
          />
        </FormField>

        <FormField label="Phone" error={errors.phone} hint="Optional">
          <input
            className="input"
            type="tel"
            name="phone"
            value={form.phone}
            onChange={handleChange}
            aria-invalid={Boolean(errors.phone)}
          />
        </FormField>

        <FormField
          label="Role"
          error={errors.role}
          hint={isSelf ? "You can't change your own role." : 'You can only give roles below your own.'}
        >
          {/* `value` is what we store ("manager"); CSS capitalises what people see */}
          <select
            className="input user-form-role"
            name="role"
            value={form.role}
            onChange={handleChange}
            disabled={isSelf}
          >
            {assignableRoles.map((role) => (
              <option key={role} value={role}>
                {role}
              </option>
            ))}
          </select>
        </FormField>

        {!isNew && (
          <div className="form-section">
            <label className="form-check">
              <input type="checkbox" name="isActive" checked={form.isActive} onChange={handleChange} disabled={isSelf} />
              <span>Active — can log in</span>
            </label>
            <small className="field-hint">
              {isSelf
                ? "You can't deactivate yourself."
                : "Deactivated users are logged out at once and can't log in. Their order history stays."}
            </small>
          </div>
        )}

        {!isNew && !isSelf && (
          <div className="form-section">
            <p className="user-form-section-title">Password</p>
            {temporaryPassword ? (
              <TemporaryPassword password={temporaryPassword} />
            ) : (
              <div className="user-form-reset">
                <small className="field-hint">Forgot their password? Give them a new temporary one.</small>
                <button type="button" className="btn btn-small" onClick={handleResetPassword} disabled={isResetting}>
                  {isResetting ? 'Resetting…' : 'Reset password'}
                </button>
              </div>
            )}
          </div>
        )}

        {generalError && (
          <p className="alert alert-error" role="alert">
            {generalError}
          </p>
        )}

        <div className="form-actions">
          <button type="button" className="btn" onClick={onClose}>
            {temporaryPassword ? 'Close' : 'Cancel'}
          </button>
          <button type="submit" className="btn btn-primary" disabled={isSaving}>
            {isSaving ? 'Saving…' : isNew ? 'Add user' : 'Save changes'}
          </button>
        </div>
      </form>
    </Modal>
  )
}

export default UserFormModal
