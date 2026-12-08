// 碰碰车选址：欧洲区平地，不压设施 / 迷宫 / 围合（含乘坐流程出口通道）/ 园路 / 水面 / 小游戏 / 彩蛋；
// 车位、通道、进出航点都在墙里或门口，入口和出口都能从园路走到。
// 路边陈设是运行时才排的，这里算不到；运行时由 __mldBump.clash() 截图时核。
import assert from 'node:assert/strict'
import test from 'node:test'
import { existsSync, readdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { MLD_SITES } from '../../../contract.ts'
import { insideObstacle, isWater, walkable, zoneAt } from '../../../collision.ts'
import { getPathQuery } from '../../core/paths.ts'
import { groundHeight, groundSlope } from '../../terrain.ts'
import { distToPolyline, insideRing } from '../../survey.ts'
import { legacyQueueId } from '../../dress/queue-signs.ts'
import { mazeObstacles, pathEdgeDist, planQueueMazes } from '../../dress/queue-maze.ts'
import { enclosureObstacles, planEnclosures, withEnclosureExits } from '../../dress/enclosure.ts'
import { DRAGON_SITE, RIDDLE_SITE, RING_SITE, XIUQIU_SITE } from '../../play/games/sites.ts'
import { EGG_SPOTS } from '../eggs/logic.ts'
import { SHOOT_SITE } from '../shooting/site.ts'
import { BUMP } from './rules.ts'
import {
  BUMP_SITE as S,
  FOOTPRINT,
  WAY,
  gateObstacles,
  insideFloor,
  laneAt,
  nearEntry,
  slotAt,
  toLocal,
  toWorld,
  wallObstacles,
  walkIn,
  walkOut,
} from './site.ts'

const LANDS = ['gate', 'china', 'west', 'dream', 'pirate', 'pacific', 'europe', 'mantuoluo']
const RIDES = fileURLToPath(new URL('../../rides/', import.meta.url))

let cache = null
/** 按运行时口径排迷宫与围合（乘坐流程 = rides/<id>/flow.ts）。 */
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
  const flows = new Map()
  for (const d of readdirSync(RIDES)) {
    const f = `${RIDES}${d}/flow.ts`
    if (existsSync(f)) flows.set(d, (await import(f)).default)
  }
  const enc = planEnclosures({ edgeDist: ed, extra, mazes: mazes0, attractions, flows })
  const mazes = withEnclosureExits(mazes0, enc)
  const obs = [...extra, ...[...mazes.values()].flatMap(mazeObstacles), ...[...enc.values()].flatMap(enclosureObstacles)]
  const lines = []
  for (const e of enc.values()) {
    lines.push(e.queue, e.board, e.exitPath)
    for (const f of [...e.fence, ...e.corridor]) lines.push([f.a, f.b])
  }
  for (const a of attractions) if (a.queue.length > 1) lines.push(a.queue)
  const spots = specs.flatMap(l => [...l.beats.map(b => b.at), ...l.stamps.map(s => s.at)])
  const europe = specs.find(l => l.id === 'europe')
  cache = { q, ed, obs, lines, spots, europe, flows }
  return cache
}

/** 占地网格（局部 FOOTPRINT）→ 园区 xz。 */
function grid(step = 0.5, pad = 0) {
  const out = []
  for (let lx = FOOTPRINT.x0 - pad; lx <= FOOTPRINT.x1 + pad + 1e-6; lx += step) {
    for (let lz = FOOTPRINT.z0 - pad; lz <= FOOTPRINT.z1 + pad + 1e-6; lz += step) out.push(toWorld(lx, lz))
  }
  return out
}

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

/** 折线逐段采样（园区 xz）。 */
function* along(route, step = 0.15) {
  for (let i = 1; i < route.length; i++) {
    const [ax, az] = route[i - 1]
    const [bx, bz] = route[i]
    const n = Math.max(1, Math.ceil(Math.hypot(bx - ax, bz - az) / step))
    for (let k = 0; k <= n; k++) yield [ax + ((bx - ax) * k) / n, az + ((bz - az) * k) / n]
  }
}

test('局部系：往返一致；8 个车位在场内、互不相碰、离墙够；通道和进出航点不穿墙', () => {
  for (const [lx, lz] of [[0, 0], [3, -2], [-7, 5], [8.5, 1]]) {
    const [x, z] = toWorld(lx, lz)
    const [a, b] = toLocal(x, z)
    assert.ok(Math.abs(a - lx) < 1e-9 && Math.abs(b - lz) < 1e-9)
  }
  for (let i = 0; i < S.slots; i++) {
    const s = slotAt(i)
    assert.ok(Math.abs(s.x) <= S.hw - BUMP.R && Math.abs(s.z) <= S.hd - BUMP.R, `车位 ${i} 在护栏里`)
    if (i) assert.ok(Math.abs(s.x - slotAt(i - 1).x) >= 2 * BUMP.R + 0.1, '车位不挤')
    const [lx, lz] = laneAt(i)
    assert.ok(lz - s.z >= 2 * BUMP.R, '通道在车头前')
    assert.ok(insideFloor(...toWorld(lx, lz), 0.5))
  }
  const walls = wallObstacles()
  for (let i = 0; i < S.slots; i++) {
    for (const r of [walkIn(i, true), walkOut(i, true)]) {
      for (const [x, z] of along(r.map(p => toWorld(...p)))) assert.equal(insideObstacle(x, z, 0.3, walls), null, `车位 ${i} 航点穿墙 ${x.toFixed(2)},${z.toFixed(2)}`)
    }
  }
  // 闸关着：门口过不去
  const g = gateObstacles()
  assert.ok(insideObstacle(...toWorld(S.outW - 0.2, WAY.entryIn[1]), 0.3, [g.entry]))
  assert.ok(insideObstacle(...toWorld(S.outW - 0.2, WAY.exitIn[1]), 0.3, [g.exit]))
  assert.ok(nearEntry(...toWorld(...WAY.entryOut)))
  assert.equal(nearEntry(...toWorld(...WAY.entryIn)), false, '场内不算入口')
  assert.equal(nearEntry(...toWorld(...WAY.exitOut)), false, '出口不是入口')
})

test('占地在欧洲区平地上：不压水、不压园路、不压实体 / 迷宫 / 围合，地台盖得住高差', async () => {
  const { ed, obs, europe } = await setup()
  const hs = []
  for (const [x, z] of grid()) {
    assert.equal(zoneAt(x, z), 'europe', `${x.toFixed(1)},${z.toFixed(1)} 出了欧洲区`)
    assert.ok(insideRing(europe.bounds, x, z))
    assert.ok(!isWater(x, z))
    assert.ok(walkable(x, z, 0.3, obs), `${x.toFixed(1)},${z.toFixed(1)} 压了实体`)
    assert.ok(ed(x, z) >= 2, `${x.toFixed(1)},${z.toFixed(1)} 贴园路`)
    assert.ok(groundSlope(x, z) <= 0.1)
    hs.push(groundHeight(x, z))
  }
  assert.ok(Math.max(...hs) - Math.min(...hs) < 0.12, '底座 0.15 m 盖得住')
})

test('离设施 ≥ 3 m、离排队 / 围合 / 出口通道 ≥ 1.5 m、离打卡点 ≥ 3 m、离小游戏 / 彩蛋 / 打靶馆 ≥ 10 m', async () => {
  const { lines, spots } = await setup()
  const others = [
    XIUQIU_SITE.court.at,
    DRAGON_SITE.court.at,
    RIDDLE_SITE.court.at,
    RING_SITE.counter,
    SHOOT_SITE.counter,
    [EGG_SPOTS.clock.x, EGG_SPOTS.clock.z],
    [EGG_SPOTS.koi.x, EGG_SPOTS.koi.z],
    [EGG_SPOTS.fireworks.x, EGG_SPOTS.fireworks.z],
    ...EGG_SPOTS.seals.map(s => [s.x, s.z]),
  ]
  for (const [x, z] of grid(0.6)) {
    assert.ok(siteGap(x, z) >= 3, `${x.toFixed(1)},${z.toFixed(1)} 贴着设施`)
    for (const l of lines) if (l.length > 1) assert.ok(distToPolyline(l, x, z) >= 1.5, `${x.toFixed(1)},${z.toFixed(1)} 贴着排队 / 围合线`)
    for (const p of spots) assert.ok(Math.hypot(x - p[0], z - p[1]) >= 3)
    for (const p of others) assert.ok(Math.hypot(x - p[0], z - p[1]) >= 10)
  }
})

test('入口、出口、游客集合点都能从园路走到；开闸后每个车位都走得进去、走得出来', async () => {
  const { ed, obs } = await setup()
  const walls = wallObstacles()
  const g = gateObstacles()
  const C = 0.3
  const [cx, cz] = S.c
  const x0 = cx - 18
  const z0 = cz - 16
  const n = Math.ceil(36 / C)
  const flood = all => {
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
    return ([x, z]) => seen[Math.round((z - z0) / C) * n + Math.round((x - x0) / C)] === 1
  }
  const closed = flood([...obs, ...walls, g.entry, g.exit])
  for (const [tag, p] of [['入口外', WAY.entryOut], ['出口外', WAY.exitOut], ['放回点', WAY.exitFar], ['集合点', WAY.meet]]) assert.ok(closed(toWorld(...p)), `${tag} 从园路走不到`)
  assert.equal(closed(toWorld(0, 0)), false, '闸关着进不了场')
  const open = flood([...obs, ...walls])
  for (let i = 0; i < S.slots; i++) {
    const s = slotAt(i)
    assert.ok(open(toWorld(s.x, s.z)), `车位 ${i} 走不进`)
  }
  // 进出航点本身踩着可走地面（场外段也不压别家实体）
  for (let i = 0; i < S.slots; i++) {
    for (const r of [walkIn(i, true), walkOut(i, true)]) {
      for (const [x, z] of along(r.map(p => toWorld(...p)), 0.3)) assert.ok(walkable(x, z, 0.3, [...obs, ...walls]), `航点踩到实体 ${x.toFixed(2)},${z.toFixed(2)}`)
    }
  }
})
