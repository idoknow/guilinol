import * as THREE from 'three'
import type { Building } from '../buildings'
import { legacyHiddenParts } from '../legacy-hidden'

function isLegacyKuiguangSliver(tileX: number, tileZ: number, part: Building): boolean {
  return tileX === -1536 && tileZ === -256 && part[5] === 21599642 && part[6][0] === 15316 && part[6][1] === 6529
}
import { shareAtmosphere } from '../look/atmosphere'
import { atmo } from '../look/time'
import {
  getBuildingOverride,
  getLoadedShard,
  isCityUpgradeEnabled,
  shardKeyForTile,
  type BuildingOverride,
} from './state'
import { edgeFacadeSpan, floorLine, levelFloor, NO_SHOP, storefrontBand, type StorefrontBand } from './storefront'

/**
 * Modular 3D near-field facade component builder (IDOK-1041).
 *
 * Generates camera-close architectural relief directly aligned to each building's real wall quads:
 *   - 3D projecting window sills & lintel hoods
 *   - 3 styles of security window cages (convex stainless cage w/ rain cap, flat wrought-iron grid, planter-shelf cage)
 *   - Clothes drying poles & hung laundry on residential windows/balconies
 *   - Terracotta/ceramic window planters with layered greenery
 *   - Bracketed AC condenser units with L-brackets & refrigerant pipe (avoiding shard props)
 *   - Ground-floor roller shutter boxes + steel side tracks, varied shop awnings with struts, & glowing side lightboxes
 *
 * All components per tile merge into ONE BufferGeometry batched per 3x3-tile Bucket in ChunkBatcher
 * (+1..2 draw calls total, +1 shared material, culled past near-field distance / aerial view).
 */

const STOREY = 3.1
const MAX_DETAIL_FLOOR = 5
const MAX_TILE_VERTS = 72000
const MAX_BLDG_VERTS = 1400

// Material class tags packed into `aMatKind` (Uint8):
// 0 = matte concrete/stone/wood/pot, 1 = brushed stainless/aluminum, 2 = painted dark iron/bracket,
// 3 = fabric awning/laundry/foliage, 4 = emissive night shop lightbox
const MAT_MATTE = 0
const MAT_METAL = 1
const MAT_IRON = 2
const MAT_FABRIC = 3
const MAT_LIGHTBOX = 4

export const facadeDetailMaterial = new THREE.MeshStandardMaterial({
  vertexColors: true,
  roughness: 0.78,
  metalness: 0.08,
  side: THREE.FrontSide,
})

facadeDetailMaterial.onBeforeCompile = shader => {
  shareAtmosphere(shader)
  shader.uniforms.uNight = atmo.uNight
  shader.vertexShader = shader.vertexShader
    .replace('#include <common>', `#include <common>
attribute float aMatKind;
varying float vMatKind;`)
    .replace('#include <begin_vertex>', `#include <begin_vertex>
vMatKind = aMatKind;`)
  shader.fragmentShader = shader.fragmentShader
    .replace('#include <common>', `#include <common>
uniform float uNight;
varying float vMatKind;`)
    .replace('#include <metalnessmap_fragment>', `#include <metalnessmap_fragment>
if (vMatKind > 0.5 && vMatKind < 1.5) {
  roughnessFactor = 0.26;
  metalnessFactor = 0.56;
} else if (vMatKind >= 1.5 && vMatKind < 2.5) {
  roughnessFactor = 0.42;
  metalnessFactor = 0.40;
} else if (vMatKind >= 2.5 && vMatKind < 3.5) {
  roughnessFactor = 0.88;
  metalnessFactor = 0.0;
} else if (vMatKind >= 3.5) {
  roughnessFactor = 0.34;
  metalnessFactor = 0.05;
} else {
  roughnessFactor = 0.85;
  metalnessFactor = 0.04;
}`)
    .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
if (vMatKind >= 3.5) {
  totalEmissiveRadiance += diffuseColor.rgb * (0.16 * (1.0 - uNight) + 1.55 * uNight);
} else {
  // Subtle sky-bounce fill so shaded stainless cages, planters, laundry & awnings stay crisp in alleys
  totalEmissiveRadiance += diffuseColor.rgb * (0.095 * (1.0 - uNight) + 0.052 * uNight);
}`)
}
facadeDetailMaterial.customProgramCacheKey = () => 'guilinol-facade-details-v1'

interface Builder {
  pos: number[]
  nor: number[]
  col: number[]
  mat: number[]
  idx: number[]
  vertCount: number
}

type RGB = [number, number, number]

const _tmpColor = new THREE.Color()
function rgb(hex: number): RGB {
  _tmpColor.setHex(hex)
  return [_tmpColor.r, _tmpColor.g, _tmpColor.b]
}

const C_SILL_CONCRETE = rgb(0xc4c0b6)
const C_SILL_STONE = rgb(0x8e9296)
const C_SILL_WARM = rgb(0xcfc2ae)
const C_WOOD_DARK = rgb(0x4b2c1d)
const C_STAINLESS = rgb(0xc8cfd4)
const C_STAINLESS_DARK = rgb(0x98a2aa)
const C_IRON_DARK = rgb(0x30363c)
const C_IRON_RUST = rgb(0x473934)
const C_CAP_BLUE = rgb(0x4c6882)
const C_CAP_GREEN = rgb(0x496658)
const C_CAP_SILVER = rgb(0xa8b0b6)
const C_AC_BODY = rgb(0xdadcd6)
const C_AC_GRILLE = rgb(0x282d32)
const C_AC_PIPE = rgb(0x242628)
const C_SHUTTER_BOX = rgb(0x9aa2a8)
const C_SHUTTER_TRACK = rgb(0x4c5258)

const POT_COLORS: RGB[] = [rgb(0x9f5a3e), rgb(0x7c4836), rgb(0xd6d2c8), rgb(0x5b615d)]
const LEAF_COLORS: RGB[] = [rgb(0x32562a), rgb(0x426b34), rgb(0x294823), rgb(0x527a3c)]
const LAUNDRY_COLORS: RGB[] = [
  rgb(0xdcdad2), rgb(0x7c9cb8), rgb(0xb8665e), rgb(0xd4c28e), rgb(0x6d8278), rgb(0x525d6e),
]
const AWNING_COLORS: RGB[] = [
  rgb(0x395e4c), rgb(0x7c3a36), rgb(0x3c5876), rgb(0x6c6860), rgb(0x8b6238),
]
const LIGHTBOX_COLORS: RGB[] = [
  rgb(0xebdfbe), rgb(0xf0c27b), rgb(0xd96b52), rgb(0x6ba8cf), rgb(0x74b88a),
]

function hashInt(a: number, b: number, c: number): number {
  let h = (Math.imul(a, 374761393) + Math.imul(b, 668265263) + Math.imul(c, 1442695041)) | 0
  h = Math.imul(h ^ (h >>> 13), 1274126177) | 0
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296
}

/**
 * Append an oriented box anchored on a wall tangent frame:
 *   origin = (ox, oy, oz)
 *   tx, tz = unit vector along wall (viewer-right)
 *   nx, nz = unit outward wall normal
 *   along in [a0..a1], y in [y0..y1], out in [o0..o1]
 */
function addWallBox(
  b: Builder,
  ox: number, oy: number, oz: number,
  tx: number, tz: number,
  nx: number, nz: number,
  a0: number, a1: number,
  y0: number, y1: number,
  o0: number, o1: number,
  c: RGB,
  matKind: number,
  skipBack = true,
) {
  const faceCount = skipBack ? 5 : 6
  if (b.vertCount + faceCount * 4 > MAX_TILE_VERTS) return

  const pt = (a: number, y: number, o: number): [number, number, number] => [
    ox + tx * a + nx * o,
    oy + y,
    oz + tz * a + nz * o,
  ]

  const p000 = pt(a0, y0, o0), p100 = pt(a1, y0, o0), p110 = pt(a1, y1, o0), p010 = pt(a0, y1, o0)
  const p001 = pt(a0, y0, o1), p101 = pt(a1, y0, o1), p111 = pt(a1, y1, o1), p011 = pt(a0, y1, o1)

  const pushQ = (
    q0: [number, number, number],
    q1: [number, number, number],
    q2: [number, number, number],
    q3: [number, number, number],
    fnx: number, fny: number, fnz: number,
    shade = 1.0,
  ) => {
    const base = b.vertCount
    const cr = c[0] * shade, cg = c[1] * shade, cb = c[2] * shade
    for (const q of [q0, q1, q2, q3]) {
      b.pos.push(q[0], q[1], q[2])
      b.nor.push(fnx, fny, fnz)
      b.col.push(cr, cg, cb)
      b.mat.push(matKind)
    }
    b.idx.push(base, base + 1, base + 2, base, base + 2, base + 3)
    b.vertCount += 4
  }

  // Front (+N)
  pushQ(p001, p101, p111, p011, nx, 0, nz, 1.0)
  // Top (+Y)
  pushQ(p011, p111, p110, p010, 0, 1, 0, 1.06)
  // Bottom (-Y)
  pushQ(p000, p100, p101, p001, 0, -1, 0, 0.72)
  // Right (+T)
  pushQ(p101, p100, p110, p111, tx, 0, tz, 0.90)
  // Left (-T)
  pushQ(p000, p001, p011, p010, -tx, 0, -tz, 0.90)
  if (!skipBack) {
    pushQ(p100, p000, p010, p110, -nx, 0, -nz, 0.82)
  }
}

/** Append a sloped canopy/awning slab protruding from the wall. */
function addSlopedSlab(
  b: Builder,
  ox: number, oy: number, oz: number,
  tx: number, tz: number,
  nx: number, nz: number,
  a0: number, a1: number,
  yBack: number, drop: number,
  oBack: number, oFront: number,
  thick: number,
  cTop: RGB,
  cUnder: RGB,
  matKind: number,
) {
  if (b.vertCount + 16 > MAX_TILE_VERTS) return
  const pt = (a: number, y: number, o: number): [number, number, number] => [
    ox + tx * a + nx * o,
    oy + y,
    oz + tz * a + nz * o,
  ]
  const yFront = yBack - drop
  const reach = oFront - oBack
  const slopeLen = Math.hypot(reach, drop) || 1
  const snx = nx * (drop / slopeLen)
  const sny = reach / slopeLen
  const snz = nz * (drop / slopeLen)

  const t0 = pt(a0, yBack, oBack), t1 = pt(a1, yBack, oBack)
  const t2 = pt(a1, yFront, oFront), t3 = pt(a0, yFront, oFront)
  const u0 = pt(a0, yBack - thick, oBack), u1 = pt(a1, yBack - thick, oBack)
  const u2 = pt(a1, yFront - thick, oFront), u3 = pt(a0, yFront - thick, oFront)

  const pushQ = (
    q0: [number, number, number], q1: [number, number, number],
    q2: [number, number, number], q3: [number, number, number],
    fnx: number, fny: number, fnz: number, col: RGB,
  ) => {
    const base = b.vertCount
    for (const q of [q0, q1, q2, q3]) {
      b.pos.push(q[0], q[1], q[2])
      b.nor.push(fnx, fny, fnz)
      b.col.push(col[0], col[1], col[2])
      b.mat.push(matKind)
    }
    b.idx.push(base, base + 1, base + 2, base, base + 2, base + 3)
    b.vertCount += 4
  }

  // Top face
  pushQ(t3, t2, t1, t0, snx, sny, snz, cTop)
  // Underside
  pushQ(u0, u1, u2, u3, -snx, -sny, -snz, cUnder)
  // Front lip
  pushQ(u3, u2, t2, t3, nx, 0, nz, cTop)
  // Left & Right thin sides
  pushQ(u0, u3, t3, t0, -tx, 0, -tz, cUnder)
  pushQ(u2, u1, t1, t2, tx, 0, tz, cUnder)
}

interface WindowSlotSpec {
  uFrac: number  // center within 6.0m texture unit [0..1]
  width: number  // opening width in meters
  fBot: number   // sill height fraction within 3.1m floor [0..1]
  fTop: number   // lintel height fraction within 3.1m floor [0..1]
  isBalcony?: boolean
}

// Exact window/balcony anchors matched to scripts/city-upgrade/generate_facade_textures.py
const UPPER_SLOTS: Record<number, WindowSlotSpec[]> = {
  0: [
    { uFrac: 0.252, width: 2.22, fBot: 0.382, fTop: 0.836 },
    { uFrac: 0.732, width: 2.38, fBot: 0.125, fTop: 0.422, isBalcony: true },
  ],
  1: [
    { uFrac: 0.256, width: 2.26, fBot: 0.328, fTop: 0.808 },
    { uFrac: 0.744, width: 2.26, fBot: 0.328, fTop: 0.808 },
  ],
  2: [
    { uFrac: 0.265, width: 2.24, fBot: 0.344, fTop: 0.820 },
  ],
  3: [
    { uFrac: 0.260, width: 2.12, fBot: 0.273, fTop: 0.851 },
    { uFrac: 0.740, width: 2.12, fBot: 0.273, fTop: 0.851 },
  ],
  5: [
    { uFrac: 0.264, width: 1.94, fBot: 0.371, fTop: 0.812 },
    { uFrac: 0.736, width: 1.94, fBot: 0.371, fTop: 0.812 },
  ],
  6: [
    { uFrac: 0.258, width: 2.46, fBot: 0.328, fTop: 0.840 },
    { uFrac: 0.742, width: 2.46, fBot: 0.328, fTop: 0.840 },
  ],
  7: [
    { uFrac: 0.287, width: 2.75, fBot: 0.115, fTop: 0.402, isBalcony: true },
    { uFrac: 0.768, width: 2.08, fBot: 0.460, fTop: 0.828 },
  ],
}

/** Lightweight 3-face bar (Front + Left + Right = 12 verts) for crisp cage rods & poles. */
function addWallBar(
  b: Builder,
  ox: number, oy: number, oz: number,
  tx: number, tz: number, nx: number, nz: number,
  a0: number, a1: number, y0: number, y1: number, o0: number, o1: number,
  c: RGB, matKind: number,
) {
  if (b.vertCount + 12 > MAX_TILE_VERTS) return
  const pt = (a: number, y: number, o: number): [number, number, number] => [ox + tx * a + nx * o, oy + y, oz + tz * a + nz * o]
  const p000 = pt(a0, y0, o0), p100 = pt(a1, y0, o0), p110 = pt(a1, y1, o0), p010 = pt(a0, y1, o0)
  const p001 = pt(a0, y0, o1), p101 = pt(a1, y0, o1), p111 = pt(a1, y1, o1), p011 = pt(a0, y1, o1)
  const q = (q0: [number, number, number], q1: [number, number, number], q2: [number, number, number], q3: [number, number, number], fnx: number, fny: number, fnz: number, s: number) => {
    const base = b.vertCount
    for (const p of [q0, q1, q2, q3]) { b.pos.push(p[0], p[1], p[2]); b.nor.push(fnx, fny, fnz); b.col.push(c[0] * s, c[1] * s, c[2] * s); b.mat.push(matKind) }
    b.idx.push(base, base + 1, base + 2, base, base + 2, base + 3); b.vertCount += 4
  }
  q(p001, p101, p111, p011, nx, 0, nz, 1.0)
  q(p101, p100, p110, p111, tx, 0, tz, 0.88)
  q(p000, p001, p011, p010, -tx, 0, -tz, 0.88)
}

/** Lightweight 3-face horizontal ledge/rail (Front + Top + Bottom = 12 verts). */
function addWallLedge(
  b: Builder,
  ox: number, oy: number, oz: number,
  tx: number, tz: number, nx: number, nz: number,
  a0: number, a1: number, y0: number, y1: number, o0: number, o1: number,
  c: RGB, matKind: number,
) {
  if (b.vertCount + 12 > MAX_TILE_VERTS) return
  const pt = (a: number, y: number, o: number): [number, number, number] => [ox + tx * a + nx * o, oy + y, oz + tz * a + nz * o]
  const p000 = pt(a0, y0, o0), p100 = pt(a1, y0, o0), p110 = pt(a1, y1, o0), p010 = pt(a0, y1, o0)
  const p001 = pt(a0, y0, o1), p101 = pt(a1, y0, o1), p111 = pt(a1, y1, o1), p011 = pt(a0, y1, o1)
  const q = (q0: [number, number, number], q1: [number, number, number], q2: [number, number, number], q3: [number, number, number], fnx: number, fny: number, fnz: number, s: number) => {
    const base = b.vertCount
    for (const p of [q0, q1, q2, q3]) { b.pos.push(p[0], p[1], p[2]); b.nor.push(fnx, fny, fnz); b.col.push(c[0] * s, c[1] * s, c[2] * s); b.mat.push(matKind) }
    b.idx.push(base, base + 1, base + 2, base, base + 2, base + 3); b.vertCount += 4
  }
  q(p001, p101, p111, p011, nx, 0, nz, 1.0)
  q(p011, p111, p110, p010, 0, 1, 0, 1.08)
  q(p000, p100, p101, p001, 0, -1, 0, 0.70)
}

/** Lightweight 2-sided hanging fabric sheet (8 verts) for laundry. */
function addHangingSheet(
  b: Builder,
  ox: number, oy: number, oz: number,
  tx: number, tz: number, nx: number, nz: number,
  a0: number, a1: number, y0: number, y1: number, o: number,
  c: RGB,
) {
  if (b.vertCount + 8 > MAX_TILE_VERTS) return
  const pt = (a: number, y: number): [number, number, number] => [ox + tx * a + nx * o, oy + y, oz + tz * a + nz * o]
  const p0 = pt(a0, y0), p1 = pt(a1, y0), p2 = pt(a1, y1), p3 = pt(a0, y1)
  const base = b.vertCount
  for (const p of [p0, p1, p2, p3]) { b.pos.push(p[0], p[1], p[2]); b.nor.push(nx, 0, nz); b.col.push(c[0], c[1], c[2]); b.mat.push(MAT_FABRIC) }
  b.idx.push(base, base + 1, base + 2, base, base + 2, base + 3)
  const base2 = base + 4
  for (const p of [p1, p0, p3, p2]) { b.pos.push(p[0], p[1], p[2]); b.nor.push(-nx, 0, -nz); b.col.push(c[0] * 0.85, c[1] * 0.85, c[2] * 0.85); b.mat.push(MAT_FABRIC) }
  b.idx.push(base2, base2 + 1, base2 + 2, base2, base2 + 2, base2 + 3)
  b.vertCount += 8
}

function addSecurityCage(
  b: Builder,
  ox: number, oy: number, oz: number,
  tx: number, tz: number, nx: number, nz: number,
  w: number, yBot: number, yTop: number,
  style: number,
  hVal: number,
) {
  const hw = w * 0.5 + 0.07
  if (style === 1) {
    // Flat wrought-iron dark grille flush near window reveal (~96 verts)
    const depth = 0.16
    const bar = 0.036
    const c = hVal > 0.45 ? C_IRON_DARK : C_IRON_RUST
    addWallLedge(b, ox, oy, oz, tx, tz, nx, nz, -hw, hw, yBot, yBot + bar, 0.02, depth, c, MAT_IRON)
    addWallLedge(b, ox, oy, oz, tx, tz, nx, nz, -hw, hw, yTop - bar, yTop, 0.02, depth, c, MAT_IRON)
    addWallLedge(b, ox, oy, oz, tx, tz, nx, nz, -hw, hw, (yBot + yTop) * 0.5 - 0.018, (yBot + yTop) * 0.5 + 0.018, depth - bar, depth, c, MAT_IRON)
    const bars = 5
    for (let i = 0; i < bars; i++) {
      const a = -hw + (i / (bars - 1)) * (hw * 2)
      addWallBar(b, ox, oy, oz, tx, tz, nx, nz, a - 0.018, a + 0.018, yBot, yTop, depth - bar, depth, c, MAT_IRON)
    }
    return
  }

  // Convex Guilin stainless-steel security cage protruding 40-46cm (~148 verts, ultra-crisp at 5-30m!)
  const depth = style === 2 ? 0.46 : 0.40
  const bar = 0.036
  const cMetal = hVal > 0.25 ? C_STAINLESS : C_STAINLESS_DARK
  const capCol = hVal < 0.34 ? C_CAP_BLUE : hVal < 0.62 ? C_CAP_GREEN : C_CAP_SILVER

  // Top sloped corrugated rain canopy over cage
  addSlopedSlab(b, ox, oy, oz, tx, tz, nx, nz, -hw - 0.06, hw + 0.06, yTop + 0.12, 0.09, 0.0, depth + 0.10, 0.044, capCol, C_IRON_DARK, MAT_METAL)
  // Bottom tray shelf + front top & mid horizontal stainless rails
  addWallLedge(b, ox, oy, oz, tx, tz, nx, nz, -hw, hw, yBot - 0.055, yBot + 0.025, 0.01, depth, cMetal, MAT_METAL)
  addWallLedge(b, ox, oy, oz, tx, tz, nx, nz, -hw, hw, yTop - 0.042, yTop, depth - bar, depth, cMetal, MAT_METAL)
  const midY = yBot + (yTop - yBot) * 0.48
  addWallLedge(b, ox, oy, oz, tx, tz, nx, nz, -hw, hw, midY - 0.018, midY + 0.018, depth - bar, depth, cMetal, MAT_METAL)
  // Front vertical stainless bars (6 crisp rods)
  const nBars = 6
  for (let i = 0; i < nBars; i++) {
    const a = -hw + (i / (nBars - 1)) * (hw * 2)
    addWallBar(b, ox, oy, oz, tx, tz, nx, nz, a - 0.018, a + 0.018, yBot, yTop, depth - bar, depth, cMetal, MAT_METAL)
  }
  // Left & right side return frame bars connecting cage cleanly back into wall
  for (const side of [-hw, hw - bar]) {
    addWallLedge(b, ox, oy, oz, tx, tz, nx, nz, side, side + bar, midY - 0.02, midY + 0.02, 0.0, depth, cMetal, MAT_METAL)
  }
}

function addPlanters(
  b: Builder,
  ox: number, oy: number, oz: number,
  tx: number, tz: number, nx: number, nz: number,
  w: number, yShelf: number, outCenter: number,
  h1: number, h2: number,
) {
  const count = h1 > 0.62 ? 3 : 2
  const span = Math.min(w * 0.74, 1.55)
  for (let i = 0; i < count; i++) {
    const t = i / (count - 1) - 0.5
    const a = t * span + (h2 - 0.5) * 0.14
    const pw = 0.22 + ((i * 7 + Math.floor(h1 * 13)) % 3) * 0.04
    const ph = 0.20 + ((i * 5 + Math.floor(h2 * 11)) % 3) * 0.035
    const potC = POT_COLORS[(i + Math.floor(h1 * 17)) % POT_COLORS.length]
    const leafC = LEAF_COLORS[(i + Math.floor(h2 * 19)) % LEAF_COLORS.length]
    const o0 = Math.max(0.04, outCenter - pw * 0.45)
    const o1 = outCenter + pw * 0.45
    // Compact pot + single lush foliage crown (40 verts/pot)
    addWallBox(b, ox, oy, oz, tx, tz, nx, nz, a - pw * 0.5, a + pw * 0.5, yShelf, yShelf + ph, o0, o1, potC, MAT_MATTE)
    const fw = pw * 1.52
    const fh = 0.26 + ((i + Math.floor(h1 * 7)) % 3) * 0.07
    addWallBox(b, ox, oy, oz, tx, tz, nx, nz, a - fw * 0.5, a + fw * 0.5, yShelf + ph - 0.02, yShelf + ph + fh, o0 - 0.03, o1 + 0.06, leafC, MAT_FABRIC)
  }
}

function addDryingPole(
  b: Builder,
  ox: number, oy: number, oz: number,
  tx: number, tz: number, nx: number, nz: number,
  w: number, yMount: number,
  h1: number, h2: number,
) {
  const hw = Math.min(w * 0.48, 1.15)
  const reach = 0.66
  // Two protruding stainless bracket arms + horizontal pole (36 verts)
  addWallLedge(b, ox, oy, oz, tx, tz, nx, nz, -hw - 0.026, -hw + 0.026, yMount - 0.024, yMount + 0.024, 0.0, reach, C_STAINLESS, MAT_METAL)
  addWallLedge(b, ox, oy, oz, tx, tz, nx, nz, hw - 0.026, hw + 0.026, yMount - 0.024, yMount + 0.024, 0.0, reach, C_STAINLESS, MAT_METAL)
  addWallLedge(b, ox, oy, oz, tx, tz, nx, nz, -hw - 0.14, hw + 0.14, yMount - 0.022, yMount + 0.022, reach - 0.044, reach, C_STAINLESS, MAT_METAL)

  // 2..3 hanging laundry sheets (8 verts each!)
  const pieces = h1 > 0.48 ? 3 : 2
  for (let i = 0; i < pieces; i++) {
    const t = (i + 0.5) / pieces - 0.5
    const a = t * hw * 1.65
    const cw = 0.38 + ((i * 3 + Math.floor(h2 * 10)) % 3) * 0.10
    const ch = 0.54 + ((i * 5 + Math.floor(h1 * 10)) % 3) * 0.16
    const col = LAUNDRY_COLORS[(i * 2 + Math.floor((h1 + h2) * 19)) % LAUNDRY_COLORS.length]
    addHangingSheet(b, ox, oy, oz, tx, tz, nx, nz, a - cw * 0.5, a + cw * 0.5, yMount - ch, yMount - 0.01, reach - 0.02, col)
  }
}

function addBracketedAc(
  b: Builder,
  ox: number, oy: number, oz: number,
  tx: number, tz: number, nx: number, nz: number,
  aCenter: number, yBot: number,
) {
  const aw = 0.76, ah = 0.52, ad = 0.30
  // L-shaped dark steel brackets under condenser
  for (const sa of [aCenter - aw * 0.36, aCenter + aw * 0.36]) {
    addWallBox(b, ox, oy, oz, tx, tz, nx, nz, sa - 0.02, sa + 0.02, yBot - 0.035, yBot, 0.0, ad + 0.04, C_IRON_DARK, MAT_IRON)
    addWallBox(b, ox, oy, oz, tx, tz, nx, nz, sa - 0.02, sa + 0.02, yBot - 0.28, yBot, 0.0, 0.04, C_IRON_DARK, MAT_IRON)
  }
  // Main white-grey sheet-metal housing
  addWallBox(b, ox, oy, oz, tx, tz, nx, nz, aCenter - aw * 0.5, aCenter + aw * 0.5, yBot, yBot + ah, 0.04, 0.04 + ad, C_AC_BODY, MAT_METAL)
  // Dark recessed fan cavity on left 60% of front + brushed-metal wire guard louvers (crisp at 1:1 close-up!)
  const gx0 = aCenter - aw * 0.42, gx1 = aCenter + aw * 0.14
  const gy0 = yBot + 0.07, gy1 = yBot + ah - 0.07
  addWallBox(b, ox, oy, oz, tx, tz, nx, nz, gx0, gx1, gy0, gy1, 0.04 + ad, 0.052 + ad, C_AC_GRILLE, MAT_IRON)
  for (let li = 1; li <= 4; li++) {
    const ly = gy0 + (gy1 - gy0) * (li / 5)
    addWallLedge(b, ox, oy, oz, tx, tz, nx, nz, gx0 + 0.02, gx1 - 0.02, ly - 0.012, ly + 0.012, 0.052 + ad, 0.064 + ad, C_STAINLESS_DARK, MAT_METAL)
  }
  const gMid = (gx0 + gx1) * 0.5
  addWallBar(b, ox, oy, oz, tx, tz, nx, nz, gMid - 0.014, gMid + 0.014, gy0 + 0.02, gy1 - 0.02, 0.052 + ad, 0.066 + ad, C_STAINLESS_DARK, MAT_METAL)
  // Black insulated copper pipe loop from right side back into wall
  addWallBox(b, ox, oy, oz, tx, tz, nx, nz, aCenter + aw * 0.5, aCenter + aw * 0.5 + 0.06, yBot + 0.08, yBot + 0.34, 0.02, 0.14, C_AC_PIPE, MAT_MATTE)
}

function addShopLightbox(
  b: Builder,
  ox: number, oy: number, oz: number,
  tx: number, tz: number, nx: number, nz: number,
  aCenter: number, yBot: number,
  hVal: number,
) {
  // Perpendicular protruding compact shop lightbox (0.50m out, 0.85m tall, 0.12m thick) with steel brackets
  const hBox = 0.82
  const out0 = 0.08, out1 = 0.54
  const col = LIGHTBOX_COLORS[Math.floor(hVal * 17) % LIGHTBOX_COLORS.length]
  // Top & bottom iron mounting bars
  addWallBox(b, ox, oy, oz, tx, tz, nx, nz, aCenter - 0.04, aCenter + 0.04, yBot + 0.04, yBot + 0.08, 0.0, out0 + 0.04, C_IRON_DARK, MAT_IRON)
  addWallBox(b, ox, oy, oz, tx, tz, nx, nz, aCenter - 0.04, aCenter + 0.04, yBot + hBox - 0.08, yBot + hBox - 0.04, 0.0, out0 + 0.04, C_IRON_DARK, MAT_IRON)
  // Dark perimeter frame
  addWallBox(b, ox, oy, oz, tx, tz, nx, nz, aCenter - 0.065, aCenter + 0.065, yBot, yBot + hBox, out0, out1, C_IRON_DARK, MAT_IRON, false)
  // Illuminated side panels (slightly proud along +/-T)
  addWallBox(b, ox, oy, oz, tx, tz, nx, nz, aCenter - 0.072, aCenter + 0.072, yBot + 0.05, yBot + hBox - 0.05, out0 + 0.04, out1 - 0.04, col, MAT_LIGHTBOX, false)
}

export function buildTileFacadeDetails(
  positions: Int16Array,
  normals: Int8Array,
  parts: readonly Building[],
  tileX: number,
  tileZ: number,
  foundations?: readonly (number | undefined)[],
): THREE.BufferGeometry | null {
  if (!isCityUpgradeEnabled() || !parts.length) return null

  const shard = getLoadedShard(shardKeyForTile(tileX, tileZ))
  const shardAc = shard?.acUnits ?? []
  const shardFascias = shard?.fascias ?? []
  const shardEaves = shard?.eaves ?? []

  // Fast local checks against shard-mounted 3D props (world coords vs tile-local coords)
  const nearShardAc = (wx: number, wy: number, wz: number): boolean => {
    for (let i = 0; i < shardAc.length; i++) {
      const a = shardAc[i]
      if (Math.abs(a[0] - wx) < 1.35 && Math.abs(a[2] - wz) < 1.35 && Math.abs(a[1] - 0.82 - wy) < 1.45) return true
    }
    return false
  }
  const nearShardEave = (wx: number, wy: number, wz: number): boolean => {
    for (let i = 0; i < shardEaves.length; i++) {
      const e = shardEaves[i]
      const mx = (e[0] + e[2]) * 0.5, mz = (e[1] + e[3]) * 0.5
      const halfL = Math.hypot(e[2] - e[0], e[3] - e[1]) * 0.5 + 0.9
      if (Math.abs(mx - wx) < halfL && Math.abs(mz - wz) < halfL && Math.abs(e[4] - wy) < 1.15) return true
    }
    return false
  }
  const maxFasciaClearY = (wx: number, wz: number, streetY: number, fallbackTop: number): number => {
    let clearY = fallbackTop
    for (let i = 0; i < shardFascias.length; i++) {
      const f = shardFascias[i]
      const reach = f[4] * 0.5 + 1.55
      if (Math.abs(f[0] - wx) < reach && Math.abs(f[2] - wz) < reach) {
        const fBot = f[1] - f[5] * 0.5
        if (fBot > streetY + 1.75 && fBot < clearY + 1.8) {
          clearY = Math.min(clearY, fBot - 0.06)
        }
      }
    }
    return clearY
  }

  const b: Builder = { pos: [], nor: [], col: [], mat: [], idx: [], vertCount: 0 }
  const count = positions.length / 3
  const hidden = legacyHiddenParts(tileX, tileZ, index => parts[index]?.[5])

  let cursor = 0
  for (let partIdx = 0; partIdx < parts.length; partIdx++) {
    const part = parts[partIdx]
    const [base, origTop, loops, origKind, origFloors, seed, , , , raised, walkPlane] = part
    if (isLegacyKuiguangSliver(tileX, tileZ, part)) {
      cursor += 20
      continue
    }

    // Advance roof vertices exactly as buildingGeometry does
    for (const loop of loops) cursor += loop.length

    const isHidden = hidden.has(partIdx)
    const aviation = origKind >= 5 && origKind <= 7
    const ov: BuildingOverride | undefined = !aviation && !walkPlane ? getBuildingOverride(tileX, tileZ, partIdx) : undefined
    const baseY = base / 10
    const level = ov ? baseY + ov.h : origTop / 10
    const floors = Math.min(MAX_DETAIL_FLOOR, ov ? ov.f : origFloors)
    const hasShop = !!ov && ov.s >= 0
    const upper = ov ? ov.u : (origKind === 1 ? 5 : origKind === 3 ? 6 : 0)
    const shopStyle = ov ? ov.s : -1
    const slots = UPPER_SLOTS[upper] ?? UPPER_SLOTS[0]
    const bldgVertCap = Math.min(MAX_TILE_VERTS, b.vertCount + MAX_BLDG_VERTS)

    for (const loop of loops) {
      let uRun = 0
      for (let i = 0; i < loop.length; i++) {
        const [x, z] = [loop[i][0] / 100, loop[i][1] / 100]
        const [ex, ez] = [loop[(i + 1) % loop.length][0] / 100, loop[(i + 1) % loop.length][1] / 100]
        const len = Math.hypot(ex - x, ez - z)
        const at = cursor * 3
        if (
          cursor + 3 >= count ||
          normals[at + 1] !== 0 ||
          positions[at] !== loop[i][0] ||
          positions[at + 2] !== loop[i][1] ||
          positions[at + 6] !== loop[(i + 1) % loop.length][0] ||
          positions[at + 8] !== loop[(i + 1) % loop.length][1]
        ) {
          continue
        }
        cursor += 4

        const edgeStartU = uRun
        uRun += len

        if (isHidden || aviation || walkPlane || raised || len < 2.6 || b.vertCount >= bldgVertCap) continue
        const isEdgeClipped = (x === ex && (x === 0 || x === 256)) || (z === ez && (z === 0 || z === 256))
        if (isEdgeClipped) continue

        // Outward normal & viewer-right tangent matching buildings.ts UV convention
        const rnx = normals[at] / 127
        const rnz = normals[at + 2] / 127
        const nLen = Math.hypot(rnx, rnz)
        if (nLen < 0.5) continue
        const nx = rnx / nLen
        const nz = rnz / nLen
        // Viewer-right when facing the wall from outside is (nz, 0, -nx)
        const dx = (ex - x) / len
        const dz = (ez - z) / len
        const flipU = ov !== undefined && ((ex - x) * normals[at + 2] - (ez - z) * normals[at]) < 0
        // Oriented tangent aligned with increasing shader U (always L->R from viewer)
        const utx = flipU ? -dx : dx
        const utz = flipU ? -dz : dz
        // Exact per-edge bay-snapped U span matching web/src/buildings.ts
        const uSpan = ov !== undefined ? edgeFacadeSpan(len, upper) : len
        const uScale = uSpan / len
        const wallH = Math.max(0.1, level - baseY)
        const bays = hasShop && loop === loops[0] ? ov?.g?.find(([edge]) => edge === i) : undefined
        const slopeBands: (StorefrontBand | null)[] | null = bays && ov
          ? bays.slice(1).map(dm => (dm === NO_SHOP ? null : storefrontBand(dm / 10, ov.h)))
          : null
        const slopeStorey = ov ? floorLine(2, ov.h) - floorLine(1, ov.h) : STOREY
        const slopeSplit = slopeBands && ov
          ? Math.min(ov.h, Math.max(floorLine(1, ov.h), ...slopeBands.map(sb => sb?.floorLine ?? -Infinity)) + slopeStorey)
          : 0

        // Map a shader U coordinate in [0..uSpan] to exact metric distance sAlong along this edge
        const uToAlong = (uVal: number): number => {
          if (ov !== undefined) return flipU ? (uSpan - uVal) / uScale : uVal / uScale
          return uVal - edgeStartU
        }

        // Exact window-bearing floor rows at position sAlong, matching buildings.ts & look/buildings.ts 1:1
        interface FloorRow { fl: number; y0: number; y1: number; compressed2F: boolean }
        const getFloorRowsAt = (sAlong: number): FloorRow[] => {
          const rows: FloorRow[] = []
          if (!hasShop) {
            for (let fl = 1; fl < floors; fl++) {
              const y0 = baseY + fl * STOREY
              if (y0 + STOREY > level + 0.15) break
              rows.push({ fl, y0, y1: y0 + STOREY, compressed2F: false })
            }
            return rows
          }
          if (!slopeBands || !ov) {
            // Level shop wall: vFloor interpolates linearly from baseY-3 (-3/3.8) to baseY+ov.h
            for (let fl = 1; fl < floors; fl++) {
              const y0 = baseY + floorLine(fl, ov ? ov.h : wallH)
              const y1 = baseY + floorLine(fl + 1, ov ? ov.h : wallH)
              if (y1 > level + 0.15) break
              rows.push({ fl, y0, y1, compressed2F: fl === 1 })
            }
            return rows
          }
          // SlopingFront wall (buildings.ts:134-160): blank transom [shopTop..floorLine] has NO windows!
          const bayIdx = Math.min(slopeBands.length - 1, Math.max(0, Math.floor((sAlong / len) * slopeBands.length)))
          const band = slopeBands[bayIdx]
          if (band) {
            // First window row sits at [band.floorLine .. band.floorLine + slopeStorey] (vFloor 1.002..2.002)
            if (slopeSplit - band.floorLine >= slopeStorey * 0.85) {
              const y0 = baseY + band.floorLine
              const y1 = baseY + band.floorLine + slopeStorey
              if (y1 <= level + 0.15) rows.push({ fl: 1, y0, y1, compressed2F: true })
            }
            const startAbove = Math.max(2, Math.ceil(levelFloor(slopeSplit, ov.h) - 0.04))
            for (let fl = startAbove; fl < floors; fl++) {
              const y0 = baseY + floorLine(fl, ov.h)
              const y1 = baseY + floorLine(fl + 1, ov.h)
              if (y0 < baseY + slopeSplit - 0.08) continue
              if (y1 > level + 0.15) break
              rows.push({ fl, y0, y1, compressed2F: false })
            }
          } else {
            // NO_SHOP bay continues ordinary upper storeys from baseY
            for (let fl = 1; fl < floors; fl++) {
              const y0 = baseY + floorLine(fl, ov.h)
              const y1 = baseY + floorLine(fl + 1, ov.h)
              if (y1 > level + 0.15) break
              rows.push({ fl, y0, y1, compressed2F: false })
            }
          }
          return rows
        }

        // --- A) Upper-storey modular window/balcony details (exact 1:1 shader floor/U alignment) ---
        if (upper !== 4 && floors >= 2 && uSpan >= 2.0) {
          const bayW = 6.0
          const uMin = ov !== undefined ? 0 : edgeStartU
          const uMax = ov !== undefined ? uSpan : edgeStartU + len
          const unitStart = Math.floor(uMin / bayW)
          const unitEnd = Math.floor((uMax - 0.01) / bayW)

          for (let unit = unitStart; unit <= unitEnd; unit++) {
            for (let si = 0; si < slots.length; si++) {
              const slot = slots[si]
              const uCenter = (unit + slot.uFrac) * bayW
              if (uCenter < uMin + 0.05 || uCenter > uMax - 0.05) continue
              const sAlong = uToAlong(uCenter)
              const winW = slot.width / uScale
              const halfNeed = winW * 0.5 + 0.14
              if (sAlong < halfNeed || sAlong > len - halfNeed) continue

              const ox = x + dx * sAlong
              const oz = z + dz * sAlong
              const floorRows = getFloorRowsAt(sAlong)

              for (const row of floorRows) {
                const { fl, y0: fy0, y1: fy1, compressed2F } = row
                const fSpan = fy1 - fy0
                const h1 = hashInt(seed, fl * 31 + unit * 7 + si, i * 13 + 1)
                const h2 = hashInt(seed, fl * 53 + unit * 11 + si, i * 17 + 2)
                const h3 = hashInt(seed, fl * 71 + unit * 19 + si, i * 23 + 3)

                // Inverse-map look/buildings.ts 2F transom compression (vFloor 1.00..1.44 -> wall, 1.44..2.00 -> [0.38..1.0])
                const mapFloorFrac = (ff: number): number => {
                  if (compressed2F) {
                    const clamped = Math.max(0.38, ff)
                    return 0.44 + ((clamped - 0.38) / 0.62) * 0.56
                  }
                  return ff
                }
                const yBot = fy0 + mapFloorFrac(slot.fBot) * fSpan
                const yTop = fy0 + mapFloorFrac(slot.fTop) * fSpan

                if (slot.isBalcony) {
                  if (compressed2F) continue
                  if (upper === 0 && h1 < 0.58) {
                    addDryingPole(b, ox, 0, oz, utx, utz, nx, nz, winW * 0.84, yTop + 0.16, h2, h3)
                  }
                  if (h2 < 0.55) {
                    addPlanters(b, ox, 0, oz, utx, utz, nx, nz, winW * 0.82, yTop + 0.02, 0.14, h1, h3)
                  }
                  continue
                }

                // 1. Projecting 3D window sill aligned flush under painted window bottom
                const sillCol = upper === 5 ? C_SILL_STONE : upper === 7 ? C_SILL_WARM : C_SILL_CONCRETE
                const sillW = winW * 0.5 + 0.09
                addWallLedge(b, ox, 0, oz, utx, utz, nx, nz, -sillW, sillW, yBot - 0.085, yBot + 0.01, 0.0, 0.16, sillCol, MAT_MATTE)

                // Lintel hood on old town / traditional Guilin / washstone buildings
                if ((upper === 2 || upper === 5 || upper === 6) && h1 < 0.78) {
                  const hoodCol = upper === 5 ? C_WOOD_DARK : sillCol
                  addWallLedge(b, ox, 0, oz, utx, utz, nx, nz, -sillW - 0.02, sillW + 0.02, yTop + 0.01, yTop + 0.10, 0.0, 0.17, hoodCol, MAT_MATTE)
                }

                // 2. Security window cages strictly wrapping [yBot..yTop] on street-visible floors 2F-4F
                const cageProb = fl > 3 ? 0.25 : (upper === 0 ? 0.76 : upper === 1 ? 0.78 : upper === 2 ? 0.84 : upper === 6 ? 0.42 : upper === 3 ? 0.36 : 0.0)
                const hasCage = b.vertCount + 160 < bldgVertCap && h1 < cageProb
                if (hasCage) {
                  const cageStyle = upper === 6 ? 1 : h2 < 0.58 ? 0 : h2 < 0.84 ? 2 : 1
                  addSecurityCage(b, ox, 0, oz, utx, utz, nx, nz, winW, yBot, yTop, cageStyle, h3)
                  if (cageStyle !== 1 && h3 < 0.52) {
                    addPlanters(b, ox, 0, oz, utx, utz, nx, nz, winW * 0.78, yBot + 0.03, 0.24, h2, h1)
                  }
                  if ((upper === 0 || upper === 1 || upper === 2) && h2 > 0.58 && fl <= 4) {
                    addDryingPole(b, ox, 0, oz, utx, utz, nx, nz, winW * 0.84, yTop - 0.04, h3, h1)
                  }
                } else if ((upper === 0 || upper === 1 || upper === 2 || upper === 5 || upper === 7) && h2 < 0.42) {
                  addPlanters(b, ox, 0, oz, utx, utz, nx, nz, winW * 0.72, yBot + 0.01, 0.10, h1, h3)
                }

                // 3. Supplemental bracketed AC unit on solid masonry pier (never crowding L00/L07 balcony rail!)
                if ((upper === 0 || upper === 1 || upper === 2 || upper === 3) && h3 > 0.62 && fl >= 2) {
                  const acSide = upper === 0 ? -1 : (h1 > 0.5 ? 1 : -1)
                  const acOffset = acSide * (winW * 0.5 + 0.48)
                  const acS = sAlong + (flipU ? -acOffset : acOffset)
                  if (acS > 0.58 && acS < len - 0.58) {
                    const acX = x + dx * acS
                    const acZ = z + dz * acS
                    const acY = yBot - 0.64
                    if (!nearShardAc(tileX + acX, acY, tileZ + acZ)) {
                      addBracketedAc(b, ox, 0, oz, utx, utz, nx, nz, acOffset, acY)
                    }
                  }
                }
              }
            }
          }
        }

        // --- B) Ground-floor shopfront modular details aligned 1:1 to painted 6.0m shop doors & strictly below fascias ---
        if (hasShop && loop === loops[0] && len >= 2.6 && uSpan >= 2.8) {
          const shopBayW = 6.0
          // Exact pixel door openings in L08..L11: x=24..240 (center 0.258, width 2.53m) & x=272..488 (center 0.742, width 2.53m)
          const SHOP_DOORS = [0.2578, 0.7422]
          const nUnits = Math.max(1, Math.ceil(uSpan / shopBayW))
          let doorSeq = 0
          for (let unit = 0; unit < nUnits; unit++) {
            for (let di = 0; di < SHOP_DOORS.length; di++) {
              const uCenter = (unit + SHOP_DOORS[di]) * shopBayW
              if (uCenter > uSpan - 0.15) continue
              const sMid = uToAlong(uCenter)
              const doorW = (216 / 512 * shopBayW) / uScale
              if (sMid < doorW * 0.5 + 0.08 || sMid > len - doorW * 0.5 - 0.08) continue

              // Exact streetY, shopTopY, and fasciaBottom for the bay containing sMid
              let streetY = baseY
              let shopTopY = ov ? baseY + floorLine(1, ov.h) : baseY + 3.1
              let fasciaBot = shopTopY - 0.42
              let skipShop = false
              if (slopeBands) {
                const bayIdx = Math.min(slopeBands.length - 1, Math.max(0, Math.floor((sMid / len) * slopeBands.length)))
                const band = slopeBands[bayIdx]
                if (!band) skipShop = true
                else {
                  streetY = baseY + band.street
                  shopTopY = baseY + band.shopTop
                  fasciaBot = baseY + band.fasciaBottom
                }
              }
              if (skipShop || shopTopY - streetY < 2.4) continue

              const ox = x + dx * sMid
              const oz = z + dz * sMid
              const wx = tileX + ox, wz = tileZ + oz
              const sh1 = hashInt(seed, doorSeq * 29 + i * 7, 901)
              const sh2 = hashInt(seed, doorSeq * 41 + i * 11, 907)
              doorSeq++

              // Painted door top is at y=132/512 -> floorFrac = 0.742; clamp strictly below BOTH fasciaBot and real shard.fascias!
              const paintedHeader = streetY + (shopTopY - streetY) * 0.742
              const clearTop = maxFasciaClearY(wx, wz, streetY, fasciaBot - 0.04)
              if (clearTop - streetY < 2.10) continue

              const boxTop = Math.min(paintedHeader + 0.22, clearTop)
              const boxBot = Math.max(streetY + 2.02, boxTop - 0.20)
              const hw = doorW * 0.5

              // 1. 3D Roller shutter hood box & pier-aligned vertical steel U-tracks (hugging masonry piers, NEVER crossing door!)
              if (shopStyle === 1 || shopStyle === 3 || (shopStyle === 0 && sh1 < 0.35)) {
                addWallBox(b, ox, 0, oz, utx, utz, nx, nz, -hw - 0.04, hw + 0.04, boxBot, boxTop, 0.0, 0.24, C_SHUTTER_BOX, MAT_METAL)
                addWallBox(b, ox, 0, oz, utx, utz, nx, nz, -hw - 0.06, -hw + 0.01, streetY + 0.02, boxBot, 0.0, 0.08, C_SHUTTER_TRACK, MAT_IRON)
                addWallBox(b, ox, 0, oz, utx, utz, nx, nz, hw - 0.01, hw + 0.06, streetY + 0.02, boxBot, 0.0, 0.08, C_SHUTTER_TRACK, MAT_IRON)
              }

              // 2. Varied sloped shop awnings strictly BELOW fascia underside (zero sign text occlusion!)
              const awnTop = Math.min(boxBot + 0.02, clearTop - 0.04)
              if (sh2 < 0.46 && awnTop - streetY >= 2.22 && !nearShardEave(wx, awnTop, wz)) {
                const awnCol = AWNING_COLORS[Math.floor(sh1 * 23) % AWNING_COLORS.length]
                const underCol: RGB = [awnCol[0] * 0.60, awnCol[1] * 0.60, awnCol[2] * 0.60]
                const reach = 0.84 + (sh1 * 0.24)
                addSlopedSlab(b, ox, 0, oz, utx, utz, nx, nz, -hw - 0.04, hw + 0.04, awnTop, 0.26, 0.0, reach, 0.048, awnCol, underCol, MAT_FABRIC)
                for (const sa of [-hw + 0.04, hw - 0.04]) {
                  addWallBox(b, ox, 0, oz, utx, utz, nx, nz, sa - 0.02, sa + 0.02, awnTop - 0.28, awnTop - 0.22, 0.0, reach * 0.72, C_IRON_DARK, MAT_IRON)
                }
              }

              // 3. Compact protruding glowing shop lightbox mounted cleanly on masonry pier below fascia
              if ((doorSeq === 1 || doorSeq === 3) && sh1 > 0.50 && !nearShardEave(wx, clearTop, wz)) {
                const pierA = hw + 0.14
                const pierS = sMid + (flipU ? -pierA : pierA)
                const lbY = Math.max(streetY + 1.88, clearTop - 0.84)
                if (pierS > 0.35 && pierS < len - 0.35 && lbY + 0.82 <= clearTop + 0.02) {
                  addShopLightbox(b, ox, 0, oz, utx, utz, nx, nz, pierA, lbY, sh2)
                }
              }
            }
          }
        }
      }
    }
    void foundations
  }

  if (!b.idx.length) return null
  const geom = new THREE.BufferGeometry()
  geom.setAttribute('position', new THREE.Float32BufferAttribute(b.pos, 3))
  geom.setAttribute('normal', new THREE.Float32BufferAttribute(b.nor, 3))
  geom.setAttribute('color', new THREE.Float32BufferAttribute(b.col, 3))
  geom.setAttribute('aMatKind', new THREE.Uint8BufferAttribute(b.mat, 1))
  geom.setIndex(b.idx)
  geom.userData.farIndexCount = 0
  return geom
}
