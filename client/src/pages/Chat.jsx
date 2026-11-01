import { useCallback, useEffect, useRef, useState } from 'react'
import ChatComposer from '../components/ChatComposer'
import ChatDetailsPanel from '../components/ChatDetailsPanel'
import ChatMessageList from '../components/ChatMessageList'
import NewChatModal from '../components/NewChatModal'
import { useAuth } from '../context/AuthContext'
import { useChat } from '../context/ChatContext'
import { getConversation, getMessages, deleteMessage, editMessage, postMessage, searchMessages } from '../api/chat'
import { useDebouncedValue } from '../hooks/useDebouncedValue'
import './Chat.css'

// The Chat page: list on the left, conversation in the middle, details on the right.
//
// What lives HERE is the open conversation — its messages, who is typing in it, the
// composer. The list of conversations, the unread counts and the socket itself belong to
// ChatContext, because the sidebar badge needs them while you are on another page entirely.

// A browser-made id for each message, so that re-sending after a dropped connection can't
// create a second copy. The server stores it and hands back the first message if it sees the
// same id twice (API.md, section 16).
const makeClientId = () =>
  globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(16).slice(2)}`

const timeOf = (date) =>
  new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit' }).format(new Date(date))

function Chat() {
  const { user } = useAuth()
  const { socket, isConnected, conversations, isLoading, error, clearUnread, onlineIds, activeId, setActiveId, pullConversation } =
    useChat()

  const [conversation, setConversation] = useState(null) // the open one, in full
  const [messages, setMessages] = useState([])
  const [history, setHistory] = useState({ hasMore: false, nextBefore: null, isLoadingMore: false })
  const [typingNames, setTypingNames] = useState([])
  const [readByOthersAt, setReadByOthersAt] = useState(null)
  const [sendError, setSendError] = useState('')
  const [isStarting, setIsStarting] = useState(false)
  const [showDetails, setShowDetails] = useState(false)
  const [search, setSearch] = useState('')
  const debouncedSearch = useDebouncedValue(search.trim())
  const [hits, setHits] = useState(null) // message search results, or null when not searching

  // On a phone the three panes don't fit side by side, so the page shows one at a time:
  // the list, or the conversation you picked out of it.
  const [mobilePane, setMobilePane] = useState('list')

  // A copy of "which conversation is open" that the socket handlers can read. They are set
  // up once and would otherwise close over the first value for ever. Written in an effect
  // rather than during rendering, because a render may be thrown away and redone — and a ref
  // written during one of those would be left holding a value that never happened.
  const activeIdRef = useRef(activeId)
  useEffect(() => {
    activeIdRef.current = activeId
  }, [activeId])

  // ----- Open a conversation -----
  const open = useCallback(
    async (id) => {
      // The ref is set here as well as in the effect above, because the very next lines ask
      // "is this still the conversation we were opening?" and must not read a stale answer.
      activeIdRef.current = id
      setActiveId(id)
      setMobilePane('conversation')
      setMessages([])
      setTypingNames([])
      setSendError('')
      setHistory({ hasMore: false, nextBefore: null, isLoadingMore: false })

      try {
        const [{ conversation: full }, page] = await Promise.all([getConversation(id), getMessages(id, { limit: 30 })])
        // A slow answer for a conversation we have already clicked away from must not
        // overwrite the one now on screen.
        if (activeIdRef.current !== id) return

        setConversation(full)
        setMessages(page.items)
        setHistory({ hasMore: page.hasMore, nextBefore: page.nextBefore, isLoadingMore: false })

        // The other side's most recent read, for the "Seen" tick under my last message
        const others = full.members.filter((member) => member.user !== user.id)
        const newest = others.map((member) => member.lastReadAt).filter(Boolean).sort().at(-1)
        setReadByOthersAt(newest ?? null)

        // Opening a conversation is what "read" means — not that a message reached a socket.
        socket?.emit('conversation:read', { conversationId: id })
        clearUnread(id)
      } catch (err) {
        setSendError(err.message)
      }
    },
    [clearUnread, setActiveId, socket, user.id],
  )

  // Open the newest conversation on a wide screen, so the page isn't empty on arrival.
  // On a phone the list IS the page until you pick one.
  useEffect(() => {
    if (activeId || isLoading || conversations.length === 0) return
    if (window.innerWidth < 900) return
    // A real effect: it reacts to the conversation list ARRIVING, which is not an event
    // anybody clicked, so there is nowhere else for this to live.
    // oxlint-disable-next-line react/set-state-in-effect
    open(conversations[0].id)
  }, [activeId, conversations, isLoading, open])

  // ----- Live updates for the conversation on screen -----
  useEffect(() => {
    if (!socket) return

    const onNew = ({ conversationId, message }) => {
      if (conversationId !== activeIdRef.current) return

      setMessages((current) => {
        // Our own message is already on screen (added the moment we pressed Send) — replace
        // that temporary copy rather than showing the same words twice.
        const withoutTemp = current.filter(
          (item) => !(item.pending && item.clientId && item.clientId === message.clientId),
        )
        if (withoutTemp.some((item) => item.id === message.id)) return withoutTemp
        return [...withoutTemp, message]
      })

      // Reading a conversation that is open on screen: tell the server straight away
      socket.emit('conversation:read', { conversationId })
      clearUnread(conversationId)
    }

    const onUpdated = ({ conversationId, message }) => {
      if (conversationId !== activeIdRef.current) return
      setMessages((current) => current.map((item) => (item.id === message.id ? message : item)))
    }

    const onDeleted = ({ conversationId, messageId }) => {
      if (conversationId !== activeIdRef.current) return
      setMessages((current) =>
        current.map((item) => (item.id === messageId ? { ...item, text: '', deletedAt: new Date().toISOString() } : item)),
      )
    }

    const onTyping = ({ conversationId, userId, name, typing }) => {
      if (conversationId !== activeIdRef.current || userId === user.id) return
      setTypingNames((current) => {
        const without = current.filter((person) => person.id !== userId)
        return typing ? [...without, { id: userId, name }] : without
      })
    }

    const onRead = ({ conversationId, userId, at }) => {
      if (conversationId !== activeIdRef.current || userId === user.id) return
      setReadByOthersAt((current) => (!current || new Date(at) > new Date(current) ? at : current))
    }

    const onMembers = ({ conversationId }) => {
      if (conversationId !== activeIdRef.current) return
      getConversation(conversationId)
        .then(({ conversation: full }) => setConversation(full))
        .catch(() => {})
    }

    socket.on('message:new', onNew)
    socket.on('message:updated', onUpdated)
    socket.on('message:deleted', onDeleted)
    socket.on('typing', onTyping)
    socket.on('conversation:read', onRead)
    socket.on('conversation:members-changed', onMembers)
    socket.on('conversation:updated', onMembers)

    // Taking the listeners off again matters more than it looks: without this, every visit
    // to this page would add another copy of each one, and a single message would be shown
    // twice, then three times…
    return () => {
      socket.off('message:new', onNew)
      socket.off('message:updated', onUpdated)
      socket.off('message:deleted', onDeleted)
      socket.off('typing', onTyping)
      socket.off('conversation:read', onRead)
      socket.off('conversation:members-changed', onMembers)
      socket.off('conversation:updated', onMembers)
    }
  }, [socket, clearUnread, user.id])

  // Leaving the page: nothing is "open" any more, so the context starts counting its unread
  // messages again.
  useEffect(() => () => setActiveId(null), [setActiveId])

  // ----- Searching -----
  // Two characters is the server's minimum too. Clearing the results when the box is emptied
  // happens in the change handler below (the event that caused it), not here — an effect
  // that sets state on the way past is how render loops start.
  useEffect(() => {
    if (debouncedSearch.length < 2) return
    let ignore = false
    searchMessages({ search: debouncedSearch })
      .then((data) => {
        if (!ignore) setHits(data.items)
      })
      .catch(() => {
        if (!ignore) setHits([])
      })
    return () => {
      ignore = true
    }
  }, [debouncedSearch])

  // ----- Sending -----
  const send = async (text) => {
    const id = activeIdRef.current
    if (!id) return
    setSendError('')

    const clientId = makeClientId()
    // Shown immediately with `pending: true`, and replaced when the server confirms it. If
    // the send fails the temporary copy is taken away again and the error is shown — a
    // message must never LOOK sent when it isn't.
    const optimistic = {
      id: `temp-${clientId}`,
      clientId,
      pending: true,
      kind: 'text',
      text,
      sender: { id: user.id, name: user.name },
      createdAt: new Date().toISOString(),
    }
    setMessages((current) => [...current, optimistic])

    const dropTemp = () => setMessages((current) => current.filter((item) => item.clientId !== clientId))

    try {
      if (socket?.connected) {
        // The socket path, with an acknowledgement. The server answers only once the
        // message is in the database — "sent" means stored, not "a socket was open".
        const ack = await socket.timeout(10_000).emitWithAck('message:send', { conversationId: id, text, clientId })
        if (!ack?.ok) throw new Error(ack?.message ?? 'That message could not be sent')
        setMessages((current) => current.map((item) => (item.clientId === clientId ? ack.message : item)))
      } else {
        // No live connection: the same thing over HTTP, with the same clientId. If the
        // socket comes back and the message was already stored, the id stops it doubling.
        const { message } = await postMessage(id, { text, clientId })
        setMessages((current) => current.map((item) => (item.clientId === clientId ? message : item)))
      }
    } catch (err) {
      dropTemp()
      setSendError(err.message ?? 'That message could not be sent')
    }
  }

  const loadOlder = async () => {
    const id = activeIdRef.current
    if (!id || !history.hasMore || history.isLoadingMore) return

    setHistory((current) => ({ ...current, isLoadingMore: true }))
    try {
      const page = await getMessages(id, { before: history.nextBefore, limit: 30 })
      if (activeIdRef.current !== id) return
      setMessages((current) => [...page.items, ...current])
      setHistory({ hasMore: page.hasMore, nextBefore: page.nextBefore, isLoadingMore: false })
    } catch {
      setHistory((current) => ({ ...current, isLoadingMore: false }))
    }
  }

  const handleEdit = async (messageId, text) => {
    try {
      const { message } = await editMessage(messageId, text)
      setMessages((current) => current.map((item) => (item.id === message.id ? message : item)))
    } catch (err) {
      setSendError(err.message)
    }
  }

  const handleDelete = async (messageId) => {
    try {
      await deleteMessage(messageId)
      // The socket event updates the list for everybody, including us
    } catch (err) {
      setSendError(err.message)
    }
  }

  const startedConversation = async (fresh) => {
    setIsStarting(false)
    await pullConversation(fresh.id)
    open(fresh.id)
  }

  // ----- What to draw -----
  const otherOnline =
    conversation?.kind === 'direct' &&
    conversation.members.some((member) => member.user !== user.id && onlineIds.has(member.user))

  const typingLine =
    typingNames.length === 0
      ? ''
      : typingNames.length === 1
        ? `${typingNames[0].name} is typing…`
        : `${typingNames.length} people are typing…`

  return (
    <div className={`chat chat-pane-${mobilePane}`}>
      {/* ===== Left: the conversations ===== */}
      <section className="chat-list card" aria-label="Conversations">
        <div className="chat-list-head">
          <input
            className="input"
            type="search"
            value={search}
            onChange={(event) => {
              setSearch(event.target.value)
              // Back below two characters: show the conversations again
              if (event.target.value.trim().length < 2) setHits(null)
            }}
            placeholder="Search messages"
            aria-label="Search messages"
          />
          <button className="btn btn-primary btn-small chat-new" onClick={() => setIsStarting(true)}>
            New
          </button>
        </div>

        {!isConnected && <p className="chat-offline">Reconnecting…</p>}
        {error && (
          <p className="alert alert-error" role="alert">
            {error}
          </p>
        )}

        {hits ? (
          <ul className="chat-conversations">
            <li className="chat-hits-head">
              {hits.length} {hits.length === 1 ? 'match' : 'matches'}
            </li>
            {hits.map((hit) => (
              <li key={hit.id}>
                <button className="chat-conversation" onClick={() => open(hit.conversation)}>
                  <span className="chat-conversation-top">
                    <span className="chat-conversation-title">{hit.conversationTitle}</span>
                    <span className="chat-conversation-when">{timeOf(hit.createdAt)}</span>
                  </span>
                  <span className="chat-conversation-preview">{hit.text}</span>
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <ul className="chat-conversations">
            {isLoading && <li className="chat-people-empty">Loading…</li>}
            {!isLoading && conversations.length === 0 && (
              <li className="chat-people-empty">No conversations yet. Press New to start one.</li>
            )}

            {conversations.map((item) => {
              const other = item.members.find((member) => member.user !== user.id)
              const isOnline = item.kind === 'direct' && other && onlineIds.has(other.user)

              return (
                <li key={item.id}>
                  <button
                    className={item.id === activeId ? 'chat-conversation is-active' : 'chat-conversation'}
                    onClick={() => open(item.id)}
                  >
                    <span className="chat-conversation-top">
                      <span className="chat-conversation-title">
                        {item.kind === 'direct' && (
                          <span className={isOnline ? 'chat-dot is-online' : 'chat-dot'} aria-hidden="true" />
                        )}
                        {item.title}
                      </span>
                      {item.lastMessage && <span className="chat-conversation-when">{timeOf(item.lastMessageAt)}</span>}
                    </span>

                    <span className="chat-conversation-bottom">
                      <span className="chat-conversation-preview">
                        {item.lastMessage?.text
                          ? `${item.lastMessage.senderName ? `${item.lastMessage.senderName}: ` : ''}${item.lastMessage.text}`
                          : 'No messages yet'}
                      </span>
                      {item.unreadCount > 0 && <span className="chat-unread">{item.unreadCount}</span>}
                    </span>
                  </button>
                </li>
              )
            })}
          </ul>
        )}
      </section>

      {/* ===== Middle: the conversation ===== */}
      <section className="chat-window card" aria-label="Conversation">
        {!conversation ? (
          <p className="chat-empty">Pick a conversation, or start a new one.</p>
        ) : (
          <>
            <header className="chat-window-head">
              <button className="chat-icon-btn chat-back" onClick={() => setMobilePane('list')} aria-label="Back to conversations">
                ‹
              </button>

              <div className="chat-window-title">
                <h2 className="card-title">{conversation.title}</h2>
                <p className="chat-window-sub">
                  {conversation.kind === 'group'
                    ? `${conversation.members.length} people`
                    : otherOnline
                      ? 'Online'
                      : 'Offline'}
                </p>
              </div>

              <button
                className="btn btn-small"
                onClick={() => setShowDetails((open) => !open)}
                aria-expanded={showDetails}
              >
                Details
              </button>
            </header>

            <ChatMessageList
              messages={messages}
              myId={user.id}
              hasMore={history.hasMore}
              isLoadingMore={history.isLoadingMore}
              onLoadMore={loadOlder}
              onEdit={handleEdit}
              onDelete={handleDelete}
              canModerate={user.role === 'admin'}
              readByOthersAt={readByOthersAt}
            />

            <div className="chat-foot">
              <p className="chat-typing" aria-live="polite">
                {typingLine}
              </p>
              {sendError && (
                <p className="alert alert-error" role="alert">
                  {sendError}
                </p>
              )}
              <ChatComposer
                onSend={send}
                onTypingStart={() => socket?.emit('typing:start', { conversationId: conversation.id })}
                onTypingStop={() => socket?.emit('typing:stop', { conversationId: conversation.id })}
                placeholder={`Message ${conversation.title}`}
              />
            </div>
          </>
        )}
      </section>

      {/* ===== Right: the details ===== */}
      {conversation && showDetails && (
        <ChatDetailsPanel
          /* The key is doing real work: switching conversations builds a new panel rather
             than reusing this one, so its form can't be left holding the last group's name. */
          key={conversation.id}
          conversation={conversation}
          onlineIds={onlineIds}
          onChanged={() => {
            getConversation(conversation.id)
              .then(({ conversation: full }) => setConversation(full))
              .catch(() => {})
            pullConversation(conversation.id)
          }}
          onLeft={() => {
            setShowDetails(false)
            setConversation(null)
            setActiveId(null)
            setMobilePane('list')
          }}
          onClose={() => setShowDetails(false)}
        />
      )}

      {isStarting && <NewChatModal onClose={() => setIsStarting(false)} onStarted={startedConversation} />}
    </div>
  )
}

export default Chat
