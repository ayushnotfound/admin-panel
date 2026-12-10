import mongoose from 'mongoose'
import { env } from './env.js'

// How long to wait for MongoDB to answer before giving up.
//
// Locally the database is on this very machine, so 5 seconds is already generous — and a
// SHORT wait is a feature while you are developing: a typo in the URI, or a MongoDB service
// that isn't running, tells you so straight away instead of making you stare at a frozen
// terminal for half a minute.
//
// In production the database is somewhere else entirely (MongoDB Atlas). A first connection
// has to look the cluster up in DNS, do a TLS handshake and then find every server in the
// replica set — and a hosting service that is waking a sleeping container up can be slow at
// all three. So there we keep Mongoose's own default of 30 seconds: giving up after 5 would
// turn a merely slow start into a crash, and the hosting service would report it as a failed
// deploy rather than as "this took a while".
const serverSelectionTimeoutMS = env.isProduction ? 30_000 : 5000

// Opens the connection to MongoDB. Mongoose keeps it open and shares it with every model,
// so we connect only once, when the server starts.
export async function connectDB(uri) {
  await mongoose.connect(uri, { serverSelectionTimeoutMS })
}

export async function disconnectDB() {
  await mongoose.disconnect()
}

// 1 = connected (0 = disconnected, 2 = connecting, 3 = disconnecting)
export const isDBConnected = () => mongoose.connection.readyState === 1
