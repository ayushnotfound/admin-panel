import mongoose from 'mongoose'
import { env } from '../config/env.js'
import { connectDB, disconnectDB } from '../config/db.js'
import { removeViewers } from './migrations/removeViewers.js'
import { assignManagers } from './migrations/assignManagers.js'
import { assignCustomerOwners } from './migrations/assignCustomerOwners.js'

// One-off data fixes, run by hand:
//
//   npm run migrate -w server -- remove-viewers
//
// Why a runner with named migrations rather than one script per job: a migration is a thing
// you run once on a database that already has real data in it, so the two properties that
// matter are that it SAYS what it is about to touch and that running it twice is harmless.
// Doing that once, here, means each migration below is just the change itself.
//
// These are deliberately NOT run automatically on boot. A data change that rewrites rows
// should be somebody's decision, with the output in front of them — not a surprise in a
// deployment log.

const migrations = {
  'remove-viewers': removeViewers, // Phase 18
  'assign-managers': assignManagers, // Phase 19
  'assign-customer-owners': assignCustomerOwners, // Phase 23
}

const [name] = process.argv.slice(2)

if (!name || !migrations[name]) {
  console.error(name ? `Unknown migration "${name}".` : 'Which migration? Pass its name.')
  console.error(`\nAvailable:\n${Object.keys(migrations).map((key) => `  npm run migrate -w server -- ${key}`).join('\n')}`)
  process.exit(1)
}

await connectDB(env.mongodbUri)
console.log(`Database "${mongoose.connection.name}" — running migration "${name}"…\n`)

try {
  await migrations[name]()
  console.log('\nDone.')
} catch (error) {
  console.error(`\n❌ The migration failed: ${error.message}`)
  console.error('   Nothing else was changed. Fix the problem and run it again — it is safe to repeat.')
  await disconnectDB()
  process.exit(1)
}

await disconnectDB()
