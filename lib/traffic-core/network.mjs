// IDOK-1162 — traffic-core network: lanes, junction connectors, conflict points and routing for the
// vehicle driver (`vehicles.mjs`). Pure ES module shared by the browser, rt and node tests.
// See docs/traffic-vehicles.md.

export const KMH = 1 / 3.6

/** Engineering constants (rules doc §3). */
export const VEHICLE_RULES = Object.freeze({
  headway: [1.2, 1.8],
  minGap: 2,
  comfortBrake: 2.5,
  emergencyBrake: 6,
  accel: 1.4,
  styleSpread: 0.15,
  speedFactor: [0.85, 1.05],
  rainFactor: 0.85,
  nightFactor: 0.95,
  turnKmh: 30,
  uturnKmh: 15,
  crosswalkKmh: 30,
  crosswalkSlowM: 30,
  yellowBrake: 3.5,
  redStopMargin: [0.5, 1.5],
  reactionHead: [0.8, 1.5],
  reactionFollow: [0.5, 1.0],
  laneChangeSignal: 1.5,
  laneChangeSignalMax: 2.5,
  laneChangeDuration: [2, 3],
  lanePrep: [80, 150],
  noChangeBeforeStop: 30,
  mobilPoliteness: 0.3,
  mobilThreshold: 0.3,
  mobilKeepRight: 0.25,
  safeBrake: 4,
  noStopRadius: 30,
  deadlockOutOfView: 30,
  brakeLight: 1,
  rtorKmh: 12,
})

const MOVES = ['L', 'U', 'S', 'R']
const CLS_RANK = {
  motorway: 6,
  motorway_link: 6,
  trunk: 5,
  trunk_link: 5,
  primary: 4,
  primary_link: 4,
  secondary: 3,
  secondary_link: 3,
  tertiary: 2,
  tertiary_link: 2,
  unclassified: 1,
  residential: 1,
  service: 0,
  living_street: 0,
}

/** Deterministic RNG (mulberry32). */
export function rng(seed = 1) {
  let a = seed >>> 0 || 1
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

export const lerp = (a, b, t) => a + (b - a) * t
export const range = (random, [a, b]) => a + (b - a) * random()
export const clamp = (v, a, b) => (v < a ? a : Math.min(v, b))

function segCross(ax, az, bx, bz, cx, cz, dx, dz) {
  const rX = bx - ax,
    rZ = bz - az,
    sX = dx - cx,
    sZ = dz - cz
  const den = rX * sZ - rZ * sX
  if (Math.abs(den) < 1e-9) return null
  const t = ((cx - ax) * sZ - (cz - az) * sX) / den
  const u = ((cx - ax) * rZ - (cz - az) * rX) / den
  return t >= 0 && t <= 1 && u >= 0 && u <= 1 ? t : null
}

export function pointSegDist(px, pz, ax, az, bx, bz) {
  const dx = bx - ax,
    dz = bz - az
  const l2 = dx * dx + dz * dz
  const t = l2 > 0 ? clamp(((px - ax) * dx + (pz - az) * dz) / l2, 0, 1) : 0
  return Math.hypot(px - (ax + dx * t), pz - (az + dz * t))
}

// ---------------------------------------------------------------------------------------------
// Network

/** Polyline helper: points flat [x,z,…] → cumulative lengths. */
function polyline(points) {
  const n = points.length / 2
  const cum = new Float64Array(n)
  for (let i = 1; i < n; i++)
    cum[i] = cum[i - 1] + Math.hypot(points[2 * i] - points[2 * i - 2], points[2 * i + 1] - points[2 * i - 1])
  return {points, cum, len: cum[n - 1]}
}

export function polyPose(poly, s, out) {
  const {points, cum} = poly
  const n = cum.length
  let i = 1
  while (i < n - 1 && cum[i] < s) i++
  const seg = cum[i] - cum[i - 1] || 1
  const t = clamp((s - cum[i - 1]) / seg, 0, 1)
  const ax = points[2 * i - 2],
    az = points[2 * i - 1],
    bx = points[2 * i],
    bz = points[2 * i + 1]
  out.x = lerp(ax, bx, t)
  out.z = lerp(az, bz, t)
  const d = Math.hypot(bx - ax, bz - az) || 1
  out.dx = (bx - ax) / d
  out.dz = (bz - az) / d
  return out
}

/**
 * Builds the routable network from baked roads. `lanes` need {id, from, to, offset, kind, width?,
 * limit?|speedKmh, cls?}; `junctions` are the baked records (docs/traffic-signals.md).
 */
/**
 * Lanes of different roads that the world pack draws closer than a car width (and at the same
 * height) without a junction between them: cars on them must see each other (`lane.shadows`).
 */
function* findShadows(lanesById) {
  const CELL = 32
  const grid = new Map()
  const list = [...lanesById.values()].filter(l => !l.internal && l.link)
  const cellsOf = lane => {
    const out = []
    const x0 = Math.floor(Math.min(lane.ax, lane.bx) / CELL),
      x1 = Math.floor(Math.max(lane.ax, lane.bx) / CELL)
    const z0 = Math.floor(Math.min(lane.az, lane.bz) / CELL),
      z1 = Math.floor(Math.max(lane.az, lane.bz) / CELL)
    for (let x = x0; x <= x1; x++) for (let z = z0; z <= z1; z++) out.push(x * 100003 + z)
    return out
  }
  for (const lane of list) {
    lane.shadows = null
    for (const key of cellsOf(lane)) {
      let cell = grid.get(key)
      if (!cell) {
        cell = []
        grid.set(key, cell)
      }
      cell.push(lane)
    }
  }
  const height = lane => {
    const h = lane.heights
    return h && h.length >= 2 ? (h[1] + h[h.length - 1]) / 2 : null
  }
  let tick = 0
  for (const lane of list) {
    if (++tick % 32 === 0) yield
    const seen = new Set()
    for (const key of cellsOf(lane))
      for (const other of grid.get(key)) {
        if (other === lane || seen.has(other)) continue
        seen.add(other)
        if (other.link === lane.link) continue
        if (other.from === lane.from || other.from === lane.to || other.to === lane.from || other.to === lane.to)
          continue
        if (lane.gradeSeparated || other.gradeSeparated) continue
        // Only same-direction, near-parallel lanes: crossing or oncoming ones would stare each other down.
        if (lane.dx * other.dx + lane.dz * other.dz < 0.8) continue
        const ha = height(lane),
          hb = height(other)
        if (ha != null && hb != null && Math.abs(ha - hb) > 2.5) continue
        const d = Math.min(
          segSegDist(lane.ax, lane.az, lane.bx, lane.bz, other.ax, other.az, other.bx, other.bz),
          Infinity,
        )
        if (d >= 2) continue
        if (!lane.shadows) lane.shadows = []
        lane.shadows.push(other)
      }
  }
}

function segSegDist(ax, az, bx, bz, cx, cz, dx, dz) {
  if (segCross(ax, az, bx, bz, cx, cz, dx, dz) != null) return 0
  return Math.min(
    pointSegDist(ax, az, cx, cz, dx, dz),
    pointSegDist(bx, bz, cx, cz, dx, dz),
    pointSegDist(cx, cz, ax, az, bx, bz),
    pointSegDist(dx, dz, ax, az, bx, bz),
  )
}

export function buildNetwork(options) {
  const steps = buildNetworkSteps(options)
  for (;;) {
    const next = steps.next()
    if (next.done) return next.value
  }
}

/**
 * `buildNetwork` a slice at a time: each `next()` does a bounded piece (a few dozen lanes, one junction's
 * conflicts or stop lines) and the generator returns the same network. The client builds a road cell's
 * network inside its per-frame budget this way (web/src/traffic/index.ts, docs/traffic-vehicles.md).
 */
export function* buildNetworkSteps({nodes, lanes, junctions = [], kinds = ['motor'], crosswalks = [], busStops = []}) {
  let tick = 0
  const nodeById = new Map()
  for (const node of nodes) nodeById.set(node.id, node)
  const lanesById = new Map()
  const internal = new Set()
  for (const junction of junctions) for (const id of junction.i ?? []) internal.add(id)

  // Two-way roads whose two directions are drawn on top of each other (offsets on the same side):
  // spread them to their own right-hand sides so oncoming cars do not meet head-on.
  const pairs = new Map()
  for (const raw of lanes) {
    if (++tick % 64 === 0) yield
    if (!kinds.includes(raw.kind)) continue
    const key = raw.from < raw.to ? `${raw.from}|${raw.to}` : `${raw.to}|${raw.from}`
    let pair = pairs.get(key)
    if (!pair) {
      pair = {fwd: [], back: []}
      pairs.set(key, pair)
    }
    ;(raw.from < raw.to ? pair.fwd : pair.back).push(raw)
  }
  const offsetFix = new Map()
  for (const {fwd, back} of pairs.values()) {
    if (fwd.length !== 1 || back.length !== 1) continue
    const A = fwd[0],
      B = back[0]
    const oA = A.offset ?? 0,
      oB = B.offset ?? 0
    const sep = ((A.width ?? 3) + (B.width ?? 3)) / 2
    if (Math.abs(oA + oB) >= sep * 0.8) continue
    const mid = (oA - oB) / 2
    offsetFix.set(A.id, mid + sep / 2)
    offsetFix.set(B.id, -(mid - sep / 2))
  }

  for (const raw of lanes) {
    if (++tick % 64 === 0) yield
    if (!kinds.includes(raw.kind)) continue
    const a = nodeById.get(raw.from),
      b = nodeById.get(raw.to)
    if (!a || !b) continue
    const len = Math.hypot(b.x - a.x, b.z - a.z)
    if (!(len > 0.05)) continue
    const dx = (b.x - a.x) / len,
      dz = (b.z - a.z) / len
    const off = offsetFix.get(raw.id) ?? raw.offset ?? 0
    const limitKmh = raw.limit ?? raw.speedKmh ?? 50
    lanesById.set(raw.id, {
      id: raw.id,
      type: 'lane',
      from: raw.from,
      to: raw.to,
      ax: a.x - dz * off,
      az: a.z + dx * off,
      bx: b.x - dz * off,
      bz: b.z + dx * off,
      dx,
      dz,
      len,
      offset: off,
      width: raw.width ?? 3,
      limit: limitKmh * KMH,
      kind: raw.kind,
      rank: CLS_RANK[raw.cls] ?? 1,
      cls: raw.cls,
      street: raw.street,
      noUturn: !!raw.gradeSeparated || !!raw.floor,
      gradeSeparated: raw.gradeSeparated ?? null,
      busOnly: !!raw.busOnly,
      internal: internal.has(raw.id),
      trim: 0,
      heights: raw.heights ?? null,
      fullLen: len,
      siblings: null,
      idx: 0,
      link: null,
      out: [],
      feeders: [],
      junction: null,
      stopS: null,
      approach: -1,
      crossings: [],
      occ: [],
    })
  }

  // Links: directed node pairs, lanes sorted left → right (offset ascending: offset is to the right).
  const links = []
  const linkByKey = new Map()
  for (const lane of lanesById.values()) {
    if (++tick % 64 === 0) yield
    if (lane.internal) continue
    const key = `${lane.from}>${lane.to}`
    let link = linkByKey.get(key)
    if (!link) {
      link = {
        index: links.length,
        from: lane.from,
        to: lane.to,
        lanes: [],
        len: lane.len,
        limit: 0,
        succ: [],
        x: 0,
        z: 0,
      }
      links.push(link)
      linkByKey.set(key, link)
    }
    link.lanes.push(lane)
    lane.link = link
  }
  for (const link of links) {
    link.lanes.sort((p, q) => p.offset - q.offset)
    link.lanes.forEach((lane, i) => {
      lane.siblings = link.lanes
      lane.idx = i
    })
    link.limit = Math.max(...link.lanes.map(l => l.limit))
    const l0 = link.lanes[0]
    link.x = (l0.ax + l0.bx) / 2
    link.z = (l0.az + l0.bz) / 2
  }

  // Junctions + connectors.
  const juncs = []
  const pending = []
  const nodeJunction = new Map()
  const conns = []
  const addConn = (from, to, move, junction) => {
    const conn = makeConn(from, to, move, junction, conns.length)
    conns.push(conn)
    from.out.push(conn)
    to.feeders.push(conn)
    return conn
  }
  for (const raw of junctions) {
    yield
    const J = {
      id: raw.id,
      nodes: raw.n ?? [raw.id],
      rank: raw.r ?? 1,
      poly: raw.p ?? [],
      signal: raw.signal ?? null,
      approaches: [],
      conns: [],
      crosswalks: (raw.crosswalks ?? []).map(c => ({
        ax: c.a[0],
        az: c.a[1],
        bx: c.b[0],
        bz: c.b[1],
      })),
      x: 0,
      z: 0,
      pseudo: false,
    }
    for (const id of J.nodes) nodeJunction.set(id, J)
    const center = nodeById.get(raw.id)
    if (center) {
      J.x = center.x
      J.z = center.z
    }
    raw.a.forEach(([ids, stopS, flat], ai) => {
      const approachLanes = ids.map(id => lanesById.get(id)).filter(Boolean)
      for (const lane of approachLanes) {
        lane.junction = J
        lane.stopS = clamp(stopS, 0, lane.len)
        lane.approach = ai
      }
      J.approaches.push({
        lanes: approachLanes,
        rank: Math.max(0, ...approachLanes.map(l => l.rank)),
      })
      for (let i = 0; i + 1 < flat.length; i += 2) {
        const exit = lanesById.get(flat[i])
        const from = lanesById.get(ids[flat[i + 1] >> 2])
        if (!exit || !from || exit.internal) continue
        const move = MOVES[flat[i + 1] & 3]
        pending.push([from, exit, move, J])
      }
    })
    juncs.push(J)
  }
  // Trim lanes to the box: approach lanes end just past the stop line, exit lanes start at the box
  // edge, so connector curves span the junction (a single-node junction otherwise collapses them).
  const trimBegin = new Map()
  for (const J of juncs) {
    const depths = []
    for (const approach of J.approaches) for (const lane of approach.lanes) depths.push(lane.len - lane.stopS)
    depths.sort((p, q) => p - q)
    J.box = depths.length ? Math.max(0, depths[depths.length >> 1] - 1.5) : 0
  }
  for (const [, exit, , J] of pending) trimBegin.set(exit, Math.max(trimBegin.get(exit) ?? 0, J.box))
  for (const lane of lanesById.values()) {
    const end = lane.junction ? Math.min(lane.len, lane.stopS + 1.5) : lane.len
    let begin = Math.min(trimBegin.get(lane) ?? 0, lane.len * 0.5)
    begin = Math.max(0, Math.min(begin, end - 1))
    if (begin === 0 && end === lane.len) continue
    const ox = lane.ax,
      oz = lane.az
    lane.ax = ox + lane.dx * begin
    lane.az = oz + lane.dz * begin
    lane.bx = ox + lane.dx * end
    lane.bz = oz + lane.dz * end
    lane.trim = begin
    lane.len = end - begin
    if (lane.stopS != null) lane.stopS = Math.max(0, lane.stopS - begin)
  }
  for (const lane of lanesById.values()) lane.pts = [lane.ax, lane.az, lane.bx, lane.bz]
  for (const [from, exit, move, J] of pending) J.conns.push(addConn(from, exit, move, J))

  // Free-standing crosswalks (mid-block) supplied by the caller.
  const looseCrosswalks = crosswalks.map(c => ({
    ax: c.a[0],
    az: c.a[1],
    bx: c.b[0],
    bz: c.b[1],
  }))

  // Continuations and pseudo junctions at unbaked nodes.
  const outByNode = new Map()
  for (const link of links) {
    let list = outByNode.get(link.from)
    if (!list) {
      list = []
      outByNode.set(link.from, list)
    }
    list.push(link)
  }
  const pseudo = new Map()
  for (const lane of lanesById.values()) {
    if (++tick % 32 === 0) yield
    if (lane.internal || lane.junction) continue
    if (nodeJunction.has(lane.to)) continue // approach not baked for this lane: dead end inside junction
    const nexts = (outByNode.get(lane.to) ?? []).filter(link => link.to !== lane.from || link.lanes.length === 0)
    if (nexts.length === 1) {
      const next = nexts[0]
      const target = next.lanes[Math.min(lane.idx, next.lanes.length - 1)]
      const conn = addConn(lane, target, 'C', null)
      conn.merge = lane.idx >= next.lanes.length
    } else if (nexts.length > 1) {
      let J = pseudo.get(lane.to)
      if (!J) {
        const node = nodeById.get(lane.to)
        J = {
          id: lane.to,
          nodes: [lane.to],
          rank: 0,
          poly: [],
          signal: null,
          approaches: [],
          conns: [],
          crosswalks: [],
          x: node.x,
          z: node.z,
          pseudo: true,
        }
        pseudo.set(lane.to, J)
        juncs.push(J)
      }
      lane.junction = J
      lane.stopS = Math.max(0, lane.len - 2)
      lane.approach = J.approaches.length
      J.approaches.push({lanes: [lane], rank: lane.rank})
      J.rank = Math.max(J.rank, lane.rank)
      for (const next of nexts) {
        const target = next.lanes[Math.min(lane.idx, next.lanes.length - 1)]
        const turn = Math.atan2(lane.dx * target.dz - lane.dz * target.dx, lane.dx * target.dx + lane.dz * target.dz)
        const move = Math.abs(turn) < Math.PI / 5 ? 'S' : turn > 0 ? 'R' : 'L'
        J.conns.push(addConn(lane, target, move, J))
      }
    }
  }
  // Dead ends: turn round onto the reverse lane (rules §3.1).
  for (const lane of lanesById.values()) {
    if (lane.internal || lane.out.length) continue
    const reverse = linkByKey.get(`${lane.to}>${lane.from}`)
    if (!reverse) continue
    const conn = addConn(lane, reverse.lanes[0], 'U', null)
    conn.deadEnd = true
  }

  // Crosswalk crossings per lane / connector, conflict points per junction.
  const allCrosswalks = [...looseCrosswalks]
  for (const J of juncs) allCrosswalks.push(...J.crosswalks)
  const cwGrid = new Map()
  const CW_CELL = 64
  allCrosswalks.forEach(cw => {
    const minX = Math.floor(Math.min(cw.ax, cw.bx) / CW_CELL),
      maxX = Math.floor(Math.max(cw.ax, cw.bx) / CW_CELL)
    const minZ = Math.floor(Math.min(cw.az, cw.bz) / CW_CELL),
      maxZ = Math.floor(Math.max(cw.az, cw.bz) / CW_CELL)
    for (let gx = minX; gx <= maxX; gx++)
      for (let gz = minZ; gz <= maxZ; gz++) {
        const key = gx * 100003 + gz
        let list = cwGrid.get(key)
        if (!list) {
          list = []
          cwGrid.set(key, list)
        }
        list.push(cw)
      }
  })
  const nearCrosswalks = (ax, az, bx, bz) => {
    const found = new Set()
    const minX = Math.floor(Math.min(ax, bx) / CW_CELL),
      maxX = Math.floor(Math.max(ax, bx) / CW_CELL)
    const minZ = Math.floor(Math.min(az, bz) / CW_CELL),
      maxZ = Math.floor(Math.max(az, bz) / CW_CELL)
    for (let gx = minX; gx <= maxX; gx++)
      for (let gz = minZ; gz <= maxZ; gz++) for (const cw of cwGrid.get(gx * 100003 + gz) ?? []) found.add(cw)
    return found
  }
  const crossingsOf = (points, cum) => {
    const hits = []
    for (let i = 1; i < cum.length; i++) {
      const ax = points[2 * i - 2],
        az = points[2 * i - 1],
        bx = points[2 * i],
        bz = points[2 * i + 1]
      for (const cw of nearCrosswalks(ax, az, bx, bz)) {
        // Extend the crosswalk a little so a lane edge still counts.
        const ex = (cw.bx - cw.ax) * 0.15,
          ez = (cw.bz - cw.az) * 0.15
        const t = segCross(ax, az, bx, bz, cw.ax - ex, cw.az - ez, cw.bx + ex, cw.bz + ez)
        if (t != null)
          hits.push({
            s: cum[i - 1] + (cum[i] - cum[i - 1]) * t,
            cw,
            x: lerp(ax, bx, t),
            z: lerp(az, bz, t),
          })
      }
    }
    return hits.sort((p, q) => p.s - q.s)
  }
  for (const lane of lanesById.values()) {
    if (++tick % 32 === 0) yield
    if (lane.internal) continue
    lane.crossings = crossingsOf([lane.ax, lane.az, lane.bx, lane.bz], new Float64Array([0, lane.len]))
  }
  for (const conn of conns) {
    if (++tick % 16 === 0) yield
    if (conn.move === 'C') continue
    conn.crossings = crossingsOf(conn.poly.points, conn.poly.cum)
    // No U-turn across a crosswalk, on a bridge or in a tunnel (rules §3.1).
    if (conn.move === 'U' && !conn.deadEnd && (conn.crossings.length || conn.from.noUturn)) conn.banned = true
  }
  for (const J of juncs) {
    yield* computeConflicts(J)
    yield* clearStopLines(J)
  }
  for (const conn of conns) conn.ext = null
  yield* findShadows(lanesById)

  // Routing successors on links.
  for (const lane of lanesById.values()) {
    if (++tick % 64 === 0) yield
    if (lane.internal || !lane.link) continue
    for (const conn of lane.out) {
      if (conn.banned || !conn.to.link) continue
      const cost = conn.move === 'L' ? 6 : conn.move === 'U' ? 15 : conn.move === 'R' ? 3 : 0
      const target = conn.to.link
      const existing = lane.link.succ.find(e => e.link === target)
      if (!existing)
        lane.link.succ.push({
          link: target,
          cost: conn.len / Math.max(conn.limit, 2) + cost,
        })
    }
  }

  return {
    nodes: nodeById,
    lanes: lanesById,
    links,
    linkByKey,
    junctions: juncs,
    junctionById: new Map(juncs.map(J => [J.id, J])),
    conns,
    crosswalks: allCrosswalks,
    busStops: busStops.map(p => ({x: p.x ?? p[0], z: p.z ?? p[1]})),
  }
}

function makeConn(from, to, move, junction, index) {
  const x0 = from.bx,
    z0 = from.bz,
    x1 = to.ax,
    z1 = to.az
  const dist = Math.hypot(x1 - x0, z1 - z0)
  let points
  if (move === 'C' || dist < 0.3) points = [x0, z0, x1, z1]
  else {
    const k = move === 'U' ? Math.max(dist, 4) : Math.max(dist * 0.45, 1)
    const c1x = x0 + from.dx * k,
      c1z = z0 + from.dz * k
    const c2x = x1 - to.dx * k,
      c2z = z1 - to.dz * k
    points = []
    const N = 10
    for (let i = 0; i <= N; i++) {
      const t = i / N,
        u = 1 - t
      points.push(
        u * u * u * x0 + 3 * u * u * t * c1x + 3 * u * t * t * c2x + t * t * t * x1,
        u * u * u * z0 + 3 * u * u * t * c1z + 3 * u * t * t * c2z + t * t * t * z1,
      )
    }
  }
  const poly = polyline(points)
  let minX = Infinity,
    minZ = Infinity,
    maxX = -Infinity,
    maxZ = -Infinity
  for (let i = 0; i < points.length; i += 2) {
    minX = Math.min(minX, points[i])
    maxX = Math.max(maxX, points[i])
    minZ = Math.min(minZ, points[i + 1])
    maxZ = Math.max(maxZ, points[i + 1])
  }
  const turnLimit =
    move === 'U' ? VEHICLE_RULES.uturnKmh * KMH : move === 'L' || move === 'R' ? VEHICLE_RULES.turnKmh * KMH : Infinity
  return {
    index,
    type: 'conn',
    from,
    to,
    move,
    junction,
    poly,
    len: Math.max(poly.len, 0.01),
    limit: Math.min(Math.max(from.limit, to.limit), turnLimit),
    box: [minX, minZ, maxX, maxZ],
    conflicts: [],
    crossings: [],
    feeders: [],
    occ: [],
    banned: false,
    deadEnd: false,
    merge: false,
    rank: from.rank,
    id: -1 - index,
  }
}

/** Pairwise conflict points of a junction's connectors (crossing paths or a shared exit). */
/**
 * Acute approaches: the baked stop line may leave the waiting vehicle within reach of another
 * approach's connector. Pull the stop line back until a stopped car clears every such path.
 */
function* clearStopLines(J) {
  for (const approach of J.approaches)
    for (const lane of approach.lanes) {
      yield
      if (lane.stopS == null) continue
      const s0 = Math.max(0, lane.stopS - 20)
      const x0 = lane.ax + lane.dx * s0,
        z0 = lane.az + lane.dz * s0,
        x1 = lane.ax + lane.dx * lane.stopS,
        z1 = lane.az + lane.dz * lane.stopS
      const others = J.conns.filter(
        c =>
          c.from.approach !== lane.approach &&
          c.from !== lane &&
          c.box[0] - 2.4 <= Math.max(x0, x1) &&
          c.box[2] + 2.4 >= Math.min(x0, x1) &&
          c.box[1] - 2.4 <= Math.max(z0, z1) &&
          c.box[3] + 2.4 >= Math.min(z0, z1),
      )
      let stop = lane.stopS
      for (let s = Math.max(0, lane.stopS - 20); s <= lane.stopS; s += 0.5) {
        const x = lane.ax + lane.dx * s,
          z = lane.az + lane.dz * s
        let near = false
        for (const conn of others) {
          const exit = conn.to
          const reach = Math.min(10, exit.len)
          if (pointSegDist(x, z, exit.ax, exit.az, exit.ax + exit.dx * reach, exit.az + exit.dz * reach) < 2.4) {
            near = true
            break
          }
          const pts = conn.poly.points
          for (let i = 2; i < pts.length && !near; i += 2)
            if (pointSegDist(x, z, pts[i - 2], pts[i - 1], pts[i], pts[i + 1]) < 2.4) near = true
          if (near) break
        }
        if (near) {
          stop = Math.max(0, s - 1)
          break
        }
      }
      if (stop < lane.stopS) {
        lane.stopS = stop
        lane.stopPulled = true
      }
    }
}

const EXIT_EXTEND = 6
function extended(conn) {
  if (conn.ext) return conn.ext
  const ext = Math.min(EXIT_EXTEND, conn.to.len)
  const points = [...conn.poly.points, conn.to.ax + conn.to.dx * ext, conn.to.az + conn.to.dz * ext]
  conn.ext = polyline(points)
  return conn.ext
}

function* computeConflicts(J) {
  const list = J.conns
  for (let i = 0; i < list.length; i++) {
    yield
    for (let j = i + 1; j < list.length; j++) conflictPair(list[i], list[j])
  }
}

function conflictPair(a, b) {
  {
    if (a.from === b.from) return
    if (
      a.to !== b.to &&
      (a.box[0] > b.box[2] + EXIT_EXTEND + 2.2 ||
        b.box[0] > a.box[2] + EXIT_EXTEND + 2.2 ||
        a.box[1] > b.box[3] + EXIT_EXTEND + 2.2 ||
        b.box[1] > a.box[3] + EXIT_EXTEND + 2.2)
    )
      return
    let hit = null
    if (a.to === b.to) hit = [a.len, b.len, true]
    else {
      // Paths extended 6 m into the exit lane: a turn may cut across another exit's first metres.
      const pa = extended(a),
        pb = extended(b)
      outer: for (let p = 1; p < pa.cum.length; p++)
        for (let q = 1; q < pb.cum.length; q++) {
          const t = segCross(
            pa.points[2 * p - 2],
            pa.points[2 * p - 1],
            pa.points[2 * p],
            pa.points[2 * p + 1],
            pb.points[2 * q - 2],
            pb.points[2 * q - 1],
            pb.points[2 * q],
            pb.points[2 * q + 1],
          )
          if (t == null) continue
          const x = lerp(pa.points[2 * p - 2], pa.points[2 * p], t),
            z = lerp(pa.points[2 * p - 1], pa.points[2 * p + 1], t)
          const sa = pa.cum[p - 1] + (pa.cum[p] - pa.cum[p - 1]) * t
          const sb = pb.cum[q - 1] + Math.hypot(x - pb.points[2 * q - 2], z - pb.points[2 * q - 1])
          hit = [sa, sb, false]
          break outer
        }
      // Converging paths that never cross but pass closer than a vehicle width also conflict.
      if (!hit) {
        let best = 2.2
        for (let p = 0; p < pa.cum.length; p++)
          for (let q = 0; q < pb.cum.length; q++) {
            const d = Math.hypot(pa.points[2 * p] - pb.points[2 * q], pa.points[2 * p + 1] - pb.points[2 * q + 1])
            if (d < best) {
              best = d
              hit = [pa.cum[p], pb.cum[q], false]
            }
          }
      }
    }
    if (!hit) return
    a.conflicts.push({
      other: b,
      at: hit[0],
      otherAt: hit[1],
      merge: hit[2],
    })
    b.conflicts.push({
      other: a,
      at: hit[1],
      otherAt: hit[0],
      merge: hit[2],
    })
  }
}

/** Does `me` have to give way to `other` at junction J (rules doc §3.2)? Both are connectors. */
export function mustYield(J, me, other, myColor, otherColor) {
  const signalled = myColor != null && otherColor != null
  if (signalled) {
    const myGo = myColor === 'green' || myColor === 'yellow'
    const otherGo = otherColor === 'green' || otherColor === 'yellow'
    if (otherGo && !myGo) return true // released beats unreleased (incl. right turn on red)
    if (myGo && !otherGo) return false
  } else {
    // Unsignalised: minor road yields to major.
    const rankMe = (me.junction ?? J).approaches[me.from.approach]?.rank ?? me.from.rank
    const rankOther = (other.junction ?? J).approaches[other.from.approach]?.rank ?? other.from.rank
    if (rankMe !== rankOther) return rankMe < rankOther
  }
  const turnMe = me.move !== 'S' && me.move !== 'C'
  const turnOther = other.move !== 'S' && other.move !== 'C'
  // Turning yields to straight.
  if (turnMe && !turnOther) return true
  if (!turnMe && turnOther) return false
  // Opposing right turn yields to left turn.
  const cos = me.from.dx * other.from.dx + me.from.dz * other.from.dz
  const opposite = cos < -0.5
  if (opposite) {
    if (me.move === 'R' && (other.move === 'L' || other.move === 'U')) return true
    if ((me.move === 'L' || me.move === 'U') && other.move === 'R') return false
    if (me.move === 'U' && other.move === 'L') return true
    if (me.move === 'L' && other.move === 'U') return false
  }
  // Yield to the vehicle coming from the right: it heads to my left (dz, -dx).
  const fromRight = other.from.dx * me.from.dz - other.from.dz * me.from.dx > 0.5
  const fromLeft = other.from.dx * me.from.dz - other.from.dz * me.from.dx < -0.5
  if (fromRight) return true
  if (fromLeft) return false
  return me.index > other.index // stable tie-break
}

// ---------------------------------------------------------------------------------------------
// Routing (A* over links)

function heapPush(heap, item) {
  heap.push(item)
  let i = heap.length - 1
  while (i > 0) {
    const p = (i - 1) >> 1
    if (heap[p][0] <= heap[i][0]) break
    ;[heap[p], heap[i]] = [heap[i], heap[p]]
    i = p
  }
}
function heapPop(heap) {
  const top = heap[0]
  const last = heap.pop()
  if (heap.length) {
    heap[0] = last
    let i = 0
    for (;;) {
      const l = 2 * i + 1,
        r = l + 1
      let m = i
      if (l < heap.length && heap[l][0] < heap[m][0]) m = l
      if (r < heap.length && heap[r][0] < heap[m][0]) m = r
      if (m === i) break
      ;[heap[m], heap[i]] = [heap[i], heap[m]]
      i = m
    }
  }
  return top
}

/** Link route from `start` to `goal` (link objects), or null. */
export function routeLinks(_net, start, goal, maxExpand = 12000, weight = 1.4) {
  if (start === goal) return [start]
  const g = new Map([[start, 0]])
  const prev = new Map()
  const heap = [[0, start]]
  const vmax = 60 * KMH
  let expanded = 0
  while (heap.length && expanded++ < maxExpand) {
    const [, link] = heapPop(heap)
    if (link === goal) {
      const out = [goal]
      let cur = goal
      while (prev.has(cur)) {
        cur = prev.get(cur)
        out.push(cur)
      }
      return out.reverse()
    }
    const base = g.get(link)
    for (const {link: next, cost} of link.succ) {
      const cand = base + next.len / Math.max(next.limit, 2) + cost
      if (cand < (g.get(next) ?? Infinity)) {
        g.set(next, cand)
        prev.set(next, link)
        heapPush(heap, [cand + (weight * Math.hypot(next.x - goal.x, next.z - goal.z)) / vmax, next])
      }
    }
  }
  return null
}
