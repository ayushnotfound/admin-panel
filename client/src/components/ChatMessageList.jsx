import { useEffect, useLayoutEffect, useRef, useState } from 'react'

// The scrolling column of messages.
//
// Two jobs that look small and are not:
//  1. Stay at the bottom as new messages arrive — but only if the reader was ALREADY at the
//     bottom. Yanking somebody back down while they are reading last week is rude.
//  2. Load older messages when they scroll to the top, without the view jumping. Adding
//     content above what you are looking at pushes it down; the fix is to measure the scroll
//     height before and after and put it back.

// "Today" / "Yesterday" / "12 March" above the first message of each day
function dayLabel(date) {
  const day = new Date(date)
  const today = new Date()
  const yesterday = new Date(today.getTime() - 24 * 60 * 60 * 1000)
  const sameDay = (a, b) => a.toDateString() === b.toDateString()

  if (sameDay(day, today)) return 'Today'
  if (sameDay(day, yesterday)) return 'Yesterday'
  return new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'long', year: 'numeric' }).format(day)
}

const timeOf = (date) => new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit' }).format(new Date(date))

function ChatMessageList({
  messages,
  myId,
  hasMore,
  isLoadingMore,
  onLoadMore,
  onEdit,
  onDelete,
  canModerate,
  readByOthersAt,
}) {
  const scrollerRef = useRef(null)
  // Was the reader at the bottom before this render? Decided BEFORE the DOM updates (see
  // useLayoutEffect below), because afterwards the new message has already moved everything.
  const wasAtBottomRef = useRef(true)
  const previousHeightRef = useRef(0)
  const previousCountRef = useRef(0)
  const [editing, setEditing] = useState(null) // { id, text } while a message is being edited

  // Remember where we were, before the browser paints the new list
  useLayoutEffect(() => {
    const scroller = scrollerRef.current
    if (!scroller) return
    previousHeightRef.current = scroller.scrollHeight
  })

  useEffect(() => {
    const scroller = scrollerRef.current
    if (!scroller) return

    const grewAtTheTop = messages.length > previousCountRef.current && previousCountRef.current > 0 && isLoadingMore === false
    previousCountRef.current = messages.length

    if (wasAtBottomRef.current) {
      scroller.scrollTop = scroller.scrollHeight
    } else if (grewAtTheTop) {
      // Older messages were added above: keep the reader looking at the same message by
      // moving the scroll position down by however much taller the list just got.
      const added = scroller.scrollHeight - previousHeightRef.current
      if (added > 0) scroller.scrollTop += added
    }
  }, [messages, isLoadingMore])

  const handleScroll = () => {
    const scroller = scrollerRef.current
    if (!scroller) return

    // "At the bottom" with 40px of slack: a scroll position is rarely exactly 0 away.
    wasAtBottomRef.current = scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight < 40

    if (scroller.scrollTop < 80 && hasMore && !isLoadingMore) onLoadMore()
  }

  const saveEdit = async (event) => {
    event.preventDefault()
    const text = editing.text.trim()
    if (text) await onEdit(editing.id, text)
    setEditing(null)
  }

  // Which messages start a new day, worked out in one pass BEFORE drawing anything. Doing
  // it with a variable that changes as the list renders would mean the answer depended on
  // how many times React happened to render — which is exactly the kind of thing that works
  // until it doesn't.
  const rows = messages.map((message, index) => {
    const day = dayLabel(message.createdAt)
    const previous = index > 0 ? dayLabel(messages[index - 1].createdAt) : null
    return { message, day, showDay: day !== previous }
  })

  return (
    <div className="chat-messages" ref={scrollerRef} onScroll={handleScroll}>
      {hasMore && (
        <div className="chat-messages-more">
          <button className="btn btn-small" onClick={onLoadMore} disabled={isLoadingMore}>
            {isLoadingMore ? 'Loading…' : 'Load earlier messages'}
          </button>
        </div>
      )}

      {messages.length === 0 && <p className="chat-empty">No messages yet. Say hello 👋</p>}

      {rows.map(({ message, day, showDay }) => {
        // A note the server wrote ("Ava added Ben") sits in the middle, belonging to nobody
        if (message.kind === 'system') {
          return (
            <div key={message.id}>
              {showDay && <DaySeparator label={day} />}
              <p className="chat-system">{message.text}</p>
            </div>
          )
        }

        const isMine = String(message.sender?.id) === String(myId)
        const isEditing = editing?.id === message.id
        // "Seen" only means something for the last message I sent, and only once the other
        // side has read up to at least that moment.
        const isSeen = isMine && readByOthersAt && new Date(readByOthersAt) >= new Date(message.createdAt)

        return (
          <div key={message.id}>
            {showDay && <DaySeparator label={day} />}

            <div className={isMine ? 'chat-row is-mine' : 'chat-row'}>
              <div className="chat-bubble">
                {/* In a group it matters who is talking; in a direct chat there are only two
                    of you, and repeating the name on every bubble is noise. */}
                {!isMine && <span className="chat-bubble-who">{message.sender?.name}</span>}

                {message.deletedAt ? (
                  <p className="chat-bubble-deleted">Message deleted</p>
                ) : isEditing ? (
                  <form className="chat-edit" onSubmit={saveEdit}>
                    <input
                      className="input"
                      value={editing.text}
                      autoFocus
                      onChange={(event) => setEditing({ ...editing, text: event.target.value })}
                      aria-label="Edit your message"
                    />
                    <div className="chat-edit-actions">
                      <button type="button" className="btn btn-small" onClick={() => setEditing(null)}>
                        Cancel
                      </button>
                      <button type="submit" className="btn btn-small btn-primary">
                        Save
                      </button>
                    </div>
                  </form>
                ) : (
                  <p className="chat-bubble-text">{message.text}</p>
                )}

                <span className="chat-bubble-meta">
                  <span>{timeOf(message.createdAt)}</span>
                  {message.editedAt && !message.deletedAt && <span className="chat-edited">edited</span>}
                  {/* The tick is about what the SERVER has: a message with an id is stored.
                      "sending" is shown by the composer until that id comes back. */}
                  {isMine && !message.deletedAt && (
                    <span className="chat-status">{message.pending ? 'sending…' : isSeen ? 'Seen' : 'Sent'}</span>
                  )}
                </span>

                {/* Own messages can be edited and deleted; an admin who is in the
                    conversation may delete (never rewrite) somebody else's. The server
                    checks all of this again — these buttons only decide what to SHOW. */}
                {!message.deletedAt && !isEditing && (isMine || canModerate) && (
                  <span className="chat-bubble-tools">
                    {isMine && (
                      <button
                        className="chat-tool"
                        onClick={() => setEditing({ id: message.id, text: message.text })}
                        title="Edit"
                        aria-label="Edit this message"
                      >
                        ✎
                      </button>
                    )}
                    <button
                      className="chat-tool"
                      onClick={() => onDelete(message.id)}
                      title="Delete"
                      aria-label="Delete this message"
                    >
                      🗑
                    </button>
                  </span>
                )}
              </div>
            </div>
          </div>
        )
      })}
    </div>
  )
}

function DaySeparator({ label }) {
  return (
    <div className="chat-day">
      <span>{label}</span>
    </div>
  )
}

export default ChatMessageList
