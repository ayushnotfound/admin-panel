import { Server } from 'socket.io'
import { z } from 'zod'
import Conversation from '../models/Conversation.js'
import User from '../models/User.js'
import { ACCESS_COOKIE, readAccessToken } from '../utils/tokens.js'
import * as chat from '../services/chatService.js'
import { addSocket, removeSocket, isOnline, onlineUserIds } from './presence.js'

// ===== The live half of the app =====
//
// Everything that has to arrive *now* goes through here: new messages, typing, presence,
// read receipts, membership changes. Everything that is a question with an answer (list my
// conversations, load older messages, create a group) stays on the REST API, because a
// request with one answer is what HTTP is for and it is far easier to debug.
//
// What this file does NOT contain is rules. Every handler below loads the actor, hands over
// to services/chatService.js, and then decides who to tell. The rules live in one place so
// that the socket door and the REST door can't drift apart.

// ----- Rooms -----
// Two kinds, and the server is the only thing that ever joins anybody to one:
//   conv:<id> — everybody in one conversation. Messages and typing go here.
//   user:<id> — one person's own sockets, however many tabs they have. "You were added to a
//               group", "your unread count changed" — things about them rather than about a
//               conversation they are already in.
const conversationRoom = (conversationId) => `conv:${conversationId}`
const userRoom = (userId) => `user:${userId}`

// ----- The event contract -----
// Every payload a browser sends is parsed by one of these before anything touches the
// database. A socket event is an HTTP request with a different hat on: it needs exactly the
// same suspicion, which is why these mirror the zod schemas the REST routes use.
const conversationIdPayload = z.object({ conversationId: z.string().trim().min(1).max(64) })

const sendPayload = z.object({
  conversationId: z.string().trim().min(1).max(64),
  text: z.string().trim().min(1).max(4000),
  // The browser's own id for this message, so a retry after a dropped connection can't
  // create a second copy (see models/Message.js).
  clientId: z.string().trim().min(1).max(64).optional(),
  replyTo: z.string().trim().min(1).max(64).nullish(),
})

// ----- Rate limit -----
// A simple leaky bucket per socket: at most this many messages in a window. It is not about
// malice so much as a loop in somebody's console, or a stuck "send" key, filling the
// database as fast as the network allows.
const SEND_LIMIT = 20
const SEND_WINDOW_MS = 10_000

// How long a typing indicator lives if the person just stops (they closed the tab mid-word).
// The client re-sends while typing, so this only has to outlive one keystroke gap.
const TYPING_TIMEOUT_MS = 6000

// The user document is re-read from the database if the copy on the socket is older than
// this. REST does it on every single request; a socket can live for hours, so the copy on it
// has to go stale on purpose — otherwise somebody deactivated at 10am would still be chatting
// at noon. Half a minute is the window in which a deactivation takes effect here.
const USER_MAX_AGE_MS = 30_000

// A single cookie out of a Cookie header. Written by hand rather than reaching for a package:
// Socket.IO hands us the raw header, and this is the whole job.
function cookieFromHeader(header, name) {
  if (!header) return null
  for (const part of header.split(';')) {
    const [key, ...rest] = part.trim().split('=')
    if (key === name) return decodeURIComponent(rest.join('='))
  }
  return null
}

let io = null

export const getIo = () => io

// ===== Starting up =====
// Called by server.js with the HTTP server, so the sockets share the port, the origin and
// therefore the cookies. Nothing about CORS has to be configured because there is no cross
// origin: in development Vite proxies /socket.io through to here, and in production Express
// serves the built client itself.
export function initRealtime(httpServer) {
  io = new Server(httpServer, {
    // Belt and braces: same-origin only. Even if a stray `cors` config appeared, an
    // httpOnly SameSite=Strict cookie would not be sent cross-site anyway.
    cors: { origin: false },
    // Give a flaky connection a little room before the server forgets it
    pingTimeout: 20_000,
    // 1 MB. Messages are capped at 4,000 characters, so anything near this is not a message.
    maxHttpBufferSize: 1e6,
  })

  // ----- The handshake: who is this? -----
  // The ONE place identity is decided. It reads the same httpOnly access-token cookie the
  // REST API uses, checks the signature, and loads the user from the database. Nothing the
  // browser can set — no id, no role, no "I am an admin" in the auth payload — is looked at.
  io.use(async (socket, next) => {
    try {
      const token = cookieFromHeader(socket.handshake.headers.cookie, ACCESS_COOKIE)
      const payload = readAccessToken(token)
      if (!payload) return next(sessionError('Your session has expired'))

      const user = await User.findById(payload.sub)
      if (!user || !user.isActive) return next(sessionError('Your session has ended'))
      // Somebody who still has a temporary password hasn't finished logging in
      if (user.mustChangePassword) return next(sessionError('Please choose a new password first'))

      socket.data.user = user
      socket.data.userLoadedAt = Date.now()
      socket.data.sendTimes = []
      socket.data.typingTimers = new Map()
      next()
    } catch (error) {
      console.error('Socket handshake failed:', error.message)
      next(new Error('Could not start a live connection'))
    }
  })

  io.on('connection', onConnection)

  return io
}

// A connection error the client can recognise: it answers by renewing its login and trying
// again, instead of retrying the same expired cookie for ever.
function sessionError(message) {
  const error = new Error(message)
  error.data = { code: 'SESSION_EXPIRED' }
  return error
}

// Re-read the actor if our copy has gone stale, so a change of role or a deactivation
// catches up with a long-lived connection (see USER_MAX_AGE_MS).
async function actorFor(socket) {
  if (Date.now() - socket.data.userLoadedAt < USER_MAX_AGE_MS) return socket.data.user

  const fresh = await User.findById(socket.data.user._id)
  if (!fresh || !fresh.isActive || fresh.mustChangePassword) {
    socket.emit('session:ended')
    socket.disconnect(true)
    return null
  }
  socket.data.user = fresh
  socket.data.userLoadedAt = Date.now()
  return fresh
}

// Every handler is wrapped in this. Three jobs: re-check the actor, turn an HttpError into an
// acknowledgement the browser can show, and make sure a thrown error can never take the
// whole server down with it (an unhandled rejection in Node does exactly that).
function handler(socket, fn) {
  return async (raw, ack) => {
    const reply = typeof ack === 'function' ? ack : () => {}
    try {
      const actor = await actorFor(socket)
      if (!actor) return reply({ ok: false, message: 'Your session has ended' })
      await fn(actor, raw, reply)
    } catch (error) {
      // An HttpError carries a status and a message meant for people; anything else is a bug,
      // which is logged here and NOT sent on (it could name a collection or a file path).
      if (error.status) return reply({ ok: false, message: error.message, errors: error.errors })
      console.error('Socket error:', error)
      reply({ ok: false, message: 'Something went wrong' })
    }
  }
}

// ===== A connection =====
//
// This function is deliberately NOT async, and every `socket.on(...)` below runs before the
// first `await` anywhere near it. That ordering is load-bearing.
//
// A browser considers itself connected the moment the handshake succeeds, and a chat window
// that has just opened sends its first message immediately. If this function awaited the
// database first — to look up which rooms to join — the listeners would not exist yet when
// that message arrived, Socket.IO would drop it (there is no queue for an event nobody is
// listening for), and the sender would watch "sending…" for ever with no acknowledgement and
// no error. Registering the handlers first, and doing the slow part afterwards, is what
// stops that.
function onConnection(socket) {
  const user = socket.data.user
  const userId = String(user._id)

  // ===== Sending a message =====
  socket.on(
    'message:send',
    handler(socket, async (actor, raw, reply) => {
      const parsed = sendPayload.safeParse(raw)
      if (!parsed.success) return reply({ ok: false, message: 'That message could not be sent' })
      const { conversationId, text, clientId, replyTo } = parsed.data

      if (!withinRateLimit(socket)) {
        return reply({ ok: false, message: "That's a lot of messages at once — give it a second" })
      }

      // Membership is checked here, every time, rather than trusted from room membership.
      // Being in a room is a consequence of access, never the proof of it.
      const conversation = await chat.loadConversationFor(actor, conversationId)
      const { message, duplicate } = await chat.sendMessage(actor, conversation, { text, clientId, replyTo })

      const body = message.toJSON()

      // The acknowledgement goes back only after the database has it. The sender's "sending…"
      // tick becomes "sent" because it IS saved — not because a socket was connected.
      reply({ ok: true, message: body, duplicate })

      // A retry of something already stored is not news for anybody else.
      if (duplicate) return

      // Everybody in the conversation, including the sender's own other tabs.
      io.to(conversationRoom(conversation._id)).emit('message:new', { conversationId, message: body })

      // And a nudge to each member's own room, so a conversation list that isn't open on
      // this conversation can move it to the top and raise its unread badge.
      for (const memberId of chat.memberIdsOf(conversation)) {
        io.to(userRoom(memberId)).emit('conversation:touched', {
          conversationId,
          lastMessage: { id: body.id, text: body.text, senderName: body.sender?.name ?? '', at: body.createdAt },
          // Only the people who didn't send it have something new to read
          unreadDelta: memberId === String(actor._id) ? 0 : 1,
        })
      }

      stopTyping(socket, actor, conversationId)
    }),
  )

  // ===== Typing =====
  // Nothing is stored and nothing is acknowledged: a typing indicator that arrives late is
  // worthless, so it is fire-and-forget by design.
  socket.on(
    'typing:start',
    handler(socket, async (actor, raw) => {
      const parsed = conversationIdPayload.safeParse(raw)
      if (!parsed.success) return
      const { conversationId } = parsed.data

      // Even a typing indicator is only broadcast after membership is checked — otherwise
      // "X is typing" would be a way to ping a conversation you have no business in.
      const conversation = await chat.loadConversationFor(actor, conversationId)

      socket.to(conversationRoom(conversation._id)).emit('typing', {
        conversationId,
        userId: String(actor._id),
        name: actor.name,
        typing: true,
      })

      // The safety net: if the person shuts the laptop mid-sentence, no "stop" ever arrives,
      // so the server sends one for them. The timer is reset by each new keystroke event.
      const timers = socket.data.typingTimers
      clearTimeout(timers.get(conversationId))
      timers.set(
        conversationId,
        setTimeout(() => stopTyping(socket, actor, conversationId), TYPING_TIMEOUT_MS),
      )
    }),
  )

  socket.on(
    'typing:stop',
    handler(socket, async (actor, raw) => {
      const parsed = conversationIdPayload.safeParse(raw)
      if (parsed.success) stopTyping(socket, actor, parsed.data.conversationId)
    }),
  )

  // ===== "I have read this conversation" =====
  socket.on(
    'conversation:read',
    handler(socket, async (actor, raw, reply) => {
      const parsed = conversationIdPayload.safeParse(raw)
      if (!parsed.success) return reply({ ok: false, message: 'Unknown conversation' })

      const conversation = await chat.loadConversationFor(actor, parsed.data.conversationId)
      const at = await chat.markRead(actor, conversation)

      reply({ ok: true, at })
      // The reader's other tabs, so the badge clears everywhere at once…
      io.to(userRoom(String(actor._id))).emit('conversation:read', {
        conversationId: parsed.data.conversationId,
        userId: String(actor._id),
        at,
      })
      // …and the rest of the conversation, which is what turns a sender's "sent" into "read".
      // Only the people in the conversation are told, and only that this person has caught
      // up — never anybody else's read state.
      socket.to(conversationRoom(conversation._id)).emit('conversation:read', {
        conversationId: parsed.data.conversationId,
        userId: String(actor._id),
        at,
      })
    }),
  )

  // ===== Going away =====
  socket.on('disconnect', () => {
    for (const timer of socket.data.typingTimers.values()) clearTimeout(timer)
    socket.data.typingTimers.clear()

    // Only really offline once the LAST tab has gone (see realtime/presence.js)
    if (removeSocket(userId, socket.id)) announcePresence(userId, false)
  })

  // ----- Now the slow part: which rooms is this person in? -----
  // Deliberately last, and deliberately not awaited by anything above it (see the note at
  // the top of this function). `.catch` rather than a bare call, because an unhandled
  // rejection in Node takes the whole server down with it.
  joinOwnRooms(socket, user).catch((error) => {
    console.error('Could not set up a chat connection:', error.message)
    socket.emit('chat:error', { message: 'Could not load your conversations' })
  })
}

// ----- Joining rooms is the server's job -----
// The client never asks to join anything. It is put into its own room, and into the room of
// every conversation it is genuinely a member of, read from the database here and now. That
// is what makes "an unauthorised user cannot join a private room" true by construction:
// there is no event to ask with.
async function joinOwnRooms(socket, user) {
  const userId = String(user._id)

  socket.join(userRoom(userId))
  const mine = await Conversation.find({ 'members.user': user._id }).select('_id')
  for (const conversation of mine) socket.join(conversationRoom(conversation._id))

  // ----- Presence -----
  const cameOnline = addSocket(userId, socket.id)
  if (cameOnline) await announcePresence(userId, true)

  // A snapshot for the tab that just connected, so it doesn't have to wait for other people
  // to come and go before it knows who is about. Sent after the rooms are joined, so the
  // client has its conversations before it has opinions about who is in them.
  socket.emit('presence:sync', { online: onlineUserIds() })
}

// Tell the people who share a conversation with this person — not the whole shop. Presence
// is information about a colleague, and the people entitled to it are the ones they talk to.
async function announcePresence(userId, online) {
  try {
    const mine = await Conversation.find({ 'members.user': userId }).select('_id')
    const payload = { userId: String(userId), online }
    for (const conversation of mine) {
      io.to(conversationRoom(conversation._id)).emit('presence:changed', payload)
    }
  } catch (error) {
    console.error('Could not announce presence:', error.message)
  }
}

function stopTyping(socket, actor, conversationId) {
  const timers = socket.data.typingTimers
  clearTimeout(timers.get(conversationId))
  timers.delete(conversationId)

  socket.to(conversationRoom(conversationId)).emit('typing', {
    conversationId,
    userId: String(actor._id),
    name: actor.name,
    typing: false,
  })
}

// The leaky bucket described at the top of the file
function withinRateLimit(socket) {
  const now = Date.now()
  const times = socket.data.sendTimes.filter((time) => now - time < SEND_WINDOW_MS)
  times.push(now)
  socket.data.sendTimes = times
  return times.length <= SEND_LIMIT
}

// ===== What the REST side needs from the live side =====
// A group's membership changes over HTTP, but the people affected have to find out about it
// now — and, more importantly, somebody removed from a group has to STOP receiving its
// messages immediately. A socket already in the room would otherwise keep getting them until
// they next reloaded the page, which is a privacy bug, not a cosmetic one.
//
// `socketsJoin` / `socketsLeave` are how the server moves other people's sockets between
// rooms: the client is never asked and never consulted.
export function joinConversation(userId, conversationId) {
  io?.in(userRoom(String(userId))).socketsJoin(conversationRoom(conversationId))
}

export function leaveConversation(userId, conversationId) {
  io?.in(userRoom(String(userId))).socketsLeave(conversationRoom(conversationId))
}

// "Here is a conversation you are now part of" — sent to one person's own room, because they
// are not in the conversation's room until they are put there.
export function emitToUser(userId, event, payload) {
  io?.to(userRoom(String(userId))).emit(event, payload)
}

export function emitToConversation(conversationId, event, payload) {
  io?.to(conversationRoom(conversationId)).emit(event, payload)
}

// Used by the REST layer to decorate a conversation's members with who is about
export { isOnline }
