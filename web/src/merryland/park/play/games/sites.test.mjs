import assert from 'node:assert/strict'
import test from 'node:test'
import { insideObstacle, isWater, walkable, zoneAt } from '../../../collision.ts'
import { groundSlope } from '../../terrain.ts'
import { reliefMark } from '../../relief.ts'
import { MLD_SITES } from '../../../contract.ts'
import { getPathQuery } from '../../core/paths.ts'
import { homeSpot } from './xiuqiu/rules.ts'
import { DRAGON, dragonRoute, lobbySpot } from './dragon/rules.ts'
import { RIDDLE, boardSpot, homeSpot as riddleHome, lanternSpot, riddleWorld } from './riddle/rules.ts'
import { LANTERN, homeSpot as lanternHome, pathAt, pathLen, stepsSpot } from './lantern/rules.ts'
import { PARADE, floatS, homeSpot as paradeHome, paradeCourse, shapeSlots, slotWorld, travelS } from './parade/rules.ts'
import { DRAGON_SITE, LANTERN_SITE, PARADE_SITE, RIDDLE_SITE, gameClaims, RING_SHIFT_MAX, RING_SITE, ringAlong, ringBlocked, ringClear, ringFront, ringLane, ringPost, ringShift, XIUQIU_SITE } from './sites.ts'

/** 离各设施占地（圆 / 旋转盒）的最近距离。 */
function siteGap(x, z) {
  let best = Infinity
  for (const [k, s] of Object.entries(MLD_SITES)) {
    if (/Plaza$/.test(k)) continue
    let d
    if (s.r) d = Math.hypot(x - s.x, z - s.z) - s.r
    else if (s.hw) {
      const rot = s.rot ?? 0
      const dx = x - s.x
      const dz = z - s.z
      const lx = dx * Math.cos(rot) - dz * Math.sin(rot)
      const lz = dx * Math.sin(rot) + dz * Math.cos(rot)
      d = Math.hypot(Math.max(Math.abs(lx) - s.hw, 0), Math.max(Math.abs(lz) - s.hd, 0))
    } else continue
    best = Math.min(best, d)
  }
  return best
}

test('抢绣球：场子、候场位、彩楼都在中国城可走地面上，离设施 ≥ 2 m', () => {
  const c = XIUQIU_SITE.court
  assert.equal(zoneAt(c.at[0], c.at[1]), XIUQIU_SITE.land)
  for (let k = 0; k < 16; k++) {
    const a = (k / 16) * Math.PI * 2
    const x = c.at[0] + Math.sin(a) * c.r
    const z = c.at[1] + Math.cos(a) * c.r
    assert.ok(walkable(x, z, 0.4) && !isWater(x, z), `场边 ${x.toFixed(1)},${z.toFixed(1)}`)
    assert.ok(siteGap(x, z) >= 2)
  }
  for (let i = 0; i < 8; i++) {
    const [x, z] = homeSpot(c, i, 8)
    assert.ok(walkable(x, z, 0.4))
  }
  assert.ok(walkable(c.rack[0], c.rack[1], 1.2), '彩楼底座四周可走（不压建筑）')
})

test('舞龙：8 字阵线、起步石墩、堂鼓与两面龙旗都在中国城可走地面上，不压园路，离设施 ≥ 1.5 m', () => {
  const c = DRAGON_SITE.court
  const route = dragonRoute(c)
  assert.equal(zoneAt(c.at[0], c.at[1]), DRAGON_SITE.land)
  for (let s = 0; s < route.length; s += 0.5) {
    const p = route.at(s)
    assert.ok(walkable(p.x, p.z, 0.5) && !isWater(p.x, p.z), `阵线 ${p.x.toFixed(1)},${p.z.toFixed(1)}`)
    assert.ok(siteGap(p.x, p.z) >= 1.5, `阵线离设施 ${p.x.toFixed(1)},${p.z.toFixed(1)}`)
  }
  for (let i = 0; i < DRAGON.segs; i++) {
    const p = lobbySpot(route, i)
    assert.ok(walkable(p.x, p.z, 0.4), `石墩 ${i}`)
  }
  // 堂鼓在阵外：离阵线 ≥ 1.2 m，离场心 ≤ joinR（站鼓边也能入队）
  const [dx, dz] = c.drum
  let near = Infinity
  for (let s = 0; s < route.length; s += 0.25) {
    const p = route.at(s)
    near = Math.min(near, Math.hypot(p.x - dx, p.z - dz))
  }
  assert.ok(near >= 1.2, `鼓离阵线 ${near.toFixed(2)} m`)
  assert.ok(Math.hypot(dx - c.at[0], dz - c.at[1]) <= c.joinR)
  const q = getPathQuery()
  // 旗位同 view.ts：鼓两侧 1.6 m、往阵外退 0.5 m
  const yaw = Math.atan2(c.at[0] - dx, c.at[1] - dz)
  const flag = s => [dx + Math.sin(yaw + Math.PI / 2) * s * 1.6 - Math.sin(yaw) * 0.5, dz + Math.cos(yaw + Math.PI / 2) * s * 1.6 - Math.cos(yaw) * 0.5]
  for (const [x, z, r, name] of [
    [dx, dz, 1.0, '堂鼓'],
    [...flag(-1), 0.3, '龙旗 1'],
    [...flag(1), 0.3, '龙旗 2'],
  ]) {
    assert.ok(walkable(x, z, r) && !isWater(x, z), name)
    const h = q.nearest(x, z, 20)
    const e = q.graph.edges[h.edge]
    assert.ok(h.dist > (e.widthM ?? 4.8) / 2 + r, `${name}压园路`)
  }
})

test('猜灯谜：三盏灯、灯楼、起步点、候场弧都在中国城可走地面上，灯与灯楼不压园路，离设施 ≥ 2 m，起步点靠园路', () => {
  const c = RIDDLE_SITE.court
  assert.equal(zoneAt(c.at[0], c.at[1]), RIDDLE_SITE.land)
  const q = getPathQuery()
  const clearOfPath = (x, z, r, name) => {
    const h = q.nearest(x, z, 20)
    if (!h) return
    const e = q.graph.edges[h.edge]
    assert.ok(h.dist > (e.widthM ?? 4.8) / 2 + r, `${name}压园路（${x.toFixed(1)},${z.toFixed(1)}）`)
  }
  for (let i = 0; i < RIDDLE.lanterns; i++) {
    const s = lanternSpot(c, i)
    assert.ok(walkable(s.x, s.z, 0.6) && !isWater(s.x, s.z), `灯 ${i}`)
    assert.ok(siteGap(s.x, s.z) >= 2, `灯 ${i} 离设施`)
    clearOfPath(s.x, s.z, 0.6, `灯 ${i}`)
  }
  const b = boardSpot(c)
  // 灯楼宽 2.6 m：两根柱脚都查
  for (const k of [-1.3, 0, 1.3]) {
    const x = b.x + Math.cos(b.face) * k
    const z = b.z - Math.sin(b.face) * k
    assert.ok(walkable(x, z, 0.4) && !isWater(x, z), `灯楼 ${k}`)
    assert.ok(siteGap(x, z) >= 2, '灯楼离设施')
    clearOfPath(x, z, 0.4, '灯楼')
  }
  for (let i = 0; i < 8; i++) {
    const h = riddleHome(c, i, 8)
    assert.ok(walkable(h.x, h.z, 0.4), `候场 ${i}`)
  }
  // 场子一圈都能走（走出去才算离座，场边不能是墙 / 水）
  for (let k = 0; k < 24; k++) {
    const a = (k / 24) * Math.PI * 2
    const x = c.at[0] + Math.sin(a) * (c.r - 0.3)
    const z = c.at[1] + Math.cos(a) * (c.r - 0.3)
    assert.ok(walkable(x, z, 0.3) && !isWater(x, z), `场边 ${x.toFixed(1)},${z.toFixed(1)}`)
  }
  const st = riddleWorld(c, ...RIDDLE.start)
  const h = q.nearest(st[0], st[1], 20)
  assert.ok(h && h.dist < 7, `起步点离园路 ${h?.dist.toFixed(1)} m`)
})

function checkRing(s) {
  assert.equal(zoneAt(s.counter[0], s.counter[1]), s.land)
  assert.ok(Math.abs(Math.hypot(...s.n) - 1) < 1e-2)
  const [ax, az] = ringAlong(s)
  assert.ok(Math.abs(ax * s.n[0] + az * s.n[1]) < 1e-9)
  const q = getPathQuery()
  for (let i = 0; i < s.lanes; i++) {
    const l = ringLane(s, i)
    assert.ok(walkable(l.x, l.z, 0.4), `站位 ${i}`)
    const hit = q.nearest(l.x, l.z, 10)
    assert.ok(hit && hit.dist < 6, '站位离园路不远')
    for (const p of [0, 1, 2]) {
      const [x, z] = ringPost(s, i, p)
      assert.ok(walkable(x, z, 0.3) && !isWater(x, z))
      const h = q.nearest(x, z, 20)
      const e = q.graph.edges[h.edge]
      assert.ok(h.dist > (e.widthM ?? 4.8) / 2 + 0.5, `签柱 ${i}/${p} 压园路`)
    }
  }
  const back = [s.counter[0] + s.n[0] * s.depth, s.counter[1] + s.n[1] * s.depth]
  assert.ok(walkable(back[0], back[1], 0.5))
  assert.ok(siteGap(...ringFront(s)) >= 2)
  assert.ok(siteGap(...back) >= 2)
}

test('套圈：站位在园路边、柜台与签柱不压园路，后栏在可走地面上（沿路平移范围内逐米复核）', () => {
  for (let off = -RING_SHIFT_MAX; off <= RING_SHIFT_MAX; off += 0.5) checkRing(ringShift(RING_SITE, off))
})

test('套圈：占地里有灯杆就沿路挪到最近空位，挪不开留原位', () => {
  const s = RING_SITE
  assert.equal(ringClear(s, []), s)
  const lamp = { x: s.counter[0] + s.n[0] * 0.2, z: s.counter[1] + s.n[1] * 0.2, r: 0.16 }
  assert.ok(ringBlocked(s, [lamp]))
  const t = ringClear(s, [lamp])
  assert.notEqual(t, s)
  assert.ok(!ringBlocked(t, [lamp]))
  const moved = Math.hypot(t.counter[0] - s.counter[0], t.counter[1] - s.counter[1])
  assert.ok(moved > 4 && moved <= RING_SHIFT_MAX, `挪了 ${moved.toFixed(1)} m`)
  // 离摊很远的灯不挡
  assert.ok(!ringBlocked(s, [{ x: s.counter[0] - s.n[0] * 4, z: s.counter[1] - s.n[1] * 4, r: 0.16 }]))
  // 整排都挡：留原位
  const wall = []
  for (let u = -12; u <= 12; u += 1) {
    const [ax, az] = ringAlong(s)
    wall.push({ x: s.counter[0] + ax * u, z: s.counter[1] + az * u, r: 0.2 })
  }
  assert.equal(ringClear(s, wall), s)
})

test('场地占位：套圈站位 / 签柱 / 后栏、抢绣球场边都在占位里，路边带会绕开', () => {
  const claims = gameClaims()
  const s = RING_SITE
  const inClaim = (x, z) => insideObstacle(x, z, 0, claims) !== null
  for (let i = 0; i < s.lanes; i++) {
    const l = ringLane(s, i)
    assert.ok(inClaim(l.x, l.z), `站位 ${i}`)
    for (const p of [0, 1, 2]) assert.ok(inClaim(...ringPost(s, i, p)), `签柱 ${i}/${p}`)
  }
  assert.ok(inClaim(s.counter[0] + s.n[0] * s.depth, s.counter[1] + s.n[1] * s.depth), '后栏')
  // 回归：dress 求解曾把一盏糖果灯落在站位线外 0.5 m（181.3, −59.4）
  assert.ok(inClaim(181.3, -59.4))
  // 占位不外溢到园路对面
  assert.ok(!inClaim(s.counter[0] - s.n[0] * 4, s.counter[1] - s.n[1] * 4))
  const c = XIUQIU_SITE.court
  for (let k = 0; k < 12; k++) {
    const a = (k / 12) * Math.PI * 2
    assert.ok(inClaim(c.at[0] + Math.sin(a) * c.r, c.at[1] + Math.cos(a) * c.r), '绣球场边')
  }
  const d = DRAGON_SITE.court
  const route = dragonRoute(d)
  for (let k = 0; k < route.length; k += 0.5) {
    const p = route.at(k)
    assert.ok(inClaim(p.x, p.z), `舞龙阵线 ${p.x.toFixed(1)},${p.z.toFixed(1)}`)
  }
  assert.ok(inClaim(d.drum[0], d.drum[1]), '堂鼓')
  const g = RIDDLE_SITE.court
  for (let i = 0; i < RIDDLE.lanterns; i++) assert.ok(inClaim(lanternSpot(g, i).x, lanternSpot(g, i).z), `灯 ${i}`)
  assert.ok(inClaim(boardSpot(g).x, boardSpot(g).z), '灯楼')
  for (let k = 0; k < 12; k++) {
    const a = (k / 12) * Math.PI * 2
    assert.ok(inClaim(g.at[0] + Math.sin(a) * g.r, g.at[1] + Math.cos(a) * g.r), '灯谜场边')
  }
})

/** 点到占位件（圆 / 旋转盒）的有向距离：< 0 在里面。 */
function claimGap(x, z, claims) {
  let best = Infinity
  for (const c of claims) {
    const dx = x - c.x
    const dz = z - c.z
    let d
    if (c.kind === 'circle') d = Math.hypot(dx, dz) - c.r
    else {
      const lx = dx * Math.cos(c.rot) - dz * Math.sin(c.rot)
      const lz = dx * Math.sin(c.rot) + dz * Math.cos(c.rot)
      const ox = Math.abs(lx) - c.hw
      const oz = Math.abs(lz) - c.hd
      d = Math.hypot(Math.max(ox, 0), Math.max(oz, 0)) + Math.min(Math.max(ox, oz), 0)
    }
    if (d < best) best = d
  }
  return best
}

/** 折线按步长采样。 */
function samples(pts, step = 0.25) {
  const out = []
  for (let i = 1; i < pts.length; i++) {
    const [x0, z0] = pts[i - 1]
    const [x1, z1] = pts[i]
    const n = Math.max(1, Math.ceil(Math.hypot(x1 - x0, z1 - z0) / step))
    for (let k = 0; k <= n; k++) out.push([x0 + ((x1 - x0) * k) / n, z0 + ((z1 - z0) * k) / n])
  }
  return pts.length === 1 ? [pts[0]] : out
}

/** 全园有迷宫的项目都开 flow 时的围合（最坏情形）；两条测试共用。 */
let planned = null
function planAll() {
  planned ??= (async () => {
    const { legacyQueueId } = await import('../../dress/queue-signs.ts')
    const { pathEdgeDist, planQueueMazes } = await import('../../dress/queue-maze.ts')
    const { EXIT_HALF_M, planEnclosures, withEnclosureExits } = await import('../../dress/enclosure.ts')
    const specs = []
    for (const l of ['gate', 'china', 'west', 'dream', 'pirate', 'pacific', 'europe', 'mantuoluo']) {
      const mod = await import(`../../lands/${l}/spec.ts`)
      specs.push(Object.values(mod).find(v => v && typeof v === 'object' && Array.isArray(v.attractions)))
    }
    const attractions = specs.flatMap(s => s.attractions)
    const extra = specs.flatMap(s => s.obstacles).filter(o => !legacyQueueId(o.label))
    const paths = getPathQuery()
    const mazes0 = planQueueMazes(attractions, paths, extra)
    // 有迷宫的都围（codex 之后给全部 ride 开 flow 的最坏情形）；已有 park/rides/<id>/flow.ts 的按它的覆盖字段规划。
    const { existsSync, readdirSync } = await import('node:fs')
    const rides = new URL('../../rides/', import.meta.url)
    const flows = new Map([...mazes0.keys()].map(id => [id, {}]))
    for (const id of existsSync(rides) ? readdirSync(rides) : []) {
      if (existsSync(new URL(`${id}/flow.ts`, rides))) flows.set(id, (await import(new URL(`${id}/flow.ts`, rides).href)).default)
    }
    const enc = planEnclosures({ edgeDist: pathEdgeDist(paths), extra, mazes: mazes0, attractions, flows })
    withEnclosureExits(mazes0, enc)
    /** 围合各部件折线 + 自身半宽（同下面占位检查）。 */
    const parts = []
    for (const [id, e] of enc) {
      for (const sg of [...e.fence, ...e.corridor]) parts.push({ id, part: 'fence', pts: [sg.a, sg.b], pad: 0 })
      for (const gt of e.gates) parts.push({ id, part: `gate-${gt.kind}`, pts: [gt.a, gt.b], pad: 0 })
      parts.push({ id, part: 'queue', pts: e.queue, pad: 0.45 })
      parts.push({ id, part: 'board', pts: e.board, pad: 0.45 })
      parts.push({ id, part: 'exit', pts: e.exitPath, pad: EXIT_HALF_M })
      parts.push({ id, part: 'arch', pts: [e.arch], pad: 0 })
    }
    for (const [id, m] of mazes0) if (!enc.has(id)) parts.push({ id, part: 'maze', pts: m.queue, pad: 0.45 })
    return { enc, mazes0, parts }
  })()
  return planned
}

/** 点到折线距离。 */
function polyGap(x, z, pts) {
  if (pts.length === 1) return Math.hypot(x - pts[0][0], z - pts[0][1])
  let best = Infinity
  for (let i = 1; i < pts.length; i++) {
    const [ax, az] = pts[i - 1]
    const dx = pts[i][0] - ax
    const dz = pts[i][1] - az
    const L2 = dx * dx + dz * dz || 1
    const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / L2))
    best = Math.min(best, Math.hypot(x - ax - dx * t, z - az - dz * t))
  }
  return best
}

test('场地占位不压乘坐围合：全园有迷宫的项目都开 flow 时，围栏 / 引道 / 闸 / 排队 / 上客路 / 出口通道离占位 ≥ 0.5 m', async () => {
  const { enc, parts } = await planAll()
  assert.ok(enc.size >= 10, `围合数 ${enc.size}`)
  const claims = gameClaims()
  const KEEP = 0.5
  const bad = []
  const check = (id, part, pts, pad = 0) => {
    for (const [x, z] of samples(pts)) {
      const g = claimGap(x, z, claims) - pad
      if (g < KEEP) {
        bad.push(`${id}.${part} (${x.toFixed(1)}, ${z.toFixed(1)}) 距占位 ${g.toFixed(2)} m`)
        return
      }
    }
  }
  for (const p of parts) check(p.id, p.part, p.pts, p.pad)
  assert.deepEqual(bad, [])
})

test('场地占位不压园区彩蛋（钟楼 / 锦鲤台 / 印台），留 ≥ 3 m', async () => {
  const { EGG_SPOTS } = await import('../../extras/eggs/logic.ts')
  const spots = [EGG_SPOTS.clock, EGG_SPOTS.koi, ...EGG_SPOTS.seals]
  const claims = gameClaims()
  for (const s of spots) assert.ok(claimGap(s.x, s.z, claims) >= 3, `彩蛋 (${s.x}, ${s.z})`)
})

test('梦幻巡游：两趟彩车车身、各阵 12 圈、两站大厅都在可走平地上，不下水、离围合 ≥ 0.5 m、不压别的场子；停车位占位罩得住彩车与大厅', async () => {
  const S = PARADE_SITE
  for (const [x, z] of S.stations) assert.equal(zoneAt(x, z), S.land)
  const { parts } = await planAll()
  const others = gameClaims().filter(c => !c.label.startsWith('claim-parade'))
  const bad = []
  const look = (what, x, z, r) => {
    if (bad.length > 12) return
    if (!walkable(x, z, r) || isWater(x, z)) bad.push(`${what} 不可走 (${x.toFixed(1)}, ${z.toFixed(1)})`)
    // 彩车不随坡俯仰、圈是平环：整条线只走平地
    if (groundSlope(x, z) > 0.04) bad.push(`${what} 在坡上 ${groundSlope(x, z).toFixed(2)} (${x.toFixed(1)}, ${z.toFixed(1)})`)
    for (const p of parts) {
      const g = polyGap(x, z, p.pts) - p.pad - r
      if (g < 0.5) {
        bad.push(`${what} 距 ${p.id}.${p.part} ${g.toFixed(2)} m (${x.toFixed(1)}, ${z.toFixed(1)})`)
        break
      }
    }
    const og = claimGap(x, z, others) - r
    if (og < 0.5) bad.push(`${what} 压别的场子 ${og.toFixed(2)} m`)
  }
  const bays = S.bays.map(b => ({ kind: 'box', ...b }))
  const bay = (x, z, r) => -claimGap(x, z, bays) - r
  for (const dir of [0, 1]) {
    const c = paradeCourse(S.raw, S.stations[0], S.stations[1], dir)
    assert.ok(Math.hypot(c.route.at(c.from).x - S.stations[dir][0], c.route.at(c.from).z - S.stations[dir][1]) < 0.6, '出发站在折线上')
    assert.ok(c.to - c.from > 22 && c.to - c.from < 70, `一趟 ${(c.to - c.from).toFixed(1)} m`)
    // 车身：每 0.25 秒九个点
    for (let t = 0; t <= travelS() + 1e-9; t += 0.25) {
      const p = c.route.at(floatS(c, t))
      for (const a of [-PARADE.floatHL, 0, PARADE.floatHL])
        for (const b of [-PARADE.floatHW, 0, PARADE.floatHW]) look(`车 ${dir}:${t.toFixed(2)}`, p.x + p.hx * a + p.hz * b, p.z + p.hz * a - p.hx * b, 0.2)
    }
    // 每阵 12 圈，亮圈到换阵全程
    PARADE.formations.forEach((shape, k) => {
      const t0 = PARADE.leadS + k * (PARADE.runS + PARADE.holdS)
      for (let t = t0; t <= t0 + PARADE.runS + PARADE.holdS + 1e-9; t += 0.5) {
        const sf = floatS(c, t)
        for (const l of shapeSlots(shape, PARADE.maxSlots)) {
          const w = slotWorld(c, sf, l)
          look(`${shape} ${dir}:${t.toFixed(1)}`, w.x, w.z, 0.35)
        }
      }
    })
    // 到站原地调头：车角扫过的圆也得空着
    const st = c.route.at(c.from)
    const sweep = Math.hypot(PARADE.floatHL, PARADE.floatHW)
    for (let a = 0; a < 24; a++) look(`调头 ${dir}:${a}`, st.x + Math.sin((a / 24) * 2 * Math.PI) * sweep, st.z + Math.cos((a / 24) * 2 * Math.PI) * sweep, 0.2)
    // 两站：大厅 12 位 + 车身都在本站停车位占位里
    for (const [sf, home] of [
      [c.from, true],
      [c.to, false],
    ]) {
      const p = c.route.at(sf)
      for (const a of [-PARADE.floatHL, PARADE.floatHL])
        for (const b of [-PARADE.floatHW, PARADE.floatHW]) {
          const g = bay(p.x + p.hx * a + p.hz * b, p.z + p.hz * a - p.hx * b, 0.2)
          if (g < 0) bad.push(`车角出停车位 ${g.toFixed(2)} m`)
        }
      if (!home) continue
      for (let i = 0; i < PARADE.maxSlots; i++) {
        const h = paradeHome(c, i)
        look(`大厅 ${dir}:${i}`, h.x, h.z, 0.4)
        const g = bay(h.x, h.z, PARADE.slotR)
        if (g < 0) bad.push(`大厅 ${dir}:${i} 出停车位 ${g.toFixed(2)} m`)
        if (siteGap(h.x, h.z) < 1.5) bad.push(`大厅 ${dir}:${i} 离设施 ${siteGap(h.x, h.z).toFixed(2)} m`)
      }
    }
  }
  assert.deepEqual(bad, [])
})

test('放河灯：石埠 / 站位 / 岸线在曼陀罗可走平地上，水路全在水面、离岸点赞够得着，离游湖码头 ≥ 8 m、不压别的场子', () => {
  const C = LANTERN_SITE.course
  const ok = (x, z, what) => {
    assert.equal(zoneAt(x, z), LANTERN_SITE.land, `${what} 片区`)
    assert.ok(walkable(x, z, 0.3) && !isWater(x, z), `${what} 可走 (${x.toFixed(1)}, ${z.toFixed(1)})`)
    assert.ok(groundSlope(x, z) <= 0.08, `${what} 坡度 ${groundSlope(x, z).toFixed(3)}`)
  }
  ok(C.steps[0], C.steps[1], '石埠')
  for (let k = 0; k < 3; k++) ok(stepsSpot(C, k).x, stepsSpot(C, k).z, `放灯位 ${k}`)
  for (let i = 0; i < 8; i++) ok(lanternHome(C, i, 8).x, lanternHome(C, i, 8).z, `大厅 ${i}`)
  for (let i = 0; i < C.bank.length - 1; i++) for (let t = 0; t <= 1; t += 0.25) ok(C.bank[i][0] + (C.bank[i + 1][0] - C.bank[i][0]) * t, C.bank[i][1] + (C.bank[i + 1][1] - C.bank[i][1]) * t, `岸线 ${i}`)
  const L = pathLen(C.drift)
  const pier = MLD_SITES.cruisePier
  for (let s = 0; s <= L; s += 0.5) {
    const p = pathAt(C.drift, s)
    assert.ok(isWater(p.x, p.z) && isWater(p.x + 0.4, p.z) && isWater(p.x - 0.4, p.z), `水路 s=${s} (${p.x.toFixed(1)}, ${p.z.toFixed(1)})`)
    const c = Math.cos(pier.rot), sn = Math.sin(pier.rot)
    const dx = p.x - pier.x, dz = p.z - pier.z
    const gx = Math.max(Math.abs(dx * c - dz * sn) - pier.hw, 0), gz = Math.max(Math.abs(dx * sn + dz * c) - pier.hd, 0)
    assert.ok(Math.hypot(gx, gz) >= 8, `水路离码头 ${Math.hypot(gx, gz).toFixed(1)} m`)
  }
  assert.ok(siteGap(C.steps[0], C.steps[1]) >= 8, `石埠离设施 ${siteGap(C.steps[0], C.steps[1]).toFixed(1)} m`)
  const claims = gameClaims()
  const mine = claims.find(c => c.label === 'claim-lantern')
  assert.ok(mine)
  for (const o of claims) if (o !== mine && o.kind === 'circle') assert.ok(Math.hypot(o.x - mine.x, o.z - mine.z) > o.r + mine.r + 10)
  assert.ok(LANTERN.likeR >= 4)
})

test('V2-E 地形：玩法站位占地（全部 gameClaims）都落在平地上，reliefMark = 0（不骑挡墙 / 坡道 / 台阶 / 火山坡）', () => {
  for (const o of gameClaims()) {
    const R = o.kind === 'circle' ? o.r : Math.hypot(o.hw, o.hd)
    let n = 0
    for (let x = o.x - R; x <= o.x + R; x += 0.25)
      for (let z = o.z - R; z <= o.z + R; z += 0.25) {
        if (claimGap(x, z, [o]) > 0) continue
        n++
        assert.equal(reliefMark(x, z), 0, `${o.label} (${x.toFixed(2)}, ${z.toFixed(2)}) 压在地形高差带上`)
      }
    assert.ok(n > 0, `${o.label} 没采到点`)
  }
})
