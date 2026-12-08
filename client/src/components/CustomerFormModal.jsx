import { useState } from 'react'
import Modal from './Modal'
import FormField from './FormField'
import { createCustomer, updateCustomer } from '../api/customers'
import { getUsers } from '../api/users'
import { useAuth } from '../context/AuthContext'
import { usePagedList } from '../hooks/usePagedList'
import { emptyAddress } from '../utils/address'
import { customerSourceLabels, customerStageLabels, choosableStages } from '../utils/customers'
import './CustomerFormModal.css'

// The pop-up for WRITING A CUSTOMER DOWN, or editing what we know about them.
// It talks to the API itself and reports back, like the other form pop-ups.
//
// Two things it deliberately does NOT do:
//   * it never asks whether somebody is a "lead". That is simply a record with no orders yet,
//     worked out by the server, so there is nothing here to tick (or to get wrong);
//   * it only asks for the email when the record is NEW. The email is what joins a record to
//     this person's orders — every order carries a copy of it — so changing it later wouldn't
//     move the orders, it would quietly cut the record loose from them. The server refuses it
//     too, with a 400 (the same way a discount code can't be renamed).
//
// Props:
//  - record:                  the record to edit, or null to write a new one
//  - knownEmail / knownName:  for "Add record" on somebody who already has orders — what their
//                             orders already say. The email is fixed (it is the join); the name
//                             is only a starting point, since the record is allowed to correct it.
//  - onSaved(record), onClose()
function CustomerFormModal({ record, knownEmail, knownName, onSaved, onClose }) {
  const { can, user } = useAuth()
  const isNew = !record

  // Who should look after them (Phase 23). Only asked when the record is NEW and only of the
  // people who may hand work out at all — everybody else owns what they write down, which is
  // what the server does with no `ownerId`. Changing it afterwards is the Assign button, not a
  // field here, because that is a different act (and a different log entry).
  const canChooseOwner = isNew && can('assign_customers')
  const { data: staff } = usePagedList(getUsers, {
    status: 'active',
    sort: 'name',
    order: 'asc',
    page: 1,
    limit: canChooseOwner ? 100 : 1,
  })

  const [form, setForm] = useState(() => ({
    name: record?.name ?? knownName ?? '',
    email: record?.email ?? knownEmail ?? '',
    phone: record?.phone ?? '',
    company: record?.company ?? '',
    source: record?.source ?? 'other',
    stage: record?.stage ?? 'new',
    notes: record?.notes ?? '',
    // Mine unless I say otherwise — the same default the server applies
    ownerId: user.id,
    // ...spread over the empty one so every input always has a value, even for a record
    // saved before a field existed
    address: { ...emptyAddress, ...record?.address },
  }))
  const [errors, setErrors] = useState({})
  const [generalError, setGeneralError] = useState('')
  const [isSaving, setIsSaving] = useState(false)

  const handleChange = (event) => {
    const { name, value } = event.target
    setForm((prev) => ({ ...prev, [name]: value }))
  }

  const handleAddressChange = (event) => {
    const { name, value } = event.target
    setForm((prev) => ({ ...prev, address: { ...prev.address, [name]: value } }))
  }

  const handleSubmit = async (event) => {
    event.preventDefault()
    setErrors({})
    setGeneralError('')
    setIsSaving(true)
    try {
      if (isNew) {
        // `ownerId` is only sent by somebody who may hand work out; for everybody else the
        // server's own default (you) is the right answer, and sending it would be noise.
        const fields = { ...form }
        if (!canChooseOwner) delete fields.ownerId
        onSaved(await createCustomer(fields))
      } else {
        // Everything except the email, which can't change — listed field by field rather
        // than "the form minus the email", so adding a field to the form can never
        // accidentally start sending something the server refuses. The whole address goes
        // together: the server replaces all five parts at once, so a part left out is cleared.
        const { name, phone, company, source, stage, notes, address } = form
        // No `ownerId`: the server refuses it here on purpose and points at Assign instead.
        // A customer who has ordered IS won, so their stored stage is left alone.
        const changes = { name, phone, company, source, notes, address }
        onSaved(await updateCustomer(record.id, { ...changes, stage }))
      }
      onClose()
    } catch (error) {
      setErrors(error.errors ?? {})
      setGeneralError(Object.keys(error.errors ?? {}).length ? '' : error.message)
      setIsSaving(false)
    }
  }

  return (
    <Modal title={isNew ? 'Add customer' : `Edit ${record.name}`} onClose={onClose}>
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

        {isNew ? (
          <FormField
            label="Email"
            error={errors.email}
            hint={
              knownEmail
                ? "This person's orders already use this address, so it's fixed"
                : "Their orders are matched to this record by email, so it can't be changed later"
            }
          >
            <input
              className="input"
              name="email"
              type="email"
              value={form.email}
              onChange={handleChange}
              aria-invalid={Boolean(errors.email)}
              readOnly={Boolean(knownEmail)}
              required
            />
          </FormField>
        ) : (
          <p className="field-hint customer-form-email">
            Email: <strong>{record.email}</strong>. It can't be changed — it's what matches their orders to this
            record. Somebody with a new address needs a new record.
          </p>
        )}

        <div className="form-row">
          <FormField label="Phone" error={errors.phone} hint="Optional">
            <input className="input" name="phone" value={form.phone} onChange={handleChange} />
          </FormField>

          <FormField label="Company" error={errors.company} hint="Optional">
            <input className="input" name="company" value={form.company} onChange={handleChange} />
          </FormField>
        </div>

        <FormField label="How did we meet them?" error={errors.source}>
          <select className="input" name="source" value={form.source} onChange={handleChange}>
            {Object.entries(customerSourceLabels).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </FormField>

        <div className="form-row">
          <FormField
            label="Stage"
            error={errors.stage}
            hint="How far they have got. Their first order makes them a customer on its own."
          >
            <select className="input" name="stage" value={form.stage} onChange={handleChange}>
              {choosableStages.map((value) => (
                <option key={value} value={value}>
                  {customerStageLabels[value]}
                </option>
              ))}
            </select>
          </FormField>

          {/* Only admins and managers see this. An employee's new customer is their own, which
              is also what the server decides when no owner is sent. */}
          {canChooseOwner && (
            <FormField label="Looked after by" error={errors.ownerId} hint="They will be told about it">
              <select className="input" name="ownerId" value={form.ownerId} onChange={handleChange}>
                {staff?.items.map((person) => (
                  <option key={person.id} value={person.id}>
                    {person.name} ({person.role})
                  </option>
                )) ?? <option value={user.id}>{user.name}</option>}
              </select>
            </FormField>
          )}
        </div>

        <div className="form-section">
          <h3 className="customer-form-heading">Address</h3>
          <p className="field-hint">Where they usually want things sent. Leave it empty if you don't know yet.</p>
        </div>

        <FormField label="Address line 1" error={errors['address.line1']}>
          <input
            className="input"
            name="line1"
            value={form.address.line1}
            onChange={handleAddressChange}
            autoComplete="off"
          />
        </FormField>
        <FormField label="Address line 2" error={errors['address.line2']} hint="Optional">
          <input className="input" name="line2" value={form.address.line2} onChange={handleAddressChange} />
        </FormField>
        <div className="form-row">
          <FormField label="City" error={errors['address.city']}>
            <input className="input" name="city" value={form.address.city} onChange={handleAddressChange} />
          </FormField>
          <FormField label="Postcode" error={errors['address.postcode']}>
            <input className="input" name="postcode" value={form.address.postcode} onChange={handleAddressChange} />
          </FormField>
        </div>
        <FormField label="Country" error={errors['address.country']}>
          <input className="input" name="country" value={form.address.country} onChange={handleAddressChange} />
        </FormField>

        <FormField label="Notes" error={errors.notes} hint="For colleagues — on no invoice and in no export">
          <textarea className="input" name="notes" rows={3} value={form.notes} onChange={handleChange} maxLength={1000} />
        </FormField>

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
            {isSaving ? 'Saving…' : isNew ? 'Add customer' : 'Save changes'}
          </button>
        </div>
      </form>
    </Modal>
  )
}

export default CustomerFormModal
