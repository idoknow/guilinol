// Server-hosted riders (rt): e-bikes and bicycles on the roads around the players, driven by the rider part of
// the pedestrian core (pedestrians.mjs) in the same simulation as the walkers (city-peds.mjs), so riders and
// walkers keep out of each other and stop for one another at crosswalks. Riders take the cycle track beside a
// road where there is one, else the kerb side of the rightmost lane (bike-lanes.mjs); they obey the motor
// signals, turn left in two stages, and only a few ride against the flow — on a cycle track, never in a
// motor lane. Nobody rides a motorway. city.mjs sends them in the same frames as cars and walkers.
// Pure JS: no DOM, no three.js. Reference: docs/traffic-pedestrians.md「服务端骑车人」.
import {markBikeLanes} from './bike-lanes.mjs'
import {HOUR_FACTOR} from './city-peds.mjs'
import {rng} from './vehicles.mjs'

export const CITY_BIKES = Object.freeze({
  /** The client shows rt riders within this distance of the camera (m). */
  showM: 190,
  /** A point farther than this from every observer is out of everyone's sight of riders. */
  viewM: 200,
  /** Riders are sent to a player within this distance. */
  interestM: 200,
  /** Spawned this far from the player they are for (a fresh player's roads fill from `freshMinM`)… */
  spawnMinM: 205,
  spawnMaxM: 260,
  freshMinM: 30,
  /** …and kept while some player is within this distance. */
  keepM: 320,
  /** Riders wanted per km of rideable road (one direction) within `spawnMaxM` of a player, at most this many
   * per player. */
  perKm: 12,
  perPlayer: 40,
  /** City-wide ceiling (the live one follows the tick cost, see city.mjs). */
  cap: 600,
  capFloor: 40,
  spawnPerTick: 6,
  /** Road classes riders start on (they may turn into any road but a banned one). */
  classes: Object.freeze(['trunk', 'primary', 'secondary', 'tertiary', 'unclassified', 'residential']),
  /** Shortest road a rider starts on (m). */
  minRoad: 25,
  cell: 64,
  /** Riders beyond `interestM + lodMarginM` of every player step every `lodEvery` ticks. */
  lodMarginM: 20,
  lodEvery: 4,
  recycleEvery: 5,
})

/** Riders' wire ids start here (walkers' at 0x40000000, vehicles' far below). */
export const BIKE_ID_BASE = 0x60000000

const cellKey = (i, j) => `${i},${j}`

/**
 * @param graph   road graph (lanes, including the 'nonmotor' cycle tracks)
 * @param options `{net, sim (the walkers' createPedSim, built with `net`), seed, tuning}`
 */
export function createCityBikes(graph, options = {}) {
  const C = {...CITY_BIKES, ...(options.tuning ?? {})}
  const net = options.net
  const sim = options.sim
  const random = rng(options.seed ?? 1171)
  const marked = markBikeLanes(graph, net)

  // Rideable roads by spawn cell: [lane, s0, s1] pieces of rightmost lanes, and the metres per cell.
  const classes = new Set(C.classes)
  const cells = new Map()
  const cellLength = new Map()
  for (const link of net.links ?? []) {
    if (link.noBikes) continue
    const lane = link.lanes[link.lanes.length - 1]
    if (!lane || lane.internal || !classes.has(lane.cls) || lane.len < C.minRoad) continue
    const steps = Math.ceil(lane.len / (C.cell / 2))
    for (let i = 0; i < steps; i++) {
      const s0 = (lane.len * i) / steps,
        s1 = (lane.len * (i + 1)) / steps
      const m = (s0 + s1) / 2
      const k = cellKey(Math.floor((lane.ax + lane.dx * m) / C.cell), Math.floor((lane.az + lane.dz * m) / C.cell))
      let list = cells.get(k)
      if (!list) {
        list = []
        cells.set(k, list)
      }
      list.push([lane, s0, s1])
      cellLength.set(k, (cellLength.get(k) ?? 0) + (s1 - s0))
    }
  }
  let roadLength = 0
  for (const len of cellLength.values()) roadLength += len

  let liveCap = C.cap
  const counters = {spawned: 0, despawned: 0, contra: 0, onTrack: 0}

  function trySpawnNear(player, hidden) {
    const r = Math.ceil(C.spawnMaxM / C.cell)
    const cx = Math.floor(player.x / C.cell),
      cz = Math.floor(player.z / C.cell)
    const min = player.fresh ? C.freshMinM : C.spawnMinM
    for (let attempt = 0; attempt < 10; attempt++) {
      const list = cells.get(
        cellKey(cx + Math.floor(random() * (2 * r + 1)) - r, cz + Math.floor(random() * (2 * r + 1)) - r),
      )
      if (!list) continue
      const [lane, s0, s1] = list[Math.floor(random() * list.length)]
      const s = s0 + random() * (s1 - s0)
      const x = lane.ax + lane.dx * s,
        z = lane.az + lane.dz * s
      const d = Math.hypot(x - player.x, z - player.z)
      if (d < min || d > C.spawnMaxM || !hidden(x, z)) continue
      const b = sim.spawnBike({lane, s})
      if (!b) continue
      if (!hidden(b.x, b.z)) {
        sim.remove(b)
        continue
      }
      b.wireId = (BIKE_ID_BASE + b.id) >>> 0
      counters.spawned++
      if (b.contra) counters.contra++
      if (lane.bikeLane) counters.onTrack++
      return b
    }
    return null
  }

  function countNear(map, x, z, r) {
    const n = Math.ceil(r / C.cell)
    const cx = Math.floor(x / C.cell),
      cz = Math.floor(z / C.cell)
    let sum = 0
    for (let i = -n; i <= n; i++)
      for (let j = -n; j <= n; j++) {
        const mx = (cx + i + 0.5) * C.cell - x,
          mz = (cz + j + 0.5) * C.cell - z
        if (mx * mx + mz * mz <= r * r) sum += map.get(cellKey(cx + i, cz + j)) ?? 0
      }
    return sum
  }

  /** Spawn and recycle around the players (same arguments as city-peds.mjs `manage`). */
  function manage({players, nearestPlayer2, hidden, hour, tick}) {
    const keep2 = C.keepM * C.keepM
    const lod2 = (C.interestM + C.lodMarginM) ** 2
    const byCell = new Map()
    for (const b of sim.bikes.slice()) {
      const due = (tick + b.id) % C.recycleEvery === 0
      if (b.done || (due && nearestPlayer2(b.x, b.z) >= keep2 && hidden(b.x, b.z))) {
        sim.remove(b)
        counters.despawned++
        continue
      }
      if (due) b.far = nearestPlayer2(b.x, b.z) >= lod2
      b.lodSkip = Boolean(b.far) && (tick + b.id) % C.lodEvery !== 0
      b.lodScale = b.far ? C.lodEvery : 1
      const k = cellKey(Math.floor(b.x / C.cell), Math.floor(b.z / C.cell))
      byCell.set(k, (byCell.get(k) ?? 0) + 1)
    }
    if (sim.bikes.length > liveCap * 1.05) {
      const far = sim.bikes
        .filter(b => hidden(b.x, b.z))
        .map(b => [nearestPlayer2(b.x, b.z), b])
        .sort((a, b) => b[0] - a[0])
      for (const [, b] of far.slice(0, Math.min(10, sim.bikes.length - liveCap))) {
        sim.remove(b)
        counters.despawned++
      }
    }
    const factor = HOUR_FACTOR[Math.floor(hour) % 24] ?? 0.8
    const list = players.filter(p => p.wants)
    if (!list.length) return
    let budget = C.spawnPerTick
    const start = tick % list.length
    for (let i = 0; i < list.length && budget > 0 && sim.bikes.length < liveCap; i++) {
      const player = list[(start + i) % list.length]
      if (
        !player.roads ||
        tick - player.roads.tick > 30 ||
        Math.hypot(player.x - player.roads.x, player.z - player.roads.z) > 30
      )
        player.roads = {tick, x: player.x, z: player.z, len: countNear(cellLength, player.x, player.z, C.spawnMaxM)}
      const target = Math.round(Math.min(C.perPlayer, (player.roads.len / 1000) * C.perKm) * factor)
      let missing = target - countNear(byCell, player.x, player.z, C.spawnMaxM)
      while (missing-- > 0 && budget-- > 0) if (!trySpawnNear(player, hidden)) break
    }
  }

  /** Riders as obstacles for the vehicle core (the walkers' part comes from city-peds.mjs). */
  function obstacles() {
    const out = []
    for (const b of sim.bikes)
      if (!b.done)
        out.push({x: b.x, z: b.z, r: b.r, half: 0.9, hx: b.hx, hz: b.hz, v: b.v, inBox: b.edge.type !== 'lane'})
    return out
  }

  function entityOf(b) {
    return {
      id: b.wireId,
      x: b.x,
      z: b.z,
      yaw: Math.atan2(b.hz, b.hx),
      v: b.v,
      indicator: 'none',
      brake: b.state === 'wait',
      conn: b.edge.type !== 'lane',
      lane: 0,
      kind: 'scooter',
      length: 1.8,
      width: 0.7,
      ped: true,
    }
  }

  /** Admin snapshot of one rider. */
  function inspect(b) {
    const r2 = n => Math.round(n * 100) / 100
    const lane = b.edge.type === 'lane' ? b.edge : null
    return {
      id: b.wireId,
      kind: 'scooter',
      x: r2(b.x),
      z: r2(b.z),
      v: r2(b.v),
      want: r2(b.want),
      state: b.state,
      on: b.edge.type,
      street: lane?.street ?? null,
      cycleTrack: Boolean(lane?.link.lanes[lane.link.lanes.length - 1].bikeLane),
      contra: b.contra,
      line: r2(b.lat),
      lod: Boolean(b.far),
    }
  }

  return {
    config: C,
    counters,
    cycleTracks: marked,
    roadKm: Math.round(roadLength / 100) / 10,
    get bikes() {
      return sim.bikes
    },
    get cap() {
      return liveCap
    },
    set cap(value) {
      liveCap = Math.max(C.capFloor, Math.min(C.cap, Math.round(value)))
    },
    manage,
    obstacles,
    entityOf,
    inspect,
  }
}
