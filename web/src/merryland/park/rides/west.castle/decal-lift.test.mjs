import assert from 'node:assert/strict'
import test from 'node:test'
import { DECAL_GAP, liftDecals } from './decal-lift.ts'

/** 拼一个最小人形底稿：tris = [[三个顶点 xyz], 线性色 rgb, 肢码]。 */
function rest(tris) {
  const n = tris.length * 3
  const pos = new Float32Array(n * 3), nor = new Float32Array(n * 3), col = new Float32Array(n * 3), limb = new Uint8Array(n)
  tris.forEach(([vs, c, l], t) => {
    vs.forEach((v, k) => {
      const i = t * 3 + k
      pos.set(v, i * 3)
      nor.set([0, 0, 1], i * 3)
      col.set(c, i * 3)
      limb[i] = l
    })
  })
  return { n, pos, nor, col, limb, pivots: new Float32Array(15), tips: new Float32Array(15), top: 1, hipY: 0 }
}
const skin = [0.5, 0.2, 0.1], dark = [0.02, 0.01, 0.01], white = [0.9, 0.85, 0.8]
const quad = (z, c, l = 0, s = 0.05) => [
  [[[-s, -s, z], [s, -s, z], [s, s, z]], c, l],
  [[[-s, -s, z], [s, s, z], [-s, s, z]], c, l],
]
const tri = (z, c, l = 0, s = 0.01) => [[[-s, -s, z], [s, -s, z], [0, s, z]], c, l]
const zOf = (r, t) => (r.pos[t * 9 + 2] + r.pos[t * 9 + 5] + r.pos[t * 9 + 8]) / 3

test('贴片抬离：眉眼贴片离皮肤 < DECAL_GAP 时外推到 ≥ DECAL_GAP；皮肤不动', () => {
  const r = rest([...quad(0, skin), tri(0.0003, dark)])
  const s = liftDecals(r)
  assert.ok(s.pairs >= 1 && s.moved === 3)
  assert.equal(zOf(r, 0), 0)
  assert.equal(zOf(r, 1), 0)
  assert.ok(zOf(r, 2) >= DECAL_GAP - 1e-6, `decal z ${zOf(r, 2)}`)
})

test('完全共面按绘制顺序：后画的那片外推', () => {
  const r = rest([...quad(0, skin), tri(0, dark)])
  liftDecals(r)
  assert.ok(zOf(r, 2) >= DECAL_GAP - 1e-6)
  assert.equal(zOf(r, 0), 0)
})

test('多层叠放逐轮收敛：皮肤 < 眼白 < 瞳孔，层间都 ≥ DECAL_GAP', () => {
  const r = rest([...quad(0, skin), tri(0.0002, white, 0, 0.02), tri(0.0005, dark, 0, 0.008)])
  const s = liftDecals(r)
  assert.ok(s.rounds >= 2)
  assert.ok(zOf(r, 2) >= DECAL_GAP - 1e-6)
  assert.ok(zOf(r, 3) - zOf(r, 2) >= DECAL_GAP - 1e-6, `pupil-white ${zOf(r, 3) - zOf(r, 2)}`)
})

test('不该动的不动：同色叠层、跨肢叠层、已离 ≥ DECAL_GAP、侧向不重叠', () => {
  const same = rest([...quad(0, skin), tri(0.0003, skin)])
  assert.equal(liftDecals(same).moved, 0)
  const cross = rest([...quad(0, skin, 0), tri(0.0003, dark, 3)])
  assert.equal(liftDecals(cross).moved, 0)
  const far = rest([...quad(0, skin), tri(DECAL_GAP + 0.0005, dark)])
  assert.equal(liftDecals(far).moved, 0)
  const apart = rest([...quad(0, skin), [[[0.2, 0.2, 0.0003], [0.22, 0.2, 0.0003], [0.21, 0.22, 0.0003]], dark, 0]])
  assert.equal(liftDecals(apart).moved, 0)
})
