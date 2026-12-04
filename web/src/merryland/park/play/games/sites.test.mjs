import assert from 'node:assert/strict'
import test from 'node:test'
import { insideObstacle, isWater, walkable, zoneAt } from '../../../collision.ts'
import { MLD_SITES } from '../../../contract.ts'
import { getPathQuery } from '../../core/paths.ts'
import { homeSpot } from './xiuqiu/rules.ts'
import { DRAGON, dragonRoute, lobbySpot } from './dragon/rules.ts'
import { RIDDLE, boardSpot, homeSpot as riddleHome, lanternSpot, riddleWorld } from './riddle/rules.ts'
import { DRAGON_SITE, RIDDLE_SITE, gameClaims, RING_SHIFT_MAX, RING_SITE, ringAlong, ringBlocked, ringClear, ringFront, ringLane, ringPost, ringShift, XIUQIU_SITE } from './sites.ts'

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

test('场地占位不压乘坐围合：全园有迷宫的项目都开 flow 时，围栏 / 引道 / 闸 / 排队 / 上客路 / 出口通道离占位 ≥ 0.5 m', async () => {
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
  for (const [id, e] of enc) {
    for (const s of [...e.fence, ...e.corridor]) check(id, 'fence', [s.a, s.b])
    for (const gt of e.gates) check(id, `gate-${gt.kind}`, [gt.a, gt.b])
    check(id, 'queue', e.queue, 0.45)
    check(id, 'board', e.board, 0.45)
    check(id, 'exit', e.exitPath, EXIT_HALF_M)
    check(id, 'arch', [e.arch])
  }
  // 迷宫折线（没被围合覆盖的项目也算）
  for (const [id, m] of mazes0) if (!enc.has(id)) check(id, 'maze', m.queue, 0.45)
  assert.deepEqual(bad, [])
})

test('场地占位不压园区彩蛋（钟楼 / 锦鲤台 / 印台），留 ≥ 3 m', async () => {
  const { EGG_SPOTS } = await import('../../extras/eggs/logic.ts')
  const spots = [EGG_SPOTS.clock, EGG_SPOTS.koi, ...EGG_SPOTS.seals]
  const claims = gameClaims()
  for (const s of spots) assert.ok(claimGap(s.x, s.z, claims) >= 3, `彩蛋 (${s.x}, ${s.z})`)
})
