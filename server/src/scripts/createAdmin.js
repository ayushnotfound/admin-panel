import { z } from 'zod'
import mongoose from 'mongoose'
import { env } from '../config/env.js'
import { connectDB, disconnectDB } from '../config/db.js'
import User from '../models/User.js'
import { hashPassword, generateTemporaryPassword } from '../utils/passwords.js'
import { nameField, emailField } from '../validation/fields.js'

// Creates ONE admin account — safe on any database, including production (it deletes nothing).
// Needed once on a real server: accounts are created by admins, so somebody has to be the first.
//
//   npm run create-admin -w server -- "Ava Admin" ava@example.com
//
// It prints a temporary password, which must be changed at the first login.
// To use it against your hosted database, set MONGODB_URI first (see DEPLOYMENT.md).

const input = z.object({ name: nameField, email: emailField }).safeParse({
  name: process.argv[2],
  email: process.argv[3],
})
if (!input.success) {
  console.error('Usage: npm run create-admin -w server -- "Full Name" email@example.com')
  for (const issue of input.error.issues) console.error(`  - ${issue.path.join('.')}: ${issue.message}`)
  process.exit(1)
}
const { name, email } = input.data

await connectDB(env.mongodbUri)
await User.init()

if (await User.exists({ email })) {
  console.error(`❌ ${email} already has an account. Log in with it, or pick another email.`)
  await disconnectDB()
  process.exit(1)
}

const temporaryPassword = generateTemporaryPassword()
await User.create({
  name,
  email,
  role: 'admin',
  passwordHash: await hashPassword(temporaryPassword),
  mustChangePassword: true,
})

console.log(`✅ Admin created in database "${mongoose.connection.name}" (${mongoose.connection.host}).`)
console.log(`   Email:              ${email}`)
console.log(`   Temporary password: ${temporaryPassword}`)
console.log('   You will be asked to choose your own password at the first login.')

await disconnectDB()
