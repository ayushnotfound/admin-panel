import { describe, it, before, after, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { openTestDB, clearTestDB, closeTestDB, createUser } from './helpers.js'
import Integration, { MAPPABLE_FIELDS } from '../src/models/Integration.js'
import IntegrationEvent from '../src/models/IntegrationEvent.js'
import Customer from '../src/models/Customer.js'
import { permissionsFor } from '../src/config/roles.js'

// Integrations: connected websites and apps that send us leads by themselves.
// (API.md, section 18.)
//
// Phase 26 is the models and the contract, so these tests are about the SHAPES: the defaults a
// new letterbox gets, the two locks on its key, the allow-list that stops a contact form
// writing into fields it has no business in, and the index that makes a webhook retry
// harmless. The endpoints get their own tests as they are built.

before(openTestDB)
beforeEach(clearTestDB)
after(closeTestDB)

const SECRET = 'whsec_0123456789abcdef0123456789abcdef'

let count = 0
async function makeIntegration(fields = {}) {
  const admin = await createUser({ role: 'admin' })
  count += 1
  return Integration.create({
    name: `Test Site ${count}`,
    platform: 'website_form',
    auth: { secret: SECRET, keyHint: SECRET.slice(-4) },
    createdBy: { id: admin._id, name: admin.name },
    ...fields,
  })
}

describe('the Integration model', () => {
  it('gives a new letterbox safe defaults', async () => {
    const integration = await makeIntegration()

    assert.equal(integration.isActive, true)
    assert.equal(integration.auth.mode, 'hmac') // the strongest of the three, unless told otherwise
    assert.equal(integration.auth.signatureHeader, 'x-signature')
    assert.equal(integration.auth.toleranceSeconds, 300)
    // Empty means "no website may post from a browser", NOT "any website may". A list nobody
    // has filled in has to fail closed.
    assert.deepEqual(integration.auth.allowedOrigins, [])
    assert.deepEqual(integration.mapping, [])
    assert.equal(integration.defaults.source, 'website')
    assert.equal(integration.defaults.stage, 'new')
    // Nobody is given work by a machine until somebody says so
    assert.equal(integration.assignment.mode, 'unassigned')
    assert.equal(integration.assignment.cursor, 0)
    assert.deepEqual([...integration.dedupe.matchOn], ['email'])
    // A form must not be able to overwrite what a colleague typed, so the default is to keep ours
    assert.equal(integration.dedupe.onDuplicate, 'ignore')
    assert.equal(integration.stats.received, 0)
    assert.equal(integration.stats.lastSuccessAt, null)
  })

  it('needs a secret, a name and a platform', async () => {
    const admin = await createUser({ role: 'admin' })
    await assert.rejects(
      () => Integration.create({ name: 'No key', platform: 'wordpress', createdBy: { id: admin._id, name: admin.name } }),
      /secret/i,
    )
    await assert.rejects(() => makeIntegration({ platform: 'telepathy' }), /platform/i)
    await assert.rejects(() => makeIntegration({ auth: { mode: 'honour-system', secret: SECRET } }), /mode/i)
  })

  // ===== The two locks on the key =====
  it('leaves the secret out of every ordinary query', async () => {
    const { _id } = await makeIntegration()

    const found = await Integration.findById(_id)
    // Lock one: select: false. The field isn't even loaded, so nothing downstream can leak it.
    assert.equal(found.auth.secret, undefined)
    // ...but the hint is, which is the whole point of the hint: enough to check which key is
    // in WordPress, useless to anybody who sees it.
    assert.equal(found.auth.keyHint, SECRET.slice(-4))
  })

  it('still hides the secret from JSON when it HAS been loaded on purpose', async () => {
    const { _id } = await makeIntegration()

    const withSecret = await Integration.withSecret(_id)
    // The one door that opens: the signature check needs the real value, so it has to be
    // readable. (A password can be hashed because it is only ever compared; an HMAC has to be
    // recomputed.)
    assert.equal(withSecret.auth.secret, SECRET)

    // Lock two: even now, sending the document to the browser cannot carry the key out.
    const json = withSecret.toJSON()
    assert.equal(json.auth.secret, undefined)
    assert.equal(json.auth.keyHint, SECRET.slice(-4))
    assert.equal(json.id, String(_id)) // and the shared transform still did its usual job
    assert.equal(json._id, undefined)
    assert.equal(json.__v, undefined)
  })

  it('refuses a second integration with the same name', async () => {
    await makeIntegration({ name: 'Acme Website' })
    // Unique, so one name in a drop-down and in the activity log can only mean one letterbox.
    await assert.rejects(() => makeIntegration({ name: 'Acme Website' }), (error) => error.code === 11000)
  })

  // ===== The allow-list: the most important rule in the file =====
  it('only lets a mapping write into one of our own fields', async () => {
    // A perfectly ordinary translation table: their words on the left, ours on the right.
    const ok = await makeIntegration({
      mapping: [
        { from: 'full_name', to: 'name' },
        { from: 'email_address', to: 'email' },
        { from: 'mobile', to: 'phone' },
        { from: 'message', to: 'notes' },
      ],
    })
    assert.equal(ok.mapping.length, 4)
    assert.equal(ok.mapping[0].from, 'full_name')
    // A mapping row is a pair of words with no identity of its own
    assert.equal(ok.mapping[0]._id, undefined)

    // And the ones that matter: a stranger filling in a contact form must not be able to hand
    // themselves to a member of staff, nor claim a sale we never made.
    for (const field of ['owner', 'stage', 'needsReview', 'createdBy', 'origin', '__proto__']) {
      await assert.rejects(
        () => makeIntegration({ mapping: [{ from: 'anything', to: field }] }),
        /mapping/i,
        `a mapping must not be allowed to write into "${field}"`,
      )
    }
  })

  it('agrees with the list of fields the contract promises', () => {
    // If this list grows, section 18 and client/src/utils/integrations.js have to grow with it
    assert.deepEqual(MAPPABLE_FIELDS, ['name', 'email', 'phone', 'company', 'notes', 'externalId'])
  })
})

describe('the delivery log', () => {
  it('starts life as "received", before anything has been decided', async () => {
    const integration = await makeIntegration()
    const event = await IntegrationEvent.create({ integration: integration._id })

    // Load-bearing rather than tidy: if the server dies halfway through a delivery, the row
    // left behind says "received" and nothing else, which is visible on the page as a delivery
    // that never finished — rather than no trace at all.
    assert.equal(event.outcome, 'received')
    assert.equal(event.customer, null)
    assert.equal(event.statusCode, null)
  })

  // ===== Why a webhook retry can't double a lead =====
  it('cannot store the same delivery twice for one integration', async () => {
    const integration = await makeIntegration()
    await IntegrationEvent.create({ integration: integration._id, dedupeKey: 'lead-42', outcome: 'created' })

    // The sender retried after a dropped connection. The second attempt can't become a second
    // row, which is what lets the webhook replay the first answer instead of making a second
    // lead. (Same trick as Message.clientId in the chat.)
    await assert.rejects(
      () => IntegrationEvent.create({ integration: integration._id, dedupeKey: 'lead-42' }),
      (error) => error.code === 11000,
    )
  })

  it('lets two different websites both call their lead "42"', async () => {
    const [a, b] = [await makeIntegration(), await makeIntegration()]

    await IntegrationEvent.create({ integration: a._id, dedupeKey: '42' })
    // Two companies have no idea what the other numbers its leads, so the key is per
    // letterbox. Nothing is refused here.
    await IntegrationEvent.create({ integration: b._id, dedupeKey: '42' })

    assert.equal(await IntegrationEvent.countDocuments({ dedupeKey: '42' }), 2)
  })

  it('lets any number of deliveries arrive with no key at all', async () => {
    const integration = await makeIntegration()

    // This is the difference between a PARTIAL and a sparse index, and getting it wrong would
    // be invisible until the second unkeyed delivery of the day was refused: a sparse compound
    // index would store both of these as (integration, null) and call them the same row.
    await IntegrationEvent.create({ integration: integration._id })
    await IntegrationEvent.create({ integration: integration._id })

    assert.equal(await IntegrationEvent.countDocuments({ integration: integration._id }), 2)
  })

  it('keeps the payload exactly as it arrived, whatever shape it is', async () => {
    const integration = await makeIntegration()
    const payload = { full_name: 'Rahul Sharma', nested: { mobile: '9876543210' }, extras: [1, 2, 3] }

    const event = await IntegrationEvent.create({
      integration: integration._id,
      payload,
      mapped: { name: 'Rahul Sharma', phone: '9876543210' },
      outcome: 'created',
      statusCode: 202,
    })
    const found = await IntegrationEvent.findById(event._id)

    // "We received X and read it as Y" is the whole of what somebody debugging a mapping needs
    assert.deepEqual(found.payload, payload)
    assert.deepEqual(found.mapped, { name: 'Rahul Sharma', phone: '9876543210' })
  })
})

describe('a lead that arrived by itself', () => {
  it('remembers which door it came through', async () => {
    const integration = await makeIntegration()
    const received = new Date()

    const lead = await Customer.create({
      name: 'Rahul Sharma',
      email: 'rahul@example.com',
      origin: { integration: integration._id, externalId: 'wp-7781', receivedAt: received },
      // No `id`: a website wrote this down, not a person. The letterbox's name is the honest
      // answer to "who added this?", and the Customers page already reads it that way.
      createdBy: { name: integration.name },
    })

    const found = await Customer.findById(lead._id)
    assert.equal(String(found.origin.integration), String(integration._id))
    assert.equal(found.origin.externalId, 'wp-7781')
    assert.equal(found.origin.receivedAt.getTime(), received.getTime())
    assert.equal(found.createdBy.id, undefined)
    assert.equal(found.createdBy.name, integration.name)
    // It is an ordinary lead in every other way: same collection, same stages, same page
    assert.equal(found.stage, 'new')
    assert.equal(found.needsReview, false)
  })

  it('leaves a hand-typed record untouched', async () => {
    const person = await createUser()
    const record = await Customer.create({
      name: 'Walk-in Wendy',
      email: 'wendy@example.com',
      createdBy: { id: person._id, name: person.name },
    })

    const found = await Customer.findById(record._id)
    // Most records are typed by a person, so "no origin" is the normal answer and the page
    // shows a dash — not a gap in the data.
    assert.equal(found.origin?.integration, undefined)
    assert.equal(found.origin?.externalId, undefined)
    assert.equal(found.needsReview, false)
    assert.equal(String(found.createdBy.id), String(person._id))
  })
})

describe('the manage_integrations permission', () => {
  it('stops at admin', () => {
    // Handing another company a URL and a key that write into our database is plumbing, like
    // Settings. A manager runs a team; they don't decide who may post leads at the shop.
    assert.ok(permissionsFor('admin').includes('manage_integrations'))
    assert.ok(!permissionsFor('manager').includes('manage_integrations'))
    assert.ok(!permissionsFor('employee').includes('manage_integrations'))
  })
})
