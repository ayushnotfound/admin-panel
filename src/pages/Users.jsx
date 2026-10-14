import { useEffect, useState } from 'react'
import Pagination from '../components/Pagination'
import EditUserModal from '../components/EditUserModal'
import { useAuth } from '../context/AuthContext'
import { getUsers, updateUser, deleteUser } from '../api/users'
import './Users.css'

const PAGE_SIZE = 8

// The table columns. `key` = which field of the user object to show / sort by.
const columns = [
  { key: 'name', label: 'Name' },
  { key: 'email', label: 'Email' },
  { key: 'role', label: 'Role' },
  { key: 'phone', label: 'Phone' },
  { key: 'company', label: 'Company' },
]

function Users() {
  // `user: currentUser` renames it, because `user` is used below for each table row
  const { user: currentUser, can } = useAuth()
  const canEdit = can('edit_users')
  const canDelete = can('delete_users')
  const canManageRoles = can('manage_roles')
  const showActions = canEdit || canDelete

  // --- State ---
  const [userList, setUserList] = useState([]) // filled by the API, then we can edit/delete it
  const [isLoading, setIsLoading] = useState(true)
  const [loadError, setLoadError] = useState('')
  const [reloadCount, setReloadCount] = useState(0) // +1 = fetch again ("Try again" button)
  const [search, setSearch] = useState('')
  const [sortKey, setSortKey] = useState('name')
  const [sortDirection, setSortDirection] = useState('asc') // 'asc' or 'desc'
  const [page, setPage] = useState(1)
  const [editingUser, setEditingUser] = useState(null) // user shown in the pop-up
  const [deletingId, setDeletingId] = useState(null) // which row is being deleted right now
  const [actionError, setActionError] = useState('') // e.g. "Couldn't delete ..."

  // --- 0. Load the users from the API when the page opens (and on "Try again") ---
  useEffect(() => {
    // `ignore` stops an old, slow request from overwriting newer state
    let ignore = false

    getUsers()
      .then((users) => {
        if (!ignore) setUserList(users)
      })
      .catch((error) => {
        if (!ignore) setLoadError(error.message)
      })
      .finally(() => {
        if (!ignore) setIsLoading(false)
      })

    return () => {
      ignore = true
    }
  }, [reloadCount])

  const retryLoad = () => {
    setLoadError('')
    setIsLoading(true)
    setReloadCount((count) => count + 1)
  }

  // --- 1. Search: keep users whose name, email, role or company contains the text ---
  const query = search.trim().toLowerCase()
  const filteredUsers = userList.filter(
    (user) =>
      user.name.toLowerCase().includes(query) ||
      user.email.toLowerCase().includes(query) ||
      user.role.toLowerCase().includes(query) ||
      user.company.toLowerCase().includes(query),
  )

  // --- 2. Sort: copy the array first ([...]) because .sort() changes the original ---
  const sortedUsers = [...filteredUsers].sort((a, b) => {
    const result = a[sortKey].localeCompare(b[sortKey])
    return sortDirection === 'asc' ? result : -result
  })

  // --- 3. Paginate: cut out only the rows for the current page ---
  const totalPages = Math.max(1, Math.ceil(sortedUsers.length / PAGE_SIZE))
  const currentPage = Math.min(page, totalPages) // stay valid after deleting/searching
  const pageRows = sortedUsers.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE)

  // --- 4. Safety rules ---
  // ⚠️ Checked only here in the browser — DummyJSON itself accepts any change from anyone.
  // A real backend must check these same rules again on the server.
  const adminCount = userList.filter((u) => u.role === 'admin').length
  const isLastAdmin = (target) => target.role === 'admin' && adminCount === 1

  // Rule 1: only people who can manage roles may edit an admin (so a manager can't)
  const canEditUser = (target) => canEdit && (target.role !== 'admin' || canManageRoles)

  // Rules 2 + 3: why this user can't be deleted ('' = they can)
  const deleteBlockedReason = (target) => {
    if (target.id === currentUser.id) return "You can't delete your own account"
    if (isLastAdmin(target)) return "The last admin can't be deleted"
    return ''
  }

  // Why this user's role can't be changed ('' = it can).
  // Changing your OWN role is blocked too, so an admin can't lock themselves out.
  const roleLockedReason = (target) => {
    if (target.id === currentUser.id) return "You can't change your own role"
    if (isLastAdmin(target)) return 'The last admin must stay an admin'
    return ''
  }

  // --- Event handlers ---
  const handleSearch = (event) => {
    setSearch(event.target.value)
    setPage(1) // new search → back to the first page
  }

  const handleSort = (key) => {
    if (key === sortKey) {
      // Same column clicked again → flip the direction
      setSortDirection(sortDirection === 'asc' ? 'desc' : 'asc')
    } else {
      setSortKey(key)
      setSortDirection('asc')
    }
    setPage(1)
  }

  const handleDelete = async (target) => {
    if (deleteBlockedReason(target)) return // the button is disabled anyway — double safety
    if (!window.confirm(`Delete ${target.name}? This cannot be undone.`)) return

    setActionError('')
    setDeletingId(target.id)
    try {
      await deleteUser(target.id)
      // The `(list) => ...` form always works on the newest list
      setUserList((list) => list.filter((u) => u.id !== target.id))
    } catch (error) {
      setActionError(`Couldn't delete ${target.name}: ${error.message}`)
    } finally {
      setDeletingId(null)
    }
  }

  // Called by the pop-up when "Save" is pressed.
  // If this throws, the pop-up stays open and shows the error message.
  const handleSave = async (changes) => {
    const target = editingUser
    // Only send the role if this person may change it — otherwise leave it out
    const mayChangeRole = canManageRoles && !roleLockedReason(target)

    const saved = await updateUser(target.id, { ...changes, role: mayChangeRole ? changes.role : undefined })
    setUserList((list) => list.map((u) => (u.id === saved.id ? saved : u)))
    setEditingUser(null)
  }

  // Still waiting for the API, or it failed? Show that instead of an empty table.
  if (isLoading) {
    return (
      <div className="card">
        <p className="users-message">Loading users…</p>
      </div>
    )
  }

  if (loadError) {
    return (
      <div className="card">
        <div className="users-message" role="alert">
          <p>Couldn't load the users: {loadError}</p>
          <button className="btn btn-small" onClick={retryLoad}>
            Try again
          </button>
        </div>
      </div>
    )
  }

  return (
    <div className="card">
      <div className="users-toolbar">
        <div>
          <h2 className="users-title">All users</h2>
          {!showActions && <span className="badge badge-neutral">👁 Read-only access</span>}
        </div>
        <input
          className="input users-search"
          type="search"
          placeholder="Search name, email, role or company…"
          value={search}
          onChange={handleSearch}
          aria-label="Search users"
        />
      </div>

      {actionError && (
        <p className="users-action-error" role="alert">
          {actionError}
        </p>
      )}

      <div className="table-wrapper">
        <table className="table">
          <thead>
            <tr>
              {columns.map((col) => {
                const isSorted = col.key === sortKey
                return (
                  <th
                    key={col.key}
                    aria-sort={isSorted ? (sortDirection === 'asc' ? 'ascending' : 'descending') : 'none'}
                  >
                    {/* A button so the header also works with the keyboard */}
                    <button className="users-sort-btn" onClick={() => handleSort(col.key)}>
                      {col.label}
                      <span className="users-sort-icon">{isSorted ? (sortDirection === 'asc' ? '▲' : '▼') : '↕'}</span>
                    </button>
                  </th>
                )
              })}
              {showActions && <th>Actions</th>}
            </tr>
          </thead>

          <tbody>
            {pageRows.map((user) => (
              <tr key={user.id}>
                <td className="users-name">
                  {user.name}
                  {user.id === currentUser.id && <span className="badge badge-neutral users-you">You</span>}
                </td>
                <td>{user.email}</td>
                <td className="users-role">{user.role}</td>
                <td>{user.phone}</td>
                <td>{user.company}</td>

                {/* Buttons appear only if the role has the permission (and the rules allow it) */}
                {showActions && (
                  <td>
                    <div className="users-actions">
                      {canEditUser(user) && (
                        <button className="btn btn-small" onClick={() => setEditingUser(user)}>
                          Edit
                        </button>
                      )}
                      {canDelete && (
                        // Disabled (not hidden) when blocked, and the tooltip says why
                        <button
                          className="btn btn-small btn-danger"
                          onClick={() => handleDelete(user)}
                          disabled={Boolean(deleteBlockedReason(user)) || deletingId === user.id}
                          title={deleteBlockedReason(user) || undefined}
                        >
                          {deletingId === user.id ? 'Deleting…' : 'Delete'}
                        </button>
                      )}
                    </div>
                  </td>
                )}
              </tr>
            ))}

            {pageRows.length === 0 && (
              <tr>
                <td colSpan={columns.length + 1} className="users-empty">
                  No users match “{search}”.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      <Pagination
        currentPage={currentPage}
        totalPages={totalPages}
        totalItems={sortedUsers.length}
        pageSize={PAGE_SIZE}
        onPageChange={setPage}
      />

      {/* Pop-up form, only rendered while editing */}
      {editingUser && (
        <EditUserModal
          key={editingUser.id}
          user={editingUser}
          canChangeRole={canManageRoles}
          roleLockedReason={roleLockedReason(editingUser)}
          onSave={handleSave}
          onClose={() => setEditingUser(null)}
        />
      )}
    </div>
  )
}

export default Users
