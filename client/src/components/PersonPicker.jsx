import { useEffect, useState } from 'react'
import { useAuth } from '../context/AuthContext'
import { getUsers } from '../api/users'

// "Whose numbers am I looking at?" — the drop-down on the Dashboard and the two Reports pages
// (Phase 24, server/API.md sections 9 and 13).
//
//   <PersonPicker value={person} onChange={setPerson} everyoneLabel="Whole shop" />
//
// Two things make this safe without the browser knowing a single rule:
//
// 1. The list of people is `GET /users`, which the SERVER already scopes to your own corner of
//    the shop (a manager gets their team, an admin everybody) — exactly as AssignCustomerModal
//    does. So the drop-down cannot offer somebody the server would then refuse.
// 2. It renders NOTHING without `view_users`, which is how an employee never sees it. That
//    isn't a second rule: an employee's own world is one person already, so for them there is
//    nothing to pick between, and the server ignores the parameter anyway.
//
// A failed fetch is swallowed on purpose. A picker is a convenience sitting on a page of
// numbers; it must never replace those numbers with a red box.
function PersonPicker({ value, onChange, everyoneLabel = 'Everyone', label = 'Show numbers for' }) {
  const { can } = useAuth()
  const canSeePeople = can('view_users')
  const [people, setPeople] = useState([])

  useEffect(() => {
    if (!canSeePeople) return undefined
    let ignore = false // see AuthContext for why
    getUsers({ limit: 100, sort: 'name', order: 'asc' })
      .then((data) => {
        if (!ignore) setPeople(data.items)
      })
      .catch(() => {})
    return () => {
      ignore = true
    }
    // `can` is rebuilt on every render, so the ANSWER goes in the dependency list, not the
    // function — otherwise this would fetch the list again after each keystroke on the page.
  }, [canSeePeople])

  // Nothing to choose between: a manager whose team is only themselves, or a list that never
  // arrived. One name and "Everyone" would be the same two numbers twice.
  if (!canSeePeople || people.length < 2) return null

  return (
    <select className="input list-select" value={value} onChange={(event) => onChange(event.target.value)} aria-label={label}>
      <option value="">{everyoneLabel}</option>
      {people.map((person) => (
        <option key={person.id} value={person.id}>
          {person.name}
        </option>
      ))}
    </select>
  )
}

export default PersonPicker
