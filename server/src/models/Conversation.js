import mongoose from 'mongoose'
import { toJSON } from './toJSON.js'

// A conversation: either a DIRECT chat between exactly two people, or a GROUP with a name
// and any number of members. (API.md, section 16.)
//
// The members live INSIDE the conversation rather than in a join collection of their own.
// That is the one decision everything else follows from: "which conversations am I in?" is
// the question this app asks on nearly every chat request, and with the members embedded it
// is a single indexed lookup instead of a join. The trade is that a conversation with
// thousands of members would grow a fat document — fine for a shop with a few dozen staff,
// and written down here so the limit is a choice rather than a surprise.

export const CONVERSATION_KINDS = ['direct', 'group']

// What a member may do. `owner` is whoever created the group (plus anyone they promote by
// being an admin); `member` is everyone else. Direct conversations have no owner — two
// people are equals.
export const MEMBER_ROLES = ['owner', 'member']

const memberSchema = new mongoose.Schema(
  {
    user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    // A COPY of the name, like orders and stock movements do, so a conversation still reads
    // correctly if someone's account is deleted later.
    name: { type: String, required: true },
    role: { type: String, enum: MEMBER_ROLES, default: 'member' },
    joinedAt: { type: Date, default: Date.now },

    // ----- Read state -----
    // `lastReadAt` is when this person last opened the conversation, and `unreadCount` is
    // kept as a RUNNING TOTAL rather than counted on demand: sending a message bumps every
    // other member's counter in the same single update, so showing a conversation list of
    // twenty chats costs one query instead of twenty counts.
    lastReadAt: { type: Date, default: null },
    unreadCount: { type: Number, default: 0, min: 0 },
  },
  { _id: false },
)

const conversationSchema = new mongoose.Schema(
  {
    kind: { type: String, enum: CONVERSATION_KINDS, required: true },

    // Groups only. A direct chat is named after the other person, by whoever is looking at
    // it — which is why the name isn't stored for those.
    name: { type: String, trim: true, maxlength: 80, default: '' },
    description: { type: String, trim: true, maxlength: 300, default: '' },

    members: { type: [memberSchema], required: true },

    // ----- "Have these two already got a chat?" -----
    // The two user ids, sorted and joined: "64a…b,64f…c". Sorting is what makes it the same
    // key whichever way round the pair is, and the unique index then makes a second direct
    // conversation between the same two people impossible — not "unlikely if we check
    // first", but impossible, even if two people press "Message" at the same instant.
    // Groups leave it unset; `sparse` is what lets many documents have no key at all.
    directKey: { type: String, default: undefined },

    createdBy: {
      id: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
      name: { type: String, required: true },
    },

    // A copy of the newest message, so the conversation list can show a preview without
    // reading the messages collection at all. Like the running totals on an order: kept up
    // to date on write, because it is read far more often than it changes.
    lastMessage: {
      type: new mongoose.Schema(
        {
          id: { type: mongoose.Schema.Types.ObjectId, required: true },
          text: { type: String, default: '' },
          senderName: { type: String, default: '' },
          at: { type: Date, required: true },
        },
        { _id: false },
      ),
      default: null,
    },
    // Its own field as well as inside lastMessage, because this is what the list sorts by and
    // an index can only be built on a real field. A brand-new empty conversation sorts by
    // when it was made.
    lastMessageAt: { type: Date, default: Date.now },
  },
  { timestamps: true, toJSON: toJSON() },
)

// "My conversations, most recent first" — the one query the chat list makes.
conversationSchema.index({ 'members.user': 1, lastMessageAt: -1 })
// One direct conversation per pair of people (see directKey above)
conversationSchema.index({ directKey: 1 }, { unique: true, sparse: true })

// The key for a pair of people. Sorted, so (a, b) and (b, a) are the same conversation.
export const directKeyFor = (userIdA, userIdB) => [String(userIdA), String(userIdB)].sort().join(',')

// Is this person in this conversation? Everything in the chat hangs off this question, so it
// lives on the model where both the REST handlers and the socket handlers can reach it.
export const memberOf = (conversation, userId) =>
  conversation?.members.find((member) => String(member.user) === String(userId)) ?? null

const Conversation = mongoose.model('Conversation', conversationSchema)

export default Conversation
