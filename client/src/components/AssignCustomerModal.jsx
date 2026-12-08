import { useState } from 'react'
import Modal from './Modal'
import FormField from './FormField'
import { usePagedList } from '../hooks/usePagedList'
import { getUsers } from '../api/users'
import { assignCustomer } from '../api/customers'

// HANDING A CUSTOMER TO SOMEBODY (`assign_customers` — admins and managers).
//
// Its own pop-up rather than a field in the edit form, because it is a different act: editing a
// record corrects what we know about a person, assigning one moves WORK between people. That is
// why it has its own permission, its own line in the activity log, and its own notification.
//
// The list of people comes from `GET /users`, and that is the whole trick: the server already
// scopes that list the same way (Phase 19) — an admin sees everybody, a manager only their own
// team. So the dropdown can't offer somebody the server would refuse, and the browser never has
// to know the rule. If it somehow did, the 400 is shown under the field.
//
// Props: customer (a row from the list, with `record`), onAssigned(record), onClose()
function AssignCustomerModal({ customer, onAssigned, onClose }) {
  const record = customer.record
  const [ownerId, setOwnerId] = useState(record.owner?.id ?? '')
  const [error, setError] = useState('')
  const [fieldError, setFieldError] = useState('')
  const [isSaving, setIsSaving] = useState(false)

  // A shop has tens of staff, not thousands, so one page of 100 is the whole list. Only
  // people who still work here can be given work.
  const { data, isLoading, error: loadError } = usePagedList(getUsers, {
    status: 'active',
    sort: 'name',
    order: 'asc',
    page: 1,
    limit: 100,
  })

  const handleSubmit = async (event) => {
    event.preventDefault()
    setError('')
    setFieldError('')
    setIsSaving(true)
    try {
      onAssigned(await assignCustomer(record.id, ownerId))
      onClose()
    } catch (err) {
      setFieldError(err.errors?.ownerId ?? '')
      setError(err.errors?.ownerId ? '' : err.message)
      setIsSaving(false)
    }
  }

  const isUnchanged = ownerId === (record.owner?.id ?? '')

  return (
    <Modal title={`Who looks after ${record.name}?`} onClose={onClose}>
      <form className="form" onSubmit={handleSubmit}>
        <p className="field-hint">
          They will see it in their notifications, and this customer will appear on their Customers page.
        </p>

        <FormField label="Owner" error={fieldError}>
          <select
            className="input"
            value={ownerId}
            onChange={(event) => setOwnerId(event.target.value)}
            aria-invalid={Boolean(fieldError)}
            disabled={isLoading || !data}
            required
          >
            {/* Only while the list is on its way: once it is here, somebody is always selected */}
            {(isLoading || !data) && <option value="">Loading people…</option>}
            {data?.items.map((person) => (
              <option key={person.id} value={person.id}>
                {person.name} ({person.role})
              </option>
            ))}
          </select>
        </FormField>

        {loadError && (
          <p className="alert alert-error" role="alert">
            Couldn't load the list of people: {loadError}
          </p>
        )}
        {error && (
          <p className="alert alert-error" role="alert">
            {error}
          </p>
        )}

        <div className="form-actions">
          <button type="button" className="btn" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="btn btn-primary" disabled={isSaving || isUnchanged || !ownerId}>
            {isSaving ? 'Saving…' : isUnchanged ? 'Already theirs' : 'Assign'}
          </button>
        </div>
      </form>
    </Modal>
  )
}

export default AssignCustomerModal
