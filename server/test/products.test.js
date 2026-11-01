import { describe, it, before, after, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { openTestDB, clearTestDB, closeTestDB, createUser, createProduct, loginAs } from './helpers.js'
import Product from '../src/models/Product.js'

// Tests for /api/products (API.md, section 7).

before(openTestDB)
beforeEach(clearTestDB)
after(closeTestDB)

const newProduct = { name: 'Wireless Mouse', sku: 'wm-100', category: 'Accessories', priceCents: 2499, stock: 10 }

describe('GET /api/products', () => {
  it('lists only active products by default; archived=true / all show the others', async () => {
    const asEmployee = await loginAs(await createUser({ role: 'employee' }))
    await createProduct({ name: 'Active one' })
    await createProduct({ name: 'Old one', isActive: false })

    const active = await asEmployee.get('/api/products').expect(200)
    assert.deepEqual(active.body.items.map((p) => p.name), ['Active one'])
    const archived = await asEmployee.get('/api/products?archived=true').expect(200)
    assert.deepEqual(archived.body.items.map((p) => p.name), ['Old one'])
    const all = await asEmployee.get('/api/products?archived=all').expect(200)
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

  it('filters by stock: running low (at or below its OWN reorder level) or out of stock', async () => {
    const asEmployee = await loginAs(await createUser())
    await createProduct({ name: 'Cables', stock: 8, reorderLevel: 20 }) // 8 cables: low for cables
    await createProduct({ name: 'Laptops', stock: 3, reorderLevel: 2 }) // 3 laptops: fine
    await createProduct({ name: 'Exactly at the level', stock: 5, reorderLevel: 5 })
    await createProduct({ name: 'Gone', stock: 0, reorderLevel: 0 }) // out of stock counts as low too
    await createProduct({ name: 'Archived', stock: 0, isActive: false })

    const names = async (query) => (await asEmployee.get(`/api/products${query}`).expect(200)).body.items.map((p) => p.name)
    assert.deepEqual(await names('?stock=low'), ['Cables', 'Exactly at the level', 'Gone'])
    assert.deepEqual(await names('?stock=out'), ['Gone'])
    assert.deepEqual(await names('?stock=out&archived=all'), ['Archived', 'Gone'])
    await asEmployee.get('/api/products?stock=plenty').expect(400)
  })

  it('treats a product saved before reorder levels existed as having the default (5)', async () => {
    const asEmployee = await loginAs(await createUser())
    const old = await createProduct({ name: 'Old product', stock: 4 })
    await Product.collection.updateOne({ _id: old._id }, { $unset: { reorderLevel: '' } }) // like a product from before Phase 13

    const res = await asEmployee.get('/api/products?stock=low').expect(200)
    assert.deepEqual(res.body.items.map((p) => p.name), ['Old product'])
    assert.equal(res.body.items[0].reorderLevel, 5) // Mongoose fills the default in when reading it
  })

  it('lists the categories A→Z', async () => {
    const asEmployee = await loginAs(await createUser())
    await createProduct({ category: 'Office' })
    await createProduct({ category: 'Audio' })
    await createProduct({ category: 'Audio' })

    const res = await asEmployee.get('/api/products/categories').expect(200)
    assert.deepEqual(res.body.categories, ['Audio', 'Office'])
  })

  it('gets one product, or 404', async () => {
    const asEmployee = await loginAs(await createUser())
    const product = await createProduct()
    const res = await asEmployee.get(`/api/products/${product.id}`).expect(200)
    assert.equal(res.body.product.sku, product.sku)
    await asEmployee.get('/api/products/6710c0ffee0000000000a001').expect(404)
  })
})

describe('POST /api/products', () => {
  it('creates a product, with the SKU in capitals', async () => {
    const asManager = await loginAs(await createUser({ role: 'manager' }))
    const res = await asManager.post('/api/products').send(newProduct).expect(201)
    assert.equal(res.body.product.sku, 'WM-100')
    assert.equal(res.body.product.isActive, true)
    assert.equal(res.body.product.stock, 10)
    assert.equal(res.body.product.reorderLevel, 5) // the default
  })

  it('takes a reorder level of its own', async () => {
    const asManager = await loginAs(await createUser({ role: 'manager' }))
    const res = await asManager.post('/api/products').send({ ...newProduct, reorderLevel: 20 }).expect(201)
    assert.equal(res.body.product.reorderLevel, 20)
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
      .send({ name: 'X', sku: 'has space', category: 'Audio', priceCents: 19.99, stock: -1, reorderLevel: 2.5 })
      .expect(400)
    assert.equal(res.body.errors.name, 'Name must be at least 2 characters')
    assert.equal(res.body.errors.sku, 'SKU: 2–30 letters, digits or dashes')
    assert.equal(res.body.errors.priceCents, 'Price must be in whole cents')
    assert.equal(res.body.errors.stock, "Stock can't be negative")
    assert.equal(res.body.errors.reorderLevel, 'Reorder level must be a whole number')
  })

  it('is refused for employees', async () => {
    // Employee is the lowest role there is now (viewer was removed in Phase 18), and adding
    // products is a manager's job — so this is the whole negative case.
    const agent = await loginAs(await createUser({ role: 'employee' }))
    await agent.post('/api/products').send({ ...newProduct, sku: 'X-EMPLOYEE' }).expect(403)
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

  it('changes the reorder level', async () => {
    const asManager = await loginAs(await createUser({ role: 'manager' }))
    const product = await createProduct()
    const res = await asManager.patch(`/api/products/${product.id}`).send({ reorderLevel: 12 }).expect(200)
    assert.equal(res.body.product.reorderLevel, 12)
  })

  it('refuses to type in the stock (400): it only changes with a reason', async () => {
    const asManager = await loginAs(await createUser({ role: 'manager' }))
    const product = await createProduct({ stock: 50, priceCents: 1000 })

    const res = await asManager.patch(`/api/products/${product.id}`).send({ stock: 7, priceCents: 1200 }).expect(400)
    assert.equal(res.body.errors.stock, "Stock can't be typed in here: use Adjust stock, so every change has a reason")

    // Nothing was saved, not even the price that came with it
    const after = await Product.findById(product.id)
    assert.equal(after.stock, 50)
    assert.equal(after.priceCents, 1000)
  })
})
