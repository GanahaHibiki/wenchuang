/* Real routes/database with fake JSON filesystem; no real user data or backend. */
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const ts = require('typescript')
const source = fs.readFileSync('scripts/test-artists.cjs', 'utf8')
const context = { require, console, Buffer, process, __dirname: path.resolve('scripts'), module: { exports: {} } }
vm.runInNewContext(source.slice(0, source.indexOf(';(async () => {')) + '\nmodule.exports = { sandbox };', context)
const { sandbox } = context.module.exports
const json = value => JSON.parse(JSON.stringify(value))
const spec = (type, quantity, purchasePrice) => ({ type, quantity, purchasePrice, originalPrice: 20, sequenceNumber: 1 })
const item = (id, productId, category, specifications, shopId) => ({ id, productId, category, specifications, shopId })
const initial = {
  version: '1.0', nextOrderSequence: 4, lastModified: '2026-01-01',
  shops: [{ id: 'a', name: '店铺A' }, { id: 'b', name: '店铺B' }],
  products: [
    ['a1', '相同商品', '作者甲', '盐系'], ['a2', '相同商品', '', '盐系'], ['b1', '相同商品', undefined, '可爱系'],
    ['gift', '仅礼品Set', '  ', '食物系'], ['alpha', 'only-alpha', 'Writer', '盐系'], ['beta', 'only-beta', undefined, '可爱系'],
    ['orphan', '无订单商品', undefined, '食物系'],
  ].map(([id, name, artist, style], index) => ({ id, name, artist, style, imagePath: `${id}.png`, thumbnailPath: `${id}.jpg`, createdAt: `2026-01-0${index + 1}` })),
  orders: [
    { id: 'o1', sequenceNumber: 1, shopId: 'a', createdAt: '2026-01-01', items: [
      item('a1-p', 'a1', 'purchased', [spec('大食量set', 2, 12), spec('小食量set', 1, 0), spec('试吃set', 5)]),
      item('a1-g', 'a1', 'gift', [spec('大食量set', 1, 999)]), item('gift-only', 'gift', 'smallGift', [spec('小食量set', 1, 999)]),
      item('alpha-i', 'alpha', 'purchased', []),
    ] },
    { id: 'o2', sequenceNumber: 2, orderType: 'group', shopId: 'GROUP', shopIds: ['a', 'b'], createdAt: '2026-01-02', items: [
      item('a2-p', 'a2', 'purchased', [spec('大食量set', 1, 10), spec('小食量set', 0, 50)], 'a'),
      item('b1-p', 'b1', 'purchased', [spec('大食量set', 1, 70)], 'b'), item('beta-i', 'beta', 'gift', [], 'b'),
    ] },
    { id: 'o3', sequenceNumber: 3, shopId: 'a', createdAt: '2026-01-03', items: [
      item('a1-more', 'a1', 'purchased', [spec('大食量set', 1, 12), spec('小食量set', 1, 5), spec('试吃set', 1, 3), spec('大食量set', 1, -1)]),
    ] },
  ],
  productLinks: [{ id: 'linked', productIds: ['alpha', 'beta'] }],
}

;(async () => {
  const test = sandbox(initial)
  const sets = await test.run('products', 'get', '/set-products')
  assert.equal(sets.reads, 1)
  assert.equal(sets.writes, 0)
  const a = sets.data.find(row => row.shopName === '店铺A' && row.productName === '相同商品')
  assert.deepEqual(json(a.purchasePrices), { 大食量set: [10, 12], 小食量set: [0, 5], 试吃set: [3] })
  assert.deepEqual([a.大食量set, a.小食量set, a.试吃set], [6, 2, 6], 'Legacy quantity aggregation still includes gifts')
  assert.deepEqual(json(sets.data.find(row => row.shopName === '店铺B').purchasePrices.大食量set), [70])
  assert.deepEqual(json(sets.data.find(row => row.productName === '仅礼品Set').purchasePrices), { 大食量set: [], 小食量set: [], 试吃set: [] })
  const search = query => test.run('products', 'get', '/search', { query })
  const ids = result => json(result.data.map(product => product.id)).sort()
  let result = await search({ missingArtist: 'true' })
  assert.deepEqual(ids(result), ['a2', 'b1', 'beta', 'gift'])
  assert.equal(result.reads, 1)
  assert.equal(result.writes, 0)
  assert.deepEqual(ids(await search({ type: 'shopName', keyword: '店铺A', exact: 'true', missingArtist: 'true' })), ['a2', 'gift'])
  assert.deepEqual(ids(await search({ type: 'productName', keyword: '相同', style: '可爱系', missingArtist: 'true' })), ['b1'])
  assert.deepEqual(ids(await search({ type: 'artist', keyword: 'Writer', missingArtist: 'true' })), [])
  assert.deepEqual(json((await search({ missingArtist: 'false' })).data), json((await search({})).data))
  assert.deepEqual(ids(await search({ keyword: 'only-alpha', groupRelated: 'true', missingArtist: 'true' })), [])
  assert.deepEqual(ids(await search({ keyword: 'only-beta', style: '盐系', groupRelated: 'true', missingArtist: 'true' })), [])
  result = await search({ keyword: 'only-beta', style: '可爱系', groupRelated: 'true', missingArtist: 'true' })
  assert.equal(result.data.length, 1)
  assert.deepEqual(json(result.data[0].linkedProducts.map(product => product.id)), ['alpha', 'beta'])
  for (const missingArtist of ['yes', '', ['true'], null]) {
    result = await search({ missingArtist })
    assert.equal(result.status, 400)
    assert.equal(result.reads + result.writes, 0)
  }
  assert.deepEqual(json(test.db()), json(initial), 'Queries do not mutate prices, artists, relations or orders')
  const module = { exports: {} }
  vm.runInNewContext(ts.transpileModule(fs.readFileSync('src/utils/createdOrderNavigation.ts', 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText, { module, exports: module.exports, URLSearchParams })
  const calls = []
  module.exports.openCreatedOrder((...args) => calls.push(args), 'id with &?')
  assert.equal(new URL(calls[0][0], 'http://localhost').searchParams.get('focusOrder'), 'id with &?')
  assert.equal(calls[0][1].replace, true)
  assert.equal(calls[1][0], '/orders/id%20with%20%26%3F')
  console.log('PASS: Set purchased unit prices/zero/dedup/group isolation; legacy counts/gifts; missing artist+name/shop/style/group AND; query validation/no writes; creation replaces form with a focused overview history entry')
})().catch(error => { console.error(error); process.exitCode = 1 })
