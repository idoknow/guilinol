// IDOK-644 V1 乘坐流程围合：每个有迷宫的项目被栏 / 闸 / 设施实体围死——站台只能从闸进、排队只能从牌坊进、出口闸只能出；栏不压园路 / 水面。
import assert from 'node:assert/strict'
import test from 'node:test'
import { MLD_SITES, wallBox } from '../../contract.ts'
import { isWater, oneWayBlocks, resolveMove, walkable } from '../../collision.ts'
import { getPathQuery } from '../core/paths.ts'
import { legacyQueueId } from './queue-signs.ts'
import { inSite, mazeObstacles, pathEdgeDist, planQueueMazes } from './queue-maze.ts'
import { enclosureObstacles, enclosureOneWays, planEnclosures, withEnclosureExits } from './enclosure.ts'
import { EXIT_ROAD_IN_M, firstAtEdge, planExitPath } from './exit-path.ts'

const LANDS = ['gate', 'china', 'west', 'dream', 'pirate', 'pacific', 'europe', 'mantuoluo']
/** 公共通道只有一道窄缝（摆架脚与船体之间）的项目：细格才数得出来。 */
const FINE = new Set(['pirate.ship'])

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
  cache = { attractions, extra, mazes, ed, enc, obs: [...obs, ...solidExits] }
  return cache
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

test('闸：恰一道出口闸；横穿园路 = 队首闸 + 上客闸，不横穿 = 只有上客闸', async () => {
  const { enc } = await setup()
  for (const e of enc.values()) {
    const kinds = e.gates.map(g => g.kind)
    assert.equal(kinds.filter(k => k === 'exit').length, 1, e.id)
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

test('围死：站台（上座 / 下客 / 出口闸前通道）从园路走不进；排队只能从牌坊进；牌坊外与出口终点走得到', async () => {
  const { enc, mazes, ed, obs, attractions } = await setup()
  const fails = []
  for (const e of enc.values()) {
    const m = mazes.get(e.id)
    const site = MLD_SITES[attractions.find(a => a.id === e.id).site]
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
    for (const p of [...e.exitPath, ...e.board, e.load, e.unload]) grow(p)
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
    for (const p of [e.load, e.unload, ...along(e.exitPath, 0.5, 0, sGate - 0.6)]) if (reach(p) === true) fails.push(`${e.id} 站台漏 ${p.map(v => v.toFixed(1))}`)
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
  }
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
