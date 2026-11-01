import mongoose from 'mongoose'
import Conversation, { directKeyFor, memberOf } from '../models/Conversation.js'
import Message, { MESSAGE_MAX_LENGTH } from '../models/Message.js'
import User from '../models/User.js'
import { hasPermission } from '../config/roles.js'
import { HttpError } from '../utils/HttpError.js'
import { containsText } from '../utils/pagination.js'

// ===== The chat's business rules, in ONE place =====
//
// Both doors into the chat come through this file: the REST handlers
// (controllers/chatController.js) and the live socket handlers (realtime/chat.js). That is
// deliberate. "May this person read this conversation?" written twice is a question answered
// two subtly different ways eventually, and the difference is a privacy bug — somebody
// reading messages over a socket that the REST API would have refused them.
//
// So the functions here always take the ACTOR (a User document loaded from the database) and
// decide for themselves. None of them trusts an id, a role or a membership sent by a
// browser.
//
// What they do NOT do is broadcast. These functions change the database and return what
// changed; whoever called them decides who to tell (see realtime/chat.js). That keeps the
// rules testable without a socket, and stops the rules file from knowing about sockets.

// How many messages one page of history holds
export const MESSAGE_PAGE_SIZE = 30

// ----- Who may talk to whom -----
// This shop's policy: anybody with an account may message anybody else with an account.
// A twelve-person shop is not an organisation that needs walls between departments, and a
// rule nobody needs is a rule that gets in the way.
//
// It is still a POLICY FUNCTION rather than nothing, so that the day it becomes "employees
// may not message other shops' staff" there is one place to write it — and `actor` is already
// in hand to decide with.
export function canMessage(actor, otherUser) {
  if (!otherUser.isActive) return false
  if (String(actor._id) === String(otherUser._id)) return false // no chatting to yourself
  return true
}

// Who may change a group's name, description or membership: the owner, or an admin who is
// already IN the group.
//
// Note what this is not: an admin is not given the run of every conversation in the shop.
// Being an admin lets you run a group you are part of; it does not let you read two
// colleagues' private messages. If the shop ever needs that, it should be a new permission
// with an audit trail behind it, not a quiet side effect of the word "admin".
export function canManageGroup(actor, conversation) {
  if (conversation.kind !== 'group') return false
  const me = memberOf(conversation, actor._id)
  if (!me) return false
  return me.role === 'owner' || actor.role === 'admin'
}

// ----- The gate every other function goes through -----
// Loads a conversation and checks the actor is in it. A conversation somebody isn't a member
// of answers 404, not 403: "you may not see this" still tells them it exists, and with a
// direct chat that is itself a leak (who talks to whom).
export async function loadConversationFor(actor, conversationId) {
  if (!mongoose.isValidObjectId(conversationId)) throw new HttpError(404, 'Conversation not found')

  const conversation = await Conversation.findById(conversationId)
  if (!conversation || !memberOf(conversation, actor._id)) throw new HttpError(404, 'Conversation not found')

  return conversation
}

// Everyone who should be told about something that happened in this conversation
export const memberIdsOf = (conversation) => conversation.members.map((member) => String(member.user))

// ----- The conversation list -----
// One query: the conversations this person is a member of, newest activity first. The
// unread count comes from their own membership entry, so no counting is needed.
export async function listConversations(actor) {
  const conversations = await Conversation.find({ 'members.user': actor._id })
    .sort({ lastMessageAt: -1 })
    .limit(100)

  return conversations.map((conversation) => shapeConversation(conversation, actor))
}

// What a conversation looks like to ONE person: their own unread count, and (for a direct
// chat) the other person's name as its title. The same conversation shown to the other
// person has a different title and a different unread count, which is why this is done here
// rather than in the model's toJSON.
export function shapeConversation(conversation, actor) {
  const json = conversation.toJSON()
  const me = memberOf(conversation, actor._id)
  const others = conversation.members.filter((member) => String(member.user) !== String(actor._id))

  return {
    ...json,
    // ----- What a member may know about the others -----
    // Rebuilt field by field rather than passed through, because the stored member entry
    // holds `unreadCount`, and how much of a conversation a colleague has left unread is
    // nobody else's business. `lastReadAt` DOES go out: "seen" in a chat is exactly that
    // fact, and only to people in the conversation.
    members: conversation.members.map((member) => ({
      user: String(member.user),
      name: member.name,
      role: member.role,
      joinedAt: member.joinedAt,
      lastReadAt: member.lastReadAt,
    })),
    // A direct chat is named after the other person. If the other account has been deleted
    // the copied name is still there, which is the whole reason it was copied.
    title: conversation.kind === 'group' ? conversation.name : (others[0]?.name ?? 'Conversation'),
    // The caller's own figures
    unreadCount: me?.unreadCount ?? 0,
    lastReadAt: me?.lastReadAt ?? null,
    myRole: me?.role ?? null,
    canManage: canManageGroup(actor, conversation),
  }
}

// ----- Starting a direct conversation -----
// Idempotent on purpose: pressing "Message" twice, or two colleagues starting a chat with
// each other at the same moment, must end in ONE conversation.
export async function startDirectConversation(actor, otherUserId) {
  if (!mongoose.isValidObjectId(otherUserId)) throw new HttpError(404, 'User not found')

  const other = await User.findById(otherUserId)
  if (!other) throw new HttpError(404, 'User not found')
  if (!canMessage(actor, other)) throw new HttpError(403, "You can't start a conversation with that person")

  const directKey = directKeyFor(actor._id, other._id)

  // Already talking? Then this is the same conversation, not a new one.
  const existing = await Conversation.findOne({ directKey })
  if (existing) return { conversation: existing, isNew: false }

  try {
    const conversation = await Conversation.create({
      kind: 'direct',
      directKey,
      members: [
        { user: actor._id, name: actor.name },
        { user: other._id, name: other.name },
      ],
      createdBy: { id: actor._id, name: actor.name },
      lastMessageAt: new Date(),
    })
    return { conversation, isNew: true }
  } catch (error) {
    // The check above is a shortcut, not the guarantee. If both people press "Message" in
    // the same instant, both get past it and one of the two inserts loses — with error
    // 11000 from the unique index on directKey. That loser simply uses the winner's
    // conversation. This is the only way to be sure without a transaction.
    if (error.code === 11000) {
      const raced = await Conversation.findOne({ directKey })
      if (raced) return { conversation: raced, isNew: false }
    }
    throw error
  }
}

// ----- Creating a group -----
export async function createGroup(actor, { name, description = '', memberIds = [] }) {
  if (!hasPermission(actor.role, 'create_chat_groups')) {
    throw new HttpError(403, "You don't have permission to create group chats")
  }

  // Load the invited people in one query, and keep only the ones this person may message.
  // Anything the browser sent that isn't a real, active account simply isn't there any more
  // — the list is rebuilt from the database rather than trusted.
  const ids = [...new Set(memberIds.map(String))].filter((id) => mongoose.isValidObjectId(id))
  const invited = await User.find({ _id: { $in: ids }, isActive: true })

  const members = [
    { user: actor._id, name: actor.name, role: 'owner' },
    ...invited.filter((user) => canMessage(actor, user)).map((user) => ({ user: user._id, name: user.name })),
  ]
  if (members.length < 2) throw new HttpError(400, 'A group needs at least one other person', { errors: { memberIds: 'Choose at least one person' } })

  const conversation = await Conversation.create({
    kind: 'group',
    name,
    description,
    members,
    createdBy: { id: actor._id, name: actor.name },
    lastMessageAt: new Date(),
  })

  await writeSystemMessage(conversation, `${actor.name} created the group`)
  return conversation
}

// ----- Group information -----
export async function updateGroup(actor, conversation, fields) {
  if (!canManageGroup(actor, conversation)) throw new HttpError(403, "You can't change this group")

  const before = { name: conversation.name, description: conversation.description }
  if (fields.name !== undefined) conversation.name = fields.name
  if (fields.description !== undefined) conversation.description = fields.description
  await conversation.save()

  if (before.name !== conversation.name) {
    await writeSystemMessage(conversation, `${actor.name} renamed the group to "${conversation.name}"`)
  }
  return conversation
}

// ----- Membership -----
// The two functions below are what make "a user who loses access stops receiving messages"
// possible: they return the ids that changed, and the socket layer moves those people in and
// out of the conversation's room accordingly.
export async function addMembers(actor, conversation, userIds) {
  if (!canManageGroup(actor, conversation)) throw new HttpError(403, "You can't change this group")

  const already = new Set(memberIdsOf(conversation))
  const ids = [...new Set(userIds.map(String))].filter((id) => mongoose.isValidObjectId(id) && !already.has(id))
  const invited = (await User.find({ _id: { $in: ids }, isActive: true })).filter((user) => canMessage(actor, user))
  if (invited.length === 0) throw new HttpError(400, 'Nobody new to add', { errors: { userIds: 'Choose somebody who is not already in the group' } })

  conversation.members.push(...invited.map((user) => ({ user: user._id, name: user.name })))
  await conversation.save()

  await writeSystemMessage(conversation, `${actor.name} added ${invited.map((user) => user.name).join(', ')}`)
  return { conversation, addedIds: invited.map((user) => String(user._id)) }
}

export async function removeMember(actor, conversation, userId) {
  const target = memberOf(conversation, userId)
  if (!target) throw new HttpError(404, 'That person is not in this group')

  const isLeaving = String(actor._id) === String(userId)
  // Either you are showing yourself out, or you are allowed to show others out.
  if (!isLeaving && !canManageGroup(actor, conversation)) throw new HttpError(403, "You can't remove people from this group")
  if (conversation.kind !== 'group') throw new HttpError(409, 'A direct conversation has no members to remove')

  // The last owner can't walk out and leave the group with nobody in charge: it would be a
  // group nobody could ever rename or add to again.
  const owners = conversation.members.filter((member) => member.role === 'owner')
  if (target.role === 'owner' && owners.length === 1 && conversation.members.length > 1) {
    throw new HttpError(409, 'Make somebody else the owner before leaving this group')
  }

  // Rebuilt rather than `.pull()`: a plain filter says exactly what it does, and the member
  // entries have no _id of their own for pull to match on.
  conversation.members = conversation.members.filter((member) => String(member.user) !== String(userId))
  await conversation.save()

  await writeSystemMessage(conversation, isLeaving ? `${target.name} left` : `${actor.name} removed ${target.name}`)
  return { conversation, removedId: String(userId) }
}

// ----- Sending a message -----
// The one path that writes a message, whether it arrived over a socket or over REST.
export async function sendMessage(actor, conversation, { text, clientId, replyTo }) {
  const body = String(text ?? '').trim()
  if (!body) throw new HttpError(400, 'A message needs some text', { errors: { text: 'Type something first' } })
  if (body.length > MESSAGE_MAX_LENGTH) {
    throw new HttpError(400, 'That message is too long', { errors: { text: `At most ${MESSAGE_MAX_LENGTH} characters` } })
  }

  // A reply has to point at a message in THIS conversation. Without that check, a crafted
  // reply id would quote a message from a conversation the sender can't see.
  let replyToId = null
  if (replyTo) {
    if (!mongoose.isValidObjectId(replyTo)) throw new HttpError(400, 'That message no longer exists')
    const original = await Message.findOne({ _id: replyTo, conversation: conversation._id }).select('_id')
    if (!original) throw new HttpError(400, 'That message no longer exists')
    replyToId = original._id
  }

  let message
  try {
    message = await Message.create({
      conversation: conversation._id,
      sender: { id: actor._id, name: actor.name },
      kind: 'text',
      text: body,
      replyTo: replyToId,
      clientId: clientId || undefined,
    })
  } catch (error) {
    // 11000 = the unique index on (sender.id, clientId) refused a second message with the
    // same client id. That is a RETRY of something we already stored, not an error: find the
    // first one and hand it back, so the sender sees one message and not two.
    if (error.code === 11000 && clientId) {
      const existing = await Message.findOne({ 'sender.id': actor._id, clientId })
      if (existing) return { message: existing, duplicate: true }
    }
    throw error
  }

  // The preview on the conversation list, and every OTHER member's unread counter, in one
  // update. `arrayFilters` is what lets one statement say "add one to everybody except me".
  await Conversation.updateOne(
    { _id: conversation._id },
    {
      $set: {
        lastMessage: { id: message._id, text: body, senderName: actor.name, at: message.createdAt },
        lastMessageAt: message.createdAt,
      },
      $inc: { 'members.$[others].unreadCount': 1 },
    },
    { arrayFilters: [{ 'others.user': { $ne: actor._id } }] },
  )

  return { message, duplicate: false }
}

// A message, together with the conversation it belongs to — and only if the caller is a
// member of that conversation. Used by the REST handlers for editing and deleting, which are
// given a message id and nothing else. The conversation check comes first, so a message id
// guessed from somewhere else in the database answers "not found".
export async function loadMessageFor(actor, messageId) {
  if (!mongoose.isValidObjectId(messageId)) throw new HttpError(404, 'Message not found')

  const message = await Message.findById(messageId)
  if (!message) throw new HttpError(404, 'Message not found')

  const conversation = await loadConversationFor(actor, message.conversation)
  return { message, conversation }
}

// ----- Editing and deleting -----
async function loadOwnMessage(actor, conversation, messageId) {
  if (!mongoose.isValidObjectId(messageId)) throw new HttpError(404, 'Message not found')
  // Scoped to the conversation the caller has already been checked against, so a message id
  // from somewhere else in the database simply isn't found.
  const message = await Message.findOne({ _id: messageId, conversation: conversation._id })
  if (!message) throw new HttpError(404, 'Message not found')
  return message
}

export async function editMessage(actor, conversation, messageId, text) {
  const message = await loadOwnMessage(actor, conversation, messageId)

  // Only your own words, and only while they are still there. Being an admin does not let
  // you put words in a colleague's mouth — deleting is the moderation power, not rewriting.
  if (String(message.sender?.id) !== String(actor._id)) throw new HttpError(403, 'You can only edit your own messages')
  if (message.deletedAt) throw new HttpError(409, 'That message was deleted')
  if (message.kind !== 'text') throw new HttpError(409, "A system message can't be edited")

  const body = String(text ?? '').trim()
  if (!body) throw new HttpError(400, 'A message needs some text', { errors: { text: 'Type something first' } })
  if (body.length > MESSAGE_MAX_LENGTH) throw new HttpError(400, 'That message is too long')

  message.text = body
  // The message keeps its original createdAt on purpose (see the model), so editing doesn't
  // shuffle the conversation under the people reading it.
  message.editedAt = new Date()
  await message.save()

  // The list preview is only refreshed if this WAS the newest message — otherwise an old
  // edit would overwrite the preview with something from last week.
  await Conversation.updateOne(
    { _id: conversation._id, 'lastMessage.id': message._id },
    { $set: { 'lastMessage.text': body } },
  )

  return message
}

export async function deleteMessage(actor, conversation, messageId) {
  const message = await loadOwnMessage(actor, conversation, messageId)
  if (message.deletedAt) return message // already gone; deleting twice is not an error

  const isMine = String(message.sender?.id) === String(actor._id)
  // The moderation policy, written once: an admin may take down a message in a conversation
  // THEY ARE IN. Not in one they aren't — that would be a quiet door into private chats.
  const isAdminHere = actor.role === 'admin' && Boolean(memberOf(conversation, actor._id))
  if (!isMine && !isAdminHere) throw new HttpError(403, 'You can only delete your own messages')

  message.text = ''
  message.deletedAt = new Date()
  message.deletedBy = actor._id
  await message.save()

  await Conversation.updateOne(
    { _id: conversation._id, 'lastMessage.id': message._id },
    { $set: { 'lastMessage.text': '' } },
  )

  return message
}

// ----- System messages -----
// "Ava added Ben". Written by the server, never by a person, and best effort: a group whose
// membership changed but whose note didn't get written is a cosmetic problem, and throwing
// here would undo a change that already happened. (Same rule as the activity log.)
export async function writeSystemMessage(conversation, text) {
  try {
    const message = await Message.create({ conversation: conversation._id, kind: 'system', text })
    await Conversation.updateOne(
      { _id: conversation._id },
      { $set: { lastMessage: { id: message._id, text, senderName: '', at: message.createdAt }, lastMessageAt: message.createdAt } },
    )
    return message
  } catch (error) {
    console.error('Could not write a system message:', error.message)
    return null
  }
}

// ----- Reading history -----
// Newest first, a page at a time, with a `before` cursor for "older still". A cursor rather
// than a page number because a conversation grows while you read it: page 2 of a numbered
// list shifts under you every time somebody types, and you see the same message twice.
export async function listMessages(conversation, { before, limit = MESSAGE_PAGE_SIZE } = {}) {
  const filter = { conversation: conversation._id }
  if (before) {
    if (!mongoose.isValidObjectId(before)) throw new HttpError(400, 'Bad cursor')
    filter._id = { $lt: new mongoose.Types.ObjectId(String(before)) }
  }

  // One extra row is fetched to find out whether there is more, without a second count query
  const rows = await Message.find(filter).sort({ createdAt: -1, _id: -1 }).limit(limit + 1)
  const hasMore = rows.length > limit
  const page = hasMore ? rows.slice(0, limit) : rows

  return {
    // Oldest first for the browser, which is the order they are read in
    items: page.reverse().map((message) => message.toJSON()),
    hasMore,
    // What to send back as `before` to get the page above this one
    nextBefore: hasMore ? String(page[0]._id) : null,
  }
}

// ----- Marking a conversation as read -----
// "Read" means somebody OPENED the conversation. It is deliberately not "the message
// reached a socket": a message delivered to a laptop sitting locked in a bag has not been
// read by anybody, and saying it has is a lie the sender then acts on.
export async function markRead(actor, conversation) {
  const at = new Date()
  await Conversation.updateOne(
    { _id: conversation._id },
    { $set: { 'members.$[me].lastReadAt': at, 'members.$[me].unreadCount': 0 } },
    { arrayFilters: [{ 'me.user': actor._id }] },
  )
  return at
}

// ----- Who can I start a conversation with? -----
// Deliberately thin: a name, a role, and whether they are online. No email, no phone, no
// last-login — a chat picker is not a staff directory, and the people search is open to
// every role, so it must not become a way for an employee to read everybody's details.
export async function searchColleagues(actor, { search = '', limit = 20 } = {}) {
  const filter = { isActive: true, _id: { $ne: actor._id } }
  if (search) filter.name = containsText(search)

  const users = await User.find(filter).sort({ name: 1 }).limit(limit).select('name role')
  return users.map((user) => ({ id: user.id, name: user.name, role: user.role }))
}

// ----- Searching messages -----
// Scoped by MEMBERSHIP IN THE QUERY, not afterwards in JavaScript: the conversation ids come
// from "conversations I am a member of", so there is no way for the search to reach a message
// in a conversation the searcher isn't in, whatever they type.
//
// It is a regex search (`containsText` escapes anything regex-ish in the text first), which
// means it matches substrings and has no stemming, ranking or highlighting — "run" will not
// find "running". That is a documented limitation: a MongoDB text index would bring stemming
// and scores, and is the next step if the history ever grows past what this handles.
export async function searchMessages(actor, { search, conversationId, limit = 20 } = {}) {
  const text = String(search ?? '').trim()
  if (text.length < 2) throw new HttpError(400, 'Type at least two characters', { errors: { search: 'Type at least two characters' } })

  let conversationIds
  if (conversationId) {
    const conversation = await loadConversationFor(actor, conversationId) // throws 404 if not a member
    conversationIds = [conversation._id]
  } else {
    const mine = await Conversation.find({ 'members.user': actor._id }).select('_id')
    conversationIds = mine.map((conversation) => conversation._id)
  }
  if (conversationIds.length === 0) return { items: [] }

  const messages = await Message.find({
    conversation: { $in: conversationIds },
    deletedAt: null,
    kind: 'text',
    text: containsText(text),
  })
    .sort({ createdAt: -1 })
    .limit(limit)

  return { items: messages.map((message) => message.toJSON()) }
}
