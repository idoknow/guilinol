// Road tunnels through frozen peak meshes (IDOK-1079/1143). The world pack lists them as manifest `tunnels`
// with `peakBore: true` (pipeline/peak_tunnels.py); every procedural peak shares one index template, so the pack
// cannot hold the holes. This module carves the peak triangles inside each bore box (below its roof) at load,
// for both the rendered lod0 batch and the peak colliders, and draws the bore per tile (peakBoreGeometry).
import * as THREE from 'three'
import {carve, clip, fan, type Plane, type Point} from './polygon-carve'
import type {Tunnel} from './station-tunnels'

/** Roof slab thickness above the clearance; the peak is cut up to its top so the slope meets the roof. */
export const PEAK_BORE_ROOF = 0.45
/** How far below the floor the cut reaches (peak skirts dip under the street). */
const BELOW = 2.5

type Box = {peaks: Set<string>; planes: Plane[]; min: [number, number]; max: [number, number]; floor: [number, number]}
let boxes: Box[] = []

export function isPeakBore(tunnel: Tunnel) {
  return Boolean((tunnel as Tunnel & {peakBore?: boolean}).peakBore)
}

/** Register the manifest tunnels before peaks load (main.ts). */
export function setPeakBores(tunnels: Tunnel[] | undefined) {
  boxes = (tunnels ?? []).filter(isPeakBore).map(tunnel => {
    const [start, end] = tunnel.portals,
      length = tunnel.length,
      ux = (end[0] - start[0]) / length,
      uz = (end[2] - start[2]) / length
    const hw = tunnel.halfWidth + 0.02,
      top = tunnel.clearance + PEAK_BORE_ROOF
    const station = (p: Point) => (p[0] - start[0]) * ux + (p[2] - start[2]) * uz
    const lateral = (p: Point) => -(p[0] - start[0]) * uz + (p[2] - start[2]) * ux
    const floor = (p: Point) => start[1] + ((end[1] - start[1]) * station(p)) / length
    const xs = [start[0], end[0]],
      zs = [start[2], end[2]],
      pad = hw + 1
    return {
      peaks: new Set((tunnel as Tunnel & {peaks?: string[]}).peaks ?? []),
      planes: [
        p => station(p),
        p => length - station(p),
        p => hw - lateral(p),
        p => hw + lateral(p),
        p => floor(p) + top - p[1],
        p => p[1] - floor(p) + BELOW,
      ],
      min: [Math.min(...xs) - pad, Math.min(...zs) - pad],
      max: [Math.max(...xs) + pad, Math.max(...zs) + pad],
      floor: [Math.min(start[1], end[1]) - BELOW, Math.max(start[1], end[1]) + top],
    }
  })
}

/** Bore cuts that can touch the named peak's vertices, or none. */
export function peakBoreCuts(name: string) {
  return boxes.filter(box => box.peaks.has(name))
}

export type CarvedPeak = {
  /** Triangles of the peak that the bores do not touch (indices into the original vertex buffer). */
  kept: Uint32Array
  /** New triangle soup of the carved remainders: per vertex `stride` floats, position first. */
  pieces: Float32Array
  stride: number
}

/**
 * Carve one peak. `vertex(i)` returns the attribute row of vertex `i` (position x,y,z first, then any other
 * attributes to interpolate). Triangles entirely outside every box are kept by index; the rest are clipped and
 * returned as a soup. Null when no triangle touches a bore.
 */
export function carvePeak(
  name: string,
  indices: ArrayLike<number>,
  vertex: (index: number) => number[],
): CarvedPeak | null {
  const cuts = peakBoreCuts(name)
  if (!cuts.length) return null
  const kept: number[] = [],
    soup: number[] = []
  let stride = 0,
    touched = false
  for (let t = 0; t < indices.length; t += 3) {
    const ids = [indices[t], indices[t + 1], indices[t + 2]],
      rows = ids.map(vertex)
    stride = rows[0].length
    const near = cuts.filter(box => {
      const xs = rows.map(r => r[0]),
        ys = rows.map(r => r[1]),
        zs = rows.map(r => r[2])
      return (
        Math.max(...xs) >= box.min[0] &&
        Math.min(...xs) <= box.max[0] &&
        Math.max(...zs) >= box.min[1] &&
        Math.min(...zs) <= box.max[1] &&
        Math.max(...ys) >= box.floor[0] &&
        Math.min(...ys) <= box.floor[1]
      )
    })
    const pieces = near.length
      ? carve(
          rows as unknown as Point[],
          near.map(box => box.planes),
        )
      : null
    if (!pieces) {
      kept.push(...ids)
      continue
    }
    touched = true
    for (const piece of pieces)
      for (let k = 2; k < piece.length; k++) soup.push(...piece[0], ...piece[k - 1], ...piece[k])
  }
  if (!touched) return null
  return {kept: Uint32Array.from(kept), pieces: Float32Array.from(soup), stride}
}

type Part = 'floor' | 'marking' | 'lining' | 'band' | 'lamp' | 'ceiling' | 'stone'
let looks: Record<Part, THREE.Material> | undefined
function materials() {
  looks ??= {
    floor: new THREE.MeshStandardMaterial({side: THREE.DoubleSide, color: 0x4b4e52, roughness: 0.88}),
    marking: new THREE.MeshStandardMaterial({side: THREE.DoubleSide, color: 0xf2ead6, roughness: 0.7}),
    lining: new THREE.MeshStandardMaterial({side: THREE.DoubleSide, color: 0xd8d2c5, roughness: 0.85}),
    band: new THREE.MeshStandardMaterial({side: THREE.DoubleSide, color: 0x3f6d63, roughness: 0.55}),
    lamp: new THREE.MeshBasicMaterial({side: THREE.DoubleSide, color: 0xfff1cf}),
    ceiling: new THREE.MeshBasicMaterial({side: THREE.DoubleSide, color: 0xe5dfd3}),
    stone: new THREE.MeshStandardMaterial({side: THREE.DoubleSide, color: 0x9c9585, roughness: 0.92}),
  }
  return looks
}

export type PeakBoreMeshes = {
  floor: THREE.Mesh
  walls: THREE.Mesh
  stone: THREE.Mesh
  fringe?: THREE.Mesh
  meshes: THREE.Mesh[]
  dispose(): void
}

/**
 * Bore shell for one tile, in tile-local coordinates. The street under the peak is paving, so the bore lays its own
 * asphalt (one-way, two lanes: dashed divider and edge lines) a few centimetres above it. A roofed box: pale lining
 * with the 青绿 glazed dado and warm lamp strips inside, a stone roof slab and outer walls where it stands out of the
 * slope; at each mouth a stone portal frame with a raised parapet and a 青绿 lintel band (the place for a name board).
 * Colliders: `floor` drives as road, `walls` (lining) and `stone` block as tunnel walls. The terrain under a peak
 * can stand 1.5 m above the road, so `ground` loses its triangles over the bore footprint; the clipped remainders come
 * back as `fringe` (the caller gives it the tile's terrain material, physics a ground collider).
 */
export function peakBoreGeometry(
  tile: {x: number; z: number},
  tunnels: Tunnel[],
  ground?: THREE.BufferGeometry,
): PeakBoreMeshes | null {
  const parts: Record<Part, number[]> = {floor: [], marking: [], lining: [], band: [], lamp: [], ceiling: [], stone: []}
  const limits: Plane[] = [p => p[0], p => 256 - p[0], p => p[2], p => 256 - p[2]]
  const quad = (points: Point[], part: Part) =>
    fan(
      limits.reduce((poly, plane) => clip(poly, plane), points),
      parts[part],
    )
  const footprints: Plane[][] = []
  for (const tunnel of tunnels) {
    if (!isPeakBore(tunnel)) continue
    const [start, end] = tunnel.portals,
      pad = tunnel.halfWidth + 3
    if (
      Math.max(start[0], end[0]) + pad < tile.x ||
      Math.min(start[0], end[0]) - pad > tile.x + 256 ||
      Math.max(start[2], end[2]) + pad < tile.z ||
      Math.min(start[2], end[2]) - pad > tile.z + 256
    )
      continue
    const ux = (end[0] - start[0]) / tunnel.length,
      uz = (end[2] - start[2]) / tunnel.length
    const local = (s: number, d: number, y: number): Point => [
      start[0] + s * ux - d * uz - tile.x,
      y,
      start[2] + s * uz + d * ux - tile.z,
    ]
    shell(tunnel, local, quad)
    const station = (p: Point) => (p[0] + tile.x - start[0]) * ux + (p[2] + tile.z - start[2]) * uz
    const side = (p: Point) => -(p[0] + tile.x - start[0]) * uz + (p[2] + tile.z - start[2]) * ux,
      hw = tunnel.halfWidth + 0.5
    footprints.push([p => station(p), p => tunnel.length - station(p), p => hw - side(p), p => hw + side(p)])
  }
  if (!parts.lining.length && !parts.stone.length) return null
  const fringe = ground ? cutGround(ground, footprints) : undefined
  const look = materials()
  const mesh = (values: number[], part: Part) => {
    const geometry = new THREE.BufferGeometry()
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(values, 3))
    geometry.computeVertexNormals()
    const item = new THREE.Mesh(geometry, look[part])
    item.name = `peak_bore_${part}`
    return item
  }
  const meshes = (Object.keys(parts) as Part[]).filter(part => parts[part].length).map(part => mesh(parts[part], part))
  const by = (part: Part) => meshes.find(item => item.name === `peak_bore_${part}`) ?? mesh([], part)
  return {
    floor: by('floor'),
    walls: by('lining'),
    stone: by('stone'),
    fringe,
    meshes,
    dispose() {
      for (const item of meshes) item.geometry.dispose()
      fringe?.geometry.dispose()
    },
  }
}

/** Drop the ground triangles inside the footprints (tile-local planes) and return their clipped remainders as a mesh. */
function cutGround(ground: THREE.BufferGeometry, footprints: Plane[][]) {
  const pos = ground.getAttribute('position'),
    index = ground.index
  if (!index || !footprints.length) return undefined
  const vertices: number[] = [],
    keep: number[] = []
  for (let at = 0; at < index.count; at += 3) {
    const ids = [0, 1, 2].map(off => index.getX(at + off))
    const pieces = carve(
      ids.map(id => [pos.getX(id), pos.getY(id), pos.getZ(id)] as Point),
      footprints,
    )
    if (pieces) for (const poly of pieces) fan(poly, vertices)
    else keep.push(...ids)
  }
  if (keep.length === index.count) return undefined
  ground.setIndex(keep)
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3))
  geometry.setAttribute(
    'uv',
    new THREE.Float32BufferAttribute(
      vertices.flatMap((v, i) => (i % 3 === 0 ? [v / 256, 1 - vertices[i + 2] / 256] : [])),
      2,
    ),
  )
  geometry.computeVertexNormals()
  const mesh = new THREE.Mesh(geometry)
  mesh.name = 'peak_bore_fringe'
  return mesh
}

function shell(
  tunnel: Tunnel,
  local: (s: number, d: number, y: number) => Point,
  quad: (points: Point[], part: Part) => void,
) {
  const width = tunnel.halfWidth,
    head = tunnel.clearance,
    roof = head + PEAK_BORE_ROOF,
    outer = width + 0.5,
    sink = 0.35,
    inset = width - 0.04
  const stations: [number, number][] =
    tunnel.stations.length > 1
      ? tunnel.stations
      : [
          [0, tunnel.portals[0][1]],
          [tunnel.length, tunnel.portals[1][1]],
        ]
  const lift = 0.05
  for (let i = 1; i < stations.length; i++) {
    const [a, ay] = stations[i - 1],
      [b, by] = stations[i]
    const wall = (d: number, from: number, to: number, part: Part) =>
      d < 0
        ? quad([local(a, d, ay + from), local(b, d, by + from), local(b, d, by + to), local(a, d, ay + to)], part)
        : quad([local(b, d, by + from), local(a, d, ay + from), local(a, d, ay + to), local(b, d, by + to)], part)
    const strip = (d0: number, d1: number, s0: number, s1: number, y: number, part: Part) => {
      const y0 = ay + ((by - ay) * (s0 - a)) / (b - a || 1),
        y1 = ay + ((by - ay) * (s1 - a)) / (b - a || 1)
      quad([local(s0, d0, y0 + y), local(s0, d1, y0 + y), local(s1, d1, y1 + y), local(s1, d0, y1 + y)], part)
    }
    strip(-width, width, a, b, lift, 'floor')
    for (const d of [-width + 0.45, width - 0.6]) strip(d, d + 0.15, a, b, lift + 0.01, 'marking')
    for (let s = Math.ceil(a / 9) * 9; s < b; s += 9)
      strip(-0.075, 0.075, s, Math.min(b, s + 4), lift + 0.01, 'marking')
    wall(-width, -sink, head, 'lining')
    wall(width, -sink, head, 'lining')
    wall(-inset, lift, 1.3, 'band')
    wall(inset, lift, 1.3, 'band')
    for (const d of [-inset + 0.02, inset - 0.02]) wall(d, head - 0.95, head - 0.8, 'lamp')
    quad(
      [
        local(a, -width, ay + head),
        local(b, -width, by + head),
        local(b, width, by + head),
        local(a, width, ay + head),
      ],
      'ceiling',
    )
    // Roof slab and outer walls: only visible where the slope is lower than the roof.
    quad(
      [
        local(a, -outer, ay + roof),
        local(a, outer, ay + roof),
        local(b, outer, by + roof),
        local(b, -outer, by + roof),
      ],
      'stone',
    )
    wall(-outer, -sink, roof, 'stone')
    wall(outer, -sink, roof, 'stone')
  }
  const mouths = (tunnel as Tunnel & {mouths?: [boolean, boolean]}).mouths ?? [true, true]
  for (const [end, outward] of [
    [0, -1],
    [1, 1],
  ] as const) {
    if (!mouths[end]) continue
    const [s, y] = end ? stations[stations.length - 1] : stations[0]
    const face = s + outward * 0.6,
      wing = outer + 0.7,
      top = roof + 1.1
    const at = (station: number, d: number, h: number) => local(station, d, y + h)
    const front = (d0: number, d1: number, h0: number, h1: number, part: Part) =>
      outward < 0
        ? quad([at(face, d1, h0), at(face, d0, h0), at(face, d0, h1), at(face, d1, h1)], part)
        : quad([at(face, d0, h0), at(face, d1, h0), at(face, d1, h1), at(face, d0, h1)], part)
    // Facing ring (two piers and the lintel over the opening), the 青绿 band on the lintel, then the ring's depth.
    front(-wing, -width, -sink, top, 'stone')
    front(width, wing, -sink, top, 'stone')
    front(-width, width, head, top, 'stone')
    const band = (face: number) =>
      outward < 0
        ? quad(
            [
              at(face, width - 0.3, head + 0.35),
              at(face, -width + 0.3, head + 0.35),
              at(face, -width + 0.3, head + 1.25),
              at(face, width - 0.3, head + 1.25),
            ],
            'band',
          )
        : quad(
            [
              at(face, -width + 0.3, head + 0.35),
              at(face, width - 0.3, head + 0.35),
              at(face, width - 0.3, head + 1.25),
              at(face, -width + 0.3, head + 1.25),
            ],
            'band',
          )
    band(face + outward * 0.02)
    for (const d of [-wing, wing]) quad([at(face, d, -sink), at(s, d, -sink), at(s, d, top), at(face, d, top)], 'stone')
    quad([at(face, -wing, top), at(face, wing, top), at(s, wing, top), at(s, -wing, top)], 'stone')
    for (const d of [-width, width])
      quad([at(face, d, -sink), at(s, d, -sink), at(s, d, head), at(face, d, head)], 'stone')
    quad([at(face, -width, head), at(face, width, head), at(s, width, head), at(s, -width, head)], 'stone')
    // Asphalt apron under the portal ring so the road reads continuous into the bore.
    quad([at(face, -width, lift), at(face, width, lift), at(s, width, lift), at(s, -width, lift)], 'floor')
  }
}
