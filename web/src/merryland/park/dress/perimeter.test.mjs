// IDOK-644 V2-D 整园围墙：边界闭合不自交；项目 / 园路 / 桥 / 排队线都在圈内且离墙 ≥ 1.5 m；
// 洪水填充（collision.resolveMove / walkable）证明除正门外出不了园、员工门过不去；与现有围墙 / 城墙接缝 < 0.3 m。
import assert from 'node:assert/strict'
import test from 'node:test'
import { MLD_DECKS, MLD_PARK, MLD_PERIMETER, MLD_PLAYER, MLD_SITES, chinaWallSouthEnd, wallBox } from '../../contract.ts'
import { insideObstacle, nearestWalkable, resolveMove, walkable } from '../../collision.ts'
import { buildPathGraph } from '../core/paths.ts'
import { reliefHeight } from '../relief.ts'
import { groundHeight, surfaceAt } from '../terrain.ts'
import {
  FOLLOW_TOL,
  LAND_SPECS,
  PERIMETER_CLEAR_M,
  distToBarrier,
  forecourt,
  insidePerimeter,
  panelBreaks,
  perimeterObstacles,
  perimeterPlan,
  perimeterProfiles,
  segCross,
  segProject,
  siteOutline,
} from './perimeter-plan.ts'

const plan = perimeterPlan()
const NEW = ['wall', 'rail']

function densify(line, step = 1) {
  if (line.length === 1) return [line[0]]
  const out = [line[0]]
  for (let i = 1; i < line.length; i++) {
    const a = line[i - 1]
    const b = line[i]
    const n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / step))
    for (let k = 1; k <= n; k++) out.push([a[0] + ((b[0] - a[0]) * k) / n, a[1] + ((b[1] - a[1]) * k) / n])
  }
  return out
}

/** 一条要让开的东西：每个采样点都在圈内（或跨在 V2-D 之前就有的墙上），且离新墙 / 栏 ≥ 净距。 */
function checkClear(label, line, half, fails) {
  for (const [x, z] of densify(line)) {
    const inside = insidePerimeter(x, z)
    if (!inside && distToBarrier(x, z, ['existing']) > 3) fails.push(`${label} (${x.toFixed(1)}, ${z.toFixed(1)}) 在园外`)
    const d = distToBarrier(x, z, NEW) - half
    if (d < PERIMETER_CLEAR_M - 1e-6) fails.push(`${label} (${x.toFixed(1)}, ${z.toFixed(1)}) 离墙 ${d.toFixed(2)} m`)
  }
}

test('V2-D 边界：闭合、不自交、只有一个正门', () => {
  const s = plan.segs
  assert.ok(s.length >= 20)
  for (let i = 0; i < s.length; i++) {
    const nx = s[(i + 1) % s.length]
    assert.ok(s[i].length > 0.05, `段 ${i} 太短`)
    assert.deepEqual(s[i].b, nx.a, `段 ${i} 与下一段不相接`)
  }
  for (let i = 0; i < s.length; i++) {
    for (let j = i + 2; j < s.length; j++) {
      if (i === 0 && j === s.length - 1) continue
      assert.ok(!segCross(s[i].a, s[i].b, s[j].a, s[j].b), `段 ${i}（${s[i].kind}）与段 ${j}（${s[j].kind}）相交`)
    }
  }
  assert.equal(s.filter(q => q.kind === 'gate').length, 1)
  const gate = s.find(q => q.kind === 'gate')
  assert.deepEqual([gate.a, gate.b], [MLD_PARK.fenceSouth[0], MLD_PARK.fenceNorth[0]])
  // 正门门楼两塔之间就是票口；门内广场在圈内、门外落客点在圈外。
  assert.ok(insidePerimeter(MLD_PARK.gate.x - 12, MLD_PARK.gate.z))
  assert.ok(!insidePerimeter(MLD_PARK.arrival.x, MLD_PARK.arrival.z))
  assert.ok(plan.lengths.wall > 400 && plan.lengths.rail > 300, JSON.stringify(plan.lengths))
})

test('V2-D 边界：水域段真在湖面上（除两端接岸 4 m）', () => {
  for (const s of plan.segs.filter(q => q.kind === 'water')) {
    for (let d = 4; d < s.length - 4; d += 1) {
      const t = d / s.length
      const x = s.a[0] + (s.b[0] - s.a[0]) * t
      const z = s.a[1] + (s.b[1] - s.a[1]) * t
      assert.equal(surfaceAt(x, z), 'water', `水域段 (${x.toFixed(1)}, ${z.toFixed(1)}) 落在陆地上（墙会断口）`)
    }
  }
})

test('V2-D 边界：七个片区全部项目占地、园路、桥、排队线都在圈内且离墙 ≥ 1.5 m', () => {
  const fails = []
  let n = 0
  for (const [id, s] of Object.entries(MLD_SITES)) {
    const o = siteOutline(s)
    checkClear(`占地 ${id}`, o.line, o.half, fails)
    n++
  }
  for (const l of LAND_SPECS) {
    for (const a of l.attractions) {
      if (a.site && typeof a.site === 'object') {
        const o = siteOutline(a.site)
        checkClear(`项目 ${a.id}`, o.line, o.half, fails)
      }
      if (a.queue?.length && !(a.land === 'gate' && forecourt(a.queue[0][0], a.queue[0][1], 'gate'))) checkClear(`排队 ${a.id}`, a.queue, 0.6, fails)
      n++
    }
  }
  assert.ok(n > 40)
  const lands = new Set()
  for (const e of buildPathGraph().edges) {
    const pts = densify(e.points, 2).filter(p => !forecourt(p[0], p[1], e.land))
    for (const p of pts) checkClear(`园路 ${e.kind}/${e.land}`, [p], e.widthM / 2, fails)
    if (pts.length) lands.add(e.land)
  }
  for (const id of ['china', 'west', 'dream', 'pirate', 'pacific', 'europe', 'mantuoluo']) assert.ok(lands.has(id), `园路缺片区 ${id}`)
  for (const d of MLD_DECKS) {
    if (d.kind === 'line') checkClear(`桥 ${d.id}`, d.axis, d.outerHalf, fails)
    else checkClear(`平台 ${d.id}`, siteOutline({ x: d.x, z: d.z, hw: d.hw, hd: d.hd, rot: d.rot }).line, 0, fails)
  }
  assert.deepEqual(fails.slice(0, 12), [])
})

test('V2-D 接缝：与 fenceNorth / cityWall / fenceSouth / 中国城西城墙相接处 < 0.3 m', () => {
  const pk = MLD_PARK
  const s = plan.segs
  const near = (p, kinds) => Math.min(...s.filter(q => kinds.includes(q.kind)).map(q => segProject(p, q.a, q.b).d))
  // fenceNorth 东端 = cityWall 西端（现有，逐位相同）
  assert.ok(Math.hypot(pk.fenceNorth[1][0] - pk.cityWall[0][0], pk.fenceNorth[1][1] - pk.cityWall[0][1]) < 0.3)
  // cityWall 东端 → 新墙起点
  const cwEnd = pk.cityWall[pk.cityWall.length - 1]
  const first = s.find(q => q.kind === 'wall' || q.kind === 'rail')
  assert.ok(Math.hypot(first.a[0] - cwEnd[0], first.a[1] - cwEnd[1]) < 0.3, `cityWall 东端缝 ${JSON.stringify(first.a)}`)
  // 正门广场西岸 → fenceSouth 南端
  const i = s.findIndex(q => q.kind === 'existing' && q.a[0] === pk.fenceSouth[1][0] && q.a[1] === pk.fenceSouth[1][1])
  assert.ok(i > 0)
  assert.ok(NEW.includes(s[i - 1].kind))
  assert.ok(Math.hypot(s[i - 1].b[0] - pk.fenceSouth[1][0], s[i - 1].b[1] - pk.fenceSouth[1][1]) < 0.3)
  // 中国城西城墙：南端压在 fenceNorth 上（边界的一段），北端伸进湖里（园内湖湾，不留陆地缝）
  assert.ok(near([pk.chinaWallX, chinaWallSouthEnd()], ['existing']) < 0.3)
  assert.equal(surfaceAt(pk.chinaWallX, pk.chinaWallNorthZ), 'water')
  // 新墙 / 栏碰撞首尾相接：相邻两段的碰撞盒在折点互相盖住（各外伸 0.3 m）
  const obs = perimeterObstacles()
  for (const q of s.filter(o => NEW.includes(o.kind))) {
    for (const p of [q.a, q.b]) assert.ok(insideObstacle(p[0], p[1], 0, obs), `折点 (${p[0].toFixed(1)}, ${p[1].toFixed(1)}) 无碰撞`)
  }
})

test('V2-D 员工门：落在直墙上、关死（碰撞封住，人过不去）', () => {
  const d = plan.staffDoor
  const seg = plan.segs[d.seg]
  assert.equal(seg.kind, 'wall')
  assert.ok(segProject([d.x, d.z], seg.a, seg.b).d < 1e-6)
  assert.ok(insidePerimeter(d.x + d.nx * 3, d.z + d.nz * 3))
  assert.ok(!insidePerimeter(d.x - d.nx * 3, d.z - d.nz * 3))
  const obs = perimeterObstacles()
  for (const u of [-d.width / 2, 0, d.width / 2]) assert.equal(insideObstacle(d.x + d.tx * u, d.z + d.tz * u, 0, obs), 'perimeter-wall')
  // 从门内侧往外直走：停在墙内
  const from = nearestWalkable(d.x + d.nx * 3, d.z + d.nz * 3, MLD_PLAYER.radius, obs)
  const to = resolveMove(from, { x: d.x - d.nx * 6, z: d.z - d.nz * 6 }, MLD_PLAYER.radius, obs)
  assert.ok(insidePerimeter(to.x, to.z), `穿过了员工门：${JSON.stringify(to)}`)
})

/**
 * 洪水填充：从门内广场出发，4 邻格逐格走（离边界 6 m 内的每一步都用 resolveMove 真走，远处只判 walkable）。
 * blockGate = 用一道墙封住正门票口：此时一个都不能出圈；不封时必须能走到门外落客区（正门是唯一出口）。
 */
function flood(blockGate) {
  const pk = MLD_PARK
  const r = MLD_PLAYER.radius
  const extra = perimeterObstacles()
  if (blockGate) extra.push(wallBox(pk.fenceSouth[0], pk.fenceNorth[0], 0.6, 'test-gate-block'))
  const H = 2
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity
  for (const [x, z] of plan.ring) {
    minX = Math.min(minX, x); maxX = Math.max(maxX, x); minZ = Math.min(minZ, z); maxZ = Math.max(maxZ, z)
  }
  minX -= 30; minZ -= 30; maxX += 60; maxZ += 30
  const W = Math.ceil((maxX - minX) / H) + 1
  const cell = (x, z) => Math.round((z - minZ) / H) * W + Math.round((x - minX) / H)
  const nearEdge = (x, z) => distToBarrier(x, z, ['wall', 'rail', 'water', 'existing', 'gate']) < 6
  const start = nearestWalkable(pk.gate.x - 14, pk.gate.z, r, extra)
  const seen = new Map([[cell(start.x, start.z), start]])
  const queue = [start]
  const escaped = []
  while (queue.length) {
    const cur = queue.pop()
    const ci = Math.round((cur.x - minX) / H)
    const cj = Math.round((cur.z - minZ) / H)
    for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const tx = minX + (ci + di) * H
      const tz = minZ + (cj + dj) * H
      if (tx < minX || tx > maxX || tz < minZ || tz > maxZ) continue
      const k = cell(tx, tz)
      if (seen.has(k)) continue
      let p = null
      if (nearEdge(cur.x, cur.z) || nearEdge(tx, tz)) {
        const q = resolveMove(cur, { x: tx, z: tz }, r, extra)
        if (Math.hypot(q.x - tx, q.z - tz) < 0.25) p = q
      } else if (walkable(tx, tz, r, extra)) p = { x: tx, z: tz }
      if (!p) continue
      seen.set(k, p)
      queue.push(p)
      if (!insidePerimeter(p.x, p.z)) escaped.push(p)
    }
  }
  return { reached: seen.size, escaped }
}

test('V2-D 碰撞洪水填充：封住正门后一个格子都出不了园', () => {
  const { reached, escaped } = flood(true)
  assert.ok(reached > 15000, `只走到 ${reached} 格（起点被困？）`)
  assert.deepEqual(escaped.slice(0, 5).map(p => [+p.x.toFixed(1), +p.z.toFixed(1)]), [])
})

test('V2-D 碰撞洪水填充：不封正门时能从票口走到门外落客区（正门是唯一出入口）', () => {
  const { escaped } = flood(false)
  assert.ok(escaped.length > 0, '正门走不出去')
  // 走出去的格子都在门外（正门东侧），不是从别处翻出去的
  for (const p of escaped) assert.ok(p.x > MLD_PARK.gate.x - 1, `从正门以外出园：(${p.x.toFixed(1)}, ${p.z.toFixed(1)})`)
  void MLD_PERIMETER
})

// ── V2-E 第 5 步：墙 / 栏跟地、墙顶跟台 ─────────────────────────────────────

const follow = perimeterProfiles(plan.segs)

test('V2-E 围墙跟地：墙脚 / 扶手按板接缝连线，与 0.5 m 取点地面差 ≤ FOLLOW_TOL（林丘 / 曼佗罗坡 / 挡墙带不再悬空 1 m 级）', () => {
  const bad = []
  for (const [i, pr] of follow.prof) {
    const s = plan.segs[i]
    const us = panelBreaks(s, pr)
    const at = u => [s.a[0] + (s.b[0] - s.a[0]) * u, s.a[1] + (s.b[1] - s.a[1]) * u]
    const gb = us.map(u => groundHeight(...at(u)))
    let k = 0
    for (let j = 0; j <= pr.n; j++) {
      const u = j / pr.n
      while (k + 2 < us.length && us[k + 1] < u) k++
      const lin = gb[k] + ((gb[k + 1] - gb[k]) * (u - us[k])) / (us[k + 1] - us[k])
      if (Math.abs(lin - pr.g[j]) > FOLLOW_TOL + 1e-3) {
        bad.push(`段 ${i} ${s.kind} u=${u.toFixed(2)} 差 ${(lin - pr.g[j]).toFixed(2)}`)
        break
      }
    }
  }
  assert.deepEqual(bad, [])
})

test('V2-E 墙顶跟台：梦幻高地斜穿挡墙带处墙顶抬平到台面、低端立阶柱；中国城东墙顺挡墙带走不抬', () => {
  const lifted = new Set()
  for (const [i, pr] of follow.prof) if (pr.lift.some(v => v > 0.01)) lifted.add(`${plan.segs[i].style}`)
  assert.deepEqual([...lifted], ['dream'])
  // 抬高处墙顶 = 台面高 + 自然起伏（施工高差被抬平）：取点墙顶施工高 = 两端台面里高的那个
  for (const [i, pr] of follow.prof) {
    const s = plan.segs[i]
    for (let j = 0; j <= pr.n; j++) {
      if (pr.lift[j] <= 0.01) continue
      const u = j / pr.n
      const r = reliefHeight(s.a[0] + (s.b[0] - s.a[0]) * u, s.a[1] + (s.b[1] - s.a[1]) * u)
      assert.ok([3.2, 4.4].some(h => Math.abs(r + pr.lift[j] - h) < 1e-3), `段 ${i} u=${u.toFixed(2)} 抬到 ${(r + pr.lift[j]).toFixed(2)}`)
    }
  }
  assert.equal(follow.steps.length, 4)
  for (const sp of follow.steps) {
    // 阶柱落在低台面那侧（地面比柱顶基准低一截台高）
    assert.ok(sp.top - groundHeight(...sp.c) > 0.9, `阶柱 (${sp.c.map(v => v.toFixed(1))}) 落差 ${(sp.top - groundHeight(...sp.c)).toFixed(2)}`)
  }
})
