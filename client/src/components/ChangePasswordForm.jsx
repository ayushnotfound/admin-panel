import { useState } from 'react'
import FormField from './FormField'
import { useAuth } from '../context/AuthContext'

const emptyForm = { currentPassword: '', newPassword: '', confirmPassword: '' }

// The "change your password" form. Used in two places:
//  - the Profile page (any time)
//  - the forced /change-password page (first login with a temporary password)
// Props:
//  - currentLabel:   text for the first field ("Current password" / "Temporary password")
//  - submitLabel:    text on the button
//  - successMessage: shown after it worked (leave out when the page moves on by itself)
function ChangePasswordForm({ currentLabel = 'Current password', submitLabel = 'Change password', successMessage }) {
  const { changePassword } = useAuth()

  const [form, setForm] = useState(emptyForm)
  const [errors, setErrors] = useState({}) // per field, e.g. { currentPassword: 'Current password is wrong' }
  const [generalError, setGeneralError] = useState('') // e.g. "Can't reach the server"
  const [isSaving, setIsSaving] = useState(false)
  const [isDone, setIsDone] = useState(false)

  // One change handler for every field — uses the input's `name` attribute
  const handleChange = (event) => {
    const { name, value } = event.target
    setForm((prev) => ({ ...prev, [name]: value }))
    setIsDone(false)
  }

  const handleSubmit = async (event) => {
    event.preventDefault()
    setErrors({})
    setGeneralError('')

    // Checked only here: the "confirm" box exists to catch typos, the server never sees it
    if (form.newPassword !== form.confirmPassword) {
      setErrors({ confirmPassword: "The two new passwords don't match" })
      return
    }

    setIsSaving(true)
    try {
      await changePassword(form.currentPassword, form.newPassword)
      setForm(emptyForm) // don't leave passwords sitting in the boxes
      setIsDone(true)
    } catch (error) {
      // Field problems go under their fields; anything else goes in the box at the bottom
      setErrors(error.errors)
      if (Object.keys(error.errors).length === 0) setGeneralError(error.message)
    } finally {
      setIsSaving(false)
    }
  }

  return (
    <form className="form" onSubmit={handleSubmit}>
      <FormField label={currentLabel} error={errors.currentPassword}>
        <input
          className="input"
          type="password"
          name="currentPassword"
          value={form.currentPassword}
          onChange={handleChange}
          autoComplete="current-password"
          aria-invalid={Boolean(errors.currentPassword)}
          required
        />
      </FormField>

      <FormField
        label="New password"
        error={errors.newPassword}
        hint="At least 8 characters, with at least one letter and one number."
      >
        <input
          className="input"
          type="password"
          name="newPassword"
          value={form.newPassword}
          onChange={handleChange}
          autoComplete="new-password"
          aria-invalid={Boolean(errors.newPassword)}
          required
        />
      </FormField>

      <FormField label="Repeat new password" error={errors.confirmPassword}>
        <input
          className="input"
          type="password"
          name="confirmPassword"
          value={form.confirmPassword}
          onChange={handleChange}
          autoComplete="new-password"
          aria-invalid={Boolean(errors.confirmPassword)}
          required
        />
      </FormField>

      {generalError && (
        <p className="alert alert-error" role="alert">
          {generalError}
        </p>
      )}
      {isDone && successMessage && (
        <p className="alert alert-success" role="status">
          {successMessage}
        </p>
      )}

      <div className="form-actions">
        <button type="submit" className="btn btn-primary" disabled={isSaving}>
          {isSaving ? 'Saving…' : submitLabel}
        </button>
      </div>
    </form>
  )
}

export default ChangePasswordForm
