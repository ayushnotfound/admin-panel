import { useCallback, useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { getNotifications, markNotificationsSeen } from '../api/notifications'
import { describeNotification } from '../utils/notifications'
import { timeAgo } from '../utils/dates'
import './NotificationBell.css'

// How often to ask the server again. A shop's bell doesn't need to be instant — a minute
// late is fine — and a minute is gentle enough that twenty-five staff with the app open all
// day is still a trickle of requests. (Live updates would mean a WebSocket; that is a much
// bigger thing to run, and this is a small shop.)
const POLL_MS = 60_000

/**
 * The bell in the header: what has happened since you last looked.
 *
 * It is the only part of the app that asks the server without being told to, so two rules
 * keep it polite:
 *  - it stops asking while the tab is in the background (`document.hidden`), and asks once
 *    immediately when the tab comes back — nobody needs their laptop fetching notifications
 *    all night for a tab they forgot about;
 *  - a failed request is kept quiet. The bell is a side dish: if the server hiccups, the
 *    badge simply doesn't change, and nothing red appears over the page someone is working on.
 */
function NotificationBell() {
  const [data, setData] = useState({ items: [], unread: 0, seenAt: null })
  const [isOpen, setIsOpen] = useState(false)
  const panelRef = useRef(null)
  const buttonRef = useRef(null)

  // A copy of `isOpen` that the timer below can read. The timer is created once and would
  // otherwise capture whatever `isOpen` was at that moment, for ever — a ref is a box whose
  // contents can be changed without rebuilding anything that holds it. The state is still
  // the truth; this is only a window onto it.
  const isOpenRef = useRef(isOpen)
  useEffect(() => {
    isOpenRef.current = isOpen
  }, [isOpen])

  // useCallback keeps this the same function between renders, so the effects below (which
  // depend on it) don't tear themselves down and set themselves up again every render.
  const load = useCallback(async () => {
    try {
      setData(await getNotifications())
    } catch {
      // Deliberately silent — see the note above the component.
    }
  }, [])

  // ----- Ask now, then every minute, and again whenever the tab is brought back -----
  useEffect(() => {
    // The first ask is written out longhand rather than calling load(), with the `ignore`
    // flag this codebase uses everywhere (see AuthContext): if the header disappears —
    // logging out — while the answer is still on its way, the answer must not be written
    // into a component that no longer exists.
    let ignore = false
    getNotifications()
      .then((answer) => {
        if (!ignore) setData(answer)
      })
      .catch(() => {
        // Deliberately silent — see the note above the component.
      })

    // Not while the panel is open: a refresh would replace the items with a copy whose
    // "new" markers are gone (they were just marked read), and the list someone is reading
    // would quietly lose its highlights.
    const tick = () => {
      if (!document.hidden && !isOpenRef.current) load()
    }
    const timer = setInterval(tick, POLL_MS)

    const onVisible = () => {
      if (!document.hidden) load()
    }
    document.addEventListener('visibilitychange', onVisible)

    // The cleanup runs when the header goes away (logging out) — without it, the timer and
    // the listener would keep running for a component that no longer exists.
    return () => {
      ignore = true
      clearInterval(timer)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [load])

  // ----- Opening the panel marks everything as read -----
  // The badge clears, but the items in the panel keep the "new" marker they arrived with:
  // the point of opening the bell is to READ the news, not to make it vanish before you have.
  const open = async () => {
    setIsOpen(true)
    await load() // make sure what you are about to read is current

    try {
      const { seenAt } = await markNotificationsSeen()
      // Only the counter and the bookmark change here. `items` is left exactly as it is, so
      // the violet dots stay next to the things that were new when you opened it.
      setData((current) => ({ ...current, unread: 0, seenAt }))
    } catch {
      // If the bookmark couldn't be saved the badge stays — which is the honest outcome.
    }
  }

  const close = useCallback(() => setIsOpen(false), [])

  const toggle = () => {
    if (isOpen) close()
    else open()
  }

  // ----- Escape closes it, and a click anywhere else does too -----
  useEffect(() => {
    if (!isOpen) return

    const onKeyDown = (event) => {
      if (event.key !== 'Escape') return
      close()
      buttonRef.current?.focus() // put the keyboard back where it was
    }

    const onPointerDown = (event) => {
      // A click inside the panel (or on the bell itself, which has its own handler) is not
      // "somewhere else".
      if (panelRef.current?.contains(event.target) || buttonRef.current?.contains(event.target)) return
      close()
    }

    document.addEventListener('keydown', onKeyDown)
    document.addEventListener('pointerdown', onPointerDown)
    return () => {
      document.removeEventListener('keydown', onKeyDown)
      document.removeEventListener('pointerdown', onPointerDown)
    }
  }, [isOpen, close])

  const { items, unread } = data
  // 10 unread is still "10"; a hundred is "99+". A badge is a glance, not a figure.
  const badge = unread > 99 ? '99+' : unread

  return (
    <div className="bell">
      <button
        ref={buttonRef}
        className="bell-btn"
        onClick={toggle}
        aria-expanded={isOpen}
        aria-haspopup="dialog"
        /* The count belongs IN the name, not only in the coloured dot: "Notifications,
           3 unread" is what a screen reader should say, because a dot says nothing. */
        aria-label={unread > 0 ? `Notifications, ${unread} unread` : 'Notifications'}
        title="Notifications"
      >
        <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2">
          <path d="M18 8a6 6 0 1 0-12 0c0 7-3 8-3 8h18s-3-1-3-8" />
          <path d="M13.7 21a2 2 0 0 1-3.4 0" />
        </svg>

        {unread > 0 && (
          <span className="bell-badge" aria-hidden="true">
            {badge}
          </span>
        )}
      </button>

      {isOpen && (
        <div className="bell-panel" ref={panelRef} role="dialog" aria-label="Notifications">
          <div className="bell-panel-head">
            <h2 className="bell-panel-title">Notifications</h2>
            <span className="bell-panel-note">Last 14 days</span>
          </div>

          {items.length === 0 ? (
            <p className="bell-empty">Nothing new. 🎉</p>
          ) : (
            <ul className="bell-list">
              {items.map((item) => {
                // The server sent facts; the sentence is written in utils/notifications.js
                const { text, detail, link, icon } = describeNotification(item)

                return (
                  <li key={item.id}>
                    <Link className={item.unread ? 'bell-item is-unread' : 'bell-item'} to={link} onClick={close}>
                      <span className="bell-item-icon" aria-hidden="true">
                        {icon}
                      </span>
                      <span className="bell-item-text">
                        <span className="bell-item-title">{text}</span>
                        <span className="bell-item-detail">{detail}</span>
                        <span className="bell-item-when">{timeAgo(item.at)}</span>
                      </span>
                      {/* The violet dot is decorative: "new" is already in the text below */}
                      {item.unread && <span className="bell-item-dot" aria-hidden="true" />}
                      {item.unread && <span className="visually-hidden">New</span>}
                    </Link>
                  </li>
                )
              })}
            </ul>
          )}
        </div>
      )}
    </div>
  )
}

export default NotificationBell
