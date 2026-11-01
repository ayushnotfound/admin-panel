import Conversation from '../models/Conversation.js'
import * as chat from '../services/chatService.js'
import {
  emitToConversation,
  emitToUser,
  isOnline,
  joinConversation,
  leaveConversation,
} from '../realtime/index.js'

// The chat's REST endpoints (API.md, section 16).
//
// Everything with an answer lives here: list my conversations, load older messages, start a
// chat, make a group, change who is in it, search. The live half (realtime/index.js) carries
// what has to arrive *now*: new messages, typing, presence, read receipts.
//
// Neither half contains the rules. Both call services/chatService.js, which is the only
// place that decides who may do what — written once, so the two doors can't disagree.
//
// What the handlers here DO own is telling people. A group's membership changes over HTTP,
// but the people affected find out over their sockets, and somebody removed has to be taken
// out of the conversation's room in the same breath.

// Add "is this person online right now?" to each member. It is not in the database (see
// realtime/presence.js) — it is a fact about this minute, read from memory on the way out.
const withPresence = (shaped) => ({
  ...shaped,
  members: shaped.members.map((member) => ({ ...member, online: isOnline(member.user) })),
})

// GET /api/chat/conversations
export async function listConversations(req, res) {
  const items = await chat.listConversations(req.user)
  res.json({ items: items.map(withPresence) })
}

// GET /api/chat/conversations/:id
export async function getConversation(req, res) {
  const conversation = await chat.loadConversationFor(req.user, req.valid.params.id)
  res.json({ conversation: withPresence(chat.shapeConversation(conversation, req.user)) })
}

// POST /api/chat/conversations/direct   { userId }
export async function startDirect(req, res) {
  const { conversation, isNew } = await chat.startDirectConversation(req.user, req.valid.body.userId)

  if (isNew) {
    // Both people are put into the new conversation's room by the server, and both are told
    // it exists — the other person's list grows without them reloading anything.
    //
    // The event carries an ID AND NOTHING ELSE, on purpose. A conversation looks different
    // to each member (its title, their own unread count, whether they may manage it), so
    // there is no one shape to send; each client asks for its own view with
    // GET /chat/conversations/:id. One extra request, and no risk of handing somebody a
    // conversation shaped from somebody else's point of view.
    for (const memberId of chat.memberIdsOf(conversation)) {
      joinConversation(memberId, conversation._id)
      emitToUser(memberId, 'conversation:created', { conversationId: String(conversation._id) })
    }
  }

  // 201 only when something was really created; pressing "Message" twice gives 200 and the
  // same conversation back.
  res.status(isNew ? 201 : 200).json({
    conversation: withPresence(chat.shapeConversation(conversation, req.user)),
    isNew,
  })
}

// POST /api/chat/conversations/group   { name, description?, memberIds[] }
export async function createGroup(req, res) {
  const conversation = await chat.createGroup(req.user, req.valid.body)

  // Each new member is put in the room and told the id; they fetch their own view of it
  // (see the note in startDirect).
  for (const memberId of chat.memberIdsOf(conversation)) {
    joinConversation(memberId, conversation._id)
    emitToUser(memberId, 'conversation:created', { conversationId: String(conversation._id) })
  }

  res.status(201).json({ conversation: withPresence(chat.shapeConversation(conversation, req.user)) })
}

// PATCH /api/chat/conversations/:id   { name?, description? }
export async function updateGroup(req, res) {
  const conversation = await chat.loadConversationFor(req.user, req.valid.params.id)
  const updated = await chat.updateGroup(req.user, conversation, req.valid.body)

  emitToConversation(updated._id, 'conversation:updated', {
    conversationId: String(updated._id),
    name: updated.name,
    description: updated.description,
  })

  res.json({ conversation: withPresence(chat.shapeConversation(updated, req.user)) })
}

// POST /api/chat/conversations/:id/members   { userIds[] }
export async function addMembers(req, res) {
  const conversation = await chat.loadConversationFor(req.user, req.valid.params.id)
  const { conversation: updated, addedIds } = await chat.addMembers(req.user, conversation, req.valid.body.userIds)

  for (const addedId of addedIds) {
    // Into the room first, then told about it — in that order, so a message sent a
    // millisecond later reaches them rather than arriving before they are listening.
    joinConversation(addedId, updated._id)
    emitToUser(addedId, 'conversation:created', { conversationId: String(updated._id) })
  }

  // The room is told the membership moved, not what it moved to: the member list carries
  // each person's `lastReadAt`, and the right way to get it is each client asking for its
  // own view of the conversation.
  emitToConversation(updated._id, 'conversation:members-changed', { conversationId: String(updated._id) })

  res.status(201).json({ conversation: withPresence(chat.shapeConversation(updated, req.user)) })
}

// DELETE /api/chat/conversations/:id/members/:userId   (removing somebody, or leaving)
export async function removeMember(req, res) {
  const conversation = await chat.loadConversationFor(req.user, req.valid.params.id)
  const { conversation: updated, removedId } = await chat.removeMember(req.user, conversation, req.valid.params.userId)

  // THE important line in this file. Taken out of the group, their sockets are taken out of
  // its room in the same breath — so the next message does not reach a browser that is no
  // longer entitled to it. Waiting for them to reload the page would be a privacy bug.
  leaveConversation(removedId, updated._id)
  emitToUser(removedId, 'conversation:removed', { conversationId: String(updated._id) })

  emitToConversation(updated._id, 'conversation:members-changed', { conversationId: String(updated._id) })

  // Somebody who just left can't be shown the conversation they left
  if (String(removedId) === String(req.user._id)) return res.json({ left: true })
  res.json({ conversation: withPresence(chat.shapeConversation(updated, req.user)) })
}

// GET /api/chat/conversations/:id/messages?before=&limit=
export async function listMessages(req, res) {
  const conversation = await chat.loadConversationFor(req.user, req.valid.params.id)
  const { before, limit } = req.valid.query
  res.json(await chat.listMessages(conversation, { before, limit }))
}

// POST /api/chat/conversations/:id/messages   { text, clientId?, replyTo? }
//
// The same thing `message:send` does over the socket, and through the very same service — it
// is the way out when the live connection is down. Which means a message typed on a train
// still arrives, and the browser can retry it with the same clientId without doubling it.
export async function postMessage(req, res) {
  const conversation = await chat.loadConversationFor(req.user, req.valid.params.id)
  const { message, duplicate } = await chat.sendMessage(req.user, conversation, req.valid.body)
  const body = message.toJSON()

  if (!duplicate) {
    emitToConversation(conversation._id, 'message:new', {
      conversationId: String(conversation._id),
      message: body,
    })
    for (const memberId of chat.memberIdsOf(conversation)) {
      emitToUser(memberId, 'conversation:touched', {
        conversationId: String(conversation._id),
        lastMessage: { id: body.id, text: body.text, senderName: body.sender?.name ?? '', at: body.createdAt },
        unreadDelta: memberId === String(req.user._id) ? 0 : 1,
      })
    }
  }

  res.status(duplicate ? 200 : 201).json({ message: body, duplicate })
}

// PATCH /api/chat/messages/:id   { text }
export async function editMessage(req, res) {
  const { message, conversation } = await chat.loadMessageFor(req.user, req.valid.params.id)
  const updated = await chat.editMessage(req.user, conversation, message._id, req.valid.body.text)

  emitToConversation(conversation._id, 'message:updated', {
    conversationId: String(conversation._id),
    message: updated.toJSON(),
  })

  res.json({ message: updated.toJSON() })
}

// DELETE /api/chat/messages/:id
export async function deleteMessage(req, res) {
  const { message, conversation } = await chat.loadMessageFor(req.user, req.valid.params.id)
  const updated = await chat.deleteMessage(req.user, conversation, message._id)

  emitToConversation(conversation._id, 'message:deleted', {
    conversationId: String(conversation._id),
    messageId: String(updated._id),
  })

  res.json({ message: updated.toJSON() })
}

// POST /api/chat/conversations/:id/read
export async function markRead(req, res) {
  const conversation = await chat.loadConversationFor(req.user, req.valid.params.id)
  const at = await chat.markRead(req.user, conversation)

  emitToConversation(conversation._id, 'conversation:read', {
    conversationId: String(conversation._id),
    userId: String(req.user._id),
    at,
  })

  res.json({ at })
}

// GET /api/chat/users?search=
// Deliberately thin — a name, a role, and whether they are online. No email, no phone: this
// endpoint is open to every role, so it must not become a staff directory.
export async function listColleagues(req, res) {
  const { search, limit } = req.valid.query
  const items = await chat.searchColleagues(req.user, { search, limit })
  res.json({ items: items.map((user) => ({ ...user, online: isOnline(user.id) })) })
}

// GET /api/chat/search?search=&conversationId=
export async function searchMessages(req, res) {
  const { search, conversationId, limit } = req.valid.query
  const { items } = await chat.searchMessages(req.user, { search, conversationId, limit })

  // Each hit says which conversation it is in, so the client can show "in Sales team"
  // without a second request. Only conversations the searcher is in can appear — the search
  // is scoped by membership inside the query (see the service).
  const ids = [...new Set(items.map((message) => String(message.conversation)))]
  const conversations = await Conversation.find({ _id: { $in: ids }, 'members.user': req.user._id })
  const titleById = new Map(
    conversations.map((conversation) => [String(conversation._id), chat.shapeConversation(conversation, req.user).title]),
  )

  res.json({
    items: items.map((message) => ({
      ...message,
      conversationTitle: titleById.get(String(message.conversation)) ?? 'Conversation',
    })),
  })
}

