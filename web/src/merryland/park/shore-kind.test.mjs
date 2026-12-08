// V2-E §7-5b 临水驳岸统一：岸线按 landscape.ts 同口径（4 m 网格逐三角按有向岸距切交线）取，逐段核立面类别。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { reliefHeight } from './relief.ts'
import { GRID, inCanyon, terrainCache } from './terrain.ts'
import { SHORE_CLIFF_H, TERRACE_SHORE_R, shoreKind } from './shore-kind.ts'

/** landscape.ts buildFineTerrain 岸线格同口径：每个跨岸三角一段交线 p → q（y = 网格插值高）。 */
function shoreCuts() {
  const { land, sdf } = terrainCache()
  const { x0, z0, step, nx, nz } = GRID
  const tv = (i, j) => ({ x: x0 + i * step, z: z0 + j * step, y: land[j * nx + i], s: sdf[j * nx + i] })
  const out = []
  for (let j = 0; j < nz - 1; j++) {
    for (let i = 0; i < nx - 1; i++) {
      const a = tv(i, j)
      const b = tv(i + 1, j)
      const c = tv(i, j + 1)
      const d = tv(i + 1, j + 1)
      for (const tri of [[a, c, b], [b, c, d]]) {
        const cut = []
        for (let e = 0; e < 3; e++) {
          const p = tri[e]
          const q = tri[(e + 1) % 3]
          if (p.s > 0 !== q.s > 0) {
            const t = p.s / (p.s - q.s)
            cut.push({ x: p.x + (q.x - p.x) * t, z: p.z + (q.z - p.z) * t, y: p.y + (q.y - p.y) * t })
          }
        }
        if (cut.length === 2 && Math.hypot(cut[1].x - cut[0].x, cut[1].z - cut[0].z) >= 0.05) out.push(cut)
      }
    }
  }
  return out
}

const CUTS = shoreCuts()
const reliefOf = ([p, q]) => Math.max(reliefHeight(p.x, p.z), reliefHeight(q.x, q.z))

test('城台临水边一律石砌驳岸：中国城北缘（翡翠湾南岸 2.0 m）整段 terrace，台边放坡入水段同类', () => {
  const china = CUTS.filter(([p, q]) => (p.x + q.x) / 2 > 126 && (p.x + q.x) / 2 < 192 && (p.z + q.z) / 2 > 166 && (p.z + q.z) / 2 < 176)
  assert.ok(china.length >= 20, `中国城北缘岸段 ${china.length}`)
  for (const s of china) {
    assert.ok(reliefOf(s) > 1.9, '中国城北缘是城台边')
    assert.equal(shoreKind(...s), 'terrace')
  }
  // 施工高 ≥ TERRACE_SHORE_R 的岸段：一段崖壁都没有（台面抬高不算崖）
  const built = CUTS.filter(s => reliefOf(s) >= TERRACE_SHORE_R)
  assert.ok(built.length >= china.length)
  for (const s of built) assert.equal(shoreKind(...s), 'terrace')
})

test('自然岸照旧：施工高 < TERRACE_SHORE_R 的岸段与改前口径（岸顶 < 2.2 m 且不在峡谷 = 低岸）逐段一致', () => {
  const count = { quay: 0, canyon: 0, lime: 0 }
  for (const s of CUTS) {
    if (reliefOf(s) >= TERRACE_SHORE_R) continue
    const [p, q] = s
    const top = Math.max(p.y, q.y)
    const canyon = inCanyon((p.x + q.x) / 2, (p.z + q.z) / 2)
    const before = top < SHORE_CLIFF_H && !canyon ? 'quay' : canyon ? 'canyon' : 'lime'
    const kind = shoreKind(p, q)
    assert.equal(kind, before, `${p.x.toFixed(1)},${p.z.toFixed(1)}`)
    count[kind]++
  }
  // 崖壁段数不变（改前 37 灰岩 + 141 峡谷，≥ 5 cm 的段）；对岸被台边放坡带起的 0.1–0.4 m 仍是低岸
  assert.equal(count.lime, 37)
  assert.equal(count.canyon, 141)
  const northBank = CUTS.filter(([p, q]) => (p.z + q.z) / 2 < 146 && (p.z + q.z) / 2 > 143 && (p.x + q.x) / 2 > 150 && (p.x + q.x) / 2 < 184)
  assert.ok(northBank.length >= 8)
  for (const s of northBank) assert.equal(shoreKind(...s), 'quay')
})
