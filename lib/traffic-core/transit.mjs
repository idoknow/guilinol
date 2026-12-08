// IDOK-1165 — fixed lines on the vehicle core: match a baked bus-route polyline onto core lane links,
// place stops on the kerb lane, and map a vehicle pose back to the route arc length. Pure ES module
// (browser, rt and node tests run this file). See docs/traffic-services.md.

const CELL = 32
const SAMPLE_M = 4
const MAX_OFF_M = 7
const MIN_COS = 0.75

/** Spatial index of a network's lanes (cached per network). */
const indexes = new WeakMap()
function laneIndex(net) {
  let grid = indexes.get(net)
  if (grid) return grid
  grid = new Map()
  for (const lane of net.lanes.values()) {
    if (!lane.link || lane.internal) continue
    const steps = Math.max(1, Math.ceil(lane.len / CELL))
    const seen = new Set()
    for (let i = 0; i <= steps; i++) {
      const t = (i / steps) * lane.len
      const x = lane.ax + lane.dx * t,
        z = lane.az + lane.dz * t
      for (let ox = -1; ox <= 1; ox++)
        for (let oz = -1; oz <= 1; oz++) {
          const key = (Math.floor(x / CELL) + ox) * 100003 + Math.floor(z / CELL) + oz
          if (seen.has(key)) continue
          seen.add(key)
          const list = grid.get(key)
          if (list) list.push(lane)
          else grid.set(key, [lane])
        }
    }
  }
  indexes.set(net, grid)
  return grid
}

/** Nearest lane to (x, z) running along (ux, uz): {lane, s, off} or null. */
export function nearestLane(net, x, z, ux = 0, uz = 0, maxOff = MAX_OFF_M) {
  const list = laneIndex(net).get(Math.floor(x / CELL) * 100003 + Math.floor(z / CELL))
  if (!list) return null
  let best = null
  for (const lane of list) {
    const cos = ux || uz ? lane.dx * ux + lane.dz * uz : 1
    if (cos < MIN_COS) continue
    const s = (x - lane.ax) * lane.dx + (z - lane.az) * lane.dz
    if (s < -1 || s > lane.len + 1) continue
    const off = Math.abs((x - lane.ax) * lane.dz - (z - lane.az) * lane.dx)
    if (off > maxOff) continue
    const score = off + (1 - cos) * 6
    if (!best || score < best.score) best = {lane, s: Math.max(0, Math.min(lane.len, s)), off, score}
  }
  return best
}

/**
 * Matches a closed polyline (flat [x, y, z, …] like routes-data.json `points`) onto the network.
 * Returns {links, coverage, gaps, skipped}: `links` is the lap as core links (each succeeds the previous, last →
 * first when the lap closes); `coverage` is the share of samples that found a lane; `gaps` counts breaks bridged
 * by routing; `skipped` counts matched links dropped because no route reached them.
 */
export function matchLine(net, points, {routeLinks, closed = true} = {}) {
  const n = Math.floor(points.length / 3)
  const raw = []
  let hit = 0,
    samples = 0,
    arc = 0
  for (let i = 0; i < n; i++) {
    const j = closed ? (i + 1) % n : Math.min(i + 1, n - 1)
    const ax = points[i * 3],
      az = points[i * 3 + 2],
      bx = points[j * 3],
      bz = points[j * 3 + 2]
    const len = Math.hypot(bx - ax, bz - az)
    if (!(len > 0.01)) continue
    const ux = (bx - ax) / len,
      uz = (bz - az) / len
    for (let t = 0; t < len; t += SAMPLE_M) {
      samples++
      const m = nearestLane(net, ax + ux * t, az + uz * t, ux, uz)
      if (!m) continue
      hit++
      const last = raw[raw.length - 1]
      if (last?.link !== m.lane.link) raw.push({link: m.lane.link, count: 1, a0: arc + t, a1: arc + t})
      else {
        last.count++
        last.a1 = arc + t
      }
    }
    arc += len
  }
  // Drop one-sample blips (crossing a junction near a side street) unless they are needed to connect.
  const seq = []
  for (let k = 0; k < raw.length; k++) {
    const r = raw[k]
    if (r.count < 2 && r.link.len > SAMPLE_M * 2.5 && seq.length && raw[k + 1]) continue
    if (seq[seq.length - 1]?.link !== r.link) seq.push({...r})
    else seq[seq.length - 1].a1 = r.a1
  }
  if (closed && seq.length > 1 && seq[0].link === seq[seq.length - 1].link) seq.pop()
  // Stitch: every link must succeed the previous one. A matched link that cannot be reached (wrong
  // direction picked at a junction, a lane the core does not drive) is skipped.
  const succeeds = (a, b) => a.succ.some(e => e.link === b)
  const links = seq.length ? [seq[0].link] : []
  let gaps = 0
  let lastArc = seq[0]?.a1 ?? 0
  // A bridge must be about as long as the polyline between the two matches; a much longer one is a detour
  // round the block to reach a mismatched link (the bus would circle it).
  const bridge = (a, b, gap) => {
    if (succeeds(a, b)) return [b]
    const r = routeLinks?.(net, a, b, 3000)
    if (!r) return null
    let detour = 0
    for (const l of r.slice(1, -1)) detour += l.len
    return detour > Math.max(0, gap) * 1.6 + 40 ? null : r.slice(1)
  }
  const join = item => {
    const b = item.link
    if (links[links.length - 1] === b) return true
    // From the last link; failing that, back off up to 3 links (a dead end in the data, a wrong match).
    for (let back = 0; back <= 3 && back < links.length; back++) {
      const a = links[links.length - 1 - back]
      const path = bridge(a, b, item.a0 - lastArc + (back ? 60 : 0))
      if (!path) continue
      if (back || path.length > 1) gaps++
      links.length -= back
      for (const l of path) links.push(l)
      return true
    }
    return false
  }
  let skipped = 0
  for (let k = 1; k < seq.length; k++) {
    if (join(seq[k])) lastArc = seq[k].a1
    else skipped++
  }
  if (closed && links.length > 1) {
    // Close the lap: from the last link back to the first.
    // Drop a tail that doubles back onto the start, then close the lap.
    const first = links[0]
    if (!succeeds(links[links.length - 1], first)) {
      const r = routeLinks?.(net, links[links.length - 1], first, 3000)
      if (r) for (const l of r.slice(1, -1)) links.push(l)
      else skipped++
    }
  }
  return {links, coverage: samples ? hit / samples : 0, gaps, skipped}
}

/**
 * Places a stop (pole position x, z; route heading ux, uz) on the kerb lane of the matched line:
 * {lane, s, k} where `k` is the link's index in `links`. Prefers a link of the line; null when none is near.
 */
export function placeStop(net, links, x, z, ux, uz, minS = 12) {
  const onLine = new Set(links)
  let best = null
  for (const maxOff of [10, 18]) {
    const list = laneIndex(net).get(Math.floor(x / CELL) * 100003 + Math.floor(z / CELL)) ?? []
    for (const lane of list) {
      if (!onLine.has(lane.link)) continue
      if (lane.dx * ux + lane.dz * uz < MIN_COS) continue
      const kerb = lane.link.lanes[lane.link.lanes.length - 1]
      const s = (x - kerb.ax) * kerb.dx + (z - kerb.az) * kerb.dz
      if (s < -6 || s > kerb.len + 6) continue
      const off = Math.abs((x - kerb.ax) * kerb.dz - (z - kerb.az) * kerb.dx)
      if (off > maxOff) continue
      if (!best || off < best.off) best = {lane: kerb, s, off}
    }
    if (best) break
  }
  if (!best) return null
  const lane = best.lane
  const hi = lane.junction && lane.stopS != null ? lane.stopS - 2 : lane.len - 1
  return {
    lane,
    s: Math.max(Math.min(minS, hi), Math.min(best.s, hi)),
    k: links.indexOf(lane.link),
  }
}

/**
 * Arc length along a line polyline nearest to (x, z), searching ±`window` m around `hint`.
 * `line` = {n, xs, zs, arc, len, total} as built by lib/bus-fleet.mjs.
 */
export function projectOnLine(line, x, z, hint, window = 80) {
  const {n, xs, zs, arc, len, total} = line
  let best = hint,
    bestD = Infinity
  // Segment containing the hint, then walk both ways.
  let lo = 0,
    hi = n - 1
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1
    if (arc[mid] <= hint) lo = mid
    else hi = mid - 1
  }
  for (let dir = -1; dir <= 1; dir += 2)
    for (let k = 0, i = lo, walked = 0; k < n && (k < 3 || walked < window); k++) {
      const ux = len[i] > 1e-6 ? (xs[(i + 1) % n] - xs[i]) / len[i] : 0
      const uz = len[i] > 1e-6 ? (zs[(i + 1) % n] - zs[i]) / len[i] : 0
      const t = Math.max(0, Math.min(len[i], (x - xs[i]) * ux + (z - zs[i]) * uz))
      const d = Math.hypot(xs[i] + ux * t - x, zs[i] + uz * t - z)
      if (d < bestD) {
        bestD = d
        best = arc[i] + t
      }
      walked += len[i]
      i = (i + dir + n) % n
    }
  return {s: ((best % total) + total) % total, off: bestD}
}
