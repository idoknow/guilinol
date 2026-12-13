/**
 * Outfit zones of the creator body (`figure_m/f.glb`, `CityWalker`): every vertex gets one semantic zone from its
 * glb palette colour, its position-welded connected component, its dominant bone and its bind height, and the index
 * buffer is sorted once so the built-in pack sits at the tail. Split out of `outfits.ts`, which re-exports it.
 *
 * Runs once per built character (street passers-by included), so it avoids per-vertex strings: welded positions use
 * one exact integer key and components come from union-find. Zones, colours, index order and counts are unchanged.
 */

import * as THREE from 'three'
import {drain} from './build-pacer'

export const OUTFIT_ZONE = {
  LOCKED_SKIN: 0,
  LOCKED_HAIR: 1,
  TOP_PRIMARY: 2,
  TOP_SLEEVE: 3,
  TOP_TRIM: 4,
  TOP_INNER: 5,
  BOTTOM_MAIN: 6,
  BOTTOM_BELT: 7,
  SHOES_UPPER: 8,
  SHOES_ACCENT: 9,
  SHOES_SOLE: 10,
  BUILTIN_PACK: 11,
} as const

export type OutfitZoneId = (typeof OUTFIT_ZONE)[keyof typeof OUTFIT_ZONE]

// Known palette hexes from pipeline/avatar.py encoded in figure.glb COLOR_0 (linear -> sRGB hex)
const KNOWN_GLB_HEXES: readonly {hex: string; rgb: [number, number, number]}[] = [
  {hex: '#dcb48e', rgb: [0xdc, 0xb4, 0x8e]}, // skin
  {hex: '#1f1b19', rgb: [0x1f, 0x1b, 0x19]}, // hair
  {hex: '#f09a4a', rgb: [0xf0, 0x9a, 0x4a]}, // jacket
  {hex: '#c06a2c', rgb: [0xc0, 0x6a, 0x2c]}, // jacketDark
  {hex: '#f2efe8', rgb: [0xf2, 0xef, 0xe8]}, // tee / sock cuff
  {hex: '#55708f', rgb: [0x55, 0x70, 0x8f]}, // jeans
  {hex: '#eeeae2', rgb: [0xee, 0xea, 0xe2]}, // shoe
  {hex: '#c49a6c', rgb: [0xc4, 0x9a, 0x6c]}, // sole
  {hex: '#66737b', rgb: [0x66, 0x73, 0x7b]}, // pack
  {hex: '#343b40', rgb: [0x34, 0x3b, 0x40]}, // strap / belt / lace
]

function linearToSrgbByte(lin: number): number {
  const c = Math.max(0, Math.min(1, lin))
  const s = c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055
  return Math.max(0, Math.min(255, Math.round(s * 255)))
}

export function matchPaletteHex(rLin: number, gLin: number, bLin: number): string {
  const r = linearToSrgbByte(rLin)
  const g = linearToSrgbByte(gLin)
  const b = linearToSrgbByte(bLin)
  let bestHex = KNOWN_GLB_HEXES[0].hex
  let bestDist = Infinity
  for (const entry of KNOWN_GLB_HEXES) {
    const dr = r - entry.rgb[0]
    const dg = g - entry.rgb[1]
    const db = b - entry.rgb[2]
    const d = dr * dr + dg * dg + db * db
    if (d < bestDist) {
      bestDist = d
      bestHex = entry.hex
    }
  }
  return bestHex
}

/** Name of the bone with the largest skin weight (first slot wins a tie), '' when it is not in the skeleton. */
function dominantBoneName(
  skinIdx: THREE.BufferAttribute,
  skinWgt: THREE.BufferAttribute,
  bones: readonly THREE.Bone[],
  vertexIndex: number,
): string {
  let bestW = skinWgt.getX(vertexIndex)
  let bestBone = skinIdx.getX(vertexIndex)
  const w1 = skinWgt.getY(vertexIndex),
    w2 = skinWgt.getZ(vertexIndex),
    w3 = skinWgt.getW(vertexIndex)
  if (w1 > bestW) {
    bestW = w1
    bestBone = skinIdx.getY(vertexIndex)
  }
  if (w2 > bestW) {
    bestW = w2
    bestBone = skinIdx.getZ(vertexIndex)
  }
  if (w3 > bestW) bestBone = skinIdx.getW(vertexIndex)
  return bones[Math.round(bestBone)]?.name ?? ''
}

/** Exact key of a position already rounded to integers: one number while |x|, |y|, |z| < 65536, else the joined string. */
export const weldKey = (x: number, y: number, z: number): number | string =>
  Math.abs(x) < 65536 && Math.abs(y) < 65536 && Math.abs(z) < 65536
    ? ((x + 65536) * 131072 + y + 65536) * 131072 + z + 65536
    : `${x},${y},${z}`

export interface PartitionResult {
  zones: Uint8Array
  originalColors: Float32Array
  bodyIndexCount: number
  totalIndexCount: number
  zoneCounts: Record<string, number>
}

/**
 * Classifies every vertex of `CityWalker` into a disjoint semantic zone and sorts the index buffer once
 * so `BUILTIN_PACK` triangles sit at the tail `[bodyIndexCount .. totalIndexCount)` for instant drawRange hiding.
 */
export function partitionCityWalkerGeometry(skinned: THREE.SkinnedMesh): PartitionResult | null {
  return drain(partitionSteps(skinned))
}

/** partitionCityWalkerGeometry as build steps (build-pacer.ts): the work between two yields stays one block. */
export function* partitionSteps(skinned: THREE.SkinnedMesh): Generator<undefined, PartitionResult | null> {
  const geom = skinned.geometry
  const posAttr = geom.getAttribute('position') as THREE.BufferAttribute | undefined
  const colAttr = geom.getAttribute('color') as THREE.BufferAttribute | undefined
  const idxAttr = geom.getIndex()
  if (!posAttr || !colAttr || !idxAttr) return null

  const skinIdxAttr = geom.getAttribute('skinIndex') as THREE.BufferAttribute | undefined
  const skinWgtAttr = geom.getAttribute('skinWeight') as THREE.BufferAttribute | undefined
  const bones = skinned.skeleton?.bones ?? []
  // IDOK-674 R4a: baked 3D garment details sit after the glb vertices (starter-details.ts) and keep their own zones.
  const count = Math.min(posAttr.count, (geom.userData.starterDetailBase as number | undefined) ?? posAttr.count)
  const zones = new Uint8Array(count)
  const originalColors = new Float32Array(count * 3)
  const vertHex = new Array<string>(count)

  // Neighbouring vertices share a palette colour, so the last match is reused (matchPaletteHex is pure).
  let lastR = NaN,
    lastG = NaN,
    lastB = NaN,
    lastHex = ''
  for (let i = 0; i < count; i++) {
    const r = colAttr.getX(i)
    const g = colAttr.getY(i)
    const b = colAttr.getZ(i)
    originalColors[i * 3] = r
    originalColors[i * 3 + 1] = g
    originalColors[i * 3 + 2] = b
    if (r !== lastR || g !== lastG || b !== lastB) {
      lastHex = matchPaletteHex(r, g, b)
      lastR = r
      lastG = g
      lastB = b
    }
    vertHex[i] = lastHex
  }
  yield

  // Position-welded connected components (0.1 mm key, edges of every triangle inside `count`) so the built-in
  // backpack + handle + shoulder straps are detected atomically.
  const ids = new Map<number | string, number>()
  const weld = new Int32Array(count)
  for (let i = 0; i < count; i++) {
    const k = weldKey(
      Math.round(posAttr.getX(i) * 1e4),
      Math.round(posAttr.getY(i) * 1e4),
      Math.round(posAttr.getZ(i) * 1e4),
    )
    let id = ids.get(k)
    if (id === undefined) {
      id = ids.size
      ids.set(k, id)
    }
    weld[i] = id
  }
  yield
  const parent = new Int32Array(ids.size)
  for (let i = 0; i < parent.length; i++) parent[i] = i
  const root = (x: number) => {
    while (parent[x] !== x) x = parent[x] = parent[parent[x]]
    return x
  }
  const join = (a: number, b: number) => {
    const ra = root(a),
      rb = root(b)
    if (ra !== rb) parent[ra] = rb
  }
  for (let t = 0; t < idxAttr.count; t += 3) {
    const a = idxAttr.getX(t),
      b = idxAttr.getX(t + 1),
      c = idxAttr.getX(t + 2)
    if (a >= count || b >= count || c >= count) continue
    join(weld[a], weld[b])
    join(weld[a], weld[c])
  }
  yield
  const minY = new Float64Array(ids.size).fill(Infinity)
  const size = new Int32Array(ids.size)
  const packHex = new Uint8Array(ids.size),
    otherHex = new Uint8Array(ids.size)
  for (let i = 0; i < count; i++) {
    const r = root(weld[i])
    const y = posAttr.getY(i)
    if (y < minY[r]) minY[r] = y
    size[r]++
    const hx = vertHex[i]
    if (hx === '#66737b') packHex[r] = 1
    else if (hx !== '#343b40') otherHex[r] = 1
  }
  yield

  for (let i = 0; i < count; i++) {
    const hx = vertHex[i]
    const y = posAttr.getY(i)
    const bone = skinIdxAttr && skinWgtAttr ? dominantBoneName(skinIdxAttr, skinWgtAttr, bones, i) : ''
    const isHeadOrNeck = bone === 'head' || bone === 'head_leaf' || y >= 1.51
    const isArmBone = bone.startsWith('upperarm_') || bone.startsWith('lowerarm_') || bone.startsWith('hand_')
    const r = root(weld[i])

    if (!otherHex[r] && minY[r] >= 1.0 && (packHex[r] || size[r] >= 60)) {
      zones[i] = OUTFIT_ZONE.BUILTIN_PACK
    } else if (hx === '#dcb48e') {
      zones[i] = OUTFIT_ZONE.LOCKED_SKIN
    } else if (hx === '#1f1b19') {
      zones[i] = OUTFIT_ZONE.LOCKED_HAIR
    } else if (isHeadOrNeck) {
      // Never allow face/head details to fall into TOP_TRIM regardless of hex.
      zones[i] = OUTFIT_ZONE.LOCKED_SKIN
    } else if (hx === '#f09a4a') {
      zones[i] = isArmBone ? OUTFIT_ZONE.TOP_SLEEVE : OUTFIT_ZONE.TOP_PRIMARY
    } else if (hx === '#c06a2c') {
      zones[i] = y < 0.3 ? OUTFIT_ZONE.SHOES_ACCENT : OUTFIT_ZONE.TOP_TRIM
    } else if (hx === '#f2efe8') {
      zones[i] = y < 0.3 ? OUTFIT_ZONE.SHOES_ACCENT : OUTFIT_ZONE.TOP_INNER
    } else if (hx === '#55708f') {
      zones[i] = OUTFIT_ZONE.BOTTOM_MAIN
    } else if (hx === '#eeeae2') {
      zones[i] = OUTFIT_ZONE.SHOES_UPPER
    } else if (hx === '#c49a6c') {
      zones[i] = OUTFIT_ZONE.SHOES_SOLE
    } else if (hx === '#343b40') {
      zones[i] = y < 0.3 ? OUTFIT_ZONE.SHOES_ACCENT : OUTFIT_ZONE.BOTTOM_BELT
    } else {
      zones[i] = OUTFIT_ZONE.LOCKED_SKIN
    }
  }
  yield

  // Sort triangle indices once: body triangles first, BUILTIN_PACK triangles at the tail.
  const bodyIndices: number[] = []
  const packIndices: number[] = []
  for (let t = 0; t < idxAttr.count; t += 3) {
    const a = idxAttr.getX(t)
    const b = idxAttr.getX(t + 1)
    const c = idxAttr.getX(t + 2)
    if (a >= count || b >= count || c >= count) continue
    if (
      zones[a] === OUTFIT_ZONE.BUILTIN_PACK ||
      zones[b] === OUTFIT_ZONE.BUILTIN_PACK ||
      zones[c] === OUTFIT_ZONE.BUILTIN_PACK
    ) {
      packIndices.push(a, b, c)
    } else {
      bodyIndices.push(a, b, c)
    }
  }

  const sorted = new Uint16Array(bodyIndices.length + packIndices.length)
  sorted.set(bodyIndices, 0)
  sorted.set(packIndices, bodyIndices.length)
  geom.setIndex(new THREE.BufferAttribute(sorted, 1))
  geom.setDrawRange(0, sorted.length)

  const names = Object.entries(OUTFIT_ZONE).reduce<Record<number, string>>((acc, [k, v]) => {
    acc[v] = k
    return acc
  }, {})
  const zoneCounts: Record<string, number> = {}
  for (let i = 0; i < zones.length; i++) {
    const name = names[zones[i]] ?? String(zones[i])
    zoneCounts[name] = (zoneCounts[name] ?? 0) + 1
  }

  return {
    zones,
    originalColors,
    bodyIndexCount: bodyIndices.length,
    totalIndexCount: sorted.length,
    zoneCounts,
  }
}
