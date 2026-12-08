// IDOK-1163：用完整世界在 node 里跑行人、电动车和城市车流（默认 10 分钟世界时间），统计行人闯红灯、电动车闯红灯、
// 视野内穿模（行人/电动车之间、与车辆之间）、横道未让行和每 tick 耗时。
//   node scripts/sim-ped-world.mjs [世界目录=public/world] [--minutes 10] [--vehicles 800] [--walkers 24] [--bikes 300] [--json]
// 玩家视野：在前 8 个信号路口各放一名「玩家」，半径 150 m 内算视野内。每个信号路口保持 --walkers 名行人在绕路口过街，
// 3 % 的新行人是走支路的急性子；电动车在玩家附近的车道上骑行，到头就在附近重新生成。
import fs from 'node:fs'
import path from 'node:path'
import {performance} from 'node:perf_hooks'
import {gunzipSync} from 'node:zlib'
import {buildCrossings, jaywalkRoute, junctionRoute, roadTester} from '../lib/traffic-core/ped-network.mjs'
import {createPedSim, PED_RULES} from '../lib/traffic-core/pedestrians.mjs'
import {createSignalPlan, worldHour} from '../lib/traffic-core/signals.mjs'
import {buildNetwork, createVehicleSim, rng} from '../lib/traffic-core/vehicles.mjs'

const args = process.argv.slice(2)
const flag = (name, fallback) => {
  const i = args.indexOf(`--${name}`)
  return i >= 0 ? Number(args[i + 1]) : fallback
}
const world = args.find(a => !a.startsWith('--') && !/^\d/.test(a)) ?? 'public/world'
const MINUTES = flag('minutes', 10)
const VEHICLES = flag('vehicles', 800)
const WALKERS = flag('walkers', 24)
const BIKES = flag('bikes', 300)
const DT = 1 / 20
const VIEW = 150

const graph = JSON.parse(gunzipSync(fs.readFileSync(path.join(world, 'roads', 'graph.json.gz'))))
const net = buildNetwork({nodes: graph.nodes, lanes: graph.lanes, junctions: graph.junctions ?? []})
const plans = createSignalPlan(graph.signals ?? [])
const startTime = Date.UTC(2026, 0, 1, 0, 0, 0) / 1000 + 9 * 60 // world 09:00 (signals on)
const signalJunctions = (graph.junctions ?? []).filter(j => j.signal != null)
const players = signalJunctions.slice(0, 8).map(j => ({x: j.p?.[0] ?? 0, z: j.p?.[1] ?? 0}))
const visible = (x, z) => players.some(p => Math.hypot(p.x - x, p.z - z) < VIEW)
const signalColor = (node, lane, t) => plans.color(node, lane, t)

const cars = createVehicleSim(net, {
  seed: 1163,
  signalColor,
  nightFlash: (node, t) => {
    const h = worldHour(t)
    return !!plans.spec(node)?.nightFlash && h >= 0 && h < 6
  },
  visible,
})
const crossings = buildCrossings(signalJunctions)
const byJunction = new Map()
for (const c of crossings) {
  if (!byJunction.has(c.junction)) byJunction.set(c.junction, [])
  byJunction.get(c.junction).push(c)
}
const onRoad = roadTester(net)
const peds = createPedSim({net, plans, signalColor, visible, onRoad, seed: 1163})
const random = rng(4242)

// Vehicles: near the players first, then town-wide (as sim-traffic-world).
const lanes = [...net.lanes.values()].filter(l => !l.internal && l.link && l.len > 20 && l.link.succ.length)
const nearLanes = lanes.filter(l => players.some(p => Math.hypot(p.x - l.ax, p.z - l.az) < 600))
let spawnedCars = 0
for (let tries = 0; spawnedCars < VEHICLES && tries < VEHICLES * 20; tries++) {
  const pool = tries % 2 ? lanes : nearLanes
  const lane = pool[Math.floor(random() * pool.length)]
  const s = 6 + random() * (lane.len - 6)
  if (visible(lane.ax + lane.dx * s, lane.az + lane.dz * s)) continue
  if (cars.spawn({lane: lane.id, s})) spawnedCars++
}

// Walkers per signal junction; hasty walkers on minor links near the players.
const minorLinks = net.links.filter(
  l => players.some(p => Math.hypot(p.x - l.x, p.z - l.z) < 700) && jaywalkRoute(net, l, rng(1), {onRoad}),
)
const pedHome = new Map()
let spawnedPeds = 0,
  hastySpawned = 0
function spawnWalker(junctionId) {
  const list = byJunction.get(junctionId)
  // Hasty or not is decided once per walker, so retries don't raise the share above PED_RULES.jayShare.
  const hasty = minorLinks.length > 0 && random() < PED_RULES.jayShare
  for (let tries = 0; tries < 12; tries++) {
    let route
    if (hasty) {
      route = jaywalkRoute(net, minorLinks[Math.floor(random() * minorLinks.length)], random, {onRoad})
    } else route = junctionRoute(list, random, {onRoad})
    if (!route) continue
    const p = peds.spawnPed({path: route, s: random() * Math.min(route[0].len, 10), hasty})
    if (p) {
      pedHome.set(p, junctionId)
      spawnedPeds++
      if (hasty) hastySpawned++
      return p
    }
  }
  return null
}
for (const id of byJunction.keys()) for (let i = 0; i < WALKERS; i++) spawnWalker(id)

let spawnedBikes = 0
function spawnRider() {
  for (let tries = 0; tries < 20; tries++) {
    const lane = nearLanes[Math.floor(random() * nearLanes.length)]
    const right = lane.link.lanes[lane.link.lanes.length - 1]
    const s = 5 + random() * Math.max(1, right.len - 10)
    if (visible(right.ax + right.dx * s, right.az + right.dz * s)) continue
    if (peds.spawnBike({lane: right, s})) {
      spawnedBikes++
      return true
    }
  }
  return false
}
for (let i = 0; i < BIKES; i++) spawnRider()

// ---- run -----------------------------------------------------------------------------------------
const overlapPairs = new Set()
const counts = {pedPed: 0, pedBike: 0, bikeBike: 0, agentVehicle: 0}
const vehicleDetail = {ped: 0, bike: 0}
/** Vehicles whose pose has no heading yet (vehicle core): excluded from the contact check, listed. */
const zeroHeading = new Set()
const dataPairs = new Set()
const insideVehicle = (v, x, z, pad) => {
  const rx = x - v.x,
    rz = z - v.z
  return (
    Math.abs(rx * v.hx + rz * v.hz) < v.length / 2 - 0.2 + pad &&
    Math.abs(-rx * v.hz + rz * v.hx) < v.width / 2 - 0.1 + pad
  )
}
const steps = Math.round((MINUTES * 60) / DT)
const pedMs = []
const carMs = []
let time = startTime
let maxPeds = 0,
  maxBikes = 0
for (let i = 0; i < steps; i++) {
  time += DT
  let t0 = performance.now()
  peds.step(DT, {time, vehicles: cars.vehicles})
  pedMs.push(performance.now() - t0)
  const input = peds.vehicleInputs()
  t0 = performance.now()
  cars.step(DT, {time, peds: input.peds, obstacles: input.obstacles})
  carMs.push(performance.now() - t0)
  for (const e of [...peds.drainEvents(), ...cars.drainEvents()])
    if (process.env.DEBUG_OVERLAP && e.type === 'violation') {
      const v = e.vehicle != null ? cars.vehicles.find(x => x.id === e.vehicle) : null
      const p = e.ped != null ? peds.peds.find(x => x.id === e.ped) : null
      console.error(
        'violation',
        e.kind,
        JSON.stringify({
          x: e.x.toFixed(1),
          z: e.z.toFixed(1),
          car: v && {
            edge: v.edge.type === 'lane' ? v.edge.id : v.edge.move,
            s: v.s.toFixed(1),
            intent: v.intent,
            v: v.v.toFixed(1),
            a: v.a.toFixed(1),
          },
          d: p && Math.hypot(p.x - e.x, p.z - e.z).toFixed(2),
          pv: p && [p.vx.toFixed(2), p.vz.toFixed(2), p.lat.toFixed(2)],
          ped: p && {
            seg: p.seg,
            state: p.state,
            s: p.s.toFixed(1),
            kinds: p.path.map(g => `${g.kind}:${g.len.toFixed(1)}`).join(' '),
          },
        }),
      )
    }
  // Recycle arrivals: walkers start a new walk at their junction, riders respawn out of view.
  for (const p of peds.peds.filter(p => p.done)) {
    const home = pedHome.get(p)
    pedHome.delete(p)
    peds.remove(p)
    spawnWalker(home)
  }
  for (const b of peds.bikes.filter(b => b.done)) {
    peds.remove(b)
    spawnRider()
  }
  maxPeds = Math.max(maxPeds, peds.peds.length)
  maxBikes = Math.max(maxBikes, peds.bikes.length)
  if (i % 4 === 0) {
    const agents = [...peds.peds, ...peds.bikes].filter(a => !a.done && visible(a.x, a.z))
    const grid = new Map()
    for (const a of agents) {
      const key = Math.floor(a.x / 4) * 100003 + Math.floor(a.z / 4)
      for (let gx = -1; gx <= 1; gx++)
        for (let gz = -1; gz <= 1; gz++)
          for (const o of grid.get(key + gx * 100003 + gz) ?? []) {
            if (Math.hypot(a.x - o.x, a.z - o.z) >= a.r + o.r - 0.05) continue
            const pair = `${Math.min(a.id, o.id)}:${Math.max(a.id, o.id)}`
            if (overlapPairs.has(pair)) continue
            overlapPairs.add(pair)
            const kind = a.kind === o.kind ? (a.kind === 'ped' ? 'pedPed' : 'bikeBike') : 'pedBike'
            counts[kind]++
            if (process.env.DEBUG_OVERLAP)
              console.error(
                'overlap',
                kind,
                a.id,
                a.state,
                a.edge?.type ?? a.path?.[a.seg]?.kind,
                o.id,
                o.state,
                o.edge?.type ?? o.path?.[o.seg]?.kind,
              )
          }
      let cell = grid.get(key)
      if (!cell) {
        cell = []
        grid.set(key, cell)
      }
      cell.push(a)
    }
    for (const v of cars.vehicles) {
      if (!visible(v.x, v.z)) continue
      if (!v.hx && !v.hz) {
        zeroHeading.add(v.id)
        continue
      }
      for (const a of agents) {
        if (Math.abs(a.x - v.x) > 6 || Math.abs(a.z - v.z) > 6) continue
        if (!insideVehicle(v, a.x, a.z, a.kind === 'bike' ? 0 : 0.1)) continue
        // Ramps over / under the street are not contacts.
        if (v.y != null && v.edge?.type === 'lane' && v.edge.gradeSeparated) continue
        // Rider on a lane the world pack draws on top of the vehicle's lane (e.g. service road 33151 beside
        // 11736): a data problem, listed apart (see docs/traffic-vehicles.md 已知数据问题).
        if (a.kind === 'bike' && a.edge.type === 'lane' && v.edge.type === 'lane' && a.edge.link !== v.edge.link) {
          const L = v.edge
          const off = Math.abs((a.x - L.ax) * -L.dz + (a.z - L.az) * L.dx)
          if (off < L.width / 2 + 0.3) {
            dataPairs.add([a.edge.id, L.id].sort().join('/'))
            continue
          }
        }
        const pair = `v${v.id}:${a.id}`
        if (overlapPairs.has(pair)) continue
        overlapPairs.add(pair)
        counts.agentVehicle++
        vehicleDetail[a.kind]++
        if (process.env.DEBUG_OVERLAP)
          console.error(
            'vehicle',
            a.kind,
            a.id,
            a.state,
            a.kind === 'bike' ? `${a.edge.type}${a.edge.move ?? ''}` : a.path[a.seg].kind,
            'car',
            v.id,
            v.intent,
            v.edge.type === 'conn' ? v.edge.move : 'lane',
            v.v.toFixed(1),
            JSON.stringify({
              aEdge: a.kind === 'bike' ? (a.edge.id ?? `${a.edge.from?.id}>${a.edge.to?.id}`) : null,
              aLat: a.lat?.toFixed(2),
              aH: [a.hx.toFixed(2), a.hz.toFixed(2)],
              vEdge: v.edge.type === 'lane' ? v.edge.id : `${v.edge.from.id}>${v.edge.to.id}`,
              vLat: v.lateral.toFixed(2),
              vH: [v.hx.toFixed(2), v.hz.toFixed(2)],
              d: Math.hypot(a.x - v.x, a.z - v.z).toFixed(2),
              lc: v.lc?.stage,
            }),
          )
      }
    }
  }
}
if (process.env.DEBUG_STUCK) {
  const ex = peds.peds.filter(p => p.stuck > 10).slice(0, 12)
  for (const p of ex) {
    const g = p.path[p.seg]
    const nb = [...peds.peds, ...peds.bikes].filter(o => o !== p && Math.hypot(o.x - p.x, o.z - p.z) < 2)
    const cv = cars.vehicles.filter(v => Math.hypot(v.x - p.x, v.z - p.z) < 5)
    console.error(
      'stuck',
      p.id,
      p.stuck.toFixed(0),
      `${g.kind} seg ${p.seg}/${p.path.length} s=${p.s.toFixed(1)}/${g.len.toFixed(1)} lat=${p.lat.toFixed(2)} w=${g.width}`,
      'nb',
      nb
        .map(
          o =>
            `${o.kind}${o.id}:${o.state}:${Math.hypot(o.x - p.x, o.z - p.z).toFixed(2)}:${(o.hx * p.hx + o.hz * p.hz).toFixed(1)}`,
        )
        .join(' '),
      'by',
      p.blockedBy &&
        `${p.blockedBy.kind ?? 'car'}${p.blockedBy.id}:${p.blockedBy.state ?? p.blockedBy.intent}:${Math.hypot(p.blockedBy.x - p.x, p.blockedBy.z - p.z).toFixed(2)} ahead=${((p.blockedBy.x - p.x) * p.hx + (p.blockedBy.z - p.z) * p.hz).toFixed(2)} v=${p.v.toFixed(2)}`,
      'cars',
      cv.map(v => `${v.id}:${v.intent}:${Math.hypot(v.x - p.x, v.z - p.z).toFixed(1)}`).join(' '),
    )
  }
  const zh = cars.vehicles.filter(v => !v.hx && !v.hz).slice(0, 5)
  for (const v of zh)
    console.error(
      'zeroHeading',
      v.id,
      v.edge.type,
      v.edge.type === 'lane' ? v.edge.id : v.edge.move,
      'len',
      v.edge.len.toFixed(2),
      's',
      v.s.toFixed(2),
      v.intent,
      v.v.toFixed(1),
    )
}
const pct = (list, q) => {
  const sorted = [...list].sort((a, b) => a - b)
  return +sorted[Math.floor(sorted.length * q)].toFixed(3)
}
const mean = list => +(list.reduce((a, b) => a + b, 0) / list.length).toFixed(3)
const result = {
  world,
  minutes: MINUTES,
  crossings: crossings.length,
  signalJunctions: byJunction.size,
  spawned: {walkers: spawnedPeds, hasty: hastySpawned, riders: spawnedBikes, vehicles: spawnedCars},
  alive: {walkersMax: maxPeds, ridersMax: maxBikes},
  walkers: {
    crossings: peds.stats.crossings,
    redWalk: peds.stats.redWalk,
    hurried: peds.stats.hurried,
    jaywalks: peds.stats.jaywalks,
    kerbWaits: peds.stats.kerbWaits,
    narrowWaits: peds.stats.narrowWaits,
    stuckOutOfView: peds.stats.stuckOut,
  },
  riders: {
    redRun: peds.stats.bikeRedRun,
    twoStageLefts: peds.stats.bikeTwoStage,
    rightOnRed: peds.stats.bikeRightOnRed,
    contraflow: peds.stats.contraflow,
  },
  vehicles: {redRun: cars.stats.redRun, stopLine: cars.stats.stopLine, crosswalk: cars.stats.crosswalk},
  inView: {
    overlaps: counts,
    withVehicle: vehicleDetail,
    zeroHeadingVehicles: zeroHeading.size,
    dataLaneOverlaps: [...dataPairs],
  },
  tickMs: {
    pedMean: mean(pedMs),
    pedP95: pct(pedMs, 0.95),
    perAgentUs: +((mean(pedMs) * 1000) / Math.max(1, maxPeds + maxBikes)).toFixed(2),
    vehicleMean: mean(carMs),
    vehicleP95: pct(carMs, 0.95),
  },
}
console.log(JSON.stringify(result, null, args.includes('--json') ? 0 : 2))
const ok =
  !result.walkers.redWalk &&
  !result.riders.redRun &&
  !counts.pedPed &&
  !counts.pedBike &&
  !counts.bikeBike &&
  !counts.agentVehicle
if (!ok) process.exitCode = 1
