import { useEffect, useState } from 'react'
import Pagination from '../components/Pagination'
import SortHeader from '../components/SortHeader'
import ListPlaceholder from '../components/ListPlaceholder'
import UserFormModal from '../components/UserFormModal'
import { useAuth } from '../context/AuthContext'
import { useDebouncedValue } from '../hooks/useDebouncedValue'
import { usePagedList } from '../hooks/usePagedList'
import { getUsers, deleteUser } from '../api/users'
import { getTeam } from '../api/team'
import { nextSort } from '../utils/sorting'
import './Users.css'

const PAGE_SIZE = 10

// The table columns. `sortable` ones get a clickable header;
// `firstOrder` = which direction the first click sorts (newest logins first feels natural).
const columns = [
  { key: 'name', label: 'Name', sortable: true },
  { key: 'email', label: 'Email', sortable: true },
  { key: 'role', label: 'Role', sortable: true },
  // Not sortable: the server sorts by the stored field, which here is an id — sorting people
  // by their manager's object id would look arbitrary, because it is.
  { key: 'manager', label: 'Manager' },
  { key: 'status', label: 'Status' },
  { key: 'lastLoginAt', label: 'Last login', sortable: true, firstOrder: 'desc' },
]

// Options for the role filter (only for filtering — permissions always come from can()).
// Three roles since Phase 18; `viewer` is gone and the server's zod schema refuses it, so an
// old account that still has that role is found through the unfiltered list, not here.
const roleFilterOptions = ['admin', 'manager', 'employee']

// "14 Oct 2026" in the user's own format, or "Never"
const formatDate = (iso) => (iso ? new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' }).format(new Date(iso)) : 'Never')

function Users() {
  const { user: currentUser, can, assignableRoles, reloadSession } = useAuth()
  const canDelete = can('delete_users')
  // You can manage someone if you could give out their role (admins: everyone; managers: employees).
  // The server applies the very same rule, so these buttons never promise something it would refuse.
  const canManage = (target) => assignableRoles.includes(target.role)
  const canAdd = can('manage_users') && assignableRoles.length > 0
  const showActions = assignableRoles.length > 0 || canDelete

  // --- What's chosen on screen. The SERVER does the searching, filtering, sorting and paging. ---
  const [search, setSearch] = useState('')
  const debouncedSearch = useDebouncedValue(search.trim()) // wait until typing pauses
  const [roleFilter, setRoleFilter] = useState('')
  const [statusFilter, setStatusFilter] = useState('')
  const [managerFilter, setManagerFilter] = useState('')
  const [sort, setSort] = useState({ key: 'name', order: 'asc' })
  const [page, setPage] = useState(1)

  // The managers to offer in the team filter. GET /team answers with the managers for an
  // admin — which is exactly the list — and with their own employees for a manager, who has
  // only one team and therefore nothing to filter by. So the filter appears for admins and
  // quietly doesn't for everybody else, without the browser comparing any role names.
  const [managers, setManagers] = useState([])
  useEffect(() => {
    let ignore = false
    getTeam()
      .then(({ members }) => {
        if (!ignore) setManagers(members.filter((member) => member.role === 'manager'))
      })
      .catch(() => {
        // A filter that couldn't load is not worth an error message over the whole page
      })
    return () => {
      ignore = true
    }
  }, [])

  const { data, isLoading, error, reload } = usePagedList(getUsers, {
    search: debouncedSearch,
    role: roleFilter,
    status: statusFilter,
    manager: managerFilter,
    sort: sort.key,
    order: sort.order,
    page,
    limit: PAGE_SIZE,
  })

  // --- Pop-up and row actions ---
  const [modal, setModal] = useState(null) // null = closed, { user: null } = add, { user } = edit
  const [deletingId, setDeletingId] = useState(null)
  const [actionError, setActionError] = useState('') // e.g. "Couldn't delete ..."

  // --- Event handlers ---
  // Any change to what's shown → back to page 1 (page 4 of the old results may not exist any more)
  const changeFilter = (setter) => (event) => {
    setter(event.target.value)
    setPage(1)
  }

  const handleSort = (column) => {
    setSort((current) => nextSort(current, column))
    setPage(1)
  }

  // Called by the pop-up after a successful save
  const handleChanged = (savedUser) => {
    reload()
    // Changed your OWN details? Refresh the top bar too.
    if (savedUser?.id === currentUser.id) reloadSession()
  }

  const handleDelete = async (target) => {
    const ok = window.confirm(
      `Delete ${target.name} for good? This can't be undone.\n\nTip: deactivating them (Edit → Active) keeps their history and can be reversed.`,
    )
    if (!ok) return

    setActionError('')
    setDeletingId(target.id)
    try {
      await deleteUser(target.id)
      // Deleted the only row on the last page → go back one page, otherwise just reload
      if (data.items.length === 1 && page > 1) setPage(page - 1)
      else reload()
    } catch (err) {
      setActionError(`Couldn't delete ${target.name}: ${err.message}`)
    } finally {
      setDeletingId(null)
    }
  }

  // First load still running, or it failed? Show that instead of an empty table.
  if (!data) {
    return <ListPlaceholder loadingText="Loading users…" error={error} onRetry={reload} what="users" />
  }

  return (
    <div className="card">
      <div className="list-toolbar">
        <div>
          <h2 className="list-title">All users</h2>
          <p className="list-count">
            {data.total} {data.total === 1 ? 'user' : 'users'}
            {isLoading && ' · loading…'}
          </p>
        </div>

        <div className="list-filters">
          <input
            className="input list-search"
            type="search"
            placeholder="Search name or email…"
            value={search}
            onChange={changeFilter(setSearch)}
            aria-label="Search users"
          />
          <select className="input list-select" value={roleFilter} onChange={changeFilter(setRoleFilter)} aria-label="Filter by role">
            <option value="">All roles</option>
            {roleFilterOptions.map((role) => (
              <option key={role} value={role}>
                {role}
              </option>
            ))}
          </select>
          {managers.length > 0 && (
            <select
              className="input list-select"
              value={managerFilter}
              onChange={changeFilter(setManagerFilter)}
              aria-label="Filter by manager"
            >
              <option value="">All teams</option>
              {managers.map((manager) => (
                <option key={manager.id} value={manager.id}>
                  {manager.name}
                </option>
              ))}
            </select>
          )}
          <select className="input list-select" value={statusFilter} onChange={changeFilter(setStatusFilter)} aria-label="Filter by status">
            <option value="">Any status</option>
            <option value="active">Active</option>
            <option value="inactive">Inactive</option>
          </select>
          {canAdd && (
            <button className="btn btn-primary" onClick={() => setModal({ user: null })}>
              + Add user
            </button>
          )}
        </div>
      </div>

      {(actionError || error) && (
        <div className="alert alert-error list-alert" role="alert">
          <span>{actionError || `Couldn't refresh the list: ${error}`}</span>
          {error && (
            <button className="btn btn-small" onClick={reload}>
              Try again
            </button>
          )}
        </div>
      )}

      {/* aria-busy tells screen readers the table is being updated */}
      <div className={isLoading ? 'table-wrapper list-busy' : 'table-wrapper'} aria-busy={isLoading}>
        <table className="table">
          <thead>
            <tr>
              {columns.map((col) => (
                <SortHeader key={col.key} column={col} sort={sort} onSort={handleSort} />
              ))}
              {showActions && <th>Actions</th>}
            </tr>
          </thead>

          <tbody>
            {data.items.map((user) => {
              const isSelf = user.id === currentUser.id
              return (
                <tr key={user.id} className={user.isActive ? undefined : 'row-muted'}>
                  <td className="cell-strong">
                    {user.name}
                    {isSelf && <span className="badge badge-neutral users-you">You</span>}
                  </td>
                  <td>{user.email}</td>
                  <td className="capitalize">{user.role}</td>
                  {/* An em dash rather than an empty cell: a manager and an admin have nobody
                      above them, which is an answer, not missing data. */}
                  <td>{user.manager ? user.manager.name : <span className="row-muted">—</span>}</td>
                  <td>
                    <span className={user.isActive ? 'badge badge-up' : 'badge badge-neutral'}>
                      {user.isActive ? 'Active' : 'Inactive'}
                    </span>
                  </td>
                  <td>{formatDate(user.lastLoginAt)}</td>

                  {showActions && (
                    <td>
                      <div className="row-actions">
                        {canManage(user) && (
                          <button className="btn btn-small" onClick={() => setModal({ user })}>
                            Edit
                          </button>
                        )}
                        {canDelete && (
                          // Disabled (not hidden) for yourself, and the tooltip says why
                          <button
                            className="btn btn-small btn-danger"
                            onClick={() => handleDelete(user)}
                            disabled={isSelf || deletingId === user.id}
                            title={isSelf ? "You can't delete your own account" : undefined}
                          >
                            {deletingId === user.id ? 'Deleting…' : 'Delete'}
                          </button>
                        )}
                      </div>
                    </td>
                  )}
                </tr>
              )
            })}

            {data.items.length === 0 && (
              <tr>
                <td colSpan={columns.length + 1} className="list-empty">
                  No users match these filters.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      <Pagination
        currentPage={data.page}
        totalPages={data.pages}
        totalItems={data.total}
        pageSize={data.limit}
        onPageChange={setPage}
      />

      {/* Pop-up form, only rendered while open. `key` gives every open a fresh form. */}
      {modal && (
        <UserFormModal
          key={modal.user?.id ?? 'new'}
          user={modal.user}
          currentUserId={currentUser.id}
          assignableRoles={assignableRoles}
          onChanged={handleChanged}
          onClose={() => setModal(null)}
        />
      )}
    </div>
  )
}

export default Users
