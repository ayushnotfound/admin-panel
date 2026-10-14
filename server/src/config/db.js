import mongoose from 'mongoose'

// Opens the connection to MongoDB. Mongoose keeps it open and shares it with every model,
// so we connect only once, when the server starts.
export async function connectDB(uri) {
  // Give up after 5 seconds if the database can't be found
  // (the default is 30 s — a long wait just to see an error message)
  await mongoose.connect(uri, { serverSelectionTimeoutMS: 5000 })
}

export async function disconnectDB() {
  await mongoose.disconnect()
}

// 1 = connected (0 = disconnected, 2 = connecting, 3 = disconnecting)
export const isDBConnected = () => mongoose.connection.readyState === 1
