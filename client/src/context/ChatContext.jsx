import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import { io } from 'socket.io-client'
import { getConversation, getConversations } from '../api/chat'
import { getSession } from '../api/auth'
import { useAuth } from './AuthContext'

// ===== The one live connection, and the conversation list =====
//
// This provider wraps the whole signed-in app (see App.jsx), not just the Chat page, for one
// reason: the unread badge in the sidebar has to be right while you are looking at the
// Orders page. So the socket lives here, and so does the list of conversations.
//
// What does NOT live here is the messages of the conversation you are reading. That belongs
// to the Chat page: it is the only thing that needs them, it needs them paginated, and
// keeping them out of here means moving between pages doesn't drag a megabyte of chat
// history around with it.

const ChatContext = createContext(null)

// How long to wait before asking the server for a fresh login cookie after the socket was
// turned away. Long enough not to hammer it, short enough that a sleeping laptop waking up
// reconnects while you are still looking at it.
const REFRESH_COOLDOWN_MS = 10_000

export function ChatProvider({ children }) {
  // Who we are. Needed to tell "I have read this" apart from "somebody else has read this":
  // the first clears my badge, the second is the sender's "seen" tick and must not.
  const { user } = useAuth()
  const myId = user?.id

  const [socket, setSocket] = useState(null)
  const [isConnected, setIsConnected] = useState(false)
  const [conversations, setConversations] = useState([])
  const [isLoading, setIsLoading] = useState(true)
  const [error, setError] = useState('')
  // Who is online, as a Set of user ids. A Set because the question is always "is this one
  // person online?", which a Set answers instantly however many people are in it.
  const [onlineIds, setOnlineIds] = useState(() => new Set())

  // The conversation currently on screen. It is a ref as well as state because the socket
  // handlers below are set up once and would otherwise close over the FIRST value for ever —
  // a ref is a box they can look inside, rather than a copy they were handed.
  const activeIdRef = useRef(null)
  const [activeId, setActiveIdState] = useState(null)

  const setActiveId = useCallback((id) => {
    activeIdRef.current = id
    setActiveIdState(id)
  }, [])

  // ----- The list -----
  const reload = useCallback(async () => {
    try {
      const data = await getConversations()
      setConversations(data.items)
      setError('')
    } catch (err) {
      setError(err.message)
    } finally {
      setIsLoading(false)
    }
  }, [])

  // The first load. Written out longhand rather than calling reload(), with the `ignore`
  // flag this codebase uses everywhere: if the app unmounts (logging out) while the answer
  // is still on its way, it must not be written into a component that no longer exists.
  useEffect(() => {
    let ignore = false
    getConversations()
      .then((data) => {
        if (ignore) return
        setConversations(data.items)
        setIsLoading(false)
      })
      .catch((err) => {
        if (ignore) return
        setError(err.message)
        setIsLoading(false)
      })
    return () => {
      ignore = true
    }
  }, [])

  // Put one conversation at the top of the list, replacing whatever was there for that id.
  // Every live update goes through this, so "sorted by latest activity" is true by
  // construction rather than by remembering to sort.
  const upsertConversation = useCallback((conversation) => {
    setConversations((current) => {
      const rest = current.filter((item) => item.id !== conversation.id)
      return [conversation, ...rest].sort((a, b) => new Date(b.lastMessageAt) - new Date(a.lastMessageAt))
    })
  }, [])

  // Fetch one conversation and fold it in. Used when the server says "you are now in this
  // conversation" — it sends only the id, because a conversation looks different to each
  // member and this is the one way to get MY view of it.
  const pullConversation = useCallback(
    async (conversationId) => {
      try {
        const { conversation } = await getConversation(conversationId)
        upsertConversation(conversation)
      } catch {
        // It may already be gone again (added and removed in a breath). The list is
        // refreshed on the next page load anyway; nothing here is worth an error message.
      }
    },
    [upsertConversation],
  )

  // ----- The socket -----
  useEffect(() => {
    // No URL: connect back to the website that served this page. Same origin means the
    // browser sends the httpOnly login cookie with the handshake by itself — which is why
    // the chat needs no token in JavaScript and no second login mechanism.
    const connection = io({
      withCredentials: true,
      reconnectionDelay: 1000,
      reconnectionDelayMax: 10_000,
    })
    // The linter would rather state were not set from inside an effect. A socket is the
    // exact exception its own message names — an external system — and the connection has to
    // be shared with the Chat page, which is what this piece of state is for.
    // oxlint-disable-next-line react/set-state-in-effect
    setSocket(connection)

    let lastRefreshAt = 0

    connection.on('connect', () => setIsConnected(true))
    connection.on('disconnect', () => setIsConnected(false))

    // The handshake was refused. Nearly always because the 15-minute access cookie has
    // expired while the tab sat open, so: ask the API for the session (apiFetch renews the
    // cookie on a 401 by itself, exactly as it does for every other request) and let the
    // socket try again. The cooldown stops a refused connection from turning into a loop.
    connection.on('connect_error', async (err) => {
      setIsConnected(false)
      if (err?.data?.code !== 'SESSION_EXPIRED') return
      if (Date.now() - lastRefreshAt < REFRESH_COOLDOWN_MS) return

      lastRefreshAt = Date.now()
      try {
        await getSession()
        connection.connect()
      } catch {
        // Really logged out. AuthContext's own session handling takes it from here.
      }
    })

    // The server says this connection is no longer valid (deactivated, or a new temporary
    // password). It has already disconnected us; asking for the session is what makes the
    // app notice and send the person to the login page.
    connection.on('session:ended', () => {
      getSession().catch(() => {})
    })

    // ----- Live updates to the LIST (the page handles the open conversation itself) -----
    connection.on('conversation:touched', ({ conversationId, lastMessage, unreadDelta }) => {
      setConversations((current) => {
        const found = current.find((item) => item.id === conversationId)
        // A conversation we have never heard of: fetch it rather than invent it
        if (!found) {
          pullConversation(conversationId)
          return current
        }

        // Don't raise a badge for the conversation that is open on screen — it is being read
        // right now, and the page marks it read a moment later anyway.
        const isOpen = conversationId === activeIdRef.current
        const updated = {
          ...found,
          lastMessage,
          lastMessageAt: lastMessage.at,
          unreadCount: isOpen ? 0 : found.unreadCount + (unreadDelta ?? 0),
        }
        const rest = current.filter((item) => item.id !== conversationId)
        return [updated, ...rest]
      })
    })

    connection.on('conversation:created', ({ conversationId }) => pullConversation(conversationId))
    connection.on('conversation:members-changed', ({ conversationId }) => pullConversation(conversationId))

    connection.on('conversation:updated', ({ conversationId, name, description }) => {
      setConversations((current) =>
        current.map((item) =>
          item.id === conversationId ? { ...item, name, description, title: name || item.title } : item,
        ),
      )
    })

    // Removed from a group (or left it on another tab). The server has already taken this
    // socket out of the conversation's room, so no further messages will arrive either.
    connection.on('conversation:removed', ({ conversationId }) => {
      setConversations((current) => current.filter((item) => item.id !== conversationId))
      if (activeIdRef.current === conversationId) setActiveId(null)
    })

    // "Somebody has read this conversation." If that somebody is US — from this tab or
    // another one — our badge clears. If it is the other person, nothing about OUR unread
    // count changed; the page uses the same event for the sender's "seen" tick.
    connection.on('conversation:read', ({ conversationId, userId }) => {
      if (userId !== myId) return
      setConversations((current) =>
        current.map((item) => (item.id === conversationId ? { ...item, unreadCount: 0 } : item)),
      )
    })

    // ----- Presence -----
    connection.on('presence:sync', ({ online }) => setOnlineIds(new Set(online)))
    connection.on('presence:changed', ({ userId, online }) => {
      setOnlineIds((current) => {
        const next = new Set(current)
        if (online) next.add(userId)
        else next.delete(userId)
        return next
      })
    })

    // Leaving the signed-in part of the app closes the connection. Without this the socket
    // would outlive the component, keep its listeners, and quietly pile up a second one on
    // every remount — the classic React memory leak.
    return () => {
      connection.removeAllListeners()
      connection.disconnect()
      setSocket(null)
      setIsConnected(false)
    }
    // `myId` is in the dependencies so that signing in as somebody else builds a new
    // connection rather than keeping one that answers to the previous person.
  }, [pullConversation, setActiveId, myId])

  // Mark one conversation read, in our own copy of the list. The page calls this when it
  // opens a conversation; the server is told over the socket.
  const clearUnread = useCallback((conversationId) => {
    setConversations((current) =>
      current.map((item) => (item.id === conversationId ? { ...item, unreadCount: 0 } : item)),
    )
  }, [])

  // What the sidebar badge shows. useMemo so it is added up only when the list really
  // changes, not on every render of every page.
  const totalUnread = useMemo(
    () => conversations.reduce((sum, conversation) => sum + (conversation.unreadCount ?? 0), 0),
    [conversations],
  )

  const value = {
    socket,
    isConnected,
    conversations,
    isLoading,
    error,
    reload,
    upsertConversation,
    pullConversation,
    clearUnread,
    totalUnread,
    onlineIds,
    activeId,
    setActiveId,
  }

  return <ChatContext value={value}>{children}</ChatContext>
}

// oxlint-disable-next-line react/only-export-components
export function useChat() {
  const context = useContext(ChatContext)
  if (!context) throw new Error('useChat must be used inside <ChatProvider>')
  return context
}
