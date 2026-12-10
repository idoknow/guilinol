// IDOK-1163 — pedestrian and non-motor (bike / e-bike) core. Rules table §4 (workspace doc "网上桂林 ·
// 通用交通 AI 规则表"; 条例 68、75). Pure JS like vehicles.mjs: no three.js / DOM, the browser, rt and node
// tests run this file. Inputs: routes (ped-network.mjs), the vehicle network (buildNetwork), signal programmes
// and the vehicles of the vehicle core; output: walker / rider poses and states.
//
// Walkers
//   - Follow a route of straight segments: sidewalk 'walk', crosswalk 'cross', mid-block 'jay'.
//   - Crosswalk gate at the kerb: pedestrian head green → go; red flash or red → wait (never step out);
//     no light (unsignalised, night) → go when no vehicle is committed. Walkers already on the crossing when
//     it turns red-flash or red finish at 1.6 m/s. Walking speed 1.2–1.5 m/s.
//   - Hasty walkers (≤ 3 %, routes built by jaywalkRoute: minor roads only) cross mid-block only when no
//     vehicle is within 50 m; vehicles see them as obstacles.
//   - Walkers keep right when meeting, follow when they can't overtake, wait at narrow segments (< 1.3 m)
//     while someone comes the other way, and never move into another walker, rider or vehicle (a move that
//     would bring two bodies closer than their radii is refused).
// Riders
//   - Ride the cycle track beside the road where there is one (the host marks it, bike-lanes.mjs: lane.bikeLat),
//     else the kerb side of the rightmost motor lane; never take a road marked `noBikes` (motorways). Obey the
//     motor signal of that lane (right turns may go on red, slowly, yielding), stop for crosswalk walkers,
//     follow riders and vehicles ahead.
//   - Left turn in two stages (条例 68): straight over the junction, then wait at the far corner for the
//     crossing road's straight green, then straight again.
//   - ≤ 2 % of the riders on a cycle track (lane.bikeLane) ride against its flow for one lane, never in a
//     motor lane, never through a junction, then turn round. Where there is no cycle track nobody rides
//     against the flow.

import {pedInPath, vehicleCommitted} from './conflicts.mjs'
import {polyPose, rng} from './network.mjs'

export const PED_RULES = Object.freeze({
  radius: 0.3,
  walk: [1.2, 1.5],
  hurry: 1.6,
  accel: 1.2,
  brake: 4,
  lateralSpeed: 0.6,
  look: 3.5,
  narrow: 1.3,
  jayShare: 0.03,
  jayClearM: 50,
  stuckOut: 30,
  bikeRadius: 0.45,
  /** Half the width of a rider across the handlebars: what must clear a car it rides alongside (m). */
  bikeHalfWidth: 0.35,
  bikeLength: 1.8,
  bike: [3.5, 5.5],
  bikeAccel: 1.2,
  bikeBrake: 3,
  /** Speed cap while riding off after a duty ticket (command "slow"), m/s. */
  bikeSlowMs: 3,
  bikeRightKmh: 10,
  contraShare: 0.02,
})

const R = PED_RULES
const CELL = 4

/**
 * Pedestrian + rider simulation.
 * Options: {net (buildNetwork, needed for riders), plans (createSignalPlan set) or pedColor(crossing, half,
 * timeSec) → 'green'|'redFlash'|'red'|'off'|null, signalColor(signalNode, laneId, timeSec) (same as the
 * vehicle core), visible(x, z), seed}
 */
export function createPedSim(options = {}) {
  const net = options.net ?? null
  const plans = options.plans ?? null
  const random = rng(options.seed ?? 11)
  const visible = options.visible ?? (() => false)
  /** Optional `(x, z) → bool`: point on the carriageway (ped-network.mjs roadTester, or the host's own test). */
  const onRoad = options.onRoad ?? null
  const signalColor = options.signalColor ?? (plans ? (node, lane, t) => plans.color(node, lane, t) : () => null)
  const peds = []
  const bikes = []
  const events = []
  const stats = {
    redWalk: 0,
    crossings: 0,
    hurried: 0,
    jaywalks: 0,
    kerbWaits: 0,
    narrowWaits: 0,
    refusedMoves: 0,
    giveWay: 0,
    stuckOut: 0,
    bikeRedRun: 0,
    bikeTwoStage: 0,
    bikeRightOnRed: 0,
    bikeGiveWay: 0,
    contraflow: 0,
  }
  let nextId = 1
  let time = 0
  let vehicles = []
  const grid = new Map()
  const vGrid = new Map()
  const headCache = new Map()

  // ---- signals ----------------------------------------------------------------------------------

  /** Pedestrian head colour for the half of `cr` nearest to point (x, z). */
  function crossingColor(cr, x, z, t = time) {
    if (!cr || cr.jay || cr.signal == null) return null
    let half = cr.halves?.[0]
    if (cr.halves?.length > 1) {
      let best = Infinity
      for (const h of cr.halves) {
        const d = Math.min(Math.hypot(h.ax - x, h.az - z), Math.hypot(h.bx - x, h.bz - z))
        if (d < best) {
          best = d
          half = h
        }
      }
    }
    if (options.pedColor) return options.pedColor(cr, half, t)
    if (!plans) return null
    let state = t === time ? headCache.get(cr.signal) : undefined
    if (state === undefined) {
      state = plans.heads(cr.signal, t)
      if (t === time) headCache.set(cr.signal, state)
    }
    if (!state) return null
    for (const h of state.heads) if (h.type === 'ped' && h.crosswalk === half?.index) return h.color
    return null
  }

  // ---- spatial index ------------------------------------------------------------------------------

  const key = (x, z) => Math.floor(x / CELL) * 100003 + Math.floor(z / CELL)
  function indexAgents() {
    grid.clear()
    for (const list of [peds, bikes])
      for (const a of list) {
        // Arrived / handed-back agents still stand there (and block) until the host removes them.
        const k = key(a.x, a.z)
        let cell = grid.get(k)
        if (!cell) {
          cell = []
          grid.set(k, cell)
        }
        cell.push(a)
      }
  }
  function regrid(a, ox, oz) {
    const k0 = key(ox, oz),
      k1 = key(a.x, a.z)
    if (k0 === k1) return
    const c0 = grid.get(k0)
    if (c0) {
      const i = c0.indexOf(a)
      if (i >= 0) c0.splice(i, 1)
    }
    let c1 = grid.get(k1)
    if (!c1) {
      c1 = []
      grid.set(k1, c1)
    }
    c1.push(a)
  }
  /** Walkers and riders in the cells within `r` of (x, z) (a fresh array: callers may nest queries). */
  function near(x, z, r = R.look) {
    const out = []
    const n = Math.ceil(r / CELL)
    const gx = Math.floor(x / CELL),
      gz = Math.floor(z / CELL)
    for (let i = gx - n; i <= gx + n; i++)
      for (let j = gz - n; j <= gz + n; j++) {
        const cell = grid.get(i * 100003 + j)
        if (cell) for (const o of cell) out.push(o)
      }
    return out
  }
  const VCELL = 16
  function indexVehicles(list) {
    vehicles = list ?? []
    vGrid.clear()
    for (const v of vehicles) {
      const k = Math.floor(v.x / VCELL) * 100003 + Math.floor(v.z / VCELL)
      let cell = vGrid.get(k)
      if (!cell) {
        cell = []
        vGrid.set(k, cell)
      }
      cell.push(v)
    }
  }
  function nearVehicles(x, z, r) {
    const out = []
    const n = Math.ceil(r / VCELL)
    const gx = Math.floor(x / VCELL),
      gz = Math.floor(z / VCELL)
    for (let i = gx - n; i <= gx + n; i++)
      for (let j = gz - n; j <= gz + n; j++) {
        const cell = vGrid.get(i * 100003 + j)
        if (cell) for (const v of cell) out.push(v)
      }
    return out
  }

  /** Is point (x, z) inside vehicle `v`'s body grown by `pad`? */
  function insideVehicle(v, x, z, pad, sidePad = pad) {
    const rx = x - v.x,
      rz = z - v.z
    const along = rx * v.hx + rz * v.hz
    const side = rx * -v.hz + rz * v.hx
    return Math.abs(along) < (v.length ?? 4.5) / 2 + pad && Math.abs(side) < (v.width ?? 1.8) / 2 + sidePad
  }
  /** A rider alongside a vehicle (heading the same or the opposite way) needs only its half width beside it. */
  const alongside = (a, v) => a.kind === 'bike' && Math.abs(v.hx * a.hx + v.hz * a.hz) > 0.9
  /** Would moving agent `a` from (ox, oz) to (x, z) bring it into another body? */
  function blocked(a, ox, oz, x, z, onWalk = false) {
    // Walkers on a sidewalk never step onto the carriageway (host's `onRoad`), even when dodging sideways.
    if (onWalk && onRoad?.(x, z) && !onRoad(ox, oz)) {
      a.blockedBy = null
      return true
    }
    for (const o of near(x, z, 2)) {
      if (o === a) continue
      // A rider and a walker on the sidewalk are on different surfaces (a cycle track drawn beside the sidewalk).
      if (a.kind === 'bike' && o.kind === 'ped' && o.path?.[o.seg]?.kind === 'walk') continue
      const min = a.r + o.r
      const d = Math.hypot(o.x - x, o.z - z)
      if (d < min && d < Math.hypot(o.x - ox, o.z - oz) - 1e-4) {
        a.blockedBy = o
        return true
      }
    }
    for (const v of nearVehicles(x, z, 8)) {
      const side = alongside(a, v) ? R.bikeHalfWidth : a.r
      if (insideVehicle(v, x, z, a.r, side) && !insideVehicle(v, ox, oz, a.r, side)) {
        a.blockedBy = v
        return true
      }
    }
    return false
  }

  // ---- walkers ------------------------------------------------------------------------------------

  /**
   * Adds a walker on `path` (segment list from ped-network.mjs) at `s` metres along the first segment.
   * Returns null when the spot is taken.
   */
  function spawnPed({path, seg = 0, s = 0, lat = null, hasty = false, speed = null}) {
    const g = path[seg]
    if (!g) return null
    const pref = lat ?? (random() * 0.5 + 0.1) * (g.width / 2 - R.radius)
    const p = {
      id: nextId++,
      kind: 'ped',
      r: R.radius,
      path,
      seg,
      s,
      lat: pref,
      pref,
      v: 0,
      want: speed ?? R.walk[0] + random() * (R.walk[1] - R.walk[0]),
      hasty,
      state: 'walk',
      x: 0,
      z: 0,
      hx: g.dx,
      hz: g.dz,
      vx: 0,
      vz: 0,
      waited: 0,
      stuck: 0,
      done: false,
    }
    pose(p)
    // Never start on the carriageway: fall back to the route's centre line, else give up.
    if (onRoad && g.kind === 'walk' && onRoad(p.x, p.z)) {
      p.lat = 0
      p.pref = 0
      pose(p)
      if (onRoad(p.x, p.z)) return null
    }
    for (const o of near(p.x, p.z, 2)) if (Math.hypot(o.x - p.x, o.z - p.z) < o.r + p.r) return null
    for (const v of nearVehicles(p.x, p.z, 8)) if (insideVehicle(v, p.x, p.z, p.r)) return null
    peds.push(p)
    const k = key(p.x, p.z)
    let cell = grid.get(k)
    if (!cell) {
      cell = []
      grid.set(k, cell)
    }
    cell.push(p)
    return p
  }

  function segPoint(g, s, lat) {
    return [g.ax + g.dx * s - g.dz * lat, g.az + g.dz * s + g.dx * lat]
  }
  function pose(p) {
    const g = p.path[p.seg]
    const [x, z] = segPoint(g, p.s, p.lat)
    p.x = x
    p.z = z
    p.hx = g.dx
    p.hz = g.dz
  }

  /** Can walker `p` step onto segment `next` now? Records why not in p.state. */
  function gateOpen(p, next) {
    if (next.kind === 'cross') {
      const c = crossingColor(next.crossing, next.ax, next.az)
      if (c === 'red' || c === 'redFlash') return false
      const cr = next.crossing
      for (const v of nearVehicles(cr.x, cr.z, cr.len / 2 + 40))
        if (vehicleCommitted(v, next.ax, next.az, next.bx, next.bz)) return false
      return true
    }
    if (next.kind === 'jay') {
      if (!p.hasty) return false
      const mx = (next.ax + next.bx) / 2,
        mz = (next.az + next.bz) / 2
      for (const v of nearVehicles(mx, mz, R.jayClearM)) {
        if (Math.hypot(v.x - mx, v.z - mz) < R.jayClearM) return false
      }
      return true
    }
    if (next.width < R.narrow) {
      for (const o of near((next.ax + next.bx) / 2, (next.az + next.bz) / 2, next.len / 2 + 2)) {
        if (o.kind !== 'ped' || o === p || o.path[o.seg] === undefined) continue
        const og = o.path[o.seg]
        if (
          Math.abs(og.ax - next.bx) < 0.01 &&
          Math.abs(og.az - next.bz) < 0.01 &&
          og.dx * next.dx + og.dz * next.dz < -0.9
        )
          return false
      }
    }
    return true
  }

  function stepPed(p, dt) {
    if (p.done) return
    let g = p.path[p.seg]
    const fx = g.dx,
      fz = g.dz
    const rgx = -fz,
      rgz = fx
    const maxLat = Math.max(0, g.width / 2 - p.r)
    let limit = p.want
    if (g.kind === 'cross') {
      const c = crossingColor(g.crossing, p.x, p.z)
      if (c === 'red' || c === 'redFlash') {
        limit = Math.max(limit, R.hurry)
        if (p.state !== 'hurry') stats.hurried++
        p.state = 'hurry'
      } else p.state = 'cross'
    } else if (g.kind === 'jay') {
      limit = Math.max(limit, 1.5)
      p.state = 'jay'
    } else p.state = 'walk'

    // Gate at the end of this segment.
    const next = p.path[p.seg + 1]
    let gateClosed = false
    const toEnd = g.len - p.s
    if (next && toEnd < 4 && (next.kind !== 'walk' || next.width < R.narrow) && !gateOpen(p, next)) {
      gateClosed = true
      limit = Math.min(limit, Math.sqrt(2 * R.brake * Math.max(0, toEnd - 0.05)))
    }

    // Neighbours: follow, keep right, give way at crossing paths.
    let latTarget = Math.max(-maxLat, Math.min(maxLat, p.pref))
    let queued = false
    for (const o of near(p.x, p.z)) {
      if (o === p) continue
      const rx = o.x - p.x,
        rz = o.z - p.z
      const ahead = rx * fx + rz * fz
      if (ahead <= 0 || ahead > R.look) continue
      const side = rx * rgx + rz * rgz
      const clear = p.r + o.r + 0.2
      if (Math.abs(side) > clear + 0.3) continue
      const align = o.hx * fx + o.hz * fz
      const standing = (o.v ?? 0) < 0.3
      if (align > 0.5 && !standing) {
        // Same way: overtake on the left if there's room, otherwise follow.
        const passLat = p.lat + side - clear
        if (o.v < p.want - 0.25 && passLat > -maxLat && ahead > clear) latTarget = Math.min(latTarget, passLat)
        else limit = Math.min(limit, Math.max(0, ahead - clear - 0.2) / 0.8 + (o.v ?? 0) * 0.5)
      } else if (align < -0.3 || standing) {
        // Oncoming or standing: step away from the side they are on (both sides of an oncoming pair see the
        // other on the same hand, so they part); dead ahead, keep right.
        const away = Math.abs(side) < 0.15 ? 1 : side > 0 ? -1 : 1
        const want = away > 0 ? p.lat + side + clear : p.lat + side - clear
        const room = away > 0 ? want <= maxLat + 0.05 : want >= -maxLat - 0.05
        if (away > 0) latTarget = Math.max(latTarget, Math.min(maxLat, want))
        else latTarget = Math.min(latTarget, Math.max(-maxLat, want))
        if (!room) {
          if (standing && align > 0.5) {
            // A queue (kerb, narrow part): wait behind it.
            limit = Math.min(limit, Math.max(0, ahead - clear - 0.2) / 0.8)
            if (o.state === 'wait' || o.queued) queued = true
          } else if (ahead < 2.5) limit = Math.min(limit, 0.4)
        }
      } else if (ahead < 1.6 && p.id > o.id) {
        // Crossing paths: the later id waits.
        limit = Math.min(limit, 0.15)
      }
    }

    // Integrate.
    p.v = p.v < limit ? Math.min(limit, p.v + R.accel * dt) : Math.max(limit, p.v - R.brake * dt)
    const dl = Math.max(-R.lateralSpeed * dt, Math.min(R.lateralSpeed * dt, latTarget - p.lat))
    const ox = p.x,
      oz = p.z
    let seg = p.seg,
      s = p.s + p.v * dt,
      lat = p.lat + dl
    let entered = null
    while (s >= p.path[seg].len - (gateClosed && seg === p.seg ? 0.05 : 0)) {
      const cur = p.path[seg]
      const nx = p.path[seg + 1]
      if (!nx) {
        s = cur.len
        break
      }
      // Gate on every gated segment entered this tick (short corner segments can be crossed in one step).
      if (
        (gateClosed && seg === p.seg) ||
        (seg !== p.seg && (nx.kind !== 'walk' || nx.width < R.narrow) && !gateOpen(p, nx))
      ) {
        s = cur.len - 0.05
        break
      }
      // Re-project onto the next segment so the body doesn't jump at corners.
      const [wx, wz] = segPoint(cur, s, lat)
      seg++
      s = (wx - nx.ax) * nx.dx + (wz - nx.az) * nx.dz
      lat = (wx - nx.ax) * -nx.dz + (wz - nx.az) * nx.dx
      if (nx.kind !== 'walk') entered = nx
      if (s < nx.len) break
    }
    g = p.path[seg]
    let [x, z] = segPoint(g, s, lat)
    if (blocked(p, ox, oz, x, z, g.kind === 'walk')) {
      // Fall back: forward without the sideways drift, then sideways only, then stay.
      stats.refusedMoves++
      let ok = false
      if (seg === p.seg) {
        ;[x, z] = segPoint(g, s, p.lat)
        if (!blocked(p, ox, oz, x, z, g.kind === 'walk')) {
          lat = p.lat
          ok = true
        }
      }
      if (!ok) {
        seg = p.seg
        s = p.s
        entered = null
        g = p.path[seg]
        ;[x, z] = segPoint(g, s, lat)
        if (blocked(p, ox, oz, x, z, g.kind === 'walk')) {
          lat = p.lat
          x = ox
          z = oz
          // Gridlock breaker: against a body with a lower id, give way by stepping back from it.
          const o = p.blockedBy
          if (o?.kind && o.id < p.id) {
            const d = Math.hypot(ox - o.x, oz - o.z) || 1
            const ux = (ox - o.x) / d,
              uz = (oz - o.z) / d
            const step = 0.4 * dt
            const ns = p.s + (ux * fx + uz * fz) * step
            const nl = Math.max(-maxLat - 0.2, Math.min(maxLat + 0.2, p.lat + (ux * rgx + uz * rgz) * step))
            const [bx, bz] = segPoint(g, ns, nl)
            if (!blocked(p, ox, oz, bx, bz, g.kind === 'walk')) {
              s = ns
              lat = nl
              x = bx
              z = bz
              stats.giveWay++
            }
          }
        }
        p.v = 0
      }
    }
    if (entered) {
      if (entered.kind === 'cross') {
        stats.crossings++
        const c = crossingColor(entered.crossing, entered.ax, entered.az)
        if (c === 'red' || c === 'redFlash') {
          stats.redWalk++
          events.push({type: 'violation', kind: 'redWalk', ped: p.id, x, z, time})
        }
      } else if (entered.kind === 'jay') stats.jaywalks++
    }
    const moved = Math.hypot(x - ox, z - oz)
    if (p.v < 0.05 && gateClosed) {
      if (p.waited === 0) {
        stats.kerbWaits++
        if (next?.kind === 'walk') stats.narrowWaits++
      }
      p.waited += dt
      p.state = 'wait'
    } else if (p.v >= 0.05) p.waited = 0
    p.queued = queued && moved < 0.01
    p.stuck = moved < 0.01 && !gateClosed && !queued && seg < p.path.length - 1 ? p.stuck + dt : 0
    p.seg = seg
    p.s = s
    p.lat = lat
    p.x = x
    p.z = z
    p.hx = g.dx
    p.hz = g.dz
    p.vx = dt > 0 ? (x - ox) / dt : 0
    p.vz = dt > 0 ? (z - oz) / dt : 0
    regrid(p, ox, oz)
    if (seg === p.path.length - 1 && s >= g.len - 0.05) p.done = true
    // Stuck behind something for a long time: hand back to the host, but only where nobody looks.
    if (p.stuck > R.stuckOut && !visible(p.x, p.z)) {
      p.done = true
      stats.stuckOut++
      events.push({type: 'stuck', ped: p.id, x: p.x, z: p.z, wait: p.stuck, time})
    }
  }

  // ---- riders ---------------------------------------------------------------------------------------

  const rightmost = lane => lane.link.lanes[lane.link.lanes.length - 1]
  // Close to the kerb: a rider clears a car centred in the lane by a hand's width and filters past a queue.
  const edgeLat = lane => Math.max(1.3, (lane.width ?? 3.2) / 2 - 0.3)
  /** Rider's lateral offset from `lane`'s centre at `s`: the cycle track beside the road (against its flow on
   * the track's other side), else the kerb side of the rightmost lane. */
  const latFor = (lane, contra = false, s = 0) => {
    const r = rightmost(lane)
    const line =
      r.bikeLat == null
        ? edgeLat(r)
        : contra
          ? r.bikeLatBack + (r.bikeSlopeBack ?? 0) * s
          : r.bikeLat + (r.bikeSlope ?? 0) * s
    return r.offset - lane.offset + line
  }

  /**
   * Adds a rider on motor lane `lane` (id or CoreLane) `s` metres from its (trimmed) start. `turn` ('S'|'R'|'L')
   * forces the move at the next junction; `contra` rides against the flow for this lane — only where a cycle
   * track serves the road (`bikeLane`), never in a motor lane.
   */
  function spawnBike({lane, s = 0, contra = null, speed = null, turn = null}) {
    if (!net) throw new Error('createPedSim: riders need options.net')
    const L = typeof lane === 'number' ? net.lanes.get(lane) : lane
    if (!L?.link || L.link.noBikes) return null
    const against = Boolean(rightmost(L).bikeLane) && (contra ?? random() < R.contraShare)
    const b = {
      id: nextId++,
      kind: 'bike',
      r: R.bikeRadius,
      length: R.bikeLength,
      width: 0.7,
      edge: L,
      s: Math.max(0, Math.min(L.len, s)),
      lat: latFor(L, against, Math.max(0, Math.min(L.len, s))),
      v: 0,
      want: speed ?? R.bike[0] + random() * (R.bike[1] - R.bike[0]),
      contra: against,
      turn,
      next: null,
      stage2: null,
      state: 'ride',
      x: 0,
      z: 0,
      hx: 0,
      hz: 0,
      waited: 0,
      done: false,
    }
    bikePose(b)
    for (const o of near(b.x, b.z, 2)) if (Math.hypot(o.x - b.x, o.z - b.z) < o.r + b.r) return null
    for (const v of nearVehicles(b.x, b.z, 8)) if (insideVehicle(v, b.x, b.z, b.r)) return null
    if (b.contra) stats.contraflow++
    bikes.push(b)
    const k = key(b.x, b.z)
    let cell = grid.get(k)
    if (!cell) {
      cell = []
      grid.set(k, cell)
    }
    cell.push(b)
    return b
  }

  const tmp = {x: 0, z: 0, dx: 0, dz: 0}
  function edgePose(e, s, lat, out) {
    if (e.type === 'lane') {
      out.dx = e.dx
      out.dz = e.dz
      out.x = e.ax + e.dx * s - e.dz * lat
      out.z = e.az + e.dz * s + e.dx * lat
    } else if (e.type === 'conn') {
      polyPose(e.poly, s, out)
      out.x += -out.dz * lat
      out.z += out.dx * lat
    } else {
      out.dx = e.dx
      out.dz = e.dz
      out.x = e.ax + e.dx * s
      out.z = e.az + e.dz * s
    }
    return out
  }
  function bikeLat(b, s = b.s) {
    const e = b.edge
    if (e.type === 'lane') return latFor(e, b.contra, s)
    if (e.type === 'conn') {
      const t = e.len > 0 ? Math.max(0, Math.min(1, s / e.len)) : 1
      return latFor(e.from, false, e.from.len) * (1 - t) + latFor(e.to) * t
    }
    return 0
  }
  function bikePose(b) {
    edgePose(b.edge, b.s, b.lat, tmp)
    b.x = tmp.x
    b.z = tmp.z
    const sgn = b.contra ? -1 : 1
    b.hx = tmp.dx * sgn
    b.hz = tmp.dz * sgn
  }

  /** Chooses the next connector at the end of `lane`: straight / right, or a two-stage left. */
  function planBike(b, lane) {
    const link = lane.link
    const byMove = {S: null, R: null, L: null, C: null}
    for (let i = link.lanes.length - 1; i >= 0; i--)
      for (const c of link.lanes[i].out) {
        if (c.banned || c.move === 'U' || c.to.link?.noBikes) continue
        if (!byMove[c.move]) byMove[c.move] = c
      }
    if (byMove.C) return {conn: byMove.C}
    const options = []
    if (byMove.S) options.push(['S', 0.6])
    if (byMove.R) options.push(['R', 0.2])
    if (byMove.L && byMove.S) options.push(['L', 0.2])
    if (!options.length) {
      const any = link.lanes.flatMap(l => l.out).find(c => !c.banned && !c.to.link?.noBikes)
      return any ? {conn: any} : null
    }
    let pick = random() * options.reduce((a, o) => a + o[1], 0)
    let move = options[0][0]
    for (const [m, w] of options) {
      pick -= w
      if (pick <= 0) {
        move = m
        break
      }
    }
    // Host-forced turn (tests, scripted riders): once, at the next junction.
    if (b.turn && options.some(o => o[0] === b.turn)) {
      move = b.turn
      b.turn = null
    }
    if (move !== 'L') return {conn: byMove[move]}
    // Two-stage left: straight first, then the approach whose straight movement leads to the left exit.
    const target = byMove.L.to.link
    const J = byMove.L.junction
    let second = null
    for (const c of J?.conns ?? [])
      if (c.move === 'S' && c.to.link === target && !c.banned && (!second || c.from.idx > second.from.idx)) second = c
    if (!second) return {conn: byMove.S}
    return {conn: byMove.S, second}
  }

  /** Signal answer for a rider entering connector `conn`: 'go' | 'slow' | 'stop'. */
  function bikeSignal(b, conn, dist) {
    const J = conn.junction
    if (!J || J.signal == null) return clearToEnter(conn) ? 'go' : 'stop'
    const c = signalColor(J.signal, conn.from.id, time)
    if (c == null) return clearToEnter(conn) ? 'go' : 'stop'
    if (conn.move === 'R') return c === 'green' ? 'go' : clearToEnter(conn) ? 'slow' : 'stop'
    if (c === 'green') return 'go'
    if (c === 'yellow' && dist < (b.v * b.v) / (2 * R.bikeBrake)) return 'go'
    return 'stop'
  }
  /** No vehicle in or heading into the connector's path. */
  function clearToEnter(conn) {
    const pts = conn.poly.points
    for (let i = 0; i < pts.length; i += 4) {
      for (const v of nearVehicles(pts[i], pts[i + 1], 20)) {
        const d = Math.hypot(v.x - pts[i], v.z - pts[i + 1])
        if (d < 4) return false
        if (d < 20 && v.v > 1.5) {
          const toward = ((pts[i] - v.x) * v.hx + (pts[i + 1] - v.z) * v.hz) / d
          if (toward > 0.7) return false
        }
      }
    }
    return true
  }

  /** Speed cap from riders, walkers and vehicles ahead and crosswalk walkers. */
  function bikeAhead(b, limit) {
    const fx = b.hx,
      fz = b.hz
    b.heldBy = null
    for (const o of near(b.x, b.z, 10)) {
      if (o === b) continue
      // Walkers on the sidewalk are not in the way (crosswalk walkers: below; jaywalkers: here).
      if (o.kind === 'ped' && o.path?.[o.seg]?.kind === 'walk') continue
      // Riders whose ways cross (in a junction): the lower id goes first, the other waits for it.
      if (o.kind === 'bike' && o.id > b.id && o.hx * fx + o.hz * fz < 0.7) continue
      const rx = o.x - b.x,
        rz = o.z - b.z
      const ahead = rx * fx + rz * fz
      if (ahead <= 0 || ahead > 10) continue
      const side = Math.abs(rx * -fz + rz * fx)
      if (side > b.r + o.r + 0.2) continue
      const cap = Math.max(0, ahead - b.r - o.r - 0.6) / 1.0 + (o.v ?? 0) * 0.5
      if (cap < limit) {
        limit = cap
        b.heldBy = o
      }
    }
    for (const v of nearVehicles(b.x, b.z, 16)) {
      const halfLen = (v.length ?? 4.5) / 2
      for (const k of [-1, 0, 1]) {
        const px = v.x + v.hx * halfLen * k,
          pz = v.z + v.hz * halfLen * k
        const rx = px - b.x,
          rz = pz - b.z
        const ahead = rx * fx + rz * fz
        if (ahead <= 0 || ahead > 12) continue
        const side = Math.abs(rx * -fz + rz * fx)
        // Alongside (a queue at the lights, a parked car): ride past by the kerb when the handlebars clear it.
        if (side > (v.width ?? 1.8) / 2 + (alongside(b, v) ? R.bikeHalfWidth + 0.03 : b.r + 0.3)) continue
        const cap = Math.max(0, ahead - b.r - 1.2) / 1.0
        if (cap < limit) {
          limit = cap
          b.heldBy = v
        }
      }
    }
    // Crosswalk walkers on the path ahead.
    const e = b.edge
    for (const hit of e.crossings ?? []) {
      const d = b.contra ? b.s - hit.s : hit.s - b.s
      if (d < -1 || d > 12) continue
      for (const p of near(hit.x, hit.z, 6))
        if (p.kind === 'ped' && pedInPath(p, hit, Math.abs(b.lat) + 0.6))
          limit = Math.min(limit, Math.sqrt(2 * R.bikeBrake * Math.max(0, d - 2)))
    }
    return limit
  }

  function stepBike(b, dt) {
    if (b.done) return
    let limit = b.want
    const e = b.edge
    let stopAt = null
    // Junction gate at the stop line (or at the end of a two-stage pivot).
    if (!b.contra && e.type === 'lane') {
      // Plan the next junction move when it is near (a road with no way on is ridden to its end, then done).
      if (!b.next && !b.deadEnd && e.len - b.s < 40) {
        b.next = planBike(b, e)
        if (!b.next) b.deadEnd = true
      }
      if (b.deadEnd) {
        stopAt = Math.max(0, e.len - b.s)
        if (stopAt < 0.2) {
          b.done = true
          return
        }
      } else if (b.next) {
        const conn = b.next.conn
        const line = e.stopS != null ? e.stopS - 0.5 : e.len
        const dist = line - b.s
        if (dist < 25 && conn.junction) {
          const answer = bikeSignal(b, conn, dist)
          if (answer === 'stop' && dist > -0.2) stopAt = Math.max(0, dist)
          else if (answer === 'slow') limit = Math.min(limit, R.bikeRightKmh / 3.6)
          if (dist <= 0.1 && answer !== 'stop' && !b.passedLine) {
            b.passedLine = true
            if (answer === 'slow') stats.bikeRightOnRed++
            const c = conn.junction.signal != null ? signalColor(conn.junction.signal, conn.from.id, time) : null
            if (c === 'red' && conn.move !== 'R') {
              stats.bikeRedRun++
              events.push({type: 'violation', kind: 'bikeRedRun', bike: b.id, x: b.x, z: b.z, time})
            }
          }
        }
        if (conn.move === 'R' || conn.move === 'L') limit = Math.min(limit, 15 / 3.6)
      }
    } else if (e.type === 'pivot') {
      const dist = e.len - b.s
      const c = signalColor(e.junction, e.second.from.id, time)
      if (c != null && c !== 'green') stopAt = Math.max(0, dist)
      else if (c == null && !clearToEnter(e.second)) stopAt = Math.max(0, dist)
      limit = Math.min(limit, 2.5)
    } else if (e.type === 'conn' && e.move !== 'S' && e.move !== 'C') limit = Math.min(limit, 15 / 3.6)
    // Host commands (traffic duty, IDOK-1165): pull over = brake comfortably to a stop where it is, hold = stop now,
    // slow = ride on gently (after a ticket). A stopped rider waits ('wait'), it is not 'blocked'.
    if (b.cmd === 'hold') stopAt = 0
    else if (b.cmd === 'pull') {
      // Steady 0.7 × the comfortable braking from wherever it is, then stand.
      limit = Math.min(limit, Math.max(0, b.v - R.bikeBrake * 0.7 * dt))
      if (b.v < 0.05) stopAt = 0
    } else if (b.cmd === 'slow') limit = Math.min(limit, R.bikeSlowMs)
    if (stopAt != null) limit = Math.min(limit, Math.sqrt(2 * R.bikeBrake * Math.max(0, stopAt - 0.1)))
    limit = bikeAhead(b, limit)
    b.v = b.v < limit ? Math.min(limit, b.v + R.bikeAccel * dt) : Math.max(limit, b.v - R.bikeBrake * 1.5 * dt)
    if (stopAt != null && stopAt < 0.15) b.v = 0
    b.state =
      stopAt != null && b.v < 0.05
        ? 'wait'
        : stopAt == null && b.v < 0.3
          ? 'blocked'
          : e.type === 'pivot'
            ? 'twoStage'
            : 'ride'

    const ox = b.x,
      oz = b.z
    const saved = {edge: b.edge, s: b.s, lat: b.lat, next: b.next, stage2: b.stage2, contra: b.contra}
    advanceBike(b, b.v * dt)
    bikePose(b)
    if (blocked(b, ox, oz, b.x, b.z)) {
      Object.assign(b, saved)
      b.x = ox
      b.z = oz
      bikePose(b)
      b.v = 0
      stats.refusedMoves++
    }
    // Gridlock breaker: nose to nose with a rider of lower id that is pushing into it, roll back a little along
    // its own way so the other can pass.
    const first = b.heldBy?.kind === 'bike' && b.heldBy.id < b.id && b.heldBy.blockedBy === b ? b.heldBy : null
    if (first && !b.contra && b.s > 0.4 && b.v < 0.05) {
      const px = b.x,
        pz = b.z,
        ps = b.s
      b.s -= 0.6 * dt
      b.lat = bikeLat(b)
      bikePose(b)
      if (blocked(b, px, pz, b.x, b.z)) {
        b.s = ps
        b.lat = bikeLat(b)
        bikePose(b)
      } else stats.bikeGiveWay++
    }
    regrid(b, ox, oz)
  }

  function advanceBike(b, ds) {
    for (let guard = 0; guard < 6; guard++) {
      const e = b.edge
      if (b.contra) {
        b.s -= ds
        if (b.s > 0) return
        // Turn round at the start of the lane: back onto the reverse direction's kerb.
        const back = net.linkByKey.get(`${e.to}>${e.from}`)
        b.contra = false
        if (back) {
          const L = back.lanes[back.lanes.length - 1]
          const t = (b.x - L.ax) * L.dx + (b.z - L.az) * L.dz
          b.edge = L
          b.s = Math.max(0, Math.min(L.len, t))
        } else b.s = 0
        b.lat = bikeLat(b)
        return
      }
      b.s += ds
      if (b.s < e.len) {
        b.lat = bikeLat(b)
        return
      }
      ds = b.s - e.len
      if (e.type === 'lane') {
        const plan = b.next ?? planBike(b, e)
        if (!plan) {
          b.done = true
          b.s = e.len
          return
        }
        b.next = null
        b.passedLine = false
        b.edge = plan.conn
        b.stage2 = plan.second ?? null
        b.s = 0
      } else if (e.type === 'conn') {
        if (b.stage2) {
          // End of the first stage: pivot to the far-corner waiting spot of the second approach.
          const second = b.stage2
          b.stage2 = null
          stats.bikeTwoStage++
          edgePose(b.edge, e.len, b.lat, tmp)
          const sx = tmp.x,
            sz = tmp.z
          edgePose(second, 0, latFor(second.from, false, second.from.len), tmp)
          const len = Math.hypot(tmp.x - sx, tmp.z - sz)
          b.edge = {
            type: 'pivot',
            ax: sx,
            az: sz,
            bx: tmp.x,
            bz: tmp.z,
            len,
            dx: len > 0 ? (tmp.x - sx) / len : tmp.dx,
            dz: len > 0 ? (tmp.z - sz) / len : tmp.dz,
            junction: e.junction.signal,
            second,
          }
          b.s = 0
          b.lat = 0
          if (len < 0.01) {
            b.edge = second
            b.s = 0
          }
        } else {
          b.edge = e.to
          b.s = 0
        }
      } else {
        // Pivot done: ride the second stage's straight connector (gated in stepBike).
        b.edge = e.second
        b.s = 0
      }
      b.lat = bikeLat(b)
    }
  }

  // ---- step -----------------------------------------------------------------------------------------

  /**
   * Advances every walker and rider by `dt` seconds at world time `time` (s). `vehicles` = the vehicle
   * core's vehicles (or any {x, z, hx, hz, v, length, width}); walkers and riders never move into them.
   */
  function step(dt, {time: t = time + dt, vehicles: list = null} = {}) {
    time = t
    headCache.clear()
    if (list) indexVehicles(list)
    indexAgents()
    // Level of detail (host-set, rt only): `lodSkip` walkers sit this step out, `lodScale` steps them by a
    // multiple of dt so they keep their pace at a lower update rate.
    for (const p of peds) if (!p.lodSkip) stepPed(p, dt * (p.lodScale ?? 1))
    for (const b of bikes) if (!b.lodSkip) stepBike(b, dt * (b.lodScale ?? 1))
  }

  /** What the vehicle core needs: walkers for crosswalk yielding, and walkers + riders as obstacles. */
  function vehicleInputs() {
    const pedList = []
    const obstacles = []
    for (const p of peds) {
      // Every walker is also a plain obstacle (finished ones still stand there until the host removes them): a car
      // never drives into anyone, even where a sidewalk corner grazes a turning path.
      if (!p.done) pedList.push(p)
      obstacles.push({x: p.x, z: p.z, r: p.state === 'jay' ? 0.6 : 0.35})
    }
    for (const b of bikes)
      if (!b.done)
        obstacles.push({x: b.x, z: b.z, r: b.r, half: 0.9, hx: b.hx, hz: b.hz, v: b.v, inBox: b.edge.type !== 'lane'})
    return {peds: pedList, obstacles}
  }

  function remove(a) {
    const list = a.kind === 'bike' ? bikes : peds
    const i = list.indexOf(a)
    if (i >= 0) list.splice(i, 1)
    a.done = true
  }

  function snapshot() {
    return [
      ...peds.map(p => ({id: p.id, kind: 'ped', x: p.x, z: p.z, hx: p.hx, hz: p.hz, v: p.v, state: p.state})),
      ...bikes.map(b => ({id: b.id, kind: 'bike', x: b.x, z: b.z, hx: b.hx, hz: b.hz, v: b.v, state: b.state})),
    ]
  }

  return {
    net,
    peds,
    bikes,
    stats,
    get time() {
      return time
    },
    spawnPed,
    spawnBike,
    /** Host command for a rider: 'pull' | 'hold' | 'slow' | null (ride normally). */
    command(b, cmd) {
      b.cmd = cmd ?? null
    },
    remove,
    step,
    vehicleInputs,
    crossingColor,
    snapshot,
    drainEvents: () => events.splice(0),
  }
}
