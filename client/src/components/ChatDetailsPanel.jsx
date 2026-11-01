import { useEffect, useState } from 'react'
import FormField from './FormField'
import { addGroupMembers, getColleagues, removeGroupMember, updateGroup } from '../api/chat'
import { useAuth } from '../context/AuthContext'

// The panel on the right: who is in this conversation, and (for whoever runs the group) the
// controls to change it.
//
// Every button here is also checked again on the server. `canManage` comes from the server
// in the first place — it is the answer to "may THIS person manage THIS group", worked out
// by the same function the API uses. The buttons decide what to show, never what is allowed.

function ChatDetailsPanel({ conversation, onlineIds, onChanged, onLeft, onClose }) {
  const { user } = useAuth()
  const isGroup = conversation.kind === 'group'
  const canManage = conversation.canManage

  const [isEditing, setIsEditing] = useState(false)
  const [name, setName] = useState(conversation.name ?? '')
  const [description, setDescription] = useState(conversation.description ?? '')
  const [isAdding, setIsAdding] = useState(false)
  const [people, setPeople] = useState([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  // There is no "reset when the conversation changes" effect here on purpose: the page gives
  // this component a `key` of the conversation's id, so React throws the old one away and
  // builds a new one when you switch conversations. Fresh component, fresh state — no
  // clearing-up code to get wrong.

  // The people who could be added: everybody, minus the ones already here
  useEffect(() => {
    if (!isAdding) return
    let ignore = false
    getColleagues({ limit: 50 })
      .then((data) => {
        if (ignore) return
        const already = new Set(conversation.members.map((member) => member.user))
        setPeople(data.items.filter((person) => !already.has(person.id)))
      })
      .catch((err) => {
        if (!ignore) setError(err.message)
      })
    return () => {
      ignore = true
    }
  }, [isAdding, conversation.members])

  const run = async (action) => {
    setError('')
    setBusy(true)
    try {
      await action()
      onChanged()
    } catch (err) {
      setError(err.message)
    } finally {
      setBusy(false)
    }
  }

  const saveDetails = async (event) => {
    event.preventDefault()
    await run(() => updateGroup(conversation.id, { name: name.trim(), description: description.trim() }))
    setIsEditing(false)
  }

  const leave = async () => {
    setError('')
    setBusy(true)
    try {
      await removeGroupMember(conversation.id, user.id)
      onLeft()
    } catch (err) {
      setError(err.message)
      setBusy(false)
    }
  }

  return (
    <aside className="chat-details">
      <div className="chat-details-head">
        <h2 className="card-title">Details</h2>
        <button className="chat-icon-btn" onClick={onClose} aria-label="Close details">
          ✕
        </button>
      </div>

      {error && (
        <p className="alert alert-error" role="alert">
          {error}
        </p>
      )}

      {isGroup && (
        <div className="chat-details-block">
          {isEditing ? (
            <form className="form" onSubmit={saveDetails}>
              <FormField label="Group name">
                <input className="input" value={name} onChange={(event) => setName(event.target.value)} maxLength={80} />
              </FormField>
              <FormField label="What is it for?">
                <input
                  className="input"
                  value={description}
                  onChange={(event) => setDescription(event.target.value)}
                  maxLength={300}
                />
              </FormField>
              <div className="form-actions">
                <button type="button" className="btn btn-small" onClick={() => setIsEditing(false)}>
                  Cancel
                </button>
                <button type="submit" className="btn btn-small btn-primary" disabled={busy}>
                  Save
                </button>
              </div>
            </form>
          ) : (
            <>
              <h3 className="chat-details-name">{conversation.title}</h3>
              {conversation.description && <p className="chat-details-note">{conversation.description}</p>}
              {canManage && (
                <button className="btn btn-small" onClick={() => setIsEditing(true)}>
                  Edit group
                </button>
              )}
            </>
          )}
        </div>
      )}

      <div className="chat-details-block">
        <div className="chat-details-subhead">
          <h3 className="chat-details-label">
            {conversation.members.length} {conversation.members.length === 1 ? 'person' : 'people'}
          </h3>
          {isGroup && canManage && (
            <button className="btn btn-small" onClick={() => setIsAdding((open) => !open)}>
              {isAdding ? 'Done' : 'Add'}
            </button>
          )}
        </div>

        <ul className="chat-members">
          {conversation.members.map((member) => (
            <li key={member.user} className="chat-member">
              <span className={onlineIds.has(member.user) ? 'chat-dot is-online' : 'chat-dot'} aria-hidden="true" />
              <span className="chat-member-name">
                {member.name}
                {member.user === user.id && <span className="chat-you"> (you)</span>}
              </span>
              {member.role === 'owner' && <span className="badge badge-info">Owner</span>}
              {isGroup && canManage && member.user !== user.id && (
                <button
                  className="chat-icon-btn"
                  onClick={() => run(() => removeGroupMember(conversation.id, member.user))}
                  disabled={busy}
                  title={`Remove ${member.name}`}
                  aria-label={`Remove ${member.name} from the group`}
                >
                  ✕
                </button>
              )}
            </li>
          ))}
        </ul>

        {isAdding && (
          <ul className="chat-members chat-members-add">
            {people.length === 0 && <li className="chat-people-empty">Everybody is already here.</li>}
            {people.map((person) => (
              <li key={person.id} className="chat-member">
                <span className="chat-member-name">{person.name}</span>
                <button
                  className="btn btn-small"
                  onClick={() => run(() => addGroupMembers(conversation.id, [person.id]))}
                  disabled={busy}
                >
                  Add
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>

      {isGroup && (
        <div className="chat-details-block">
          <button className="btn btn-small btn-danger" onClick={leave} disabled={busy}>
            Leave group
          </button>
        </div>
      )}
    </aside>
  )
}

export default ChatDetailsPanel
