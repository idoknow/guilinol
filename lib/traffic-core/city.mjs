// IDOK-1164 — server-authoritative city traffic: one vehicle core for the whole city, driven around
// the players, with per-player interest management and the binary wire format (wire.mjs).
//
// The host (rt) feeds player positions and steps it at 10 Hz; the browser runs the same vehicle core
// offline (web/src/traffic/core-cars.ts) and shows these entities when online (rt-cars.ts).
// Pedestrians wander the sidewalks around the players (city-peds.mjs, shown by rt-peds.ts) unless
// `options.peds === false`; riders (e-bikes, bicycles) ride the roads around them in the same simulation
// (city-bikes.mjs) unless `options.bikes === false`.
// Pure JS: no DOM, no three.js, no rt internals. Reference: docs/traffic-rt.md.
import {createCityBikes} from './city-bikes.mjs'
import {createCityPeds} from './city-peds.mjs'
import {createSignalPlan, worldHour} from './signals.mjs'
import {createTaxiLayer} from './taxi.mjs'
import {buildNetwork, createVehicleSim, rng} from './vehicles.mjs'
import {createViewState, encodeFrame, resetView} from './wire.mjs'

export const CITY_TRAFFIC = Object.freeze({
  tickHz: 10,
  cell: 512,
  /** A point farther than this from every observing player is out of everyone's view (client draws ≤ 200 m). */
  viewM: 230,
  /** Vehicles are spawned this far from the player they are for… */
  spawnMinM: 240,
  spawnMaxM: 340,
  /** …and kept while some player is within this distance (always out of view when removed). */
  keepM: 380,
  /** Interest radius: what each player is sent. */
  interestM: 220,
  /** Vehicles wanted within `spawnMaxM` of a lone player at rush hour. */
  perPlayer: 60,
  /** City-wide vehicle ceiling; per-player density scales down when the demand exceeds it. */
  cap: 900,
  /** Adaptive cap: the live ceiling (cars and walkers) keeps the rolling median tick at this cost (ms);
   * on a quiet CPU a 7.5 ms median comes with a p95 of about 10–13 ms (budget 15 ms). */
  tickMedianMs: 7.5,
  capFloor: 250,
  /** Spawns per tick (whole city). */
  spawnPerTick: 24,
  /** Players whose session (or last jump) is younger than this have not drawn anything yet: they do not
   * block spawns, and their own street fills right away. */
  freshMs: 3000,
  /** A player who moved farther than this in one tick jumped (teleport, reset): fresh again (m). */
  jumpM: 80,
  /** Reduced-rate stepping for vehicles beyond `interestM + lodMarginM` of every player. */
  lod: true,
  lodMarginM: 30,
  lodEvery: 4,
})

/** Share of `perPlayer` by world hour (0–23). */
const HOUR_FACTOR = [
  0.3, 0.25, 0.22, 0.22, 0.25, 0.35, 0.6, 0.9, 1, 0.95, 0.85, 0.85, 0.9, 0.85, 0.85, 0.85, 0.9, 1, 1, 0.9, 0.75, 0.65,
  0.55, 0.4,
]

const cellOf = v => Math.floor(v / CITY_TRAFFIC.cell)
const cellKey = (cx, cz) => (cx + 32768) * 65536 + (cz + 32768)

function fnv(text) {
  let h = 0x811c9dc5
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619) >>> 0
  return h
}

/** Percentile of a numeric list (copy-sorted). */
function percentile(values, p) {
  if (!values.length) return 0
  const sorted = Float64Array.from(values).sort()
  return sorted[Math.min(sorted.length - 1, Math.floor((sorted.length - 1) * p + 0.5))]
}

/**
 * @param graph  world `roads/graph.json.gz` content (`nodes`, `lanes`, `junctions`, `signals`)
 * @param options `{seed, now, ...CITY_TRAFFIC overrides}`
 */
export function createCityTraffic(graph, options = {}) {
  const C = {...CITY_TRAFFIC, ...options}
  const now = options.now ?? (() => Date.now())
  const built = performance.now()
  const net =
    graph.net ??
    buildNetwork({
      nodes: graph.nodes,
      lanes: graph.lanes.filter(lane => lane.kind === 'motor'),
      junctions: graph.junctions ?? [],
    })
  const buildMs = performance.now() - built
  const plans = createSignalPlan(graph.signals ?? [])
  const network = fnv(`${net.lanes.size}:${net.conns.length}:${net.junctions.length}:${plans.size}`)
  const random = rng(options.seed ?? 1164)
  const observers = []
  const obstacles = []
  /** Players' bodies for the walkers ({x, z, hx, hz, v, length, width}), rebuilt with the obstacles. */
  const bodies = []

  /** Is (x, z) out of every observing player's view? */
  function hidden(x, z) {
    const r2 = C.viewM * C.viewM
    const cx = cellOf(x),
      cz = cellOf(z)
    for (let i = -1; i <= 1; i++)
      for (let j = -1; j <= 1; j++) {
        const list = observerCells.get(cellKey(cx + i, cz + j))
        if (list) for (const p of list) if ((p.x - x) ** 2 + (p.z - z) ** 2 < r2) return false
      }
    return true
  }
  const observerCells = new Map()

  const sim = createVehicleSim(net, {
    seed: options.seed ?? 1164,
    signalColor: (node, lane, t) => plans.color(node, lane, t),
    nightFlash: (node, t) => {
      const spec = plans.spec(node)
      const hour = worldHour(t)
      return Boolean(spec?.nightFlash) && hour >= 0 && hour < 6
    },
    visible: (x, z) => !hidden(x, z),
    // Server cars live near players only: a forward walk of 400–1200 m with random legal turns is
    // enough and avoids a city-wide A* per spawn (the browser core keeps A→B trips).
    pickDestination: options.pickDestination ?? (() => null),
  })
  // NPC taxis (IDOK-1165): a share of spawned cars cruise empty / pull over for fares / drive occupied.
  const taxis = createTaxiLayer(sim, rng((options.seed ?? 1164) + 1165))

  /** Is (x, z) within `r` of some observing player? */
  function seen(x, z, r) {
    const r2 = r * r
    const cx = cellOf(x),
      cz = cellOf(z)
    for (let i = -1; i <= 1; i++)
      for (let j = -1; j <= 1; j++) {
        const list = observerCells.get(cellKey(cx + i, cz + j))
        if (list) for (const p of list) if ((p.x - x) ** 2 + (p.z - z) ** 2 < r2) return true
      }
    return false
  }
  const pedsBuilt = performance.now()
  const peds =
    options.peds === false
      ? null
      : createCityPeds(graph, {
          net,
          plans,
          seed: (options.seed ?? 1164) + 6,
          seen,
          tuning: options.pedTuning,
        })
  const pedBuildMs = performance.now() - pedsBuilt
  const pedHidden = (x, z) => !seen(x, z, peds.config.viewM)
  const bikesBuilt = performance.now()
  const bikes =
    peds && options.bikes !== false
      ? createCityBikes(graph, {net, sim: peds.sim, seed: (options.seed ?? 1164) + 7, tuning: options.bikeTuning})
      : null
  const bikeBuildMs = performance.now() - bikesBuilt
  const bikeHidden = (x, z) => !seen(x, z, bikes.config.viewM)

  // Spawnable lanes per 512 m cell (lane midpoint), with their total length.
  const cellLanes = new Map()
  for (const lane of net.lanes.values()) {
    if (lane.internal || !lane.link || lane.len < 14) continue
    const key = cellKey(cellOf(lane.ax + (lane.dx * lane.len) / 2), cellOf(lane.az + (lane.dz * lane.len) / 2))
    let entry = cellLanes.get(key)
    if (!entry) {
      entry = {lanes: [], length: 0}
      cellLanes.set(key, entry)
    }
    entry.lanes.push(lane)
    entry.length += lane.len
  }

  const players = new Map() // id → {id, x, z, observer, joinedAt, view}
  const timing = {ticks: [], encode: [], totals: [], last: 0}
  const counters = {
    spawned: 0,
    despawned: 0,
    deadlockRemoved: 0,
    trimmed: 0,
    ticks: 0,
  }
  const deadlocks = []
  const violations = []
  let scale = 1
  let lastDemand = 0
  let liveCap = C.cap
  let time = now()

  /**
   * Players this tick: `{id, x, z, fresh?, ground?, obstacle?}`. `fresh` players (session < 3 s) do
   * not block spawns; `ground` players (on foot / in a vehicle, not flying) are obstacles.
   */
  function setPlayers(list) {
    const seen = new Set()
    observers.length = 0
    obstacles.length = 0
    bodies.length = 0
    for (const raw of list) {
      if (!Number.isFinite(raw.x) || !Number.isFinite(raw.z)) continue
      seen.add(raw.id)
      let p = players.get(raw.id)
      if (!p) {
        p = {
          id: raw.id,
          x: raw.x,
          z: raw.z,
          joinedAt: now(),
          view: createViewState(),
        }
        players.set(raw.id, p)
      }
      // A jump (teleport, reset, arrival) lands where nothing is drawn yet: fresh again, like a new session.
      if ((raw.x - p.x) ** 2 + (raw.z - p.z) ** 2 > C.jumpM ** 2) p.joinedAt = now()
      p.x = raw.x
      p.z = raw.z
      p.fresh = Boolean(raw.fresh) || now() - p.joinedAt < C.freshMs
      p.wants = raw.wants !== false
      if (!p.fresh) observers.push(p)
      if (raw.ground !== false) {
        const o = raw.obstacle ?? {
          x: raw.x,
          z: raw.z,
          r: raw.radius ?? 0.5,
          half: raw.half,
          hx: raw.hx,
          hz: raw.hz,
        }
        obstacles.push(o)
        bodies.push({
          x: o.x,
          z: o.z,
          hx: o.hx ?? 1,
          hz: o.hz ?? 0,
          v: 0,
          length: (o.half ?? o.r) * 2,
          width: o.r * 2,
        })
      }
    }
    for (const id of players.keys()) if (!seen.has(id)) players.delete(id)
    indexPlayers()
  }

  // Players by 512 m cell, rebuilt each tick: distance queries up to one cell (≤ 512 m) look at 3×3 cells.
  const playerCells = new Map()
  function indexPlayers() {
    for (const list of playerCells.values()) list.length = 0
    for (const list of observerCells.values()) list.length = 0
    for (const p of observers) {
      const key = cellKey(cellOf(p.x), cellOf(p.z))
      let list = observerCells.get(key)
      if (!list) {
        list = []
        observerCells.set(key, list)
      }
      list.push(p)
    }
    for (const p of players.values()) {
      const key = cellKey(cellOf(p.x), cellOf(p.z))
      let list = playerCells.get(key)
      if (!list) {
        list = []
        playerCells.set(key, list)
      }
      list.push(p)
    }
  }
  /** Squared distance from (x, z) to the nearest player (Infinity beyond one cell). */
  function nearestPlayer2(x, z) {
    const cx = cellOf(x),
      cz = cellOf(z)
    let best = Infinity
    for (let i = -1; i <= 1; i++)
      for (let j = -1; j <= 1; j++) {
        const list = playerCells.get(cellKey(cx + i, cz + j))
        if (list) for (const p of list) best = Math.min(best, (p.x - x) ** 2 + (p.z - z) ** 2)
      }
    return best
  }

  /** Street cars (and taxis) the city manages; buses run on the same core but are not counted. */
  function carCount() {
    let n = 0
    for (const v of sim.vehicles) if (v.kind !== 'bus') n++
    return n
  }

  function nearCount(p, r2) {
    let n = 0
    const cx = cellOf(p.x),
      cz = cellOf(p.z)
    for (let i = -1; i <= 1; i++)
      for (let j = -1; j <= 1; j++)
        for (const v of buckets.get(cellKey(cx + i, cz + j)) ?? [])
          if (v.kind !== 'bus' && (v.x - p.x) ** 2 + (v.z - p.z) ** 2 < r2) n++
    return n
  }

  function trySpawnNear(p) {
    const cx = cellOf(p.x),
      cz = cellOf(p.z)
    for (let attempt = 0; attempt < 10; attempt++) {
      const entry = cellLanes.get(cellKey(cx + Math.floor(random() * 3) - 1, cz + Math.floor(random() * 3) - 1))
      if (!entry) continue
      const lane = entry.lanes[Math.floor(random() * entry.lanes.length)]
      const length = 4.2 + random() * 0.6
      const s = length + random() * Math.max(0, lane.len - length - 2)
      const x = lane.ax + lane.dx * s,
        z = lane.az + lane.dz * s
      const d2 = (x - p.x) ** 2 + (z - p.z) ** 2
      // A fresh player has drawn nothing yet: fill their street right away (others still must not see it).
      const min = p.fresh ? 25 : C.spawnMinM
      if (d2 < min * min || d2 > C.spawnMaxM ** 2 || !hidden(x, z)) continue
      // Close to a stop line a car starts from rest: it could not stop for a light it never saw.
      const nearLine = lane.stopS != null && lane.stopS - s < 45
      const v = sim.spawn({
        lane: lane.id,
        s,
        length,
        width: 1.8,
        ...(nearLine ? {v: 0} : {}),
      })
      if (v) {
        counters.spawned++
        taxis.consider(v)
        return v
      }
    }
    return null
  }

  function manage() {
    const keep2 = C.keepM * C.keepM
    // Despawn: nobody within keepM (so certainly out of view), or deadlock level 3 (core, out of view).
    // Buses belong to the bus fleet (lib/bus-fleet.mjs, IDOK-1165): never despawned or trimmed here.
    for (const v of sim.vehicles.slice()) {
      if (v.kind === 'bus') continue
      if (nearestPlayer2(v.x, v.z) >= keep2 && hidden(v.x, v.z)) {
        sim.remove(v)
        counters.despawned++
      }
    }
    // Over the live cap (the server got slower): retire the farthest cars nobody sees, a few a tick.
    const cars = carCount()
    if (cars > liveCap * 1.05) {
      const far = sim.vehicles
        .filter(v => v.kind !== 'bus' && hidden(v.x, v.z))
        .map(v => [nearestPlayer2(v.x, v.z), v])
        .sort((a, b) => b[0] - a[0])
      for (const [, v] of far.slice(0, Math.min(12, cars - liveCap))) {
        sim.remove(v)
        counters.despawned++
        counters.trimmed++
      }
    }
    // Demand: each player wants `perPlayer × hour` within spawnMaxM; the city cap scales it down.
    const hour = Math.floor(worldHour(time / 1000)) % 24
    const want = C.perPlayer * (HOUR_FACTOR[hour] ?? 0.8)
    const list = [...players.values()].filter(p => p.wants)
    lastDemand = want * list.length
    scale = lastDemand > 0 ? Math.min(1, liveCap / lastDemand) : 1
    const target = Math.max(4, Math.round(want * scale))
    let budget = C.spawnPerTick
    const r2 = C.spawnMaxM * C.spawnMaxM
    // Rotate the start so no player is always served last.
    const start = list.length ? counters.ticks % list.length : 0
    for (let i = 0; i < list.length && budget > 0 && carCount() < liveCap; i++) {
      const p = list[(start + i) % list.length]
      let missing = target - nearCount(p, r2)
      while (missing-- > 0 && budget-- > 0) if (!trySpawnNear(p)) break
    }
  }

  // Vehicles by 512 m cell, rebuilt each tick for interest queries and admin.
  const buckets = new Map()
  const pedBuckets = new Map()
  const bikeBuckets = new Map()
  function bucketise() {
    for (const [map, items] of [
      [buckets, sim.vehicles],
      [pedBuckets, peds?.peds ?? []],
      [bikeBuckets, bikes?.bikes ?? []],
    ]) {
      for (const list of map.values()) list.length = 0
      for (const v of items) {
        const key = cellKey(cellOf(v.x), cellOf(v.z))
        let list = map.get(key)
        if (!list) {
          list = []
          map.set(key, list)
        }
        list.push(v)
      }
    }
  }

  /** Advances the city by `dt` seconds; `at` = server / world time in ms. */
  function step(dt, at = now()) {
    const t0 = performance.now()
    time = at
    counters.ticks++
    indexPlayers()
    manage()
    // Level of detail: full rate only where someone could be sent the vehicle (interest radius + margin);
    // beyond, `lodEvery` × slower with a matching step (staggered by id). Nobody sees those cars.
    const lodR2 = (C.interestM + C.lodMarginM) ** 2
    const every = C.lod ? C.lodEvery : 1
    for (const v of sim.vehicles) {
      if (every === 1 || nearestPlayer2(v.x, v.z) < lodR2) {
        v.lodSkip = false
        v.lodScale = 1
      } else {
        v.lodSkip = (counters.ticks + v.id) % every !== 0
        v.lodScale = every
      }
    }
    taxis.step()
    if (peds) {
      peds.manage({
        players: [...players.values()],
        nearestPlayer2,
        hidden: pedHidden,
        hour: worldHour(at / 1000),
        tick: counters.ticks,
      })
      bikes?.manage({
        players: [...players.values()],
        nearestPlayer2,
        hidden: bikeHidden,
        hour: worldHour(at / 1000),
        tick: counters.ticks,
      })
      // Walkers and riders first (they see where the cars are), then the cars (yielding to walkers at crossings).
      peds.step(dt, {time: at / 1000, vehicles: sim.vehicles, bodies})
      const input = peds.vehicleInputs()
      const riders = bikes ? bikes.obstacles() : []
      sim.step(dt, {
        time: at / 1000,
        peds: input.peds,
        obstacles: input.obstacles.length || riders.length ? [...obstacles, ...input.obstacles, ...riders] : obstacles,
      })
    } else sim.step(dt, {time: at / 1000, peds: null, obstacles})
    peds?.sim.drainEvents()
    for (const e of sim.drainEvents()) {
      const row = {...e, at}
      if (e.type === 'deadlock') {
        deadlocks.push(row)
        if (deadlocks.length > 100) deadlocks.shift()
        if (e.level === 3) counters.deadlockRemoved++
      } else {
        violations.push(row)
        if (violations.length > 100) violations.shift()
      }
    }
    bucketise()
    timing.last = performance.now() - t0
    timing.ticks.push(timing.last)
    if (timing.ticks.length > 600) timing.ticks.shift()
    // Every 5 s: steer the live cap on the median tick cost (simulation + encoding). The median tracks
    // the work; p95 on a shared VM is dominated by host CPU noise, and chasing it only strips cars.
    if (counters.ticks % 50 === 0 && timing.ticks.length >= 50) {
      const p50 = percentile((timing.totals.length >= 50 ? timing.totals : timing.ticks).slice(-100), 0.5)
      if (p50 > C.tickMedianMs) {
        liveCap = Math.max(C.capFloor, Math.round(Math.min(liveCap, sim.vehicles.length) * 0.9))
        if (peds) peds.cap = Math.min(peds.cap, peds.peds.length) * 0.9
        // Riders give way harder: one costs about what a car near a player does, and a street without cars
        // looks emptier.
        if (bikes) bikes.cap = Math.min(bikes.cap, bikes.bikes.length) * 0.8
      } else if (p50 < C.tickMedianMs * 0.75) {
        liveCap = Math.min(C.cap, liveCap + 25)
        if (peds) peds.cap += 40
        if (bikes) bikes.cap += 15
      }
    }
  }

  function entityOf(v) {
    const conn = v.edge.type === 'conn'
    return {
      id: v.id,
      x: v.x,
      z: v.z,
      yaw: v.yaw,
      v: v.v,
      indicator: v.indicator,
      brake: v.brake,
      conn,
      lane: conn ? v.edge.from.id : v.edge.id,
      kind: v.kind,
      length: v.length,
      width: v.width,
    }
  }

  /** Entities within the interest radius of a point. */
  function around(x, z, r = C.interestM) {
    const out = []
    const cx = cellOf(x),
      cz = cellOf(z),
      r2 = r * r
    for (let i = -1; i <= 1; i++)
      for (let j = -1; j <= 1; j++)
        for (const v of buckets.get(cellKey(cx + i, cz + j)) ?? [])
          if (v.kind !== 'bus' && (v.x - x) ** 2 + (v.z - z) ** 2 <= r2) out.push(entityOf(v))
    if (peds) {
      const pr2 = peds.config.interestM ** 2
      for (let i = -1; i <= 1; i++)
        for (let j = -1; j <= 1; j++)
          for (const p of pedBuckets.get(cellKey(cx + i, cz + j)) ?? [])
            if ((p.x - x) ** 2 + (p.z - z) ** 2 <= pr2) out.push(peds.entityOf(p))
    }
    if (bikes) {
      const br2 = bikes.config.interestM ** 2
      for (let i = -1; i <= 1; i++)
        for (let j = -1; j <= 1; j++)
          for (const b of bikeBuckets.get(cellKey(cx + i, cz + j)) ?? [])
            if ((b.x - x) ** 2 + (b.z - z) ** 2 <= br2) out.push(bikes.entityOf(b))
    }
    return out
  }

  /** One frame per player that has something new: `[{id, frame: Uint8Array}]`. */
  function frames() {
    const t0 = performance.now()
    const out = []
    for (const p of players.values()) {
      if (!p.wants) continue
      p.ticks = (p.ticks ?? 0) + 1
      const originX = (cellOf(p.x) - 1) * C.cell,
        originZ = (cellOf(p.z) - 1) * C.cell
      const frame = encodeFrame(p.view, around(p.x, p.z), {
        time,
        originX,
        originZ,
        network,
        // At least one frame a second, so the client can tell rt traffic is alive.
        keepAlive: p.ticks % C.tickHz === 1,
        peds: Boolean(peds),
        bikes: Boolean(bikes),
      })
      if (frame) out.push({id: p.id, frame})
    }
    const encodeMs = performance.now() - t0
    timing.encode.push(encodeMs)
    if (timing.encode.length > 600) timing.encode.shift()
    // A traffic tick for the budget = simulation + encoding every player's frame.
    timing.totals.push(timing.last + encodeMs)
    if (timing.totals.length > 600) timing.totals.shift()
    return out
  }

  /** The host could not deliver a frame: the next one for this player is a full reset. */
  function dropped(id) {
    const p = players.get(id)
    if (p) resetView(p.view)
  }

  /** Admin view (运营面板 › 交通 › 车流). */
  function admin() {
    const regions = []
    for (const [key, list] of buckets) {
      if (!list.length) continue
      const cx = Math.floor(key / 65536) - 32768,
        cz = (key % 65536) - 32768
      let moving = 0,
        waiting = 0
      for (const v of list)
        if (v.v > 0.5) moving++
        else waiting++
      regions.push({
        cell: `${cx}_${cz}`,
        x: cx * C.cell,
        z: cz * C.cell,
        vehicles: list.length,
        moving,
        waiting,
        peds: pedBuckets.get(key)?.length ?? 0,
        bikes: bikeBuckets.get(key)?.length ?? 0,
      })
    }
    regions.sort((a, b) => b.vehicles - a.vehicles)
    // Queue length per signalised junction: stopped vehicles on its approach lanes.
    const queues = new Map()
    for (const v of sim.vehicles) {
      const lane = v.edge.type === 'lane' ? v.edge : null
      const J = lane?.junction
      if (!J || J.signal == null || v.v > 0.5) continue
      const row = queues.get(J.id) ?? {
        junction: J.id,
        signal: J.signal,
        x: Math.round(J.x),
        z: Math.round(J.z),
        queued: 0,
        lanes: new Map(),
      }
      row.queued++
      row.lanes.set(lane.id, (row.lanes.get(lane.id) ?? 0) + 1)
      queues.set(J.id, row)
    }
    const junctions = [...queues.values()]
      .map(row => ({
        ...row,
        longest: Math.max(...row.lanes.values()),
        lanes: row.lanes.size,
      }))
      .sort((a, b) => b.queued - a.queued)
    const bytes = [...players.values()].map(p => p.view.bytes)
    return {
      network,
      now: time,
      worldHour: Math.round(worldHour(time / 1000) * 100) / 100,
      players: players.size,
      observers: observers.length,
      vehicles: sim.vehicles.length,
      peds: peds?.peds.length ?? 0,
      pedestrians: peds
        ? {
            cap: peds.cap,
            sidewalkKm: Math.round(peds.network.length / 100) / 10,
            crossings: peds.network.crossings,
            buildMs: Math.round(pedBuildMs),
            counters: {...peds.counters},
            redWalk: peds.sim.stats.redWalk,
            stuckOut: peds.sim.stats.stuckOut,
          }
        : null,
      bikes: bikes?.bikes.length ?? 0,
      riders: bikes
        ? {
            cap: bikes.cap,
            roadKm: bikes.roadKm,
            cycleTrackRoads: bikes.cycleTracks.roads,
            cycleKm: bikes.cycleTracks.cycleKm,
            buildMs: Math.round(bikeBuildMs),
            counters: {...bikes.counters},
            redRun: peds.sim.stats.bikeRedRun,
            twoStage: peds.sim.stats.bikeTwoStage,
            rightOnRed: peds.sim.stats.bikeRightOnRed,
          }
        : null,
      scale: Math.round(scale * 100) / 100,
      demand: Math.round(lastDemand),
      cap: C.cap,
      liveCap,
      buildMs: Math.round(buildMs),
      tick: {
        lastMs: round2(timing.last),
        p50: round2(percentile(timing.totals.length ? timing.totals : timing.ticks, 0.5)),
        p95: round2(percentile(timing.totals.length ? timing.totals : timing.ticks, 0.95)),
        simP95: round2(percentile(timing.ticks, 0.95)),
        encodeP50: round2(percentile(timing.encode, 0.5)),
        encodeP95: round2(percentile(timing.encode, 0.95)),
        samples: timing.ticks.length,
      },
      counters: {...counters},
      violations: {
        redRun: sim.stats.redRun,
        stopLine: sim.stats.stopLine,
        crosswalk: sim.stats.crosswalk,
      },
      deadlock: {
        l2: sim.stats.deadlockL2,
        l3: sim.stats.deadlockL3,
        waitSec: Math.round(sim.stats.deadlockWait),
      },
      deadlocks: deadlocks.slice(-30).reverse().map(roundEvent),
      recentViolations: violations.slice(-30).reverse().map(roundEvent),
      sentBytes: bytes.reduce((a, b) => a + b, 0),
      regions: regions.slice(0, 60),
      junctions: junctions.slice(0, 60),
    }
  }

  /** State-machine snapshot of one vehicle or walker (admin lookup by its wire id). */
  function entity(id) {
    const walker = peds?.peds.find(p => p.wireId === id)
    if (walker) return peds.inspect(walker)
    const rider = bikes?.bikes.find(b => b.wireId === id)
    if (rider) return bikes.inspect(rider)
    const v = sim.vehicles.find(vehicle => vehicle.id === id)
    if (!v) return null
    const edge = v.edge
    return {
      id: v.id,
      kind: v.kind,
      x: round2(v.x),
      z: round2(v.z),
      yaw: round2(v.yaw),
      v: round2(v.v),
      a: round2(v.a),
      edge:
        edge.type === 'lane'
          ? {
              type: 'lane',
              id: edge.id,
              len: round2(edge.len),
              stopS: edge.stopS,
            }
          : {
              type: 'conn',
              from: edge.from.id,
              to: edge.to.id,
              move: edge.move,
              junction: edge.junction?.id ?? null,
            },
      s: round2(v.s),
      lateral: round2(v.lateral),
      intent: v.intent,
      waitKind: v.waitKind,
      stoppedFor: round2(v.stoppedFor),
      indicator: v.indicator,
      brake: v.brake,
      committed: Boolean(v.committed),
      yellowGo: Boolean(v.yellowGo),
      hold: Boolean(v.hold),
      laneChange: v.lc ? {from: v.lc.from?.id ?? null, progress: round2(v.lc.t ?? 0)} : null,
      route: v.route ? {links: v.route.length, at: v.routeAt, goal: v.goal?.index ?? null} : null,
      waitFor: typeof v.waitFor === 'object' && v.waitFor ? (v.waitFor.id ?? null) : null,
      pullOver: v.pullOver ? v.pullOver.stage : null,
    }
  }

  return {
    net,
    sim,
    taxis,
    peds,
    bikes,
    plans,
    network,
    get players() {
      return players
    },
    setPlayers,
    step,
    frames,
    dropped,
    around,
    admin,
    entity,
    hidden,
  }
}

const round2 = n => Math.round(n * 100) / 100
const roundEvent = e => ({
  ...e,
  x: Math.round(e.x),
  z: Math.round(e.z),
  wait: e.wait == null ? undefined : Math.round(e.wait),
})
