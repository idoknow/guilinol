import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {gzipSync} from 'node:zlib'
import {FLORA_SPACING, plantStrip} from './planting.ts'
import {FLORA_SPECIES, Flora} from './species.ts'
import {decodeFlora} from './record.ts'

// IDOK-1228 roadside shrubs: worker planting rules and the baked .flora record layout (docs/trees.md section 6).
const fix = JSON.parse(
  readFileSync(new URL('../../../pipeline/fixes/zzzzz-roadside-flora.json', import.meta.url), 'utf8'),
)

function strip(scheme, half = 0.29) {
  const out = []
  plantStrip(
    (x, y, z, species, scale, seed) => out.push({x, y, z, species, scale, seed}),
    scheme,
    0,
    0,
    0,
    40,
    half,
    () => 150.195,
    -980,
    120,
  )
  return out
}

test('分隔带种植确定、不出带、中央带只用灌木色块', () => {
  const a = strip('median'),
    b = strip('median')
  assert.deepEqual(a, b)
  assert.ok(a.length > 50 && a.length < 110, `40 m 中央带株数: ${a.length}`)
  const allowed = new Set([Flora.GoldenPrivet, Flora.Pittosporum, Flora.Loropetalum, Flora.Azalea])
  for (const p of a) {
    assert.ok(Math.abs(p.x) <= 0.29 * 0.18 + 1e-6, `横向偏移 ${p.x}`)
    assert.ok(p.z >= 0 && p.z <= 40)
    assert.ok(allowed.has(p.species), `中央带出现品种 ${p.species}`)
    assert.ok(p.scale >= 0.86 && p.scale <= 1.12 && p.seed >= 0 && p.seed < 1)
    assert.equal(p.y, 150.195 - 0.04)
  }
  const hedge = strip('hedge', 0.45)
  assert.ok(
    hedge.every(p => Math.abs(p.x) <= 0.45 * 0.55 + 0.06 + 1e-6),
    '绿篱两行都在带内',
  )
  assert.ok(
    strip('planter').every(p => p.species !== Flora.Canna),
    '木花箱不种美人蕉',
  )
})

test('品种表与管线修补参数一致', () => {
  assert.equal(FLORA_SPECIES.length, 8)
  assert.deepEqual(fix.params.spacing, FLORA_SPACING)
  for (const band of fix.params.bands) for (const s of band) assert.ok(s >= 0 && s < FLORA_SPECIES.length)
})

test('.flora 记录解码为世界坐标', () => {
  const rec = Buffer.alloc(32)
  rec.writeInt32LE(1234, 0)
  rec.writeInt32LE(25500, 4)
  rec.writeInt32LE(15020, 8)
  rec.writeUInt8(4, 12)
  rec.writeUInt8(97, 13)
  rec.writeUInt8(255, 14)
  rec.writeInt32LE(-5, 16)
  rec.writeInt32LE(0, 20)
  rec.writeInt32LE(14999, 24)
  rec.writeUInt8(7, 28)
  rec.writeUInt8(112, 29)
  rec.writeUInt8(0, 30)
  assert.ok(gzipSync(rec).length < rec.length + 40)
  const out = decodeFlora({x: -1024, z: 256}, rec.buffer.slice(rec.byteOffset, rec.byteOffset + rec.length))
  const r = v => Math.round(v * 1000) / 1000
  assert.deepEqual(Array.from(out, r), [-1011.66, 150.2, 511, 4, 0.97, 1, -1024.05, 149.99, 256, 7, 1.12, 0])
})
