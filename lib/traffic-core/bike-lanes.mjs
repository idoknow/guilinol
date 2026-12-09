// Where riders of the pedestrian core (pedestrians.mjs) ride along each road. A road with a separate cycle track
// beside it (graph lanes of kind 'nonmotor', the baked OSM cycleways) is ridden on that track; elsewhere the rider
// keeps to the kerb side of the rightmost motor lane. Only a rider on a real cycle track may ride against the flow
// (now and then, PED_RULES.contraShare); never in a motor lane. Riders never take a motorway.
// Pure JS. Reference: docs/traffic-pedestrians.md「非机动车」.

export const BIKE_LANES = Object.freeze({
  /** A cycle track serves a road when its centre lies this far to the kerb side of the rightmost lane (m)… */
  minLat: 1.2,
  maxLat: 15,
  /** …runs along it (cosine of the angle between them)… */
  parallel: 0.94,
  /** …covers at least this share of the road's length, and stays within this much (m) of a straight line
   * drawn along the lane (the rider's line: `bikeLat + bikeSlope · s`). */
  cover: 0.6,
  spread: 1,
  /** A one-way track: a rider against its flow keeps this far to its own right of the track centre (m). */
  contraShift: 0.55,
  /** Road classes riders never take (e-bikes are banned there). */
  banned: Object.freeze(['motorway', 'motorway_link']),
  cell: 32,
})

/** Weighted straight line `lat = a + b·s` through samples [s, lat, w]; null when a sample is off by > `spread`. */
function fitLine(samples, spread) {
  let sw = 0,
    ss = 0,
    sl = 0,
    sss = 0,
    ssl = 0
  for (const [x, y, w] of samples) {
    sw += w
    ss += w * x
    sl += w * y
    sss += w * x * x
    ssl += w * x * y
  }
  const det = sw * sss - ss * ss
  const b = Math.abs(det) > 1e-6 ? (sw * ssl - ss * sl) / det : 0
  const a = (sl - b * ss) / sw
  for (const [x, y] of samples) if (Math.abs(a + b * x - y) > spread) return null
  return {a, b}
}

/**
 * Marks the motor network `net` (buildNetwork) for riders. On the rightmost lane of every link served by a cycle
 * track: `bikeLat` + `bikeSlope` · s = metres to the kerb side of that lane's centre where a rider rides at s,
 * `bikeLane` = true (a rider may ride against the flow there) and `bikeLatBack` + `bikeSlopeBack` · s = where such
 * a rider rides. Banned links get `noBikes`. Returns `{roads, cycleKm}`: roads served by a cycle track and the
 * cycle tracks' length.
 */
export function markBikeLanes(graph, net, tuning = {}) {
  const C = {...BIKE_LANES, ...tuning}
  const nodes = new Map()
  for (const n of graph.nodes ?? []) nodes.set(n.id, n)
  // Cycle-lane centre lines, gridded.
  const tracks = []
  const grid = new Map()
  let cycleLen = 0
  for (const raw of graph.lanes ?? []) {
    if (raw.kind !== 'nonmotor') continue
    const a = nodes.get(raw.from),
      b = nodes.get(raw.to)
    if (!a || !b) continue
    const len = Math.hypot(b.x - a.x, b.z - a.z)
    if (!(len > 0.5)) continue
    const dx = (b.x - a.x) / len,
      dz = (b.z - a.z) / len
    const off = raw.offset ?? 0
    const t = {ax: a.x - dz * off, az: a.z + dx * off, bx: b.x - dz * off, bz: b.z + dx * off, dx, dz, len}
    cycleLen += len
    const index = tracks.push(t) - 1
    const steps = Math.ceil(len / (C.cell / 2))
    const cells = new Set()
    for (let i = 0; i <= steps; i++) {
      const f = i / steps
      cells.add(`${Math.floor((t.ax + (t.bx - t.ax) * f) / C.cell)},${Math.floor((t.az + (t.bz - t.az) * f) / C.cell)}`)
    }
    for (const k of cells) {
      let list = grid.get(k)
      if (!list) {
        list = []
        grid.set(k, list)
      }
      list.push(index)
    }
  }

  const banned = new Set(C.banned)
  let roads = 0
  for (const link of net.links ?? []) {
    const r = link.lanes[link.lanes.length - 1]
    if (!r) continue
    if (link.lanes.some(l => banned.has(l.cls))) {
      link.noBikes = true
      continue
    }
    if (!tracks.length) continue
    // Candidate tracks: grid cells along the lane, widened by maxLat.
    const seen = new Set()
    const reach = Math.ceil(C.maxLat / C.cell)
    const steps = Math.ceil(r.len / (C.cell / 2))
    for (let i = 0; i <= steps; i++) {
      const f = i / steps
      const cx = Math.floor((r.ax + (r.bx - r.ax) * f) / C.cell),
        cz = Math.floor((r.az + (r.bz - r.az) * f) / C.cell)
      for (let gx = cx - reach; gx <= cx + reach; gx++)
        for (let gz = cz - reach; gz <= cz + reach; gz++) for (const id of grid.get(`${gx},${gz}`) ?? []) seen.add(id)
    }
    const fwd = {cover: 0, samples: []},
      back = {cover: 0, samples: []}
    for (const id of seen) {
      const t = tracks[id]
      const dot = t.dx * r.dx + t.dz * r.dz
      const acc = dot >= C.parallel ? fwd : dot <= -C.parallel ? back : null
      if (!acc) continue
      // Along and across the motor lane (across: + = kerb side, as pedestrians.mjs `lat`).
      const along = (x, z) => (x - r.ax) * r.dx + (z - r.az) * r.dz
      const across = (x, z) => -(x - r.ax) * r.dz + (z - r.az) * r.dx
      const s0 = along(t.ax, t.az),
        s1 = along(t.bx, t.bz)
      const l0 = across(t.ax, t.az),
        l1 = across(t.bx, t.bz)
      const lo = Math.max(0, Math.min(s0, s1)),
        hi = Math.min(r.len, Math.max(s0, s1))
      if (hi - lo <= 0.5 || s1 === s0) continue
      const latAt = s => l0 + ((l1 - l0) * (s - s0)) / (s1 - s0)
      const la = latAt(lo),
        lb = latAt(hi)
      if (Math.min(la, lb) < C.minLat || Math.max(la, lb) > C.maxLat) continue
      acc.cover += hi - lo
      acc.samples.push([lo, la, (hi - lo) / 2], [hi, lb, (hi - lo) / 2])
    }
    const line = acc => (acc.cover >= C.cover * r.len ? fitLine(acc.samples, C.spread) : null)
    const ahead = line(fwd)
    if (!ahead) continue
    const behind = line(back)
    r.bikeLat = ahead.a
    r.bikeSlope = ahead.b
    r.bikeLane = true
    r.bikeLatBack = behind ? behind.a : ahead.a - C.contraShift
    r.bikeSlopeBack = behind ? behind.b : ahead.b
    roads++
  }
  return {roads, cycleKm: Math.round(cycleLen / 100) / 10}
}
