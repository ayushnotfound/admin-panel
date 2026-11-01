import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import ListPlaceholder from '../components/ListPlaceholder'
import ManagerCard from '../components/ManagerCard'
import { useAuth } from '../context/AuthContext'
import { getTeam } from '../api/team'

// "My team" — the people around you in the shop's hierarchy (API.md, section 2).
//
// There is nothing to choose on this page and no id in the URL: the server works the answer
// out from the login. That is the whole security model of the page, and it is why there is no
// team picker — a manager cannot ask about another manager's team because there is nowhere to
// ask it.
//
// One page rather than three, because the question is the same at every level and only the
// answer differs:
//   a manager  → their employees
//   an admin   → the managers
//   an employee → the one person they report to
//
// That last case is also why the page needs no permission of its own: everybody has somebody
// to see here, and nobody can see past their own corner. (Gating it by role would mean
// comparing role names in the browser, which this app deliberately never does — the server
// decides, and the page shows what it is given.)

const formatDate = (iso) =>
  iso ? new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' }).format(new Date(iso)) : '—'

function MyTeam() {
  const { can } = useAuth()
  const [data, setData] = useState(null)
  const [error, setError] = useState('')
  const [reloadCount, setReloadCount] = useState(0)

  useEffect(() => {
    let ignore = false // a slow answer must not land after the page has moved on
    getTeam()
      .then((answer) => {
        if (!ignore) setData(answer)
      })
      .catch((err) => {
        if (!ignore) setError(err.message)
      })
    return () => {
      ignore = true
    }
  }, [reloadCount])

  if (!data) {
    return (
      <ListPlaceholder
        loadingText="Loading your team…"
        error={error}
        onRetry={() => {
          setError('')
          setReloadCount((count) => count + 1)
        }}
        what="team"
      />
    )
  }

  const { manager, members } = data
  const active = members.filter((member) => member.isActive).length

  return (
    <>
      {/* ----- Who I report to (employees) ----- */}
      {manager && (
        <div className="card">
          <div className="card-head">
            <div>
              <h2 className="card-title">My manager</h2>
              <p className="card-subtitle">Who to ask when something needs a decision</p>
            </div>
          </div>
          <ManagerCard manager={manager} />
        </div>
      )}

      {/* ----- Who reports to me (managers and admins) ----- */}
      {members.length > 0 && (
        <div className="card">
          <div className="card-head">
            <div>
              <h2 className="card-title">{members[0].role === 'manager' ? 'Managers' : 'My team'}</h2>
              <p className="card-subtitle">
                {members.length} {members.length === 1 ? 'person' : 'people'}
                {active !== members.length && ` · ${active} active`}
              </p>
            </div>
            {/* The Users page is where people are actually edited; only staff who may manage
                users get a link to it. */}
            {can('view_users') && (
              <Link className="btn btn-small" to="/users">
                Manage users →
              </Link>
            )}
          </div>

          <div className="table-wrapper">
            <table className="table">
              <thead>
                <tr>
                  <th>Name</th>
                  <th>Email</th>
                  <th>Phone</th>
                  <th>Status</th>
                  <th>Joined</th>
                </tr>
              </thead>
              <tbody>
                {members.map((member) => (
                  <tr key={member.id} className={member.isActive ? undefined : 'row-muted'}>
                    <td>
                      <span className="cell-strong">{member.name}</span>
                      <span className="cell-sub capitalize">{member.role}</span>
                    </td>
                    <td>{member.email}</td>
                    <td>{member.phone || '—'}</td>
                    <td>
                      <span className={member.isActive ? 'badge badge-up' : 'badge badge-neutral'}>
                        {member.isActive ? 'Active' : 'Inactive'}
                      </span>
                    </td>
                    <td>{formatDate(member.createdAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Somebody with nobody above or below them: an admin before any managers exist, or an
          employee who hasn't been assigned to a team yet. Saying so plainly beats an empty
          table with no explanation. */}
      {!manager && members.length === 0 && (
        <div className="card">
          <p className="list-empty">
            Nobody reports to you yet, and you don't report to anybody. An admin can set that up on
            the Users page.
          </p>
        </div>
      )}
    </>
  )
}

export default MyTeam
