// IDOK-1163 — pedestrian network for the traffic core: crossings (painted and inferred crosswalks of
// baked junctions, the two halves of a crossing over a median joined into one), and walking routes made of
// straight segments: sidewalk ('walk'), crosswalk ('cross') and mid-block jaywalks over minor roads ('jay').
// Pure data, no three.js / DOM; used by pedestrians.mjs, node tests and rt.

/** Sidewalk / crossing widths (m) used for routes the core builds itself. */
export const PED_WIDTHS = {walk: 2.6, cross: 4, jay: 2.5}

/** Lane classes whose roads count as minor ("支路"): the only places a hasty walker may cross mid-block. */
export const MINOR_CLASSES = new Set(['residential', 'service', 'unclassified', 'living_street', 'tertiary'])

const norm = (x, z) => {
  const d = Math.hypot(x, z) || 1
  return [x / d, z / d]
}

/** A route segment from (ax, az) to (bx, bz). */
export function segment(ax, az, bx, bz, kind = 'walk', width = PED_WIDTHS[kind] ?? 2.6, crossing = null) {
  const len = Math.hypot(bx - ax, bz - az)
  const [dx, dz] = norm(bx - ax, bz - az)
  return {ax, az, bx, bz, len, dx, dz, kind, width, crossing}
}

/**
 * Crossings of baked junctions (`graph.junctions[].crosswalks`, see docs/traffic-signals.md). Collinear
 * halves of one crossing (split by a median) become one crossing whose `halves` keep the crosswalk indexes
 * (the signal programme's pedestrian heads). Returns [{id, junction, signal, halves: [{index, ax, az, bx,
 * bz}], ax, az, bx, bz, len, dx, dz, x, z, inferred, minor}].
 */
export function buildCrossings(junctions, {minorRank = 1} = {}) {
  const out = []
  for (const J of junctions ?? []) {
    const list = (J.crosswalks ?? []).map((c, index) => ({
      index,
      ax: c.a[0],
      az: c.a[1],
      bx: c.b[0],
      bz: c.b[1],
      inferred: !!c.inferred,
    }))
    if (!list.length) continue
    // Union collinear halves: parallel, and the gap between them runs along the same line.
    const parent = list.map((_, i) => i)
    const find = i => {
      while (parent[i] !== i) i = parent[i]
      return i
    }
    for (let i = 0; i < list.length; i++)
      for (let j = i + 1; j < list.length; j++) {
        const p = list[i],
          q = list[j]
        const [ux, uz] = norm(p.bx - p.ax, p.bz - p.az)
        const [vx, vz] = norm(q.bx - q.ax, q.bz - q.az)
        if (Math.abs(ux * vx + uz * vz) < 0.9) continue
        let best = Infinity,
          gx = 0,
          gz = 0
        for (const [x1, z1] of [
          [p.ax, p.az],
          [p.bx, p.bz],
        ])
          for (const [x2, z2] of [
            [q.ax, q.az],
            [q.bx, q.bz],
          ]) {
            const d = Math.hypot(x2 - x1, z2 - z1)
            if (d < best) {
              best = d
              gx = x2 - x1
              gz = z2 - z1
            }
          }
        if (best > 14) continue
        if (best > 0.5 && Math.abs((gx * ux + gz * uz) / best) < 0.8) continue
        parent[find(j)] = find(i)
      }
    const groups = new Map()
    list.forEach((c, i) => {
      const root = find(i)
      if (!groups.has(root)) groups.set(root, [])
      groups.get(root).push(c)
    })
    const cx = J.p?.[0] ?? 0,
      cz = J.p?.[1] ?? 0
    for (const halves of groups.values()) {
      const h0 = halves[0]
      const [ux, uz] = norm(h0.bx - h0.ax, h0.bz - h0.az)
      let lo = Infinity,
        hi = -Infinity
      for (const h of halves)
        for (const t of [(h.ax - h0.ax) * ux + (h.az - h0.az) * uz, (h.bx - h0.ax) * ux + (h.bz - h0.az) * uz]) {
          lo = Math.min(lo, t)
          hi = Math.max(hi, t)
        }
      const ax = h0.ax + ux * lo,
        az = h0.az + uz * lo,
        bx = h0.ax + ux * hi,
        bz = h0.az + uz * hi
      out.push({
        id: out.length,
        junction: J.id,
        signal: J.signal ?? null,
        halves,
        ax,
        az,
        bx,
        bz,
        len: hi - lo,
        dx: ux,
        dz: uz,
        x: (ax + bx) / 2,
        z: (az + bz) / 2,
        cx,
        cz,
        inferred: halves.every(h => h.inferred),
        minor: (J.r ?? 1) <= minorRank,
      })
    }
  }
  return out
}

/**
 * `(x, z) → bool`: is the point on a motor lane of `net` (buildNetwork) — within half the lane width plus
 * `margin` of its centre line? Routes use it so a sidewalk segment never runs over a carriageway.
 */
export function roadTester(net, margin = 0.3) {
  const CELL = 16
  const grid = new Map()
  // Pieces: [ax, az, bx, bz, half width] for lane centre lines and junction connector polylines (the box).
  const add = (ax, az, bx, bz, half) => {
    const piece = [ax, az, bx, bz, half]
    const x0 = Math.floor((Math.min(ax, bx) - half) / CELL),
      x1 = Math.floor((Math.max(ax, bx) + half) / CELL)
    const z0 = Math.floor((Math.min(az, bz) - half) / CELL),
      z1 = Math.floor((Math.max(az, bz) + half) / CELL)
    for (let gx = x0; gx <= x1; gx++)
      for (let gz = z0; gz <= z1; gz++) {
        const k = gx * 100003 + gz
        let cell = grid.get(k)
        if (!cell) {
          cell = []
          grid.set(k, cell)
        }
        cell.push(piece)
      }
  }
  for (const lane of net.lanes.values()) {
    if (lane.internal) continue
    add(lane.ax, lane.az, lane.bx, lane.bz, (lane.width ?? 3) / 2 + margin)
  }
  for (const conn of net.conns ?? []) {
    if (!conn.junction) continue
    const pts = conn.poly.points
    const half = (conn.from.width ?? 3) / 2 + margin
    for (let i = 2; i < pts.length; i += 2) add(pts[i - 2], pts[i - 1], pts[i], pts[i + 1], half)
  }
  return (x, z) => {
    for (const [ax, az, bx, bz, half] of grid.get(Math.floor(x / CELL) * 100003 + Math.floor(z / CELL)) ?? []) {
      const ex = bx - ax,
        ez = bz - az
      const l2 = ex * ex + ez * ez || 1
      const t = Math.max(0, Math.min(1, ((x - ax) * ex + (z - az) * ez) / l2))
      if (Math.hypot(x - ax - ex * t, z - az - ez * t) < half) return true
    }
    return false
  }
}

/** Does sidewalk segment `g` stay off the road (sampled every metre, ends included)? */
function offRoad(g, onRoad) {
  if (!onRoad) return true
  const n = Math.max(1, Math.ceil(g.len))
  for (let i = 0; i <= n; i++) if (onRoad(g.ax + (g.bx - g.ax) * (i / n), g.az + (g.bz - g.az) * (i / n))) return false
  return true
}

/** Longest off-road tail from (x, z) along (ux, uz), up to `len` m; 0 when the first metres are on the road. */
function safeTail(x, z, ux, uz, len, onRoad) {
  if (!onRoad) return len
  let ok = 0
  for (let d = 1; d <= len; d += 1) {
    if (onRoad(x + ux * d, z + uz * d)) break
    ok = d
  }
  return ok
}

/** Unit vector along the road a crossing end sits on, pointing away from the junction centre. */
function roadOut(cr, ex, ez) {
  let rx = -cr.dz,
    rz = cr.dx
  if ((ex - cr.cx) * rx + (ez - cr.cz) * rz < 0) {
    rx = -rx
    rz = -rz
  }
  return [rx, rz]
}

/** Sidewalk point just off the kerb behind crossing end `end` (0 = a, 1 = b). */
export function kerbPoint(cr, end, back = 1.2) {
  const ex = end ? cr.bx : cr.ax,
    ez = end ? cr.bz : cr.az
  const s = end ? 1 : -1
  return [ex + cr.dx * s * back, ez + cr.dz * s * back]
}

/**
 * A walk around one junction: sidewalk tail in → crossing → (corner walk → second crossing, sometimes) →
 * sidewalk tail out. `crossings` = the crossings of that junction; `onRoad` (roadTester) keeps every sidewalk
 * segment off the carriageway. Returns a segment list or null.
 */
export function junctionRoute(crossings, random, {tail = [15, 35], second = 0.35, onRoad = null} = {}) {
  if (!crossings.length) return null
  const first = crossings[Math.floor(random() * crossings.length)]
  const startEnd = random() < 0.5 ? 0 : 1
  const segs = []
  const [k0x, k0z] = kerbPoint(first, startEnd)
  if (onRoad?.(k0x, k0z)) return null
  const [o0x, o0z] = roadOut(first, k0x, k0z)
  const t0 = safeTail(k0x, k0z, o0x, o0z, tail[0] + random() * (tail[1] - tail[0]), onRoad)
  if (t0 < 3) return null
  segs.push(segment(k0x + o0x * t0, k0z + o0z * t0, k0x, k0z, 'walk'))
  let cr = first,
    from = startEnd
  for (let hop = 0; hop < 3; hop++) {
    const [ax, az] = kerbPoint(cr, from)
    const [bx, bz] = kerbPoint(cr, 1 - from)
    segs.push(segment(ax, az, bx, bz, 'cross', PED_WIDTHS.cross, cr))
    if (hop === 2 || random() >= second) break
    // Corner walk to another crossing whose end is at this corner.
    let best = null
    for (const other of crossings) {
      if (other === cr) continue
      for (const end of [0, 1]) {
        const [px, pz] = kerbPoint(other, end)
        const d = Math.hypot(px - bx, pz - bz)
        if (d <= 3 || d >= 16 || (best && d >= best.d)) continue
        // Round the corner through a point pushed away from the junction centre, off the road.
        const mx = (bx + px) / 2,
          mz = (bz + pz) / 2
        const [ox, oz] = norm(mx - cr.cx, mz - cr.cz)
        const cx = mx + ox * 2,
          cz = mz + oz * 2
        if (!offRoad(segment(bx, bz, cx, cz), onRoad) || !offRoad(segment(cx, cz, px, pz), onRoad)) continue
        best = {other, end, d, px, pz, cx, cz}
      }
    }
    if (!best) break
    segs.push(segment(bx, bz, best.cx, best.cz, 'walk'))
    segs.push(segment(best.cx, best.cz, best.px, best.pz, 'walk'))
    cr = best.other
    from = best.end
  }
  const last = segs[segs.length - 1]
  if (onRoad?.(last.bx, last.bz)) return null
  const [ox, oz] = roadOut(cr, last.bx, last.bz)
  const t1 = safeTail(last.bx, last.bz, ox, oz, tail[0] + random() * (tail[1] - tail[0]), onRoad)
  if (t1 < 3) return null
  segs.push(segment(last.bx, last.bz, last.bx + ox * t1, last.bz + oz * t1, 'walk'))
  return segs.filter(s => s.len > 0.2)
}

/**
 * A mid-block crossing over a minor two-way road of the vehicle network `net` (buildNetwork): sidewalk
 * tail → jaywalk from kerb to kerb → sidewalk tail. Only for minor classes; the hasty walker still waits
 * for a gap in traffic (pedestrians.mjs). Options {tail, onRoad}. Returns null when the link doesn't qualify.
 */
export function jaywalkRoute(net, link, random, options = {}) {
  const tail = options.tail ?? [10, 25]
  const lane = link.lanes[link.lanes.length - 1]
  if (!lane || !MINOR_CLASSES.has(lane.cls ?? '') || lane.len < 80) return null
  const back = net.linkByKey.get(`${link.to}>${link.from}`)
  if (!back || lane.junction?.signal != null) return null
  const other = back.lanes[back.lanes.length - 1]
  const s = lane.len * (0.35 + random() * 0.3)
  const rx = -lane.dz,
    rz = lane.dx
  const half = (lane.width ?? 3) / 2 + 1
  const ax = lane.ax + lane.dx * s + rx * half,
    az = lane.az + lane.dz * s + rz * half
  // Project onto the opposite direction's kerb.
  const t = (ax - other.ax) * other.dx + (az - other.az) * other.dz
  const orx = -other.dz,
    orz = other.dx
  const oh = (other.width ?? 3) / 2 + 1
  const bx = other.ax + other.dx * t + orx * oh,
    bz = other.az + other.dz * t + orz * oh
  const w = Math.hypot(bx - ax, bz - az)
  if (w < 4 || w > 16) return null
  const t0 = tail[0] + random() * (tail[1] - tail[0])
  const dir = random() < 0.5 ? 1 : -1
  const onRoad = options.onRoad
  if (onRoad && (onRoad(ax, az) || onRoad(bx, bz))) return null
  if (
    safeTail(ax, az, -lane.dx * dir, -lane.dz * dir, t0, onRoad) < Math.floor(t0) ||
    safeTail(bx, bz, -lane.dx * dir, -lane.dz * dir, t0, onRoad) < Math.floor(t0)
  )
    return null
  return [
    segment(ax - lane.dx * t0 * dir, az - lane.dz * t0 * dir, ax, az, 'walk'),
    segment(ax, az, bx, bz, 'jay', PED_WIDTHS.jay, {
      id: -1 - link.index,
      jay: true,
      ax,
      az,
      bx,
      bz,
      len: w,
      dx: (bx - ax) / w,
      dz: (bz - az) / w,
      minor: true,
      signal: null,
    }),
    segment(bx, bz, bx - lane.dx * t0 * dir, bz - lane.dz * t0 * dir, 'walk'),
  ]
}
