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
async function verify(paths) {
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
  const metadata = await sharp(output).metadata()
  assert.deepEqual([metadata.width, metadata.height, metadata.format], [1200, 1800, 'jpeg'])
  const { data, info } = await sharp(output).removeAlpha().raw().toBuffer({ resolveWithObject: true })
  const cols = Math.min(3, paths.length), rows = Math.ceil(paths.length / cols)
  const width = 1200 / cols, height = 1800 / rows
  for (let index = 0; index < cols * rows; index++) {
    const x = Math.floor((index % cols) * width + width * 0.1)
    const y = Math.floor(Math.floor(index / cols) * height + height * 0.1)
    const offset = (y * info.width + x) * info.channels
    const actual = Array.from(data.subarray(offset, offset + 3))
    const expected = index < paths.length ? palette[Number.parseInt(paths[index]) - 1] : [255, 255, 255]
    assert.ok(actual.every((channel, i) => Math.abs(channel - expected[i]) <= 6), `Cell ${index + 1} of ${paths.length}: ${actual} vs ${expected}`)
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
    if ([2, 4, 7].includes(count)) fs.writeFileSync(`artifacts/merge-horizontal-${count}.jpg`, output)
  }
  await verify(['9.png', '3.png', '1.png', '8.png'])
  for (const invalid of [undefined, null, [], '1.png', Array(10).fill('1.png')]) {
    const result = await run(invalid)
    assert.equal(result.status, 400)
    assert.equal(reads.length + writes.length + directories.length, 0)
  }
  const missing = await run(['missing.png'])
  assert.equal(missing.error.message, 'Synthetic image not found')
  assert.equal(writes.length, 0)
  console.log('PASS: native Sharp JPEG 1200×1800, counts1–9 left-to-right/three per row, partial rows white/left-aligned, arbitrary selection order, invalid counts400 and failed input never saved')
  console.log('Synthetic previews: artifacts/merge-horizontal-{2,4,7}.jpg; no real data access or writes')
})().catch(error => { console.error(error); process.exitCode = 1 })
