// ===== Who is online right now =====
//
// A Map of userId → the set of socket ids that person currently has open.
//
// Two things follow from that shape:
//
//  * **Tabs and phones.** Somebody with the app open on a laptop and a phone has two
//    sockets. Closing the laptop must not show them as offline, so "offline" means the SET
//    became empty — not "a socket disconnected".
//
//  * **It is not user data.** Presence is a fact about this minute, so it lives in memory
//    and dies with the process. Writing "online: true" into the users collection would leave
//    everybody mysteriously online for ever after a crash, and would be a database write
//    every time somebody opened a tab.
//
// The limit of keeping it in memory: it is this ONE server's answer. Run two copies of the
// API behind a load balancer and each would only know about its own half of the staff — that
// is the point at which the Socket.IO Redis adapter earns its keep (see DEPLOYMENT.md).
// Render runs a single instance, so that day hasn't come.

const socketsByUser = new Map()

// Returns true if this is the person's FIRST socket (they just came online), so the caller
// knows whether anything is worth telling anyone about.
export function addSocket(userId, socketId) {
  const key = String(userId)
  const sockets = socketsByUser.get(key) ?? new Set()
  const wasOffline = sockets.size === 0

  sockets.add(socketId)
  socketsByUser.set(key, sockets)
  return wasOffline
}

// Returns true if that was their LAST socket (they are now really offline).
export function removeSocket(userId, socketId) {
  const key = String(userId)
  const sockets = socketsByUser.get(key)
  if (!sockets) return false

  sockets.delete(socketId)
  if (sockets.size > 0) return false

  socketsByUser.delete(key)
  return true
}

export const isOnline = (userId) => socketsByUser.has(String(userId))

// The ids of everyone online, for the snapshot a client gets when it connects
export const onlineUserIds = () => [...socketsByUser.keys()]

// Only used by the tests, to start each one from a clean slate
export const resetPresence = () => socketsByUser.clear()
