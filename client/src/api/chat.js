import { apiFetch, toQueryString } from './client'

// Talks to our server's /chat endpoints (see server/API.md, section 16).
//
// The split to keep in mind: everything HERE is a question with an answer — list my
// conversations, load older messages, make a group, change who is in it. Everything that has
// to arrive *now* (new messages, typing, presence, read receipts) comes over the socket
// instead, which ChatContext owns. Both ends of the server share one set of rules, so a
// message posted here and a message sent over the socket are checked identically.

// My conversations, most recent first → { items: [conversation] }
export function getConversations() {
  return apiFetch('/chat/conversations')
}

// One conversation, shaped for ME (my unread count, my title for it) → { conversation }
export function getConversation(id) {
  return apiFetch(`/chat/conversations/${id}`)
}

// Start (or find) the one-to-one chat with somebody → { conversation, isNew }
// Pressing this twice is safe: the server never makes a second conversation for a pair.
export function startDirectConversation(userId) {
  return apiFetch('/chat/conversations/direct', { method: 'POST', body: { userId } })
}

// { name, description?, memberIds[] } → { conversation }. Needs `create_chat_groups`.
export function createGroup(fields) {
  return apiFetch('/chat/conversations/group', { method: 'POST', body: fields })
}

// { name?, description? } → { conversation }
export function updateGroup(id, fields) {
  return apiFetch(`/chat/conversations/${id}`, { method: 'PATCH', body: fields })
}

export function addGroupMembers(id, userIds) {
  return apiFetch(`/chat/conversations/${id}/members`, { method: 'POST', body: { userIds } })
}

// Removing somebody — or yourself, which is how you leave a group
export function removeGroupMember(id, userId) {
  return apiFetch(`/chat/conversations/${id}/members/${userId}`, { method: 'DELETE' })
}

// One page of history → { items (oldest first), hasMore, nextBefore }
// `before` is a cursor, not a page number: a conversation grows while you read it, and a
// numbered page would shift under you every time somebody typed.
export function getMessages(id, params) {
  return apiFetch(`/chat/conversations/${id}/messages${toQueryString(params)}`)
}

// The way out when the live connection is down. Same checks, same storage, same idempotency:
// send it again with the same clientId and the server hands back the first one.
export function postMessage(id, body) {
  return apiFetch(`/chat/conversations/${id}/messages`, { method: 'POST', body })
}

export function editMessage(messageId, text) {
  return apiFetch(`/chat/messages/${messageId}`, { method: 'PATCH', body: { text } })
}

export function deleteMessage(messageId) {
  return apiFetch(`/chat/messages/${messageId}`, { method: 'DELETE' })
}

export function markConversationRead(id) {
  return apiFetch(`/chat/conversations/${id}/read`, { method: 'POST' })
}

// Who can I talk to? Names and roles only — the server deliberately sends nothing else.
export function getColleagues(params) {
  return apiFetch(`/chat/users${toQueryString(params)}`)
}

// Search the messages I'm allowed to see → { items }
export function searchMessages(params) {
  return apiFetch(`/chat/search${toQueryString(params)}`)
}
