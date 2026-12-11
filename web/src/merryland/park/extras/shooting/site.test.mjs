// 牛仔打靶馆选址：西部区、不压设施 / 围合 / 迷宫 / 园路 / 水面，柜台面朝园路，四个枪位能从园路走到。
// 路边陈设（灯、长椅、花箱……）是运行时才排出来的，这里算不到；运行时由 __mldShoot.clash() 截图时核。
import assert from 'node:assert/strict'
import test from 'node:test'
import { MLD_SITES } from '../../../contract.ts'
import { isWater, walkable, zoneAt } from '../../../collision.ts'
import { getPathQuery } from '../../core/paths.ts'
import { groundHeight, groundSlope } from '../../terrain.ts'
import { distToPolyline, insideRing } from '../../survey.ts'
import { legacyQueueId } from '../../dress/queue-signs.ts'
import { mazeObstacles, pathEdgeDist, planQueueMazes } from '../../dress/queue-maze.ts'
import { enclosureObstacles, planEnclosures, withEnclosureExits } from '../../dress/enclosure.ts'
import { RING_SITE, XIUQIU_SITE } from '../../play/games/sites.ts'
import { EGG_SPOTS } from '../eggs/logic.ts'
import { SEAT_X, SHOOT_SITE as S, footprint, nearCounter, seatSpot, seatYaw, siteRy, toLocal, toWorld } from './site.ts'

const LANDS = ['gate', 'china', 'west', 'dream', 'pirate', 'pacific', 'europe', 'mantuoluo']

let cache = null
async function setup() {
  if (cache) return cache
  const specs = []
  for (const l of LANDS) {
    const mod = await import(`../../lands/${l}/spec.ts`)
    specs.push(Object.values(mod).find(v => v && typeof v === 'object' && Array.isArray(v.attractions)))
  }
  const attractions = specs.flatMap(s => s.attractions)
  const extra = specs.flatMap(s => s.obstacles).filter(o => !legacyQueueId(o.label))
  const q = getPathQuery()
  const mazes0 = planQueueMazes(attractions, q, extra)
  const ed = pathEdgeDist(q)
  const enc = planEnclosures({ edgeDist: ed, extra, mazes: mazes0, attractions })
  const mazes = withEnclosureExits(mazes0, enc)
  const obs = [...extra, ...[...mazes.values()].flatMap(mazeObstacles), ...[...enc.values()].flatMap(enclosureObstacles)]
  const lines = []
  for (const e of enc.values()) {
    lines.push(e.queue, e.board, e.exitPath)
    for (const f of [...e.fence, ...e.corridor]) lines.push([f.a, f.b])
  }
  for (const a of attractions) if (a.queue.length > 1) lines.push(a.queue)
  const spots = specs.flatMap(l => [...l.beats.map(b => b.at), ...l.stamps.map(s => s.at)])
  const west = specs.find(l => l.id === 'west')
  cache = { q, ed, obs, lines, spots, west }
  return cache
}

/** 占地网格（柜台前沿 → 后墙，沿路 ±halfW）。 */
function grid(step = 0.5) {
  const out = []
  for (let lx = -S.halfW; lx <= S.halfW + 1e-6; lx += step) for (let lz = 0; lz <= S.depth + 1e-6; lz += step) out.push(toWorld(S, lx, lz))
  return out
}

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

test('局部系：往返一致，占地盒与局部系同向，枪位朝后墙', () => {
  assert.ok(Math.abs(Math.hypot(...S.n) - 1) < 1e-4)
  for (const [lx, lz] of [[0, 0], [2, 3], [-3.7, 6.2], [1.1, -0.8]]) {
    const [x, z] = toWorld(S, lx, lz)
    const [a, b] = toLocal(S, x, z)
    assert.ok(Math.abs(a - lx) < 1e-3 && Math.abs(b - lz) < 1e-3)
  }
  const f = footprint()
  // three.js rotation.y：局部 +z 在世界里 = (sin rot, cos rot)
  assert.ok(Math.abs(Math.sin(f.rot) - S.n[0]) < 1e-4 && Math.abs(Math.cos(f.rot) - S.n[1]) < 1e-4)
  assert.equal(f.rot, siteRy())
  const yaw = seatYaw()
  assert.ok(Math.abs(-Math.sin(yaw) - S.n[0]) < 1e-4 && Math.abs(-Math.cos(yaw) - S.n[1]) < 1e-4, '相机朝后墙')
  for (let i = 0; i < SEAT_X.length; i++) {
    const p = seatSpot(S, i)
    assert.ok(nearCounter(S, p.x, p.z), `枪位 ${i} 在入座范围里`)
    assert.ok(Math.abs(Math.sin(p.face) - S.n[0]) < 1e-4, '身体朝后墙')
  }
  assert.equal(nearCounter(S, ...toWorld(S, 0, 3)), false, '馆里不算柜台前')
})

test('占地在西部区可走地面上：不压水、不压园路、不压设施实体 / 迷宫 / 围合，地势平', async () => {
  const { ed, obs, west } = await setup()
  const hs = []
  for (const [x, z] of grid()) {
    assert.equal(zoneAt(x, z), 'west', `${x.toFixed(1)},${z.toFixed(1)} 出了西部区`)
    assert.ok(insideRing(west.bounds, x, z))
    assert.ok(!isWater(x, z))
    assert.ok(walkable(x, z, 0.3, obs), `${x.toFixed(1)},${z.toFixed(1)} 压了实体`)
    assert.ok(ed(x, z) >= 0.4, `${x.toFixed(1)},${z.toFixed(1)} 压园路`)
    assert.ok(groundSlope(x, z) <= 0.18)
    hs.push(groundHeight(x, z))
  }
  assert.ok(Math.max(...hs) - Math.min(...hs) < 0.6, '地台能盖住高差')
})

test('离设施 ≥ 2 m、离排队 / 出口 / 栏线 ≥ 1.5 m、离打卡点 ≥ 3 m、离小游戏 / 彩蛋 ≥ 8 m', async () => {
  const { lines, spots } = await setup()
  const others = [XIUQIU_SITE.court.at, RING_SITE.counter, [EGG_SPOTS.clock.x, EGG_SPOTS.clock.z], [EGG_SPOTS.koi.x, EGG_SPOTS.koi.z], ...EGG_SPOTS.seals.map(s => [s.x, s.z])]
  // 占地外扩一圈（含柜台前的站人区）
  const pts = []
  for (let lx = -S.halfW; lx <= S.halfW + 1e-6; lx += 0.6) for (let lz = -S.joinR; lz <= S.depth + 1e-6; lz += 0.6) pts.push(toWorld(S, lx, lz))
  for (const [x, z] of pts) {
    assert.ok(siteGap(x, z) >= 2, `${x.toFixed(1)},${z.toFixed(1)} 贴着设施`)
    for (const l of lines) if (l.length > 1) assert.ok(distToPolyline(l, x, z) >= 1.5, `${x.toFixed(1)},${z.toFixed(1)} 贴着排队 / 围合线`)
    for (const p of spots) assert.ok(Math.hypot(x - p[0], z - p[1]) >= 3)
    for (const p of others) assert.ok(Math.hypot(x - p[0], z - p[1]) >= 8)
  }
})

test('柜台面朝园路，四个枪位都能从园路走到（馆身当实墙）', async () => {
  const { q, ed, obs } = await setup()
  const hit = q.nearest(S.counter[0], S.counter[1], 12)
  assert.ok(hit, '柜台 12 m 内有园路')
  const front = toWorld(S, 0, -S.joinR)
  assert.ok(ed(...front) < ed(...S.counter), '柜台前方更靠园路')
  assert.ok(ed(...S.counter) < 2.5, '柜台贴着路边')

  const all = [...obs, footprint()]
  const C = 0.35
  const [cx, cz] = S.counter
  const x0 = cx - 16
  const z0 = cz - 16
  const n = Math.ceil(32 / C)
  const ok = new Uint8Array(n * n)
  const seen = new Uint8Array(n * n)
  const stack = []
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      const x = x0 + i * C
      const z = z0 + j * C
      const k = j * n + i
      ok[k] = walkable(x, z, 0.35, all) ? 1 : 0
      if (ok[k] && ed(x, z) < -0.3) {
        seen[k] = 1
        stack.push(k)
      }
    }
  }
  assert.ok(stack.length > 50, '框里有园路')
  while (stack.length) {
    const k = stack.pop()
    const i = k % n
    const j = (k - i) / n
    for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const a = i + di
      const b = j + dj
      if (a < 0 || b < 0 || a >= n || b >= n) continue
      const nk = b * n + a
      if (ok[nk] && !seen[nk]) {
        seen[nk] = 1
        stack.push(nk)
      }
    }
  }
  for (let s = 0; s < SEAT_X.length; s++) {
    const p = seatSpot(S, s)
    assert.ok(walkable(p.x, p.z, 0.35, all), `枪位 ${s} 站得住`)
    const i = Math.round((p.x - x0) / C)
    const j = Math.round((p.z - z0) / C)
    assert.equal(seen[j * n + i], 1, `枪位 ${s} 从园路走不到`)
  }
})
