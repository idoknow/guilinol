// node --test scripts/test-turn-culling.mjs — 不依赖浏览器、世界包或 Git 历史。
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {test} from 'node:test'
import {compileFunction} from 'node:vm'
import {gzipSync} from 'node:zlib'
import {transformSync} from 'esbuild'
import * as THREE from 'three'
import {WebGLAttributes} from 'three/src/renderers/webgl/WebGLAttributes.js'

// 原样执行两个生产模块，只隔离贴图、网络及其他系统。额外导出静态三角模板，
// 让对照组不必重写地形缝合算法；可见性、模板选择和索引拼接由测试独立决定。
function load(file, imports, extra = '') {
  const source = readFileSync(new URL(`../web/src/${file}`, import.meta.url), 'utf8')
  const {code} = transformSync(source + extra, {loader: 'ts', format: 'cjs', sourcefile: file})
  const run = compileFunction(code, ['module', 'require', 'createImageBitmap'], {filename: file})
  const mod = {exports: {}}
  run(
    mod,
    id => (id === 'three' ? THREE : (imports[id] ?? {})),
    async () => ({width: 1, height: 1}),
  )
  return mod.exports
}

const size = 256,
  step = 32,
  cols = 21,
  rows = 19
const left = -10 * size,
  top = -9 * size,
  width = cols * size,
  depth = rows * size
const side = size / step,
  stride = width / step + 1
const heights = new Int16Array(stride * (depth / step + 1)).fill(1480)
const noop = () => {}
const water = load('look/water.ts', {
  './mirror-gate': {GroundMirrorGate: class {}},
  './material-overhaul': {materialOverhaulUniforms: {}},
  './sky-overhaul': {skyOverhaulUniforms: {}},
})
const {overview, terrainPattern} = load(
  'world.ts',
  {
    './look/water': water,
    './world-url': {worldUrl: name => name},
    './lib/rapier-wasm': {fetchValidatedAsset: async name => (name === 'height' ? heights.buffer : new ArrayBuffer(0))},
    './asset-reporter': {installAssetReporter: noop},
    './baked-fixes': {setBakedFixes: noop},
    './look/config': {look: {roughness: 1, metalness: 0}},
    './look/night': {nightGround: noop},
    './look/countryside': {countryside: noop},
    './look/urban-ground': {urbanGround: noop},
    './static-freeze': {freezeStatic: noop},
  },
  '\nexport {terrainPattern}',
)

// 非方形世界，部分格子没有近景块但仍有总览。每格 0–3 个互不相邻的 8 m 水格，
// 高度相同，故每个水格恰好 6 个顶点，水面包围盒和源索引都能从输入直接得出。
const mask = new Uint8Array(((width / 8) * (depth / 8)) / 8)
const cells = [],
  chunks = []
let nextVertex = 0
for (let row = 0; row < rows; row++) {
  for (let col = 0; col < cols; col++) {
    const x = left + col * size,
      z = top + row * size
    const tile = (col + 3 * row) % 17 === 7 ? null : {x, z}
    if (tile) chunks.push(tile)
    const wet = (col + 2 * row + 1) % 4
    const waterBox = new THREE.Box3()
    for (let i = 0; i < wet; i++) {
      const u = 32 + 80 * i,
        v = 48 + 64 * i
      const bit = ((z - top + v) / 8) * (width / 8) + (x - left + u) / 8
      mask[bit >> 3] |= 1 << (bit % 8)
      waterBox.expandByPoint(new THREE.Vector3(x + u, 147.5, z + v))
      waterBox.expandByPoint(new THREE.Vector3(x + u + 8, 148.5, z + v + 8))
    }
    const landBox = new THREE.Box3(new THREE.Vector3(x, 148, z), new THREE.Vector3(x + size, 148, z + size))
    const indices = Uint32Array.from({length: wet * 6}, () => nextVertex++)
    cells.push({tile, x: x / size, z: z / size, landBox, waterBox, indices, offset: side * (row * stride + col)})
  }
}
const manifest = {
  chunkSize: size,
  extent: [left, top, width, depth],
  chunks,
  overview: {step, underlay: {file: 'height'}, texture: {file: 'color'}, waterMask: gzipSync(mask).toString('base64')},
}
const fine = terrainPattern(side, stride, false, 0)
const coarse = Array.from({length: 16}, (_, edges) => terrainPattern(side, stride, true, edges))

// 每帧从零扫描全图，无候选集、前缀或上一帧状态。水面没有地形的距离预筛选。
function reference(camera, aerial, covered) {
  const frustum = new THREE.Frustum().setFromProjectionMatrix(
    new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse),
  )
  const land = new Uint32Array(cells.length * fine.length),
    lake = new Uint32Array(nextVertex)
  const cx = Math.floor(camera.position.x / size),
    cz = Math.floor(camera.position.z / size)
  const near = (dx, dz) => Math.max(Math.abs(dx), Math.abs(dz)) <= (aerial ? 2 : 7)
  let n = 0,
    m = 0
  for (const {tile, x, z, landBox, waterBox, offset, indices} of cells) {
    if (covered.has(tile)) continue
    if (indices.length && frustum.intersectsBox(waterBox)) {
      lake.set(indices, m)
      m += indices.length
    }
    const dx = x - cx,
      dz = z - cz
    if (dx * dx + dz * dz > (camera.far / size + 2) ** 2 || !frustum.intersectsBox(landBox)) continue
    const edges = near(dx - 1, dz) | (near(dx, dz + 1) << 1) | (near(dx + 1, dz) << 2) | (near(dx, dz - 1) << 3)
    const pattern = tile && near(dx, dz) ? fine : coarse[edges]
    for (const index of pattern) land[n++] = offset + index
  }
  return [land.subarray(0, n), lake.subarray(0, m)]
}

function checkIndices(actual, expected, label) {
  assert.equal(actual.length, expected.length, `${label} 索引数`)
  for (let i = 0; i < expected.length; i++) {
    if (actual[i] !== expected[i]) assert.fail(`${label} [${i}] 期待 ${expected[i]}，实际 ${actual[i]}`)
  }
}

// 让 Three 自己按 version / updateRanges 决定上传，把 GL 写入落到内存。
// 在第一帧之前就分配零缓冲，避免首帧全量 bufferData 掩盖漏报的范围。
function monitor(mesh, name) {
  const {geometry} = mesh,
    {index} = geometry
  let gpu
  const attributes = WebGLAttributes({
    createBuffer: () => ({}),
    bindBuffer: noop,
    bufferData(_target, data) {
      gpu = data.slice()
    },
    bufferSubData(_target, bytes, data, start, count) {
      gpu.set(data.subarray(start, start + count), bytes / data.BYTES_PER_ELEMENT)
    },
  })
  const target = 0x8893 // ELEMENT_ARRAY_BUFFER
  attributes.update(index, target)
  let previous = new Uint32Array(),
    version = index.version
  return (expected, frame, defer) => {
    const label = `${frame} ${name}`
    const {start, count} = geometry.drawRange
    assert.equal(start, 0, label)
    assert.equal(count, expected.length, `${label} drawRange`)
    checkIndices(index.array.subarray(0, count), expected, `${label} CPU`)
    // 仅裁掉尾部（包括全空）与完全不变都不应触发上传。
    if (count <= previous.length && expected.every((value, i) => value === previous[i])) {
      assert.equal(index.version, version, `${label} 未改写索引却上传`)
    }
    if (index.version !== version) assert.ok(index.updateRanges.length, `${label} 意外全量上传`)
    for (const range of index.updateRanges) {
      assert.ok(range.start >= 0 && range.count > 0 && range.start + range.count <= index.count, `${label} 区间越界`)
    }
    const first = index.updateRanges[0]?.start
    if (!defer && count) {
      attributes.update(index, target)
      checkIndices(gpu.subarray(0, count), expected, `${label} GPU`)
      assert.equal(index.updateRanges.length, 0, `${label} 孤立更新区间`)
    }
    previous = expected
    version = index.version
    return {count, first}
  }
}

async function setup() {
  const base = await overview(manifest)
  const camera = new THREE.PerspectiveCamera(55, 16 / 9, 0.2, 8700)
  camera.position.set(-850, 156, -130)
  camera.rotation.set(-0.12, 0, 0, 'YXZ')
  const covered = new Set()
  const land = monitor(base.mesh.children[0], '地形'),
    lake = monitor(base.water, '远水')
  function toggle(tile, show) {
    assert.ok(tile, '必须使用 manifest 中的地块')
    if (show) covered.delete(tile)
    else covered.add(tile)
    base.toggle(tile, show)
  }
  function frame(label, {aerial = false, defer = false} = {}) {
    camera.updateMatrixWorld()
    const [ground, surface] = reference(camera, aerial, covered)
    base.update(camera, aerial)
    assert.equal(base.water.visible, surface.length > 0, `${label} 远水显隐`)
    return [land(ground, label, defer), lake(surface, label, defer)]
  }
  return {camera, frame, toggle}
}

test('原地转一圈、静止、仰视清空再回看：逐帧对照全图地形和远水', async () => {
  const {camera, frame} = await setup()
  const counts = label => frame(label).map(part => part.count)
  const front = counts('首帧')
  assert.ok(front.every(n => n > 0))
  counts('静止')
  let partial = [false, false]
  for (let degree = 1; degree <= 360; degree++) {
    camera.rotation.y = THREE.MathUtils.degToRad(degree)
    const parts = frame(`转向 ${degree}°`)
    partial = parts.map(({first}, i) => partial[i] || first > 0)
    if (degree === 180)
      assert.notDeepEqual(
        parts.map(p => p.count),
        front,
      )
    if (degree === 360)
      assert.deepEqual(
        parts.map(p => p.count),
        front,
      )
  }
  assert.deepEqual(partial, [true, true], '转向应实际触发局部上传')
  camera.rotation.x = Math.PI / 2
  assert.deepEqual(counts('仰视'), [0, 0])
  camera.rotation.y += 0.01
  assert.deepEqual(counts('空视锥继续旋转'), [0, 0])
  camera.rotation.set(-0.12, 0, 0, 'YXZ')
  assert.deepEqual(counts('恢复'), front)
})

test('在视野外被近景覆盖，转到正面仍隐藏；原地解除覆盖立即补齐', async () => {
  const {camera, frame, toggle} = await setup()
  camera.position.set(128, 156, 128)
  const cell = cells.find(c => c.x === 0 && c.z === 2)
  const front = frame('面朝北')
  toggle(cell.tile, false)
  const behind = frame('近景覆盖身后地块')
  assert.ok(behind.every(({count, first}, i) => count === front[i].count && first === undefined))
  camera.rotation.y = Math.PI
  const hidden = frame('转到正面，近景仍在')
  toggle(cell.tile, true)
  const shown = frame('近景卸载')
  assert.equal(shown[0].count - hidden[0].count, fine.length)
  assert.equal(shown[1].count - hidden[1].count, cell.indices.length)
  camera.rotation.y += 0.003
  frame('缓慢转动')
})

test('静止覆盖与恢复：尾部截短、重复隐藏、跳帧后合并未上传的较早改动', async () => {
  const {camera, frame, toggle} = await setup()
  // 俯视全图，第一块水的源起点正好是 0，最后一块是可隐藏的湿地。
  camera.position.set(128, 5348, 128)
  camera.rotation.x = -Math.PI / 2
  const full = frame('全图')
  assert.equal(full[1].count, nextVertex)
  const last = cells.at(-1).tile,
    middle = cells.find(c => c.x === 0 && c.z === 0).tile
  toggle(last, false)
  const trimmed = frame('只删末块')
  assert.ok(trimmed.every((part, i) => part.count < full[i].count && part.first === undefined))
  toggle(last, false)
  frame('重复隐藏')
  toggle(last, true)
  const restored = frame('恢复末块')
  assert.ok(
    restored.every((part, i) => part.first === trimmed[i].count),
    '不应重传未变的前缀',
  )
  toggle(cells[0].tile, false)
  frame('隐藏首块，渲染器跳过本帧', {defer: true})
  toggle(middle, false)
  frame('再隐藏中间块，消费两次更新')
  toggle(cells[0].tile, true)
  toggle(middle, true)
  frame('恢复两块')
  toggle(cells[3].tile, false)
  const dry = frame('只覆盖旱地')
  assert.equal(dry[1].count, nextVertex)
})

test('视距、变焦、飞行细节半径、跨格与绕行：改变候选集或仅改变投影', async () => {
  const {camera, frame} = await setup()
  const counts = (label, aerial) => frame(label, {aerial}).map(part => part.count)
  camera.far = 640
  camera.updateProjectionMatrix()
  const near = counts('短视距')
  camera.far = 8700
  camera.updateProjectionMatrix()
  const far = counts('长视距')
  assert.ok(far.every((n, i) => n > near[i]))
  const high = counts('切飞行', true)
  assert.ok(high[0] < far[0])
  assert.equal(high[1], far[1])
  assert.deepEqual(counts('切回地面'), far)
  camera.zoom = 2
  camera.updateProjectionMatrix()
  assert.ok(counts('只变焦').every((n, i) => n < far[i]))
  camera.far = 640
  camera.zoom = 1
  camera.updateProjectionMatrix()
  assert.deepEqual(counts('还原短视距'), near)
  camera.far = 8700
  camera.updateProjectionMatrix()
  camera.position.set(-0.05, 156, 128)
  counts('负坐标格边')
  camera.position.x = 0.05
  counts('移动不足 0.25 m 但跨格')
  for (let i = 0; i <= 48; i++) {
    const angle = (i * Math.PI) / 24
    camera.position.set(900 * Math.sin(angle), 420, 900 * Math.cos(angle))
    camera.lookAt(0, 148, 0)
    counts(`绕行 ${i}`, true)
  }
})
