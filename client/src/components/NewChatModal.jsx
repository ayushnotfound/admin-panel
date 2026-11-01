import { useEffect, useState } from 'react'
import Modal from './Modal'
import FormField from './FormField'
import { createGroup, getColleagues, startDirectConversation } from '../api/chat'
import { useAuth } from '../context/AuthContext'
import { useDebouncedValue } from '../hooks/useDebouncedValue'

// "New conversation": pick one person for a direct chat, or several for a group.
//
// The people list comes from GET /chat/users, which answers with names and roles and
// nothing else — not email, not phone. Everybody can open this picker, so it must not become
// a way to read the staff directory.

function NewChatModal({ onClose, onStarted }) {
  const { can } = useAuth()
  const canCreateGroups = can('create_chat_groups')

  const [mode, setMode] = useState('direct') // 'direct' | 'group'
  const [search, setSearch] = useState('')
  const debouncedSearch = useDebouncedValue(search.trim())
  const [people, setPeople] = useState([])
  const [chosen, setChosen] = useState([]) // ids, for a group
  const [name, setName] = useState('')
  const [description, setDescription] = useState('')
  const [isSaving, setIsSaving] = useState(false)
  const [error, setError] = useState(null)

  useEffect(() => {
    let ignore = false
    getColleagues({ search: debouncedSearch })
      .then((data) => {
        if (!ignore) setPeople(data.items)
      })
      .catch((err) => {
        if (!ignore) setError(err)
      })
    return () => {
      ignore = true
    }
  }, [debouncedSearch])

  const toggle = (id) => {
    setChosen((current) => (current.includes(id) ? current.filter((one) => one !== id) : [...current, id]))
  }

  const startDirect = async (userId) => {
    setError(null)
    setIsSaving(true)
    try {
      // Safe to press twice: the server never makes a second conversation for a pair.
      const { conversation } = await startDirectConversation(userId)
      onStarted(conversation)
    } catch (err) {
      setError(err)
    } finally {
      setIsSaving(false)
    }
  }

  const submitGroup = async (event) => {
    event.preventDefault()
    setError(null)
    setIsSaving(true)
    try {
      const { conversation } = await createGroup({ name, description, memberIds: chosen })
      onStarted(conversation)
    } catch (err) {
      setError(err)
    } finally {
      setIsSaving(false)
    }
  }

  return (
    <Modal title="New conversation" onClose={onClose}>
      {canCreateGroups && (
        <div className="chat-mode" role="group" aria-label="What kind of conversation">
          <button className="btn btn-small" aria-pressed={mode === 'direct'} onClick={() => setMode('direct')}>
            One to one
          </button>
          <button className="btn btn-small" aria-pressed={mode === 'group'} onClick={() => setMode('group')}>
            Group
          </button>
        </div>
      )}

      {error && !error.errors && (
        <p className="alert alert-error" role="alert">
          {error.message}
        </p>
      )}

      {mode === 'group' && (
        <form className="form" onSubmit={submitGroup}>
          <FormField label="Group name" error={error?.errors?.name}>
            <input className="input" value={name} onChange={(event) => setName(event.target.value)} maxLength={80} required />
          </FormField>
          <FormField label="What is it for?" hint="Optional" error={error?.errors?.description}>
            <input
              className="input"
              value={description}
              onChange={(event) => setDescription(event.target.value)}
              maxLength={300}
            />
          </FormField>
        </form>
      )}

      <FormField label={mode === 'group' ? 'Who is in it?' : 'Who do you want to message?'}>
        <input
          className="input"
          type="search"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
          placeholder="Search by name"
        />
      </FormField>

      <ul className="chat-people">
        {people.length === 0 && <li className="chat-people-empty">Nobody found.</li>}

        {people.map((person) => (
          <li key={person.id}>
            {mode === 'group' ? (
              <label className="chat-person">
                <input type="checkbox" checked={chosen.includes(person.id)} onChange={() => toggle(person.id)} />
                <PersonLine person={person} />
              </label>
            ) : (
              <button className="chat-person chat-person-btn" onClick={() => startDirect(person.id)} disabled={isSaving}>
                <PersonLine person={person} />
              </button>
            )}
          </li>
        ))}
      </ul>

      {mode === 'group' && (
        <div className="form-actions">
          <button className="btn" onClick={onClose} type="button">
            Cancel
          </button>
          <button className="btn btn-primary" onClick={submitGroup} disabled={isSaving || !name.trim() || chosen.length === 0}>
            {isSaving ? 'Creating…' : `Create group (${chosen.length})`}
          </button>
        </div>
      )}
    </Modal>
  )
}

// One row of the picker: a dot for "online", the name, and the role underneath
function PersonLine({ person }) {
  return (
    <span className="chat-person-text">
      <span className="chat-person-name">
        <span className={person.online ? 'chat-dot is-online' : 'chat-dot'} aria-hidden="true" />
        {person.name}
        {person.online && <span className="visually-hidden"> (online)</span>}
      </span>
      <span className="chat-person-role capitalize">{person.role}</span>
    </span>
  )
}

export default NewChatModal
