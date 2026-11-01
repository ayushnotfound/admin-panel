import { apiFetch } from './client'

// Talks to our server's /notifications endpoints (see server/API.md, section 15).
//
// There is no notifications table on the server: it works the answer out from the orders,
// returns and stock movements that already exist, every time we ask. So this is a plain
// read — there is nothing to create, edit or delete.

// What has happened lately → { items, unread, seenAt }
// Each item: { id, kind, at, unread, ...facts about the thing }
// The wording people read lives in utils/notifications.js, not here and not on the server.
export function getNotifications() {
  return apiFetch('/notifications')
}

// "I've looked at these" → { seenAt, unread: 0 }. Moves the server-side bookmark, which is
// what clears the badge. The items stay in the list — they just stop being new.
export function markNotificationsSeen() {
  return apiFetch('/notifications/seen', { method: 'POST' })
}
