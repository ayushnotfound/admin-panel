import mongoose from 'mongoose'
import request from 'supertest'
import app from '../src/app.js'
import { env } from '../src/config/env.js'
import { connectDB, disconnectDB } from '../src/config/db.js'
import User from '../src/models/User.js'
import Product from '../src/models/Product.js'
import Order from '../src/models/Order.js'
import Customer from '../src/models/Customer.js'
import Integration from '../src/models/Integration.js'
import IntegrationEvent from '../src/models/IntegrationEvent.js'
import { hashPassword } from '../src/utils/passwords.js'

// Shared tools for the test files.
export { app }

export const PASSWORD = 'Passw0rd!'

export async function openTestDB() {
  await connectDB(env.mongodbUri)
  // Safety net: never wipe a database that isn't clearly a test one
  if (!mongoose.connection.name.includes('test')) {
    throw new Error(`Refusing to run tests against "${mongoose.connection.name}" — its name must contain "test"`)
  }
  // Make sure the unique indexes exist (user email, SKU, order number, customer email,
  // integration name, and the partial one that makes a webhook retry harmless)
  await Promise.all([
    User.init(),
    Product.init(),
    Order.init(),
    Customer.init(),
    Integration.init(),
    IntegrationEvent.init(),
  ])
}

// Empty every collection (but keep the indexes, like "unique email")
export async function clearTestDB() {
  await Promise.all(Object.values(mongoose.models).map((model) => model.deleteMany({})))
}

export const closeTestDB = () => disconnectDB()

// Creates a user straight in the database. Anything you pass overrides the defaults:
//   await createUser({ role: 'admin', isActive: false })
let userCount = 0
export async function createUser({ password = PASSWORD, ...fields } = {}) {
  userCount += 1
  return User.create({
    name: `Test User ${userCount}`,
    email: `user${userCount}@test.com`,
    role: 'employee',
    mustChangePassword: false,
    passwordHash: await hashPassword(password),
    ...fields,
  })
}

// Creates a product straight in the database: await createProduct({ stock: 2 })
let productCount = 0
export function createProduct(fields = {}) {
  productCount += 1
  return Product.create({
    name: `Product ${productCount}`,
    sku: `SKU-${productCount}`,
    category: 'Testing',
    priceCents: 1000,
    stock: 50,
    ...fields,
  })
}

// Logs in and returns a supertest "agent". An agent is like a browser tab:
// it keeps the cookies it receives and sends them back on the next requests.
export async function loginAs(user, password = PASSWORD) {
  const agent = request.agent(app)
  await agent.post('/api/auth/login').send({ email: user.email, password }).expect(200)
  return agent
}

// From a response's Set-Cookie headers, get "name=value" for one cookie
// (handy for replaying an old cookie later, like a thief would)
export function cookieFrom(res, name) {
  const header = res.headers['set-cookie']?.find((cookie) => cookie.startsWith(`${name}=`))
  return header?.split(';')[0]
}
