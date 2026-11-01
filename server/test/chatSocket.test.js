import { describe, it, before, after, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import request from 'supertest'
import { io as ioClient } from 'socket.io-client'
import { app, openTestDB, clearTestDB, closeTestDB, createUser, loginAs, cookieFrom, PASSWORD } from './helpers.js'
import { initRealtime } from '../src/realtime/index.js'
import { resetPresence } from '../src/realtime/presence.js'

// The chat's LIVE half (realtime/index.js).
//
// These tests run a real HTTP server with a real Socket.IO server on it and connect real
// clients to it, because the things worth testing here can't be seen any other way: that a
// message reaches the right browsers, and — the important half — that it reaches no others.

let server
let io
let port

before(async () => {
  await openTestDB()
  // Port 0 = "any free port", so the tests never clash with a dev server on 5000
  server = app.listen(0)
  io = initRealtime(server)
  port = server.address().port
})

beforeEach(async () => {
  await clearTestDB()
  resetPresence()
})

after(async () => {
  io.close()
  server.close()
  await closeTestDB()
})

// ----- Tools -----

// The access-token cookie for one user, which is all a socket handshake needs. Exactly the
// same cookie the browser sends, obtained the same way: by logging in.
async function accessCookieFor(user) {
  const res = await request(app).post('/api/auth/login').send({ email: user.email, password: PASSWORD }).expect(200)
  return cookieFrom(res, 'access_token')
}

const openSockets = []

// A connected client, or a rejection if the handshake is refused
function connect(cookie) {
  const socket = ioClient(`http://127.0.0.1:${port}`, {
    transports: ['websocket'],
    // Node's client lets us set headers by hand; a browser sends the cookie by itself
    extraHeaders: cookie ? { Cookie: cookie } : {},
    reconnection: false,
  })
  openSockets.push(socket)

  return new Promise((resolve, reject) => {
    socket.once('connect', () => resolve(socket))
    socket.once('connect_error', (error) => reject(error))
  })
}

async function socketFor(user) {
  return connect(await accessCookieFor(user))
}

// Wait for one event, or give up. The timeout is the test: "nothing arrived" is a result.
function waitFor(socket, event, ms = 1500) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      socket.off(event, onEvent)
      reject(new Error(`timed out waiting for "${event}"`))
    }, ms)
    function onEvent(payload) {
      clearTimeout(timer)
      socket.off(event, onEvent)
      resolve(payload)
    }
    socket.on(event, onEvent)
  })
}

// Like waitFor, but for one event among several of the same name — a presence event about
// Ella rather than the one the server sends about you when you connect.
function waitForMatching(socket, event, matches, ms = 1500) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      socket.off(event, onEvent)
      reject(new Error(`timed out waiting for a matching "${event}"`))
    }, ms)
    function onEvent(payload) {
      if (!matches(payload)) return
      clearTimeout(timer)
      socket.off(event, onEvent)
      resolve(payload)
    }
    socket.on(event, onEvent)
  })
}

// The opposite: pass only if NOTHING arrives in the window
async function expectSilence(socket, event, ms = 700, matches = () => true) {
  let heard = null
  const listener = (payload) => {
    if (matches(payload)) heard = payload
  }
  socket.on(event, listener)
  await new Promise((resolve) => setTimeout(resolve, ms))
  socket.off(event, listener)
  assert.equal(heard, null, `expected no "${event}", but one arrived: ${JSON.stringify(heard)}`)
}

// Promise-wrapped emit: resolves with the server's acknowledgement
const emit = (socket, event, payload) => new Promise((resolve) => socket.emit(event, payload, resolve))

async function cleanupSockets() {
  for (const socket of openSockets.splice(0)) socket.disconnect()
  // A beat, so the server has processed the disconnects before the next test starts
  await new Promise((resolve) => setTimeout(resolve, 50))
}

// ----- The tests -----

describe('the handshake', () => {
  it('refuses a connection with no login cookie', async () => {
    await assert.rejects(() => connect(null), /session/i)
    await cleanupSockets()
  })

  it('refuses a made-up cookie', async () => {
    await assert.rejects(() => connect('access_token=not.a.real.token'), /session/i)
    await cleanupSockets()
  })

  it('refuses somebody who still has a temporary password', async () => {
    const newHire = await createUser({ mustChangePassword: true })
    // They can log in (that is how they get to the change-password page), but they have not
    // finished logging in, so the chat is not open to them yet.
    const cookie = await accessCookieFor(newHire)
    await assert.rejects(() => connect(cookie), /password/i)
    await cleanupSockets()
  })

  it('lets a real login in', async () => {
    const user = await createUser({ role: 'manager' })
    const socket = await socketFor(user)
    assert.equal(socket.connected, true)
    await cleanupSockets()
  })
})

describe('two people, one conversation', () => {
  it('a message sent by one arrives at the other, and is stored', async () => {
    const manager = await createUser({ name: 'Mia Manager', role: 'manager' })
    const employee = await createUser({ name: 'Ella Employee', role: 'employee' })

    const agent = await loginAs(manager)
    const conversation = (
      await agent.post('/api/chat/conversations/direct').send({ userId: String(employee._id) }).expect(201)
    ).body.conversation

    // Both connect AFTER the conversation exists, so both are put in its room on connect
    const mia = await socketFor(manager)
    const ella = await socketFor(employee)

    const arriving = waitFor(ella, 'message:new')
    const ack = await emit(mia, 'message:send', {
      conversationId: conversation.id,
      text: 'Can you cover the counter at 3?',
      clientId: 'c1',
    })

    // The acknowledgement comes back only once it is in the database
    assert.equal(ack.ok, true)
    assert.equal(ack.message.text, 'Can you cover the counter at 3?')
    assert.equal(ack.message.sender.name, 'Mia Manager')

    const event = await arriving
    assert.equal(event.conversationId, conversation.id)
    assert.equal(event.message.id, ack.message.id)

    // …and it really is stored: a plain HTTP read finds it
    const history = await agent.get(`/api/chat/conversations/${conversation.id}/messages`).expect(200)
    assert.equal(history.body.items.length, 1)
    assert.equal(history.body.items[0].id, ack.message.id)

    await cleanupSockets()
  })

  it('does not reach somebody who is not in the conversation', async () => {
    const manager = await createUser({ role: 'manager' })
    const employee = await createUser({ role: 'employee' })
    const outsider = await createUser({ name: 'Nosy Parker', role: 'admin' })

    const agent = await loginAs(manager)
    const conversation = (
      await agent.post('/api/chat/conversations/direct').send({ userId: String(employee._id) }).expect(201)
    ).body.conversation

    const mia = await socketFor(manager)
    const nosy = await socketFor(outsider)

    // Being an admin with a live socket is not membership. There is no "join" event to try,
    // either: the server is the only thing that ever puts a socket in a room.
    const silence = expectSilence(nosy, 'message:new')
    await emit(mia, 'message:send', { conversationId: conversation.id, text: 'between us', clientId: 'c2' })
    await silence

    // And sending into it is refused outright
    const refused = await emit(nosy, 'message:send', {
      conversationId: conversation.id,
      text: 'let me in',
      clientId: 'c3',
    })
    assert.equal(refused.ok, false)
    assert.match(refused.message, /not found/i)

    await cleanupSockets()
  })

  it('the same clientId twice is one message, acknowledged as a duplicate', async () => {
    const manager = await createUser({ role: 'manager' })
    const employee = await createUser({ role: 'employee' })
    const agent = await loginAs(manager)
    const conversation = (
      await agent.post('/api/chat/conversations/direct').send({ userId: String(employee._id) }).expect(201)
    ).body.conversation

    const mia = await socketFor(manager)
    const payload = { conversationId: conversation.id, text: 'Running late', clientId: 'tunnel-retry' }

    const first = await emit(mia, 'message:send', payload)
    const retry = await emit(mia, 'message:send', payload)

    assert.equal(first.ok, true)
    assert.equal(first.duplicate, false)
    assert.equal(retry.ok, true)
    assert.equal(retry.duplicate, true)
    assert.equal(retry.message.id, first.message.id)

    const history = await agent.get(`/api/chat/conversations/${conversation.id}/messages`).expect(200)
    assert.equal(history.body.items.length, 1)

    await cleanupSockets()
  })

  it('refuses an empty message and a wild conversation id', async () => {
    const manager = await createUser({ role: 'manager' })
    const mia = await socketFor(manager)

    const empty = await emit(mia, 'message:send', { conversationId: '0'.repeat(24), text: '   ' })
    assert.equal(empty.ok, false)

    const nowhere = await emit(mia, 'message:send', { conversationId: '0'.repeat(24), text: 'hello?' })
    assert.equal(nowhere.ok, false)
    assert.match(nowhere.message, /not found/i)

    await cleanupSockets()
  })
})

describe('typing', () => {
  it('is passed to the other person and then stops', async () => {
    const manager = await createUser({ name: 'Mia Manager', role: 'manager' })
    const employee = await createUser({ role: 'employee' })
    const agent = await loginAs(manager)
    const conversation = (
      await agent.post('/api/chat/conversations/direct').send({ userId: String(employee._id) }).expect(201)
    ).body.conversation

    const mia = await socketFor(manager)
    const ella = await socketFor(employee)

    const started = waitFor(ella, 'typing')
    mia.emit('typing:start', { conversationId: conversation.id })
    const startEvent = await started
    assert.equal(startEvent.typing, true)
    assert.equal(startEvent.name, 'Mia Manager')

    const stopped = waitFor(ella, 'typing')
    mia.emit('typing:stop', { conversationId: conversation.id })
    assert.equal((await stopped).typing, false)

    await cleanupSockets()
  })

  it('stops by itself when the sender sends the message', async () => {
    const manager = await createUser({ role: 'manager' })
    const employee = await createUser({ role: 'employee' })
    const agent = await loginAs(manager)
    const conversation = (
      await agent.post('/api/chat/conversations/direct').send({ userId: String(employee._id) }).expect(201)
    ).body.conversation

    const mia = await socketFor(manager)
    const ella = await socketFor(employee)

    mia.emit('typing:start', { conversationId: conversation.id })
    assert.equal((await waitFor(ella, 'typing')).typing, true)

    // Sending is itself the end of typing — the client doesn't have to remember to say so
    const stopped = waitFor(ella, 'typing')
    await emit(mia, 'message:send', { conversationId: conversation.id, text: 'there', clientId: 'c4' })
    assert.equal((await stopped).typing, false)

    await cleanupSockets()
  })

  it('is not passed on for a conversation the sender is not in', async () => {
    const manager = await createUser({ role: 'manager' })
    const employee = await createUser({ role: 'employee' })
    const outsider = await createUser({ role: 'admin' })
    const agent = await loginAs(manager)
    const conversation = (
      await agent.post('/api/chat/conversations/direct').send({ userId: String(employee._id) }).expect(201)
    ).body.conversation

    const ella = await socketFor(employee)
    const nosy = await socketFor(outsider)

    const silence = expectSilence(ella, 'typing')
    nosy.emit('typing:start', { conversationId: conversation.id })
    await silence

    await cleanupSockets()
  })
})

describe('losing access', () => {
  it('stops a removed member receiving the group’s messages immediately', async () => {
    const manager = await createUser({ name: 'Mia Manager', role: 'manager' })
    const employee = await createUser({ name: 'Ella Employee', role: 'employee' })

    const managerAgent = await loginAs(manager)
    const group = (
      await managerAgent
        .post('/api/chat/conversations/group')
        .send({ name: 'Sales team', memberIds: [String(employee._id)] })
        .expect(201)
    ).body.conversation

    const mia = await socketFor(manager)
    const ella = await socketFor(employee)

    // While she is in it, she hears everything
    const heard = waitFor(ella, 'message:new')
    await emit(mia, 'message:send', { conversationId: group.id, text: 'morning all', clientId: 'g1' })
    assert.equal((await heard).message.text, 'morning all')

    // Now she is removed — over HTTP, while her socket stays open the whole time
    const removal = waitFor(ella, 'conversation:removed')
    await managerAgent.delete(`/api/chat/conversations/${group.id}/members/${employee._id}`).expect(200)
    assert.equal((await removal).conversationId, group.id)

    // THE test. Her socket is still connected, and was in the room a moment ago. The next
    // message must not reach it — waiting for her to reload the page would be a privacy bug.
    const silence = expectSilence(ella, 'message:new')
    await emit(mia, 'message:send', { conversationId: group.id, text: 'she should not see this', clientId: 'g2' })
    await silence

    await cleanupSockets()
  })

  it('puts a new member in the room as they are added', async () => {
    const manager = await createUser({ role: 'manager' })
    const employee = await createUser({ role: 'employee' })
    const newcomer = await createUser({ name: 'Nina New', role: 'employee' })

    const managerAgent = await loginAs(manager)
    const group = (
      await managerAgent
        .post('/api/chat/conversations/group')
        .send({ name: 'Sales team', memberIds: [String(employee._id)] })
        .expect(201)
    ).body.conversation

    const mia = await socketFor(manager)
    // Nina connects BEFORE she is a member, which is the hard case: her socket has to be
    // moved into the room by the server when the membership changes.
    const nina = await socketFor(newcomer)

    const invited = waitFor(nina, 'conversation:created')
    await managerAgent
      .post(`/api/chat/conversations/${group.id}/members`)
      .send({ userIds: [String(newcomer._id)] })
      .expect(201)
    assert.equal((await invited).conversationId, group.id)

    const heard = waitFor(nina, 'message:new')
    await emit(mia, 'message:send', { conversationId: group.id, text: 'welcome Nina', clientId: 'g3' })
    assert.equal((await heard).message.text, 'welcome Nina')

    await cleanupSockets()
  })
})

describe('read receipts and presence', () => {
  it('tells the other participant when somebody catches up', async () => {
    const manager = await createUser({ role: 'manager' })
    const employee = await createUser({ role: 'employee' })
    const agent = await loginAs(manager)
    const conversation = (
      await agent.post('/api/chat/conversations/direct').send({ userId: String(employee._id) }).expect(201)
    ).body.conversation

    const mia = await socketFor(manager)
    const ella = await socketFor(employee)

    await emit(mia, 'message:send', { conversationId: conversation.id, text: 'have you got a minute?', clientId: 'r1' })

    const seen = waitFor(mia, 'conversation:read')
    const ack = await emit(ella, 'conversation:read', { conversationId: conversation.id })
    assert.equal(ack.ok, true)

    const event = await seen
    assert.equal(event.userId, String(employee._id))

    // And her unread count really is cleared in the database
    const theirs = await loginAs(employee)
    const list = await theirs.get('/api/chat/conversations').expect(200)
    assert.equal(list.body.items[0].unreadCount, 0)

    await cleanupSockets()
  })

  it('counts two tabs as one person: closing one keeps them online', async () => {
    const manager = await createUser({ role: 'manager' })
    const employee = await createUser({ role: 'employee' })
    const agent = await loginAs(manager)
    await agent.post('/api/chat/conversations/direct').send({ userId: String(employee._id) }).expect(201)

    // Every presence check below is about ELLA. Mia's own connection announces Mia, and
    // watching for "any presence event" would keep catching that instead.
    const aboutElla = (payload) => payload.userId === String(employee._id)

    const mia = await socketFor(manager)

    // Her first connection IS news, and it has to be waited for — otherwise it lands in the
    // middle of the silence check below and fails it for the wrong reason.
    const online = waitForMatching(mia, 'presence:changed', aboutElla)
    const ellaLaptop = await socketFor(employee)
    assert.equal((await online).online, true)

    // Her second connection is not news: she was already here. Nothing should arrive.
    const quietArrival = expectSilence(mia, 'presence:changed', 400, aboutElla)
    const ellaPhone = await socketFor(employee)
    await quietArrival

    // Her laptop goes to sleep. She is still online on her phone, so again nothing should be
    // announced — "a socket closed" is not "this person left".
    const silence = expectSilence(mia, 'presence:changed', 700, aboutElla)
    ellaLaptop.disconnect()
    await silence

    // Her last connection going is the one that counts
    const offline = waitForMatching(mia, 'presence:changed', aboutElla)
    ellaPhone.disconnect()
    assert.equal((await offline).online, false)

    await cleanupSockets()
  })
})
