import mongoose from 'mongoose'

// A tiny collection of named counters, used to give orders friendly, increasing numbers
// (ORD-01001, ORD-01002, ...) instead of showing MongoDB ids to people.
//   { _id: 'order', seq: 57 }
const counterSchema = new mongoose.Schema({
  _id: { type: String, required: true },
  seq: { type: Number, default: 0 },
})

const Counter = mongoose.model('Counter', counterSchema)

// "Take the next number" — like the ticket machine at a deli counter.
// $inc happens INSIDE MongoDB in one step, so two orders placed at the same moment can never
// get the same number (reading the number, adding 1 and saving it in JavaScript could).
// upsert: true creates the counter the first time it's needed.
export async function nextSequence(name) {
  const counter = await Counter.findOneAndUpdate(
    { _id: name },
    { $inc: { seq: 1 } },
    { upsert: true, returnDocument: 'after' },
  )
  return counter.seq
}

export default Counter
