/* Real route/service code with synthetic JSON filesystem only; no personal data. */
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const source = fs.readFileSync('scripts/test-artists.cjs', 'utf8')
const context = { require, console, Buffer, process, __dirname: path.resolve('scripts'), module: { exports: {} } }
vm.runInNewContext(source.slice(0, source.indexOf(';(async () => {')) + '\nmodule.exports = { sandbox, fixture };', context)
const { sandbox, fixture } = context.module.exports
const json = value => JSON.parse(JSON.stringify(value))
const spec = (type, originalPrice, extra = {}) => ({ type, originalPrice, quantity: 1, sequenceNumber: 1, ...extra })

;(async () => {
  const initial = fixture()
  initial.orders[0].items[0].specifications = [
    spec('折页', 8), spec('卡头', 2, { sequenceNumber: 1 }), spec('卡头', 3, { sequenceNumber: 2 }),
    spec('其他贴纸', 4, { customType: ' 花朵 ' }), spec('其他贴纸', 6, { customType: '圆形' }),
    spec('卡背', 0), spec('吊牌', -1), spec('磨砂盒', null),
  ]
  initial.orders[1].items[0].specifications = [spec('折页', 8), spec('大食量set', 12), spec('其他贴纸', 4, { customType: '花朵' })]
  // Same product used as gifts and small gifts must contribute to the same specification history.
  initial.orders[0].items.push({ id: 'gift-sun', productId: 'a1', category: 'gift', specifications: [spec('折页', 9)] })
  initial.orders[0].items.push({ id: 'small-sun', productId: 'a1', category: 'smallGift', specifications: [spec('大食量set', 12)] })
  initial.orders[1].items[1].specifications = [spec('大食量set', 999), spec('其他贴纸', 100, { customType: '花朵' })]
  // Use an entirely different shop spelling from fixture's intentional case duplicate.
  initial.shops.find(shop => shop.id === 'a-case').name = '店铺A分店'
  initial.productLinks = [{ id: 'linked', productIds: ['a1', 'b1'] }]
  const test = sandbox(initial)
  const lookup = (shopName = '店铺A', productName = 'Sun') => test.run('products', 'get', '/original-prices', { query: { shopName, productName } })
  let result = await lookup(' 店铺a ', ' sUN ')
  assert.equal(result.status, 200)
  assert.equal(result.reads, 1)
  assert.equal(result.writes, 0)
  assert.equal(result.images, 0)
  const prices = Object.fromEntries(json(result.data).map(record => [JSON.stringify([record.type, record.customType || '']), record.prices]))
  assert.deepEqual(prices[JSON.stringify(['折页', ''])], [8, 9])
  assert.deepEqual(prices[JSON.stringify(['大食量set', ''])], [12])
  assert.deepEqual(prices[JSON.stringify(['卡头', ''])], [2, 3], 'Multi-entry prices are choices, not silently picked by sequence')
  assert.deepEqual(prices[JSON.stringify(['其他贴纸', '花朵'])], [4])
  assert.deepEqual(prices[JSON.stringify(['其他贴纸', '圆形'])], [6])
  assert.deepEqual(prices[JSON.stringify(['卡背', ''])], [0], 'A recorded zero is valid')
  assert.equal(prices[JSON.stringify(['吊牌', ''])], undefined)
  assert.equal(prices[JSON.stringify(['磨砂盒', ''])], undefined)
  assert.deepEqual(json(test.db()), json(initial), 'Lookup does not change the database')
  result = await lookup('店铺B')
  assert.deepEqual(json(result.data).find(row => row.type === '大食量set').prices, [999])
  assert.deepEqual(json((await lookup('店铺A分店')).data).find(row => row.type === '折页').prices, [5])
  for (const [shop, product] of [['不存在店铺', 'Sun'], ['店铺A', '不存在商品']]) {
    assert.deepEqual(json((await lookup(shop, product)).data), [])
  }
  for (const query of [{}, { shopName: '', productName: 'Sun' }, { shopName: '店铺A', productName: '' }, { shopName: ['店铺A'], productName: 'Sun' }]) {
    result = await test.run('products', 'get', '/original-prices', { query })
    assert.equal(result.status, 400)
    assert.equal(result.reads, 0)
    assert.equal(result.writes, 0)
  }
  const created = await test.run('orders', 'post', '/', { body: {
    shopName: '店铺A',
    purchasedItems: JSON.stringify([{ productName: 'Sun', existingImagePath: 'a1.png', specifications: [spec('折页', 9, { quantity: 2, purchasePrice: 3 })] }]),
    gifts: JSON.stringify([{ productName: 'Sun', giftType: '满赠礼', existingImagePath: 'a1.png', specifications: [spec('折页', 8)] }]),
    smallGifts: '[]',
  } })
  assert.equal(created.status, 201)
  const stored = test.db().orders.find(order => order.id === created.data.id)
  assert.deepEqual(json(stored.items.map(item => item.specifications[0].originalPrice)), [9, 8])
  assert.equal(stored.totalAmount, 6, 'Order amount is still quantity × purchase price')
  assert.equal(stored.giftTotal, 8)
  assert.deepEqual(json((await lookup()).data).find(record => record.type === '折页').prices, [8, 9])
  console.log('PASS: same-shop/name history across purchased/gift/smallGift/group; unique/conflicting/zero/custom/multi-entry prices, exact shop isolation, links excluded, invalid queries, one snapshot/no query writes, and chosen prices persist without changing amount rules')
})().catch(error => { console.error(error); process.exitCode = 1 })
