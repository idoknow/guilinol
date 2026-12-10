// Server-hosted pedestrians (rt): walkers wander the sidewalk network (sidewalks.mjs) around the players,
// driven by the shared pedestrian core (pedestrians.mjs: signals at crosswalks, yielding, no overlap). Each
// walker picks its own way at every node (mostly on, sometimes round a corner or over a crossing, back at a
// dead end, now and then changes its mind), its own pace, its own line on the sidewalk, and stops for a while
// now and then. city.mjs owns one of these next to the vehicle core and sends the walkers in the same frames.
// Pure JS: no DOM, no three.js. Reference: docs/traffic-pedestrians.md「服务端行人」.
import {roadTester} from './ped-network.mjs'
import {createPedSim} from './pedestrians.mjs'
import {SIDEWALKS, buildSidewalks, cellKey, walkSegment} from './sidewalks.mjs'
import {rng} from './vehicles.mjs'

export const CITY_PEDS = Object.freeze({
  /** The client shows rt walkers within this distance of the camera (m). */
  showM: 140,
  /** A point farther than this from every observer is out of everyone's sight of walkers. */
  viewM: 150,
  /** Walkers are sent to a player within this distance. */
  interestM: 145,
  /** Spawned this far from the player they are for (a fresh player's street fills from `freshMinM`)… */
  spawnMinM: 155,
  spawnMaxM: 210,
  freshMinM: 20,
  /** …and kept while some player is within this distance. */
  keepM: 250,
  /** Walkers wanted per metre of sidewalk within `spawnMaxM` of a player, and at most this many per player. */
  perMetre: 0.045,
  perPlayer: 100,
  /** City-wide ceiling (the live one follows the tick cost, see city.mjs). */
  cap: 1800,
  capFloor: 300,
  spawnPerTick: 30,
  /** Walkers beyond `interestM + lodMarginM` of every player (sent to nobody) step every `lodEvery` ticks. */
  lodMarginM: 20,
  lodEvery: 4,
  /** Recycling is checked every this many ticks (staggered by id). */
  recycleEvery: 5,
  /** Walkers only start on sidewalk pieces whose connected network is at least this long (no pacing). */
  minNetwork: 150,
  /** Path kept ahead of a walker (m) before it picks its next way. */
  lookahead: 25,
  /** Pace mix: [share, min, max] m/s. */
  paces: [
    [0.15, 0.8, 1.05],
    [0.75, 1.15, 1.45],
    [0.1, 1.5, 1.7],
  ],
  /** Mean seconds between stops, and a stop's length (s). */
  stopEvery: 70,
  stop: [3, 11],
  /** Mean seconds between changes of line on the sidewalk, and the line's range (m, + = right). */
  driftEvery: 18,
  drift: [-0.7, 0.9],
  /** Chance per way-pick to turn back on a whim, and to take a crossing that starts at the node. */
  turnBack: 0.04,
  takeCrossing: 0.45,
})

/** Walkers' wire ids start here (vehicle ids are a counter far below). */
export const PED_ID_BASE = 0x40000000

/** Share of walkers by world hour (0–23): quiet before dawn, busy late afternoon and evening. */
export const HOUR_FACTOR = [
  0.25, 0.15, 0.1, 0.08, 0.08, 0.12, 0.3, 0.55, 0.75, 0.8, 0.85, 0.9, 0.9, 0.85, 0.8, 0.85, 0.9, 1, 1, 1, 1, 0.9, 0.7,
  0.45,
]

/**
 * @param graph   road graph (lanes with npcWalks, junctions)
 * @param options `{net, plans, seed, seen(x, z, r): bool — inside some observer's sight within r,
 *                fresh(p) etc. via manage(...)}`
 */
export function createCityPeds(graph, options = {}) {
  const C = {...CITY_PEDS, ...(options.tuning ?? {})}
  const random = rng(options.seed ?? 1170)
  const onRoad = options.onRoad ?? (options.net ? roadTester(options.net) : null)
  const network = options.sidewalks ?? buildSidewalks(graph, {onRoad})
  const seen = options.seen ?? (() => false)
  const sim = createPedSim({
    net: options.net ?? null,
    plans: options.plans ?? null,
    visible: (x, z) => seen(x, z, C.viewM),
    // No per-move carriageway test: the baked sidewalks are checked against the tiles' sidewalk faces and a
    // walker's line stays within the sidewalk's measured clearance (sidewalks.mjs widthOf).
    seed: options.seed ?? 1170,
  })

  // Connected network length per node (walkers start only on networks worth walking).
  const reach = new Float64Array(network.nodes.length)
  {
    const comp = new Int32Array(network.nodes.length).fill(-1)
    const lengths = []
    for (const n of network.nodes) {
      if (comp[n.id] >= 0) continue
      const id = lengths.length
      let len = 0
      const stack = [n.id]
      comp[n.id] = id
      while (stack.length) {
        const i = stack.pop()
        for (const e of network.nodes[i].edges) {
          const E = network.edges[e]
          len += E.len / 2
          for (const j of [E.a, E.b])
            if (comp[j] < 0) {
              comp[j] = id
              stack.push(j)
            }
        }
      }
      lengths.push(len)
    }
    for (const n of network.nodes) reach[n.id] = lengths[comp[n.id]]
  }
  // Sidewalk metres per spawn cell.
  const cellLength = new Map()
  for (const [k, ids] of network.cells)
    cellLength.set(
      k,
      ids.reduce((sum, id) => sum + network.edges[id].len, 0),
    )

  let liveCap = C.cap
  const counters = {
    spawned: 0,
    despawned: 0,
    stops: 0,
    turnBacks: 0,
    crossings: 0,
  }

  function pace() {
    let r = random()
    for (const [share, lo, hi] of C.paces) {
      if (r < share) return lo + random() * (hi - lo)
      r -= share
    }
    return 1.3
  }

  /** Picks the next segment from the end node of `last` (the segment the walker will reach). */
  function nextSegment(last) {
    const node = network.nodes[last.to]
    const options = []
    let crossing = null
    for (const id of node.edges) {
      if (id === last.edge) continue
      const e = network.edges[id]
      const g = walkSegment(network, e, node.id)
      if (e.kind === 'cross') {
        crossing = g
        continue
      }
      // Mostly straight on; corners and side ways less often.
      const along = g.dx * last.dx + g.dz * last.dz
      options.push([g, 0.4 + 2 * Math.max(0, along)])
    }
    const back = () => {
      const e = network.edges[last.edge]
      counters.turnBacks++
      return walkSegment(network, e, node.id)
    }
    // A walker at a kerb node: the crossing is why it came here (no kerb dawdling back and forth).
    if (node.kerb && crossing) return crossing
    if (crossing && random() < C.takeCrossing) return crossing
    if (!options.length || random() < C.turnBack) return back()
    let total = 0
    for (const [, w] of options) total += w
    let r = random() * total
    for (const [g, w] of options) {
      r -= w
      if (r <= 0) return g
    }
    return options[options.length - 1][0]
  }

  /** Keeps `lookahead` metres of path in front of the walker; trims what lies behind. */
  function extend(p) {
    let ahead = p.path[p.seg].len - p.s
    for (let i = p.seg + 1; i < p.path.length; i++) ahead += p.path[i].len
    while (ahead < C.lookahead) {
      const g = nextSegment(p.path[p.path.length - 1])
      if (g.kind === 'cross') counters.crossings++
      p.path.push(g)
      ahead += g.len
    }
    if (p.seg > 6) {
      p.path.splice(0, p.seg - 2)
      p.seg = 2
    }
  }

  /** Stops, line changes and pace: what makes each walker its own. */
  function behave(p, dt) {
    const g = p.path[p.seg]
    if (p.stopFor > 0) {
      p.stopFor -= dt
      if (p.stopFor <= 0) p.want = p.pace
    } else if (g.kind === 'walk' && p.state === 'walk' && g.len - p.s > 5 && p.s > 2 && random() < dt / C.stopEvery) {
      p.stopFor = C.stop[0] + random() * (C.stop[1] - C.stop[0])
      p.want = 0
      counters.stops++
    }
    if (random() < dt / C.driftEvery) p.pref = C.drift[0] + random() * (C.drift[1] - C.drift[0])
  }

  /** Starts a walker at a random sidewalk point around player `player`; null when no spot qualifies. */
  function trySpawnNear(player, hidden) {
    const cell = SIDEWALKS.cell
    const r = Math.ceil(C.spawnMaxM / cell)
    const cx = Math.floor(player.x / cell),
      cz = Math.floor(player.z / cell)
    const min = player.fresh ? C.freshMinM : C.spawnMinM
    for (let attempt = 0; attempt < 12; attempt++) {
      const ids = network.cells.get(
        cellKey(cx + Math.floor(random() * (2 * r + 1)) - r, cz + Math.floor(random() * (2 * r + 1)) - r),
      )
      if (!ids) continue
      const e = network.edges[ids[Math.floor(random() * ids.length)]]
      if (reach[e.a] < C.minNetwork) continue
      const from = random() < 0.5 ? e.a : e.b
      const g = walkSegment(network, e, from)
      const s = random() * g.len
      const x = g.ax + g.dx * s,
        z = g.az + g.dz * s
      const d = Math.hypot(x - player.x, z - player.z)
      if (d < min || d > C.spawnMaxM || !hidden(x, z)) continue
      const speed = pace()
      const p = sim.spawnPed({
        path: [g],
        s,
        speed,
        lat: C.drift[0] + random() * (C.drift[1] - C.drift[0]),
      })
      if (!p) continue
      // Wire ids of walkers sit above the vehicles' (one id space per frame).
      p.wireId = (PED_ID_BASE + p.id) >>> 0
      p.pace = speed
      p.stopFor = 0
      p.pref = p.lat
      extend(p)
      counters.spawned++
      return p
    }
    return null
  }

  /** Sum of a per-cell map over the spawn cells whose centre is within `r` of (x, z). */
  function countNear(map, x, z, r) {
    const cell = SIDEWALKS.cell
    const n = Math.ceil(r / cell)
    const cx = Math.floor(x / cell),
      cz = Math.floor(z / cell)
    let sum = 0
    for (let i = -n; i <= n; i++)
      for (let j = -n; j <= n; j++) {
        const mx = (cx + i + 0.5) * cell - x,
          mz = (cz + j + 0.5) * cell - z
        if (mx * mx + mz * mz <= r * r) sum += map.get(cellKey(cx + i, cz + j)) ?? 0
      }
    return sum
  }
  /** Sidewalk metres within `r` of (x, z) (by whole spawn cells). */
  const sidewalkNear = (x, z, r) => countNear(cellLength, x, z, r)

  /**
   * Spawn and recycle around the players. `players` = [{x, z, fresh, wants}], `nearestPlayer2(x, z)`,
   * `hidden(x, z)` = out of every observer's sight of walkers, `hour` = world hour, `tick` = tick counter.
   */
  function manage({players, nearestPlayer2, hidden, hour, tick}) {
    const keep2 = C.keepM * C.keepM
    const lod2 = (C.interestM + C.lodMarginM) ** 2
    const cell = SIDEWALKS.cell
    const byCell = new Map()
    for (const p of sim.peds.slice()) {
      if (p.done || ((tick + p.id) % C.recycleEvery === 0 && nearestPlayer2(p.x, p.z) >= keep2 && hidden(p.x, p.z))) {
        sim.remove(p)
        counters.despawned++
        continue
      }
      // Level of detail, set here for the next step.
      if ((tick + p.id) % C.recycleEvery === 0) p.far = nearestPlayer2(p.x, p.z) >= lod2
      p.lodSkip = Boolean(p.far) && (tick + p.id) % C.lodEvery !== 0
      p.lodScale = p.far ? C.lodEvery : 1
      const k = cellKey(Math.floor(p.x / cell), Math.floor(p.z / cell))
      byCell.set(k, (byCell.get(k) ?? 0) + 1)
    }
    if (sim.peds.length > liveCap * 1.05) {
      const far = sim.peds
        .filter(p => hidden(p.x, p.z))
        .map(p => [nearestPlayer2(p.x, p.z), p])
        .sort((a, b) => b[0] - a[0])
      for (const [, p] of far.slice(0, Math.min(15, sim.peds.length - liveCap))) {
        sim.remove(p)
        counters.despawned++
      }
    }
    const factor = HOUR_FACTOR[Math.floor(hour) % 24] ?? 0.8
    const list = players.filter(p => p.wants)
    if (!list.length) return
    let budget = C.spawnPerTick
    const start = tick % list.length
    for (let i = 0; i < list.length && budget > 0 && sim.peds.length < liveCap; i++) {
      const player = list[(start + i) % list.length]
      // The sidewalk around a player is cached for a few seconds (it only changes as they move).
      if (
        !player.sidewalk ||
        tick - player.sidewalk.tick > 30 ||
        Math.hypot(player.x - player.sidewalk.x, player.z - player.sidewalk.z) > 30
      )
        player.sidewalk = {
          tick,
          x: player.x,
          z: player.z,
          len: sidewalkNear(player.x, player.z, C.spawnMaxM),
        }
      const target = Math.round(Math.min(C.perPlayer, player.sidewalk.len * C.perMetre) * factor)
      let missing = target - countNear(byCell, player.x, player.z, C.spawnMaxM)
      while (missing-- > 0 && budget-- > 0) if (!trySpawnNear(player, hidden)) break
    }
  }

  /**
   * Advances every walker. `vehicles` = the vehicle core's vehicles; `bodies` = other bodies to keep out of
   * (players on foot, their cars) as {x, z, hx, hz, v, length, width}.
   */
  function step(dt, {time, vehicles = [], bodies = []}) {
    for (const p of sim.peds) {
      if (p.lodSkip) continue
      extend(p)
      behave(p, dt * (p.lodScale ?? 1))
    }
    sim.step(dt, {
      time,
      vehicles: bodies.length ? [...vehicles, ...bodies] : vehicles,
    })
  }

  /**
   * What the vehicle core needs: only walkers at or on a crossing (the rest are on sidewalks, off every lane),
   * for crosswalk yielding and as obstacles.
   */
  function vehicleInputs() {
    const peds = []
    const obstacles = []
    for (const p of sim.peds) {
      if (p.done) continue
      const g = p.path[p.seg]
      const next = p.path[p.seg + 1]
      if (g.kind === 'walk' && !(next && next.kind !== 'walk' && g.len - p.s < 8)) continue
      peds.push(p)
      obstacles.push({x: p.x, z: p.z, r: 0.35})
    }
    return {peds, obstacles}
  }

  function entityOf(p) {
    return {
      id: p.wireId,
      x: p.x,
      z: p.z,
      yaw: Math.atan2(p.hz, p.hx),
      v: p.v,
      indicator: 'none',
      brake: p.state === 'wait' || p.stopFor > 0,
      conn: p.path[p.seg].kind !== 'walk',
      lane: 0,
      kind: 'person',
      length: 0.6,
      width: 0.6,
      ped: true,
    }
  }

  /** Admin snapshot of one walker. */
  function inspect(p) {
    const g = p.path[p.seg]
    const r2 = n => Math.round(n * 100) / 100
    return {
      id: p.wireId,
      kind: 'person',
      x: r2(p.x),
      z: r2(p.z),
      v: r2(p.v),
      state: p.stopFor > 0 ? 'stop' : p.state,
      on: g.kind,
      pace: r2(p.pace),
      line: r2(p.lat),
      wantLine: r2(p.pref),
      stopFor: r2(Math.max(0, p.stopFor)),
      ahead: p.path.slice(p.seg).map(s => s.kind),
      lod: Boolean(p.far),
    }
  }

  return {
    sim,
    network,
    inspect,
    counters,
    get peds() {
      return sim.peds
    },
    get cap() {
      return liveCap
    },
    set cap(value) {
      liveCap = Math.max(C.capFloor, Math.min(C.cap, Math.round(value)))
    },
    config: C,
    manage,
    step,
    vehicleInputs,
    entityOf,
  }
}
