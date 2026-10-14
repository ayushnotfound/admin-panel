import mongoose from 'mongoose'
import app from './app.js'
import { env } from './config/env.js'
import { connectDB, disconnectDB } from './config/db.js'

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
