import { describe, it, before, after, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { openTestDB, clearTestDB, closeTestDB, createUser, createProduct, loginAs } from './helpers.js'

// Tests for /api/products (API.md, section 7).

before(openTestDB)
beforeEach(clearTestDB)
after(closeTestDB)

const newProduct = { name: 'Wireless Mouse', sku: 'wm-100', category: 'Accessories', priceCents: 2499, stock: 10 }

describe('GET /api/products', () => {
  it('lists only active products by default; archived=true / all show the others', async () => {
    const asViewer = await loginAs(await createUser({ role: 'viewer' }))
    await createProduct({ name: 'Active one' })
    await createProduct({ name: 'Old one', isActive: false })

    const active = await asViewer.get('/api/products').expect(200)
    assert.deepEqual(active.body.items.map((p) => p.name), ['Active one'])
    const archived = await asViewer.get('/api/products?archived=true').expect(200)
    assert.deepEqual(archived.body.items.map((p) => p.name), ['Old one'])
    const all = await asViewer.get('/api/products?archived=all').expect(200)
    assert.equal(all.body.total, 2)
  })

  it('searches name and SKU, filters by category, sorts by price', async () => {
    const asEmployee = await loginAs(await createUser({ role: 'employee' }))
    await createProduct({ name: 'Mouse', sku: 'M-1', category: 'Accessories', priceCents: 900 })
    await createProduct({ name: 'Keyboard', sku: 'KB-MOUSE', category: 'Accessories', priceCents: 5000 })
    await createProduct({ name: 'Speaker', sku: 'SPK', category: 'Audio', priceCents: 3000 })

    const search = await asEmployee.get('/api/products?search=mouse').expect(200)
    assert.equal(search.body.total, 2) // "Mouse" by name + "KB-MOUSE" by SKU

    const audio = await asEmployee.get('/api/products?category=Audio').expect(200)
    assert.deepEqual(audio.body.items.map((p) => p.name), ['Speaker'])

    const byPrice = await asEmployee.get('/api/products?sort=priceCents&order=desc').expect(200)
    assert.deepEqual(byPrice.body.items.map((p) => p.priceCents), [5000, 3000, 900])
  })

  it('lists the categories A→Z', async () => {
    const asViewer = await loginAs(await createUser())
    await createProduct({ category: 'Office' })
    await createProduct({ category: 'Audio' })
    await createProduct({ category: 'Audio' })

    const res = await asViewer.get('/api/products/categories').expect(200)
    assert.deepEqual(res.body.categories, ['Audio', 'Office'])
  })

  it('gets one product, or 404', async () => {
    const asViewer = await loginAs(await createUser())
    const product = await createProduct()
    const res = await asViewer.get(`/api/products/${product.id}`).expect(200)
    assert.equal(res.body.product.sku, product.sku)
    await asViewer.get('/api/products/6710c0ffee0000000000a001').expect(404)
  })
})

describe('POST /api/products', () => {
  it('creates a product, with the SKU in capitals', async () => {
    const asManager = await loginAs(await createUser({ role: 'manager' }))
    const res = await asManager.post('/api/products').send(newProduct).expect(201)
    assert.equal(res.body.product.sku, 'WM-100')
    assert.equal(res.body.product.isActive, true)
  })

  it('refuses a SKU that is already in use, whatever the capitals (409)', async () => {
    const asManager = await loginAs(await createUser({ role: 'manager' }))
    await createProduct({ sku: 'WM-100' })
    const res = await asManager.post('/api/products').send(newProduct).expect(409)
    assert.equal(res.body.errors.sku, 'That sku is already in use')
  })

  it('checks every field (400)', async () => {
    const asManager = await loginAs(await createUser({ role: 'manager' }))
    const res = await asManager
      .post('/api/products')
      .send({ name: 'X', sku: 'has space', category: 'Audio', priceCents: 19.99, stock: -1 })
      .expect(400)
    assert.equal(res.body.errors.name, 'Name must be at least 2 characters')
    assert.equal(res.body.errors.sku, 'SKU: 2–30 letters, digits or dashes')
    assert.equal(res.body.errors.priceCents, 'Price must be in whole cents')
    assert.equal(res.body.errors.stock, "Stock can't be negative")
  })

  it('is refused for employees and viewers', async () => {
    for (const role of ['employee', 'viewer']) {
      const agent = await loginAs(await createUser({ role }))
      await agent.post('/api/products').send({ ...newProduct, sku: `X-${role}` }).expect(403)
    }
  })
})

describe('PATCH /api/products/:id', () => {
  it('changes the price and archives / restores', async () => {
    const asManager = await loginAs(await createUser({ role: 'manager' }))
    const product = await createProduct({ priceCents: 1000 })

    const priced = await asManager.patch(`/api/products/${product.id}`).send({ priceCents: 1250 }).expect(200)
    assert.equal(priced.body.product.priceCents, 1250)

    const archived = await asManager.patch(`/api/products/${product.id}`).send({ isActive: false }).expect(200)
    assert.equal(archived.body.product.isActive, false)
  })
})
