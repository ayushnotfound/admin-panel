import mongoose from 'mongoose'
import app from './app.js'
import { env } from './config/env.js'
import { connectDB, disconnectDB } from './config/db.js'
import { initRealtime } from './realtime/index.js'

// The starting point: `npm run dev` runs this file.

// 1. Connect to MongoDB first — without the database the API can't do anything useful.
try {
  await connectDB(env.mongodbUri)
  // Show the host + database name only, never the full URI (it can contain a password)
  console.log(`MongoDB connected (${mongoose.connection.host}, database "${mongoose.connection.name}")`)
} catch (error) {
  console.error("❌ Can't connect to MongoDB.")
  console.error('   Is the MongoDB service running? (Windows: open "Services" and look for "MongoDB Server")')
  console.error(`   Details: ${error.message}`)
  process.exit(1)
}

// 2. Then start answering requests
const server = app.listen(env.port, () => {
  console.log(`API ready on http://127.0.0.1:${env.port}/api (${env.nodeEnv})`)
})

// 2b. The chat's live connection shares this very same server, and therefore the same port
//     and the same origin — which is the whole trick behind its security. Because it is the
//     same origin, the browser sends the httpOnly login cookie with the Socket.IO handshake
//     by itself, so the sockets are authenticated by exactly the same cookie as the REST API
//     and there is no second login mechanism, no token in JavaScript, and no CORS to get
//     wrong. (realtime/index.js does the checking.)
initRealtime(server)
console.log('Chat ready (Socket.IO on the same port)')

server.on('error', (error) => {
  if (error.code === 'EADDRINUSE') {
    console.error(`❌ Port ${env.port} is already in use. Is the server already running in another terminal?`)
  } else {
    console.error(error)
  }
  process.exit(1)
})

// 3. Shut down cleanly on Ctrl+C (or when a hosting service stops us):
//    stop taking new requests, then close the database connection.
async function shutdown() {
  server.close()
  await disconnectDB()
  process.exit(0)
}
process.on('SIGINT', shutdown)
process.on('SIGTERM', shutdown)
