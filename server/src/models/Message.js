import mongoose from 'mongoose'
import { toJSON } from './toJSON.js'

// One message in a conversation. (API.md, section 16.)
//
// Messages are never really deleted: `deletedAt` is set and the text is emptied, so the
// conversation keeps its shape ("Message deleted" where it was) and a reply to it still
// makes sense. Same idea as archiving a product instead of removing it.

export const MESSAGE_KINDS = [
  'text', // somebody typed it
  'system', // the server wrote it: "Ava added Ben", "Ben left"
]

export const MESSAGE_MAX_LENGTH = 4000

const messageSchema = new mongoose.Schema(
  {
    conversation: { type: mongoose.Schema.Types.ObjectId, ref: 'Conversation', required: true, index: true },

    // The sender's id AND a copy of their name, the same way orders copy `createdBy` — so a
    // year-old conversation still says who said what after someone leaves the company.
    // `name` is absent on system messages: nobody said them.
    sender: {
      id: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
      name: { type: String, default: '' },
    },

    kind: { type: String, enum: MESSAGE_KINDS, default: 'text' },
    text: { type: String, trim: true, maxlength: MESSAGE_MAX_LENGTH, default: '' },

    // The message this one answers (optional). Only the id is kept: the quoted text is read
    // from the original, so editing it changes the quote too — a quote that disagrees with
    // what was actually said is worse than no quote.
    replyTo: { type: mongoose.Schema.Types.ObjectId, ref: 'Message', default: null },

    // Set when the text is changed, so the client can show "edited". The message keeps its
    // ORIGINAL createdAt: it was said when it was said, and moving it would reshuffle the
    // conversation under everyone reading it.
    editedAt: { type: Date, default: null },
    deletedAt: { type: Date, default: null },
    // Who deleted it — the sender, or an admin in the same conversation (see chatService).
    deletedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },

    // ----- Sending the same message twice -----
    // The browser makes up an id before it sends (a "client id" / idempotency key) and
    // repeats it if it has to retry after a dropped connection. The unique index below means
    // the second attempt can't create a second message — the server finds the first one and
    // hands it back, so a flaky train tunnel never doubles anyone's words.
    clientId: { type: String, default: undefined, maxlength: 64 },
  },
  { timestamps: true, toJSON: toJSON() },
)

// The one query the chat window makes: this conversation's messages, newest first, a page at
// a time. (`_id` is in there as a tie-breaker, because two messages really can land in the
// same millisecond.)
messageSchema.index({ conversation: 1, createdAt: -1, _id: -1 })

// One message per client id per sender — the retry guard described above.
//
// `partialFilterExpression` rather than `sparse`, and the difference matters: a sparse
// COMPOUND index still indexes a document that has one of the two fields, so every message
// sent without a client id would be stored as (senderId, null) and the second one would
// collide with the first. A partial index covers only the documents that actually carry a
// string client id, and ignores the rest completely.
messageSchema.index(
  { 'sender.id': 1, clientId: 1 },
  { unique: true, partialFilterExpression: { clientId: { $type: 'string' } } },
)

const Message = mongoose.model('Message', messageSchema)

export default Message
