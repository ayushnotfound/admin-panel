import { describe, it, before, after, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { openTestDB, clearTestDB, closeTestDB, createUser, createProduct, loginAs } from './helpers.js'
import Discount from '../src/models/Discount.js'
import Order from '../src/models/Order.js'
import Setting from '../src/models/Setting.js'
import Activity from '../src/models/Activity.js'

// Discount codes and tax (API.md, sections 8, 12 and 14).
//
// The sum that has to hold everywhere: subtotal − discount + tax = total.
// Tax is charged on what the customer really pays, so AFTER the discount.

before(openTestDB)
beforeEach(clearTestDB)
after(closeTestDB)

const customer = { name: 'Sam Shopper', email: 'sam@example.com' }
const DAY_MS = 24 * 60 * 60 * 1000

// The shop's tax rate, in basis points (850 = 8.5%)
const setTaxRate = (taxRateBasisPoints) => Setting.findOneAndUpdate({}, { taxRateBasisPoints }, { upsert: true })

const makeDiscount = (fields) => Discount.create({ code: 'SAVE10', type: 'percent', value: 1000, ...fields })

describe('discount codes on an order', () => {
  it('takes a percentage off, and the four numbers add up', async () => {
    const agent = await loginAs(await createUser({ role: 'employee' }))
    const product = await createProduct({ priceCents: 10000, stock: 10 })
    await makeDiscount({}) // 10% off

    const res = await agent
      .post('/api/orders')
      .send({ customer, items: [{ productId: product.id, quantity: 1 }], discountCode: 'save10' }) // lower case works
      .expect(201)

    const order = res.body.order
    assert.equal(order.subtotalCents, 10000)
    assert.equal(order.discountCents, 1000)
    assert.equal(order.taxCents, 0) // this shop charges no tax yet
    assert.equal(order.totalCents, 9000)
    // A COPY of the code, so switching it off later can't change what this order says
    assert.deepEqual(order.discount, { code: 'SAVE10', type: 'percent', value: 1000, description: '' })
  })

  it('takes a fixed amount off, and never more than the order is worth', async () => {
    const agent = await loginAs(await createUser({ role: 'employee' }))
    const cheap = await createProduct({ priceCents: 300, stock: 10 })
    await makeDiscount({ code: 'FIVER', type: 'fixed', value: 500 }) // $5 off a $3 order

    const res = await agent
      .post('/api/orders')
      .send({ customer, items: [{ productId: cheap.id, quantity: 1 }], discountCode: 'FIVER' })
      .expect(201)

    assert.equal(res.body.order.discountCents, 300) // not 500
    assert.equal(res.body.order.totalCents, 0) // free, never below zero
  })

  it('charges tax on what is left AFTER the discount', async () => {
    const agent = await loginAs(await createUser({ role: 'employee' }))
    const product = await createProduct({ priceCents: 10000, stock: 10 })
    await setTaxRate(850) // 8.5%
    await makeDiscount({})

    const res = await agent
      .post('/api/orders')
      .send({ customer, items: [{ productId: product.id, quantity: 1 }], discountCode: 'SAVE10' })
      .expect(201)

    const order = res.body.order
    assert.equal(order.subtotalCents, 10000)
    assert.equal(order.discountCents, 1000)
    assert.equal(order.taxCents, 765) // 8.5% of $90, not of $100
    assert.equal(order.totalCents, 9765)
    assert.equal(order.taxRateBasisPoints, 850) // copied onto the order
    assert.equal(order.subtotalCents - order.discountCents + order.taxCents, order.totalCents)
  })

  it('adds tax without a code too, and rounds to whole cents', async () => {
    const agent = await loginAs(await createUser({ role: 'employee' }))
    const product = await createProduct({ priceCents: 999, stock: 10 })
    await setTaxRate(850)

    const res = await agent.post('/api/orders').send({ customer, items: [{ productId: product.id, quantity: 1 }] }).expect(201)
    // 8.5% of 999 = 84.915 → 85
    assert.equal(res.body.order.taxCents, 85)
    assert.equal(res.body.order.totalCents, 1084)
    assert.equal(res.body.order.discount, null)
  })

  it('counts a use, and refuses the code once it is used up', async () => {
    const agent = await loginAs(await createUser({ role: 'employee' }))
    const product = await createProduct({ priceCents: 1000, stock: 10 })
    await makeDiscount({ code: 'FIRST2', maxUses: 2 })

    const body = { customer, items: [{ productId: product.id, quantity: 1 }], discountCode: 'FIRST2' }
    await agent.post('/api/orders').send(body).expect(201)
    await agent.post('/api/orders').send(body).expect(201)

    const used = await agent.post('/api/orders').send(body).expect(409)
    assert.match(used.body.message, /has been used up/)
    assert.equal((await Discount.findOne({ code: 'FIRST2' })).usedCount, 2)

    // The refused order was NOT created, and its stock was given back
    assert.equal(await Order.countDocuments(), 2)
    assert.equal((await createProduct({ priceCents: 1 }), (await agent.get(`/api/products/${product.id}`)).body.product.stock), 8)
  })

  it("can't be used more often than allowed, even by two tills at the same moment", async () => {
    const agent = await loginAs(await createUser({ role: 'employee' }))
    const product = await createProduct({ priceCents: 1000, stock: 10 })
    await makeDiscount({ code: 'ONLYONE', maxUses: 1 })

    const body = { customer, items: [{ productId: product.id, quantity: 1 }], discountCode: 'ONLYONE' }
    const [a, b] = await Promise.all([agent.post('/api/orders').send(body), agent.post('/api/orders').send(body)])

    assert.deepEqual([a.status, b.status].sort(), [201, 409])
    assert.equal((await Discount.findOne({ code: 'ONLYONE' })).usedCount, 1)
  })

  it('refuses a code that is switched off, not started, expired or below its minimum', async () => {
    const agent = await loginAs(await createUser({ role: 'employee' }))
    const product = await createProduct({ priceCents: 1000, stock: 50 })
    const order = (code, quantity = 1) => ({ customer, items: [{ productId: product.id, quantity }], discountCode: code })

    await makeDiscount({ code: 'OFF', isActive: false })
    await makeDiscount({ code: 'LATER', startsAt: new Date(Date.now() + DAY_MS) })
    await makeDiscount({ code: 'GONE', endsAt: new Date(Date.now() - DAY_MS) })
    await makeDiscount({ code: 'BIGSPEND', minSubtotalCents: 5000 })

    assert.match((await agent.post('/api/orders').send(order('OFF')).expect(409)).body.message, /no longer active/)
    assert.match((await agent.post('/api/orders').send(order('LATER')).expect(409)).body.message, /isn't valid yet/)
    assert.match((await agent.post('/api/orders').send(order('GONE')).expect(409)).body.message, /has expired/)
    assert.match((await agent.post('/api/orders').send(order('BIGSPEND')).expect(409)).body.message, /at least 50\.00/)

    // ...but a big enough order takes the same code
    await agent.post('/api/orders').send(order('BIGSPEND', 5)).expect(201)
    // None of the refusals counted a use, or left stock missing
    assert.equal((await Discount.findOne({ code: 'BIGSPEND' })).usedCount, 1)
    assert.equal((await agent.get(`/api/products/${product.id}`)).body.product.stock, 45)
  })

  it('refuses a code that does not exist, as a field error', async () => {
    const agent = await loginAs(await createUser({ role: 'employee' }))
    const product = await createProduct({ priceCents: 1000, stock: 10 })

    const res = await agent
      .post('/api/orders')
      .send({ customer, items: [{ productId: product.id, quantity: 1 }], discountCode: 'NOPE' })
      .expect(400)
    assert.match(res.body.errors.discountCode, /no code NOPE/)
    assert.equal(await Order.countDocuments(), 0)
  })

  it('logs the code with the order', async () => {
    const agent = await loginAs(await createUser({ role: 'employee' }))
    const product = await createProduct({ priceCents: 1000, stock: 10 })
    await makeDiscount({})
    await Activity.deleteMany({})

    await agent
      .post('/api/orders')
      .send({ customer, items: [{ productId: product.id, quantity: 1 }], discountCode: 'SAVE10' })
      .expect(201)

    const entry = await Activity.findOne({ action: 'order.created' })
    const changes = Object.fromEntries(entry.changes.map((change) => [change.field, change.to]))
    assert.equal(changes.discount, 'SAVE10')
  })
})

describe('refunds with a discount and tax', () => {
  it('gives back the share the customer really paid', async () => {
    const agent = await loginAs(await createUser({ role: 'manager' }))
    const product = await createProduct({ priceCents: 10000, stock: 10 })
    await setTaxRate(850)
    await makeDiscount({})

    // 2 × $100 = $200, −10% = $180, +8.5% tax = $195.30
    let order = (
      await agent
        .post('/api/orders')
        .send({ customer, items: [{ productId: product.id, quantity: 2 }], discountCode: 'SAVE10' })
        .expect(201)
    ).body.order
    assert.equal(order.totalCents, 19530)

    for (const status of ['paid', 'shipped', 'delivered']) {
      order = (await agent.patch(`/api/orders/${order.id}/status`).send({ status }).expect(200)).body.order
    }

    // One of the two comes back → half of what was paid, not half of the shelf price
    const res = await agent
      .post(`/api/orders/${order.id}/returns`)
      .send({ items: [{ productId: product.id, quantity: 1 }], reason: 'not_needed', restock: true })
      .expect(201)

    assert.equal(res.body.order.refundedCents, 9765) // half of $195.30
    assert.equal(res.body.order.returns[0].items[0].refundCents, 9765)
  })

  it('never refunds more than the order cost, however the cents round', async () => {
    const agent = await loginAs(await createUser({ role: 'manager' }))
    const odd = await createProduct({ priceCents: 333, stock: 10 })
    await setTaxRate(733) // an awkward rate, to make the rounding bite

    let order = (
      await agent.post('/api/orders').send({ customer, items: [{ productId: odd.id, quantity: 3 }] }).expect(201)
    ).body.order
    for (const status of ['paid', 'shipped', 'delivered']) {
      order = (await agent.patch(`/api/orders/${order.id}/status`).send({ status }).expect(200)).body.order
    }

    // Everything back, one item at a time — the three refunds must never add up to more
    // than the order's total
    for (let n = 0; n < 3; n++) {
      const res = await agent
        .post(`/api/orders/${order.id}/returns`)
        .send({ items: [{ productId: odd.id, quantity: 1 }], reason: 'other', restock: true })
        .expect(201)
      assert.ok(
        res.body.order.refundedCents <= order.totalCents,
        `refunded ${res.body.order.refundedCents} of ${order.totalCents}`,
      )
    }

    const final = await Order.findById(order.id)
    assert.equal(final.returnState ?? 'full', 'full')
    assert.equal(final.refundedCents, order.totalCents) // the whole order, to the cent
  })
})

describe('GET /api/discounts', () => {
  it('lists codes, newest first, and searches them', async () => {
    const agent = await loginAs(await createUser({ role: 'manager' }))
    await makeDiscount({ code: 'AUTUMN', description: 'Autumn campaign' })
    await makeDiscount({ code: 'WINTER', description: 'Winter campaign' })
    await makeDiscount({ code: 'OLD', isActive: false })

    const all = await agent.get('/api/discounts').expect(200)
    assert.equal(all.body.total, 3)

    const active = await agent.get('/api/discounts?status=active').expect(200)
    assert.equal(active.body.total, 2)

    const search = await agent.get('/api/discounts?search=autumn').expect(200)
    assert.equal(search.body.items[0].code, 'AUTUMN')
  })

  it('needs manage_discounts — an employee gets 403', async () => {
    const agent = await loginAs(await createUser({ role: 'employee' }))
    await agent.get('/api/discounts').expect(403)
  })
})

describe('POST /api/discounts', () => {
  it('creates a code in capitals and logs it', async () => {
    const agent = await loginAs(await createUser({ role: 'manager', name: 'Max Manager' }))
    await Activity.deleteMany({})

    const res = await agent
      .post('/api/discounts')
      .send({ code: ' spring-25 ', description: 'Spring sale', type: 'percent', value: 2500, maxUses: 100 })
      .expect(201)

    assert.equal(res.body.discount.code, 'SPRING-25')
    assert.equal(res.body.discount.usedCount, 0)
    assert.equal(res.body.discount.isActive, true)
    assert.equal(res.body.discount.startsAt, null)

    const entry = await Activity.findOne({ action: 'discount.created' })
    assert.equal(entry.area, 'discounts')
    assert.equal(entry.target.label, 'SPRING-25')
    assert.equal(entry.actor.name, 'Max Manager')
  })

  it('refuses a duplicate code', async () => {
    const agent = await loginAs(await createUser({ role: 'manager' }))
    await makeDiscount({})
    const res = await agent.post('/api/discounts').send({ code: 'SAVE10', type: 'fixed', value: 100 }).expect(409)
    assert.match(res.body.message, /already in use/)
  })

  it('checks the fields', async () => {
    const agent = await loginAs(await createUser({ role: 'manager' }))

    const short = await agent.post('/api/discounts').send({ code: 'AB', type: 'percent', value: 100 }).expect(400)
    assert.match(short.body.errors.code, /3–24/)

    const tooMuch = await agent.post('/api/discounts').send({ code: 'HUGE', type: 'percent', value: 12000 }).expect(400)
    assert.match(tooMuch.body.errors.value, /more than 100%/)

    // ...but 12000 cents off is a perfectly good fixed discount
    await agent.post('/api/discounts').send({ code: 'HUGE', type: 'fixed', value: 12000 }).expect(201)

    const backwards = await agent
      .post('/api/discounts')
      .send({ code: 'DATES', type: 'fixed', value: 100, startsAt: '2026-12-01', endsAt: '2026-11-01' })
      .expect(400)
    assert.match(backwards.body.errors.endsAt, /start must be before/)

    const noType = await agent.post('/api/discounts').send({ code: 'NOTYPE', value: 100 }).expect(400)
    assert.ok(noType.body.errors.type)
  })
})

describe('PATCH /api/discounts/:id', () => {
  it('switches a code off and logs the change', async () => {
    const agent = await loginAs(await createUser({ role: 'manager' }))
    const discount = await makeDiscount({})
    await Activity.deleteMany({})

    const res = await agent.patch(`/api/discounts/${discount.id}`).send({ isActive: false, value: 1500 }).expect(200)
    assert.equal(res.body.discount.isActive, false)
    assert.equal(res.body.discount.value, 1500)

    const entry = await Activity.findOne({ action: 'discount.updated' })
    assert.deepEqual(entry.changes.map((change) => change.field).sort(), ['isActive', 'value'])
  })

  it("refuses to rename a code, because old orders name it", async () => {
    const agent = await loginAs(await createUser({ role: 'manager' }))
    const discount = await makeDiscount({})
    const res = await agent.patch(`/api/discounts/${discount.id}`).send({ code: 'NEWNAME' }).expect(400)
    assert.match(res.body.errors.code, /switch this one off/)
  })

  it('writes no log entry when nothing changed, and 404s for an unknown id', async () => {
    const agent = await loginAs(await createUser({ role: 'manager' }))
    const discount = await makeDiscount({ description: 'Same' })
    await Activity.deleteMany({})

    await agent.patch(`/api/discounts/${discount.id}`).send({ description: 'Same' }).expect(200)
    assert.equal(await Activity.countDocuments({ action: 'discount.updated' }), 0)

    await agent.patch('/api/discounts/0123456789abcdef01234567').send({ isActive: false }).expect(404)
  })
})

describe('POST /api/discounts/check', () => {
  it('tells the till what a code would take off, without using it up', async () => {
    const agent = await loginAs(await createUser({ role: 'employee' }))
    await makeDiscount({ description: '10% off' })

    const res = await agent.post('/api/discounts/check').send({ code: 'save10', subtotalCents: 4998 }).expect(200)
    assert.equal(res.body.discountCents, 500) // 10% of $49.98, rounded
    assert.deepEqual(res.body.discount, { code: 'SAVE10', type: 'percent', value: 1000, description: '10% off' })

    // Only a question — nothing was claimed
    assert.equal((await Discount.findOne({ code: 'SAVE10' })).usedCount, 0)
  })

  it('gives the same reasons as creating the order would', async () => {
    const agent = await loginAs(await createUser({ role: 'employee' }))
    await makeDiscount({ code: 'BIGSPEND', minSubtotalCents: 5000 })

    const small = await agent.post('/api/discounts/check').send({ code: 'BIGSPEND', subtotalCents: 1000 }).expect(409)
    assert.match(small.body.message, /at least 50\.00/)

    const missing = await agent.post('/api/discounts/check').send({ code: 'NOPE', subtotalCents: 1000 }).expect(404)
    assert.match(missing.body.message, /no code NOPE/)
  })

  it('is open to anyone who may take an order', async () => {
    await makeDiscount({})
    // Which, since Phase 18 removed the viewer role, is everybody who can log in: employee is
    // the lowest role and it has create_orders. (The old half of this test checked that a
    // viewer was refused; there is no such role any more — see legacyViewers.test.js.)
    const asEmployee = await loginAs(await createUser({ role: 'employee' }))
    await asEmployee.post('/api/discounts/check').send({ code: 'SAVE10', subtotalCents: 1000 }).expect(200)
  })
})

describe('the tax rate in the settings', () => {
  it('is saved in basis points and refuses more than 100%', async () => {
    const agent = await loginAs(await createUser({ role: 'admin' }))

    const res = await agent.patch('/api/settings').send({ taxRateBasisPoints: 2000, taxLabel: 'VAT' }).expect(200)
    assert.equal(res.body.settings.taxRateBasisPoints, 2000)
    assert.equal(res.body.settings.taxLabel, 'VAT')

    const tooHigh = await agent.patch('/api/settings').send({ taxRateBasisPoints: 10001 }).expect(400)
    assert.match(tooHigh.body.errors.taxRateBasisPoints, /more than 100%/)

    const fraction = await agent.patch('/api/settings').send({ taxRateBasisPoints: 8.5 }).expect(400)
    assert.match(fraction.body.errors.taxRateBasisPoints, /whole number/)
  })

  it('starts at 0, so a shop that charges no tax prints no tax line', async () => {
    const agent = await loginAs(await createUser({ role: 'employee' }))
    const product = await createProduct({ priceCents: 1000, stock: 5 })

    const res = await agent.post('/api/orders').send({ customer, items: [{ productId: product.id, quantity: 1 }] }).expect(201)
    assert.equal(res.body.order.taxCents, 0)
    assert.equal(res.body.order.totalCents, 1000)
  })
})
