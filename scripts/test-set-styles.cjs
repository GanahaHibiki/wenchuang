/* Actual Set route with fake JSON filesystem only; never accesses personal data. */
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const { execFileSync } = require('node:child_process')
const source = fs.readFileSync('scripts/test-artists.cjs', 'utf8')
const context = { require, console, Buffer, process, __dirname: path.resolve('scripts'), module: { exports: {} } }
vm.runInNewContext(source.slice(0, source.indexOf(';(async () => {')) + '\nmodule.exports = { sandbox };', context)
const { sandbox } = context.module.exports
const json = value => JSON.parse(JSON.stringify(value))
const spec = (type, quantity, purchasePrice = 10) => ({ type, quantity, purchasePrice, originalPrice: 20, sequenceNumber: 1 })
const item = (productId, specifications, shopId, category = 'purchased') => ({ id: `item-${productId}`, productId, specifications, shopId, category })
const initial = {
  version: '1.0', lastModified: '2026-01-01', nextOrderSequence: 4,
  shops: [{ id: 'a', name: '店铺A' }, { id: 'b', name: '店铺B' }],
  products: [
    ['legacy', '旧未分类', undefined], ['empty', '空分类', ''], ['salt', '盐系商品', '盐系'],
    ['cute', '可爱商品', '可爱系'], ['repeat-a', '重复试吃', '食物系'], ['repeat-new', '重复试吃', '可爱系'],
    ['repeat-b', '重复试吃', '复古系'], ['other', '其他商品', '其他'], ['small', '不足门槛', '花卉系'], ['gift', '盐系赠品', '盐系'],
  ].map(([id, name, style]) => ({ id, name, style, imagePath: `${id}.png`, thumbnailPath: `${id}.jpg`, createdAt: '2026-01-01' })),
  orders: [
    { id: 'o1', sequenceNumber: 1, shopId: 'a', createdAt: '2026-01-01', items: [
      item('legacy', [spec('大食量set', 1)]), item('empty', [spec('大食量set', 1)]), item('salt', [spec('大食量set', 1)]),
      item('cute', [spec('小食量set', 1)]), item('repeat-a', [spec('试吃set', 3, 10)]), item('other', [spec('大食量set', 1)]),
      item('small', [spec('试吃set', 4)]), item('gift', [spec('大食量set', 1)], undefined, 'gift'),
    ] },
    { id: 'o2', sequenceNumber: 2, orderType: 'group', shopId: 'GROUP', shopIds: ['a', 'b'], createdAt: '2026-01-02', items: [
      item('repeat-new', [spec('试吃set', 2, 12)], 'a'), item('repeat-b', [spec('试吃set', 5, 30)], 'b'),
    ] },
    { id: 'o3', sequenceNumber: 3, shopId: 'a', createdAt: '2026-01-03', items: [] },
  ],
  productLinks: [{ id: 'linked', productIds: ['salt', 'repeat-b'] }],
}

;(async () => {
  const test = sandbox(initial)
  const get = query => test.run('products', 'get', '/set-products', { query })
  const all = await get({})
  const previousSource = execFileSync('git', ['show', 'HEAD:server/routes/products.ts'], { encoding: 'utf8' })
  const before = sandbox(initial, { [path.resolve('server/routes/products.ts')]: previousSource })
  assert.deepEqual(json(all.data), json((await before.run('products', 'get', '/set-products')).data), 'Default Set response is unchanged')
  const cases = [
    ['食物系', ['empty', 'legacy', 'repeat-a']], ['盐系', ['gift', 'salt']], ['可爱系', ['cute', 'repeat-a']],
    ['复古系', ['repeat-b']], ['其他', ['other']], ['花卉系', []],
  ]
  for (const [style, expected] of cases) {
    const result = await get({ style })
    assert.equal(result.status, 200)
    assert.equal(result.reads, 1)
    assert.equal(result.writes, 0)
    assert.equal(result.images, 0)
    assert.deepEqual(json(result.data.map(row => row.productId)).sort(), expected)
    for (const row of result.data) {
      assert.deepEqual(json(row), json(all.data.find(original => original.productId === row.productId)), 'Filtering must not change quantities, prices or representative images')
    }
  }
  const cute = await get({ style: '可爱系' })
  const repeated = cute.data.find(row => row.productId === 'repeat-a')
  assert.equal(repeated.试吃set, 5, 'Aggregate all same-shop/name history before applying the Set threshold')
  assert.deepEqual(json(repeated.purchasePrices.试吃set), [10, 12])
  for (const style of ['', '全部', '食物系 ', ['盐系'], {}, null]) {
    const result = await get({ style })
    assert.equal(result.status, 400)
    assert.equal(result.reads + result.writes, 0)
  }
  assert.deepEqual(json(test.db()), json(initial), 'No classification repair, order writes or image operations')
  console.log('PASS: six Set categories/default food, gifts/group orders, aggregate-before-threshold/price preservation, shop isolation/no linked-style leakage, unchanged default response, invalid style400 and single snapshot/no writes')
})().catch(error => { console.error(error); process.exitCode = 1 })
