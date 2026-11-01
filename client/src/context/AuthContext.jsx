import { createContext, useContext, useEffect, useState } from 'react'
import {
  loginRequest,
  getSession,
  logoutRequest,
  updateProfileRequest,
  changePasswordRequest,
} from '../api/auth'
import { setSessionExpiredHandler } from '../api/client'

const AuthContext = createContext(null)

export function AuthProvider({ children }) {
  // What the server told us about the logged-in person — or null:
  //   { user: { id, name, email, role, ... }, permissions: ['view_reports', ...], assignableRoles: [...] }
  // The permissions come from the SERVER, so React has no role table of its own to get out of sync.
  const [session, setSession] = useState(null)

  // True while we ask the server "who am I?" on start-up.
  // The login cookies are httpOnly, so JavaScript can't peek at them — we always have to ask.
  const [isLoading, setIsLoading] = useState(true)

  useEffect(() => {
    // Clean up what older versions of this app left in localStorage
    for (const key of ['user', 'accessToken', 'refreshToken']) localStorage.removeItem(key)

    // StrictMode runs effects twice in development. `ignore` makes sure only the
    // latest run updates state (a common pattern for fetching inside useEffect).
    let ignore = false

    getSession()
      .then((data) => {
        if (!ignore) setSession(data.user ? data : null) // { user: null } = nobody logged in
      })
      .catch(() => {}) // server down or session over → just stay logged out
      .finally(() => {
        if (!ignore) setIsLoading(false)
      })

    return () => {
      ignore = true
    }
  }, [])

  // If the session ends while the app is open (the login can't be renewed), apiFetch rings
  // this "alarm". Clearing the session makes ProtectedRoute send them to /login,
  // remembering the page they were on.
  useEffect(() => {
    setSessionExpiredHandler(() => setSession(null))
    return () => setSessionExpiredHandler(null)
  }, [])

  // Each of these throws an Error if the server says no, so the page can show the message.
  const login = async (email, password) => {
    setSession(await loginRequest(email, password))
  }

  const logout = async () => {
    try {
      await logoutRequest() // the server clears the cookies
    } catch {
      // Server unreachable? Still log out in this tab.
    }
    setSession(null)
  }

  const updateProfile = async (changes) => {
    setSession(await updateProfileRequest(changes))
  }

  const changePassword = async (currentPassword, newPassword) => {
    setSession(await changePasswordRequest(currentPassword, newPassword))
  }

  // Ask the server "who am I?" again — e.g. after an admin renamed THEMSELVES on the
  // Users page, so the top bar shows the new name
  const reloadSession = async () => {
    const data = await getSession()
    setSession(data.user ? data : null)
  }

  // Ask "is the current user allowed to do X?" e.g. can('delete_users')
  const can = (permission) => session?.permissions.includes(permission) ?? false

  const value = {
    user: session?.user ?? null,
    // Who you report to, straight from the session (Phase 19): an employee's manager, or null
    // for a manager or an admin. It is next to `user` rather than inside it because the
    // server resolves it — `user.manager` in the database is only an id.
    manager: session?.manager ?? null,
    assignableRoles: session?.assignableRoles ?? [], // roles this user may give to others
    isLoading,
    login,
    logout,
    updateProfile,
    changePassword,
    reloadSession,
    can,
  }

  return <AuthContext value={value}>{children}</AuthContext>
}

// Helper hook: const { user, can } = useAuth()
// oxlint-disable-next-line react/only-export-components
export function useAuth() {
  const context = useContext(AuthContext)
  if (!context) {
    throw new Error('useAuth must be used inside <AuthProvider>')
  }
  return context
}
