// V2-E 第 6 步 火山登顶步道 + 观景台（TERRAIN-PLAN §20）单测：坡度、无断头、台沿压顶覆盖、火山口不可走、渲染地面同数、台层封住。
import test from 'node:test'
import assert from 'node:assert/strict'
import { RELIEF_WALL_INNER, floorAt, reliefWalls, resolveMove, walkable } from '../collision.ts'
import { GRID, groundHeight, terrainCache } from './terrain.ts'
import { RAMP_RUN, RELIEF_CONES, VOLCANO_MITER_DEPTH, onVolcanoDeck, reliefHeight, trailGeo, trailNearest, trailPoint, volcanoScopes, volcanoWalls } from './relief.ts'

const cone = RELIEF_CONES.find(c => c.trail)
const g = cone && trailGeo(cone)
const [DECK_R, TOP] = cone.tiers[cone.tiers.length - 1]
/** 可走宽度内的侧线偏距：半宽 − 压顶矮墙碰撞盒内沿 0.48 − 人体半径 0.35 ≈ 1.37，取 1.2。 */
const SIDE = 1.2

/** 中线偏 off 米的取样（每段内 0.25 m 一点，段间按方角拐）。 */
function sideLine(off) {
  const out = []
  for (const q of g.segs) {
    const nx = q.uz
    const nz = -q.ux
    for (let t = 0; t <= q.len + 1e-9; t += 0.25) out.push([q.ax + q.ux * t + nx * off, q.az + q.uz * t + nz * off])
  }
  return out
}

/** 墙区起点（第一处有两侧矮墙的里程）。 */
function wallStart() {
  let s = Infinity
  for (const w of volcanoWalls()) if (w.pad.endsWith(':trail')) s = Math.min(s, trailNearest(g, (w.a[0] + w.b[0]) / 2, (w.a[1] + w.b[1]) / 2).s)
  return s
}

const inA = (x, z, sWall) => onVolcanoDeck(cone, x, z) || (trailNearest(g, x, z).d <= g.trail.half && trailNearest(g, x, z).s >= sWall - 1)

test('步道几何：中线落 4 m 网格格心、轴向、半宽 ≥ 2.2，从园路口一直升到顶层台面', () => {
  assert.ok(cone && g, '火山有登顶步道')
  assert.ok(g.trail.half >= 2.2)
  for (const [x, z] of g.trail.line) {
    assert.equal((((x - GRID.x0) % GRID.step) + GRID.step) % GRID.step, GRID.step / 2, `x ${x} 不在格心`)
    assert.equal((((z - GRID.z0) % GRID.step) + GRID.step) % GRID.step, GRID.step / 2, `z ${z} 不在格心`)
  }
  for (const q of g.segs) assert.ok(Math.abs(q.ux) < 1e-9 || Math.abs(q.uz) < 1e-9, '段轴向')
  const [sx, sz] = g.trail.line[0]
  assert.ok(Math.abs(reliefHeight(sx, sz)) < 0.05, '园路口接平')
  const [ex, ez] = g.trail.line[g.trail.line.length - 1]
  assert.ok(Math.abs(reliefHeight(ex, ez) - TOP) < 0.05, '终点 = 顶层台面')
  assert.ok(Math.hypot(ex - cone.x, ez - cone.z) <= DECK_R, '终点在观景台上')
})

test('步道坡度：中线与两侧（可走宽度内）施工高差 ≤ 1:12，渲染地面（groundHeight）≤ 1:12', () => {
  const bad = []
  for (const off of [0, SIDE, -SIDE]) {
    const P = sideLine(off)
    for (let i = 1; i < P.length; i++) {
      const [x0, z0] = P[i - 1]
      const [x1, z1] = P[i]
      const L = Math.hypot(x1 - x0, z1 - z0)
      if (L < 0.1) continue
      const r = Math.abs(reliefHeight(x1, z1) - reliefHeight(x0, z0)) / L
      const h = Math.abs(groundHeight(x1, z1) - groundHeight(x0, z0)) / L
      if (r > 1 / RAMP_RUN + 1e-6 || h > 1 / RAMP_RUN + 0.005) bad.push(`off ${off} (${x1.toFixed(2)}, ${z1.toFixed(2)}) 施工 ${r.toFixed(3)} 渲染 ${h.toFixed(3)}`)
    }
  }
  assert.deepEqual(bad.slice(0, 10), [])
})

test('渲染地面与 groundHeight / 施工高差同一套数：步道与台顶抽样一致', () => {
  // 步道面：施工高差 = 渲染地面（林地起伏已压平、步道格整格落在步道面上）
  const bad = []
  for (const off of [0, SIDE, -SIDE, 2, -2]) {
    for (const [x, z] of sideLine(off)) {
      const d = groundHeight(x, z) - reliefHeight(x, z)
      if (Math.abs(d) > 0.05) bad.push(`(${x.toFixed(2)}, ${z.toFixed(2)}) ${d.toFixed(3)}`)
    }
  }
  assert.deepEqual(bad.slice(0, 10), [])
  // 台顶加密格：网格三角（渲染用的同一组顶点）重心插值 = groundHeight
  const { fine } = terrainCache()
  const cnx = GRID.nx - 1
  let cells = 0
  for (const [k, f] of fine) {
    const i = k % cnx
    const j = Math.floor(k / cnx)
    const cx = GRID.x0 + (i + 0.5) * GRID.step
    const cz = GRID.z0 + (j + 0.5) * GRID.step
    if (Math.hypot(cx - cone.x, cz - cone.z) > DECK_R + 5) continue
    cells++
    for (let t = 0; t < f.length; t += 9) {
      const mx = (f[t] + f[t + 3] + f[t + 6]) / 3
      const my = (f[t + 1] + f[t + 4] + f[t + 7]) / 3
      const mz = (f[t + 2] + f[t + 5] + f[t + 8]) / 3
      assert.ok(Math.abs(groundHeight(mx, mz) - my) < 1e-3, `加密格三角重心 (${mx.toFixed(2)}, ${mz.toFixed(2)})`)
    }
  }
  assert.ok(cells > 0, '台顶有加密格')
  // 观景台面：施工高差 = 顶层台面，渲染地面贴着它
  for (let r = cone.crater.r + 0.6; r < DECK_R - 0.6; r += 0.5) {
    for (let k = 0; k < 36; k++) {
      const x = cone.x + r * Math.cos((k / 36) * Math.PI * 2)
      const z = cone.z + r * Math.sin((k / 36) * Math.PI * 2)
      if (!onVolcanoDeck(cone, x, z)) continue
      assert.ok(Math.abs(groundHeight(x, z) - TOP) < 0.06, `台面 (${x.toFixed(1)}, ${z.toFixed(1)}) ${groundHeight(x, z).toFixed(3)}`)
    }
  }
})

test('无断头：从园路口沿中线一路走上观景台，中线全程可站', () => {
  for (const [x, z] of sideLine(0)) assert.ok(walkable(x, z), `中线 (${x.toFixed(2)}, ${z.toFixed(2)}) 不可站`)
  let p = { x: g.trail.line[0][0], z: g.trail.line[0][1] }
  for (const [tx, tz] of g.trail.line.slice(1)) {
    for (let k = 0; k < 800; k++) {
      const dx = tx - p.x
      const dz = tz - p.z
      const L = Math.hypot(dx, dz)
      if (L < 0.05) break
      const s = Math.min(0.3, L)
      p = resolveMove(p, { x: p.x + (dx / L) * s, z: p.z + (dz / L) * s })
    }
    assert.ok(Math.hypot(p.x - tx, p.z - tz) < 0.1, `卡在 (${p.x.toFixed(2)}, ${p.z.toFixed(2)})，目标 (${tx}, ${tz})`)
  }
  assert.ok(onVolcanoDeck(cone, p.x, p.z), '终点站在观景台上')
  assert.ok(Math.abs(floorAt(p.x, p.z) - TOP) < 0.1)
})

test('观景台：台沿压顶覆盖 100%（步道入口除外），往外走掉不下去', () => {
  const sWall = wallStart()
  const walls = volcanoWalls().filter(w => w.pad.endsWith(':deck') || w.pad.endsWith(':trail'))
  const segDist = (x, z, w) => {
    const [ax, az] = w.a
    const [bx, bz] = w.b
    const ux = bx - ax
    const uz = bz - az
    const t = Math.max(0, Math.min(1, ((x - ax) * ux + (z - az) * uz) / (ux * ux + uz * uz)))
    return Math.hypot(x - ax - ux * t, z - az - uz * t)
  }
  let entrance = 0
  const N = 720
  for (let k = 0; k < N; k++) {
    const a = (k / N) * Math.PI * 2
    const ux = Math.cos(a)
    const uz = Math.sin(a)
    let r = cone.crater.r + 0.6
    while (r < DECK_R + 0.5 && onVolcanoDeck(cone, cone.x + ux * (r + 0.05), cone.z + uz * (r + 0.05))) r += 0.05
    const x = cone.x + ux * r
    const z = cone.z + uz * r
    // 台沿外一步还在步道面上 = 入口
    if (inA(cone.x + ux * (r + 0.3), cone.z + uz * (r + 0.3), sWall)) {
      entrance++
      continue
    }
    assert.ok(walls.some(w => segDist(x, z, w) < 0.2), `台沿 (${x.toFixed(2)}, ${z.toFixed(2)}) 没有压顶`)
  }
  // 末段沿台沿切进台面（z 94 那条边上 x 38–44.5 与台面重叠），入口 ≈ 60°：外侧由步道外沿矮墙兜住
  assert.ok(entrance > 0 && entrance < N / 5, `入口方位 ${entrance}/${N}`)
  // 往外走：72 个方位从台面朝外直走 12 m，停下处仍在台面或步道面上
  for (let k = 0; k < 72; k++) {
    const a = (k / 72) * Math.PI * 2
    const ux = Math.cos(a)
    const uz = Math.sin(a)
    let p = { x: cone.x + ux * 5.4, z: cone.z + uz * 5.4 }
    if (!walkable(p.x, p.z)) continue
    for (let i = 0; i < 40; i++) p = resolveMove(p, { x: p.x + ux * 0.3, z: p.z + uz * 0.3 })
    assert.ok(inA(p.x, p.z, sWall), `方位 ${k * 5}° 走出台面到 (${p.x.toFixed(2)}, ${p.z.toFixed(2)})`)
  }
})

test('火山口不可走：口内任何一点都不可站，也走不进去', () => {
  for (let x = cone.x - cone.crater.r; x <= cone.x + cone.crater.r; x += 0.25) {
    for (let z = cone.z - cone.crater.r; z <= cone.z + cone.crater.r; z += 0.25) {
      if (Math.hypot(x - cone.x, z - cone.z) >= cone.crater.r) continue
      assert.ok(!walkable(x, z), `火山口 (${x.toFixed(2)}, ${z.toFixed(2)}) 可站`)
    }
  }
  for (let k = 0; k < 36; k++) {
    const a = (k / 36) * Math.PI * 2
    let p = { x: cone.x + Math.cos(a) * 5.4, z: cone.z + Math.sin(a) * 5.4 }
    if (!walkable(p.x, p.z)) continue
    for (let i = 0; i < 30; i++) p = resolveMove(p, { x: p.x - Math.cos(a) * 0.3, z: p.z - Math.sin(a) * 0.3 })
    assert.ok(Math.hypot(p.x - cone.x, p.z - cone.z) > cone.crater.r, `方位 ${k * 10}° 走进火山口`)
  }
})

test('台层陡坎照旧挡：从园路口出发能到的地方，锥脚以内只有步道面和观景台', () => {
  const sWall = wallStart()
  const S = 0.5
  const X0 = cone.x - 34
  const Z0 = cone.z - 38
  const nx = Math.round(54 / S + 34 / S) + 1
  const nz = Math.round(76 / S) + 1
  const seen = new Uint8Array(nx * nz)
  const [sx, sz] = g.trail.line[0]
  const si = Math.round((sx - X0) / S)
  const sj = Math.round((sz - Z0) / S)
  assert.ok(si >= 0 && si < nx && sj >= 0 && sj < nz, '起点在搜索框内')
  const q = [si, sj]
  seen[sj * nx + si] = 1
  const leaks = []
  let deck = 0
  for (let h = 0; h < q.length; h += 2) {
    const i = q[h]
    const j = q[h + 1]
    const x = X0 + i * S
    const z = Z0 + j * S
    const d = Math.hypot(x - cone.x, z - cone.z)
    if (d <= DECK_R && onVolcanoDeck(cone, x, z)) deck++
    if (d < cone.tiers[0][0] && !inA(x, z, sWall)) leaks.push(`(${x}, ${z})`)
    for (const [a, b] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const ii = i + a
      const jj = j + b
      if (ii < 0 || jj < 0 || ii >= nx || jj >= nz) continue
      const k = jj * nx + ii
      if (seen[k]) continue
      const tx = X0 + ii * S
      const tz = Z0 + jj * S
      const r = resolveMove({ x, z }, { x: tx, z: tz })
      if (Math.hypot(r.x - tx, r.z - tz) > 0.02) continue
      seen[k] = 1
      q.push(ii, jj)
    }
  }
  assert.deepEqual(leaks.slice(0, 10), [])
  assert.ok(deck > 100, `走得到观景台 ${deck}`)
})

test('火山矮墙条目：≤ 2 m 一段（折点补角另伸）、法向单位长；锥脚一圈只碰撞，步道 / 台沿 / 火山口进挡墙表', () => {
  assert.equal(VOLCANO_MITER_DEPTH, RELIEF_WALL_INNER, '折点补角深度 = 矮墙内侧面离边线')
  const vw = volcanoWalls()
  const pads = new Set(vw.map(w => w.pad.split(':')[1]))
  assert.deepEqual([...pads].sort(), ['crater', 'deck', 'foot', 'trail'])
  for (const w of vw) {
    assert.ok(Math.hypot(w.b[0] - w.a[0], w.b[1] - w.a[1]) <= 2.0 + 0.11 + 2 * VOLCANO_MITER_DEPTH, `${w.pad} 段长`)
    assert.ok(Math.abs(Math.hypot(w.nx, w.nz) - 1) < 1e-6)
  }
  // 火山口一圈矮墙内侧面（离口沿 VOLCANO_MITER_DEPTH，朝台面一侧）首尾相接不张口：内侧面线段两两相交或相接
  const crater = vw.filter(w => w.pad.endsWith(':crater'))
  const face = w => {
    const d = VOLCANO_MITER_DEPTH
    return [[w.a[0] - w.nx * d, w.a[1] - w.nz * d], [w.b[0] - w.nx * d, w.b[1] - w.nz * d]]
  }
  for (let k = 0; k < crater.length; k++) {
    const [, b] = face(crater[k])
    const [a2, b2] = face(crater[(k + 1) % crater.length])
    // 前一段内侧面终点到后一段内侧面线的横向距离 ≈ 0 且落在后一段起点之前（搭上）
    const l = Math.hypot(b2[0] - a2[0], b2[1] - a2[1])
    const ux = (b2[0] - a2[0]) / l
    const uz = (b2[1] - a2[1]) / l
    const t = (b[0] - a2[0]) * ux + (b[1] - a2[1]) * uz
    const off = Math.abs(-(b[0] - a2[0]) * uz + (b[1] - a2[1]) * ux)
    assert.ok(off < 0.02 && t > -0.02, `火山口第 ${k} 折点内侧面张口 off ${off.toFixed(3)} t ${t.toFixed(3)}`)
  }
  const all = reliefWalls()
  for (const w of vw) assert.ok(all.includes(w), '进 collision.reliefWalls 表')
})

test('望远镜：落在观景台面上、离开步道入口，靠锥心一侧留得出人走的绕行道', () => {
  const scopes = volcanoScopes()
  assert.ok(scopes.length >= 1 && scopes.length <= 2, '1–2 架')
  const [ex, ez] = trailPoint(g, g.length)
  for (const s of scopes) {
    assert.ok(onVolcanoDeck(cone, s.x, s.z), `(${s.x.toFixed(2)}, ${s.z.toFixed(2)}) 不在台面上`)
    assert.ok(Math.abs(groundHeight(s.x, s.z) - groundHeight(cone.x + s.ux * 5, cone.z + s.uz * 5)) < 0.15, '台面同高')
    assert.ok(Math.hypot(s.x - ex, s.z - ez) > 3, '不堵步道入口')
    assert.ok(Math.abs(Math.hypot(s.ux, s.uz) - 1) < 1e-9, '朝外单位向量')
    // 靠锥心一侧（镜身 0.26 + 人半径 0.35 再让 0.1）可站
    const r = Math.hypot(s.x - cone.x, s.z - cone.z) - 0.26 - 0.45
    assert.ok(walkable(cone.x + s.ux * r, cone.z + s.uz * r), '内侧绕行可站')
  }
})
