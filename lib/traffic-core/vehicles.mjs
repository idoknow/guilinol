// IDOK-1162 — traffic-core vehicles: the one vehicle driver for town traffic.
//
// Pure ES module (no three.js, DOM, quiet zones or Shizijie) so the browser, the rt server and node
// tests run this exact file. Input: the baked road graph (nodes, lanes, `junctions`) and a signal
// colour source (normally `lib/traffic-core/signals.mjs`). Output: per-vehicle state — pose, speed,
// lane, indicators, brake light and intent — plus an event log (deadlocks, violations).
//
// Rules follow the Multica doc「网上桂林 · 通用交通 AI 规则表」§3 (see docs/traffic-vehicles.md):
//   - A→B routes over lane links, lane preparation 80–150 m before a junction, re-plan when missed.
//   - IDM car following (T 1.2–1.8 s, s0 2 m, b 2.5 m/s², emergency 6 m/s²), per-driver style ±15%.
//   - MOBIL lane changes: indicator ≥ 1.5 s first, then a 2–3 s smooth lateral move.
//   - Junction connector curves, turn speed ≤ 30 km/h, U-turns only where baked and never across a
//     crosswalk; dead ends turn round on the spot.
//   - Signals: yellow stop-or-go at ≤ 3.5 m/s², red stop 0.5–1.5 m before the line, start-up wave,
//     right turn on red yielding to everything released; don't block the box (exit must have room).
//   - Right of way §3.2: committed vehicles first; released beats unreleased; turning yields to
//     straight; opposing right yields to left; unsignalised: minor yields to major, then to the right.
//   - Crosswalks: slow 30 m ahead, stop for pedestrians on or stepping into the vehicle's path.
//   - Art. 63: no temporary stop within 30 m of a junction, crosswalk or bus stop.
//   - Deadlocks §3.6: (1) box rule, (2) wait-cycle → first arrival goes / re-route, (3) > 30 s only
//     out of every player's view, each one logged.
//
// Coordinates: x east, z south (world). A lane runs from node `from` to node `to`; its centre line is
// `offset` metres to the right of the node segment. Vehicle `s` is the FRONT bumper distance along
// its current edge; the reported pose is the vehicle centre.
import {
  KMH,
  VEHICLE_RULES,
  buildNetwork,
  clamp,
  lerp,
  mustYield,
  pointSegDist,
  polyPose,
  range,
  rng,
  routeLinks,
} from './network.mjs'
import {createBypass} from './bypass.mjs'
import {createServiceOps} from './service.mjs'

import {pedInPath} from './conflicts.mjs'

/** m: a service stop counts as reached when the vehicle stands still this close before the point (see pull-over). */
const SERVICE_DOCK_M = 18
/** s standing still within SERVICE_DOCK_M before it counts. */
const SERVICE_DOCK_WAIT = 1.5

export {VEHICLE_RULES, buildNetwork, mustYield, rng, routeLinks}

// ---------------------------------------------------------------------------------------------
// Simulation

const INTENTS = ['cruise', 'follow', 'signal', 'yield', 'laneChange', 'uturn', 'stop', 'crosswalk', 'turn']

/**
 * Creates a vehicle simulation over `net` (from `buildNetwork`, or build options).
 * Options: {signalColor(signalNode, laneId, timeSec) → 'green'|'yellow'|'red'|null, nightFlash(signalNode, timeSec),
 * visible(x, z) → bool (any player sees this point), pickDestination(vehicle, random) → link, seed, weather}
 */
export function createVehicleSim(networkOrOptions, options = {}) {
  const net = networkOrOptions.links ? networkOrOptions : buildNetwork(networkOrOptions)
  const R = VEHICLE_RULES
  const random = rng(options.seed ?? 7)
  const signalColor = options.signalColor ?? (() => null)
  const nightFlash = options.nightFlash ?? (() => false)
  const visible = options.visible ?? (() => false)
  const weather = {rain: false, night: false, ...(options.weather ?? {})}
  const vehicles = []
  const events = []
  const stats = {
    redRun: 0,
    stopLine: 0,
    crosswalk: 0,
    deadlockL2: 0,
    deadlockL3: 0,
    deadlockWait: 0,
    reroutes: 0,
    routeFail: 0,
    laneChanges: 0,
    uturns: 0,
  }
  let nextId = 1
  let time = 0
  let peds = []
  /** Foreign obstacles (player, buses, two-wheelers): [{x, z, r, v?}] — vehicles stop behind them. */
  let obstacles = []
  const pedGrid = new Map()
  const PED_CELL = 8
  let deadlockClock = 0

  const motorLinks = net.links.filter(l => l.succ.length)
  const {planLoop, departNow, closingBehind, dock, makeStop} = createServiceOps({
    net,
    stats,
    buildPath: v => buildPath(v),
  })
  const bypass = createBypass({vehicles, gapSafe: (v, lane) => gapSafe(v, lane), R})

  function pickDestination(vehicle) {
    if (options.pickDestination) return options.pickDestination(vehicle, random)
    if (!motorLinks.length) return null
    for (let tries = 0; tries < 20; tries++) {
      const link = motorLinks[Math.floor(random() * motorLinks.length)]
      const d = Math.hypot(link.x - vehicle.x, link.z - vehicle.z)
      if (d > 250 && d < 1000) return link
    }
    return motorLinks[Math.floor(random() * motorLinks.length)] ?? null
  }

  /**
   * A reachable trip when no sampled destination routes: drive forward over legal links for
   * 400–1200 m (first step from the lane the vehicle is in), the end link becomes the destination.
   */
  function walkRoute(lane) {
    const target = 400 + random() * 800
    const route = [lane.link]
    const seen = new Set(route)
    let length = lane.len
    let options = lane.out
      .filter(c => !c.banned && c.to.link && !seen.has(c.to.link) && c.to.link.succ.length)
      .map(c => ({link: c.to.link, u: c.move === 'U'}))
    while (length < target && options.length) {
      const pool = options.filter(o => !o.u)
      const pick = (pool.length ? pool : options)[Math.floor(random() * (pool.length || options.length))]
      route.push(pick.link)
      seen.add(pick.link)
      length += pick.link.len
      options = pick.link.succ
        .filter(e => !seen.has(e.link) && e.link.succ.length)
        .map(e => ({link: e.link, u: e.cost >= 15}))
    }
    return route
  }

  /** Appends the next trip, starting from lane `lane` (the last link of the current route). */
  function extendRoute(vehicle, lane) {
    if (vehicle.loop) {
      // Fixed line (bus): the next lap, continuing after this link (docs/traffic-services.md).
      const loop = vehicle.loop
      const at = loop.indexOf(lane.link)
      const lap = at >= 0 ? [...loop.slice(at + 1), ...loop.slice(0, at + 1)] : loop
      vehicle.route = vehicle.route.slice(vehicle.routeAt).concat(lap)
      vehicle.routeAt = 0
      return
    }
    let route = null
    const goal = pickDestination(vehicle)
    if (goal) route = routeLinks(net, lane.link, goal, 1200)
    if (route && !connToward(lane, route[1])) route = null
    if (!route) {
      stats.routeFail++
      route = walkRoute(lane)
    }
    if (route.length < 2) return
    vehicle.route = vehicle.route.concat(route.slice(1))
    vehicle.goal = route[route.length - 1]
    // Keep the array short: drop links already driven.
    if (vehicle.routeAt > 64) {
      vehicle.route = vehicle.route.slice(vehicle.routeAt)
      vehicle.routeAt = 0
    }
  }

  function plan(vehicle, goal) {
    const lane = vehicle.edge.type === 'lane' ? vehicle.edge : vehicle.edge.to
    const start = lane.link
    if (!start) return false
    if (vehicle.loop) return planLoop(vehicle, start)
    let route = null
    for (let tries = 0; !route && tries < (goal ? 1 : 2); tries++) {
      goal = goal ?? pickDestination(vehicle)
      route = goal && routeLinks(net, start, goal, 6000)
      if (!route) goal = null
    }
    if (!route) {
      stats.routeFail++
      route = walkRoute(lane)
      goal = route[route.length - 1]
    }
    vehicle.route = route
    vehicle.routeAt = 0
    vehicle.goal = route.length > 1 ? goal : null
    vehicle.path = null
    return route.length > 1
  }

  /** Spawns a vehicle with its front at `s` on lane `laneId`. Returns null when there is no room. */
  function spawn({
    lane: laneId,
    s = 0,
    v = null,
    goal = null,
    length = 4.6,
    width = 1.8,
    kind = 'car',
    style = null,
    loop = null,
  }) {
    const lane = net.lanes.get(laneId)
    if (!lane || lane.internal) return null
    s = clamp(s, length, lane.junction && lane.stopS != null ? Math.max(length, lane.stopS - 3) : lane.len)
    for (const other of lane.occ) if (Math.abs(other.s - s) < length + other.length + 2) return null
    const f = style ?? 1 + (random() * 2 - 1) * R.styleSpread
    const vehicle = {
      id: nextId++,
      kind,
      length,
      width,
      edge: lane,
      s,
      v: 0,
      a: 0,
      x: 0,
      z: 0,
      yaw: 0,
      lateral: 0,
      lc: null,
      indicator: 'none',
      brake: false,
      intent: 'cruise',
      headway: range(random, R.headway) * (2 - f) ** 0.5,
      accel: R.accel * f,
      speedFactor: range(random, R.speedFactor),
      prep: range(random, R.lanePrep),
      stopMargin: range(random, R.redStopMargin),
      route: null,
      routeAt: 0,
      goal: null,
      path: null,
      prevEdge: null,
      committed: null,
      yellowGo: false,
      held: 0,
      react: 0,
      stoppedFor: 0,
      waitFor: null,
      waitKind: null,
      override: 0,
      pullOver: null,
      hazard: false,
      lastLcCheck: 0,
      arrivedAt: 0,
      loop: loop?.length ? loop : null,
    }
    vehicle.v = v ?? Math.min(lane.limit * vehicle.speedFactor, 8)
    insertOcc(lane, vehicle)
    vehicles.push(vehicle)
    plan(vehicle, goal)
    pose(vehicle)
    return vehicle
  }

  function insertOcc(edge, vehicle) {
    edge.occ.push(vehicle)
  }
  function removeOcc(edge, vehicle) {
    const i = edge.occ.indexOf(vehicle)
    if (i >= 0) edge.occ.splice(i, 1)
  }

  function remove(vehicle) {
    removeOcc(vehicle.edge, vehicle)
    if (vehicle.lc?.from) removeOcc(vehicle.lc.from, vehicle)
    const i = vehicles.indexOf(vehicle)
    if (i >= 0) vehicles.splice(i, 1)
  }

  // ---- path ahead -------------------------------------------------------------------------

  /** Next routed link after the vehicle's current one, or null at the route end. */
  function nextLink(vehicle, link) {
    const i = vehicle.route.indexOf(link, vehicle.routeAt)
    return i >= 0 && i + 1 < vehicle.route.length ? vehicle.route[i + 1] : null
  }

  /** Connector this lane should take toward `link` (null when the lane cannot). */
  function connToward(lane, link, after = undefined) {
    if (!link) return null
    let best = null
    let bestScore = -1
    for (const conn of lane.out) {
      if (conn.banned || conn.to.link !== link) continue
      // Prefer an exit lane that can carry on along the route, then one that goes anywhere.
      let score = conn.move === 'S' ? 1 : 0
      let any = false,
        onward = after === null
      for (const c of conn.to.out) {
        if (c.banned) continue
        any = true
        if (c.to.link === after) onward = true
      }
      if (any) score += 2
      if (after !== undefined && onward) score += 4
      if (score > bestScore) {
        best = conn
        bestScore = score
      }
    }
    return best
  }

  /** Lanes of `link` that can follow the route through the next `limit` metres without changing lanes. */
  function goodLanes(vehicle, link, ahead) {
    const cache = vehicle.goodCache
    if (cache && cache.link === link && cache.route === vehicle.route && cache.ahead === ahead) return cache.lanes
    const lanes = goodLanesRaw(vehicle, link, ahead)
    vehicle.goodCache = {link, route: vehicle.route, ahead, lanes}
    return lanes
  }

  function goodLanesRaw(vehicle, link, ahead) {
    const next = nextLink(vehicle, link)
    if (!next) return link.lanes
    const good = []
    for (const lane of link.lanes) {
      const conn = connToward(lane, next)
      if (!conn) continue
      if (conn.move === 'C' && ahead > 0 && !conn.merge) {
        // Follow continuation: the target lane must itself be good downstream.
        const down = goodLanesRaw(vehicle, next, ahead - next.len)
        if (down.includes(conn.to) || down.length === next.lanes.length) good.push(lane)
      } else if (!conn.merge) good.push(lane)
    }
    // Bus lanes: other vehicles only use them when nothing else goes their way.
    if (vehicle.kind !== 'bus' && good.some(l => !l.busOnly)) return good.filter(l => !l.busOnly)
    return good.length ? good : link.lanes
  }

  /** Builds the edge list ahead (current edge first) up to ~220 m. */
  function buildPath(vehicle) {
    const path = [vehicle.edge]
    let edge = vehicle.edge
    let dist = edge.len - vehicle.s
    let _link = edge.type === 'lane' ? edge.link : edge.to.link
    if (edge.type === 'conn') {
      path.push(edge.to)
      dist += edge.to.len
      edge = edge.to
    }
    while ((dist < 220 || path.length < 3) && path.length < 24) {
      let next = nextLink(vehicle, edge.link)
      if (!next && vehicle.extendedAt !== edge && vehicle.route[vehicle.route.length - 1] === edge.link) {
        // Trip ends on this link: chain the next trip from here (rules §3.1: always A→B, never a random walk).
        vehicle.extendedAt = edge
        extendRoute(vehicle, edge)
        next = nextLink(vehicle, edge.link)
      }
      const conn = connToward(edge, next, next ? nextLink(vehicle, next) : undefined)
      if (!conn) break // wrong lane (handled at the stop line) or route end
      path.push(conn)
      path.push(conn.to)
      dist += conn.len + conn.to.len
      edge = conn.to
      _link = edge.link
    }
    vehicle.path = path
    vehicle.pathAt = time
    return path
  }

  // ---- pedestrians ------------------------------------------------------------------------

  const nearObstacles = []
  /** Nearest obstacle within the corridor of the path ahead (≤ 60 m): {dist} to stop at, or null. */
  function obstacleAhead(vehicle, path, all = obstacles) {
    // Only obstacles within reach of the 60 m look-ahead matter (rt passes every player in the city).
    let list = all
    if (all.length > 8) {
      list = nearObstacles
      list.length = 0
      for (const o of all) if ((o.x - vehicle.x) ** 2 + (o.z - vehicle.z) ** 2 < 4900) list.push(o)
    }
    if (!list.length) return null
    let best = null
    let base = -vehicle.s
    const half = vehicle.width / 2
    for (const e of path) {
      if (base > 60) break
      const pts = e.type === 'lane' ? e.pts : e.poly.points
      let along = 0
      for (let i = 2; i < pts.length; i += 2) {
        const ax = pts[i - 2],
          az = pts[i - 1],
          sx = pts[i] - ax,
          sz = pts[i + 1] - az
        const segLen = Math.hypot(sx, sz)
        // Zero-length segments (coincident continuation ends) have no direction: every point would "hit".
        if (segLen < 0.05) continue
        const ux = sx / segLen,
          uz = sz / segLen
        for (const o of list) {
          // Moving obstacles with a heading (two-wheelers) only count when going our way: a crossing or
          // oncoming rider yields to us itself, and both waiting would deadlock.
          // A rider standing still, or already inside a junction box, can't give way: it counts whatever its heading.
          if (o.hx !== undefined && !o.inBox && (o.v ?? 1) > 0.5 && o.hx * vehicle.hx + o.hz * vehicle.hz < 0.3)
            continue
          const reach = o.half ?? o.r
          const t = (o.x - ax) * ux + (o.z - az) * uz
          if (t < -reach || t > segLen + reach) continue
          const slat = (o.z - az) * ux - (o.x - ax) * uz // right of the lane centre; swerving vehicles use their offset
          const lat = Math.abs(slat - (vehicle.bp?.stage ? vehicle.lateral : 0))
          // Riders alongside at the lane edge are not in front of us (Chinese mixed traffic).
          if (lat > half + o.r + (o.hx !== undefined ? -0.3 : 0.3)) continue
          // Other cars (shadow lanes) only count when their centre is ahead of ours.
          if (o.vehicle && base + along + t < -vehicle.length * 0.5) continue
          const d = base + along + t - reach - 1
          if (d < -vehicle.length * 0.5 || d > 60) continue
          if ((!best || d < best.dist) && o.vehicle !== vehicle) best = {dist: d, obstacle: o, lat: slat}
        }
        along += segLen
      }
      base += e.len
    }
    return best
  }

  function indexPeds(list) {
    peds = list ?? []
    pedGrid.clear()
    for (const p of peds) {
      const key = Math.floor(p.x / PED_CELL) * 100003 + Math.floor(p.z / PED_CELL)
      let cell = pedGrid.get(key)
      if (!cell) {
        cell = []
        pedGrid.set(key, cell)
      }
      cell.push(p)
    }
  }

  /** Is a pedestrian on (or stepping into) the vehicle's path where it crosses crosswalk `hit`? */
  function crosswalkBusy(hit, half) {
    const gx = Math.floor(hit.x / PED_CELL),
      gz = Math.floor(hit.z / PED_CELL)
    const cw = hit.cw
    for (let x = gx - 1; x <= gx + 1; x++)
      for (let z = gz - 1; z <= gz + 1; z++)
        for (const p of pedGrid.get(x * 100003 + z) ?? []) {
          if (pointSegDist(p.x, p.z, cw.ax, cw.az, cw.bx, cw.bz) > 3) continue
          // Shared with the pedestrian core (conflicts.mjs): on, or stepping into, our path.
          if (pedInPath(p, hit, half)) return p
        }
    return null
  }

  // ---- IDM --------------------------------------------------------------------------------

  function idm(vehicle, v0, gap, dv) {
    const a = vehicle.accel
    const b = R.comfortBrake
    const free = 1 - (vehicle.v / Math.max(v0, 0.1)) ** 4
    if (gap === Infinity) return a * free
    const sStar = R.minGap + Math.max(0, vehicle.v * vehicle.headway + (vehicle.v * dv) / (2 * Math.sqrt(a * b)))
    return a * (free - (sStar / Math.max(gap, 0.1)) ** 2)
  }

  /** IDM acceleration toward a standstill point `dist` metres ahead of the front bumper. */
  function stopAt(vehicle, v0, dist) {
    if (dist < -0.5) return Infinity
    const a = vehicle.accel,
      b = R.comfortBrake
    const gap = Math.max(dist + R.minGap * 0.5, 0.05)
    const sStar =
      R.minGap * 0.5 + vehicle.v * Math.min(vehicle.headway, 1.2) + (vehicle.v * vehicle.v) / (2 * Math.sqrt(a * b))
    const free = 1 - (vehicle.v / Math.max(v0, 0.1)) ** 4
    return a * (free - (sStar / gap) ** 2)
  }

  // ---- per-vehicle decision ---------------------------------------------------------------

  function signalOf(lane) {
    const J = lane.junction
    if (!J || J.signal == null) return null
    if (nightFlash(J.signal, time)) return null
    return signalColor(J.signal, lane.id, time)
  }

  /** Leader search along the path: returns {gap, dv, vehicle} or null. */
  function leaderOf(vehicle, path) {
    let ahead = 0
    let best = null
    for (let k = 0; k < path.length && ahead < 160; k++) {
      const edge = path[k]
      const base = k === 0 ? 0 : ahead
      for (const other of edge.occ) {
        if (other === vehicle) continue
        const front = k === 0 ? other.s - vehicle.s : base + other.s
        if ((k === 0 && other.s <= vehicle.s) || (k === 0 && bypass.beside(vehicle, other))) continue
        const gap = front - other.length
        if (!best || gap < best.gap) best = {gap, dv: vehicle.v - other.v, vehicle: other}
      }
      // Diverging connectors from the same lane share their first metres.
      if (edge.type === 'conn' && edge.from.out.length > 1)
        for (const sib of edge.from.out) {
          if (sib === edge) continue
          for (const other of sib.occ) {
            if (other === vehicle || other.edge !== sib || other.s > other.length * 2.5) continue
            if (k === 0 && other.s <= vehicle.s) continue
            const gap = (k === 0 ? other.s - vehicle.s : base + other.s) - other.length
            if (!best || gap < best.gap) best = {gap, dv: vehicle.v - other.v, vehicle: other}
          }
        }
      // Merging feeders (continuations / connectors into the same lane): nearer one goes first.
      if (k > 0) {
        for (const feeder of edge.feeders) {
          if (feeder === path[k - 1]) continue
          for (const other of feeder.occ) {
            if (other === vehicle || other.edge !== feeder) continue
            const otherDist = feeder.len - other.s
            const myDist = base
            if (otherDist > myDist || (otherDist === myDist && other.id > vehicle.id)) continue
            if (otherDist > 40) continue
            const gap = base - otherDist - other.length
            if (!best || gap < best.gap) best = {gap, dv: vehicle.v - other.v, vehicle: other}
          }
          // Lane drop (plain continuation merge): the merging car is still on the lane before the link.
          // Only 'C' links — junction turns are handled by the junction rules (cars may be waiting at red).
          if (feeder.type === 'conn' && feeder.move === 'C' && !path.includes(feeder.from))
            for (const other of feeder.from.occ) {
              if (other === vehicle || other.edge !== feeder.from) continue
              const otherDist = feeder.from.len - other.s + feeder.len
              if (otherDist > base || (otherDist === base && other.id > vehicle.id) || otherDist > 40) continue
              const gap = base - otherDist - other.length
              if (!best || gap < best.gap) best = {gap, dv: vehicle.v - other.v, vehicle: other}
            }
        }
      }
      if (best) break
      ahead = k === 0 ? edge.len - vehicle.s : ahead + edge.len
    }
    return best
  }

  let roomBlocker = null
  /** Free room (m) on the exit side of connector `conn` for one more vehicle. */
  function exitRoom(vehicle, conn, through = true) {
    let room = 0
    let lane = conn.to
    let start = 0
    let used = 0
    for (const other of conn.occ) if (other !== vehicle) used += other.length + R.minGap
    for (let hop = 0; hop < 3 && lane; hop++) {
      let nearest = Infinity
      for (const other of lane.occ)
        if (other !== vehicle && other.s - other.length < nearest) {
          nearest = other.s - other.length
          roomBlocker = other // who the box wait is on, also through a stub (deadlock chains)
        }
      if (nearest < Infinity) return start + nearest - used
      // A red light right after the exit: only the room up to that stop line counts.
      if (lane.junction && lane.stopS != null && signalOf(lane) === 'red') return start + lane.stopS - used
      start += lane.len
      room = start - used
      if (room > vehicle.length + R.minGap + 2) return room
      const next = lane.out.length === 1 ? lane.out[0] : null
      if (next?.move === 'C') {
        lane = next.to
        continue
      }
      // Short stub ending at the next junction: a vehicle that does not fit before that line only goes if it can
      // drive on through; otherwise its tail would stay in this box and lock the cross traffic.
      const via = through && lane.junction && vehicle.path?.find(e => e.type === 'conn' && e.from === lane)
      if (via && room < vehicle.length + R.minGap)
        return exitRoom(vehicle, via, false) < vehicle.length + R.minGap + 1 ? room : room + 1000
      break
    }
    return room + 1000
  }

  const stuck = o => o && o.v < 0.5 && o.stoppedFor > 2 && (o.waitKind === 'box' || o.waitKind === 'obstacle')
  const stuckWaiter = o => stuck(o) || (o.waitKind === 'follow' && o.v < 0.5 && o.stoppedFor > 2 && stuck(o.waitFor))
  /** Should `vehicle` (not yet committed) wait for conflicting traffic at connector `conn`? */
  function yieldTarget(vehicle, conn, distToLine) {
    const J = conn.junction
    if (!J) return null
    const myColor = signalOf(conn.from)
    const myClear =
      (distToLine + (conn.from.len - (conn.from.stopS ?? conn.from.len)) + vehicle.length) / Math.max(vehicle.v, 3)
    for (const {other, at, otherAt} of conn.conflicts) {
      const myEta = (distToLine + (conn.from.len - (conn.from.stopS ?? conn.from.len)) + at) / Math.max(vehicle.v, 3)
      // Committed vehicles on the other connector (inside the box) go first (art. 51), including
      // ones whose tail is still in the box after leaving it.
      for (const o of other.occ) {
        const left = otherAt - o.s
        if (left > -o.length - 1) return o
      }
      for (const o of other.to.occ) if (o.prevEdge === other && otherAt - (other.len + o.s) > -o.length - 1) return o
      // Vehicles past the other approach's stop line, about to enter.
      const approach = other.from
      for (const o of approach.occ) {
        if (o === vehicle || o.committed !== other) continue
        return o
      }
      // Approaching vehicles with priority.
      const otherColor = signalOf(approach)
      if (!mustYield(J, conn, other, myColor, otherColor)) continue
      if (otherColor === 'red' && other.move !== 'R') continue
      for (const o of approach.occ) {
        if (o === vehicle || o.planned !== other || o.committed) continue
        if (o.waitKind === 'yield' && o.waitFor && o.waitFor !== vehicle) continue
        if (o.waitKind === 'signal') continue
        // Stopped for room beyond the box, a blocker or the queue ahead: it will not enter soon. Waiting for it
        // closes gridlock rings; once it moves again it counts again (and yields to us if we have committed).
        if (stuckWaiter(o)) continue
        const dLine = (approach.stopS ?? approach.len) - o.s
        if (dLine > 70) continue
        const eta = (dLine + approach.len - (approach.stopS ?? approach.len) + otherAt) / Math.max(o.v, 2.5)
        if (eta < myClear + 2.5 || (o.v < 0.5 && dLine < 3)) {
          if (vehicle.override > 0 && o.override <= 0) continue
          return o
        }
        void myEta
      }
      // Short approach (back-to-back junctions): priority traffic may still be on the edge feeding it.
      if ((approach.stopS ?? approach.len) < 15)
        for (const feeder of approach.feeders)
          for (const o of feeder.occ) {
            if (o === vehicle || o.edge !== feeder || !o.path?.includes(other)) continue
            if (stuckWaiter(o)) continue
            const dLine = feeder.len - o.s + (approach.stopS ?? approach.len)
            if (dLine > 40) continue
            const eta = (dLine + approach.len - (approach.stopS ?? approach.len) + otherAt) / Math.max(o.v, 2.5)
            if (eta < myClear + 2.5) return o
          }
    }
    return null
  }

  /** Conflict check for committed vehicles inside the box: stop before the conflict point if the other is nearer in time. */
  function boxConflict(vehicle, conn, distToConnStart) {
    for (const {other, at, otherAt, merge} of conn.conflicts) {
      if (merge) continue
      const myDist = distToConnStart + at
      if (myDist < 0) continue
      for (let n = 0, total = other.occ.length + other.to.occ.length; n < total; n++) {
        const o = n < other.occ.length ? other.occ[n] : other.to.occ[n - other.occ.length]
        if (o.edge !== other && o.prevEdge !== other) continue
        const oDist = otherAt - (o.edge === other ? o.s : other.len + o.s)
        if (oDist < -o.length - 0.5) continue
        const myT = myDist / Math.max(vehicle.v, 1),
          oT = Math.max(oDist, 0) / Math.max(o.v, 1)
        if (oT < myT || (oT === myT && o.id < vehicle.id)) return {vehicle: o, dist: myDist - vehicle.width - 1.5}
      }
    }
    return null
  }

  function update(vehicle, dt) {
    // A line vehicle whose route lost the link it is on (route rewritten while it was between links): re-plan.
    const here = vehicle.edge.type === 'lane' ? vehicle.edge.link : null
    if (vehicle.loop && here && vehicle.route.indexOf(here, vehicle.routeAt) < 0) {
      planLoop(vehicle, here)
      vehicle.reroutedAt = null
    }
    if (!vehicle.path || time - vehicle.pathAt > 1) buildPath(vehicle)
    const path = vehicle.path
    const edge = vehicle.edge
    const _lane = edge.type === 'lane' ? edge : null
    const weatherF = (weather.rain ? R.rainFactor : 1) * (weather.night ? R.nightFactor : 1)
    let v0 = edge.limit * vehicle.speedFactor * weatherF
    let acc = idm(vehicle, v0, Infinity, 0)
    let intent = 'cruise'
    let waitFor = null
    let waitKind = null
    let indicator = 'none'
    const consider = (a, why, who = null, kind = null) => {
      if (a < acc) {
        acc = a
        intent = why
        waitFor = who
        waitKind = kind
      }
    }

    // 0. Foreign obstacles in the lane ahead (player, buses, two-wheelers).
    const hit = obstacles.length ? obstacleAhead(vehicle, path) : null
    if (hit) consider(stopAt(vehicle, v0, Math.max(hit.dist, 0)), 'follow', null, 'obstacle')
    const round = bypass.nearSwervers(vehicle) // someone going round a blocker nearby
    const out = round ? obstacleAhead(vehicle, path, round) : null
    if (out) consider(stopAt(vehicle, v0, Math.max(out.dist, 0)), 'follow', out.obstacle.vehicle, 'follow')

    // 0b. Cars on lanes the world pack draws on top of ours (different road, no junction between).
    let shadowCars = null
    for (const e of path) {
      if (e.type !== 'lane' || !e.shadows) continue
      for (const lane of e.shadows)
        for (const o of lane.occ) {
          if (o === vehicle) continue
          // Antisymmetric "who is ahead": along my heading, with an id tie-break when side by side.
          const ahead = (o.x - vehicle.x) * vehicle.hx + (o.z - vehicle.z) * vehicle.hz
          if (ahead < 0.3 && !(ahead > -0.3 && o.id < vehicle.id)) continue
          if (!shadowCars) shadowCars = []
          shadowCars.push({
            x: o.x,
            z: o.z,
            r: o.width / 2,
            half: o.length / 2,
            vehicle: o,
          })
        }
    }
    if (shadowCars) {
      const hit = obstacleAhead(vehicle, path, shadowCars)
      if (hit) consider(stopAt(vehicle, v0, Math.max(hit.dist, 0)), 'follow', hit.obstacle.vehicle, 'follow')
    }

    // 1. Leader.
    const leader = leaderOf(vehicle, path)
    if (leader) consider(idm(vehicle, v0, leader.gap, leader.dv), 'follow', leader.vehicle, 'follow')
    // 1b. Stopped behind a blocker that is not about to move: change lane or swerve round it (bypass.mjs).
    const swerving = bypass.step(vehicle, {hit, leader, dt, time})
    if (swerving) consider(idm(vehicle, Math.min(v0, bypass.PASS_SPEED), Infinity, 0), 'laneChange')

    // 2. Walk the path for speed limits, junctions, crosswalks.
    let dist = edge.len - vehicle.s
    for (let k = 0; k < path.length; k++) {
      const e = path[k]
      const startDist = k === 0 ? -vehicle.s : dist
      if (k > 0) {
        // Curve / turn speed limit at the edge start.
        if (e.type === 'conn' && e.limit < v0) {
          const target = e.limit * 0.92
          const allowed = Math.sqrt(target * target + 2 * R.comfortBrake * Math.max(startDist, 0))
          if (allowed < vehicle.v + 0.5)
            consider(Math.min(0, (allowed * allowed - vehicle.v * vehicle.v) / (2 * Math.max(startDist, 1))), 'turn')
          if (e.move === 'L' || e.move === 'U') indicator = startDist < 60 ? 'left' : indicator
          if (e.move === 'R') indicator = startDist < 60 ? 'right' : indicator
          if (e.move === 'U') intent = intent === 'cruise' ? 'uturn' : intent
        }
      } else if (e.type === 'conn') {
        if (e.move === 'L' || e.move === 'U') indicator = 'left'
        else if (e.move === 'R') indicator = 'right'
        if (e.limit < v0) {
          v0 = e.limit * 0.95
          if (vehicle.v > v0) acc = Math.min(acc, -R.comfortBrake)
        }
        acc = Math.min(acc, idm(vehicle, v0, Infinity, 0))
      }
      // Crosswalks.
      if (startDist + 0 < R.crosswalkSlowM + 20)
        for (const hit of e.crossings) {
          const d = startDist + hit.s
          if (d < -vehicle.length || d > R.crosswalkSlowM + 10) continue
          const busy = crosswalkBusy(hit, (e.width ?? e.from?.width ?? 3) / 2)
          if (busy && d > 0.5) {
            consider(stopAt(vehicle, v0, d - 3), 'crosswalk', null, 'crosswalk')
          } else if (busy && d <= 0.5 && d > -vehicle.length + 0.5 && vehicle.v > 0.5 && !vehicle.cwPassed?.has(hit)) {
            // Already on the crosswalk with a pedestrian in the path: counted at front crossing below.
          }
          if (d > 0 && d < R.crosswalkSlowM) {
            const cap = R.crosswalkKmh * KMH
            const allowed = Math.sqrt(cap * cap + 2 * R.comfortBrake * d)
            if (allowed < vehicle.v)
              consider((allowed * allowed - vehicle.v * vehicle.v) / (2 * Math.max(d, 1)), 'crosswalk')
          }
        }
      // Junction approach: a lane edge followed by a junction connector.
      if (e.type === 'lane' && e.junction && e.stopS != null) {
        const conn = path[k + 1]?.type === 'conn' ? path[k + 1] : null
        const lineDist = startDist + e.stopS
        if (k === 0 && vehicle.committed && vehicle.committed !== conn) vehicle.committed = null
        // Committed just before the line but held there (walkers on the crosswalk beyond it, a queue) when the
        // light changes: the front has not crossed the line, so the red applies (IDOK-1163).
        if (k === 0 && vehicle.committed && lineDist >= 0 && vehicle.v < 0.5) {
          const now = conn?.junction?.signal != null ? signalOf(e) : null
          if (now === 'red' || now === 'yellow') vehicle.committed = null
        }
        const committed = k === 0 && vehicle.committed === conn && conn
        if (!committed && lineDist < 120 && (lineDist > -0.5 || k === 0)) {
          // Past the line without having committed (spawned there, or pushed over): decide on the spot.
          const late = lineDist <= -0.5
          // Never a target behind the bumper: that would skip braking altogether.
          const stop = late ? Math.max(0, e.len - vehicle.s - 0.5) : Math.max(lineDist - vehicle.stopMargin, 0)
          if (!conn) {
            // Stale path (route changed since it was built): rebuild next tick.
            if (connToward(e, nextLink(vehicle, e.link))) vehicle.path = null
            // Wrong lane / route end at a junction: stop at the line, re-plan there.
            // Fixed line in the wrong lane with no room left to change: leave the line here, come back after.
            else if (
              vehicle.loop &&
              k === 0 &&
              vehicle.reroutedAt !== e &&
              (e.len - vehicle.s < 10 || lineDist < R.noChangeBeforeStop) &&
              !vehicle.lc
            )
              reroute(vehicle, e)
            else if (k === 0 && lineDist < 2 && vehicle.v < 1 && (vehicle.reroutedAt !== e || vehicle.stoppedFor > 8)) {
              vehicle.stoppedFor = 0
              reroute(vehicle, e)
            } else if (k > 0 && vehicle.reroutedAt !== e && lineDist < 60) reroute(vehicle, e)
            consider(stopAt(vehicle, v0, stop), 'yield', null, 'route')
            break
          }
          if (k === 0) vehicle.planned = conn
          const color = conn.junction?.signal != null ? signalOf(e) : null
          let blocked = false
          if (!late && (color === 'red' || (color === 'yellow' && !vehicle.yellowGo))) {
            if (color === 'yellow' && vehicle.yellowDecided !== e) {
              vehicle.yellowDecided = e
              vehicle.yellowGo = (vehicle.v * vehicle.v) / (2 * R.yellowBrake) > lineDist - 0.5
            }
            if (color === 'yellow' && vehicle.yellowGo) {
              // keep going
            } else if (conn.move === 'R' && color === 'red') {
              // Right turn on red: crawl, yield to released traffic and pedestrians.
              const cap = R.rtorKmh * KMH
              const allowed = Math.sqrt(cap * cap + 2 * R.comfortBrake * Math.max(lineDist, 0))
              if (allowed < vehicle.v)
                consider((allowed * allowed - vehicle.v * vehicle.v) / (2 * Math.max(lineDist, 1)), 'yield')
            } else {
              consider(stopAt(vehicle, v0, stop), 'signal', null, 'signal')
              blocked = true
            }
          } else if (color === 'green') vehicle.yellowDecided = null
          if (!blocked && lineDist < 45) {
            roomBlocker = null
            const who = yieldTarget(vehicle, conn, Math.max(lineDist, 0))
            if (who) {
              consider(stopAt(vehicle, v0, stop), 'yield', who, 'yield')
              blocked = true
            } else if (
              !(vehicle.override > 0) &&
              // Tail still in the box behind (long vehicle on a stub): moving on beats standing in it.
              exitRoom(vehicle, conn, !(vehicle.prevEdge?.type === 'conn' && vehicle.s < vehicle.length)) <
                vehicle.length + R.minGap + 1
            ) {
              consider(stopAt(vehicle, v0, stop), 'yield', roomBlocker ?? firstOn(conn.to), 'box')
              blocked = true
            }
          }
          if (k === 0 && !blocked && (late || lineDist < 1.5 + vehicle.v * dt + 0.2)) vehicle.committed = conn
          if (blocked) break
        }
      }
      // Inside the box: conflict points with other committed traffic.
      if (e.type === 'conn' && e.junction && k <= 1) {
        const c = boxConflict(vehicle, e, startDist)
        if (c && c.dist > -0.5) consider(stopAt(vehicle, v0, c.dist), 'yield', c.vehicle, 'box')
      }
      if (k > 0) dist += e.len
      else dist = e.len - vehicle.s
      if (dist > 200) break
    }
    // End of path (route end / dead end without reverse lane): stop at the end.
    const last = path[path.length - 1]
    const endDist = dist
    if (last && last.type === 'lane' && !last.out.some(c => !c.banned) && endDist < 80)
      consider(stopAt(vehicle, v0, endDist - 1), 'stop')

    // 3. Pull-over (temporary stop, art. 63) and service stops (bus stops, taxi pick-up): docs/traffic-services.md.
    const po = vehicle.pullOver
    if (po) {
      if (po.stage === 'approach') {
        const d = po.dist(vehicle)
        if (d != null) {
          consider(stopAt(vehicle, v0, d), 'stop')
          if (po.curb && !vehicle.lc) vehicle.lateral = po.curb * clamp(1 - d / 20, 0, 1)
        }
        // Service stops (bus stop, taxi pick-up) count as reached once the vehicle has stood still for a moment
        // anywhere within SERVICE_DOCK_M before the point: a player standing at the stop, a bus already docked
        // there or a short queue must not keep it from opening its doors (docs/traffic-services.md).
        po.still = d != null && vehicle.v < 0.2 ? (po.still ?? 0) + dt : 0
        const short = po.service && d != null && d < SERVICE_DOCK_M && po.still >= SERVICE_DOCK_WAIT
        if (d != null && ((d < 0.6 && vehicle.v < 0.2) || short)) {
          po.stage = 'stopped'
          po.until = time + po.duration
          if (d < 0.6 && po.curb) vehicle.lateral = po.curb
          else po.curb = vehicle.lateral // short of the point: stay where it is, pull out from there
        } else if (d == null && po.seen) vehicle.pullOver = null // went past (other lane / re-routed)
        if (d != null) po.seen = true
        indicator = 'right'
      } else if (po.stage === 'stopped') {
        consider(-R.emergencyBrake, 'stop')
        if (po.service) indicator = 'right'
        else vehicle.hazard = true
        if (time >= po.until) departNow(vehicle)
      } else if (po.stage === 'depart') {
        // Left indicator first, then pull out only when nothing is closing in from behind (yield to
        // following traffic); followers that can stop hold back for us (see "give room" below).
        po.t += dt
        indicator = 'left'
        if (po.t < R.laneChangeSignal || closingBehind(vehicle)) consider(-R.emergencyBrake, 'stop')
        else {
          vehicle.pullOver = null
          vehicle.curbOut = po.curb ? 15 : 0
        }
      }
    } else if (vehicle.curbOut > 0 && !vehicle.lc) {
      vehicle.curbOut = Math.max(0, vehicle.curbOut - vehicle.v * dt)
      vehicle.lateral = vehicle.curb * (vehicle.curbOut / 15)
      if (vehicle.curbOut > 0) indicator = 'left'
    }
    // Give room to a bus / pulled-over car signalling to pull out ahead of us: hold back, don't overtake.
    const pullingOut = leader && (leader.vehicle.pullOver?.stage === 'depart' || leader.vehicle.curbOut > 0)
    if (pullingOut && leader.gap < 30) {
      // Stopped: stay put until it has gone; moving: stop well back.
      if (vehicle.v < 1) consider(vehicle.v > 0.05 ? -R.comfortBrake : 0, 'yield', leader.vehicle, 'yield')
      else consider(stopAt(vehicle, v0, Math.max(leader.gap - 4, 0)), 'yield', leader.vehicle, 'yield')
      vehicle.noOvertake = time + 2
    }

    if (vehicle.hold) consider(vehicle.v > 0.05 ? -R.emergencyBrake : 0, 'stop')

    // 4. Lane changes.
    laneChange(vehicle, path, v0)
    if (vehicle.lc) indicator = vehicle.lc.dir < 0 ? 'left' : 'right'
    if (vehicle.lc && vehicle.lc.stage === 'signal') intent = intent === 'cruise' ? 'laneChange' : intent
    if (vehicle.lc && vehicle.lc.stage === 'move') intent = 'laneChange'
    if (swerving) indicator = bypass.indicator(vehicle)

    // 5. Start-up wave: a stopped vehicle waits its reaction time before moving off.
    if (vehicle.v < 0.3 && acc > 0.2) {
      if (vehicle.react <= 0) {
        const head = !leader || leader.gap > 8
        vehicle.react = range(random, head ? R.reactionHead : R.reactionFollow)
        vehicle.held = 0
      }
      vehicle.held += dt
      if (vehicle.held < vehicle.react) acc = 0
    } else if (vehicle.v >= 0.3) vehicle.react = 0

    acc = clamp(acc, -R.emergencyBrake, vehicle.accel)
    vehicle.a = acc
    vehicle.intent = vehicle.v < 0.3 && intent === 'cruise' ? 'stop' : intent
    vehicle.waitFor = vehicle.v < 0.5 ? waitFor : null
    vehicle.waitKind = vehicle.v < 0.5 ? waitKind : null
    vehicle.indicator = vehicle.hazard ? 'hazard' : indicator
    vehicle.brake = acc < -R.brakeLight || vehicle.v < 0.1
  }

  function firstOn(lane) {
    let best = null
    for (const o of lane.occ) if (!best || o.s < best.s) best = o
    return best
  }

  function reroute(vehicle, lane, prefer = null) {
    // Missed the junction lane: take any legal connector and re-plan from its exit (rules §3.1).
    const options = lane.out.filter(c => !c.banned && c.to.link)
    vehicle.reroutedAt = lane
    if (!options.length) return
    const conn = prefer ?? options.find(c => c.move === 'S') ?? options.find(c => c.move === 'R') ?? options[0]
    if (vehicle.loop) {
      // Fixed line: the first exit (straight, right, others) from which the line can be rejoined.
      const tries = [conn, ...options.filter(c => c !== conn)]
      if (!tries.some(c => planLoop(vehicle, c.to.link, lane.link))) vehicle.route = [conn.to.link]
      vehicle.route.unshift(lane.link)
      vehicle.routeAt = 0
      vehicle.path = null
      stats.reroutes++
      return
    }
    const at = vehicle.route.indexOf(lane.link, vehicle.routeAt)
    const prefix = at >= 0 ? vehicle.route.slice(0, at + 1) : [lane.link]
    if (at < 0) vehicle.routeAt = 0
    const rest = vehicle.goal ? routeLinks(net, conn.to.link, vehicle.goal, 6000) : null
    vehicle.route = [...prefix, ...(rest ?? [conn.to.link])]
    if (!rest) vehicle.goal = conn.to.link
    vehicle.path = null
    stats.reroutes++
  }

  // ---- lane change (MOBIL) ----------------------------------------------------------------

  function accelWith(vehicle, lane, s, v0) {
    // IDM acceleration of a vehicle at `s` on `lane` following the nearest vehicle ahead on that lane.
    let best = null
    for (const o of lane.occ) if (o !== vehicle && o.s > s && (!best || o.s < best.s)) best = o
    if (!best) return {a: idm(vehicle, v0, Infinity, 0), leader: null}
    return {
      a: idm(vehicle, v0, best.s - best.length - s, vehicle.v - best.v),
      leader: best,
    }
  }

  function followerOn(lane, s, except) {
    let best = null
    for (const o of lane.occ) if (o !== except && o.s <= s && (!best || o.s > best.s)) best = o
    return best
  }

  function gapSafe(vehicle, target) {
    const s = vehicle.s
    for (const o of target.occ) {
      if (o === vehicle) continue
      if (o.s > s - vehicle.length - 1.5 && o.s - o.length < s + 1.5) return false
    }
    const follower = followerOn(target, s, vehicle)
    if (follower) {
      const gap = s - vehicle.length - follower.s
      const a = idm(follower, target.limit * follower.speedFactor, gap, follower.v - vehicle.v)
      if (a < -R.safeBrake) return false
    }
    const mine = accelWith(vehicle, target, s, target.limit * vehicle.speedFactor)
    return mine.a > -R.safeBrake
  }

  function laneChange(vehicle, path, v0) {
    const lane = vehicle.edge
    if (vehicle.lc) {
      const lc = vehicle.lc
      if (lc.stage === 'signal') {
        lc.t += lastDt
        if (lane !== lc.from || lane.type !== 'lane') {
          vehicle.lc = null
          return
        }
        if (
          lc.t >= lc.signal &&
          gapSafe(vehicle, lc.to) &&
          lane.len - vehicle.s > 6 &&
          vehicle.s > vehicle.length + 1
        ) {
          // Start the lateral move: switch lanes now, ease the lateral offset to 0.
          removeOcc(lane, vehicle)
          insertOcc(lc.to, vehicle)
          insertOcc(lane, vehicle) // still straddles the old lane for the first half
          vehicle.edge = lc.to
          vehicle.lateral = lane.offset - lc.to.offset
          lc.stage = 'move'
          lc.t = 0
          lc.start = vehicle.lateral
          vehicle.path = null
          stats.laneChanges++
        } else if (lc.t > 12) vehicle.lc = null
      } else {
        lc.t += lastDt
        const u = clamp(lc.t / lc.duration, 0, 1)
        const smooth = u * u * (3 - 2 * u)
        vehicle.lateral = lc.start * (1 - smooth)
        if (u > 0.5 && lc.from.occ.includes(vehicle)) removeOcc(lc.from, vehicle)
        if (u >= 1) {
          vehicle.lateral = 0
          vehicle.lc = null
        }
        if (vehicle.edge !== lc.to) {
          removeOcc(lc.from, vehicle)
          vehicle.lateral = 0
          vehicle.lc = null
        }
      }
      return
    }
    if (lane.type !== 'lane' || lane.siblings.length < 2 || vehicle.bp?.stage) return
    const toLine = lane.junction && lane.stopS != null ? lane.stopS - vehicle.s : lane.len - vehicle.s
    if (lane.junction && toLine < R.noChangeBeforeStop) return
    if (lane.len - vehicle.s < 10) return
    // Mandatory: route needs another lane within the preparation distance.
    const good = goodLanes(vehicle, lane.link, vehicle.prep)
    let target = null
    let mandatory = false
    const po = vehicle.pullOver
    if (po?.stage === 'approach' && po.lane.link === lane.link && po.lane !== lane && po.s - vehicle.s > 12) {
      target = lane.siblings[lane.idx + Math.sign(po.lane.idx - lane.idx)]
      mandatory = true
    } else if (po && po.stage !== 'approach') return
    if (!good.includes(lane)) {
      const distToNeed = distanceToNextJunction(vehicle, path)
      if (distToNeed < vehicle.prep + 40) {
        const best = good.reduce((p, q) => (Math.abs(q.idx - lane.idx) < Math.abs(p.idx - lane.idx) ? q : p), good[0])
        target = lane.siblings[lane.idx + Math.sign(best.idx - lane.idx)]
        mandatory = true
      }
    }
    if (!target && time - vehicle.lastLcCheck > 1.5 && !(vehicle.noOvertake > time)) {
      vehicle.lastLcCheck = time + random() * 0.5
      const cur = accelWith(vehicle, lane, vehicle.s, v0).a
      let bestGain = R.mobilThreshold
      for (const dir of [-1, 1]) {
        const cand = lane.siblings[lane.idx + dir]
        if (!cand || !good.includes(cand) || (cand.busOnly && vehicle.kind !== 'bus')) continue
        const mine = accelWith(vehicle, cand, vehicle.s, v0).a
        const oldFollower = followerOn(lane, vehicle.s, vehicle)
        const newFollower = followerOn(cand, vehicle.s, vehicle)
        let others = 0
        if (newFollower) {
          const gap = vehicle.s - vehicle.length - newFollower.s
          others +=
            idm(newFollower, cand.limit, gap, newFollower.v - vehicle.v) -
            accelWith(newFollower, cand, newFollower.s, cand.limit).a
        }
        if (oldFollower) others -= 0 // old follower gains: ignore (conservative)
        const gain = mine - cur + R.mobilPoliteness * others + (dir > 0 ? R.mobilKeepRight : -R.mobilKeepRight)
        if (gain > bestGain && (vehicle.v > 3 || dir > 0)) {
          bestGain = gain
          target = cand
        }
      }
    }
    if (!target) return
    vehicle.lc = {
      stage: 'signal',
      from: lane,
      to: target,
      dir: target.idx < lane.idx ? -1 : 1,
      t: 0,
      signal: lerp(R.laneChangeSignal, R.laneChangeSignalMax, random()),
      duration: range(random, R.laneChangeDuration),
      mandatory,
    }
  }

  function distanceToNextJunction(vehicle, path) {
    let d = -vehicle.s
    for (const e of path) {
      if (e.type === 'lane') {
        if (e.junction && e.stopS != null) return d + e.stopS
        d += e.len
      } else d += e.len
    }
    return d
  }

  // ---- motion -----------------------------------------------------------------------------

  let lastDt = 0
  function advance(vehicle, dt) {
    const before = vehicle.v
    const v = Math.max(0, vehicle.v + vehicle.a * dt)
    let ds = (before + v) * 0.5 * dt
    if (vehicle.a < 0 && v === 0) ds = before > 0 ? (before * before) / (2 * -vehicle.a) : 0
    vehicle.v = v
    let s = vehicle.s + ds
    // Violation probes before moving across edges.
    const edge = vehicle.edge
    if (edge.type === 'lane' && edge.junction && edge.stopS != null && edge.junction.signal != null) {
      const line = edge.stopS
      if (vehicle.s <= line && s > line) {
        const conn = vehicle.committed ?? vehicle.planned
        const color = signalOf(edge)
        // Past the line on green/yellow: the car is in the junction now (art. 51), whatever it meets next.
        if (color !== 'red' && conn && !vehicle.committed) vehicle.committed = conn
        if (color === 'red' && conn?.move !== 'R' && !vehicle.yellowGo) {
          stats.redRun++
          events.push({
            type: 'violation',
            kind: 'redRun',
            vehicle: vehicle.id,
            x: vehicle.x,
            z: vehicle.z,
            time,
          })
        }
      }
    }
    for (const hit of edge.crossings) {
      if (vehicle.s < hit.s && s >= hit.s) {
        const p = crosswalkBusy(hit, (edge.width ?? 3) / 2)
        if (p && Math.hypot(p.x - hit.x, p.z - hit.z) <= (edge.width ?? 3) / 2 + 0.6) {
          stats.crosswalk++
          events.push({
            type: 'violation',
            kind: 'crosswalk',
            vehicle: vehicle.id,
            ped: p.id ?? null,
            x: hit.x,
            z: hit.z,
            time,
          })
        }
      }
    }
    while (s >= vehicle.edge.len) {
      const cur = vehicle.edge
      const path = vehicle.path ?? buildPath(vehicle)
      const k = path.indexOf(cur)
      let next = k >= 0 ? path[k + 1] : null
      if (!next) {
        // Route end: pick a new destination and continue; stop at a true end.
        if (cur.type === 'lane' && !vehicle.chained) {
          vehicle.chained = true
          if (vehicle.loop) reroute(vehicle, cur)
          else plan(vehicle)
          const p2 = buildPath(vehicle)
          next = p2[1]
        }
        if (!next) {
          s = cur.len
          vehicle.v = 0
          break
        }
      }
      s -= cur.len
      removeOcc(cur, vehicle)
      if (vehicle.lc) {
        removeOcc(vehicle.lc.from, vehicle)
        vehicle.lc = null
        vehicle.lateral = 0
      }
      vehicle.prevEdge = cur
      vehicle.edge = next
      insertOcc(next, vehicle)
      if (next.type === 'lane') {
        const i = vehicle.route.indexOf(next.link, vehicle.routeAt)
        if (i >= 0) vehicle.routeAt = i
        vehicle.committed = null
        vehicle.chained = false
        vehicle.yellowGo = false
        vehicle.yellowDecided = null
        if (vehicle.routeAt >= vehicle.route.length - 1) vehicle.arrivedAt = time
      } else if (next.move === 'U') stats.uturns++
      vehicle.path = null
    }
    vehicle.s = s
    // Stop-line overrun: stopped for red beyond the line.
    pose(vehicle)
  }

  const tmp = {x: 0, z: 0, dx: 1, dz: 0}
  function edgePose(edge, s, out) {
    if (edge.type === 'lane') {
      out.x = edge.ax + edge.dx * s
      out.z = edge.az + edge.dz * s
      out.dx = edge.dx
      out.dz = edge.dz
      return out
    }
    return polyPose(edge.poly, s, out)
  }
  function heightOf(edge, s) {
    if (edge.type === 'conn') {
      const a = heightOf(edge.from, edge.from.len),
        b = heightOf(edge.to, 0)
      return a == null || b == null ? (a ?? b) : lerp(a, b, clamp(s / edge.len, 0, 1))
    }
    const h = edge.heights
    if (!h || h.length < 2) return null
    const t = clamp((edge.trim + s) / edge.fullLen, 0, 1)
    if (t <= h[0]) return h[1]
    for (let i = 2; i < h.length; i += 2)
      if (t <= h[i]) return lerp(h[i - 1], h[i + 1], (t - h[i - 2]) / Math.max(h[i] - h[i - 2], 1e-6))
    return h[h.length - 1]
  }

  function pose(vehicle) {
    const half = vehicle.length / 2
    let s = vehicle.s - half
    let edge = vehicle.edge
    if (s < 0 && vehicle.prevEdge) {
      edge = vehicle.prevEdge
      s += edge.len
    }
    edgePose(edge, Math.max(0, s), tmp)
    let x = tmp.x,
      z = tmp.z
    // Heading from rear axle to front bumper for smooth turns.
    const fx = tmp.dx,
      fz = tmp.dz
    edgePose(vehicle.edge, vehicle.s, tmp)
    let hx = tmp.x - x,
      hz = tmp.z - z
    const hl = Math.hypot(hx, hz)
    if (hl > 0.5) {
      hx /= hl
      hz /= hl
    } else if (fx || fz) {
      hx = fx
      hz = fz
    } else if (tmp.dx || tmp.dz) {
      // Rear on a zero-length connector piece: the front edge's direction.
      hx = tmp.dx
      hz = tmp.dz
    } else if (vehicle.hx || vehicle.hz) {
      hx = vehicle.hx
      hz = vehicle.hz
    } else {
      hx = vehicle.edge.dx ?? 1
      hz = vehicle.edge.dz ?? 0
    }
    if (vehicle.lateral) {
      x += -hz * vehicle.lateral
      z += hx * vehicle.lateral
    }
    vehicle.x = x
    vehicle.z = z
    vehicle.y = heightOf(edge, Math.max(0, s))
    vehicle.hx = hx
    vehicle.hz = hz
    vehicle.yaw = Math.atan2(hz, hx)
  }

  // ---- deadlocks --------------------------------------------------------------------------

  function deadlocks(dt) {
    for (const v of vehicles) {
      if (v.v < 0.3 && v.waitKind && v.waitKind !== 'signal' && v.pullOver?.stage !== 'stopped') v.stoppedFor += dt
      else v.stoppedFor = 0
      if (v.override > 0) v.override -= dt
    }
    deadlockClock += dt
    if (deadlockClock < 1) return
    deadlockClock = 0
    const seen = new Set()
    for (const start of vehicles) {
      if (start.stoppedFor < 5 || seen.has(start)) continue
      // Follow the wait-for chain.
      const chain = []
      const onChain = new Set()
      let cur = start
      while (cur && cur.stoppedFor > 2 && !onChain.has(cur) && chain.length < 40) {
        chain.push(cur)
        onChain.add(cur)
        cur = cur.waitFor
      }
      for (const v of chain) seen.add(v)
      if (!cur || !onChain.has(cur)) {
        // No cycle: a long wait out of view still gets the last resort.
        if (start.stoppedFor > R.deadlockOutOfView * 2 && start.waitKind !== 'follow') level3(start)
        continue
      }
      const cycle = chain.slice(chain.indexOf(cur))
      // Level 2: the longest waiter that is only yielding goes first; otherwise re-route one.
      const yielding = cycle.filter(v => v.waitKind === 'yield' || v.waitKind === 'box')
      // A long vehicle stopped with its tail still in the box behind it goes first: that tail is what the ring waits on.
      const tail = cycle.find(v => v.waitKind === 'box' && v.prevEdge?.type === 'conn' && v.s < v.length)
      const pick = tail ?? (yielding.length ? yielding : cycle).reduce((p, q) => (q.stoppedFor > p.stoppedFor ? q : p))
      // A ring of short blocks (everyone turning the same way) only opens when one of them takes another exit
      // that has room. In view nothing is ever removed, so keep trying there (IDOK: buses jamming the street).
      const exit = cycle.reduce((found, v) => found ?? freeExit(v), null)
      const inView = !cycle.some(v => !visible(v.x, v.z))
      if (pick.override <= 0 && (pick.stoppedFor < R.deadlockOutOfView || inView)) {
        if (exit) reroute(exit.vehicle, exit.vehicle.edge, exit.conn)
        else if (pick.waitKind === 'yield' || pick === tail) pick.override = 4
        else if (pick.edge.type === 'lane' && pick.edge.junction) reroute(pick, pick.edge)
        stats.deadlockL2++
        events.push({
          type: 'deadlock',
          level: 2,
          vehicle: pick.id,
          x: pick.x,
          z: pick.z,
          wait: pick.stoppedFor,
          time,
        })
      } else if (pick.stoppedFor >= R.deadlockOutOfView) level3(pick, cycle)
    }
  }

  /** A connector other than the planned one out of the stop line `v` waits at, with room for it beyond. */
  function freeExit(v) {
    if (v.waitKind !== 'box' || v.edge.type !== 'lane' || !v.edge.junction || v.lc) return null
    for (const conn of v.edge.out)
      if (conn !== v.planned && !conn.banned && conn.to.link && exitRoom(v, conn, false) > v.length + R.minGap + 1)
        return {vehicle: v, conn}
    return null
  }

  function level3(pick, cycle = [pick]) {
    const candidate = cycle.find(v => !visible(v.x, v.z))
    if (!candidate) return
    stats.deadlockL3++
    stats.deadlockWait += candidate.stoppedFor
    events.push({
      type: 'deadlock',
      level: 3,
      vehicle: candidate.id,
      x: candidate.x,
      z: candidate.z,
      wait: candidate.stoppedFor,
      time,
    })
    remove(candidate)
    candidate.removed = 'deadlock'
  }

  // ---- step -------------------------------------------------------------------------------

  /** Advances every vehicle by `dt` seconds at world time `timeSec`; `peds` = [{x, z, vx?, vz?}]. */
  function step(dt, {time: t = time + dt, peds: pedList = null, obstacles: obstacleList = null} = {}) {
    time = t
    lastDt = dt
    if (pedList) indexPeds(pedList)
    if (obstacleList) obstacles = obstacleList
    // Level of detail (host-set, rt only): `lodSkip` vehicles sit this step out, `lodScale` steps
    // them by a multiple of dt so they keep their real speed at a lower update rate.
    bypass.collect()
    for (const vehicle of vehicles) if (!vehicle.lodSkip) update(vehicle, dt * (vehicle.lodScale ?? 1))
    for (const vehicle of vehicles.slice()) if (!vehicle.lodSkip) advance(vehicle, dt * (vehicle.lodScale ?? 1))
    // Stop-line overrun check: stationary on red past the line (not committed).
    for (const vehicle of vehicles) {
      const e = vehicle.edge
      if (
        vehicle.v < 0.05 &&
        e.type === 'lane' &&
        e.junction?.signal != null &&
        e.stopS != null &&
        !vehicle.committed &&
        // Back-to-back junctions: out of the previous box onto an approach whose stop line sits at its
        // very start — there was no line to stop at, so this is not an overrun.
        !(vehicle.prevEdge?.type === 'conn' && e.stopS < 1)
      ) {
        if (vehicle.s > e.stopS + 0.3 && vehicle.s < e.len && signalOf(e) === 'red' && !vehicle.overrun) {
          vehicle.overrun = true
          stats.stopLine++
          events.push({
            type: 'violation',
            kind: 'stopLine',
            vehicle: vehicle.id,
            x: vehicle.x,
            z: vehicle.z,
            time,
          })
        }
      } else vehicle.overrun = false
    }
    deadlocks(dt)
  }

  /** Is a temporary stop allowed at `s` on lane `laneId` (art. 63: 30 m from junctions, crosswalks, bus stops)? */
  function stopAllowed(laneId, s) {
    const lane = typeof laneId === 'object' ? laneId : net.lanes.get(laneId)
    if (!lane) return false
    const x = lane.ax + lane.dx * s,
      z = lane.az + lane.dz * s
    const r = R.noStopRadius
    if (lane.junction && lane.stopS != null && lane.stopS - s < r) return false
    for (const feeder of lane.feeders) if (feeder.type === 'conn' && feeder.junction && s < r) return false
    for (const hit of lane.crossings) if (Math.abs(hit.s - s) < r) return false
    for (const cw of net.crosswalks) if (pointSegDist(x, z, cw.ax, cw.az, cw.bx, cw.bz) < r) return false
    for (const stop of net.busStops) if (Math.hypot(stop.x - x, stop.z - z) < r) return false
    for (const J of net.junctions) if (!J.pseudo && Math.hypot(J.x - x, J.z - z) < r) return false
    return true
  }

  /** Asks a vehicle to pull over at the first legal spot ≥ `minAhead` m ahead and wait `duration` s. */
  function pullOver(vehicle, duration = 20, minAhead = 15) {
    const path = vehicle.path ?? buildPath(vehicle)
    let d = -vehicle.s
    for (const e of path) {
      if (e.type === 'lane' && e.idx === e.siblings.length - 1) {
        for (let s = Math.max(vehicle.length, -d + minAhead); s < e.len - 1; s += 2)
          if (stopAllowed(e, s)) {
            vehicle.pullOver = makeStop(e, s, duration)
            return {lane: e.id, s}
          }
      }
      d += e.len
    }
    return null
  }

  return {
    net,
    vehicles,
    stats,
    get time() {
      return time
    },
    set weather(value) {
      Object.assign(weather, value)
    },
    spawn,
    remove,
    /** Holds a vehicle still (host command, e.g. traffic duty or tests) until released. */
    hold(vehicle, on = true) {
      vehicle.hold = on
    },
    step,
    plan,
    stopAllowed,
    pullOver,
    dock,
    /** Ends a stop now (service stop: start pulling out; pull-over: drive on). */
    depart: departNow,
    _debug: {
      obstacleAhead: (v, list) => obstacleAhead(v, v.path, list),
      buildPath: v => buildPath(v),
      connToward: (l, k) => connToward(l, k),
      nextLink: (v, k) => nextLink(v, k),
    },
    drainEvents() {
      return events.splice(0, events.length)
    },
    /** Snapshot for renderers / admin (plain objects). */
    snapshot() {
      return vehicles.map(v => ({
        id: v.id,
        kind: v.kind,
        x: v.x,
        y: v.y,
        z: v.z,
        yaw: v.yaw,
        v: v.v,
        lane: v.edge.type === 'lane' ? v.edge.id : v.edge.to.id,
        conn: v.edge.type === 'conn' ? v.edge.move : null,
        indicator: v.indicator,
        brake: v.brake,
        intent: v.intent,
      }))
    },
  }
}

export {INTENTS}
