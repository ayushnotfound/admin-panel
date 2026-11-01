import { useEffect, useState } from 'react'
import Modal from './Modal'
import FormField from './FormField'
import TemporaryPassword from './TemporaryPassword'
import { createUser, updateUser, resetUserPassword } from '../api/users'
import { getTeam } from '../api/team'
import './UserFormModal.css'

// The fields this form edits, in the order we compare them.
// `managerId` is not in here: it isn't a field OF the user (the user has `manager`, an object
// resolved by the server), so what changed has to be worked out on its own — see below.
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

  // A new user starts with the lowest role you can give (the last in the list, e.g. "employee")
  const [form, setForm] = useState(() =>
    isNew
      ? { name: '', email: '', phone: '', role: assignableRoles.at(-1), isActive: true, managerId: '' }
      : {
          name: user.name,
          email: user.email,
          phone: user.phone,
          role: user.role,
          isActive: user.isActive,
          managerId: user.manager?.id ?? '',
        },
  )

  // ----- The teams somebody can be put on -----
  // GET /team gives an ADMIN the managers, which is exactly the list this dropdown needs. A
  // manager gets their own employees back instead, so the list comes out empty for them and
  // the dropdown doesn't appear — which is right: a manager's new employee joins their own
  // team automatically, and the server refuses anything else (API.md section 2, rule 3).
  // So the field shows up for exactly the people allowed to use it, without the browser
  // comparing a single role name.
  const [managers, setManagers] = useState([])
  useEffect(() => {
    let ignore = false
    getTeam()
      .then(({ members }) => {
        if (!ignore) setManagers(members.filter((member) => member.role === 'manager' && member.isActive))
      })
      .catch(() => {
        // The server decides anyway; a dropdown that didn't load is not worth a red box
      })
    return () => {
      ignore = true
    }
  }, [])

  // Only employees have a manager, and only somebody with teams to choose from can set one
  const showManager = form.role === 'employee' && managers.length > 0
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
        const { name, email, phone, role, managerId } = form
        // Left out entirely when empty: the server treats "absent" as "use my own team" for a
        // manager, and answers 400 for an admin who didn't choose — which is the right error
        // to show, rather than this form inventing a team.
        const result = await createUser({ name, email, phone, role, ...(managerId ? { managerId } : {}) })
        setCreated(result) // switch to the "User added" view with the temporary password
        onChanged(result.user)
      } else {
        // Send only what actually changed (your own role/status can't change anyway)
        const changes = Object.fromEntries(FIELDS.filter((key) => form[key] !== user[key]).map((key) => [key, form[key]]))
        if (isSelf) {
          delete changes.role
          delete changes.isActive
        }
        // The move, compared against the manager the user came in with. Sent only when it
        // really changed, so an ordinary rename never looks like a team change — and so the
        // server never writes a "moved team" entry for a move that didn't happen.
        if (form.managerId && form.managerId !== (user.manager?.id ?? '')) changes.managerId = form.managerId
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

        {showManager && (
          <FormField
            label="Manager"
            error={errors.managerId}
            hint={isNew ? 'Which team they join.' : 'Moving somebody between teams is logged.'}
          >
            <select className="input" name="managerId" value={form.managerId} onChange={handleChange}>
              <option value="">Choose a manager…</option>
              {managers.map((manager) => (
                <option key={manager.id} value={manager.id}>
                  {manager.name}
                </option>
              ))}
            </select>
          </FormField>
        )}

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
