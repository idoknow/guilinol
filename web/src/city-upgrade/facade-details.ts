import * as THREE from 'three'
import type { Building } from '../buildings'
import { legacyHiddenParts } from '../legacy-hidden'
import { shareAtmosphere } from '../look/atmosphere'
import { atmo } from '../look/time'
import {
  getBuildingOverride,
  getLoadedShard,
  isCityUpgradeEnabled,
  shardKeyForTile,
  type BuildingOverride,
} from './state'
import {
  edgeFacadeSpan,
  floorLine,
  levelFloor,
  matchEdgeFascias,
  NO_SHOP,
  SHOP_CORNER_INSET,
  storefrontBand,
  type MatchedFasciaBay,
  type StorefrontBand,
} from './storefront'

function isLegacyKuiguangSliver(tileX: number, tileZ: number, part: Building): boolean {
  return tileX === -1536 && tileZ === -256 && part[5] === 21599642 && part[6][0] === 15316 && part[6][1] === 6529
}

/**
 * Modular 3D near-field facade component builder (IDOK-1041).
 *
 * Generates camera-close architectural relief directly aligned to each city-upgrade building's real wall quads:
 *   - 3D projecting window sills & lintel hoods
 *   - 3 styles of security window cages (convex stainless cage w/ rain cap, flat wrought-iron grid, planter-shelf cage)
 *   - Organic draped laundry on clothes drying poles & sparse natural multi-tuft window planters
 *   - Bracketed AC condenser units with fan louver guard, L-brackets & refrigerant pipe (avoiding shard props)
 *   - Ground-floor roller shutter boxes + steel side tracks, varied shop awnings with struts, & pier lightboxes
 *     strictly aligned 1:1 to real shard.fascias intervals and inset >= 0.20m from wall corners
 *
 * Guarantees:
 *   - Unconditional right-handed tangent frame (utx = nz, utz = -nx) -> 0 inverted triangles (FrontSide safe)
 *   - Skips ov === undefined legacy/curtain/special buildings so 6.0m city-upgrade slots never misalign
 *   - Street-facing / fascia-bearing primary facades prioritized first within per-building & tile vertex budgets
 */

const STOREY = 3.1
const MAX_DETAIL_FLOOR = 5
const MAX_TILE_VERTS = 96000
const MAX_BLDG_VERTS = 3400
const AWNING_CORNER_INSET = 0.52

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
  shader.uniforms.uSun = atmo.uSun
  shader.vertexShader = shader.vertexShader
    .replace('#include <common>', `#include <common>
attribute float aMatKind;
varying float vMatKind;
varying vec3 vDetailWorldNormal;`)
    .replace('#include <begin_vertex>', `#include <begin_vertex>
vMatKind = aMatKind;
vDetailWorldNormal = normalize(mat3(modelMatrix) * objectNormal);`)
  shader.fragmentShader = shader.fragmentShader
    .replace('#include <common>', `#include <common>
uniform float uNight;
uniform vec3 uSun;
varying float vMatKind;
varying vec3 vDetailWorldNormal;`)
    .replace('#include <metalnessmap_fragment>', `#include <metalnessmap_fragment>
if (vMatKind > 0.5 && vMatKind < 1.5) {
  roughnessFactor = 0.14;
  metalnessFactor = 0.78;
} else if (vMatKind >= 1.5 && vMatKind < 2.5) {
  roughnessFactor = 0.38;
  metalnessFactor = 0.44;
} else if (vMatKind >= 2.5 && vMatKind < 3.5) {
  roughnessFactor = 0.88;
  metalnessFactor = 0.0;
} else if (vMatKind >= 3.5) {
  roughnessFactor = 0.34;
  metalnessFactor = 0.05;
} else {
  roughnessFactor = 0.86;
  metalnessFactor = 0.04;
}`)
    .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
if (vMatKind >= 3.5) {
  totalEmissiveRadiance += diffuseColor.rgb * (0.14 * (1.0 - uNight) + 1.15 * uNight);
} else if (vMatKind > 0.5 && vMatKind < 1.5) {
  // Analytical metallic sheen + sun-glint specular so brushed stainless security cages gleam vs matte walls
  vec3 dn = normalize(vDetailWorldNormal);
  float skyCatch = 0.16 + 0.22 * clamp(dn.y * 0.5 + 0.5, 0.0, 1.0);
  float sunGlint = 0.0;
  #ifdef USE_FOG
  vec3 Vd = normalize(cameraPosition - vFogWorld);
  vec3 H = normalize(normalize(uSun) + Vd);
  sunGlint = pow(max(0.0, dot(dn, H)), 24.0) * 0.55;
  #endif
  totalEmissiveRadiance += diffuseColor.rgb * (skyCatch * (1.0 - uNight) + 0.065 * uNight) + vec3(0.95, 0.97, 1.0) * sunGlint * (1.0 - uNight);
} else {
  totalEmissiveRadiance += diffuseColor.rgb * (0.088 * (1.0 - uNight) + 0.048 * uNight);
}`)
}
facadeDetailMaterial.customProgramCacheKey = () => 'guilinol-facade-details-v3'

interface Builder {
  pos: number[]
  nor: number[]
  col: number[]
  mat: number[]
  idx: number[]
  vertCount: number
  vertCap: number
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
const C_STAINLESS = rgb(0xdce3e8)
const C_STAINLESS_DARK = rgb(0xa6b0b8)
const C_IRON_DARK = rgb(0x30363c)
const C_IRON_RUST = rgb(0x5d3b2c)
const C_CAP_BLUE = rgb(0x4a647c)
const C_CAP_GREEN = rgb(0x496255)
const C_CAP_SILVER = rgb(0xaab2b8)
const C_AC_BODY = rgb(0xd8dad4)
const C_AC_GRILLE = rgb(0x24292e)
const C_AC_PIPE = rgb(0x242628)
const C_SHUTTER_BOX = rgb(0x98a0a6)
const C_SHUTTER_TRACK = rgb(0x484e54)

// Natural desaturated Guilin terracotta/stoneware pots & botanical foliage (no neon Minecraft green!)
const POT_COLORS: RGB[] = [rgb(0x7d4c39), rgb(0x685b4e), rgb(0x9b958a), rgb(0x4d544f)]
const LEAF_COLORS: RGB[] = [rgb(0x3b4d34), rgb(0x49573e), rgb(0x2f3e29), rgb(0x576148)]
const LEAF_DARK_COLORS: RGB[] = [rgb(0x2a3824), rgb(0x36442d), rgb(0x23301f), rgb(0x424c37)]
const LAUNDRY_COLORS: RGB[] = [
  rgb(0xc7c4bb), rgb(0x6b7e91), rgb(0x8c5a56), rgb(0x9c9076), rgb(0x55645e), rgb(0x48505e),
]
// Sun-faded real Guilin shopfront fabric awnings (weathered muted hues)
const AWNING_COLORS: RGB[] = [
  rgb(0x3d5c4d), rgb(0x783e3a), rgb(0x3e5670), rgb(0x69645c), rgb(0x825f3c),
]
const LIGHTBOX_COLORS: RGB[] = [
  rgb(0xe3d6b2), rgb(0xe8bb74), rgb(0xcc6852), rgb(0x699ec2), rgb(0x6fa882),
]

function hashInt(a: number, b: number, c: number): number {
  let h = (Math.imul(a, 374761393) + Math.imul(b, 668265263) + Math.imul(c, 1442695041)) | 0
  h = Math.imul(h ^ (h >>> 13), 1274126177) | 0
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296
}

/**
 * Append an oriented box anchored on a strictly right-handed wall tangent frame:
 *   origin = (ox, oy, oz)
 *   (tx, 0, tz) = (nz, 0, -nx) = viewer-right along wall; det([T, +Y, N]) === +1 ALWAYS
 *   (nx, 0, nz) = unit outward wall normal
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
  if (b.vertCount + faceCount * 4 > b.vertCap) return
  if (a1 <= a0 || y1 <= y0 || o1 <= o0) return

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

/** Append a sloped canopy/awning slab protruding from the wall (5 quads = 20 verts). */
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
  if (b.vertCount + 20 > b.vertCap) return
  if (a1 <= a0 || oFront <= oBack) return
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

  // Top face (+slope normal)
  pushQ(t3, t2, t1, t0, snx, sny, snz, cTop)
  // Underside (-slope normal)
  pushQ(u0, u1, u2, u3, -snx, -sny, -snz, cUnder)
  // Front lip (+N)
  pushQ(u3, u2, t2, t3, nx, 0, nz, cTop)
  // Left (-T) & Right (+T) thin sides
  pushQ(u0, u3, t3, t0, -tx, 0, -tz, cUnder)
  pushQ(u2, u1, t1, t2, tx, 0, tz, cUnder)
}

interface WindowSlotSpec {
  uFrac: number  // center within 6.0m texture unit [0..1]
  width: number  // opening width in meters
  fBot: number   // sill height fraction within floor [0..1]
  fTop: number   // lintel height fraction within floor [0..1]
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

/** Lightweight 3-face vertical bar (Front + Left + Right = 12 verts) for crisp cage rods & poles. */
function addWallBar(
  b: Builder,
  ox: number, oy: number, oz: number,
  tx: number, tz: number, nx: number, nz: number,
  a0: number, a1: number, y0: number, y1: number, o0: number, o1: number,
  c: RGB, matKind: number,
) {
  if (b.vertCount + 12 > b.vertCap || a1 <= a0 || y1 <= y0 || o1 <= o0) return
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
  if (b.vertCount + 12 > b.vertCap || a1 <= a0 || y1 <= y0 || o1 <= o0) return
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

/** Natural tapered & softly billowing 2-sided draped garment (shoulders + tapered hem, 16 verts). */
function addGarmentDrape(
  b: Builder,
  ox: number, oy: number, oz: number,
  tx: number, tz: number, nx: number, nz: number,
  aCenter: number, wTop: number, wBot: number,
  yBot: number, yTop: number, oTop: number, billow: number,
  c: RGB,
) {
  if (b.vertCount + 16 > b.vertCap || yTop <= yBot) return
  const yMid = yTop - (yTop - yBot) * 0.32
  const wMid = (wTop * 0.72 + wBot * 0.28)
  const oMid = oTop + billow * 0.45
  const oBot = oTop + billow
  const pt = (a: number, y: number, o: number): [number, number, number] => [ox + tx * a + nx * o, oy + y, oz + tz * a + nz * o]
  const push2Sided = (
    p0: [number, number, number], p1: [number, number, number],
    p2: [number, number, number], p3: [number, number, number],
    shadeTop: number, shadeBot: number,
  ) => {
    const e1x = p1[0] - p0[0], e1y = p1[1] - p0[1], e1z = p1[2] - p0[2]
    const e2x = p2[0] - p0[0], e2y = p2[1] - p0[1], e2z = p2[2] - p0[2]
    let fnx = e1y * e2z - e1z * e2y
    let fny = e1z * e2x - e1x * e2z
    let fnz = e1x * e2y - e1y * e2x
    const fl = Math.hypot(fnx, fny, fnz) || 1
    fnx /= fl; fny /= fl; fnz /= fl
    const base = b.vertCount
    const pts = [p0, p1, p2, p3]
    const shs = [shadeBot, shadeBot, shadeTop, shadeTop]
    for (let k = 0; k < 4; k++) {
      const p = pts[k], s = shs[k]
      b.pos.push(p[0], p[1], p[2]); b.nor.push(fnx, fny, fnz); b.col.push(c[0] * s, c[1] * s, c[2] * s); b.mat.push(MAT_FABRIC)
    }
    b.idx.push(base, base + 1, base + 2, base, base + 2, base + 3)
    const base2 = base + 4
    const pts2 = [p1, p0, p3, p2]
    const shs2 = [shadeBot * 0.84, shadeBot * 0.84, shadeTop * 0.84, shadeTop * 0.84]
    for (let k = 0; k < 4; k++) {
      const p = pts2[k], s = shs2[k]
      b.pos.push(p[0], p[1], p[2]); b.nor.push(-fnx, -fny, -fnz); b.col.push(c[0] * s, c[1] * s, c[2] * s); b.mat.push(MAT_FABRIC)
    }
    b.idx.push(base2, base2 + 1, base2 + 2, base2, base2 + 2, base2 + 3)
    b.vertCount += 8
  }
  const tL = pt(aCenter - wTop * 0.5, yTop, oTop)
  const tR = pt(aCenter + wTop * 0.5, yTop, oTop)
  const mL = pt(aCenter - wMid * 0.5, yMid, oMid)
  const mR = pt(aCenter + wMid * 0.5, yMid, oMid)
  const bL = pt(aCenter - wBot * 0.5, yBot, oBot)
  const bR = pt(aCenter + wBot * 0.5, yBot, oBot)
  push2Sided(mL, mR, tR, tL, 1.0, 0.94)
  push2Sided(bL, bR, mR, mL, 0.94, 0.84)
}

function addSecurityCage(
  b: Builder,
  ox: number, oy: number, oz: number,
  tx: number, tz: number, nx: number, nz: number,
  w: number, yBot: number, yTop: number,
  style: number,
  hVal: number,
) {
  const hw = w * 0.5 + 0.06
  if (style === 1) {
    // Flat wrought-iron dark grille flush near window reveal (84 verts)
    const depth = 0.16
    const bar = 0.036
    const c = hVal > 0.45 ? C_IRON_DARK : C_IRON_RUST
    addWallLedge(b, ox, oy, oz, tx, tz, nx, nz, -hw, hw, yBot, yBot + bar, 0.02, depth, c, MAT_IRON)
    addWallLedge(b, ox, oy, oz, tx, tz, nx, nz, -hw, hw, yTop - bar, yTop, 0.02, depth, c, MAT_IRON)
    addWallLedge(b, ox, oy, oz, tx, tz, nx, nz, -hw, hw, (yBot + yTop) * 0.5 - 0.018, (yBot + yTop) * 0.5 + 0.018, depth - bar, depth, c, MAT_IRON)
    const bars = 4
    for (let i = 0; i < bars; i++) {
      const a = -hw + (i / (bars - 1)) * (hw * 2)
      addWallBar(b, ox, oy, oz, tx, tz, nx, nz, a - 0.018, a + 0.018, yBot, yTop, depth - bar, depth, c, MAT_IRON)
    }
    return
  }

  // Convex Guilin brushed stainless-steel security cage protruding 40-46cm (128 verts, ultra-crisp at 5-30m)
  const depth = style === 2 ? 0.46 : 0.40
  const bar = 0.036
  const cMetal = hVal > 0.25 ? C_STAINLESS : C_STAINLESS_DARK
  const capCol = hVal < 0.34 ? C_CAP_BLUE : hVal < 0.62 ? C_CAP_GREEN : C_CAP_SILVER

  // Top sloped corrugated rain canopy over cage (20 verts)
  addSlopedSlab(b, ox, oy, oz, tx, tz, nx, nz, -hw - 0.05, hw + 0.05, yTop + 0.11, 0.09, 0.0, depth + 0.09, 0.042, capCol, C_IRON_DARK, MAT_METAL)
  // Bottom tray shelf + front top & mid horizontal stainless rails (36 verts)
  addWallLedge(b, ox, oy, oz, tx, tz, nx, nz, -hw, hw, yBot - 0.052, yBot + 0.024, 0.01, depth, cMetal, MAT_METAL)
  addWallLedge(b, ox, oy, oz, tx, tz, nx, nz, -hw, hw, yTop - 0.040, yTop, depth - bar, depth, cMetal, MAT_METAL)
  const midY = yBot + (yTop - yBot) * 0.48
  addWallLedge(b, ox, oy, oz, tx, tz, nx, nz, -hw, hw, midY - 0.018, midY + 0.018, depth - bar, depth, cMetal, MAT_METAL)
  // Front vertical stainless bars (4 crisp rods = 48 verts)
  const nBars = 4
  for (let i = 0; i < nBars; i++) {
    const a = -hw + (i / (nBars - 1)) * (hw * 2)
    addWallBar(b, ox, oy, oz, tx, tz, nx, nz, a - 0.018, a + 0.018, yBot, yTop, depth - bar, depth, cMetal, MAT_METAL)
  }
  // Left & right side return frame bars connecting cage cleanly back into wall (24 verts)
  for (const side of [-hw, hw - bar]) {
    addWallLedge(b, ox, oy, oz, tx, tz, nx, nz, side, side + bar, midY - 0.02, midY + 0.02, 0.0, depth, cMetal, MAT_METAL)
  }
}

/** Sparse, natural window planters with terracotta/stoneware pot + asymmetric multi-tuft muted foliage. */
function addPlanters(
  b: Builder,
  ox: number, oy: number, oz: number,
  tx: number, tz: number, nx: number, nz: number,
  w: number, yShelf: number, outCenter: number,
  h1: number, h2: number,
) {
  // 1 or 2 asymmetric pots (never robotic identical rows across every window!)
  const count = h1 > 0.62 ? 2 : 1
  const span = Math.min(w * 0.62, 1.15)
  for (let i = 0; i < count; i++) {
    const baseT = count === 1 ? (h2 - 0.5) * 0.65 : (i === 0 ? -0.38 : 0.32) + (h2 - 0.5) * 0.22
    const a = baseT * span
    const pw = 0.16 + ((i * 7 + Math.floor(h1 * 13)) % 3) * 0.03
    const ph = 0.14 + ((i * 5 + Math.floor(h2 * 11)) % 3) * 0.028
    const potC = POT_COLORS[(i + Math.floor(h1 * 17)) % POT_COLORS.length]
    const leafIdx = (i + Math.floor(h2 * 19)) % LEAF_COLORS.length
    const leafC = LEAF_COLORS[leafIdx]
    const leafDark = LEAF_DARK_COLORS[leafIdx]
    const o0 = Math.max(0.03, outCenter - pw * 0.42)
    const o1 = outCenter + pw * 0.42
    // Compact pot body (20 verts)
    addWallBox(b, ox, oy, oz, tx, tz, nx, nz, a - pw * 0.46, a + pw * 0.46, yShelf, yShelf + ph, o0, o1, potC, MAT_MATTE)
    // 3 staggered asymmetric small foliage tufts (organic botanical silhouette, zero solid green cube!)
    const hCore = 0.16 + ((i + Math.floor(h1 * 7)) % 3) * 0.045
    const rCore = pw * 0.62
    addWallBox(b, ox, oy, oz, tx, tz, nx, nz, a - rCore * 0.85, a + rCore * 0.95, yShelf + ph - 0.01, yShelf + ph + hCore, o0 - 0.01, o1 + 0.03, leafDark, MAT_FABRIC)
    const shiftA = (h1 > 0.5 ? 1 : -1) * pw * 0.36
    addWallBox(b, ox, oy, oz, tx, tz, nx, nz, a + shiftA - rCore * 0.65, a + shiftA + rCore * 0.65, yShelf + ph + 0.03, yShelf + ph + hCore * 1.28, o0 + 0.01, o1 + 0.05, leafC, MAT_FABRIC)
    const shiftB = -shiftA * 0.85
    addWallBox(b, ox, oy, oz, tx, tz, nx, nz, a + shiftB - rCore * 0.55, a + shiftB + rCore * 0.55, yShelf + ph - 0.02, yShelf + ph + hCore * 0.72, o0 - 0.02, o1 + 0.02, leafC, MAT_FABRIC)
  }
}

function addDryingPole(
  b: Builder,
  ox: number, oy: number, oz: number,
  tx: number, tz: number, nx: number, nz: number,
  w: number, yMount: number,
  h1: number, h2: number,
) {
  const hw = Math.min(w * 0.46, 1.05)
  const reach = 0.62
  // Two protruding stainless bracket arms + horizontal pole (36 verts)
  addWallLedge(b, ox, oy, oz, tx, tz, nx, nz, -hw - 0.022, -hw + 0.022, yMount - 0.020, yMount + 0.020, 0.0, reach, C_STAINLESS, MAT_METAL)
  addWallLedge(b, ox, oy, oz, tx, tz, nx, nz, hw - 0.022, hw + 0.022, yMount - 0.020, yMount + 0.020, 0.0, reach, C_STAINLESS, MAT_METAL)
  addWallLedge(b, ox, oy, oz, tx, tz, nx, nz, -hw - 0.12, hw + 0.12, yMount - 0.018, yMount + 0.018, reach - 0.036, reach, C_STAINLESS, MAT_METAL)

  // 1..2 naturally draped, tapered garments (shirts/towels with wind billow, no stiff rectangular slabs)
  const pieces = h1 > 0.45 ? 2 : 1
  for (let i = 0; i < pieces; i++) {
    const t = pieces === 1 ? (h2 - 0.5) * 0.55 : (i === 0 ? -0.36 : 0.34) + (h2 - 0.5) * 0.16
    const a = t * hw * 1.45
    const wTop = 0.36 + ((i * 3 + Math.floor(h2 * 10)) % 3) * 0.07
    const wBot = wTop * (0.76 + 0.14 * ((i + Math.floor(h1 * 7)) % 2))
    const ch = 0.42 + ((i * 5 + Math.floor(h1 * 10)) % 3) * 0.14
    const billow = 0.045 + 0.035 * ((i + Math.floor(h2 * 9)) % 2)
    const col = LAUNDRY_COLORS[(i * 2 + Math.floor((h1 + h2) * 19)) % LAUNDRY_COLORS.length]
    addGarmentDrape(b, ox, oy, oz, tx, tz, nx, nz, a, wTop, wBot, yMount - ch, yMount - 0.02, reach - 0.02, billow, col)
  }
}

function addBracketedAc(
  b: Builder,
  ox: number, oy: number, oz: number,
  tx: number, tz: number, nx: number, nz: number,
  aCenter: number, yBot: number,
) {
  const aw = 0.76, ah = 0.52, ad = 0.30
  // Weathered rusted dark-steel L-brackets under condenser + subtle rust streak plate on wall beneath
  for (const sa of [aCenter - aw * 0.36, aCenter + aw * 0.36]) {
    addWallBox(b, ox, oy, oz, tx, tz, nx, nz, sa - 0.022, sa + 0.022, yBot - 0.036, yBot, 0.0, ad + 0.04, C_IRON_RUST, MAT_IRON)
    addWallBox(b, ox, oy, oz, tx, tz, nx, nz, sa - 0.022, sa + 0.022, yBot - 0.30, yBot, 0.0, 0.04, C_IRON_RUST, MAT_IRON)
  }
  // Main weathered sheet-metal housing + rusted bottom drip seam
  addWallBox(b, ox, oy, oz, tx, tz, nx, nz, aCenter - aw * 0.5, aCenter + aw * 0.5, yBot + 0.04, yBot + ah, 0.04, 0.04 + ad, C_AC_BODY, MAT_METAL)
  addWallLedge(b, ox, oy, oz, tx, tz, nx, nz, aCenter - aw * 0.5, aCenter + aw * 0.5, yBot, yBot + 0.045, 0.04, 0.045 + ad, C_IRON_RUST, MAT_IRON)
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
  const hBox = 0.78
  const out0 = 0.08, out1 = 0.50
  const col = LIGHTBOX_COLORS[Math.floor(hVal * 17) % LIGHTBOX_COLORS.length]
  addWallBox(b, ox, oy, oz, tx, tz, nx, nz, aCenter - 0.04, aCenter + 0.04, yBot + 0.04, yBot + 0.08, 0.0, out0 + 0.04, C_IRON_DARK, MAT_IRON)
  addWallBox(b, ox, oy, oz, tx, tz, nx, nz, aCenter - 0.04, aCenter + 0.04, yBot + hBox - 0.08, yBot + hBox - 0.04, 0.0, out0 + 0.04, C_IRON_DARK, MAT_IRON)
  addWallBox(b, ox, oy, oz, tx, tz, nx, nz, aCenter - 0.062, aCenter + 0.062, yBot, yBot + hBox, out0, out1, C_IRON_DARK, MAT_IRON, false)
  addWallBox(b, ox, oy, oz, tx, tz, nx, nz, aCenter - 0.068, aCenter + 0.068, yBot + 0.05, yBot + hBox - 0.05, out0 + 0.04, out1 - 0.04, col, MAT_LIGHTBOX, false)
}

interface CandidateEdge {
  edgeIdx: number
  x: number; z: number; ex: number; ez: number; len: number
  dx: number; dz: number; nx: number; nz: number
  flipU: boolean
  utx: number; utz: number
  uSpan: number; uScale: number
  matchedFascias: MatchedFasciaBay[]
  bays: [number, ...number[]] | undefined
  priority: number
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

  const nearShardAc = (wx: number, wy: number, wz: number): boolean => {
    for (let i = 0; i < shardAc.length; i++) {
      const a = shardAc[i]
      if (Math.abs(a[0] - wx) < 1.35 && Math.abs(a[2] - wz) < 1.35 && Math.abs(a[1] - 0.82 - wy) < 1.45) return true
    }
    return false
  }
  // Only skip procedural 1F awning when a real kind!==0 alley awning already occupies this 1F band
  const nearShardAlleyAwning = (wx: number, wy: number, wz: number): boolean => {
    for (let i = 0; i < shardEaves.length; i++) {
      const e = shardEaves[i]
      if (e[7] === 0) continue
      const mx = (e[0] + e[2]) * 0.5, mz = (e[1] + e[3]) * 0.5
      const halfL = Math.hypot(e[2] - e[0], e[3] - e[1]) * 0.5 + 0.65
      if (Math.abs(mx - wx) < halfL && Math.abs(mz - wz) < halfL && Math.abs(e[4] - wy) < 1.65) return true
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

  const b: Builder = { pos: [], nor: [], col: [], mat: [], idx: [], vertCount: 0, vertCap: MAX_TILE_VERTS }
  const count = positions.length / 3
  const hidden = legacyHiddenParts(tileX, tileZ, index => parts[index]?.[5])

  // Pre-count active city-upgrade buildings in this tile so every building gets a fair guaranteed budget
  // and dense downtown tiles (70-80 buildings) never starve late buildings or hit MAX_TILE_VERTS.
  let activeUpgradedCount = 0
  for (let pi = 0; pi < parts.length; pi++) {
    const p = parts[pi]
    const av = p[3] >= 5 && p[3] <= 7
    if (!hidden.has(pi) && !av && !p[10] && !p[9] && getBuildingOverride(tileX, tileZ, pi)) {
      activeUpgradedCount++
    }
  }
  const perBldgBudget = Math.max(680, Math.min(MAX_BLDG_VERTS, Math.floor((MAX_TILE_VERTS * 0.94) / Math.max(1, activeUpgradedCount))))
  const tailReserveUnit = Math.min(perBldgBudget, Math.floor((MAX_TILE_VERTS * 0.94) / Math.max(1, activeUpgradedCount)))
  let remainingUpgraded = activeUpgradedCount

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
    const upper = ov ? ov.u : 0
    const shopStyle = ov ? ov.s : -1
    const slots = UPPER_SLOTS[upper] ?? UPPER_SLOTS[0]

    // First pass: advance cursor across ALL loops identically to buildingGeometry and collect outer-ring street edges
    const edges: CandidateEdge[] = []
    for (let li = 0; li < loops.length; li++) {
      const loop = loops[li]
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

        // Only emit 3D modular relief for city-upgrade buildings (ov !== undefined) on their outer perimeter loop.
        // Skipping ov === undefined eliminates misaligned 6.0m slots on legacy/glass-curtain/special buildings
        // and reserves tile vertex budget for street-visible residential & commercial facades.
        if (li !== 0 || !ov || isHidden || aviation || walkPlane || raised || len < 2.6) continue
        const isEdgeClipped = (x === ex && (x === 0 || x === 256)) || (z === ez && (z === 0 || z === 256))
        if (isEdgeClipped) continue

        const rnx = normals[at] / 127
        const rnz = normals[at + 2] / 127
        const nLen = Math.hypot(rnx, rnz)
        if (nLen < 0.5) continue
        const nx = rnx / nLen
        const nz = rnz / nLen
        const dx = (ex - x) / len
        const dz = (ez - z) / len
        // Unconditional right-handed frame: T = Up x N = (nz, 0, -nx), det([T, +Y, N]) === +1 ALWAYS!
        const cross = (ex - x) * nz - (ez - z) * nx
        const flipU = cross < 0
        const utx = nz
        const utz = -nx
        const uSpan = edgeFacadeSpan(len, upper)
        const uScale = uSpan / len
        const bays = hasShop ? ov.g?.find(([edge]) => edge === i) : undefined
        const matchedFascias = hasShop && shardFascias.length
          ? matchEdgeFascias(x, z, ex, ez, len, nx, nz, tileX, tileZ, baseY, level, shardFascias)
          : []
        const priority = (matchedFascias.length > 0 ? 1000 : 0) + (bays ? 400 : 0) + len
        edges.push({
          edgeIdx: i, x, z, ex, ez, len, dx, dz, nx, nz,
          flipU, utx, utz, uSpan, uScale, matchedFascias, bays, priority,
        })
      }
    }

    if (!isHidden && !aviation && !walkPlane && !raised && ov && remainingUpgraded > 0) remainingUpgraded--
    if (!ov || !edges.length || b.vertCount >= MAX_TILE_VERTS) continue

    // Prioritize street-facing / fascia-bearing primary facades first and weight budget by street frontage
    // so large multi-street blocks (like 04_alley with 74m of fascia frontage) get enough budget for 1F + 2F cages!
    edges.sort((a, c) => c.priority - a.priority)
    let streetEdgeCount = 0
    let streetTotalLen = 0
    for (let k = 0; k < edges.length; k++) {
      if (edges[k].matchedFascias.length > 0 || edges[k].bays) {
        streetEdgeCount++
        streetTotalLen += edges[k].len
      }
    }
    const primaryCount = streetEdgeCount > 0 ? streetEdgeCount : Math.min(2, edges.length)
    let primaryTotalLen = 0
    for (let k = 0; k < primaryCount; k++) primaryTotalLen += edges[k].len
    const sizeBoost = streetTotalLen > 50 ? 2.10 : streetTotalLen > 30 ? 1.45 : 1.0
    const boostedBudget = Math.min(MAX_BLDG_VERTS, Math.floor(perBldgBudget * sizeBoost))
    const availAfterReserve = MAX_TILE_VERTS - b.vertCount - remainingUpgraded * tailReserveUnit
    const thisBldgBudget = Math.min(boostedBudget, Math.max(tailReserveUnit, availAfterReserve))
    const bldgStartVerts = b.vertCount
    const bldgVertCap = Math.min(MAX_TILE_VERTS, bldgStartVerts + thisBldgBudget)
    const primaryPool = Math.floor(thisBldgBudget * 0.88)
    const secondaryShare = Math.max(120, Math.floor((thisBldgBudget * 0.12) / Math.max(1, edges.length - primaryCount)))

    for (let ei = 0; ei < edges.length; ei++) {
      if (b.vertCount >= bldgVertCap) break
      const e = edges[ei]
      const { edgeIdx: i, x, z, len, dx, dz, nx, nz, flipU, utx, utz, uSpan, uScale, matchedFascias, bays } = e
      const isPrimary = ei < primaryCount
      const edgeBudget = isPrimary
        ? Math.max(420, Math.floor(primaryPool * (len / Math.max(1, primaryTotalLen))))
        : secondaryShare
      b.vertCap = Math.min(bldgVertCap, b.vertCount + edgeBudget)

      const slopeBands: (StorefrontBand | null)[] | null = bays
        ? bays.slice(1).map(dm => (dm === NO_SHOP ? null : storefrontBand(dm / 10, ov.h)))
        : null
      const slopeStorey = floorLine(2, ov.h) - floorLine(1, ov.h)
      const slopeSplit = slopeBands
        ? Math.min(ov.h, Math.max(floorLine(1, ov.h), ...slopeBands.map(sb => sb?.floorLine ?? -Infinity)) + slopeStorey)
        : 0

      // Map a shader U coordinate in [0..uSpan] to metric distance sAlong along edge (x,z)->(ex,ez)
      const uToAlong = (uVal: number): number => (flipU ? (uSpan - uVal) / uScale : uVal / uScale)

      // --- B-FIRST) Ground-floor shopfront modular details aligned 1:1 to real shard.fascias (inset >= 0.20m from corners!) ---
      if (hasShop && len >= 2.6 && uSpan >= 2.8) {
        const emitShopBay = (
          bay0: number,
          bay1: number,
          safe0: number,
          safe1: number,
          bayIndex: number,
          explicitFasciaBot: number | null,
        ) => {
          const sMid = (bay0 + bay1) * 0.5
          let streetY = baseY
          let shopTopY = baseY + floorLine(1, ov.h)
          let fasciaBot = explicitFasciaBot ?? (shopTopY - 0.42)
          if (slopeBands) {
            const bayIdx = Math.min(slopeBands.length - 1, Math.max(0, Math.floor((sMid / len) * slopeBands.length)))
            const band = slopeBands[bayIdx]
            if (!band) return
            streetY = baseY + band.street
            shopTopY = baseY + band.shopTop
            fasciaBot = explicitFasciaBot ?? (baseY + band.fasciaBottom)
          }
          if (shopTopY - streetY < 2.3) return

          // Match exact painted door opening within [bay0..bay1] (even index: [24/256..240/256], odd: [16/256..232/256] viewer-L->R)
          const fL = (bayIndex & 1) === 0 ? 24 / 256 : 16 / 256
          const fR = (bayIndex & 1) === 0 ? 240 / 256 : 232 / 256
          const bSpan = bay1 - bay0
          const rawDoor0 = flipU ? (bay1 - bSpan * fR) : (bay0 + bSpan * fL)
          const rawDoor1 = flipU ? (bay1 - bSpan * fL) : (bay0 + bSpan * fR)
          const door0 = Math.max(safe0, rawDoor0)
          const door1 = Math.min(safe1, rawDoor1)
          if (door1 - door0 < 1.15) return

          const dMid = (door0 + door1) * 0.5
          const hw = (door1 - door0) * 0.5
          const ox = x + dx * dMid
          const oz = z + dz * dMid
          const wx = tileX + ox, wz = tileZ + oz
          const sh1 = hashInt(seed, bayIndex * 29 + i * 7, 901)
          const sh2 = hashInt(seed, bayIndex * 41 + i * 11, 907)

          const paintedHeader = streetY + (shopTopY - streetY) * 0.742
          const clearTop = explicitFasciaBot !== null
            ? Math.min(explicitFasciaBot - 0.06, maxFasciaClearY(wx, wz, streetY, explicitFasciaBot - 0.06))
            : maxFasciaClearY(wx, wz, streetY, fasciaBot - 0.04)
          if (clearTop - streetY < 2.08) return

          const boxTop = Math.min(paintedHeader + 0.22, clearTop)
          const boxBot = Math.max(streetY + 2.00, boxTop - 0.20)

          // 1. Lightweight 3D Roller shutter hood box & pier-aligned vertical steel U-tracks (36 verts/shop, hugs piers!)
          if (shopStyle === 1 || shopStyle === 3 || (shopStyle === 0 && sh1 < 0.38)) {
            addWallLedge(b, ox, 0, oz, utx, utz, nx, nz, -hw - 0.02, hw + 0.02, boxBot, boxTop, 0.0, 0.23, C_SHUTTER_BOX, MAT_METAL)
            addWallBar(b, ox, 0, oz, utx, utz, nx, nz, -hw - 0.04, -hw + 0.02, streetY + 0.02, boxBot, 0.0, 0.08, C_SHUTTER_TRACK, MAT_IRON)
            addWallBar(b, ox, 0, oz, utx, utz, nx, nz, hw - 0.02, hw + 0.04, streetY + 0.02, boxBot, 0.0, 0.08, C_SHUTTER_TRACK, MAT_IRON)
          }

          // 2. ONE single-color sloped shop awning per fascia strictly inset >= AWNING_CORNER_INSET (0.52m) from outer wall corners!
          const awnTop = Math.min(boxBot + 0.02, clearTop - 0.04)
          if (sh2 < 0.56 && awnTop - streetY >= 2.18 && !nearShardAlleyAwning(wx, awnTop, wz)) {
            const awn0 = Math.max(AWNING_CORNER_INSET, door0 - 0.02)
            const awn1 = Math.min(len - AWNING_CORNER_INSET, door1 + 0.02)
            if (awn1 - awn0 >= 1.2) {
              const aOff0 = flipU ? (dMid - awn1) : (awn0 - dMid)
              const aOff1 = flipU ? (dMid - awn0) : (awn1 - dMid)
              const awnCol = AWNING_COLORS[Math.floor(sh1 * 23) % AWNING_COLORS.length]
              const underCol: RGB = [awnCol[0] * 0.60, awnCol[1] * 0.60, awnCol[2] * 0.60]
              const reach = 0.68 + (sh1 * 0.12)
              addSlopedSlab(b, ox, 0, oz, utx, utz, nx, nz, aOff0, aOff1, awnTop, 0.23, 0.0, reach, 0.046, awnCol, underCol, MAT_FABRIC)
              for (const sa of [aOff0 + 0.08, aOff1 - 0.08]) {
                addWallLedge(b, ox, 0, oz, utx, utz, nx, nz, sa - 0.02, sa + 0.02, awnTop - 0.25, awnTop - 0.20, 0.0, reach * 0.72, C_IRON_DARK, MAT_IRON)
              }
            }
          }

          // 3. Compact protruding glowing shop lightbox mounted cleanly on masonry pier between shops
          if ((bayIndex === 0 || bayIndex === 2) && sh1 > 0.54 && !nearShardAlleyAwning(wx, clearTop, wz)) {
            const pierS = flipU ? (bay0 + 0.06) : (bay1 - 0.06)
            const lbY = Math.max(streetY + 1.88, clearTop - 0.82)
            if (pierS > 0.40 && pierS < len - 0.40 && lbY + 0.78 <= clearTop + 0.02) {
              const pierA = flipU ? (dMid - pierS) : (pierS - dMid)
              addShopLightbox(b, ox, 0, oz, utx, utz, nx, nz, pierA, lbY, sh2)
            }
          }
        }

        if (matchedFascias.length > 0) {
          for (const mb of matchedFascias) {
            if (b.vertCount >= b.vertCap) break
            emitShopBay(mb.bay0, mb.bay1, mb.safe0, mb.safe1, mb.index, mb.fasciaBot)
          }
        } else {
          const nBays = Math.max(1, Math.round(uSpan / 3.0))
          for (let bi = 0; bi < nBays; bi++) {
            if (b.vertCount >= b.vertCap) break
            const u0 = bi * 3.0, u1 = Math.min(uSpan, (bi + 1) * 3.0)
            const sA = uToAlong(u0), sB = uToAlong(u1)
            const b0 = Math.min(sA, sB), b1 = Math.max(sA, sB)
            emitShopBay(b0, b1, Math.max(SHOP_CORNER_INSET, b0), Math.min(len - SHOP_CORNER_INSET, b1), bi, null)
          }
        }
      }

      // --- A) Upper-storey modular window/balcony details in FLOOR-MAJOR order (2F & 3F street level first!) ---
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
        if (!slopeBands) {
          for (let fl = 1; fl < floors; fl++) {
            const y0 = baseY + floorLine(fl, ov.h)
            const y1 = baseY + floorLine(fl + 1, ov.h)
            if (y1 > level + 0.15) break
            rows.push({ fl, y0, y1, compressed2F: fl === 1 })
          }
          return rows
        }
        const bayIdx = Math.min(slopeBands.length - 1, Math.max(0, Math.floor((sAlong / len) * slopeBands.length)))
        const band = slopeBands[bayIdx]
        if (band) {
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
          for (let fl = 1; fl < floors; fl++) {
            const y0 = baseY + floorLine(fl, ov.h)
            const y1 = baseY + floorLine(fl + 1, ov.h)
            if (y1 > level + 0.15) break
            rows.push({ fl, y0, y1, compressed2F: false })
          }
        }
        return rows
      }

      if (upper !== 4 && floors >= 2 && uSpan >= 2.0 && b.vertCount < b.vertCap) {
        const bayW = 6.0
        const unitEnd = Math.floor((uSpan - 0.01) / bayW)
        // Collect candidate window columns once, then emit floor-by-floor so 2F/3F across the full width never starve!
        const winCols: { unit: number; si: number; slot: WindowSlotSpec; sAlong: number; winW: number; ox: number; oz: number; rows: FloorRow[] }[] = []
        let maxRowIdx = 0
        for (let unit = 0; unit <= unitEnd; unit++) {
          for (let si = 0; si < slots.length; si++) {
            const slot = slots[si]
            const uCenter = (unit + slot.uFrac) * bayW
            if (uCenter < 0.05 || uCenter > uSpan - 0.05) continue
            const sAlong = uToAlong(uCenter)
            const winW = slot.width / uScale
            const halfNeed = winW * 0.5 + 0.16
            if (sAlong < halfNeed || sAlong > len - halfNeed) continue
            const rows = getFloorRowsAt(sAlong)
            if (!rows.length) continue
            if (rows.length > maxRowIdx) maxRowIdx = rows.length
            winCols.push({ unit, si, slot, sAlong, winW, ox: x + dx * sAlong, oz: z + dz * sAlong, rows })
          }
        }

        for (let ri = 0; ri < maxRowIdx; ri++) {
          if (b.vertCount >= b.vertCap) break
          for (let ci = 0; ci < winCols.length; ci++) {
            if (b.vertCount >= b.vertCap) break
            const colSpec = winCols[ci]
            const row = colSpec.rows[ri]
            if (!row) continue
            const { unit, si, slot, sAlong, winW, ox, oz } = colSpec
            const { fl, y0: fy0, y1: fy1, compressed2F } = row
            const fSpan = fy1 - fy0
            const h1 = hashInt(seed, fl * 31 + unit * 7 + si, i * 13 + 1)
            const h2 = hashInt(seed, fl * 53 + unit * 11 + si, i * 17 + 2)
            const h3 = hashInt(seed, fl * 71 + unit * 19 + si, i * 23 + 3)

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
              if (upper === 0 && h1 < 0.32) {
                addDryingPole(b, ox, 0, oz, utx, utz, nx, nz, winW * 0.82, yTop + 0.16, h2, h3)
              }
              if (h2 < 0.28) {
                addPlanters(b, ox, 0, oz, utx, utz, nx, nz, winW * 0.80, yTop + 0.02, 0.14, h1, h3)
              }
              continue
            }

            // 1. Projecting 3D window sill aligned flush under painted window bottom
            const sillCol = upper === 5 ? C_SILL_STONE : upper === 7 ? C_SILL_WARM : C_SILL_CONCRETE
            const sillW = winW * 0.5 + 0.08
            addWallLedge(b, ox, 0, oz, utx, utz, nx, nz, -sillW, sillW, yBot - 0.085, yBot + 0.01, 0.0, 0.16, sillCol, MAT_MATTE)

            // Lintel hood on old town / traditional Guilin / washstone buildings
            if ((upper === 2 || upper === 5 || upper === 6) && h1 < 0.72) {
              const hoodCol = upper === 5 ? C_WOOD_DARK : sillCol
              addWallLedge(b, ox, 0, oz, utx, utz, nx, nz, -sillW - 0.02, sillW + 0.02, yTop + 0.01, yTop + 0.10, 0.0, 0.17, hoodCol, MAT_MATTE)
            }

            // 2. Security window cages strictly wrapping [yBot..yTop] on street-visible floors 2F-4F
            const cageProb = fl > 3 ? 0.30 : (upper === 0 ? 0.72 : upper === 1 ? 0.76 : upper === 2 ? 0.82 : upper === 3 ? 0.68 : upper === 6 ? 0.42 : 0.0)
            const hasCage = b.vertCount + 132 <= b.vertCap && h1 < cageProb
            if (hasCage) {
              const cageStyle = upper === 6 ? 1 : h2 < 0.58 ? 0 : h2 < 0.84 ? 2 : 1
              addSecurityCage(b, ox, 0, oz, utx, utz, nx, nz, winW, yBot, yTop, cageStyle, h3)
              if (cageStyle !== 1 && h3 < 0.28) {
                addPlanters(b, ox, 0, oz, utx, utz, nx, nz, winW * 0.76, yBot + 0.03, 0.24, h2, h1)
              }
              if ((upper === 0 || upper === 1 || upper === 2) && h2 > 0.74 && fl <= 4) {
                addDryingPole(b, ox, 0, oz, utx, utz, nx, nz, winW * 0.82, yTop - 0.04, h3, h1)
              }
            } else if ((upper === 0 || upper === 1 || upper === 2 || upper === 5 || upper === 7) && h2 < 0.22) {
              addPlanters(b, ox, 0, oz, utx, utz, nx, nz, winW * 0.70, yBot + 0.01, 0.10, h1, h3)
            }

            // 3. Supplemental bracketed AC unit on solid masonry pier (clear of balconies & shard ACs)
            if ((upper === 0 || upper === 1 || upper === 2 || upper === 3) && h3 > 0.42 && (fl >= 2 || (!hasShop && fl >= 1))) {
              const acSide = upper === 0 ? -1 : (h1 > 0.5 ? 1 : -1)
              const acOffset = acSide * (winW * 0.5 + 0.46)
              const acS = sAlong + (flipU ? -acOffset : acOffset)
              if (acS > 0.58 && acS < len - 0.58) {
                const acX = x + dx * acS
                const acZ = z + dz * acS
                const acY = yBot - 0.62
                if (!nearShardAc(tileX + acX, acY, tileZ + acZ)) {
                  addBracketedAc(b, ox, 0, oz, utx, utz, nx, nz, acOffset, acY)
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
