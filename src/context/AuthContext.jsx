import { createContext, useContext, useEffect, useState } from 'react'
import { rolePermissions } from '../data/accounts'
import { loginRequest, getMe } from '../api/auth'
import { saveTokens, clearTokens, getAccessToken, setSessionExpiredHandler } from '../api/client'

const AuthContext = createContext(null)

export function AuthProvider({ children }) {
  // The logged-in user: { id, username, name, email, role, image } — or null
  const [user, setUser] = useState(null)

  // True while we ask the API "who am I?" on start-up.
  // Only needed if a token was saved by an earlier login.
  const [isLoading, setIsLoading] = useState(() => Boolean(getAccessToken()))

  // On page load: if we have a saved token, ask the API who it belongs to.
  // We never trust a saved user object — the role always comes fresh from the API.
  useEffect(() => {
    localStorage.removeItem('user') // left over from the old fake login

    if (!getAccessToken()) return

    // StrictMode runs effects twice in development. `ignore` makes sure only the
    // latest run updates state (a common pattern for fetching inside useEffect).
    let ignore = false

    // An expired token is renewed automatically inside apiFetch.
    // If it can't be renewed, apiFetch already removed the tokens — we just stay logged out.
    // (Other errors, like being offline, keep the tokens so a later visit can retry.)
    getMe()
      .then((me) => {
        if (!ignore) setUser(me)
      })
      .catch(() => {})
      .finally(() => {
        if (!ignore) setIsLoading(false)
      })

    return () => {
      ignore = true
    }
  }, [])

  // If the session ends while the app is open (tokens can't be renewed), apiFetch rings
  // this "alarm". Clearing the user makes ProtectedRoute send them to /login,
  // remembering the page they were on.
  useEffect(() => {
    setSessionExpiredHandler(() => setUser(null))
    return () => setSessionExpiredHandler(null)
  }, [])

  // Real login through the API. Throws an Error if it fails, so the Login page
  // can show the message. Two steps: get the tokens, then ask "who am I?" for the role.
  const login = async (username, password) => {
    const tokens = await loginRequest(username, password)
    saveTokens(tokens)

    try {
      setUser(await getMe())
    } catch (error) {
      clearTokens() // don't keep half a login
      throw error
    }
  }

  const logout = () => {
    clearTokens()
    setUser(null)
  }

  // Ask "is the current user allowed to do X?" e.g. can('delete_users')
  const can = (permission) => {
    if (!user) return false
    return rolePermissions[user.role].includes(permission)
  }

  return <AuthContext value={{ user, isLoading, login, logout, can }}>{children}</AuthContext>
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
