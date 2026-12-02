/* Actual merge route + native Sharp, with generated in-memory images and virtual FS.
 * Never reads/writes data/. Only synthetic preview JPEGs are written to artifacts/.
 * Run: node scripts/test-image-merge.cjs
 */
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const ts = require('typescript')
const sharp = require('sharp')
const virtualData = path.resolve('__image_merge_mock__')
const originalDir = path.join(virtualData, 'images', 'original')
const appendDir = path.join(virtualData, 'append')
const images = new Map()
const palette = [[220, 50, 47], [133, 153, 0], [38, 139, 210], [181, 137, 0], [211, 54, 130], [42, 161, 152], [203, 75, 22], [108, 113, 196], [88, 110, 117]]
const digits = ['010/110/010/010/111', '111/001/111/100/111', '111/001/111/001/111', '101/101/111/001/001', '111/100/111/001/111', '111/100/111/101/111', '111/001/010/010/010', '111/101/111/101/111', '111/101/111/001/111']
let reads = [], writes = [], directories = []
const virtualFs = {
  async mkdir(dir, options) { assert.equal(dir, appendDir); assert.equal(options.recursive, true); directories.push(dir) },
  async readFile(filename) {
    assert.equal(path.dirname(filename), originalDir, 'Only synthetic originals may be read')
    reads.push(filename)
    if (!images.has(filename)) throw new Error('Synthetic image not found')
    return images.get(filename)
  },
  async writeFile(filename, buffer) {
    assert.equal(path.dirname(filename), appendDir, 'Only the virtual append output may be written')
    assert.ok(Buffer.isBuffer(buffer))
    writes.push({ filename, buffer })
  },
}
const handlers = new Map()
const router = {}
for (const method of ['get', 'post', 'put', 'patch', 'delete']) {
  router[method] = (url, ...callbacks) => { handlers.set(`${method} ${url}`, callbacks.at(-1)); return router }
}
const types = { exports: {} }
vm.runInNewContext(ts.transpileModule(fs.readFileSync('src/types/index.ts', 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText, { module: types, exports: types.exports })
const routeModule = { exports: {} }
vm.runInNewContext(ts.transpileModule(fs.readFileSync('server/routes/products.ts', 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
}).outputText, {
  module: routeModule, exports: routeModule.exports,
  require(name) {
    if (name === 'express') return { Router: () => router }
    if (name === 'fs/promises') return virtualFs
    if (name === 'path') return path
    if (name === 'sharp') return sharp
    if (name === '../../src/types/index.js') return types.exports
    if (name === '../services/database.js') return { DATA_DIR: virtualData }
    if (name.startsWith('../services/')) return {}
    throw new Error(`Unexpected dependency ${name}`)
  },
})
async function run(imagePaths) {
  reads = []; writes = []; directories = []
  let status = 200, body, error
  const res = { status(code) { status = code; return res }, json(value) { body = value; return res } }
  await handlers.get('post /merge-images')({ body: { imagePaths } }, res, value => { error = value })
  return { status, body, error }
}
async function expectedTile(buffer, width, height) {
  buffer = await sharp(buffer).rotate().png().toBuffer()
  const meta = await sharp(buffer).metadata()
  const scale = Math.max(width / meta.width, height / meta.height)
  const scaledWidth = Math.round(meta.width * scale), scaledHeight = Math.round(meta.height * scale)
  // Independent scale + center-extract oracle, rather than repeating the route's cover resize.
  const scaled = await sharp(buffer).resize(scaledWidth, scaledHeight, { fit: 'fill' }).png().toBuffer()
  return sharp(scaled).extract({ left: Math.floor((scaledWidth - width) / 2), top: Math.floor((scaledHeight - height) / 2), width, height })
    .removeAlpha().raw().toBuffer({ resolveWithObject: true })
}
async function verify(paths, width = 600, height = 400, patterned = false) {
  const result = await run(paths)
  assert.equal(result.error, undefined)
  assert.equal(result.status, 200)
  assert.equal(result.body.success, true)
  assert.equal(result.body.count, paths.length)
  assert.match(result.body.path, /^\/append\/merged_.*\.jpg$/)
  assert.equal(directories.length, 1)
  assert.deepEqual(reads, paths.map(filename => path.join(originalDir, filename)), 'Request order is preserved')
  assert.equal(writes.length, 1)
  const output = writes[0].buffer
  const cols = Math.min(3, paths.length), rows = Math.ceil(paths.length / cols)
  const metadata = await sharp(output).metadata()
  assert.deepEqual([metadata.width, metadata.height, metadata.format], [width * cols, height * rows, 'jpeg'])
  const { data, info } = await sharp(output).removeAlpha().raw().toBuffer({ resolveWithObject: true })
  for (let index = 0; index < cols * rows; index++) {
    const tile = patterned && index < paths.length ? await expectedTile(images.get(path.join(originalDir, paths[index])), width, height) : null
    for (const sampleY of patterned ? [0.1, 0.5, 0.9] : [0.1]) {
      for (const sampleX of patterned ? [0.1, 0.5, 0.9] : [0.1]) {
        const localX = Math.floor(width * sampleX), localY = Math.floor(height * sampleY)
        const x = (index % cols) * width + localX, y = Math.floor(index / cols) * height + localY
        const offset = (y * info.width + x) * info.channels
        const actual = Array.from(data.subarray(offset, offset + 3))
        const tileOffset = tile && (localY * tile.info.width + localX) * tile.info.channels
        const expected = tile ? Array.from(tile.data.subarray(tileOffset, tileOffset + 3))
          : index < paths.length ? palette[Number.parseInt(paths[index]) - 1] : [255, 255, 255]
        assert.ok(actual.every((channel, i) => Math.abs(channel - expected[i]) <= 6), `Cell ${index + 1} of ${paths.length}: ${actual} vs ${expected}`)
      }
    }
  }
  return output
}

;(async () => {
  for (let i = 0; i < 9; i++) {
    // Bitmap digits avoid depending on fonts or reading any external image assets.
    const glyph = digits[i].split('/').flatMap((row, y) => [...row].flatMap((pixel, x) => pixel === '1'
      ? [`<rect x="${270 + x * 20}" y="${150 + y * 20}" width="20" height="20" fill="white"/>`] : [])).join('')
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="600" height="400"><rect width="600" height="400" fill="rgb(${palette[i].join(',')})"/>${glyph}</svg>`
    images.set(path.join(originalDir, `${i + 1}.png`), await sharp(Buffer.from(svg)).png().toBuffer())
  }
  fs.mkdirSync('artifacts', { recursive: true })
  for (let count = 1; count <= 9; count++) {
    const output = await verify(Array.from({ length: count }, (_, index) => `${index + 1}.png`))
    if ([2, 4, 7].includes(count)) fs.writeFileSync(`artifacts/merge-adaptive-${count}.jpg`, output)
  }
  await verify(['9.png', '3.png', '1.png', '8.png'])
  const mixed = [
    ['small.png', 100, 100, [220, 50, 47], [38, 139, 210]],
    ['portrait.png', 300, 600, [220, 50, 47], [133, 153, 0]],
    ['landscape.png', 1200, 800, [38, 139, 210], [108, 113, 196]],
    ['wide.png', 600, 200, [203, 75, 22], [42, 161, 152]],
    ['tie.png', 1200, 400, [181, 137, 0], [211, 54, 130]],
  ]
  for (const [name, width, height, background, center] of mixed) {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><rect width="${width}" height="${height}" fill="rgb(${background})"/><rect y="${height / 4}" width="${width}" height="${height / 2}" fill="rgb(${center})"/></svg>`
    images.set(path.join(originalDir, name), await sharp(Buffer.from(svg)).png().toBuffer())
  }
  // The smallest width/height belongs to small.png, but the minimum HEIGHT/WIDTH is wide.png.
  const output = await verify(mixed.map(record => record[0]), 600, 200, true)
  fs.writeFileSync('artifacts/merge-adaptive-mixed.jpg', output)
  await verify(['tie.png', 'portrait.png', 'wide.png', 'landscape.png'], 1200, 400, true)
  await verify(['portrait.png'], 300, 600, true)
  // A 100×200 JPEG with EXIF6 is displayed as 200×100 and must be the minimum-ratio reference.
  images.set(path.join(originalDir, 'rotated.jpg'), await sharp(images.get(path.join(originalDir, 'portrait.png')))
    .resize(100, 200).withMetadata({ orientation: 6 }).jpeg().toBuffer())
  await verify(['small.png', 'rotated.jpg'], 200, 100, true)
  const sourceCards = mixed.map(([name, width, height]) => `<figure><img src="data:image/png;base64,${images.get(path.join(originalDir, name)).toString('base64')}"/><figcaption>${name}<br>${width}×${height}，高÷宽=${(height / width).toFixed(3)}</figcaption></figure>`).join('')
  fs.writeFileSync('artifacts/merge-adaptive-preview.html', `<!doctype html><meta charset="utf-8"><title>动态尺寸居中裁剪验证</title><style>body{font:16px sans-serif;margin:24px;background:#f3f4f6}section{display:flex;gap:12px;flex-wrap:wrap}figure{margin:0;padding:12px;background:white;border-radius:8px}figure img{width:180px;height:180px;object-fit:contain}figcaption{margin-top:8px}#result{max-width:100%;background:white}</style><h1>最小高宽比为基准：缩放并居中裁剪</h1><p>全部为合成测试图片，未使用个人数据。</p><section>${sourceCards}</section><h2>输出：1800×400，统一子图600×200</h2><p>基准为wide.png（高÷宽最小）；其他图等比例缩放后裁剪中心。每行最多3张，最后一格留白。</p><img id="result" src="data:image/jpeg;base64,${output.toString('base64')}"/>`)
  for (const invalid of [undefined, null, [], '1.png', Array(10).fill('1.png')]) {
    const result = await run(invalid)
    assert.equal(result.status, 400)
    assert.equal(reads.length + writes.length + directories.length, 0)
  }
  const missing = await run(['missing.png'])
  assert.equal(missing.error.message, 'Synthetic image not found')
  assert.equal(writes.length, 0)
  console.log('PASS: native Sharp dynamic JPEG/cells, counts1–9 row order/white blanks, minimum HEIGHT/WIDTH reference (not smallest dimensions), up/down scaling + center crop pixels, equal-ratio first reference, EXIF display orientation, single image dimensions preserved, invalid counts400 and no failed writes')
  console.log('Synthetic preview: artifacts/merge-adaptive-preview.html and merge-adaptive-mixed.jpg; no real data access or writes')
})().catch(error => { console.error(error); process.exitCode = 1 })
