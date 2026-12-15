import assert from 'node:assert/strict'
import test from 'node:test'
import {fasciaAtlas} from './fascia-atlas.ts'

const half = ['shop-fascias-half.webp', 'shop-fascias-emit-half.webp']
const full = ['shop-fascias.webp', 'shop-fascias-emit.webp']
const flush = () => new Promise(resolve => setImmediate(resolve))

function setup(compact = false) {
  const requests = []
  const installed = []
  const atlas = fasciaAtlas(
    compact,
    async file => {
      requests.push(file)
      return {file, decode: () => Promise.resolve()}
    },
    (color, emit) => installed.push([color.file, emit.file]),
  )
  return {requests, installed, atlas}
}

test('桌面从均衡降到低档不重复下载，只有高档请求原图', async () => {
  const {atlas, requests, installed} = setup()
  await atlas.select('mid')
  await atlas.select('low')
  assert.deepEqual(requests, half)
  await atlas.select('high')
  assert.deepEqual(requests, [...half, ...full])
  assert.deepEqual(installed, [half, full])
})

test('高档直接请求原图，移动设备始终只请求一对半尺寸贴图', async () => {
  const desktop = setup()
  await desktop.atlas.select('high')
  assert.deepEqual(desktop.requests, full)
  const mobile = setup(true)
  await mobile.atlas.select('high')
  await mobile.atlas.select('low')
  assert.deepEqual(mobile.requests, half)
  assert.deepEqual(mobile.installed, [half])
})

test('等待两张图解码，切回原档或释放后忽略迟到的回调', async () => {
  const installed = []
  let finish
  const held = new Promise(resolve => {
    finish = resolve
  })
  const atlas = fasciaAtlas(
    false,
    async file => ({file, decode: () => (file === full[1] ? held : Promise.resolve())}),
    (color, emit) => installed.push([color.file, emit.file]),
  )
  await atlas.select('mid')
  const first = atlas.select('high')
  await flush()
  assert.deepEqual(installed, [half])
  await atlas.select('low')
  finish()
  await first
  assert.deepEqual(installed, [half])
  const second = atlas.select('high')
  atlas.dispose()
  await second
  assert.deepEqual(installed, [half])
})

test('切档失败保留已有图集，允许重试', async t => {
  const warn = t.mock.method(console, 'warn', () => {})
  let fail = true
  const installed = []
  const atlas = fasciaAtlas(
    false,
    async file => {
      if (fail && file === full[0]) throw Error('offline')
      return {file, decode: () => Promise.resolve()}
    },
    (color, emit) => installed.push([color.file, emit.file]),
  )
  await atlas.select('low')
  await atlas.select('high')
  assert.deepEqual(installed, [half])
  assert.equal(warn.mock.calls[0].arguments[1].message, 'offline')
  fail = false
  await atlas.select('high')
  assert.deepEqual(installed, [half, full])
})

test('首次加载失败按 500 ms、2 s 重试，仍失败则停止', async t => {
  t.mock.timers.enable({apis: ['setTimeout']})
  t.mock.method(console, 'warn', () => {})
  const load = t.mock.fn(async () => {
    throw Error('offline')
  })
  const atlas = fasciaAtlas(false, load, assert.fail)
  await atlas.select('mid')
  for (const [delay, requests] of [
    [499, 2],
    [1, 4],
    [1999, 4],
    [1, 6],
    [60000, 6],
  ]) {
    t.mock.timers.tick(delay)
    await flush()
    assert.equal(load.mock.callCount(), requests)
  }
})

test('切回当前画质或释放场景会取消待执行的重试', async t => {
  t.mock.timers.enable({apis: ['setTimeout']})
  t.mock.method(console, 'warn', () => {})
  const requests = []
  const atlas = fasciaAtlas(
    false,
    async file => {
      requests.push(file)
      if (file === full[0]) throw Error('offline')
      return {decode: async () => {}}
    },
    () => {},
  )
  await atlas.select('mid')
  await atlas.select('high')
  await atlas.select('mid')
  t.mock.timers.tick(5000)
  await flush()
  assert.deepEqual(requests, [...half, ...full])
  await atlas.select('high')
  atlas.dispose()
  t.mock.timers.tick(5000)
  await flush()
  assert.deepEqual(requests, [...half, ...full, ...full])
})

test('切档时发光图解码失败，保留旧贴图并自动恢复，两个分片都复用原网格和 UV', async t => {
  const THREE = await import('three')
  const {mountCityUpgradeProps} = await import('./props.ts')
  const {ensureShardByKey, syncCityUpgradeQuality} = await import('./state.ts')
  const index = {shards: {'0_0': {}, '0_1': {}}}
  const shard = {fascias: [[0, 0, -2, 0, 4.3, 1.1, 0.1, 0]]}
  t.mock.method(globalThis, 'fetch', async url => Response.json(url.endsWith('index.json') ? index : shard))
  const keys = new Set(['0,0', '0,1'])
  await Promise.all(Array.from(keys, ensureShardByKey))
  const ctx = new Proxy({}, {get: () => () => ctx})
  globalThis.document = {createElement: () => ({getContext: () => ctx})}
  t.after(() => {
    delete globalThis.document
  })
  t.mock.timers.enable({apis: ['setTimeout']})
  t.mock.method(console, 'warn', () => {})
  t.mock.method(THREE.TextureLoader.prototype, 'load', () => new THREE.Texture())
  let fail = true
  t.mock.method(THREE.ImageLoader.prototype, 'loadAsync', async file => ({
    file,
    naturalWidth: file.endsWith('-half.webp') ? 1920 : 3840,
    naturalHeight: file.endsWith('-half.webp') ? 1280 : 2560,
    async decode() {
      if (fail && file.endsWith(full[1])) throw Error('decode')
    },
  }))
  const props = mountCityUpgradeProps(new THREE.Scene())
  t.after(() => props.dispose())
  props.update(new THREE.PerspectiveCamera(), keys, 200, true)
  await flush()
  const meshes = () => props.root.children.map(group => group.getObjectByName('city-upgrade-shop-fascias'))
  const before = meshes()
  assert.equal(before.length, 2)
  const geometry = before.map(mesh => mesh.geometry)
  const mat = before[0].material
  const old = [mat.map, mat.emissiveMap]
  assert.ok(old.every((tex, i) => tex.image.file.endsWith(half[i])))
  const disposed = t.mock.fn()
  for (const tex of old) tex.addEventListener('dispose', disposed)
  syncCityUpgradeQuality('high')
  await flush()
  assert.equal(mat.map, old[0])
  assert.equal(mat.emissiveMap, old[1])
  assert.equal(disposed.mock.callCount(), 0)
  fail = false
  t.mock.timers.tick(500)
  await flush()
  assert.ok(mat.map.image.file.endsWith(full[0]))
  assert.ok(mat.emissiveMap.image.file.endsWith(full[1]))
  assert.equal(disposed.mock.callCount(), 2)
  const after = meshes()
  assert.equal(after.length, 2)
  for (const [i, mesh] of after.entries()) {
    assert.equal(mesh, before[i])
    assert.equal(mesh.geometry, geometry[i])
    assert.equal(mesh.material, mat)
    assert.equal(mesh.geometry.attributes.uv.getX(0), Math.fround(1 / 1920))
  }
})
