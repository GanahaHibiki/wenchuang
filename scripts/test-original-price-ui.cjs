/* Mock APIs only; Vite frontend + Playwright, never starts the real backend. */
const assert = require('node:assert/strict')
const fs = require('node:fs')
const { spawn } = require('node:child_process')
const { chromium } = require('playwright')
const base = 'http://127.0.0.1:5193'
const shops = [{ id: 'a', name: '店铺甲' }, { id: 'b', name: '店铺乙' }]
const products = [['alpha', '商品甲', '店铺甲'], ['beta', '慢商品', '店铺甲'], ['none', '新商品', '店铺甲'], ['alpha-b', '商品甲', '店铺乙'], ['fail', '失败商品', '店铺甲']]
  .map(([id, name, shopName]) => ({ id, name, shopName, imagePath: `${id}.png`, thumbnailPath: `${id}.jpg`, createdAt: '2026-01-01' }))
const history = [
  { type: '大食量set', prices: [12] }, { type: '试吃set', prices: [7] }, { type: '折页', prices: [8, 9] },
  { type: '卡头', prices: [2, 3] }, { type: '卡背', prices: [0, 5] },
  { type: '其他贴纸', customType: '花朵', prices: [4] }, { type: '其他贴纸', customType: '圆形', prices: [6] },
]
const submitted = []
const reads = []
const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="640" height="480"><rect width="640" height="480" fill="lightblue"/></svg>'
const spec = { type: '大食量set', sequenceNumber: 1, quantity: 2, purchasePrice: 5, originalPrice: 0 }
function detail(id) {
  const group = id === 'group'
  return { id, sequenceNumber: 1, orderType: group ? 'group' : 'shop', shopId: 'a', shop: group ? null : shops[0], shops: group ? [shops[0]] : undefined,
    createdAt: '2026-01-01', totalAmount: 10, giftTotal: 0, smallGiftTotal: 0, giftRatio: 0,
    purchasedItems: [{ id: 'saved-item', productId: 'alpha', product: products[0], shopId: 'a', category: 'purchased', specifications: [spec] }], gifts: [], smallGifts: [] }
}
function field(body, name) {
  return body.match(new RegExp(`name="${name}"[^\\r\\n]*\\r\\n(?:[^\\r\\n]+\\r\\n)*\\r\\n([\\s\\S]*?)\\r\\n--`))?.[1]
}
const price = scope => scope.getByRole('spinbutton', { name: '原价', exact: true })
const specBox = (page, type) => page.locator('div.border.rounded-lg.p-4.bg-gray-50').filter({ has: page.getByRole('heading', { name: type, exact: true }) })
const selectProduct = (page, id) => page.locator('main select').filter({ has: page.locator(`option[value="${id}"]`) }).first().selectOption(id)
async function value(input, expected) { await input.page().waitForFunction(({ selector, expected }) => document.querySelector(selector)?.value === expected, { selector: await input.evaluate(el => {
  el.dataset.testPrice = 'target'
  return '[data-test-price="target"]'
}), expected: String(expected) }); await input.evaluate(el => delete el.dataset.testPrice) }
async function recording(page, shop = '店铺甲') {
  await page.goto(`${base}/order-entry`)
  await page.getByPlaceholder('输入或选择店铺名').fill(shop)
  await page.getByPlaceholder('输入或选择店铺名').press('Tab')
  await page.waitForTimeout(250)
  await page.getByRole('button', { name: '确认并进入下一步' }).click()
}

;(async () => {
  const server = spawn(process.execPath, ['node_modules/vite/bin/vite.js', '--host', '127.0.0.1', '--port', '5193', '--strictPort'], { stdio: ['ignore', 'pipe', 'pipe'] })
  let browser
  try {
    await new Promise((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error('Vite startup timeout')), 20000)
      server.stdout.on('data', data => { if (data.toString().includes('Local:')) { clearTimeout(timeout); resolve() } })
      server.on('exit', code => { clearTimeout(timeout); reject(new Error(`Vite exit ${code}`)) })
      server.stderr.on('data', data => process.stderr.write(data))
    })
    browser = await chromium.launch({ headless: true })
    const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } })
    const errors = []
    page.on('pageerror', error => { errors.push(error.message); console.error(error.message) })
    page.on('dialog', dialog => dialog.accept())
    await page.route('**/images/**', route => route.fulfill({ contentType: 'image/svg+xml', body: svg }))
    await page.route('**/api/**', async route => {
      const req = route.request(), url = new URL(req.url())
      if (!url.pathname.startsWith('/api/')) return route.continue()
      let data
      if (url.pathname === '/api/products/original-prices') {
        const shop = url.searchParams.get('shopName'), name = url.searchParams.get('productName')
        reads.push({ shop, name })
        if (name === '慢商品') { await new Promise(resolve => setTimeout(resolve, 900)); data = [{ type: '大食量set', prices: [77] }, { type: '试吃set', prices: [17] }] }
        else if (name === '失败商品') return route.fulfill({ status: 500, json: { message: '模拟失败' } })
        else data = name === '商品甲' ? (shop === '店铺乙' ? [{ type: '大食量set', prices: [99] }] : history) : []
      } else if (url.pathname === '/api/products/search') {
        const keyword = url.searchParams.get('keyword') || ''
        data = products.filter(p => url.searchParams.get('type') !== 'shopName' || p.shopName.includes(keyword))
      } else if (url.pathname === '/api/products/artists' || url.pathname.endsWith('/relations') || url.pathname === '/api/products/link-candidates') data = []
      else if (url.pathname.startsWith('/api/shops')) data = shops
      else if (url.pathname.startsWith('/api/wishes')) data = []
      else if (req.method() === 'POST' || req.method() === 'PUT') {
        const body = req.postData()
        const group = url.pathname.endsWith('/group') || field(body, 'orderType') === 'group'
        submitted.push(group
          ? { shops: JSON.parse(field(body, 'shops') || '[]'), items: JSON.parse(field(body, 'items') || '[]') }
          : Object.fromEntries(['purchasedItems', 'gifts', 'smallGifts'].map(name => [name, JSON.parse(field(body, name) || '[]')])))
        data = { id: 'created' }
      } else if (url.pathname.startsWith('/api/orders/')) data = detail(url.pathname.split('/').pop())
      else return route.fulfill({ status: 500, json: { message: `Unexpected API ${url.pathname}` } })
      return route.fulfill({ json: data })
    })

    await recording(page)
    await selectProduct(page, 'alpha')
    await page.getByLabel('大食量set', { exact: true }).check()
    const large = specBox(page, '大食量set')
    await value(price(large), 12)
    assert.equal(await large.locator('input[type="number"]').nth(0).inputValue(), '1')
    assert.equal(await large.locator('input[type="number"]').nth(1).inputValue(), '0')
    await page.getByLabel('折页', { exact: true }).check()
    const folded = specBox(page, '折页')
    await folded.getByText('历史原价不一致，请选择或手动输入', { exact: true }).waitFor()
    assert.equal(await price(folded).inputValue(), '0')
    assert.deepEqual(await folded.getByRole('combobox', { name: '选择历史原价' }).locator('option').allTextContents(), ['选择历史原价', '¥8.00', '¥9.00'])
    await folded.getByRole('combobox', { name: '选择历史原价' }).selectOption('9')
    assert.equal(await price(folded).inputValue(), '9')
    await page.getByLabel('其他贴纸', { exact: true }).check()
    const custom = specBox(page, '其他贴纸')
    await custom.getByPlaceholder('请输入自定义类别').fill('花朵')
    await value(price(custom), 4)
    await custom.getByPlaceholder('请输入自定义类别').fill('圆形')
    await value(price(custom), 6)
    await page.getByLabel('卡头', { exact: true }).check()
    const heads = specBox(page, '卡头')
    await heads.getByRole('button', { name: '+ 添加更多' }).click()
    assert.equal(await heads.getByRole('combobox', { name: '选择历史原价' }).count(), 2)
    await heads.getByRole('combobox', { name: '选择历史原价' }).nth(0).selectOption('2')
    await heads.getByRole('combobox', { name: '选择历史原价' }).nth(1).selectOption('3')
    assert.deepEqual(await price(heads).evaluateAll(inputs => inputs.map(i => i.value)), ['2', '3'])
    fs.mkdirSync('artifacts', { recursive: true })
    await page.locator('label').filter({ hasText: '规格选择' }).locator('..').screenshot({ path: 'artifacts/original-price-choice.png' })
    await price(large).fill('0')
    await page.getByRole('button', { name: '进入下一步', exact: true }).click()
    await page.getByRole('button', { name: '上一步', exact: true }).click()
    await page.waitForTimeout(500)
    assert.equal(await price(large).inputValue(), '0', 'Manual zero survives step remount')
    assert.equal(await price(folded).inputValue(), '9')
    await page.getByRole('button', { name: '进入下一步', exact: true }).click()
    await page.getByRole('button', { name: '添加礼品', exact: true }).click()
    await selectProduct(page, 'alpha')
    await page.getByLabel('大食量set', { exact: true }).check()
    const giftLarge = specBox(page, '大食量set')
    await giftLarge.getByText('历史原价不一致，请选择或手动输入', { exact: true }).waitFor()
    // Current draft's manually entered zero is a recorded candidate too.
    await giftLarge.getByRole('combobox', { name: '选择历史原价' }).selectOption('12')
    await page.getByRole('button', { name: '进入下一步', exact: true }).click()
    await page.getByRole('button', { name: '添加小礼物', exact: true }).click()
    await selectProduct(page, 'alpha')
    await page.getByLabel('折页', { exact: true }).check()
    await specBox(page, '折页').getByRole('combobox', { name: '选择历史原价' }).selectOption('8')
    await page.getByRole('button', { name: '录入完成', exact: true }).click()
    await page.waitForURL(`${base}/orders/created`)
    assert.equal('draftId' in submitted[0].purchasedItems[0], false, 'UI identity must not enter persisted payloads')
    const submittedSpecs = submitted[0].purchasedItems[0].specifications
    assert.equal(submittedSpecs.find(s => s.type === '折页').originalPrice, 9)
    assert.equal(submittedSpecs.find(s => s.type === '大食量set').originalPrice, 0)
    assert.equal(submitted[0].gifts[0].specifications[0].originalPrice, 12)
    assert.equal(submitted[0].smallGifts[0].specifications[0].originalPrice, 8)
    console.log('PASS: unique autofill, conflict choice, custom/multi-entry distinction, manual zero on return, all 3 categories and submitted original prices')

    await recording(page)
    await selectProduct(page, 'none')
    await page.getByLabel('大食量set', { exact: true }).check()
    await price(specBox(page, '大食量set')).fill('11')
    await page.getByRole('button', { name: '进入下一步', exact: true }).click()
    await page.getByRole('button', { name: '添加礼品', exact: true }).click()
    await page.locator('main select').filter({ has: page.locator('option[value="previous-0"]') }).selectOption('previous-0')
    await page.getByLabel('大食量set', { exact: true }).check()
    await value(price(specBox(page, '大食量set')), 11)
    console.log('PASS: same-order unsubmitted product price reused across categories without requiring historical Product ID')

    await recording(page)
    await selectProduct(page, 'alpha')
    await page.getByLabel('大食量set', { exact: true }).check()
    await value(price(specBox(page, '大食量set')), 12)
    await price(specBox(page, '大食量set')).fill('0')
    await page.getByRole('button', { name: '继续添加新商品', exact: true }).click()
    await selectProduct(page, 'beta')
    await page.getByLabel('大食量set', { exact: true }).check()
    await page.getByLabel('试吃set', { exact: true }).check()
    await value(price(specBox(page, '大食量set')), 77)
    await value(price(specBox(page, '试吃set')), 17)
    await page.getByRole('button', { name: '商品 1: 商品甲', exact: true }).click()
    await page.getByRole('button', { name: '删除此商品', exact: true }).click()
    await selectProduct(page, 'alpha')
    await value(price(specBox(page, '大食量set')), 12)
    await value(price(specBox(page, '试吃set')), 7)
    console.log('PASS: simultaneous suggestions accumulate; deleting a draft item does not transfer manual-price decisions')

    await recording(page)
    await selectProduct(page, 'beta')
    await page.getByLabel('大食量set', { exact: true }).check()
    await price(specBox(page, '大食量set')).fill('0')
    await page.waitForTimeout(1400)
    assert.equal(await price(specBox(page, '大食量set')).inputValue(), '0', 'An explicit zero must not be overwritten by a slow response')
    await selectProduct(page, 'alpha')
    await value(price(specBox(page, '大食量set')), 12)
    // Begin a slow request, then switch products before it finishes.
    await selectProduct(page, 'beta')
    await value(price(specBox(page, '大食量set')), 0)
    await page.waitForTimeout(300)
    await selectProduct(page, 'alpha')
    await page.waitForTimeout(1100)
    assert.equal(await price(specBox(page, '大食量set')).inputValue(), '12')
    await selectProduct(page, 'fail')
    await page.getByText('历史原价加载失败，可手动输入').waitFor()
    await price(specBox(page, '大食量set')).fill('13')
    assert.equal(await price(specBox(page, '大食量set')).inputValue(), '13')
    console.log('PASS: explicit zero before async load, stale-response isolation, product switch and error fallback')

    await page.goto(`${base}/group-order-entry`)
    await page.getByPlaceholder('输入或选择店铺名').fill('店铺甲')
    await selectProduct(page, 'alpha')
    await page.getByLabel('大食量set', { exact: true }).check()
    await value(price(specBox(page, '大食量set')), 12)
    await page.getByRole('button', { name: '添加新店铺', exact: true }).click()
    await page.getByPlaceholder('输入或选择店铺名').fill('店铺乙')
    await selectProduct(page, 'alpha-b')
    await page.getByLabel('大食量set', { exact: true }).check()
    await value(price(specBox(page, '大食量set')), 99)
    await page.getByRole('button', { name: '提交拼单订单', exact: true }).click()
    await page.waitForURL(`${base}/orders/created`)
    assert.deepEqual(submitted.at(-1).shops.map(s => s.items[0].specifications[0].originalPrice), [12, 99])
    console.log('PASS: multi-shop group entry isolates same-name product original prices')

    for (const id of ['saved', 'group']) {
      await page.goto(`${base}/orders/${id}`)
      await page.getByRole('heading', { name: '已购商品', exact: true }).locator('..').getByRole('button', { name: '编辑', exact: true }).click()
      const modal = page.locator('div.fixed.inset-0.bg-black.p-4')
      await page.waitForTimeout(500)
      assert.equal(await price(modal).first().inputValue(), '0', 'Existing saved price is not auto-rewritten')
      await modal.getByRole('button', { name: '+ 添加规格', exact: true }).click()
      await value(price(modal).nth(1), 7)
      assert.equal(await price(modal).first().inputValue(), '0')
      const specSelectors = modal.locator('select').filter({ has: page.locator('option[value="试吃set"]') })
      await specSelectors.nth(1).selectOption('折页')
      await value(price(modal).nth(1), 0)
      await modal.getByRole('combobox', { name: '选择历史原价' }).selectOption('9')
      await price(modal).nth(1).fill('13')
      await specSelectors.nth(1).selectOption('试吃set')
      assert.equal(await price(modal).nth(1).inputValue(), '13', 'Changing type does not overwrite a manual price')
      await modal.getByRole('button', { name: '+ 添加规格', exact: true }).click()
      await value(price(modal).nth(2), 7)
      await price(modal).nth(1).fill('0')
      await modal.locator('div.flex.items-center.gap-2.text-sm').nth(1).getByRole('button', { name: '删除', exact: true }).click()
      await specSelectors.nth(1).selectOption('折页')
      await value(price(modal).nth(1), 0)
      await modal.getByRole('combobox', { name: '选择历史原价' }).selectOption('9')
      await modal.getByRole('button', { name: '+ 添加商品', exact: true }).click()
      await modal.locator('select').filter({ has: page.locator('option[value="beta"]') }).last().selectOption('beta')
      if (id === 'group') await modal.getByRole('button', { name: '+ 添加规格', exact: true }).last().click()
      await value(price(modal).nth(2), 17)
      await modal.getByRole('button', { name: '保存', exact: true }).click()
      await modal.waitFor({ state: 'detached' })
      const payload = submitted.at(-1)
      const items = id === 'group' ? payload.items : payload.purchasedItems
      assert.deepEqual(items[0].specifications.map(s => s.originalPrice), [0, 9])
      assert.equal(items[1].specifications[0].originalPrice, 17)
    }
    console.log('PASS: shop/group editors preserve saved specs while autofilling new specs and submitting selected original prices')
    assert.deepEqual(errors, [])
    assert.ok(reads.some(read => read.shop === '店铺乙' && read.name === '商品甲'))
    console.log('All original-price UI regressions passed (mock API only).')
  } finally {
    if (browser) await browser.close()
    server.kill('SIGTERM')
  }
})().catch(error => { console.error(error); process.exitCode = 1 })
