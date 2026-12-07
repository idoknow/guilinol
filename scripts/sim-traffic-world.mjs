// IDOK-1162：用完整世界在 node 里跑城市车流（默认 10 分钟世界时间），统计交规违规、视野内穿模/淡出、死锁兜底。
//   node scripts/sim-traffic-world.mjs [世界目录=public/world] [--minutes 10] [--vehicles 1500] [--json]
// 玩家视野：在若干信号路口各放一名「玩家」，半径 150 m 内算视野内。
import fs from 'node:fs'
import path from 'node:path'
import {performance} from 'node:perf_hooks'
import {gunzipSync} from 'node:zlib'
import {createSignalPlan, worldHour} from '../lib/traffic-core/signals.mjs'
import {buildNetwork, createVehicleSim, rng} from '../lib/traffic-core/vehicles.mjs'

const args = process.argv.slice(2)
const flag = (name, fallback) => {
  const i = args.indexOf(`--${name}`)
  return i >= 0 ? Number(args[i + 1]) : fallback
}
const world = args.find(a => !a.startsWith('--') && !/^\d/.test(a)) ?? 'public/world'
const MINUTES = flag('minutes', 10)
const COUNT = flag('vehicles', 1500)
const DT = 1 / 20
const VIEW = 150

const graph = JSON.parse(gunzipSync(fs.readFileSync(path.join(world, 'roads', 'graph.json.gz'))))
const t0 = performance.now()
const net = buildNetwork({
  nodes: graph.nodes,
  lanes: graph.lanes,
  junctions: graph.junctions ?? [],
})
const buildMs = performance.now() - t0
const plans = createSignalPlan(graph.signals ?? [])
const startTime = Date.UTC(2026, 0, 1, 0, 0, 0) / 1000 + 9 * 60 // world 09:00 (daytime: signals on)
const players = (graph.junctions ?? [])
  .filter(j => j.signal != null)
  .slice(0, 8)
  .map(j => ({x: j.p?.[0] ?? 0, z: j.p?.[1] ?? 0}))
const visible = (x, z) => players.some(p => Math.hypot(p.x - x, p.z - z) < VIEW)

const sim = createVehicleSim(net, {
  seed: 1162,
  signalColor: (node, lane, t) => plans.color(node, lane, t),
  nightFlash: (node, t) => {
    const spec = plans.spec(node)
    const h = worldHour(t)
    return !!spec?.nightFlash && h >= 0 && h < 6
  },
  visible,
})

// Spawn near the players first (so the observed area is busy), then town-wide.
const random = rng(99)
const lanes = [...net.lanes.values()].filter(l => !l.internal && l.link && l.len > 20 && l.link.succ.length)
const near = lanes.filter(l => players.some(p => Math.hypot(p.x - l.ax, p.z - l.az) < 600))
let spawned = 0
for (let tries = 0; spawned < COUNT && tries < COUNT * 20; tries++) {
  const pool = tries % 2 ? lanes : near
  const lane = pool[Math.floor(random() * pool.length)]
  const s = 6 + random() * (lane.len - 6)
  const x = lane.ax + lane.dx * s,
    z = lane.az + lane.dz * s
  if (visible(x, z)) continue
  if (sim.spawn({lane: lane.id, s})) spawned++
}

// Overlap probe: oriented rectangles of vehicles within view.
/** Grade-separated pair (ramp over/under another road): not a collision. */
const gradeOf = e => (e.type === 'lane' ? e.gradeSeparated : e.from.gradeSeparated || e.to.gradeSeparated)
const graded = (a, b) =>
  a.y != null && b.y != null ? Math.abs(a.y - b.y) > 2.5 : !!(gradeOf(a.edge) || gradeOf(b.edge))
/** Both on plain lanes that the world pack draws on top of each other (centre lines < 1.8 m apart). */
function dataOverlap(a, b) {
  if (
    a.edge.type !== 'lane' ||
    b.edge.type !== 'lane' ||
    a.lc?.stage === 'move' ||
    b.lc?.stage === 'move' ||
    a.edge.link === b.edge.link
  )
    return false
  const lane = b.edge
  const d = Math.abs((a.x - lane.ax) * -lane.dz + (a.z - lane.az) * lane.dx)
  return d < 1.8
}
function overlap(a, b) {
  const axes = [
    [a.hx, a.hz],
    [-a.hz, a.hx],
    [b.hx, b.hz],
    [-b.hz, b.hx],
  ]
  const dx = b.x - a.x,
    dz = b.z - a.z
  for (const [ax, az] of axes) {
    const proj = v =>
      (Math.abs(v.hx * ax + v.hz * az) * (v.length - 0.4)) / 2 +
      (Math.abs(-v.hz * ax + v.hx * az) * (v.width - 0.2)) / 2
    if (Math.abs(dx * ax + dz * az) > proj(a) + proj(b)) return false
  }
  return true
}

let overlapsInView = 0
const dataPairs = new Set()
const overlapPairs = new Set()
let removedInView = 0
const steps = Math.round((MINUTES * 60) / DT)
const tickMs = []
let time = startTime
for (let i = 0; i < steps; i++) {
  time += DT
  const before = performance.now()
  sim.step(DT, {time})
  tickMs.push(performance.now() - before)
  if (process.env.TRACE) {
    const v = sim.vehicles.find(x => x.id === +process.env.TRACE)
    if (v) {
      const str = `${v.edge.type === 'lane' ? v.edge.id : v.edge.move} at=${v.routeAt}/${v.route.length} r=${v.route
        .slice(0, 4)
        .map(l => `${l.from}>${l.to}`)
        .join(
          ',',
        )} path=${v.path?.map(p => (p.type === 'conn' ? p.move : p.id)).join(' ')} rr=${v.reroutedAt?.id} c=${v.committed?.move ?? '-'} w=${v.waitKind}/${v.waitFor?.id ?? '-'} s=${v.s.toFixed(1)}`
      if (str !== globalThis.lastTrace) console.error((time - startTime).toFixed(2), str, v.intent, v.v.toFixed(1))
      globalThis.lastTrace = str
    }
  }
  for (const event of sim.drainEvents()) {
    if (process.env.DEBUG_OVERLAP && event.type === 'violation') {
      const v = sim.vehicles.find(x => x.id === event.vehicle)
      console.error(
        'violation',
        event.kind,
        JSON.stringify({
          id: event.vehicle,
          lane: v?.edge.id,
          s: v?.s.toFixed(2),
          stopS: v?.edge.stopS?.toFixed(2),
          len: v?.edge.len.toFixed(1),
          pulled: v?.edge.stopPulled,
          wait: v?.waitKind,
          intent: v?.intent,
          committed: v?.committed?.move,
          planned: v?.planned?.move,
          prev: v?.prevEdge?.type,
        }),
      )
    }
    if (event.type === 'deadlock' && event.level === 3 && visible(event.x, event.z)) removedInView++
    if (event.type === 'deadlock' && event.level === 2 && process.env.DEBUG_DEADLOCK) {
      const v = sim.vehicles.find(x => x.id === event.vehicle)
      const chain = []
      for (let c = v, n = 0; c && n < 5; c = c.waitFor, n++)
        chain.push(
          `${c.id}@${c.edge.type === 'lane' ? c.edge.id : c.edge.move}:${c.s.toFixed(1)}/${c.edge.len.toFixed(1)} sh=${c.edge.shadows?.map(l => l.id).join('+') ?? ''}`,
        )
      console.error('CHAIN', chain.join(' -> '))
      console.error(
        'L2',
        JSON.stringify({
          e: v?.edge.type === 'lane' ? v.edge.id : v?.edge.move,
          wait: v?.waitKind,
          intent: v?.intent,
          waitFor: v?.waitFor?.id,
          wfKind: v?.waitFor?.waitKind,
          wfEdge: v?.waitFor?.edge.type === 'lane' ? v?.waitFor?.edge.id : v?.waitFor?.edge.move,
        }),
      )
    }
  }
  if (i % 10 === 0) {
    const grid = new Map()
    for (const v of sim.vehicles) {
      if (!visible(v.x, v.z)) continue
      const key = Math.floor(v.x / 10) * 100003 + Math.floor(v.z / 10)
      for (let gx = -1; gx <= 1; gx++)
        for (let gz = -1; gz <= 1; gz++)
          for (const o of grid.get(key + gx * 100003 + gz) ?? [])
            if (overlap(v, o) && !graded(v, o)) {
              if (dataOverlap(v, o) || dataOverlap(o, v)) {
                const key = [v.edge.id, o.edge.id].sort().join('/')
                dataPairs.add(key)
                continue
              }
              const pair = v.id < o.id ? `${v.id}:${o.id}` : `${o.id}:${v.id}`
              if (!overlapPairs.has(pair)) {
                overlapPairs.add(pair)
                overlapsInView++
                if (process.env.DEBUG_OVERLAP) {
                  const d = x => ({
                    id: x.id,
                    e:
                      x.edge.type === 'lane'
                        ? `lane ${x.edge.id} s=${x.s.toFixed(1)}/${x.edge.len.toFixed(1)} j=${x.edge.junction?.id ?? '-'}`
                        : `conn ${x.edge.move} ${x.edge.from.id}->${x.edge.to.id} s=${x.s.toFixed(1)}/${x.edge.len.toFixed(1)}`,
                    v: +x.v.toFixed(1),
                    lat: +x.lateral.toFixed(2),
                    lc: x.lc?.stage ?? null,
                    prev: x.prevEdge?.type === 'conn' ? x.prevEdge.move : x.prevEdge?.id,
                    intent: x.intent,
                  })
                  console.error(
                    'overlap',
                    JSON.stringify(d(v)),
                    JSON.stringify(d(o)),
                    Math.hypot(v.x - o.x, v.z - o.z).toFixed(2),
                  )
                }
              }
            }
      let cell = grid.get(key)
      if (!cell) {
        cell = []
        grid.set(key, cell)
      }
      cell.push(v)
    }
  }
}
if (process.env.DEBUG_STUCK)
  for (const v of sim.vehicles.filter(v => v.stoppedFor > 20 && v.waitKind === 'route').slice(0, 8)) {
    const e = v.edge
    console.error(
      'path',
      v.path?.map(p => (p.type === 'conn' ? p.move + (p.banned ? '!' : '') : p.id)).join(' '),
      'committed',
      v.committed?.move,
      'planned',
      v.planned?.move,
      'rerouted',
      v.reroutedAt?.id,
    )
    if (e.type === 'lane') {
      const nl = sim._debug.nextLink(v, e.link)
      console.error(
        'dbg next',
        nl && `${nl.from}>${nl.to}`,
        'conn',
        sim._debug.connToward(e, nl)?.move,
        'same',
        nl === e.out[0]?.to.link,
        nl === sim.net.linkByKey.get(`${nl?.from}>${nl?.to}`),
        'idx',
        v.route.indexOf(e.link, v.routeAt),
      )
    }
    console.error(
      'stuck',
      v.id,
      e.type,
      e.id,
      's',
      v.s.toFixed(1),
      '/',
      e.len.toFixed(1),
      'stop',
      e.stopS?.toFixed(1),
      'J',
      e.junction?.id,
      e.junction?.pseudo,
      'out',
      e.out?.map(c => `${c.move + (c.banned ? '!' : '')}>${c.to.id}${c.to.link ? '' : '(nolink)'}`).join(','),
      'route',
      v.route.length,
      v.routeAt,
      'next',
      v.route[v.routeAt + 1] && `${v.route[v.routeAt + 1].from}>${v.route[v.routeAt + 1].to}`,
      'link',
      `${e.link?.from}>${e.link?.to}`,
      'lanes',
      e.link?.lanes.map(l => `${l.id}:${l.out.map(c => c.to.link && `${c.to.link.from}>${c.to.link.to}`)}`).join(' '),
    )
  }
tickMs.sort((a, b) => a - b)
const mean = tickMs.reduce((a, b) => a + b, 0) / tickMs.length
const moving = sim.vehicles.filter(v => v.v > 0.5).length
const result = {
  world,
  minutes: MINUTES,
  links: net.links.length,
  junctions: net.junctions.length,
  buildMs: Math.round(buildMs),
  vehicles: {spawned, alive: sim.vehicles.length, moving},
  violations: {
    redRun: sim.stats.redRun,
    stopLine: sim.stats.stopLine,
    crosswalk: sim.stats.crosswalk,
  },
  inView: {
    overlaps: overlapsInView,
    removed: removedInView,
    dataLaneOverlaps: [...dataPairs],
  },
  deadlock: {
    level2: sim.stats.deadlockL2,
    level3OutOfView: sim.stats.deadlockL3,
    meanWaitSec: sim.stats.deadlockL3 ? +(sim.stats.deadlockWait / sim.stats.deadlockL3).toFixed(1) : 0,
  },
  laneChanges: sim.stats.laneChanges,
  uturns: sim.stats.uturns,
  reroutes: sim.stats.reroutes,
  routeFail: sim.stats.routeFail,
  stuck: Object.fromEntries(
    Object.entries(
      sim.vehicles
        .filter(v => v.stoppedFor > 20)
        .reduce((acc, v) => {
          const key = `${v.waitKind}/${v.intent}`
          acc[key] = (acc[key] ?? 0) + 1
          return acc
        }, {}),
    ),
  ),
  tickMs: {
    mean: +mean.toFixed(3),
    p95: +tickMs[Math.floor(tickMs.length * 0.95)].toFixed(3),
    perVehicleUs: +((mean * 1000) / Math.max(1, spawned)).toFixed(2),
  },
}
console.log(JSON.stringify(result, null, args.includes('--json') ? 0 : 2))
const ok =
  !result.violations.redRun &&
  !result.violations.stopLine &&
  !result.violations.crosswalk &&
  !result.inView.overlaps &&
  !result.inView.removed
if (!ok) process.exitCode = 1
