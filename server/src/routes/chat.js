import { Router } from 'express'
import { z } from 'zod'
import {
  addMembers,
  createGroup,
  deleteMessage,
  editMessage,
  getConversation,
  listColleagues,
  listConversations,
  listMessages,
  markRead,
  postMessage,
  removeMember,
  searchMessages,
  startDirect,
  updateGroup,
} from '../controllers/chatController.js'
import { chatMessageLimiter } from '../middleware/rateLimits.js'
import { requireAuth } from '../middleware/requireAuth.js'
import { requirePermission } from '../middleware/requirePermission.js'
import { validate } from '../middleware/validate.js'
import { objectIdField } from '../validation/fields.js'
import { MESSAGE_MAX_LENGTH } from '../models/Message.js'
import { MESSAGE_PAGE_SIZE } from '../services/chatService.js'

// All URLs here start with /api/chat (see app.js).
//
// Who may do what:
//  - every logged-in user may chat. There is no `use_chat` permission, because a shop where
//    some staff can't be messaged is a shop with a broken phone.
//  - CREATING A GROUP needs `create_chat_groups` (admin + manager). Employees take part in
//    groups, they just don't start them.
//  - everything else is decided by MEMBERSHIP, not by role: you can read, write in and
//    search a conversation because you are in it. That check is in chatService.js, which the
//    live socket handlers call too.

const idParam = z.object({ id: objectIdField })

const memberParams = z.object({ id: objectIdField, userId: objectIdField })

const startDirectBody = z.object({ userId: objectIdField })

const groupBody = z.object({
  name: z.string().trim().min(1, 'Give the group a name').max(80),
  description: z.string().trim().max(300).optional(),
  memberIds: z.array(objectIdField).min(1, 'Choose at least one person').max(50),
})

const updateGroupBody = z
  .object({
    name: z.string().trim().min(1, 'Give the group a name').max(80).optional(),
    description: z.string().trim().max(300).optional(),
  })
  // An empty PATCH is a mistake worth naming rather than a no-op that looks like it worked
  .refine((body) => Object.keys(body).length > 0, { message: 'Nothing to change' })

const addMembersBody = z.object({ userIds: z.array(objectIdField).min(1, 'Choose somebody to add').max(50) })

const messageBody = z.object({
  text: z.string().trim().min(1, 'Type something first').max(MESSAGE_MAX_LENGTH),
  // The browser's own id for this message, so a retry can't create a second copy
  clientId: z.string().trim().min(1).max(64).optional(),
  replyTo: objectIdField.nullish(),
})

const editBody = z.object({ text: z.string().trim().min(1, 'Type something first').max(MESSAGE_MAX_LENGTH) })

const historyQuery = z.object({
  // A cursor, not a page number: a conversation grows while you read it, and page 2 of a
  // numbered list would shift under you every time somebody typed.
  before: objectIdField.optional(),
  limit: z.coerce.number().int().min(1).max(100).default(MESSAGE_PAGE_SIZE),
})

const peopleQuery = z.object({
  search: z.string().trim().max(80).optional(),
  limit: z.coerce.number().int().min(1).max(50).default(20),
})

const searchQuery = z.object({
  search: z.string().trim().min(2, 'Type at least two characters').max(80),
  conversationId: objectIdField.optional(),
  limit: z.coerce.number().int().min(1).max(50).default(20),
})

const router = Router()

// One guard for the whole router: you have to be logged in, with a password of your own.
router.use(requireAuth)

// ----- People -----
router.get('/users', validate({ query: peopleQuery }), listColleagues)

// ----- Searching what I can already see -----
router.get('/search', validate({ query: searchQuery }), searchMessages)

// ----- Conversations -----
router.get('/conversations', listConversations)
router.post('/conversations/direct', validate({ body: startDirectBody }), startDirect)
router.post(
  '/conversations/group',
  requirePermission('create_chat_groups'),
  validate({ body: groupBody }),
  createGroup,
)

router.get('/conversations/:id', validate({ params: idParam }), getConversation)
router.patch('/conversations/:id', validate({ params: idParam, body: updateGroupBody }), updateGroup)
router.post('/conversations/:id/read', validate({ params: idParam }), markRead)

// ----- Membership -----
router.post('/conversations/:id/members', validate({ params: idParam, body: addMembersBody }), addMembers)
// The same route both removes somebody and leaves a group — the service tells the two apart
// by whether you are the person being removed.
router.delete('/conversations/:id/members/:userId', validate({ params: memberParams }), removeMember)

// ----- Messages -----
router.get('/conversations/:id/messages', validate({ params: idParam, query: historyQuery }), listMessages)
router.post(
  '/conversations/:id/messages',
  chatMessageLimiter,
  validate({ params: idParam, body: messageBody }),
  postMessage,
)

router.patch('/messages/:id', validate({ params: idParam, body: editBody }), editMessage)
router.delete('/messages/:id', validate({ params: idParam }), deleteMessage)

export default router
