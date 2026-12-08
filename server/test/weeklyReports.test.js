import { describe, it, before, after, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { openTestDB, clearTestDB, closeTestDB, createUser, createProduct, loginAs } from './helpers.js'
import WeeklyReport from '../src/models/WeeklyReport.js'
import Activity from '../src/models/Activity.js'
import Customer from '../src/models/Customer.js'
import Order from '../src/models/Order.js'
import { currentWeekKey, weekKey } from '../src/utils/weeks.js'

// Submitting a weekly report, and reviewing one (API.md, section 17 — Phase 25).
//
// The NUMBERS of a week are tested in `weekly.test.js` and are worked out from the orders
// every time (nothing stored). This file is about the other half: the words somebody wrote,
// and their manager's reply — one row per person per week.

before(openTestDB)
beforeEach(clearTestDB)
after(closeTestDB)

const DAY_MS = 24 * 60 * 60 * 1000
const thisWeek = () => currentWeekKey()
const lastWeek = () => weekKey(new Date(Date.now() - 7 * DAY_MS))

// A manager with two employees, plus another team to be refused by
async function makeShop() {
  const admin = await createUser({ role: 'admin', name: 'Ava Admin' })
  const max = await createUser({ role: 'manager', name: 'Max Manager' })
  const ella = await createUser({ role: 'employee', name: 'Ella Employee', manager: max._id })
  const sam = await createUser({ role: 'employee', name: 'Sam Shopfloor', manager: max._id })
  const other = await createUser({ role: 'manager', name: 'Other Manager' })
  const theirs = await createUser({ role: 'employee', name: 'Not My Team', manager: other._id })
  return { admin, max, ella, sam, other, theirs }
}

const words = { highlights: 'Sold three laptops', challenges: 'Card machine down on Thursday', nextWeek: 'Chase the delivery' }

// A report straight in the database, for the tests that are about reading rather than writing
const reportFor = (author, week = thisWeek(), extra = {}) =>
  WeeklyReport.create({ week, author: { id: author._id, name: author.name }, ...words, ...extra })

describe('POST /api/weekly-reports', () => {
  it('writes up your own week, and says it is waiting for a reply', async () => {
    const { ella } = await makeShop()
    const asElla = await loginAs(ella)
    await Activity.deleteMany({}) // the login wrote an entry of its own

    const res = await asElla.post('/api/weekly-reports').send({ week: thisWeek(), ...words }).expect(201)

    const { report } = res.body
    assert.equal(report.week, thisWeek())
    assert.equal(report.author.name, 'Ella Employee')
    assert.equal(report.highlights, 'Sold three laptops')
    // Worked out, never stored: a report is 'reviewed' exactly when it has a review on it
    assert.equal(report.status, 'submitted')
    assert.equal(report.review, undefined)

    const entry = await Activity.findOne({ action: 'weekly_report.submitted' })
    assert.equal(entry.area, 'reports')
    assert.equal(entry.actor.name, 'Ella Employee')
    assert.equal(entry.target.label, thisWeek()) // the week is the label; the actor is the person
  })

  it('is one report per person per week — a second one is a 409 on the week', async () => {
    const { ella } = await makeShop()
    const asElla = await loginAs(ella)

    await asElla.post('/api/weekly-reports').send({ week: thisWeek(), highlights: 'First' }).expect(201)
    const again = await asElla.post('/api/weekly-reports').send({ week: thisWeek(), highlights: 'Second' }).expect(409)
    assert.ok(again.body.errors.week) // the unique index, turned into a field error

    // ...and a colleague's own report for the same week is fine: the index is per person
    await (await loginAs((await makeShop()).sam)).post('/api/weekly-reports').send({ week: thisWeek() }).expect(201)
  })

  it("refuses a week that doesn't exist, or hasn't happened yet", async () => {
    const { ella } = await makeShop()
    const asElla = await loginAs(ella)

    const misspelt = await asElla.post('/api/weekly-reports').send({ week: '2026-44' }).expect(400)
    assert.match(misspelt.body.errors.week, /2026-W44/)
    await asElla.post('/api/weekly-reports').send({ week: '2027-W53' }).expect(400) // a 53rd week of a 52-week year

    // Next week. You cannot write up a week that hasn't started — that is a row nobody would
    // ever come back and correct.
    const next = weekKey(new Date(Date.now() + 7 * DAY_MS))
    const future = await asElla.post('/api/weekly-reports').send({ week: next }).expect(400)
    assert.match(future.body.errors.week, /hasn't started/)
  })

  it('takes a quiet week: all three paragraphs are optional', async () => {
    const { ella } = await makeShop()
    const res = await (await loginAs(ella)).post('/api/weekly-reports').send({ week: thisWeek() }).expect(201)
    assert.equal(res.body.report.highlights, '')
    assert.equal(res.body.report.status, 'submitted')
  })
})

describe('GET /api/weekly-reports', () => {
  it('answers with my own report for a week, or null', async () => {
    const { ella } = await makeShop()
    const asElla = await loginAs(ella)

    const empty = await asElla.get('/api/weekly-reports/mine').expect(200)
    assert.equal(empty.body.report, null) // nothing written yet is not an error
    assert.equal(empty.body.week, thisWeek())

    await reportFor(ella)
    const mine = await asElla.get(`/api/weekly-reports/mine?week=${thisWeek()}`).expect(200)
    assert.equal(mine.body.report.author.name, 'Ella Employee')
  })

  it('is scoped: your own, your team’s, or the shop’s', async () => {
    const { admin, max, ella, theirs } = await makeShop()
    await reportFor(ella)
    await reportFor(max)
    await reportFor(theirs)

    const hers = await (await loginAs(ella)).get('/api/weekly-reports').expect(200)
    assert.equal(hers.body.scope, 'own')
    assert.deepEqual(hers.body.items.map((row) => row.author.name), ['Ella Employee'])

    const team = await (await loginAs(max)).get('/api/weekly-reports').expect(200)
    assert.equal(team.body.scope, 'team')
    assert.deepEqual(team.body.items.map((row) => row.author.name).sort(), ['Ella Employee', 'Max Manager'])

    const shop = await (await loginAs(admin)).get('/api/weekly-reports').expect(200)
    assert.equal(shop.body.total, 3)
  })

  it('filters by week, by person and by whether anybody has replied', async () => {
    const { max, ella, sam } = await makeShop()
    await reportFor(ella, thisWeek())
    await reportFor(ella, lastWeek())
    await reportFor(sam, thisWeek(), { review: { by: { id: max._id, name: max.name }, comment: 'Good week', at: new Date() } })
    const asMax = await loginAs(max)

    const week = await asMax.get(`/api/weekly-reports?week=${thisWeek()}`).expect(200)
    assert.equal(week.body.total, 2)

    const hers = await asMax.get(`/api/weekly-reports?person=${ella._id}`).expect(200)
    assert.equal(hers.body.total, 2)
    assert.equal(hers.body.person.name, 'Ella Employee')

    // 'submitted' / 'reviewed' isn't a stored field, so the filter asks the same question of
    // the database that `status` is worked out from
    const waiting = await asMax.get('/api/weekly-reports?status=submitted').expect(200)
    assert.deepEqual(waiting.body.items.map((row) => row.week).sort(), [lastWeek(), thisWeek()].sort())
    const done = await asMax.get('/api/weekly-reports?status=reviewed').expect(200)
    assert.deepEqual(done.body.items.map((row) => row.author.name), ['Sam Shopfloor'])

    // Another team's person is a 404, exactly as it is on the dashboard and the reports
    const { theirs } = await makeShop()
    await asMax.get(`/api/weekly-reports?person=${theirs._id}`).expect(404)
  })
})

describe('PATCH /api/weekly-reports/:id', () => {
  it('lets you fix your own words while nobody has replied', async () => {
    const { ella } = await makeShop()
    const report = await reportFor(ella)
    const asElla = await loginAs(ella)
    await Activity.deleteMany({})

    const res = await asElla.patch(`/api/weekly-reports/${report._id}`).send({ highlights: 'Sold four laptops' }).expect(200)
    assert.equal(res.body.report.highlights, 'Sold four laptops')

    const entry = await Activity.findOne({ action: 'weekly_report.updated' })
    assert.deepEqual(
      entry.changes.map((change) => [change.field, change.from, change.to]),
      [['highlights', 'Sold three laptops', 'Sold four laptops']],
    )

    // Nothing changed, nothing logged
    await asElla.patch(`/api/weekly-reports/${report._id}`).send({ highlights: 'Sold four laptops' }).expect(200)
    assert.equal(await Activity.countDocuments({ action: 'weekly_report.updated' }), 1)
  })

  it("won't change somebody else's, or move a report to another week", async () => {
    const { max, ella } = await makeShop()
    const hers = await reportFor(ella)

    // A manager may READ their team's report, but the words in it are not theirs to edit
    const refused = await (await loginAs(max)).patch(`/api/weekly-reports/${hers._id}`).send({ highlights: 'Mine now' }).expect(403)
    assert.match(refused.body.message, /your own report/)

    const moved = await (await loginAs(ella)).patch(`/api/weekly-reports/${hers._id}`).send({ week: lastWeek() }).expect(400)
    assert.match(moved.body.errors.week, /belongs to its week/)
  })

  it('is closed once it has been reviewed — the reply would be answering nothing', async () => {
    const { max, ella } = await makeShop()
    const report = await reportFor(ella, thisWeek(), {
      review: { by: { id: max._id, name: max.name }, comment: 'Nice one', at: new Date() },
    })

    const res = await (await loginAs(ella)).patch(`/api/weekly-reports/${report._id}`).send({ highlights: 'Rewritten' }).expect(409)
    assert.match(res.body.message, /has been reviewed/)
  })
})

describe('POST /api/weekly-reports/:id/review', () => {
  it('a manager replies to their employee’s week, and the log says whose', async () => {
    const { max, ella } = await makeShop()
    const report = await reportFor(ella)
    const asMax = await loginAs(max)
    await Activity.deleteMany({})

    const res = await asMax.post(`/api/weekly-reports/${report._id}/review`).send({ comment: 'Good week — thanks' }).expect(200)

    assert.equal(res.body.report.status, 'reviewed')
    assert.equal(res.body.report.review.by.name, 'Max Manager')
    assert.equal(res.body.report.review.comment, 'Good week — thanks')
    assert.ok(res.body.report.review.at)

    const entry = await Activity.findOne({ action: 'weekly_report.reviewed' })
    assert.equal(entry.area, 'reports')
    assert.equal(entry.actor.name, 'Max Manager')
    assert.deepEqual(entry.changes.map((change) => change.to), ['Ella Employee'])
  })

  it('needs the permission: an employee can write a report but not review one', async () => {
    const { ella, sam } = await makeShop()
    const report = await reportFor(sam)
    await (await loginAs(ella)).post(`/api/weekly-reports/${report._id}/review`).send({ comment: 'Looks fine' }).expect(403)
  })

  it('is never your own, and never twice', async () => {
    const { admin, max, ella } = await makeShop()
    const own = await reportFor(max)
    const asMax = await loginAs(max)

    const mine = await asMax.post(`/api/weekly-reports/${own._id}/review`).send({}).expect(403)
    assert.match(mine.body.message, /your own report/)

    const hers = await reportFor(ella)
    await asMax.post(`/api/weekly-reports/${hers._id}/review`).send({ comment: 'First' }).expect(200)
    // A second opinion would quietly overwrite the first one's words
    const twice = await (await loginAs(admin)).post(`/api/weekly-reports/${hers._id}/review`).send({ comment: 'Second' }).expect(409)
    assert.match(twice.body.message, /Max Manager has already reviewed/)
  })

  it('another team’s report is a 404, not a 403', async () => {
    const { max, theirs } = await makeShop()
    const report = await reportFor(theirs)

    const res = await (await loginAs(max)).post(`/api/weekly-reports/${report._id}/review`).send({}).expect(404)
    assert.equal(res.body.message, 'Report not found')
    // Word for word what an id that is nobody's answers, so nothing is given away
    const unknown = await (await loginAs(max)).post('/api/weekly-reports/6710c0ffee0000000000dead/review').send({}).expect(404)
    assert.equal(unknown.body.message, res.body.message)
  })
})

// ----- The two numbers Phase 25 added to the week itself -----
describe('the people side of a week', () => {
  it('counts the records written this week, and the leads whose FIRST order landed in it', async () => {
    const { max, ella } = await makeShop()
    const product = await createProduct({ priceCents: 1000, stock: 50 })
    const monday = new Date('2026-10-26T12:00:00.000Z') // 2026-W44
    const weekBefore = new Date('2026-10-20T12:00:00.000Z') // 2026-W43

    // Two records of Ella's: one written during the week, one before it
    await Customer.create([
      { name: 'New Person', email: 'new@example.com', owner: ella._id, createdBy: { id: ella._id, name: ella.name }, createdAt: monday },
      { name: 'Old Person', email: 'old@example.com', owner: ella._id, createdBy: { id: ella._id, name: ella.name }, createdAt: weekBefore },
    ])
    // Mongoose treats createdAt as immutable on save, so it is backdated in the collection
    await Customer.collection.updateOne({ email: 'new@example.com' }, { $set: { createdAt: monday } })
    await Customer.collection.updateOne({ email: 'old@example.com' }, { $set: { createdAt: weekBefore } })

    const order = (email, createdAt, number) => ({
      orderNumber: `ORD-${number}`,
      customer: { name: email, email },
      items: [{ product: product._id, name: 'P', sku: 'P', priceCents: 1000, quantity: 1 }],
      subtotalCents: 1000,
      totalCents: 1000,
      itemCount: 1,
      status: 'delivered',
      createdBy: { id: ella._id, name: ella.name },
      createdAt,
    })
    await Order.create([
      // The new person's first (and only) order is in the week → won this week
      order('new@example.com', monday, 50001),
      // The old person ordered the week BEFORE as well, so this week's order is not their first
      order('old@example.com', weekBefore, 50002),
      order('old@example.com', monday, 50003),
    ])

    const res = await (await loginAs(max)).get('/api/reports/weekly?week=2026-W44').expect(200)
    assert.deepEqual(res.body.people, { newCustomers: 1, leadsWon: 1 })
    // ...and the week before, for the comparison the page draws
    assert.deepEqual(res.body.previous.people, { newCustomers: 1, leadsWon: 1 })
  })

  it('counts only the customers in your scope', async () => {
    const { max, ella, theirs } = await makeShop()
    const monday = new Date('2026-10-26T12:00:00.000Z')
    await Customer.create([
      { name: 'Hers', email: 'hers@example.com', owner: ella._id, createdBy: { id: ella._id, name: ella.name } },
      { name: 'Theirs', email: 'theirs@example.com', owner: theirs._id, createdBy: { id: theirs._id, name: theirs.name } },
    ])
    await Customer.collection.updateMany({}, { $set: { createdAt: monday } })

    const team = await (await loginAs(max)).get('/api/reports/weekly?week=2026-W44').expect(200)
    assert.equal(team.body.people.newCustomers, 1) // not the other team's

    const shop = await (await loginAs((await makeShop()).admin)).get('/api/reports/weekly?week=2026-W44').expect(200)
    assert.equal(shop.body.people.newCustomers, 2)
  })
})
