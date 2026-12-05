// IDOK-644 V1 乘坐流程围合：每个有迷宫的项目被栏 / 闸 / 设施实体围死——站台只能从闸进、排队只能从牌坊进、出口闸只能出；栏不压园路 / 水面。
import assert from 'node:assert/strict'
import test from 'node:test'
import { existsSync, readdirSync } from 'node:fs'
import { MLD_SITES, wallBox } from '../../contract.ts'
import { isWater, oneWayBlocks, reliefWallAt, resolveMove, walkable } from '../../collision.ts'
import { getPathQuery } from '../core/paths.ts'
import { legacyQueueId } from './queue-signs.ts'
import { MAZE_LEVEL_TOL_M, SCREAM_SWEEP_HW_M, inSite, mazeObstacles, pathEdgeDist, planQueueMazes } from './queue-maze.ts'
import { reliefHeight, reliefMark } from '../relief.ts'
import { CROSSING_EXEMPTIONS, enclosureObstacles, enclosureOneWays, planEnclosure, planEnclosures, RELEASE_PAST_GATE_M, riderGeoOf, withEnclosureExits } from './enclosure.ts'
import { EXIT_ROAD_IN_M, firstAtEdge, planExitPath } from './exit-path.ts'
import screamFlow from '../rides/dream.scream/flow.ts'

const LANDS = ['gate', 'china', 'west', 'dream', 'pirate', 'pacific', 'europe', 'mantuoluo']
/** 公共通道只有一道窄缝（摆架脚与船体之间）的项目：细格才数得出来。 */
const FINE = new Set(['pirate.ship'])
/** 惊声尖叫座环扫掠带半宽（座环 r 3.6 + 0.9 m，局部 v 向）。 */
const SCREAM_RING_BAND_M = 4.5

let cache = null
async function setup() {
  if (cache) return cache
  const specs = []
  for (const l of LANDS) {
    const mod = await import(`../lands/${l}/spec.ts`)
    specs.push(Object.values(mod).find(v => v && typeof v === 'object' && Array.isArray(v.attractions)))
  }
  const attractions = specs.flatMap(s => s.attractions)
  const extra = specs.flatMap(s => s.obstacles).filter(o => !legacyQueueId(o.label))
  const paths = getPathQuery()
  const mazes0 = planQueueMazes(attractions, paths, extra)
  const ed = pathEdgeDist(paths)
  const enc = planEnclosures({ edgeDist: ed, extra, mazes: mazes0, attractions })
  const mazes = withEnclosureExits(mazes0, enc)
  const obs = [...extra, ...[...mazes.values()].flatMap(mazeObstacles), ...[...enc.values()].flatMap(enclosureObstacles)]
  // 自由行走时出口闸从外往里过不去：洪水填充里把它当实墙
  const solidExits = [...enc.values()].flatMap(e => e.gates.filter(g => g.kind === 'exit').map(g => wallBox(g.a, g.b, 0.06, 'test-exit')))
  cache = { attractions, extra, mazes, mazes0, ed, enc, obs: [...obs, ...solidExits] }
  return cache
}

/** park/rides/<id>/flow.ts 全部配置（与 core/park.ts 同口径）。 */
async function loadFlows() {
  const dir = new URL('../rides/', import.meta.url)
  const flows = new Map()
  for (const id of readdirSync(dir)) {
    if (!existsSync(new URL(`${id}/flow.ts`, dir))) continue
    flows.set(id, (await import(new URL(`${id}/flow.ts`, dir).href)).default)
  }
  return flows
}

/** 从园路（自家占地外）出发 4 邻洪水填充，返回 p → 能走到 / 走不到 / 站不住(null)。 */
function flood(box, C, obs, ed, site) {
  const [x0, z0, x1, z1] = box
  const nx = Math.ceil((x1 - x0) / C)
  const nz = Math.ceil((z1 - z0) / C)
  const ok = new Uint8Array(nx * nz)
  const seen = new Uint8Array(nx * nz)
  const q = []
  for (let j = 0; j < nz; j++) {
    for (let i = 0; i < nx; i++) {
      const x = x0 + i * C
      const z = z0 + j * C
      const k = j * nx + i
      ok[k] = walkable(x, z, 0.35, obs) ? 1 : 0
      if (ok[k] && ed(x, z) < -0.3 && !(site && inSite(site, x, z, 0))) {
        seen[k] = 1
        q.push(k)
      }
    }
  }
  while (q.length) {
    const k = q.pop()
    const i = k % nx
    const j = (k - i) / nx
    for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const ni = i + di
      const nj = j + dj
      if (ni < 0 || nj < 0 || ni >= nx || nj >= nz) continue
      const nk = nj * nx + ni
      if (ok[nk] && !seen[nk]) {
        seen[nk] = 1
        q.push(nk)
      }
    }
  }
  return p => {
    const i = Math.round((p[0] - x0) / C)
    const j = Math.round((p[1] - z0) / C)
    if (i < 0 || j < 0 || i >= nx || j >= nz) return null
    const k = j * nx + i
    return ok[k] ? seen[k] === 1 : null
  }
}

function along(pts, step, from = 0, to = Infinity) {
  const out = []
  let s = 0
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1]
    const b = pts[i]
    const L = Math.hypot(b[0] - a[0], b[1] - a[1])
    for (let t = 0; t < L; t += step) if (s + t >= from && s + t <= to) out.push([a[0] + ((b[0] - a[0]) * t) / L, a[1] + ((b[1] - a[1]) * t) / L])
    s += L
  }
  return out
}

test('每个有排队迷宫的项目都有围合；威尼斯商店（无迷宫）不围', async () => {
  const { attractions, mazes, enc } = await setup()
  for (const a of attractions) {
    if (a.land === 'gate') continue
    if (mazes.has(a.id)) assert.ok(enc.has(a.id), `${a.id} 没围合`)
    else assert.equal(enc.has(a.id), false)
  }
  assert.ok(enc.size >= 22, `围合 ${enc.size} 个`)
})

test('闸：只有已记录的场地例外保留队首闸，其余直接上客', async () => {
  const { enc } = await setup()
  for (const e of enc.values()) {
    const kinds = e.gates.map(g => g.kind)
    assert.equal(kinds.filter(k => k === 'exit').length, 1, e.id)
    assert.equal(e.crossing, CROSSING_EXEMPTIONS.includes(e.id), e.id)
    if (e.crossing) assert.deepEqual(kinds.filter(k => k !== 'exit').sort(), ['head', 'load'], e.id)
    else assert.deepEqual(kinds.filter(k => k !== 'exit'), ['load'], e.id)
  }
})

test('折线首尾：排队 = 队首闸 → 牌坊；上客 = 队首闸 → 上座点；出口 = 下客点 → 园路', async () => {
  const { enc, ed, attractions } = await setup()
  const near = (p, q, d = 0.05) => Math.hypot(p[0] - q[0], p[1] - q[1]) <= d
  for (const e of enc.values()) {
    const g0 = e.gates[0]
    assert.ok(near(e.queue[0], [g0.x, g0.z]), `${e.id} 排队首`)
    assert.ok(near(e.board[0], [g0.x, g0.z]), `${e.id} 上客首`)
    assert.ok(near(e.board.at(-1), e.load), `${e.id} 上客尾`)
    assert.ok(near(e.exitPath[0], e.unload), `${e.id} 出口首`)
    const end = e.exitPath.at(-1)
    const site = MLD_SITES[attractions.find(a => a.id === e.id).site]
    assert.ok(ed(end[0], end[1]) <= -EXIT_ROAD_IN_M + 0.01 && !(site && inSite(site, end[0], end[1], 0)), `${e.id} 出口没落到园路`)
  }
})

test('栏不压园路、不立在水面上（自家占地边界上截断伸进设施的支路除外）', async () => {
  const { enc, ed, attractions } = await setup()
  for (const e of enc.values()) {
    const site = MLD_SITES[attractions.find(a => a.id === e.id).site]
    for (const s of [...e.fence, ...e.corridor]) {
      const m = [(s.a[0] + s.b[0]) / 2, (s.a[1] + s.b[1]) / 2]
      const spurCut = site && inSite(site, m[0], m[1], 0.35) && !inSite(site, m[0], m[1], -0.35)
      if (!spurCut) assert.ok(ed(m[0], m[1]) >= 0, `${e.id} 栏压路 ${m.map(v => v.toFixed(1))}`)
      assert.ok(!(isWater(m[0], m[1]) && ed(m[0], m[1]) >= 0), `${e.id} 栏在水上 ${m.map(v => v.toFixed(1))}`)
    }
  }
})

/** 围死检查：站台（上座 / 下客 / 出口闸前通道 / 包络点）从园路走不进；排队只能从牌坊进；牌坊外与出口终点走得到。返回漏点说明。 */
function sealFails(e, m, a, obs, ed, inside = []) {
  const site = MLD_SITES[a.site]
  const fails = []
  let x0 = Infinity
  let z0 = Infinity
  let x1 = -Infinity
  let z1 = -Infinity
  const grow = p => {
    x0 = Math.min(x0, p[0])
    z0 = Math.min(z0, p[1])
    x1 = Math.max(x1, p[0])
    z1 = Math.max(z1, p[1])
  }
  for (const s of [...e.fence, ...e.corridor, ...m.rails]) {
    grow(s.a)
    grow(s.b)
  }
  for (const p of [...e.exitPath, ...e.board, e.load, e.unload, ...inside]) grow(p)
  const box = [x0 - 6, z0 - 6, x1 + 6, z1 + 6]
  const C = FINE.has(e.id) ? 0.05 : 0.25
  const reach = flood(box, C, obs, ed, site)
  const eg = e.gates.find(g => g.kind === 'exit')
  // 出口闸前 0.6 m 以内的出口通道
  let sGate = 0
  {
    let s = 0
    for (let i = 1; i < e.exitPath.length && !sGate; i++) {
      const a = e.exitPath[i - 1]
      const b = e.exitPath[i]
      const L = Math.hypot(b[0] - a[0], b[1] - a[1])
      const t = ((eg.x - a[0]) * (b[0] - a[0]) + (eg.z - a[1]) * (b[1] - a[1])) / (L * L || 1)
      if (t >= -0.01 && t <= 1.01) sGate = s + t * L
      s += L
    }
  }
  for (const p of [e.load, e.unload, ...along(e.exitPath, 0.5, 0, sGate - 0.6), ...inside]) if (reach(p) === true) fails.push(`${e.id} 站台漏 ${p.map(v => v.toFixed(1))}`)
  const fx = Math.sin(m.arch.yaw)
  const fz = Math.cos(m.arch.yaw)
  if (reach([m.arch.x + fx * 1.2, m.arch.z + fz * 1.2]) !== true) fails.push(`${e.id} 牌坊外走不到`)
  if (reach(e.exitPath.at(-1)) !== true) fails.push(`${e.id} 出口终点走不到`)
  // 牌坊封死后排队折线全段走不到
  const cx = Math.cos(m.arch.yaw)
  const sx = -Math.sin(m.arch.yaw)
  const archWall = wallBox([m.arch.x - cx * 1.7, m.arch.z - sx * 1.7], [m.arch.x + cx * 1.7, m.arch.z + sx * 1.7], 0.06, 'test-arch')
  const reach2 = flood(box, C, [...obs, archWall], ed, site)
  for (const p of along(e.queue, 0.5)) if (reach2(p) === true) {
    fails.push(`${e.id} 排队侧漏 ${p.map(v => v.toFixed(1))}`)
    break
  }
  return fails
}

test('围死：站台（上座 / 下客 / 出口闸前通道）从园路走不进；排队只能从牌坊进；牌坊外与出口终点走得到', async () => {
  const { enc, mazes, ed, obs, attractions } = await setup()
  const fails = []
  for (const e of enc.values()) fails.push(...sealFails(e, mazes.get(e.id), attractions.find(a => a.id === e.id), obs, ed))
  assert.deepEqual(fails, [])
})

test('单向出口闸：里往外过得去，外往里挡住', async () => {
  const gate = { a: [-1, 0], b: [1, 0], fx: 0, fz: 1, label: 't' }
  assert.equal(oneWayBlocks({ x: 0, z: -0.2 }, { x: 0, z: 0.2 }, [gate]), false)
  assert.equal(oneWayBlocks({ x: 0, z: 0.2 }, { x: 0, z: -0.2 }, [gate]), true)
  assert.equal(oneWayBlocks({ x: 3, z: 0.2 }, { x: 3, z: -0.2 }, [gate]), false, '闸杆范围外不管')
  // 真实出口闸：站在闸外 0.5 m 往里走 1 m 被挡，闸里 0.5 m 往外走 1 m 放行
  const { enc, obs } = await setup()
  const e = enc.get('china.carousel')
  const ow = enclosureOneWays(e)
  const g = e.gates.find(g => g.kind === 'exit')
  const f = [Math.sin(g.yaw), Math.cos(g.yaw)]
  const out = { x: g.x + f[0] * 0.5, z: g.z + f[1] * 0.5 }
  const inn = { x: g.x - f[0] * 0.5, z: g.z - f[1] * 0.5 }
  const free = obs.filter(o => o.label !== 'test-exit')
  const r1 = resolveMove(out, { x: out.x - f[0], z: out.z - f[1] }, 0.3, free, ow)
  assert.ok((r1.x - g.x) * f[0] + (r1.z - g.z) * f[1] >= 0, '外往里没挡住')
  const r2 = resolveMove(inn, { x: inn.x + f[0], z: inn.z + f[1] }, 0.3, free, ow)
  assert.ok((r2.x - g.x) * f[0] + (r2.z - g.z) * f[1] > 0, '里往外没放行')
})

test('碰撞分步：一帧冲 2 m 穿不过 0.12 m 薄栏', () => {
  const wall = wallBox([5, -3], [5, 3], 0.06, 'thin')
  const from = { x: 4.2, z: 0 }
  // 找一块空地做试验：原点附近若有障碍，平移到可站处
  let dx = 0
  while (!walkable(from.x + dx, 0, 0.35, []) && dx < 200) dx += 7
  const w2 = wallBox([5 + dx, -3], [5 + dx, 3], 0.06, 'thin')
  const p = resolveMove({ x: 4.2 + dx, z: 0 }, { x: 6.2 + dx, z: 0 }, 0.35, [w2])
  assert.ok(p.x < 5 + dx, `穿栏到了 ${p.x - dx}`)
  void wall
})

test('出口折线：直线够得着走直线，挡住了绕', () => {
  const ed = (x, z) => z // z < 0 = 路面
  const p1 = planExitPath([0, 3], { edgeDist: ed, blocked: () => false })
  assert.equal(p1.length, 2)
  assert.ok(p1[1][1] <= -EXIT_ROAD_IN_M + 1e-9)
  assert.ok(Math.abs(p1[1][0]) < 0.5, '没走最短')
  const wallX = (x, z) => Math.abs(x) < 4 && z > 0.5 && z < 1.5
  const p2 = planExitPath([0, 3], { edgeDist: ed, blocked: wallX })
  assert.ok(p2 && p2.at(-1)[1] <= -EXIT_ROAD_IN_M + 1e-9)
  for (const q of along(p2, 0.1)) assert.ok(!wallX(q[0], q[1]), '穿墙')
  const hit = firstAtEdge(p2, ed, 0.45)
  assert.ok(hit && Math.abs(hit.p[1] - 0.45) < 0.06)
})

/** 换掉某项目的围合后重算碰撞表（出口闸当实墙）。 */
function obsWith(c, id, e) {
  const encs = [...c.enc.values()].filter(x => x.id !== id)
  if (e) encs.push(e)
  return [
    ...c.extra,
    ...[...c.mazes.values()].flatMap(mazeObstacles),
    ...encs.flatMap(enclosureObstacles),
    ...encs.flatMap(x => x.gates.filter(g => g.kind === 'exit').map(g => wallBox(g.a, g.b, 0.06, 'test-exit'))),
  ]
}

function boxOf(e, m, extra = []) {
  let x0 = Infinity
  let z0 = Infinity
  let x1 = -Infinity
  let z1 = -Infinity
  for (const p of [...e.fence.flatMap(s => [s.a, s.b]), ...m.rails.flatMap(s => [s.a, s.b]), ...e.exitPath, ...e.board, ...extra]) {
    x0 = Math.min(x0, p[0])
    z0 = Math.min(z0, p[1])
    x1 = Math.max(x1, p[0])
    z1 = Math.max(z1, p[1])
  }
  return [x0 - 6, z0 - 6, x1 + 6, z1 + 6]
}

test('flow 开关：给了 flows 只围名单里的；商店（stall）就算在名单里、有迷宫也不围', async () => {
  const c = await setup()
  const flows = new Map([['china.carousel', {}], ['europe.venice', {}]])
  // 硬塞一份迷宫给威尼斯：框架仍跳过
  const mazes = new Map(c.mazes0)
  mazes.set('europe.venice', { ...c.mazes0.get('china.carousel'), id: 'europe.venice' })
  const enc = planEnclosures({ edgeDist: c.ed, extra: c.extra, mazes, attractions: c.attractions, flows })
  assert.deepEqual([...enc.keys()], ['china.carousel'])
})

test('riderGeoOf：状态机几何首尾 = 队首闸 / 牌坊 / 上座点 / 下客点 / 出口闸', async () => {
  const { enc, mazes } = await setup()
  const e = enc.get('china.carousel')
  const g = riderGeoOf(e, mazes.get('china.carousel'))
  const eg = e.gates.find(x => x.kind === 'exit')
  assert.equal(g.queue, e.queue)
  assert.equal(g.arch.yaw, mazes.get('china.carousel').arch.yaw)
  assert.deepEqual(g.board.at(-1), e.load)
  assert.deepEqual(g.exitPath[0], e.unload)
  assert.deepEqual(g.exitGate, [eg.x, eg.z])
})

test('riderGeoOf 交还点：每个项目都走过出口闸 ≥ 1 m、落在园路上、站得住（角色不停在闸身里）', async () => {
  const { enc, mazes, ed, obs } = await setup()
  const fails = []
  for (const e of enc.values()) {
    const g = riderGeoOf(e, mazes.get(e.id))
    const eg = e.gates.find(x => x.kind === 'exit')
    const end = g.exitPath.at(-1)
    const past = (end[0] - eg.x) * Math.sin(eg.yaw) + (end[1] - eg.z) * Math.cos(eg.yaw)
    if (past < RELEASE_PAST_GATE_M - 0.02) fails.push(`${e.id} 只过闸 ${past.toFixed(2)} m`)
    if (ed(end[0], end[1]) > 0) fails.push(`${e.id} 交还点不在园路`)
    if (!walkable(end[0], end[1], 0.35, obs)) fails.push(`${e.id} 交还点站不住 ${end.map(v => v.toFixed(1))}`)
  }
  assert.deepEqual(fails, [])
})

test('stationBox：运动包络全罩进栏内（惊声尖叫自填包络），包络点从园路走不到', async () => {
  const c = await setup()
  const a = c.attractions.find(x => x.id === 'dream.scream')
  // flow.ts 架脚盒沿摆动方向放宽到座环低位扫掠半径
  const box = { ...screamFlow.stationBox, hw: SCREAM_SWEEP_HW_M }
  // 出口朝向随 flow.ts（V2-E 起改从尖叫支路出，让开巡游车道）
  const e = planEnclosure(a, c.mazes0.get(a.id), { edgeDist: c.ed, extra: c.extra, mazes: c.mazes0, attractions: c.attractions }, { stationBox: box, exit: screamFlow.exit })
  assert.ok(e, '没规划出围合')
  const corners = []
  const cs = Math.cos(box.rot)
  const sn = Math.sin(box.rot)
  // 包络（内缩 0.3 m）边上与内部取点：局部 (u, v) → 世界（MldSite 约定：x = cx + u cos + v sin，z = cz − u sin + v cos）。
  // 真正会动的是 A 字架盒（|u| ≤ 9，flow.ts）∪ 座环扫掠带（|v| ≤ 座环 r 3.6 + 0.9）；盒角 |u| > 9 且 |v| > 4.5 没东西扫过，
  // V2-E 起东北角落在城堡台放坡上（另一台面，围栏不跨台边），不算。
  const pts = []
  for (let u = -box.hw + 0.3; u <= box.hw - 0.3 + 1e-9; u += 1) {
    for (let v = -box.hd + 0.3; v <= box.hd - 0.3 + 1e-9; v += 1) {
      if (Math.abs(u) > screamFlow.stationBox.hw - 0.3 && Math.abs(v) > SCREAM_RING_BAND_M - 0.3) continue
      pts.push([box.x + u * cs + v * sn, box.z - u * sn + v * cs])
    }
  }
  for (const [u, v] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) corners.push([box.x + u * box.hw * cs + v * box.hd * sn, box.z - u * box.hw * sn + v * box.hd * cs])
  const site = MLD_SITES[a.site]
  const reach = flood(boxOf(e, c.mazes.get(a.id), corners), 0.25, obsWith(c, a.id, e), c.ed, site)
  const leak = pts.filter(p => reach(p) === true)
  assert.deepEqual(leak.map(p => p.map(v => v.toFixed(1)).join(',')), [], '包络漏在栏外')
})

test('站台两块不连通（蹦极：塔脚上座 + 岸边码头下客）：出口从码头岸端出到园路，两块都从园路走不进', async () => {
  const c = await setup()
  const a = c.attractions.find(x => x.id === 'pacific.bungee')
  const pier = { x: 100.4, z: 52, hw: 1.1, hd: 3, rot: 0 }
  const cfg = { stations: [pier], unload: [100.4, 53], exit: [100.3, 58.3] }
  const e = planEnclosure(a, c.mazes0.get(a.id), { edgeDist: c.ed, extra: c.extra, mazes: c.mazes0, attractions: c.attractions }, cfg)
  assert.ok(e, '没规划出围合')
  assert.deepEqual(e.unload, cfg.unload)
  assert.deepEqual(e.exitPath[0], cfg.unload)
  const end = e.exitPath.at(-1)
  assert.ok(c.ed(end[0], end[1]) <= -EXIT_ROAD_IN_M + 0.01, '出口没落到园路')
  // 出口在码头岸端：下客点到出口闸 ≤ 6 m（走不回塔脚那块）
  const eg = e.gates.find(g => g.kind === 'exit')
  assert.ok(Math.hypot(eg.x - cfg.unload[0], eg.z - cfg.unload[1]) < 6, `出口闸离码头 ${Math.hypot(eg.x - cfg.unload[0], eg.z - cfg.unload[1]).toFixed(1)} m`)
  const site = MLD_SITES[a.site]
  const reach = flood(boxOf(e, c.mazes.get(a.id)), 0.25, obsWith(c, a.id, e), c.ed, site)
  for (const p of [e.load, e.unload]) assert.notEqual(reach(p), true, `站台漏 ${p.map(v => v.toFixed(1))}`)
  // 两块之间是园路：中点从园路走得到（没被一条站台带连起来）
  const mid = [(e.load[0] + e.unload[0]) / 2, (e.load[1] + e.unload[1]) / 2]
  assert.notEqual(reach(mid), false, '两块被连成一片')
})

/** 盒内（内缩 0.3 m）每 1 m 取点：局部 (u, v) → 世界（MldSite 约定：x = cx + u cos + v sin，z = cz − u sin + v cos）。 */
function boxPts(b) {
  const cs = Math.cos(b.rot ?? 0)
  const sn = Math.sin(b.rot ?? 0)
  const pts = []
  for (let u = -b.hw + 0.3; u <= b.hw - 0.3 + 1e-9; u += 1) {
    for (let v = -b.hd + 0.3; v <= b.hd - 0.3 + 1e-9; v += 1) pts.push([b.x + u * cs + v * sn, b.z - u * sn + v * cs])
  }
  return pts
}

test('已开 flow 的项目（park/rides/<id>/flow.ts）按各自配置围死：站台 / 包络 / 额外站台块走不进，牌坊外与出口终点走得到', async () => {
  const c = await setup()
  const flows = await loadFlows()
  assert.ok(flows.has('china.carousel'), '样板木马没开 flow')
  const enc = planEnclosures({ edgeDist: c.ed, extra: c.extra, mazes: c.mazes0, attractions: c.attractions, flows })
  const mazes = withEnclosureExits(c.mazes0, enc)
  const encs = [...enc.values()]
  const obs = [
    ...c.extra,
    ...[...mazes.values()].flatMap(mazeObstacles),
    ...encs.flatMap(enclosureObstacles),
    ...encs.flatMap(x => x.gates.filter(g => g.kind === 'exit').map(g => wallBox(g.a, g.b, 0.06, 'test-exit'))),
  ]
  const fails = []
  for (const [id, cfg] of flows) {
    const a = c.attractions.find(x => x.id === id)
    if (!a) {
      fails.push(`${id} 不是乘坐项目 id`)
      continue
    }
    if (a.kind === 'stall') continue
    const e = enc.get(id)
    if (!e) {
      fails.push(`${id} 没规划出围合（没有排队迷宫？）`)
      continue
    }
    const box = cfg.stationBox ?? a.stationBox
    const inside = [...(box ? boxPts(box) : []), ...(cfg.stations ?? []).flatMap(boxPts)]
    fails.push(...sealFails(e, mazes.get(id), a, obs, c.ed, inside))
  }
  assert.deepEqual(fails, [])
})

/** 围栏离台边（reliefHeight 变化处）的最小净距（m）。 */
const FENCE_RELIEF_CLEAR_M = 0.3
const RING8 = Array.from({ length: 8 }, (_, k) => [Math.sin((k * Math.PI) / 4), Math.cos((k * Math.PI) / 4)])

test('V2-E 围合接地形：栏落在上客台面（不压台阶 / 火山岩、离台边 ≥ 0.3 m），站台通道 / 上座线 / 出口不翻台边墙面', async () => {
  const c = await setup()
  const enc = planEnclosures({ edgeDist: c.ed, extra: c.extra, mazes: c.mazes0, attractions: c.attractions, flows: await loadFlows() })
  const fails = []
  for (const [id, e] of enc) {
    const level = reliefHeight(e.load[0], e.load[1])
    for (const s of e.fence) {
      for (const p of along([s.a, s.b], 0.3).concat([s.b])) {
        const at = `${id} 栏 (${p[0].toFixed(1)}, ${p[1].toFixed(1)})`
        const mk = reliefMark(p[0], p[1])
        if (mk === 2 || mk === 3) fails.push(`${at} 压${mk === 3 ? '台阶' : '火山岩'}`)
        const h = reliefHeight(p[0], p[1])
        if (Math.abs(h - level) > MAZE_LEVEL_TOL_M) fails.push(`${at} 不在上客台面：${h.toFixed(2)} ≠ ${level.toFixed(2)}`)
        else if (RING8.some(([dx, dz]) => Math.abs(reliefHeight(p[0] + dx * FENCE_RELIEF_CLEAR_M, p[1] + dz * FENCE_RELIEF_CLEAR_M) - h) > MAZE_LEVEL_TOL_M)) fails.push(`${at} 贴台边`)
      }
    }
    const lines = [['站台通道', e.corridor.map(s => [s.a, s.b])], ['上座线', [e.board]], ['出口', [e.exitPath]]]
    for (const [what, polys] of lines) {
      for (const pts of polys) for (const p of along(pts, 0.25)) if (reliefWallAt(p[0], p[1])) fails.push(`${id} ${what} (${p[0].toFixed(1)}, ${p[1].toFixed(1)}) 翻台边墙面`)
    }
  }
  assert.deepEqual([...new Set(fails)], [])
})
