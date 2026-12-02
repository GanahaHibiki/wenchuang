/* Vite + mocked APIs only; no real backend or user data. */
const assert = require('node:assert/strict')
const fs = require('node:fs')
const { spawn } = require('node:child_process')
const { chromium } = require('playwright')
const base = 'http://127.0.0.1:5194'
const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="640" height="480"><rect width="640" height="480" fill="lightblue"/></svg>'
const image = { name: 'sample.png', mimeType: 'image/png', buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aLfoAAAAASUVORK5CYII=', 'base64') }
const products = [
  ['missing', '规格测试空白', undefined, '店铺A', '盐系'], ['space', '规格测试空格', '  ', '店铺A', '可爱系'],
  ['filled', '规格测试已填', '作者A', '店铺A', '可爱系'], ['other', '其他商品', '', '店铺B', '盐系'],
  ...Array.from({ length: 120 }, (_, i) => [`long-${i}`, `长列表${i}`, undefined, '长列表店铺', '食物系']),
].map(([id, name, artist, shopName, style]) => ({ id, name, artist, shopName, style, imagePath: `${id}.png`, thumbnailPath: `${id}.jpg`, createdAt: '2026-01-01' }))
const orders = Array.from({ length: 220 }, (_, i) => ({
  id: `o${i}`, sequenceNumber: i + 1, orderType: i < 180 ? 'shop' : 'group', shopName: `订单${i}`,
  totalAmount: 10, giftTotal: 0, smallGiftTotal: 0, giftRatio: 0,
}))
const sets = [
  { productId: 'missing', productName: '多价Set', shopName: '店铺A', imagePath: 'set.png', thumbnailPath: 'set.jpg', 大食量set: 4, 小食量set: 2, 试吃set: 5, purchasePrices: { 大食量set: [10, 12], 小食量set: [0], 试吃set: [3] } },
  { productId: 'space', productName: '仅赠品Set', shopName: '店铺A', imagePath: 'gift.png', thumbnailPath: 'gift.jpg', 大食量set: 1, 小食量set: 0, 试吃set: 0, purchasePrices: { 大食量set: [], 小食量set: [], 试吃set: [] } },
]
const details = new Map()
const searches = []
let creations = 0
let failCreation = false
function field(body, name) { return body.match(new RegExp(`name="${name}"[^\\r\\n]*\\r\\n(?:[^\\r\\n]+\\r\\n)*\\r\\n([\\s\\S]*?)\\r\\n--`))?.[1] }
async function ready(page) {
  await page.waitForFunction(() => !document.querySelector('[data-scroll-loading]'))
  await page.waitForTimeout(250)
}
async function assertFocused(page, id) {
  await ready(page)
  const row = page.locator('tr[data-scroll-focus]')
  await row.waitFor()
  assert.equal(await row.locator('td').nth(1).innerText(), orders.find(o => o.id === id).shopName)
  await page.waitForFunction(() => {
    const row = document.querySelector('tr[data-scroll-focus]'), rect = row?.getBoundingClientRect()
    return rect && rect.top >= 50 && rect.bottom <= window.innerHeight + 1
  })
  assert.ok(await page.evaluate(() => window.scrollY) > 1000, 'New order must be located deep in its own table')
}
async function record(page, group = false) {
  await page.locator(`aside a[href="${group ? '/group-order-entry' : '/order-entry'}"]`).click()
  await page.getByPlaceholder('输入或选择店铺名').fill(group ? '新拼单店铺' : '新录入店铺')
  if (!group) await page.getByRole('button', { name: '确认并进入下一步' }).click()
  await page.getByPlaceholder('请输入商品名称', { exact: true }).fill(group ? '新拼单商品' : '新录入商品')
  await page.locator('input[type="file"]').setInputFiles(image)
  await page.getByLabel('大食量set', { exact: true }).check()
  if (!group) {
    await page.getByRole('button', { name: '进入下一步', exact: true }).click()
    await page.getByRole('button', { name: '进入下一步', exact: true }).click()
  }
}

;(async () => {
  const server = spawn(process.execPath, ['node_modules/vite/bin/vite.js', '--host', '127.0.0.1', '--port', '5194', '--strictPort'], { stdio: ['ignore', 'pipe', 'pipe'] })
  let browser
  try {
    await new Promise((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error('Vite timeout')), 20000)
      server.stdout.on('data', data => { if (data.toString().includes('Local:')) { clearTimeout(timeout); resolve() } })
      server.on('exit', code => { clearTimeout(timeout); reject(new Error(`Vite exit ${code}`)) })
      server.stderr.on('data', data => process.stderr.write(data))
    })
    browser = await chromium.launch({ headless: true })
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
    const errors = []
    page.on('pageerror', error => { errors.push(error.message); console.error(error.message) })
    page.on('dialog', dialog => dialog.accept())
    await page.route('**/images/**', route => route.fulfill({ contentType: 'image/svg+xml', body: svg }))
    await page.route('**/api/**', async route => {
      const req = route.request(), url = new URL(req.url())
      if (!url.pathname.startsWith('/api/')) return route.continue()
      let data
      if (url.pathname === '/api/products/search') {
        searches.push(url)
        const type = url.searchParams.get('type'), keyword = (url.searchParams.get('keyword') || '').trim().toLowerCase()
        data = products.filter(product => {
          const value = (type === 'shopName' ? product.shopName : type === 'artist' ? product.artist || '' : product.name).toLowerCase()
          const matches = !keyword || (url.searchParams.get('exact') === 'true' ? value === keyword : value.includes(keyword))
          return matches && (!url.searchParams.has('style') || product.style === url.searchParams.get('style')) &&
            (url.searchParams.get('missingArtist') !== 'true' || !product.artist?.trim())
        })
      } else if (url.pathname === '/api/products/set-products') data = sets
      else if (url.pathname === '/api/products/artists' || url.pathname.endsWith('/relations') || url.pathname === '/api/products/link-candidates' || url.pathname === '/api/products/original-prices') data = []
      else if (url.pathname.startsWith('/api/products/')) {
        const product = products.find(p => p.id === url.pathname.split('/').pop()) || products[0]
        data = { ...product, entries: { purchased: [], gifts: [], smallGifts: [] } }
      } else if (url.pathname.startsWith('/api/shops')) data = []
      else if (url.pathname.startsWith('/api/wishes')) data = []
      else if (req.method() === 'POST' && url.pathname.startsWith('/api/orders')) {
        if (failCreation) { failCreation = false; return route.fulfill({ status: 500, json: { message: '模拟创建失败' } }) }
        const body = req.postData(), group = url.pathname.endsWith('/group'), id = `created-${++creations}`
        const groups = group ? JSON.parse(field(body, 'shops')) : [{ shopName: field(body, 'shopName'), items: JSON.parse(field(body, 'purchasedItems')) }]
        const summary = { id, sequenceNumber: orders.length + 1, orderType: group ? 'group' : 'shop', shopName: group ? '新拼单' : groups[0].shopName,
          totalAmount: 0, giftTotal: 0, smallGiftTotal: 0, giftRatio: 0 }
        orders.push(summary)
        details.set(id, { ...summary, shop: group ? null : { id: 'new-shop', name: groups[0].shopName }, shops: groups.map((g, index) => ({ id: `new-${index}`, name: g.shopName })),
          purchasedItems: groups.flatMap((g, groupIndex) => g.items.map((input, index) => ({ id: `new-item-${index}`, productId: 'new-product', shopId: `new-${groupIndex}`, category: 'purchased', specifications: input.specifications,
            product: { id: 'new-product', name: input.productName, imagePath: 'new.png', thumbnailPath: 'new.jpg', createdAt: '2026-01-01' } }))), gifts: [], smallGifts: [] })
        data = { id }
      } else if (url.pathname === '/api/orders') {
        await new Promise(resolve => setTimeout(resolve, 350))
        data = orders
      } else if (url.pathname.startsWith('/api/orders/')) data = details.get(url.pathname.split('/').pop())
      else return route.fulfill({ status: 500, json: { message: `Unexpected API ${req.method()} ${url.pathname}` } })
      return route.fulfill({ json: data })
    })

    fs.mkdirSync('artifacts', { recursive: true })
    await page.goto(`${base}/set-products`)
    await ready(page)
    const setCard = page.getByRole('link', { name: /多价Set/ })
    assert.match(await setCard.innerText(), /购入价：¥10.00 \/ ¥12.00/)
    assert.match(await setCard.innerText(), /购入价：¥0.00/)
    assert.match(await page.getByRole('link', { name: /仅赠品Set/ }).innerText(), /购入价：—/)
    await page.screenshot({ path: 'artifacts/set-purchase-prices.png' })
    await setCard.locator('..').getByRole('button').click()
    await setCard.click()
    await page.getByRole('button', { name: '返回上一页', exact: true }).click()
    await ready(page)
    assert.match(await page.locator('main').innerText(), /已选择 1 \/ 9/)
    console.log('PASS: Set per-spec purchase prices/multiple prices/zero/no purchased price; detail return retains selection')

    await page.goto(base)
    await ready(page)
    const missing = page.getByLabel('仅未录入美工', { exact: true })
    await missing.check()
    await ready(page)
    assert.equal(searches.at(-1).searchParams.get('missingArtist'), 'true')
    await page.locator('main select').selectOption('productName')
    await page.getByPlaceholder('输入关键词搜索...').fill('规格测试')
    await page.getByRole('button', { name: '搜索', exact: true }).click()
    await ready(page)
    assert.equal(await page.locator('[data-product-card]').count(), 2)
    assert.equal(await page.locator('[data-product-card="filled"]').count(), 0)
    assert(!await page.locator('[data-product-card="space"]').innerText().then(text => text.includes('美工：')))
    await page.getByRole('group', { name: '风格分类筛选' }).getByRole('button', { name: '可爱系', exact: true }).click()
    await ready(page)
    assert.equal(await page.locator('[data-product-card]').count(), 1)
    await missing.uncheck()
    await ready(page)
    assert.equal(await page.locator('[data-product-card]').count(), 2)
    await missing.check()
    await ready(page)
    await page.locator('[data-product-card="space"]').getByRole('link', { name: '店铺A', exact: true }).click()
    await ready(page)
    assert.equal(new URL(page.url()).searchParams.get('missingArtist'), 'true')
    assert.equal(await missing.isChecked(), true)
    assert.equal(await page.getByPlaceholder('输入关键词搜索...').inputValue(), '店铺A')
    await page.reload()
    await ready(page)
    assert.equal(await missing.isChecked(), true)
    await page.screenshot({ path: 'artifacts/missing-artist-filter.png' })
    console.log('PASS: missing artist filter AND search/style, whitespace legacy artist, toggle, scoped links and reload')

    await page.goto(`${base}/?keyword=${encodeURIComponent('长列表')}&missingArtist=true`)
    await ready(page)
    await page.getByText('加载更多...', { exact: true }).scrollIntoViewIfNeeded()
    await page.waitForTimeout(350)
    const deep = page.locator('[data-product-card="long-60"]').getByRole('link', { name: '长列表60', exact: true })
    await deep.scrollIntoViewIfNeeded()
    const galleryY = await page.evaluate(() => window.scrollY)
    await deep.click()
    await page.getByRole('button', { name: '返回上一页', exact: true }).click()
    await ready(page)
    assert.equal(await missing.isChecked(), true)
    assert.ok(await page.locator('[data-product-card]').count() >= 100)
    assert.ok(Math.abs(await page.evaluate(() => window.scrollY) - galleryY) <= 2)
    console.log('PASS: filtered expanded gallery restores search, missing-artist flag, batch count and scroll after detail')

    await page.goto(`${base}/orders`)
    await ready(page)
    await record(page)
    failCreation = true
    await page.getByRole('button', { name: '录入完成', exact: true }).click()
    await page.getByText('模拟创建失败', { exact: true }).waitFor()
    assert.equal(new URL(page.url()).pathname, '/order-entry')
    await page.getByRole('button', { name: '录入完成', exact: true }).click()
    await page.waitForURL(`${base}/orders/created-1`)
    await page.getByRole('button', { name: '返回上一页', exact: true }).click()
    await page.waitForURL(`${base}/orders?focusOrder=created-1`)
    await assertFocused(page, 'created-1')
    await page.screenshot({ path: 'artifacts/new-order-return-position.png' })
    const focusedY = await page.evaluate(() => window.scrollY)
    await page.reload()
    await ready(page)
    assert.ok(Math.abs(await page.evaluate(() => window.scrollY) - focusedY) <= 2)
    await page.evaluate(() => window.scrollTo(0, 200))
    await page.waitForTimeout(200)
    await page.reload()
    await ready(page)
    assert.ok(Math.abs(await page.evaluate(() => window.scrollY) - 200) <= 2, 'Saved scroll takes precedence over one-time order focus')
    console.log('PASS: failed creation stays editable; successful shop detail returns to new order row, reload and later scroll work')

    await record(page, true)
    await page.getByRole('button', { name: '提交拼单订单', exact: true }).click()
    await page.waitForURL(`${base}/orders/created-2`)
    await page.reload()
    await page.goBack()
    await page.waitForURL(`${base}/orders?focusOrder=created-2`)
    await assertFocused(page, 'created-2')
    await page.goForward()
    await page.waitForURL(`${base}/orders/created-2`)
    await page.getByRole('button', { name: '返回上一页', exact: true }).click()
    await page.waitForURL(`${base}/orders?focusOrder=created-2`)
    await assertFocused(page, 'created-2')
    await page.goBack()
    assert.notEqual(new URL(page.url()).pathname, '/group-order-entry', 'Submitted form must not remain in browser back history')
    console.log('PASS: group creation browser back/forward, refreshed detail return and no submitted-form history')
    assert.deepEqual(errors, [])
    console.log('All browsing enhancement UI regressions passed (mock APIs only).')
  } finally {
    if (browser) await browser.close()
    server.kill('SIGTERM')
  }
})().catch(error => { console.error(error); process.exitCode = 1 })
