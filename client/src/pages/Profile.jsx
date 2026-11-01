import { useState } from 'react'
import FormField from '../components/FormField'
import ChangePasswordForm from '../components/ChangePasswordForm'
import ManagerCard from '../components/ManagerCard'
import { useAuth } from '../context/AuthContext'
import './Profile.css'

// "14 Oct 2026, 09:30" in the user's own time zone
const formatDateTime = (iso) =>
  iso ? new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(iso)) : 'Never'

// My profile — every logged-in user can open it (no permission needed).
// Name and phone can be changed here; email and role only by an admin/manager on the Users page,
// otherwise anyone could make themselves an admin.
function Profile() {
  const { user, manager, updateProfile } = useAuth()

  // The form starts with the current values
  const [details, setDetails] = useState({ name: user.name, phone: user.phone })
  const [errors, setErrors] = useState({})
  const [message, setMessage] = useState({ type: '', text: '' }) // type: 'success' | 'error'
  const [isSaving, setIsSaving] = useState(false)

  const handleChange = (event) => {
    const { name, value } = event.target
    setDetails((prev) => ({ ...prev, [name]: value }))
    setMessage({ type: '', text: '' })
  }

  const handleSubmit = async (event) => {
    event.preventDefault()
    setErrors({})
    setMessage({ type: '', text: '' })
    setIsSaving(true)
    try {
      await updateProfile(details)
      setMessage({ type: 'success', text: 'Your details were saved.' })
    } catch (error) {
      setErrors(error.errors)
      if (Object.keys(error.errors).length === 0) setMessage({ type: 'error', text: error.message })
    } finally {
      setIsSaving(false)
    }
  }

  return (
    <div className="profile">
      <section className="card">
        <h2>My details</h2>
        <p className="profile-hint">To change your email or role, ask an admin.</p>

        <form className="form" onSubmit={handleSubmit}>
          <FormField label="Name" error={errors.name}>
            <input
              className="input"
              name="name"
              value={details.name}
              onChange={handleChange}
              autoComplete="name"
              aria-invalid={Boolean(errors.name)}
              required
            />
          </FormField>

          <FormField label="Phone" error={errors.phone} hint="Optional">
            <input
              className="input"
              type="tel"
              name="phone"
              value={details.phone}
              onChange={handleChange}
              autoComplete="tel"
              aria-invalid={Boolean(errors.phone)}
            />
          </FormField>

          <FormField label="Email">
            <input className="input" value={user.email} disabled />
          </FormField>

          <FormField label="Role">
            <input className="input profile-role" value={user.role} disabled />
          </FormField>

          {message.text && (
            <p className={`alert alert-${message.type}`} role={message.type === 'error' ? 'alert' : 'status'}>
              {message.text}
            </p>
          )}

          <div className="form-actions">
            <button type="submit" className="btn btn-primary" disabled={isSaving}>
              {isSaving ? 'Saving…' : 'Save details'}
            </button>
          </div>
        </form>

        <dl className="profile-meta">
          <div>
            <dt>Last login</dt>
            <dd>{formatDateTime(user.lastLoginAt)}</dd>
          </div>
          <div>
            <dt>Member since</dt>
            <dd>{formatDateTime(user.createdAt)}</dd>
          </div>
        </dl>
      </section>

      {/* Who I report to. Only employees have one, so for a manager or an admin this whole
          card isn't there rather than being an empty box. */}
      {manager && (
        <section className="card">
          <h2>My manager</h2>
          <p className="profile-hint">Who to ask when something needs a decision.</p>
          <ManagerCard manager={manager} />
        </section>
      )}

      <section className="card">
        <h2>Change password</h2>
        <p className="profile-hint">You'll stay logged in here, but be logged out on your other devices.</p>
        <ChangePasswordForm successMessage="Your password was changed." />
      </section>
    </div>
  )
}

export default Profile
