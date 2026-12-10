// Sidewalk network for server-hosted pedestrians (rt, city-peds.mjs): the baked sidewalk centre lines of the
// road graph (`lanes[].npcWalks`, checked against the tiles' sidewalk faces by pipeline/npc_network.py) joined
// into one walkable graph — pieces that meet, corners rounded where two sidewalks end close by, and the
// junctions' crosswalks (painted and inferred) linking the kerbs on both sides. Walkers wander it freely.
// Pure data, no three.js / DOM. Reference: docs/traffic-pedestrians.md「服务端行人」.
import {PED_WIDTHS, buildCrossings, kerbPoint, segment} from './ped-network.mjs'

export const SIDEWALKS = Object.freeze({
  /** Piece ends closer than this are one node (m). */
  snap: 1.5,
  /** A dangling end is joined round a corner to another sidewalk end or point within this (m). */
  corner: 9,
  /** A crosswalk end joins the nearest sidewalk point within this (m): the baked sidewalks stop short of
   * the junction (median 9 m from the kerb end). */
  kerb: 18,
  /** Sidewalk width from the baked clearance profile, clamped (m). */
  minWidth: 1.4,
  maxWidth: 3.4,
  /** Pieces shorter than this are dropped (m). */
  minPiece: 1,
  /** Spawn cells (m). */
  cell: 64,
})

// Shizijie (十字街): the four surface crossings are replaced by the underground passage (IDOK-301); its
// crosswalks are not drawn, so walkers never cross there. Same polygon as web/src/shizijie-zone.ts
// `SHIZIJIE_NO_CROSSWALK_POLY`, relative to the landmark origin.
const SHIZIJIE_ORIGIN = [-879.7502021582604, -169.62604470000713]
const SHIZIJIE_NO_CROSSWALK = [
  [-120, -50],
  [-52, -50],
  [-30, -110],
  [55, -110],
  [55, -40],
  [125, -30],
  [125, 55],
  [40, 55],
  [30, 105],
  [-65, 105],
  [-65, 45],
  [-120, 45],
]

function inPoly(x, z, poly) {
  let inside = false
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, zi] = poly[i],
      [xj, zj] = poly[j]
    if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside
  }
  return inside
}
export const noSurfaceCrossing = (x, z) => inPoly(x - SHIZIJIE_ORIGIN[0], z - SHIZIJIE_ORIGIN[1], SHIZIJIE_NO_CROSSWALK)

/** Median of the narrower side of each clearance station (mm), as a symmetric width in metres. */
function widthOf(profile) {
  const sides = (profile ?? []).filter(Boolean).map(([l, r]) => Math.min(l, r) / 1000)
  if (!sides.length) return PED_WIDTHS.walk
  sides.sort((a, b) => a - b)
  const w = 2 * sides[Math.floor(sides.length / 2)]
  return Math.max(SIDEWALKS.minWidth, Math.min(SIDEWALKS.maxWidth, w))
}

/** Is the straight line from a to b clear of the carriageway (sampled every metre, ends excluded)? */
function clear(ax, az, bx, bz, onRoad) {
  if (!onRoad) return true
  const n = Math.max(1, Math.ceil(Math.hypot(bx - ax, bz - az)))
  for (let i = 1; i < n; i++) if (onRoad(ax + ((bx - ax) * i) / n, az + ((bz - az) * i) / n)) return false
  return true
}

/**
 * Builds the sidewalk graph.
 * @param graph   road graph (`lanes` with `npcWalks` / `pedProfiles`, `junctions` with `crosswalks`)
 * @param options `{onRoad}`: (x, z) → bool, the carriageway test (ped-network.mjs roadTester); sidewalk
 *                pieces are cut where they touch it, corners and kerb links must stay off it.
 * Returns `{nodes, edges, cells, length, crossings}`: nodes `{id, x, z, edges: edge ids}`, edges `{id, a, b,
 * len, kind: 'walk'|'cross', width, crossing}` (undirected; `walk(edge, fromNode)` gives the directed segment),
 * `cells` = 64 m cell key → edge ids (walk edges, for spawning), `length` = metres of sidewalk.
 */
export function buildSidewalks(graph, {onRoad = null} = {}) {
  const C = SIDEWALKS
  const nodes = []
  const edges = []
  const grid = new Map()
  const gkey = (x, z) => Math.floor(x / 4) * 100003 + Math.floor(z / 4)
  function nodeAt(x, z, snap = C.snap) {
    const cx = Math.floor(x / 4),
      cz = Math.floor(z / 4)
    let best = null,
      bd = snap
    for (let i = -1; i <= 1; i++)
      for (let j = -1; j <= 1; j++)
        for (const n of grid.get((cx + i) * 100003 + (cz + j)) ?? []) {
          const d = Math.hypot(n.x - x, n.z - z)
          if (d < bd) {
            bd = d
            best = n
          }
        }
    if (best) return best
    const n = {id: nodes.length, x, z, edges: []}
    nodes.push(n)
    const k = gkey(x, z)
    let cell = grid.get(k)
    if (!cell) {
      cell = []
      grid.set(k, cell)
    }
    cell.push(n)
    return n
  }
  const linked = (a, b) => a.edges.some(e => edges[e].a === b.id || edges[e].b === b.id)
  function addEdge(a, b, kind, width, crossing = null) {
    if (a === b || linked(a, b)) return null
    const len = Math.hypot(b.x - a.x, b.z - a.z)
    if (len < 0.3) return null
    const e = {
      id: edges.length,
      a: a.id,
      b: b.id,
      len,
      kind,
      width,
      crossing,
    }
    edges.push(e)
    a.edges.push(e.id)
    b.edges.push(e.id)
    return e
  }

  // 1. Baked sidewalk pieces, cut where they touch the carriageway.
  for (const lane of graph.lanes ?? []) {
    const walks = lane.npcWalks
    if (!walks?.length) continue
    walks.forEach(([ax, az, bx, bz], index) => {
      const width = widthOf(lane.pedProfiles?.[index]?.[0])
      const len = Math.hypot(bx - ax, bz - az)
      if (len < C.minPiece) return
      const n = Math.max(1, Math.ceil(len))
      let start = null
      for (let i = 0; i <= n; i++) {
        const t = i / n,
          x = ax + (bx - ax) * t,
          z = az + (bz - az) * t
        const ok = !onRoad?.(x, z)
        if (ok && start === null) start = t
        if ((!ok || i === n) && start !== null) {
          const end = ok ? t : (i - 1) / n
          if ((end - start) * len >= C.minPiece)
            addEdge(
              nodeAt(ax + (bx - ax) * start, az + (bz - az) * start),
              nodeAt(ax + (bx - ax) * end, az + (bz - az) * end),
              'walk',
              width,
            )
          start = null
        }
      }
    })
  }

  // Walk edges by 8 m cell (bounding box), for attaching corners and kerbs to the nearest sidewalk point.
  const egrid = new Map()
  const EC = 8
  function register(e) {
    const a = nodes[e.a],
      b = nodes[e.b]
    for (let gx = Math.floor(Math.min(a.x, b.x) / EC); gx <= Math.floor(Math.max(a.x, b.x) / EC); gx++)
      for (let gz = Math.floor(Math.min(a.z, b.z) / EC); gz <= Math.floor(Math.max(a.z, b.z) / EC); gz++) {
        const k = gx * 100003 + gz
        let cell = egrid.get(k)
        if (!cell) {
          cell = []
          egrid.set(k, cell)
        }
        cell.push(e.id)
      }
  }
  for (const e of edges) register(e)
  /** Nearest point on a walk edge within `reach` of (x, z) reachable in a straight line off the road. */
  function nearestPoint(x, z, reach, skip = null) {
    let best = null
    const r = Math.ceil(reach / EC),
      cx = Math.floor(x / EC),
      cz = Math.floor(z / EC)
    const seen = new Set()
    for (let i = -r; i <= r; i++)
      for (let j = -r; j <= r; j++)
        for (const id of egrid.get((cx + i) * 100003 + (cz + j)) ?? []) {
          if (seen.has(id)) continue
          seen.add(id)
          const e = edges[id]
          if (e.kind !== 'walk' || skip?.(e)) continue
          const a = nodes[e.a],
            b = nodes[e.b]
          const ex = b.x - a.x,
            ez = b.z - a.z
          const t = Math.max(0, Math.min(1, ((x - a.x) * ex + (z - a.z) * ez) / (ex * ex + ez * ez || 1)))
          const px = a.x + ex * t,
            pz = a.z + ez * t
          const d = Math.hypot(px - x, pz - z)
          if (d >= reach || (best && d >= best.d)) continue
          if (!clear(x, z, px, pz, onRoad)) continue
          best = {e, t, px, pz, d}
        }
    return best
  }
  /** The node at a found point: an end of the edge when close to it, else the edge split there. */
  function nodeOn(hit) {
    const {e} = hit
    const a = nodes[e.a],
      b = nodes[e.b]
    if (hit.t * e.len < C.snap) return a
    if ((1 - hit.t) * e.len < C.snap) return b
    const m = {id: nodes.length, x: hit.px, z: hit.pz, edges: []}
    nodes.push(m)
    // e becomes a→m; a new edge m→b takes the rest.
    b.edges.splice(b.edges.indexOf(e.id), 1)
    e.b = m.id
    e.len = Math.hypot(m.x - a.x, m.z - a.z)
    m.edges.push(e.id)
    const rest = {
      id: edges.length,
      a: m.id,
      b: b.id,
      len: Math.hypot(b.x - m.x, b.z - m.z),
      kind: 'walk',
      width: e.width,
      crossing: null,
    }
    edges.push(rest)
    m.edges.push(rest.id)
    b.edges.push(rest.id)
    register(rest)
    return m
  }

  // 2. Corners: a dangling end joins the nearest point of another sidewalk ahead of it within reach, off the road.
  for (const n of nodes.slice()) {
    if (n.edges.length !== 1) continue
    const own = edges[n.edges[0]]
    const other = nodes[own.a === n.id ? own.b : own.a]
    const ox = (n.x - other.x) / own.len,
      oz = (n.z - other.z) / own.len
    const hit = nearestPoint(n.x, n.z, C.corner, e => {
      if (e.a === n.id || e.b === n.id) return true
      // Ahead of the dangling end, not back along its own sidewalk.
      const a = nodes[e.a],
        b = nodes[e.b]
      const mx = (a.x + b.x) / 2 - n.x,
        mz = (a.z + b.z) / 2 - n.z
      const ahead = (mx * ox + mz * oz) / (Math.hypot(mx, mz) || 1)
      const parallel = Math.abs(((b.x - a.x) * ox + (b.z - a.z) * oz) / (e.len || 1))
      return ahead < -0.2 && parallel > 0.9
    })
    if (hit) addEdge(n, nodeOn(hit), 'walk', Math.min(own.width, PED_WIDTHS.walk))
  }

  // 3. Crosswalks: each end's kerb point joins the nearest sidewalk point; both ends joined = a crossing edge.
  const crossings = buildCrossings(graph.junctions ?? []).filter(c => !noSurfaceCrossing(c.x, c.z))
  let crossingCount = 0
  for (const cr of crossings) {
    const ends = [0, 1].map(end => {
      // Just off the kerb; an inferred end on the lane edge steps back further.
      for (const back of [1.2, 2.5]) {
        const [x, z] = kerbPoint(cr, end, back)
        if (!onRoad?.(x, z)) return {x, z, hit: nearestPoint(x, z, C.kerb)}
      }
      return {hit: null}
    })
    if (!ends[0].hit || !ends[1].hit || ends[0].hit.e === ends[1].hit.e) continue
    const na = nodeOn(ends[0].hit)
    // The first split may have moved the second hit's edge: look it up again.
    const hb = nearestPoint(ends[1].x, ends[1].z, C.kerb)
    if (!hb) continue
    const nb = nodeOn(hb)
    if (na === nb) continue
    const ka = {
      id: nodes.length,
      x: ends[0].x,
      z: ends[0].z,
      edges: [],
      kerb: true,
    }
    nodes.push(ka)
    const kb = {
      id: nodes.length,
      x: ends[1].x,
      z: ends[1].z,
      edges: [],
      kerb: true,
    }
    nodes.push(kb)
    addEdge(na, ka, 'walk', PED_WIDTHS.walk)
    addEdge(ka, kb, 'cross', PED_WIDTHS.cross, cr)
    addEdge(kb, nb, 'walk', PED_WIDTHS.walk)
    crossingCount++
  }

  // Spawn cells: walk edges by the cell of their midpoint.
  const cells = new Map()
  let length = 0
  for (const e of edges) {
    if (e.kind !== 'walk') continue
    length += e.len
    const a = nodes[e.a],
      b = nodes[e.b]
    const k = cellKey(Math.floor((a.x + b.x) / 2 / C.cell), Math.floor((a.z + b.z) / 2 / C.cell))
    let list = cells.get(k)
    if (!list) {
      list = []
      cells.set(k, list)
    }
    list.push(e.id)
  }
  return {nodes, edges, cells, length, crossings: crossingCount}
}

export const cellKey = (cx, cz) => (cx + 32768) * 65536 + (cz + 32768)

/** Directed route segment for walking `edge` away from node `from` (ped-network.mjs segment). */
export function walkSegment(net, edge, from) {
  const a = net.nodes[from === edge.a ? edge.a : edge.b],
    b = net.nodes[from === edge.a ? edge.b : edge.a]
  const g = segment(a.x, a.z, b.x, b.z, edge.kind, edge.width, edge.crossing)
  g.edge = edge.id
  g.to = b.id
  return g
}
