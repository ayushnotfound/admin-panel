import { describe, it, before, after, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import request from 'supertest'
import { app, openTestDB, clearTestDB, closeTestDB, createUser, loginAs } from './helpers.js'
import Conversation from '../src/models/Conversation.js'
import Message from '../src/models/Message.js'

// The chat's REST half (API.md, section 16).
//
// Most of these tests are about one question: can somebody reach a conversation they are not
// in? Every answer should be 404 — not 403, because "you may not see this" still confirms it
// exists, and with a direct conversation that is itself a leak (who talks to whom).

before(openTestDB)
beforeEach(clearTestDB)
after(closeTestDB)

// Three people who turn up in nearly every test
async function cast() {
  const admin = await createUser({ name: 'Ava Admin', role: 'admin' })
  const manager = await createUser({ name: 'Mia Manager', role: 'manager' })
  const employee = await createUser({ name: 'Ella Employee', role: 'employee' })
  return { admin, manager, employee }
}

// A direct conversation between two people, started by the first
async function directBetween(a, b) {
  const agent = await loginAs(a)
  const res = await agent.post('/api/chat/conversations/direct').send({ userId: String(b._id) }).expect(201)
  return { agent, conversation: res.body.conversation }
}

describe('starting a direct conversation', () => {
  it('creates one, and never a second for the same two people', async () => {
    const { manager, employee } = await cast()
    const agent = await loginAs(manager)

    const first = await agent.post('/api/chat/conversations/direct').send({ userId: String(employee._id) }).expect(201)
    assert.equal(first.body.isNew, true)
    assert.equal(first.body.conversation.kind, 'direct')
    // A direct chat is titled with the OTHER person's name, from the asker's point of view
    assert.equal(first.body.conversation.title, 'Ella Employee')

    // Pressing "Message" again is not a second conversation
    const second = await agent.post('/api/chat/conversations/direct').send({ userId: String(employee._id) }).expect(200)
    assert.equal(second.body.isNew, false)
    assert.equal(second.body.conversation.id, first.body.conversation.id)

    // …and the other person starting it from their side finds the same one
    const theirAgent = await loginAs(employee)
    const theirs = await theirAgent.post('/api/chat/conversations/direct').send({ userId: String(manager._id) }).expect(200)
    assert.equal(theirs.body.conversation.id, first.body.conversation.id)
    assert.equal(theirs.body.conversation.title, 'Mia Manager')

    assert.equal(await Conversation.countDocuments({ kind: 'direct' }), 1)
  })

  it('refuses a chat with yourself, and with somebody deactivated', async () => {
    const { manager } = await cast()
    const gone = await createUser({ isActive: false })
    const agent = await loginAs(manager)

    await agent.post('/api/chat/conversations/direct').send({ userId: String(manager._id) }).expect(403)
    await agent.post('/api/chat/conversations/direct').send({ userId: String(gone._id) }).expect(403)
  })
})

describe('reading a conversation you are not in', () => {
  it('is a 404 at every door', async () => {
    const { manager, employee, admin } = await cast()
    const { conversation } = await directBetween(manager, employee)

    // The admin is not in this conversation. Being an admin is not a key to other people's
    // private messages — see canManageGroup/deleteMessage in chatService.js.
    const outsider = await loginAs(admin)
    await outsider.get(`/api/chat/conversations/${conversation.id}`).expect(404)
    await outsider.get(`/api/chat/conversations/${conversation.id}/messages`).expect(404)
    await outsider.post(`/api/chat/conversations/${conversation.id}/messages`).send({ text: 'hello?' }).expect(404)
    await outsider.post(`/api/chat/conversations/${conversation.id}/read`).expect(404)
    await outsider.patch(`/api/chat/conversations/${conversation.id}`).send({ name: 'Mine now' }).expect(404)
  })

  it('does not list it', async () => {
    const { manager, employee, admin } = await cast()
    await directBetween(manager, employee)

    const outsider = await loginAs(admin)
    const res = await outsider.get('/api/chat/conversations').expect(200)
    assert.deepEqual(res.body.items, [])
  })
})

describe('messages', () => {
  it('are stored, and come back after a reload', async () => {
    const { manager, employee } = await cast()
    const { agent, conversation } = await directBetween(manager, employee)

    const sent = await agent
      .post(`/api/chat/conversations/${conversation.id}/messages`)
      .send({ text: 'Can you cover the counter at 3?' })
      .expect(201)
    assert.equal(sent.body.message.text, 'Can you cover the counter at 3?')
    assert.equal(sent.body.message.sender.name, 'Mia Manager')

    // A brand-new login (what a page refresh amounts to) sees the same message
    const fresh = await loginAs(employee)
    const history = await fresh.get(`/api/chat/conversations/${conversation.id}/messages`).expect(200)
    assert.equal(history.body.items.length, 1)
    assert.equal(history.body.items[0].text, 'Can you cover the counter at 3?')
  })

  it('never trust the sender in the payload', async () => {
    const { manager, employee } = await cast()
    const { agent, conversation } = await directBetween(manager, employee)

    // A crafted body that tries to put words in somebody else's mouth. zod drops unknown
    // keys, and the sender comes from the logged-in user — so this is just a message.
    const res = await agent
      .post(`/api/chat/conversations/${conversation.id}/messages`)
      .send({ text: 'not me', sender: { id: String(employee._id), name: 'Ella Employee' } })
      .expect(201)

    assert.equal(res.body.message.sender.name, 'Mia Manager')
    assert.equal(String(res.body.message.sender.id), String(manager._id))
  })

  it('sending the same clientId twice stores one message', async () => {
    const { manager, employee } = await cast()
    const { agent, conversation } = await directBetween(manager, employee)
    const clientId = 'retry-after-a-tunnel'

    const first = await agent
      .post(`/api/chat/conversations/${conversation.id}/messages`)
      .send({ text: 'Running late', clientId })
      .expect(201)
    // The retry answers 200 with the message that was already stored, not 201 with a new one
    const retry = await agent
      .post(`/api/chat/conversations/${conversation.id}/messages`)
      .send({ text: 'Running late', clientId })
      .expect(200)

    assert.equal(retry.body.duplicate, true)
    assert.equal(retry.body.message.id, first.body.message.id)
    assert.equal(await Message.countDocuments({ conversation: conversation.id }), 1)
  })

  it('come back a page at a time, oldest-first within the page', async () => {
    const { manager, employee } = await cast()
    const { agent, conversation } = await directBetween(manager, employee)

    for (let i = 1; i <= 5; i += 1) {
      await agent.post(`/api/chat/conversations/${conversation.id}/messages`).send({ text: `message ${i}` }).expect(201)
    }

    const page = await agent.get(`/api/chat/conversations/${conversation.id}/messages?limit=2`).expect(200)
    assert.deepEqual(
      page.body.items.map((message) => message.text),
      ['message 4', 'message 5'],
    )
    assert.equal(page.body.hasMore, true)

    // Scrolling up: everything above the oldest one we have
    const older = await agent
      .get(`/api/chat/conversations/${conversation.id}/messages?limit=2&before=${page.body.nextBefore}`)
      .expect(200)
    assert.deepEqual(
      older.body.items.map((message) => message.text),
      ['message 2', 'message 3'],
    )
    assert.equal(older.body.hasMore, true)
  })

  it('can be edited and deleted by the person who wrote them, and nobody else', async () => {
    const { manager, employee } = await cast()
    const { agent, conversation } = await directBetween(manager, employee)
    const sent = await agent
      .post(`/api/chat/conversations/${conversation.id}/messages`)
      .send({ text: 'first draft' })
      .expect(201)
    const messageId = sent.body.message.id

    const theirs = await loginAs(employee)
    // In the same conversation, but not their words
    await theirs.patch(`/api/chat/messages/${messageId}`).send({ text: 'rewritten' }).expect(403)
    await theirs.delete(`/api/chat/messages/${messageId}`).expect(403)

    const edited = await agent.patch(`/api/chat/messages/${messageId}`).send({ text: 'second draft' }).expect(200)
    assert.equal(edited.body.message.text, 'second draft')
    assert.ok(edited.body.message.editedAt, 'is marked as edited')
    assert.equal(edited.body.message.createdAt, sent.body.message.createdAt, 'keeps its original time')

    const deleted = await agent.delete(`/api/chat/messages/${messageId}`).expect(200)
    assert.equal(deleted.body.message.text, '', 'the text is gone')
    assert.ok(deleted.body.message.deletedAt, 'but the message is still there as a placeholder')
  })

  it('an admin may take down a message in a group they are in — and nowhere else', async () => {
    const { admin, manager, employee } = await cast()

    // A group the admin is in
    const managerAgent = await loginAs(manager)
    const group = (
      await managerAgent
        .post('/api/chat/conversations/group')
        .send({ name: 'Shop floor', memberIds: [String(admin._id), String(employee._id)] })
        .expect(201)
    ).body.conversation
    const theirMessage = (
      await managerAgent.post(`/api/chat/conversations/${group.id}/messages`).send({ text: 'oops' }).expect(201)
    ).body.message

    const adminAgent = await loginAs(admin)
    const taken = await adminAgent.delete(`/api/chat/messages/${theirMessage.id}`).expect(200)
    assert.ok(taken.body.message.deletedAt)
    // Moderation is deletion ONLY: an admin may take a message down, but may not rewrite
    // what somebody said — that is a 403 on the ownership check, before anything else.
    await adminAgent.patch(`/api/chat/messages/${theirMessage.id}`).send({ text: 'ha' }).expect(403)

    // …but a private conversation the admin is NOT in stays shut, moderation or not
    const { conversation: privateChat, agent } = await directBetween(manager, employee)
    const privateMessage = (
      await agent.post(`/api/chat/conversations/${privateChat.id}/messages`).send({ text: 'between us' }).expect(201)
    ).body.message
    await adminAgent.delete(`/api/chat/messages/${privateMessage.id}`).expect(404)
  })
})

describe('unread counts', () => {
  it('rise for the other person and clear when they open it', async () => {
    const { manager, employee } = await cast()
    const { agent, conversation } = await directBetween(manager, employee)

    await agent.post(`/api/chat/conversations/${conversation.id}/messages`).send({ text: 'one' }).expect(201)
    await agent.post(`/api/chat/conversations/${conversation.id}/messages`).send({ text: 'two' }).expect(201)

    // The sender has nothing to catch up on
    const mine = await agent.get('/api/chat/conversations').expect(200)
    assert.equal(mine.body.items[0].unreadCount, 0)
    assert.equal(mine.body.items[0].lastMessage.text, 'two')

    const theirs = await loginAs(employee)
    const before = await theirs.get('/api/chat/conversations').expect(200)
    assert.equal(before.body.items[0].unreadCount, 2)

    await theirs.post(`/api/chat/conversations/${conversation.id}/read`).expect(200)
    const after = await theirs.get('/api/chat/conversations').expect(200)
    assert.equal(after.body.items[0].unreadCount, 0)
  })

  it("are never shown to anybody but their owner", async () => {
    const { manager, employee } = await cast()
    const { agent, conversation } = await directBetween(manager, employee)
    await agent.post(`/api/chat/conversations/${conversation.id}/messages`).send({ text: 'unread by you' }).expect(201)

    // The sender can see the member list, but not how much of it the other person has read
    const res = await agent.get(`/api/chat/conversations/${conversation.id}`).expect(200)
    for (const member of res.body.conversation.members) {
      assert.equal('unreadCount' in member, false, 'a member entry carries no unread count')
    }
  })
})

describe('groups', () => {
  it('can be created by a manager, but not by an employee', async () => {
    const { manager, employee } = await cast()
    const other = await createUser({ name: 'Sam Stock', role: 'employee' })

    const employeeAgent = await loginAs(employee)
    await employeeAgent
      .post('/api/chat/conversations/group')
      .send({ name: 'Nope', memberIds: [String(manager._id)] })
      .expect(403)

    const managerAgent = await loginAs(manager)
    const res = await managerAgent
      .post('/api/chat/conversations/group')
      .send({ name: 'Sales team', description: 'Daily stuff', memberIds: [String(employee._id), String(other._id)] })
      .expect(201)

    assert.equal(res.body.conversation.kind, 'group')
    assert.equal(res.body.conversation.title, 'Sales team')
    assert.equal(res.body.conversation.members.length, 3)
    assert.equal(res.body.conversation.myRole, 'owner')
    assert.equal(res.body.conversation.canManage, true)
  })

  it('let the owner add and remove people, and nobody else', async () => {
    const { manager, employee } = await cast()
    const outsiderToBe = await createUser({ name: 'Nina New', role: 'employee' })

    const managerAgent = await loginAs(manager)
    const group = (
      await managerAgent
        .post('/api/chat/conversations/group')
        .send({ name: 'Sales team', memberIds: [String(employee._id)] })
        .expect(201)
    ).body.conversation

    // A plain member may not change the membership…
    const employeeAgent = await loginAs(employee)
    await employeeAgent
      .post(`/api/chat/conversations/${group.id}/members`)
      .send({ userIds: [String(outsiderToBe._id)] })
      .expect(403)

    // …the owner may
    const added = await managerAgent
      .post(`/api/chat/conversations/${group.id}/members`)
      .send({ userIds: [String(outsiderToBe._id)] })
      .expect(201)
    assert.equal(added.body.conversation.members.length, 3)

    // The new member can now read it — and the removed one cannot
    const ninaAgent = await loginAs(outsiderToBe)
    await ninaAgent.get(`/api/chat/conversations/${group.id}`).expect(200)

    await managerAgent.delete(`/api/chat/conversations/${group.id}/members/${outsiderToBe._id}`).expect(200)
    await ninaAgent.get(`/api/chat/conversations/${group.id}`).expect(404)
    await ninaAgent.post(`/api/chat/conversations/${group.id}/messages`).send({ text: 'still here?' }).expect(404)
  })

  it('let a member show themselves out, but not the last owner', async () => {
    const { manager, employee } = await cast()
    const managerAgent = await loginAs(manager)
    const group = (
      await managerAgent
        .post('/api/chat/conversations/group')
        .send({ name: 'Sales team', memberIds: [String(employee._id)] })
        .expect(201)
    ).body.conversation

    // The only owner can't walk out and leave a group nobody can run
    await managerAgent.delete(`/api/chat/conversations/${group.id}/members/${manager._id}`).expect(409)

    const employeeAgent = await loginAs(employee)
    const left = await employeeAgent.delete(`/api/chat/conversations/${group.id}/members/${employee._id}`).expect(200)
    assert.equal(left.body.left, true)
    await employeeAgent.get(`/api/chat/conversations/${group.id}`).expect(404)
  })

  it('write a note in the conversation when something changes', async () => {
    const { manager, employee } = await cast()
    const managerAgent = await loginAs(manager)
    const group = (
      await managerAgent
        .post('/api/chat/conversations/group')
        .send({ name: 'Sales team', memberIds: [String(employee._id)] })
        .expect(201)
    ).body.conversation

    await managerAgent.patch(`/api/chat/conversations/${group.id}`).send({ name: 'Shop floor' }).expect(200)

    const history = await managerAgent.get(`/api/chat/conversations/${group.id}/messages`).expect(200)
    const notes = history.body.items.filter((message) => message.kind === 'system').map((message) => message.text)
    assert.deepEqual(notes, ['Mia Manager created the group', 'Mia Manager renamed the group to "Shop floor"'])
  })
})

describe('the people picker', () => {
  it('gives names and roles — and nothing else about anybody', async () => {
    const { manager, employee } = await cast()
    const agent = await loginAs(manager)

    const res = await agent.get('/api/chat/users?search=ella').expect(200)
    assert.equal(res.body.items.length, 1)
    assert.deepEqual(Object.keys(res.body.items[0]).sort(), ['id', 'name', 'online', 'role'])
    assert.equal(res.body.items[0].id, String(employee._id))

    // You are not in your own list, and neither is anybody deactivated
    const all = await agent.get('/api/chat/users').expect(200)
    assert.equal(
      all.body.items.some((user) => user.id === String(manager._id)),
      false,
    )
  })
})

describe('search', () => {
  it('only ever finds messages in conversations you are in', async () => {
    const { admin, manager, employee } = await cast()
    const { agent, conversation } = await directBetween(manager, employee)
    await agent
      .post(`/api/chat/conversations/${conversation.id}/messages`)
      .send({ text: 'the delivery arrives on Tuesday' })
      .expect(201)

    const mine = await agent.get('/api/chat/search?search=delivery').expect(200)
    assert.equal(mine.body.items.length, 1)
    assert.equal(mine.body.items[0].conversationTitle, 'Ella Employee')

    // The admin is not in that conversation, so the same search finds nothing. The scoping
    // happens in the database query, not afterwards in JavaScript.
    const outsider = await loginAs(admin)
    const theirs = await outsider.get('/api/chat/search?search=delivery').expect(200)
    assert.deepEqual(theirs.body.items, [])

    // …and asking about that conversation by id is a 404, not an empty result
    await outsider.get(`/api/chat/search?search=delivery&conversationId=${conversation.id}`).expect(404)
  })

  it('wants something to go on', async () => {
    const { manager } = await cast()
    const agent = await loginAs(manager)
    await agent.get('/api/chat/search?search=a').expect(400)
  })
})

describe('the chat needs a login', () => {
  it('turns away anybody without one', async () => {
    await request(app).get('/api/chat/conversations').expect(401)
    await request(app).get('/api/chat/users').expect(401)
    await request(app).post('/api/chat/conversations/direct').send({ userId: '0'.repeat(24) }).expect(401)
  })
})
