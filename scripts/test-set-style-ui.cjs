/* Set category UI regression: Vite + intercepted APIs only, no real backend/data. */
const assert = require('node:assert/strict')
const fs = require('node:fs')
const { spawn } = require('node:child_process')
const { chromium } = require('playwright')
const base = 'http://127.0.0.1:5195'
const styles = ['食物系', '盐系', '可爱系', '花卉系', '复古系', '其他']
const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="640" height="480"><rect width="640" height="480" fill="lightblue"/></svg>'
const products = [
  ['legacy', '旧未分类', ['食物系']], ['empty', '空分类', ['食物系']], ['salt', '盐系商品', ['盐系']],
  ['shared', '完整汇总试吃', ['食物系', '可爱系']], ['flower', '花卉商品', ['花卉系']],
  ['retro', '复古商品', ['复古系']], ['other', '其他商品', ['其他']], ['gift', '盐系赠品', ['盐系']],
  ...Array.from({ length: 120 }, (_, i) => [`food-${i}`, `食物列表${i}`, ['食物系']]),
  ...Array.from({ length: 120 }, (_, i) => [`salt-${i}`, `盐系列表${i}`, ['盐系']]),
].map(([productId, productName, categories]) => ({ productId, productName, categories, shopName: '模拟店铺', imagePath: `${productId}.png`, thumbnailPath: `${productId}.jpg`,
  大食量set: productId === 'shared' ? 0 : 1, 小食量set: 0, 试吃set: productId === 'shared' ? 5 : 0,
  purchasePrices: { 大食量set: productId === 'gift' ? [] : [10], 小食量set: [], 试吃set: productId === 'shared' ? [10, 12] : [] },
}))
const requests = []
const merges = []
let failFlowers = false
let emptyOther = false
const filters = page => page.getByRole('group', { name: 'Set风格分类筛选' })
const cards = page => page.locator('main a[href^="/products/"]')
const card = (page, id) => page.locator(`main a[href="/products/${id}"]`)
async function ready(page) {
  await page.waitForFunction(() => !document.querySelector('[data-scroll-loading]'))
  await page.waitForTimeout(150)
}
async function select(page, style) {
  await filters(page).getByRole('button', { name: style, exact: true }).click()
  await ready(page)
}
const selected = page => page.locator('main').innerText().then(text => Number(text.match(/已选择\s+(\d+)\s*\//)?.[1]))

;(async () => {
  const server = spawn(process.execPath, ['node_modules/vite/bin/vite.js', '--host', '127.0.0.1', '--port', '5195', '--strictPort'], { stdio: ['ignore', 'pipe', 'pipe'] })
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
    await page.route('**/images/**', route => route.fulfill({ contentType: 'image/svg+xml', body: svg }))
    await page.route('**/api/**', async route => {
      const req = route.request(), url = new URL(req.url())
      if (!url.pathname.startsWith('/api/')) return route.continue()
      let data
      if (url.pathname === '/api/products/set-products') {
        const style = url.searchParams.get('style') || ''
        requests.push(style)
        await new Promise(resolve => setTimeout(resolve, style === '盐系' ? 600 : 70))
        if (style === '花卉系' && failFlowers) { failFlowers = false; return route.fulfill({ status: 500, json: { message: '模拟分类加载失败' } }) }
        data = style === '其他' && emptyOther ? [] : products.filter(product => !style || product.categories.includes(style))
          .map(({ categories, ...product }) => product)
      } else if (url.pathname === '/api/products/merge-images') {
        merges.push(req.postDataJSON().imagePaths)
        data = { success: true, filename: 'mock.jpg', path: '/append/mock.jpg' }
      } else if (url.pathname.endsWith('/relations')) data = []
      else if (url.pathname.startsWith('/api/products/')) {
        const product = products.find(product => product.productId === url.pathname.split('/').pop())
        data = { id: product.productId, name: product.productName, imagePath: product.imagePath, thumbnailPath: product.thumbnailPath,
          style: product.categories[0], entries: { purchased: [], gifts: [], smallGifts: [] } }
      } else return route.fulfill({ status: 500, json: { message: `Unexpected API ${url.pathname}` } })
      return route.fulfill({ json: data })
    })

    await page.goto(`${base}/set-products`)
    await ready(page)
    assert.deepEqual(await filters(page).getByRole('button').allTextContents(), ['全部', ...styles])
    assert.equal(requests.filter(style => style === '').length, 1, 'StrictMode shares the initial Set request')
    assert.equal(await cards(page).count(), 50)
    await card(page, 'salt').locator('..').getByRole('button').click()
    await select(page, '可爱系')
    assert.equal(await cards(page).count(), 1)
    assert.equal(await selected(page), 1, 'Filtering does not clear a hidden selected image')
    assert.match(await card(page, 'shared').innerText(), /试吃set:\s*5/)
    assert.match(await card(page, 'shared').innerText(), /购入价：¥10.00 \/ ¥12.00/)
    await card(page, 'shared').locator('..').getByRole('button').click()
    assert.equal(await selected(page), 2)
    fs.mkdirSync('artifacts', { recursive: true })
    await page.screenshot({ path: 'artifacts/set-style-filter.png' })
    await select(page, '食物系')
    assert.equal(await card(page, 'legacy').count(), 1)
    assert.equal(await card(page, 'empty').count(), 1)
    assert.equal(await card(page, 'shared').locator('..').evaluate(node => node.classList.contains('ring-2')), true)
    await select(page, '全部')
    assert.equal(await card(page, 'salt').locator('..').evaluate(node => node.classList.contains('ring-2')), true)
    const beforeSame = requests.length
    await select(page, '全部')
    assert.equal(requests.length, beforeSame)
    console.log('PASS: all/six category buttons, default food, full Set quantities/prices, selection across categories and no-op same filter')

    await filters(page).getByRole('button', { name: '盐系', exact: true }).click()
    await page.waitForTimeout(100)
    await filters(page).getByRole('button', { name: '复古系', exact: true }).click()
    await ready(page)
    await page.waitForTimeout(650)
    assert.equal(await cards(page).count(), 1)
    assert.equal(await card(page, 'retro').count(), 1)
    assert.equal(await filters(page).getByRole('button', { name: '复古系', exact: true }).getAttribute('aria-pressed'), 'true')
    failFlowers = true
    await select(page, '花卉系')
    await page.getByText('模拟分类加载失败', { exact: true }).waitFor()
    assert.equal(await filters(page).getByRole('button').count(), 7)
    await select(page, '食物系')
    assert.equal(await cards(page).count(), 50)
    emptyOther = true
    await select(page, '其他')
    await page.getByText('暂无符合条件的其他set商品', { exact: true }).waitFor()
    assert.equal(await cards(page).count(), 0)
    assert.equal(await selected(page), 2)
    console.log('PASS: rapid filter changes ignore late responses, failed category can recover, empty results preserve selections')

    await page.goto(`${base}/set-products?style=${encodeURIComponent('可爱系')}`)
    await ready(page)
    assert.equal(await filters(page).getByRole('button', { name: '可爱系', exact: true }).getAttribute('aria-pressed'), 'true')
    assert.equal(await cards(page).count(), 1)
    await select(page, '全部')
    await page.reload()
    await ready(page)
    assert.equal(await filters(page).getByRole('button', { name: '全部', exact: true }).getAttribute('aria-pressed'), 'true', 'Explicit all must override the URL initial category on reload')
    await select(page, '食物系')
    assert.equal(await cards(page).count(), 50)
    await page.getByText('加载更多...', { exact: true }).scrollIntoViewIfNeeded()
    await page.waitForTimeout(300)
    assert.ok(await cards(page).count() >= 100)
    const deep = card(page, 'food-90')
    await deep.scrollIntoViewIfNeeded()
    await deep.locator('..').getByRole('button').click()
    const beforeBackSelection = await selected(page)
    const y = await page.evaluate(() => window.scrollY)
    await deep.click()
    await page.getByRole('button', { name: '返回上一页', exact: true }).click()
    await ready(page)
    assert.equal(await filters(page).getByRole('button', { name: '食物系', exact: true }).getAttribute('aria-pressed'), 'true')
    assert.ok(await cards(page).count() >= 100)
    assert.equal(await selected(page), beforeBackSelection)
    assert.ok(Math.abs(await page.evaluate(() => window.scrollY) - y) <= 2)
    await page.reload()
    await ready(page)
    assert.ok(Math.abs(await page.evaluate(() => window.scrollY) - y) <= 2)
    await select(page, '盐系')
    assert.equal(await cards(page).count(), 50, 'Switching category resets progressive batches')
    assert.equal(await selected(page), beforeBackSelection)
    console.log('PASS: URL category, explicit all/reload, deep detail return restores category/batches/scroll/selection, changing category resets batches')

    await page.getByRole('button', { name: '清空选择', exact: true }).click()
    for (let i = 0; i < 10; i++) await cards(page).nth(i).locator('..').getByRole('button').click()
    assert.equal(await selected(page), 9)
    assert.equal(await cards(page).nth(9).locator('..').evaluate(node => node.classList.contains('ring-2')), false)
    await page.getByRole('button', { name: '清空选择', exact: true }).click()
    await card(page, 'salt').locator('..').getByRole('button').click()
    await select(page, '可爱系')
    await card(page, 'shared').locator('..').getByRole('button').click()
    await page.getByRole('button', { name: '生成拼接图', exact: true }).click()
    await page.getByText('拼接完成！', { exact: true }).waitFor()
    assert.deepEqual(merges.at(-1), ['salt.png', 'shared.png'])
    assert.equal(await selected(page), 0)
    assert.equal(await filters(page).getByRole('button', { name: '可爱系', exact: true }).getAttribute('aria-pressed'), 'true')
    console.log('PASS: nine-image cap, clear selection and cross-category merge payload; merge keeps category (mock only)')
    assert.deepEqual(errors, [])
    console.log('All Set style UI regressions passed; screenshot artifacts/set-style-filter.png (synthetic data).')
  } finally {
    if (browser) await browser.close()
    server.kill('SIGTERM')
  }
})().catch(error => { console.error(error); process.exitCode = 1 })
