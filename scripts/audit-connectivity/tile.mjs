// One tile of the city-wide connectivity audit (IDOK-1155), run inside a worker of scripts/audit-connectivity.mjs.
//
// The geometry is the client's own: `streetGeometry` from web/src/street-worker.ts builds the street surfaces from
// the decoded GL04 tile the same way the street worker does, the bridge deck is the packed deck plus the baked repair
// (collision element 8) and the baked 阳桥 deck (element 9), and the walk colliders are built with the physics helpers
// (`weldedSurface`, `filterBridgeOverRoad`, the Rapier collider guards) and queried through `playerSupport` from
// web/src/walk/support.ts. Three small pieces of world.ts that are not exported are repeated here and marked as such:
// the ground grid (`detail`), the pond triangles (`chunkWater`) and the physics height field (`fineField`).
import {readFileSync} from 'node:fs'
import {TriIndex} from './tri-index.mjs'
import {cluster, r1, r2} from './runs.mjs'
import {chaseCamera, groundPits, landmarkSeams} from './surface-checks.mjs'
import {edgeRuns, platformFindings, shorelineMetrics} from './foundation-metrics.mjs'
import {surfaceTopOf} from './surface-top.mjs'

const DRY = -32768
const R = (await import('@dimforge/rapier3d-compat')).default
await R.init()
const {setBakedFixes} = await import('../../web/src/baked-fixes.ts')
const {streetGeometry} = await import('../../web/src/street-worker.ts')
const {weldedSurface, filterBridgeOverRoad, roadSettings, streetFloorCells, walkGroundHeights} = await import(
  '../../web/src/walk/collider-geometry.ts'
)
const {createSafeHeightfieldCollider, createSafeTrimeshCollider} = await import('../../web/src/walk/rapier-guard.ts')
const {playerSupport} = await import('../../web/src/walk/support.ts')
const channel = JSON.parse(
  readFileSync(new URL('../../pipeline/data/landmarks/yangqiao-channel.json', import.meta.url)),
)

// Path kinds (docs/chunk-format.md): 0 carriageway, 1 sidewalk, 2 lane line, 4 verge, 5 cycle lane, 6 footway/square.
const WALK_KINDS = new Set([0, 1, 4, 5, 6])
const SKIRT = 3

// ---------------------------------------------------------------------------------------------- decoding
export function decodeTile(buffer) {
  const view = new DataView(buffer)
  if (view.getUint32(0) !== 0x474c3034) throw Error('Invalid GL04 tile')
  const [vertices, count, collision, imageBytes, triangles] = [4, 8, 12, 16, 20].map(o => view.getUint32(o, true))
  let offset = 24
  const terrain = new Int16Array(buffer.slice(offset, offset + 8450))
  offset += 8450
  const water = new Int16Array(buffer.slice(offset, offset + 8450))
  offset += 8450
  offset += vertices * 6 + vertices * 3 + count * 4
  const sections = JSON.parse(new TextDecoder().decode(new Uint8Array(buffer, offset, collision)))
  offset += collision
  const [
    solids,
    streets,
    thin = [],
    asphalt = [],
    rails = [],
    signs = [],
    railCuts = [],
    walkFloors = [],
    deckRepair,
    yangqiaoBake,
    structures = null,
  ] = sections
  const end = offset + imageBytes,
    tail = end + triangles * 18
  const deck = Float32Array.from(new Int16Array(buffer.slice(end, tail)), v => v / 100)
  const underlay = buffer.byteLength - tail ? new Int16Array(buffer.slice(tail)) : terrain
  return {
    terrain,
    water,
    underlay,
    solids,
    walkFloors,
    streets,
    thin,
    asphalt,
    rails,
    signs,
    railCuts,
    deck,
    deckRepair,
    yangqiaoBake,
    structures,
  }
}

function pointInRing(x, z, ring) {
  let hit = false
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [ax, az] = ring[i],
      [bx, bz] = ring[j]
    if (az > z !== bz > z && x < ((bx - ax) * (z - az)) / (bz - az) + ax) hit = !hit
  }
  return hit
}

// ---------------------------------------------------------------------------------------------- world.ts mirrors
/** world.ts detail(): ground grid heights as the ground mesh has them before streets (street input) and after. */
function groundGrid(tile, data) {
  const {underlay, water, railCuts} = data
  const sample = (col, row) => underlay[row * 65 + col] / 10
  const lerp = (a, b, t) => a + (b - a) * t
  const step = tile.mesh === 4 || water.some(v => v !== DRY) ? 4 : 8,
    segments = 256 / step,
    stride = segments + 1
  const edgeWet = (vertical, edge) =>
    Array.from({length: 65}, (_, at) => water[vertical ? at * 65 + edge : edge * 65 + at]).some(v => v !== DRY)
  const wetEdges = [edgeWet(true, 0), edgeWet(true, 64), edgeWet(false, 0), edgeWet(false, 64)]
  const before = new Float32Array(stride * stride)
  for (let line = 0; line <= segments; line++)
    for (let column = 0; column <= segments; column++) {
      const col = (column * step) / 4,
        row = (line * step) / 4
      let y
      if ((col === 0 && !wetEdges[0]) || (col === 64 && !wetEdges[1]))
        y = lerp(sample(col, row & ~7), sample(col, Math.min(64, (row & ~7) + 8)), (row % 8) / 8)
      else if ((row === 0 && !wetEdges[2]) || (row === 64 && !wetEdges[3]))
        y = lerp(sample(col & ~7, row), sample(Math.min(64, (col & ~7) + 8), row), (col % 8) / 8)
      else y = sample(col, row)
      before[line * stride + column] = y
    }
  const after = before.slice()
  const terrain = data.terrain.slice(),
    under = data.underlay.slice(),
    wet = water.slice()
  if (step === 4 && tile.z === 256 && (tile.x === -1280 || tile.x === -1024)) {
    // openYangqiaoChannel (same data file, as pipeline/bridge_decks.mjs)
    const bed = Int16Array.from(under)
    for (const [east, south, level] of channel.cuts) {
      const column = (east - tile.x) / 4,
        row = (south - tile.z) / 4
      if (column < 0 || column > 64 || row < 0 || row > 64) continue
      const index = row * 65 + column
      bed[index] = Math.min(bed[index], level)
      if (bed[index] < channel.waterDm) wet[index] = channel.waterDm
    }
    for (let index = 0; index < bed.length; index++)
      if (bed[index] !== under[index]) {
        after[index] = bed[index] / 10
        under[index] = bed[index]
        terrain[index] = bed[index]
      }
  }
  for (const [index, cm] of railCuts) after[index] = cm / 100
  const sampler = grid => (x, z) => {
    const col = Math.min(segments - 1, Math.max(0, Math.floor(x / step))),
      row = Math.min(segments - 1, Math.max(0, Math.floor(z / step))),
      at = row * stride + col
    const u = x / step - col,
      v = z / step - row,
      a = grid[at],
      b = grid[at + 1],
      c = grid[at + stride],
      d = grid[at + stride + 1]
    return u + v <= 1 ? a + (b - a) * u + (c - a) * v : d + (c - d) * (1 - u) + (b - d) * (1 - v)
  }
  return {
    step,
    segments,
    stride,
    before,
    after,
    wetEdges,
    ground: sampler(after),
    streetGround: sampler(before),
    terrain,
    underlay: under,
    water: wet,
    railCutVertices: new Set(railCuts.map(([i]) => i)),
  }
}

/** look/water.ts chunkWater(): the pond triangles (tile-local). */
function pondTriangles(water, bed) {
  const out = []
  for (let row = 0; row < 64; row++)
    for (let col = 0; col < 64; col++) {
      let level = -Infinity,
        wet = 0
      const corner = row * 65 + col,
        corners = [corner, corner + 65, corner + 1, corner + 66]
      for (const at of corners)
        if (water[at] !== DRY) {
          wet++
          level = Math.max(level, water[at] / 10)
        }
      if (!wet) continue
      const x0 = col * 4,
        z0 = row * 4,
        x1 = x0 + 4,
        z1 = z0 + 4
      if (wet === 4 && corners.every(at => water[at] === water[corner] && water[at] > bed[at])) {
        out.push([x0, level, z0, x0, level, z1, x1, level, z0], [x1, level, z0, x0, level, z1, x1, level, z1])
        continue
      }
      for (const triangle of [
        [corner, corner + 65, corner + 1],
        [corner + 1, corner + 65, corner + 66],
      ]) {
        const levels = triangle.map(at => water[at]).filter(v => v !== DRY)
        if (!levels.length) continue
        const shoreLevel = Math.min(...levels)
        const vertices = triangle.map(at => {
          const h = water[at] === DRY ? shoreLevel : water[at]
          return {x: 4 * (at % 65), z: 4 * Math.floor(at / 65), y: h / 10, depth: h - bed[at]}
        })
        const clipped = []
        for (let i = 0; i < 3; i++) {
          const s = vertices[i],
            e = vertices[(i + 1) % 3]
          if (s.depth > 0) clipped.push(s)
          if (s.depth > 0 !== e.depth > 0) {
            const t = s.depth / (s.depth - e.depth)
            clipped.push({x: s.x + t * (e.x - s.x), y: s.y + t * (e.y - s.y), z: s.z + t * (e.z - s.z)})
          }
        }
        for (let i = 2; i < clipped.length; i++) {
          const a = clipped[0],
            b = clipped[i - 1],
            c = clipped[i]
          out.push([a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z])
        }
      }
    }
  return out
}

/** physics.ts fineField(): the 64-cell walk height field of a loaded tile (shared `walkGroundHeights`). */
function fineField(g, streets, deck) {
  const stride = g.stride,
    pos = g.after,
    cuts = g.railCutVertices
  const visibleAt = (col, row) => {
    const at = row * 65 + col,
      coarse = (row >> 1) * stride + (col >> 1)
    return stride === 65
      ? pos[at]
      : col % 2 && row % 2
        ? (pos[coarse + 1] + pos[coarse + stride]) / 2
        : (pos[coarse] + pos[coarse + (col % 2) + (row % 2) * stride]) / 2
  }
  const railCut = cuts.size
    ? (col, row) => {
        const coarse = (row >> 1) * stride + (col >> 1)
        return stride === 65
          ? cuts.has(row * 65 + col)
          : col % 2 && row % 2
            ? cuts.has(coarse + 1) || cuts.has(coarse + stride)
            : cuts.has(coarse) || cuts.has(coarse + (col % 2) + (row % 2) * stride)
      }
    : null
  const floor =
    streets.road.length || streets.sidewalk.length || deck.length
      ? streetFloorCells(streets.road, streets.sidewalk, deck)
      : null
  return {cells: 64, heights: walkGroundHeights(visibleAt, g.water, g.terrain, railCut, floor)}
}

// ---------------------------------------------------------------------------------------------- physics
function buildPhysics(g, streets, deck, thin) {
  const world = new R.World({x: 0, y: -9.81, z: 0})
  const kinds = new Map()
  const fakeDetail = {
    groundMesh: {geometry: {getAttribute: () => ({getY: i => g.after[i]}), parameters: {widthSegments: g.segments}}},
    water: g.water,
    terrain: g.terrain,
  }
  const field = fineField(g, streets, deck)
  const hf = createSafeHeightfieldCollider(
    world,
    R,
    field.cells,
    field.heights,
    {x: 256, y: 1, z: 256},
    {flags: R.HeightFieldFlags.FIX_INTERNAL_EDGES, translate: [128, 0, 128], label: 'ground'},
  )
  if (hf) kinds.set(hf.handle, 'ground')
  const drain = gen => {
    let step
    do step = gen.next()
    while (!step.done)
    return step.value
  }
  const made = []
  const addMesh = (meshData, kind) => {
    if (!meshData) return
    const info = {kind, tris: meshData.indices.length / 3}
    const coll = createSafeTrimeshCollider(world, R, meshData.vertices, meshData.indices, {
      flags: meshData.flags,
      stopOnTrap: true,
      label: kind,
      onFiltered: (dropped, kept) => {
        info.dropped = dropped
        info.kept = kept
      },
      onFallback: () => {
        info.fallback = true
      },
      onFailure: (_diag, error) => {
        info.failed = String(error)
      },
    })
    if (coll) kinds.set(coll.handle, kind)
    else info.failed ??= 'null'
    made.push(info)
  }
  if (streets.sidewalk.length)
    addMesh(drain(weldedSurface(streets.sidewalk, null, fakeDetail, 0.65, 0.38, 1.4, 2.4)), 'sidewalk')
  if (streets.road.length)
    addMesh(drain(weldedSurface(filterBridgeOverRoad(streets.road, deck), null, fakeDetail, ...roadSettings)), 'road')
  if (deck.length) {
    const indices = [[], []]
    for (let face = 0; face < deck.length / 9; face++)
      indices[thin.has(face) ? 1 : 0].push(face * 3, face * 3 + 1, face * 3 + 2)
    for (const faces of indices)
      if (faces.length) addMesh(drain(weldedSurface(deck, faces, fakeDetail, 0.8, 1.2, 2.8, 5)), 'deck')
  }
  world.step()
  const ray = new R.Ray({x: 0, y: 0, z: 0}, {x: 0, y: -1, z: 0})
  const filters = new Map()
  const WALKABLE = new Set(['ground', 'sidewalk', 'road', 'deck'])
  const filterFor = kind => {
    let f = filters.get(kind)
    if (!f) {
      f = kind === 'walk' ? c => WALKABLE.has(kinds.get(c.handle)) : c => kinds.get(c.handle) === kind
      filters.set(kind, f)
    }
    return f
  }
  const sim = {
    surface(east, south, kind, origin = 4000, reach = 6000) {
      if (kind === 'bridgeSurface' || kind === 'landmark') return null
      ray.origin.x = east
      ray.origin.y = origin
      ray.origin.z = south
      const hit = world.castRayAndGetNormal(
        ray,
        reach,
        false,
        undefined,
        undefined,
        undefined,
        undefined,
        filterFor(kind),
      )
      return hit
        ? {
            y: origin - hit.timeOfImpact,
            slope: Math.acos(Math.min(1, Math.abs(hit.normal.y))),
            thin: false,
            kind: kind === 'walk' ? kinds.get(hit.collider.handle) : kind,
          }
        : null
    },
  }
  const support = playerSupport(sim)
  return {supportAt: support.supportAt, sim, made, free: () => world.free()}
}

// ---------------------------------------------------------------------------------------------- helpers

function evalRoadCtrl(ctrl, lx, lz) {
  if (!ctrl) return null
  const [baseMm, deltas] = ctrl
  const u = lx / 8 + 1,
    v = lz / 8 + 1
  const ic = Math.min(32, Math.max(1, Math.floor(u))),
    ir = Math.min(32, Math.max(1, Math.floor(v)))
  const tu = Math.min(1, Math.max(0, u - ic)),
    tv = Math.min(1, Math.max(0, v - ir))
  const w = t => [
    (1 - t) ** 3 / 6,
    (3 * t ** 3 - 6 * t * t + 4) / 6,
    (-3 * t ** 3 + 3 * t * t + 3 * t + 1) / 6,
    t ** 3 / 6,
  ]
  const wu = w(tu),
    wv = w(tv)
  let sum = 0
  for (let dr = 0; dr < 4; dr++)
    for (let dc = 0; dc < 4; dc++) sum += wv[dr] * wu[dc] * deltas[(ir - 1 + dr) * 35 + ic - 1 + dc]
  return (baseMm + sum) / 1000
}

// ---------------------------------------------------------------------------------------------- analysis
/**
 * @param tile manifest chunk record
 * @param buffer gunzipped GL04
 * @param ctx {bakedFixes, thresholds, landmarkTris: Float32Array world-space (9/tri), tunnels: [[ax,az,bx,bz,half]] world,
 *             frozen: bool}
 */
export function analyzeTile(tile, buffer, ctx) {
  const T = ctx.thresholds
  setBakedFixes(ctx.bakedFixes)
  const data = decodeTile(buffer)
  const g = groundGrid(tile, data)
  const paths = data.streets
  const origin = [tile.x, tile.z]
  // ---- bridge deck as world.ts assembles it (packed + repair; 阳桥 bake replaces the deck on its two tiles)
  let deck = data.deck,
    thin = new Set(data.thin)
  if (data.deckRepair?.[0]?.length) {
    const merged = new Float32Array(deck.length + data.deckRepair[0].length),
      base = deck.length / 9
    merged.set(deck)
    data.deckRepair[0].forEach((cm, at) => {
      merged[deck.length + at] = cm / 100
    })
    for (const index of data.deckRepair[1]) thin.add(base + index)
    deck = merged
  }
  if (data.yangqiaoBake && ctx.bakedFixes.includes('worker-9-yangqiao-deck')) {
    const [positions, thinFaces] = data.yangqiaoBake
    deck = Float32Array.from(positions)
    thin = new Set(thinFaces)
  }
  // ---- streets exactly as the worker builds them (road markings graph omitted: paint only)
  const streetFailure = []
  const buildStreets = (...a) => {
    try {
      return streetGeometry(...a)
    } catch (error) {
      streetFailure.push(String(error?.message ?? error))
      return {
        positions: new Float32Array(0),
        kinds: new Uint8Array(0),
        road: new Float32Array(0),
        sidewalk: new Float32Array(0),
      }
    }
  }
  const streets = buildStreets(
    paths,
    g.streetGround,
    data.rails,
    data.signs,
    (() => {
      if (!data.railCuts.length) return g.streetGround
      const cut = g.before.slice()
      for (const [i, cm] of data.railCuts) cut[i] = cm / 100
      const s = g.segments,
        st = g.stride,
        step = g.step
      return (x, z) => {
        const col = Math.min(s - 1, Math.max(0, Math.floor(x / step))),
          row = Math.min(s - 1, Math.max(0, Math.floor(z / step))),
          at = row * st + col
        const u = x / step - col,
          v = z / step - row,
          a = cut[at],
          b = cut[at + 1],
          c = cut[at + st],
          d = cut[at + st + 1]
        return u + v <= 1 ? a + (b - a) * u + (c - a) * v : d + (c - d) * (1 - u) + (b - d) * (1 - v)
      }
    })(),
    tile.stationPaving,
    new Set(tile.roadbeds ?? []),
    origin,
    undefined,
    null,
    paths[27],
    deck.length ? deck : undefined,
  )

  // ---- surface indices (tile-local)
  const top = new TriIndex(4),
    walls = new TriIndex(4),
    deckIdx = new TriIndex(4),
    lm = new TriIndex(4),
    pond = new TriIndex(4),
    structIdx = new TriIndex(4)
  // zz-edge-structures (collision element 10): retaining walls, viaduct edge beams and piers, cm
  const S = data.structures ?? []
  for (let i = 0; i + 8 < S.length; i += 9)
    structIdx.add(
      S[i] / 100,
      S[i + 1] / 100,
      S[i + 2] / 100,
      S[i + 3] / 100,
      S[i + 4] / 100,
      S[i + 5] / 100,
      S[i + 6] / 100,
      S[i + 7] / 100,
      S[i + 8] / 100,
      0,
    )
  const P = streets.positions,
    K = streets.kinds
  for (let i = 0; i < P.length; i += 9) {
    const ax = P[i],
      ay = P[i + 1],
      az = P[i + 2],
      bx = P[i + 3],
      by = P[i + 4],
      bz = P[i + 5],
      cx = P[i + 6],
      cy = P[i + 7],
      cz = P[i + 8]
    const nx = (by - ay) * (cz - az) - (bz - az) * (cy - ay),
      ny = (bz - az) * (cx - ax) - (bx - ax) * (cz - az),
      nz = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax)
    const len = Math.hypot(nx, ny, nz)
    if (len < 1e-9) continue
    const kind = K[i / 3]
    if (kind === SKIRT || Math.abs(ny) / len < 0.5) walls.add(ax, ay, az, bx, by, bz, cx, cy, cz, kind)
    else top.add(ax, ay, az, bx, by, bz, cx, cy, cz, kind)
  }
  for (let i = 0; i < deck.length; i += 9)
    deckIdx.add(
      deck[i],
      deck[i + 1],
      deck[i + 2],
      deck[i + 3],
      deck[i + 4],
      deck[i + 5],
      deck[i + 6],
      deck[i + 7],
      deck[i + 8],
      thin.has(i / 9) ? 1 : 0,
    )
  const L = ctx.landmarkTris
  for (let i = 0; i < L.length; i += 9)
    lm.add(
      L[i] - tile.x,
      L[i + 1],
      L[i + 2] - tile.z,
      L[i + 3] - tile.x,
      L[i + 4],
      L[i + 5] - tile.z,
      L[i + 6] - tile.x,
      L[i + 7],
      L[i + 8] - tile.z,
      0,
    )
  for (const t of pondTriangles(g.water, g.underlay)) pond.add(...t, 0)
  const ground = g.ground
  // building footprints (solids + walk floors), local metres
  const footprints = [...data.solids, ...data.walkFloors]
    .map(b => {
      const ring = (b[2]?.[0] ?? []).map(([x, z]) => [x / 100, z / 100])
      let x0 = Infinity,
        x1 = -Infinity,
        z0 = Infinity,
        z1 = -Infinity
      for (const [x, z] of ring) {
        x0 = Math.min(x0, x)
        x1 = Math.max(x1, x)
        z0 = Math.min(z0, z)
        z1 = Math.max(z1, z)
      }
      return {ring, x0, x1, z0, z1, base: b[0] / 10, top: b[1] / 10}
    })
    .filter(f => f.ring.length >= 3)
  const inBuilding = (x, z) =>
    footprints.some(f => x >= f.x0 && x <= f.x1 && z >= f.z0 && z <= f.z1 && pointInRing(x, z, f.ring))
  const tunnels = ctx.tunnels.map(([ax, az, bx, bz, half]) => [
    ax - tile.x,
    az - tile.z,
    bx - tile.x,
    bz - tile.z,
    half,
  ])
  const inTunnel = (x, z) =>
    tunnels.some(([ax, az, bx, bz, half]) => {
      const dx = bx - ax,
        dz = bz - az,
        l2 = dx * dx + dz * dz || 1,
        t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / l2))
      return (x - ax - t * dx) ** 2 + (z - az - t * dz) ** 2 <= half * half
    })
  const waterAt = (x, z) => pond.at(x, z, [])[0]?.y ?? null
  const ctrl = paths[5] ?? null
  const world = (x, z) => [r2(tile.x + x), r2(tile.z + z)]
  const findings = []
  const env = {tile, T, lm, top, deckIdx, walls, ground, inBuilding, inTunnel, waterAt, world}
  if (streetFailure.length)
    findings.push({
      cat: 'A',
      sub: 'tile-fails-to-load',
      tile: tile.file.replace('.glc', ''),
      x: tile.x + 128,
      z: tile.z + 128,
      y: r2(ground(128, 128)),
      max: 0,
      length: 256,
      area: 65536,
      cause: 'street-worker-throws',
      error: streetFailure[0],
    })
  findings.push(...groundPits(tile, data, T, world))
  const excluded = {tunnel: 0, landmark: 0, covered: 0}
  const near = (x, z, m) => x < m || z < m || x > 256 - m || z > 256 - m
  const attributeLift = (x, z, surfaceY, drop = 0) => {
    // a street several metres up with nothing under it is a grade-separated way drawn as a flat ribbon (no deck, piers)
    if (drop >= T.elevated) return 'elevated-road-without-structure'
    const rc = evalRoadCtrl(ctrl, x, z),
      gr = ground(x, z)
    if (rc !== null && rc > gr + 0.1 && surfaceY > gr + 0.1) return 'roadctrl-over-terrain'
    return 'terrain-step'
  }

  // ---- B / C: free street edges ------------------------------------------------------------------------------
  const pathList = (() => {
    // the same active path list the worker draws (paths + additions); index only matters for roadbeds
    const list = [
      ...paths[0].map((p, i) => ({p, i})),
      ...(paths[21] ?? []).map(p => ({p, i: -1})),
      ...(paths[25] ?? []).map(p => ({p, i: -1})),
      ...(paths[26] ?? []).map(p => ({p, i: -1})),
      ...(paths[20] ?? []).map(p => ({p, i: -1})),
    ]
    return list.filter(({p}) => WALK_KINDS.has(p[0]))
  })()
  const roadbeds = new Set(tile.roadbeds ?? [])
  const edgeSamples = {B: [], C: []},
    reverse = []
  const otherSurfaceNear = (x, z, y) => {
    if (top.within(x, z, y - T.edgeCover, y + 3)) return 'street'
    if (deckIdx.within(x, z, y - 3, y + 3)) return 'deck'
    if (lm.within(x, z, y - 3, y + 6)) return 'landmark'
    if (inBuilding(x, z)) return 'building'
    return null
  }
  const surfaceTop = surfaceTopOf(top, deckIdx, ground) // not a median tree's crown
  let ringId = 0
  for (const {
    p: [kind, ...rings],
    i,
  } of pathList) {
    const roadbed = i >= 0 && (roadbeds.has(i) || roadbeds.has(-i - 1)) && (kind === 0 || kind === 5)
    for (const ring of rings) {
      const pts = ring.map(([x, z]) => [x / 100, z / 100])
      if (pts.length < 3) continue
      ringId++
      let along = 0
      let area = 0
      for (let k = 0; k < pts.length; k++) {
        const [ax, az] = pts[k],
          [bx, bz] = pts[(k + 1) % pts.length]
        area += ax * bz - bx * az
      }
      // outward normal: for a ring with positive signed area (x→z), the outside of edge a→b is (dz, -dx)
      const sign = Math.sign(area) || 1
      for (let k = 0; k < pts.length; k++) {
        const [ax, az] = pts[k],
          [bx, bz] = pts[(k + 1) % pts.length]
        if ((ax === bx && (ax === 0 || ax === 256)) || (az === bz && (az === 0 || az === 256))) continue
        const len = Math.hypot(bx - ax, bz - az)
        if (len < 0.2) continue
        const start = along
        along += len
        let nx = ((bz - az) / len) * sign,
          nz = (-(bx - ax) / len) * sign
        // a hole ring keeps the shell orientation in the pack; probe both sides and use the one that is not this path
        const n = Math.max(1, Math.round(len / T.edgeStep))
        for (let s = 0; s < n; s++) {
          const t = (s + 0.5) / n,
            x = ax + (bx - ax) * t,
            z = az + (bz - az) * t
          if (x < 0.6 || z < 0.6 || x > 255.4 || z > 255.4) continue
          let inside = surfaceTop(x - nx * 0.15, z - nz * 0.15)
          const outsideTop = surfaceTop(x + nx * 0.15, z + nz * 0.15)
          if (!inside || (outsideTop && (!inside || outsideTop.y > inside.y - 0.02))) {
            // orientation unknown: flip
            if (outsideTop) {
              nx = -nx
              nz = -nz
              inside = outsideTop
            }
          }
          if (!inside || (!WALK_KINDS.has(inside.tag) && inside.tag !== 2 && inside.tag !== 7)) continue
          // the surface height at the edge itself (a surface rising inwards must not count as a drop at the edge)
          const atEdge = top.at(x - nx * 0.02, z - nz * 0.02, []).find(h => h.tag === inside.tag)
          const sy = atEdge ? Math.min(atEdge.y, inside.y) : inside.y
          if (inTunnel(x, z)) {
            excluded.tunnel++
            continue
          }
          let blocked = null,
            gOut = -Infinity
          for (const d of [0.5, 1, 2]) {
            const ox = x + nx * d,
              oz = z + nz * d
            if (ox < 0 || oz < 0 || ox > 256 || oz > 256) {
              blocked = 'edge'
              break
            }
            const other = otherSurfaceNear(ox, oz, sy)
            if (other) {
              blocked = other
              break
            }
            if (d <= 1) gOut = Math.max(gOut, ground(ox, oz))
          }
          if (blocked) {
            if (blocked === 'landmark') excluded.landmark++
            continue
          }
          if (gOut < T.groundFloor) continue // a no-data pit: reported once as A ground-pit
          const wOut = waterAt(x + nx, z + nz)
          if (wOut !== null && wOut > gOut) continue // over water: D handles banks
          const drop = sy - gOut
          const skirt = walls.nearEdge(x, z, 0.12, gOut + 0.15, sy - 0.1, SKIRT)
          const sample = {x, z, y: sy, drop, kind, roadbed, skirt, nx, nz, gOut}
          if (ctx.edgesOnly) {
            const t0 = s / n,
              t1 = (s + 1) / n
            sample.seg = [ax + (bx - ax) * t0, az + (bz - az) * t0, ax + (bx - ax) * t1, az + (bz - az) * t1]
            sample.ring = ringId
            sample.along = start + len * t
          }
          // Only ordinary kerb-height faces close a gap; taller faces need a designed structure.
          const cat = !roadbed && (kind === 0 || kind === 5 || kind === 6) && !skirt ? 'C' : 'B'
          if (drop <= (cat === 'C' ? T.cGap : T.bDrop)) continue
          // a structure (retaining wall or viaduct edge beam, zz-edge-structures) closes any drop: its face covers the
          // edge from the ground, or from at least a metre below the street when it is a viaduct's beam
          sample.structure = structIdx.covers(x, z, 0.2, Math.max(gOut + 0.15, sy - 1), sy - 0.1)
          sample.faceWall =
            !sample.structure && drop > T.closedFaceMax && walls.covers(x, z, 0.12, gOut + 0.15, sy - 0.1)
          sample.closed =
            (drop <= T.closedFaceMax && walls.covers(x, z, 0.12, gOut + 0.15, sy - 0.1)) || sample.structure
          edgeSamples[cat].push(sample)
        }
      }
    }
  }
  if (ctx.edgesOnly) {
    // zz-edge-structures: the high edges (drop ≥ T.elevated) of this tile, tile-local metres
    const r3 = v => Math.round(v * 1000) / 1000
    const edges = [...edgeSamples.B, ...edgeSamples.C]
      .filter(s => s.drop >= (ctx.edgesMin ?? T.elevated))
      .map(s => [
        s.ring,
        r3(s.along),
        r3(s.x),
        r3(s.z),
        r3(s.nx),
        r3(s.nz),
        r3(s.y),
        r3(s.gOut),
        s.kind,
        ...s.seg.map(r3),
      ])
    return {highEdges: edges}
  }
  // C (centre) and reverse: terrain under / through the street on a 1 m grid
  for (let z = 0.5; z < 256; z += 1)
    for (let x = 0.5; x < 256; x += 1) {
      const hit = top.at(x, z, [])[0]
      if (!hit || !WALK_KINDS.has(hit.tag)) continue
      const gy = ground(x, z)
      if (deckIdx.within(x, z, hit.y - 0.5, hit.y + 0.5)) continue
      if (gy > hit.y + T.reverse && !inTunnel(x, z)) {
        // the drawn street is under the terrain: the terrain covers it
        if (!lm.within(x, z, gy - 2, gy + 10) && !inBuilding(x, z))
          reverse.push({x, z, y: hit.y, drop: gy - hit.y, kind: hit.tag})
      }
    }
  // Closed samples connect runs. Mixed runs report their open gaps and high faces separately.
  for (const cat of ['B', 'C'])
    for (const {samples: list, closed, faceWall} of edgeRuns(edgeSamples[cat])) {
      const w = list.reduce((a, b) => (b.drop > a.drop ? b : a))
      findings.push({
        cat: faceWall ? 'B' : cat,
        tile: tile.file.replace('.glc', ''),
        x: world(w.x, w.z)[0],
        z: world(w.x, w.z)[1],
        y: r2(w.y),
        max: r2(w.drop),
        length: r1(list.length * T.edgeStep),
        dir: [r2(w.nx), r2(w.nz)],
        sub: closed
          ? 'cliff-closed'
          : faceWall
            ? 'face-wall'
            : cat === 'C'
              ? 'edge-gap'
              : w.skirt
                ? 'cliff-skirt'
                : 'cliff-open',
        kind: w.kind,
        ...(cat === 'B' ? {roadbed: w.roadbed} : {}),
        cause: !closed
          ? faceWall
            ? 'street-face-over-limit'
            : attributeLift(w.x, w.z, w.y, w.drop)
          : list.some(s => s.structure)
            ? 'closed-by-structure'
            : 'closed-by-face',
        ...(closed ? {closed: true} : {}),
      })
    }
  for (const run of cluster(reverse, 1.5)) {
    const w = run.reduce((a, b) => (b.drop > a.drop ? b : a))
    if (run.length < T.reverseMinCells) continue
    findings.push({
      cat: 'C',
      sub: 'terrain-through',
      tile: tile.file.replace('.glc', ''),
      x: world(w.x, w.z)[0],
      z: world(w.x, w.z)[1],
      y: r2(w.y),
      max: r2(w.drop),
      length: run.length,
      kind: w.kind,
      cause: near(w.x, w.z, 2) ? 'tile-seam' : 'street-below-terrain',
    })
  }

  // ---- L: landmark paving edges vs the world surface next to them (surface-checks.mjs)
  if (L.length) findings.push(...landmarkSeams(env))

  // ---- D: water banks ---------------------------------------------------------------------------------------
  const W = g.water
  const shore = []
  for (let row = 0; row <= 64; row++)
    for (let col = 0; col <= 64; col++) {
      const at = row * 65 + col
      if (W[at] === DRY) continue
      const dryNb = [
        [1, 0],
        [-1, 0],
        [0, 1],
        [0, -1],
      ].filter(([dc, dr]) => {
        const c = col + dc,
          r = row + dr
        return c >= 0 && r >= 0 && c <= 64 && r <= 64 && W[r * 65 + c] === DRY
      })
      if (!dryNb.length) continue
      shore.push({col, row, level: W[at] / 10, dirs: dryNb})
    }
  const highBank = [],
    wallBank = []
  const banksRec = paths[2] ?? []
  const nearBank = (x, z, m) =>
    banksRec.some(([ax, az, bx, bz]) => {
      const px = ax / 10,
        pz = az / 10,
        qx = bx / 10,
        qz = bz / 10,
        dx = qx - px,
        dz = qz - pz,
        l2 = dx * dx + dz * dz || 1
      const t = Math.max(0, Math.min(1, ((x - px) * dx + (z - pz) * dz) / l2))
      return (x - px - t * dx) ** 2 + (z - pz - t * dz) ** 2 <= m * m
    })
  for (const s of shore) {
    const x = s.col * 4,
      z = s.row * 4
    if (inTunnel(x, z)) continue
    for (const [dc, dr] of s.dirs) {
      // the nearest drawn street within 12 m landwards
      let street = null
      for (let d = 1; d <= T.dReach; d += 1) {
        const px = x + dc * d,
          pz = z + dr * d
        if (px < 0 || pz < 0 || px > 256 || pz > 256) break
        const hit = top.at(px, pz, [])[0]
        if (hit && WALK_KINDS.has(hit.tag)) {
          // the visible top: ground poking through the street is what stands above the water there
          street = {y: Math.max(hit.y, ground(px, pz)), d, kind: hit.tag}
          break
        }
      }
      const registered = nearBank(x + dc * 2, z + dr * 2, 6)
      if (street && street.y - s.level > T.dHigh)
        highBank.push({
          x: x + dc * 2,
          z: z + dr * 2,
          y: street.y,
          drop: street.y - s.level,
          registered,
          dist: street.d,
          nx: dc,
          nz: dr,
        })
      // a vertical step in the bank section: the visible top (street or ground) jumps > 1 m within 0.5 m, 0–8 m landwards
      if (!registered) {
        const topAt = (px, pz) =>
          Math.max(
            ground(px, pz),
            ...top
              .at(px, pz, [])
              .filter(h => h.tag !== SKIRT)
              .map(h => h.y),
          )
        let prev = topAt(x, z)
        for (let d = 0.5; d <= 8; d += 0.5) {
          const px = x + dc * d,
            pz = z + dr * d
          if (px < 0 || pz < 0 || px > 256 || pz > 256) break
          const h = topAt(px, pz)
          if (h - prev > T.dWall && prev - s.level < 1 && !lm.within(px, pz, h - 1, h + 3) && !inBuilding(px, pz)) {
            wallBank.push({x: px, z: pz, y: h, drop: h - prev, above: h - s.level, nx: dc, nz: dr})
            break
          }
          prev = h
        }
      }
    }
  }
  const bankRuns = (sub, list, cause) => {
    for (const run of cluster(list, 4.5)) {
      const w = run.reduce((a, b) => (b.drop > a.drop ? b : a))
      findings.push({
        cat: 'D',
        sub,
        tile: tile.file.replace('.glc', ''),
        x: world(w.x, w.z)[0],
        z: world(w.x, w.z)[1],
        y: r2(w.y),
        max: r2(w.drop),
        length: run.length * 4,
        dir: [w.nx, w.nz],
        cause: typeof cause === 'function' ? cause(w) : cause,
      })
    }
  }
  bankRuns('high-bank', highBank, w => (w.registered ? 'registered-embankment' : 'water-level-vs-street'))
  bankRuns('vertical-wall', wallBank, 'street-edge-wall-at-water')
  const shoreline = ctx.endsOnly ? {length: 0, staircaseLength: 0} : shorelineMetrics(pond.tris, tile)
  if (!ctx.endsOnly) {
    findings.push(...shoreline.findings)
    if (ctx.grade)
      findings.push(
        ...platformFindings(
          tile,
          ctx.grade,
          [{x: tile.x, z: tile.z, streets: paths}, ...ctx.neighbourSurfaces()],
          ctx.blockLifts,
          ground,
          T,
        ),
      )
  }

  // ---- E: bridge deck ends -----------------------------------------------------------------------------------
  if (deck.length) {
    // this tile's deck first, then the neighbours' (ctx.neighbourDecks): components and axes are the whole bridge's,
    // ends are only looked for on this tile's triangles
    const own = deck.length / 9,
      others = ctx.neighbourDecks?.() ?? new Float32Array(0),
      all = new Float32Array(deck.length + others.length)
    all.set(deck)
    all.set(others, deck.length)
    const tris = all.length / 9,
      parent = Int32Array.from({length: tris}, (_, i) => i)
    const find = a => {
      while (parent[a] !== a) {
        parent[a] = parent[parent[a]]
        a = parent[a]
      }
      return a
    }
    const vkey = (x, y, z) => `${Math.round(x * 20)},${Math.round(y * 20)},${Math.round(z * 20)}`
    const vmap = new Map(),
      edges = new Map()
    for (let t = 0; t < tris; t++)
      for (let k = 0; k < 3; k++) {
        const o = t * 9 + k * 3,
          key = vkey(all[o], all[o + 1], all[o + 2])
        const prev = vmap.get(key)
        if (prev !== undefined) {
          const a = find(t),
            b = find(prev)
          if (a !== b) parent[b] = a
        } else vmap.set(key, t)
      }
    // stair flights (pipeline/deck_stairs.py) are packed as treads without their vertical risers: weld vertices on the
    // same plan point one riser apart, so a flight is one piece whose sides are sides, not every tread's ends
    const planKey = new Map(),
      stairTri = new Set()
    for (let t = 0; t < tris; t++)
      for (let k = 0; k < 3; k++) {
        const o = t * 9 + k * 3,
          key = `${Math.round(all[o] * 20)},${Math.round(all[o + 2] * 20)}`
        if (!planKey.has(key)) planKey.set(key, [])
        planKey.get(key).push(t, all[o + 1])
      }
    for (const list of planKey.values())
      for (let i = 2; i < list.length; i += 2)
        for (let j = 0; j < i; j += 2) {
          if (Math.abs(list[i + 1] - list[j + 1]) > 0.35) continue
          if (Math.abs(list[i + 1] - list[j + 1]) > 0.05) stairTri.add(list[i]).add(list[j])
          const ra = find(list[i]),
            rb = find(list[j])
          if (ra !== rb) parent[rb] = ra
        }
    for (let t = 0; t < tris; t++)
      for (let k = 0; k < 3; k++) {
        const o = t * 9,
          a = o + k * 3,
          b = o + ((k + 1) % 3) * 3
        const ka = vkey(all[a], all[a + 1], all[a + 2]),
          kb = vkey(all[b], all[b + 1], all[b + 2]),
          key = ka < kb ? `${ka}|${kb}` : `${kb}|${ka}`
        const c = o + ((k + 2) % 3) * 3
        edges.set(key, edges.has(key) ? null : {a, b, c, t})
      }
    // principal axis per component
    const comps = new Map()
    for (let t = 0; t < tris; t++) {
      const r = find(t),
        o = t * 9
      if (!comps.has(r)) comps.set(r, {n: 0, sx: 0, sz: 0, sxx: 0, szz: 0, sxz: 0})
      const c = comps.get(r),
        cx = (all[o] + all[o + 3] + all[o + 6]) / 3,
        cz = (all[o + 2] + all[o + 5] + all[o + 8]) / 3
      c.n++
      c.sx += cx
      c.sz += cz
      c.sxx += cx * cx
      c.szz += cz * cz
      c.sxz += cx * cz
    }
    for (const c of comps.values()) {
      const mx = c.sx / c.n,
        mz = c.sz / c.n,
        vxx = c.sxx / c.n - mx * mx,
        vzz = c.szz / c.n - mz * mz,
        vxz = c.sxz / c.n - mx * mz
      const ang = 0.5 * Math.atan2(2 * vxz, vxx - vzz)
      c.ax = Math.cos(ang)
      c.az = Math.sin(ang)
      c.mx = mx
      c.mz = mz
    }
    // the bridge's direction near an edge: principal axis of its deck within AXIS_REACH m (a curved viaduct turns)
    const AXIS_REACH = 25,
      SIDE_DEPTH = 6,
      members = new Map()
    for (let t = 0; t < tris; t++) {
      const r = find(t)
      if (!members.has(r)) members.set(r, [])
      members.get(r).push(t)
    }
    const localAxis = (root, x, z) => {
      let n = 0,
        sx = 0,
        sz = 0,
        sxx = 0,
        szz = 0,
        sxz = 0
      for (const t of members.get(root)) {
        const o = t * 9,
          cx = (all[o] + all[o + 3] + all[o + 6]) / 3,
          cz = (all[o + 2] + all[o + 5] + all[o + 8]) / 3
        if ((cx - x) ** 2 + (cz - z) ** 2 > AXIS_REACH * AXIS_REACH) continue
        n++
        sx += cx
        sz += cz
        sxx += cx * cx
        szz += cz * cz
        sxz += cx * cz
      }
      if (n < 2) {
        const c = comps.get(root)
        return [c.ax, c.az]
      }
      const mx = sx / n,
        mz = sz / n,
        ang = 0.5 * Math.atan2(2 * (sxz / n - mx * mz), sxx / n - mx * mx - (szz / n - mz * mz))
      return [Math.cos(ang), Math.sin(ang)]
    }
    // how far the same deck runs from (x, z) in plan along (dx, dz), up to `max` m: an end edge has the bridge's
    // length behind it, a side edge only its width
    const PLAN = 2,
      plan = new Map()
    for (let t = 0; t < tris; t++) {
      const o = t * 9,
        x0 = Math.floor(Math.min(all[o], all[o + 3], all[o + 6]) / PLAN),
        x1 = Math.floor(Math.max(all[o], all[o + 3], all[o + 6]) / PLAN),
        z0 = Math.floor(Math.min(all[o + 2], all[o + 5], all[o + 8]) / PLAN),
        z1 = Math.floor(Math.max(all[o + 2], all[o + 5], all[o + 8]) / PLAN)
      for (let i = x0; i <= x1; i++)
        for (let j = z0; j <= z1; j++) {
          const k = `${i},${j}`
          if (!plan.has(k)) plan.set(k, [])
          plan.get(k).push(t)
        }
    }
    const onDeck = (root, x, z) => {
      for (const t of plan.get(`${Math.floor(x / PLAN)},${Math.floor(z / PLAN)}`) ?? []) {
        if (find(t) !== root) continue
        const o = t * 9,
          det =
            (all[o + 5] - all[o + 8]) * (all[o] - all[o + 6]) + (all[o + 6] - all[o + 3]) * (all[o + 2] - all[o + 8])
        if (Math.abs(det) < 1e-9) continue
        const l1 = ((all[o + 5] - all[o + 8]) * (x - all[o + 6]) + (all[o + 6] - all[o + 3]) * (z - all[o + 8])) / det,
          l2 = ((all[o + 8] - all[o + 2]) * (x - all[o + 6]) + (all[o] - all[o + 6]) * (z - all[o + 8])) / det
        if (l1 >= -1e-4 && l2 >= -1e-4 && 1 - l1 - l2 >= -1e-4) return true
      }
      return false
    }
    const reach = (root, x, z, dx, dz, max) => {
      let d = 0
      while (d < max && onDeck(root, x + dx * (d + 0.25), z + dz * (d + 0.25))) d += 0.25
      return d
    }
    const ends = [],
      endSamples = []
    for (const e of edges.values()) {
      if (!e) continue
      const {a, b, c, t} = e
      if (t >= own) continue // a neighbour's edge: that tile reports it
      const ax = deck[a],
        ay = deck[a + 1],
        az = deck[a + 2],
        bx = deck[b],
        by = deck[b + 1],
        bz = deck[b + 2]
      const len = Math.hypot(bx - ax, bz - az)
      if (len < 0.3) continue
      if ((ax < 0.2 && bx < 0.2) || (ax > 255.8 && bx > 255.8) || (az < 0.2 && bz < 0.2) || (az > 255.8 && bz > 255.8))
        continue // tile border: continues next tile
      let nx = (bz - az) / len,
        nz = -(bx - ax) / len
      const mx = (ax + bx) / 2,
        mz = (az + bz) / 2
      if ((deck[c] - mx) * nx + (deck[c + 2] - mz) * nz > 0) {
        nx = -nx
        nz = -nz
      }
      const axis = localAxis(find(t), mx, mz)
      // deck_end_refit also gets the sides (flagged), so a deck lying a little above the street beside it can sit on it
      // (IDOK-1204); stair treads are never landed
      let side = Math.abs(nx * axis[0] + nz * axis[1]) < 0.7 // a side edge, not an end
      if (side && (!ctx.endsOnly || stairTri.has(t))) continue
      const root = find(t),
        depth = side ? 0 : reach(root, mx - nx * 0.05, mz - nz * 0.05, -nx, -nz, 40),
        span = side
          ? 0
          : reach(root, mx - nx * 0.3, mz - nz * 0.3, nz, -nx, 40) +
            reach(root, mx - nx * 0.3, mz - nz * 0.3, -nz, nx, 40)
      // the side of a narrow strip the local axis got wrong (a spur, a bend, a T onto a wider deck, two footways
      // crossing): no more than SIDE_DEPTH m of deck behind the edge and at least twice that along it
      if (!side && depth <= SIDE_DEPTH && span >= 2 * depth) {
        if (!ctx.endsOnly || stairTri.has(t)) continue
        side = true
      }
      const n = Math.max(1, Math.round(len / 0.5))
      for (let s = 0; s < n; s++) {
        const f = (s + 0.5) / n,
          x = ax + (bx - ax) * f,
          z = az + (bz - az) * f,
          y = ay + (by - ay) * f
        if (inTunnel(x, z)) continue
        if (deckIdx.within(x + nx * 0.3, z + nz * 0.3, y - 0.35, y + 0.35)) continue // another deck piece continues it
        if (lm.within(x + nx * 0.3, z + nz * 0.3, y - 1, y + 1)) {
          excluded.landmark++
          continue
        }
        // the walkable surface just beyond the end, and how far out the next one at the deck's level is
        const beyond = (d, tol) => {
          const ox = x + nx * d,
            oz = z + nz * d
          const cand = [
            ...top
              .at(ox, oz, [])
              .filter(h => WALK_KINDS.has(h.tag))
              .map(h => h.y),
            ...deckIdx.at(ox, oz, []).map(h => h.y),
            ground(ox, oz),
          ]
          let best = null
          for (const v of cand) if (best === null || Math.abs(v - y) < Math.abs(best - y)) best = v
          return best !== null && Math.abs(best - y) <= tol ? best : best
        }
        if (ctx.endsOnly) {
          // deck_end_refit: every walkable height beyond the end (the audit lands on the one nearest the deck)
          const ox = x + nx * 0.3,
            oz = z + nz * 0.3,
            cm = v => Math.round(v * 100),
            r3 = v => Math.round(v * 1000) / 1000
          const lands = [
            ...top
              .at(ox, oz, [])
              .filter(h => WALK_KINDS.has(h.tag))
              .map(h => h.y),
            ...deckIdx.at(ox, oz, []).map(h => h.y),
            ground(ox, oz),
          ]
          endSamples.push([
            ...[ax, ay, az, bx, by, bz].map(cm),
            r3(f),
            r3(nx),
            r3(nz),
            waterAt(ox, oz) === null ? null : r3(waterAt(ox, oz)),
            lands.map(r3),
            side ? 1 : 0,
          ])
          continue
        }
        const next = beyond(0.3, 9)
        const step = next - y
        let gap = 0
        if (Math.abs(step) > 0.3) {
          gap = Infinity
          for (let d = 0.5; d <= 3; d += 0.25) {
            const v = beyond(d, 9)
            if (Math.abs(v - y) <= 0.3) {
              gap = d
              break
            }
          }
        }
        const under = Math.max(
          ground(x - nx * 0.3, z - nz * 0.3),
          ...top
            .at(x - nx * 0.3, z - nz * 0.3, [])
            .filter(h => h.y < y - 0.05)
            .map(h => h.y),
        )
        const hang = y - under
        const water = waterAt(x + nx * 0.3, z + nz * 0.3)
        if (water !== null && water > next - 0.05) continue // an end over water: a pier or a side (not a landing)
        const issue = Math.abs(step) > T.eStep || gap > T.eGap || (hang > T.eHang && Math.abs(step) > T.eStep)
        if (issue)
          ends.push({
            x,
            z,
            y,
            step,
            gap,
            hang,
            drop: Math.abs(step) + (Number.isFinite(gap) ? gap : 3),
            nx,
            nz,
            depth,
            span,
          })
      }
    }
    if (ctx.endsOnly) return {deckEnds: endSamples}
    for (const run of cluster(ends, 1.2)) {
      const w = run.reduce((a, b) => (b.drop > a.drop ? b : a))
      if (run.length < 2) continue
      findings.push({
        cat: 'E',
        sub: Math.abs(w.step) > T.eStep ? (w.step < 0 ? 'deck-above-landing' : 'deck-below-landing') : 'gap',
        tile: tile.file.replace('.glc', ''),
        x: world(w.x, w.z)[0],
        z: world(w.x, w.z)[1],
        y: r2(w.y),
        max: r2(Math.abs(w.step)),
        step: r2(w.step),
        gap: Number.isFinite(w.gap) ? r2(w.gap) : '>3',
        hang: r2(w.hang),
        length: r1(run.length * 0.5),
        dir: [r2(w.nx), r2(w.nz)],
        depth: w.depth,
        span: w.span,
        cause: ctx.frozen ? 'deck-not-refit-frozen' : 'deck-vs-approach-grading',
      })
    }
  }

  if (ctx.endsOnly) return {deckEnds: []}

  // ---- H: chase camera on bridge decks (surface-checks.mjs)
  if (deck.length) findings.push(...chaseCamera(env))

  // ---- F: collision support vs drawn surface (2 m grid over every walkable layer) ------------------------------
  const phys = buildPhysics(g, streets, deck, thin)
  // road triangles physics.ts drops because a deck lies within 2.5 m below them (filterBridgeOverRoad)
  const droppedRoad = new TriIndex(4)
  if (deck.length && streets.road.length) {
    const kept = new Set(),
      r = streets.road,
      k = filterBridgeOverRoad(r, deck)
    for (let i = 0; i < k.length; i += 9) kept.add(Array.from(k.subarray(i, i + 9)).join())
    for (let i = 0; i < r.length; i += 9)
      if (!kept.has(Array.from(r.subarray(i, i + 9)).join()))
        droppedRoad.add(r[i], r[i + 1], r[i + 2], r[i + 3], r[i + 4], r[i + 5], r[i + 6], r[i + 7], r[i + 8], 0)
  }
  const fall = []
  try {
    for (let z = 1; z < 256; z += T.fStep)
      for (let x = 1; x < 256; x += T.fStep) {
        const layers = [
          ...top
            .at(x, z, [])
            .filter(h => WALK_KINDS.has(h.tag))
            .map(h => ({y: h.y, src: 'street', kind: h.tag})),
          ...deckIdx.at(x, z, []).map(h => ({y: h.y, src: 'deck'})),
        ]
        if (!layers.length) continue
        if (inTunnel(x, z)) {
          excluded.tunnel++
          continue
        }
        if (lm.within(x, z, layers[0].y - 1, layers[0].y + 8)) {
          excluded.landmark++
          continue
        }
        // one sample per drawn layer (layers closer than 0.3 m are the same layer: kerb, markings); a point probe on a
        // surface's edge is ambiguous, so the layer must continue 0.5 m around the sample at the same level
        layers.sort((a, b) => b.y - a.y)
        const interior = l =>
          [
            [0.5, 0],
            [-0.5, 0],
            [0, 0.5],
            [0, -0.5],
          ].every(
            ([dx, dz]) =>
              top.within(x + dx, z + dz, l.y - 0.08, l.y + 0.08) ||
              deckIdx.within(x + dx, z + dz, l.y - 0.08, l.y + 0.08),
          )
        const kept = layers.filter((l, i) => (i === 0 || layers[i - 1].y - l.y > 0.3) && interior(l))
        for (let li = 0; li < kept.length; li++) {
          const layer = kept[li]
          // a layer under another drawn surface 0.25 m to a player's height above it cannot be stood on and is not seen
          // (IDOK-1169: buried duplicate decks 0.35–1 m under the road at 55_57/56_57)
          if (layers.some(l => l.y - layer.y > 0.25 && l.y - layer.y < T.fHeadroom)) {
            excluded.covered++
            continue
          }
          // what the walking capsule stands on: the first walkable collider below a point just above the drawn surface
          const w = phys.sim.surface(x, z, 'walk', layer.y + 0.35, 6)
          const wy = w ? w.y - layer.y : -Infinity
          // the rendered ground drawn over this layer: the walker stands on what is seen (a render problem, B/C/E)
          const buried = ground(x, z) - layer.y > T.fTol
          // a collider above the layer where nothing is drawn at its height is a welded skirt (weldedSurface ramps a
          // deck or road edge down to the terrain), lying over a lower approach or neighbouring surface
          const skirt =
            !!w &&
            wy > T.fTol &&
            w.kind !== 'ground' &&
            !top.within(x, z, w.y - 0.1, w.y + 0.1) &&
            !deckIdx.within(x, z, w.y - 0.1, w.y + 0.1)
          if (!w || Math.abs(wy) > T.fTol)
            fall.push({
              x,
              z,
              y: layer.y,
              dy: wy,
              drop: w ? Math.abs(wy) : 99,
              src: layer.src,
              kind: layer.kind,
              support: w?.kind ?? 'none',
              probe: 'walk',
              buried,
              skirt,
              filtered: wy < 0 && !!droppedRoad.within(x, z, layer.y - 0.1, layer.y + 0.1),
            })
          else {
            // the placement probe (walk/support.ts supportAt: knockdown get-up, align, crash offsets, shop stands)
            const s = phys.supportAt(x, z, layer.y)
            const dy = s ? s.y - layer.y : -Infinity
            if (s && Math.abs(dy) <= T.fTol) continue
            const apron =
              s?.kind === 'sidewalk' &&
              dy < 0 &&
              layer.kind !== 1 &&
              layer.kind !== 4 &&
              layer.kind !== 6 &&
              w.kind !== 'sidewalk'
            fall.push({
              x,
              z,
              y: layer.y,
              dy,
              drop: s ? Math.abs(dy) : 99,
              src: layer.src,
              kind: layer.kind,
              support: s?.kind ?? 'none',
              probe: 'support',
              apron,
            })
          }
        }
      }
  } finally {
    phys.free()
  }
  let probe
  if (ctx.probe) {
    const [px, pz] = [ctx.probe[0] - tile.x, ctx.probe[1] - tile.z]
    if (px >= 0 && pz >= 0 && px <= 256 && pz <= 256) {
      const phys2 = buildPhysics(g, streets, deck, thin)
      const kindsOf = ['ground', 'sidewalk', 'road', 'deck']
      probe = {
        tile: tile.file,
        ground: r2(ground(px, pz)),
        roadCtrl: evalRoadCtrl(ctrl, px, pz),
        water: waterAt(px, pz),
        drawn: top.at(px, pz, []).map(h => ({y: r2(h.y), kind: h.tag})),
        deck: deckIdx.at(px, pz, []).map(h => ({y: r2(h.y)})),
        landmark: lm
          .at(px, pz, [])
          .slice(0, 4)
          .map(h => r2(h.y)),
        colliders: Object.fromEntries(
          kindsOf.map(k => {
            const hits = []
            let o = 4000
            for (let i = 0; i < 6; i++) {
              const h = phys2.sim.surface(px, pz, k, o, 6000)
              if (!h) break
              hits.push(r2(h.y))
              o = h.y - 0.02
            }
            return [k, hits]
          }),
        ),
        arrays: Object.fromEntries(
          ['road', 'sidewalk'].map(k => {
            const ix = new TriIndex(4),
              a = streets[k]
            for (let i = 0; i < a.length; i += 9)
              ix.add(a[i], a[i + 1], a[i + 2], a[i + 3], a[i + 4], a[i + 5], a[i + 6], a[i + 7], a[i + 8], 0)
            return [k, {tris: a.length / 9, here: ix.at(px, pz, []).map(h => r2(h.y))}]
          }),
        ),
        made: phys2.made,
        supportAtDrawn: top
          .at(px, pz, [])
          .filter(h => WALK_KINDS.has(h.tag))
          .map(h => {
            const s = phys2.supportAt(px, pz, h.y)
            return {drawn: r2(h.y), support: s && {y: r2(s.y), kind: s.kind}}
          }),
      }
      phys2.free()
    }
  }
  for (const run of cluster(fall, T.fStep * 1.5)) {
    const walk = run.filter(p => p.probe === 'walk')
    const w = (walk.length ? walk : run).reduce((a, b) => (b.drop > a.drop ? b : a))
    const sub =
      w.probe === 'walk'
        ? w.support === 'none'
          ? 'walk-no-collider'
          : w.dy < 0
            ? 'walk-sinks'
            : 'walk-floats'
        : w.dy < 0
          ? 'support-below'
          : 'support-above'
    const cause =
      w.support === 'none'
        ? 'collider-missing'
        : w.buried && w.support === 'ground' && w.dy > 0
          ? w.src === 'deck'
            ? 'deck-drawn-under-ground'
            : 'street-drawn-under-ground'
          : w.skirt
            ? `${w.support}-skirt-above-drawn`
            : w.filtered
              ? 'filterBridgeOverRoad-drops-road-above-deck'
              : w.apron
                ? 'supportAt-takes-sidewalk-apron-under-road'
                : w.src === 'deck' && w.support !== 'deck'
                  ? 'deck-collider-missed'
                  : w.support === 'ground'
                    ? w.dy < 0
                      ? 'street-without-collider'
                      : 'ground-heightfield-above-street'
                    : w.dy < 0
                      ? `${w.support}-collider-below-drawn`
                      : `${w.support}-collider-above-drawn`
    findings.push({
      cat: 'F',
      sub,
      kind: w.kind,
      tile: tile.file.replace('.glc', ''),
      x: world(w.x, w.z)[0],
      z: world(w.x, w.z)[1],
      y: r2(w.y),
      max: w.drop === 99 ? 99 : r2(w.drop),
      dy: Number.isFinite(w.dy) ? r2(w.dy) : null,
      length: run.length * T.fStep,
      src: w.src,
      support: w.support,
      cause,
    })
  }

  // ---- seam profiles for A (main thread compares neighbours): ground and top street at 1 m along each edge
  const profile = fn => Array.from({length: 257}, (_, i) => fn(i))
  const streetTop = (x, z) => {
    const h = top.at(x, z, []).find(h => WALK_KINDS.has(h.tag))
    return h ? [r2(h.y), h.tag] : null
  }
  const edgesOut = {
    w: {g: profile(i => r2(ground(0, i))), s: profile(i => streetTop(0.05, Math.min(255.95, Math.max(0.05, i))))},
    e: {g: profile(i => r2(ground(256, i))), s: profile(i => streetTop(255.95, Math.min(255.95, Math.max(0.05, i))))},
    n: {g: profile(i => r2(ground(i, 0))), s: profile(i => streetTop(Math.min(255.95, Math.max(0.05, i)), 0.05))},
    s: {g: profile(i => r2(ground(i, 256))), s: profile(i => streetTop(Math.min(255.95, Math.max(0.05, i)), 255.95))},
    wet: g.wetEdges,
  }
  for (const f of findings) f.frozen = ctx.frozen
  return {
    findings,
    edges: edgesOut,
    excluded,
    probe,
    stats: {streetTris: P.length / 9, deckTris: deck.length / 9, landmarkTris: L.length / 9},
    shoreline: {length: shoreline.length, staircaseLength: shoreline.staircaseLength},
  }
}
