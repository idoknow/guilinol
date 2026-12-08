import * as T from 'three'
import {VEHICLE_MAT as M} from '../look/vehicle-material'
import {TriSoup, type V3} from './vehicle-parts'

// IDOK-1042 踏板电摩前护板放样轮廓（车身坐标，车头朝 −Z）。车模放样、内嵌灯组 / 日行灯 / 转向灯贴片、
// 改装天使眼灯框和动态灯组共用同一份截面数据，所以所有灯件都贴在护板曲面上。共八套轮廓：
// - wide 宽盾大踏板（通勤 / 载货 / 外卖）、fairing 加宽巡航大整流罩；
// - turtle 圆润大弧面龟壳（居中大圆灯 halo）、pebble 鹅卵石圆润小盾（居中宽圆角胶囊灯，halo 的 sx 给出宽高比）；
// - mecha 多折面锐角机甲脸（低折角，切面分明）、slab 极简垂直平直前脸（居中光环灯 halo）；
// - beak 前伸尖锐鹰嘴俯冲前罩、dart 窄体低矮鸟嘴战斗前罩。
// 所有轮廓的底排都沉进踏板（踏板面 y = 0.236），y = 0.4 一排不超过 z = −0.48（给前轮转向留空），
// 顶排伸进龙头罩底面（龙头罩底 y ≈ 1.055、前缘 z ≈ −0.5）充当颈部护罩，无缝无 V 口。
// 护板是有体积的壳：外板两侧向后回折成 12–16 cm 的包颊侧墙（cheek）接到护膝内板边缘，斜看不露薄片；
// 灯片、转向灯、格栅等贴片可带侧墙（depth），沿法线外推成有厚度的实体，不与护板共面闪烁。
// 龙头罩截面（COWL_SECTIONS，转向关节）也放在这里：它的底面吞住每套护板的顶排。

/** One shield row: height y, front-centre z, half width, inner knee-pocket depth. */
export type ShieldRow = readonly [number, number, number, number]
type Pair = readonly [number, number]
type Band = {readonly y0: number; readonly y1: number; readonly u0: number; readonly u1: number}

/** Recessed lamp layout on a shield (|u| ranges are symmetric). */
export interface ShieldLampSpec {
  readonly housing: {readonly y0: number; readonly y1: number; readonly u: number}
  readonly lens: Band
  readonly brow: Band
  readonly turn: Band
}

export interface ShieldProfile {
  readonly rows: readonly ShieldRow[]
  /** Lateral samples (u = −1 left edge … 1 right edge); the skin is planar between neighbouring samples. */
  readonly us: readonly number[]
  /** Corner set-back (m) at |u| = 1 and its exponent: 1 reads as a chiselled V, 2–3 as a round or flat face. */
  readonly sweep: number
  readonly exp: number
  /** Normal smoothing crease (degrees): low keeps mecha facets crisp, high keeps a turtle shell soft. */
  readonly crease: number
  /** Depth (m) of the side returns folding back from the outer edge to the knee guard. */
  readonly cheek: number
  readonly lamp: ShieldLampSpec
  /** Round / oval lamp centred on the shield: height, radius, x stretch, how far its face stands proud. */
  readonly halo?: {readonly y: number; readonly r: number; readonly sx: number; readonly proud: number}
}

export type ShieldKey = 'wide' | 'fairing' | 'turtle' | 'pebble' | 'mecha' | 'slab' | 'beak' | 'dart'

/**
 * Flat profile data: sweep, exp, crease, uA, uB (lateral samples −1, −uA, −uB, 0, uB, uA, 1; uB = 0 drops the
 * pair), halo y, r, sx, proud (y = 0: no halo), housing y0, y1, u, lens y0, y1, u0, u1, brow y0, y1, u0, u1,
 * turn y0, y1, u0, u1, then the rows bottom to top (y, front-centre z, half width, pocket depth).
 */
const RAW: Readonly<Record<ShieldKey, readonly number[]>> = {
  wide: [
    0.13, 1.6, 48, 0.5, 0, 0, 0, 0, 0, 0.655, 0.758, 0.64, 0.68, 0.724, 0.1, 0.5, 0.734, 0.746, 0.06, 0.6, 0.868, 0.892,
    0.66, 0.94, 0.215, -0.4, 0.13, 0.065, 0.4, -0.47, 0.16, 0.085, 0.6, -0.58, 0.215, 0.16, 0.8, -0.585, 0.23, 0.16,
    0.98, -0.52, 0.2, 0.14, 1.07, -0.472, 0.188, 0.09,
  ],
  fairing: [
    0.18, 1.6, 46, 0.68, 0.34, 0, 0, 0, 0, 0.66, 0.763, 0.66, 0.685, 0.729, 0.1, 0.58, 0.739, 0.751, 0.06, 0.66, 0.9,
    0.924, 0.68, 0.94, 0.215, -0.4, 0.14, 0.065, 0.4, -0.475, 0.18, 0.09, 0.6, -0.6, 0.262, 0.17, 0.8, -0.615, 0.285,
    0.17, 0.98, -0.55, 0.25, 0.15, 1.07, -0.474, 0.205, 0.09,
  ],
  turtle: [
    0.17, 2, 64, 0.68, 0.34, 0.85, 0.088, 1, 0.05, 0.62, 0.723, 0.6, 0.645, 0.689, 0.1, 0.46, 0.699, 0.711, 0.06, 0.56,
    0.7, 0.724, 0.66, 0.94, 0.215, -0.405, 0.15, 0.07, 0.4, -0.478, 0.2, 0.1, 0.58, -0.6, 0.255, 0.17, 0.76, -0.622,
    0.262, 0.18, 0.92, -0.572, 0.228, 0.15, 1.02, -0.51, 0.19, 0.1, 1.07, -0.474, 0.16, 0.07,
  ],
  pebble: [
    0.15, 2.2, 64, 0.68, 0.34, 0.86, 0.065, 1.55, 0.03, 0.6, 0.703, 0.6, 0.625, 0.669, 0.1, 0.46, 0.679, 0.691, 0.06,
    0.56, 0.74, 0.764, 0.66, 0.94, 0.215, -0.4, 0.13, 0.065, 0.4, -0.476, 0.17, 0.09, 0.6, -0.575, 0.21, 0.16, 0.8,
    -0.585, 0.218, 0.16, 0.96, -0.532, 0.19, 0.13, 1.07, -0.474, 0.17, 0.08,
  ],
  mecha: [
    0.2, 1, 18, 0.6, 0.25, 0, 0, 0, 0, 0.655, 0.75, 0.62, 0.676, 0.722, 0.08, 0.52, 0.79, 0.804, 0.02, 0.56, 0.9, 0.922,
    0.64, 0.9, 0.215, -0.4, 0.13, 0.065, 0.4, -0.478, 0.17, 0.09, 0.62, -0.62, 0.23, 0.17, 0.78, -0.6, 0.235, 0.16,
    0.96, -0.52, 0.2, 0.13, 1.07, -0.474, 0.18, 0.08,
  ],
  slab: [
    0.06, 3, 30, 0.8, 0.4, 0.78, 0.13, 1, 0.024, 0.6, 0.703, 0.6, 0.625, 0.669, 0.1, 0.46, 0.679, 0.691, 0.06, 0.56,
    0.94, 0.964, 0.66, 0.94, 0.215, -0.42, 0.13, 0.07, 0.42, -0.48, 0.17, 0.1, 0.6, -0.598, 0.205, 0.16, 0.8, -0.604,
    0.21, 0.16, 0.96, -0.585, 0.2, 0.14, 1.07, -0.474, 0.175, 0.08,
  ],
  beak: [
    0.24, 1.5, 34, 0.68, 0.34, 0, 0, 0, 0, 0.8, 0.915, 0.72, 0.83, 0.88, 0.16, 0.62, 0.62, 0.64, 0.04, 0.5, 0.7, 0.722,
    0.7, 0.95, 0.215, -0.4, 0.13, 0.065, 0.4, -0.476, 0.165, 0.09, 0.6, -0.63, 0.215, 0.17, 0.76, -0.685, 0.225, 0.2,
    0.9, -0.6, 0.2, 0.15, 0.98, -0.54, 0.19, 0.12, 1.07, -0.474, 0.17, 0.08,
  ],
  dart: [
    0.2, 1.2, 30, 0.68, 0.34, 0, 0, 0, 0, 0.565, 0.665, 0.7, 0.59, 0.64, 0.14, 0.56, 0.672, 0.684, 0.1, 0.66, 0.86,
    0.882, 0.62, 0.92, 0.215, -0.4, 0.115, 0.06, 0.4, -0.478, 0.145, 0.085, 0.6, -0.625, 0.18, 0.15, 0.8, -0.59, 0.19,
    0.15, 0.96, -0.52, 0.17, 0.12, 1.07, -0.474, 0.16, 0.08,
  ],
}

/** Side return depth per profile: the flat slab is a deep box, the narrow dart a shallow one. */
const CHEEK: Readonly<Record<ShieldKey, number>> = {
  wide: 0.13,
  fairing: 0.15,
  turtle: 0.15,
  pebble: 0.13,
  mecha: 0.14,
  slab: 0.16,
  beak: 0.14,
  dart: 0.12,
}

function decode(n: readonly number[], cheek: number): ShieldProfile {
  const band = (i: number): Band => ({y0: n[i], y1: n[i + 1], u0: n[i + 2], u1: n[i + 3]})
  const rows: ShieldRow[] = []
  for (let i = 24; i < n.length; i += 4) rows.push([n[i], n[i + 1], n[i + 2], n[i + 3]])
  return {
    rows,
    us: n[4] ? [-1, -n[3], -n[4], 0, n[4], n[3], 1] : [-1, -n[3], 0, n[3], 1],
    sweep: n[0],
    exp: n[1],
    crease: n[2],
    cheek,
    lamp: {housing: {y0: n[9], y1: n[10], u: n[11]}, lens: band(12), brow: band(16), turn: band(20)},
    halo: n[5] ? {y: n[5], r: n[6], sx: n[7], proud: n[8]} : undefined,
  }
}

export const SHIELD_PROFILES = Object.fromEntries(
  Object.entries(RAW).map(([key, n]) => [key, decode(n, CHEEK[key as ShieldKey])]),
) as Readonly<Record<ShieldKey, ShieldProfile>>

export type CowlKey = 'cowl' | 'big' | 'square' | 'shell' | 'sport'

/**
 * Head cowl loft sections (z, bottom y, top y, half width), nose to rear, for the steering joint. The nose
 * continues the shield's face line, the base swallows every shield's top row (y = 1.07) and the last two
 * sections form the dash slope facing the rider (the instrument is set flush into it).
 */
export const COWL_SECTIONS: Readonly<Record<CowlKey, readonly number[]>> = {
  cowl: [
    -0.5, 1.07, 1.12, 0.1, -0.47, 1.056, 1.165, 0.19, -0.4, 1.054, 1.185, 0.21, -0.35, 1.056, 1.18, 0.208, -0.27, 1.066,
    1.1, 0.172,
  ],
  big: [
    -0.525, 1.07, 1.13, 0.12, -0.48, 1.055, 1.19, 0.225, -0.4, 1.05, 1.21, 0.245, -0.33, 1.055, 1.2, 0.24, -0.25, 1.066,
    1.1, 0.205,
  ],
  square: [-0.49, 1.06, 1.15, 0.16, -0.46, 1.055, 1.172, 0.19, -0.37, 1.055, 1.172, 0.19, -0.27, 1.07, 1.1, 0.165],
  shell: [
    -0.5, 1.07, 1.13, 0.11, -0.46, 1.055, 1.18, 0.19, -0.38, 1.05, 1.2, 0.205, -0.33, 1.055, 1.19, 0.2, -0.26, 1.07,
    1.105, 0.16,
  ],
  sport: [
    -0.525, 1.075, 1.1, 0.04, -0.47, 1.06, 1.14, 0.15, -0.4, 1.055, 1.16, 0.18, -0.33, 1.06, 1.15, 0.18, -0.24, 1.066,
    1.095, 0.17,
  ],
}

const WIDE = SHIELD_PROFILES.wide
/** Default wide-shield data (kept for the dynamic rig's lamp clusters and older callers). */
export const SHIELD_ROWS: readonly ShieldRow[] = WIDE.rows
export const SHIELD_US: readonly number[] = WIDE.us
export const SHIELD_LAMP = WIDE.lamp

export function shieldOuter(row: ShieldRow, u: number, p = WIDE): V3 {
  return [u * row[2], row[0], row[1] + p.sweep * Math.abs(u) ** p.exp]
}

/** Cheek depth at height y: full over the knee rows, tapering where the shield sinks into board and cowl. */
function cheekAt(y: number, p: ShieldProfile) {
  return p.cheek * Math.max(0.18, Math.min(1, (y - 0.215) / 0.2, (1.1 - y) / 0.13))
}

/**
 * Matte inner knee guard: slightly narrower, pushed back by the row's pocket depth (deepest in the middle) and,
 * towards the edges, by the cheek depth, so the side returns close the shell into a solid volume.
 */
export function shieldInner(row: ShieldRow, u: number, p = WIDE): V3 {
  const o = shieldOuter(row, u, p)
  return [o[0] * 0.95, o[1], o[2] + row[3] * (1 - u * u) + cheekAt(row[0], p) * u ** 4]
}

/** z of the inner knee guard at height y on the centre line (front-centre z plus pocket depth). */
export function shieldInnerZ(p: ShieldProfile, y: number) {
  let r = 0
  while (r < p.rows.length - 2 && y > p.rows[r + 1][0]) r++
  const [a, b] = [p.rows[r], p.rows[r + 1]]
  return a[1] + a[3] + ((b[1] + b[3] - a[1] - a[3]) * (y - a[0])) / (b[0] - a[0])
}

const lerp = (p: V3, q: V3, k: number): V3 => [
  p[0] + (q[0] - p[0]) * k,
  p[1] + (q[1] - p[1]) * k,
  p[2] + (q[2] - p[2]) * k,
]

/** Point on the faceted outer skin at height y and lateral u, pushed `off` metres out along the facet normal. */
export function shieldPoint(y: number, u: number, off = 0, p = WIDE): V3 {
  const rows = p.rows
  const us = p.us
  let r = 0
  while (r < rows.length - 2 && y > rows[r + 1][0]) r++
  let i = 0
  while (i < us.length - 2 && u > us[i + 1]) i++
  const A = rows[r]
  const B = rows[r + 1]
  const t = (y - A[0]) / (B[0] - A[0])
  const s = (u - us[i]) / (us[i + 1] - us[i])
  const a = lerp(shieldOuter(A, us[i], p), shieldOuter(B, us[i], p), t)
  const b = lerp(shieldOuter(A, us[i + 1], p), shieldOuter(B, us[i + 1], p), t)
  const q = lerp(a, b, s)
  if (!off) return q
  const pA = lerp(shieldOuter(A, us[i], p), shieldOuter(A, us[i + 1], p), s)
  const pB = lerp(shieldOuter(B, us[i], p), shieldOuter(B, us[i + 1], p), s)
  const n = new T.Vector3(b[0] - a[0], b[1] - a[1], b[2] - a[2]).cross(
    new T.Vector3(pB[0] - pA[0], pB[1] - pA[1], pB[2] - pA[2]),
  )
  if (n.z > 0) n.negate()
  n.normalize()
  return [q[0] + n.x * off, q[1] + n.y * off, q[2] + n.z * off]
}

const zAxis = new T.Vector3(0, 0, 1)
const turn = new T.Quaternion()

/** Unit outward (forward) normal of the skin at (y, u); at u = 0 the two centre facets are averaged. */
export function shieldNormal(y: number, u: number, p = WIDE): T.Vector3 {
  const n = new T.Vector3()
  for (const du of u === 0 ? [-1e-3, 1e-3] : [0]) {
    const a = shieldPoint(y, u + du, 0, p)
    const b = shieldPoint(y, u + du, 1, p)
    n.add(new T.Vector3(b[0] - a[0], b[1] - a[1], b[2] - a[2]))
  }
  return n.normalize()
}

/**
 * Places a part modelled facing +Z (its outward side: lenses, bezels, rings) on the skin at (y, u), turned to
 * the local normal and pushed `off` metres out. Mutates and returns `g`.
 */
export function shieldPlace(g: T.BufferGeometry, y: number, u: number, off: number, p = WIDE) {
  const n = shieldNormal(y, u, p)
  const c = shieldPoint(y, u, 0, p)
  g.applyQuaternion(turn.setFromUnitVectors(zAxis, n))
  return g.translate(c[0] + n.x * off, c[1] + n.y * off, c[2] + n.z * off)
}

/**
 * Solid rounded-capsule pod (half width w, half height h, corner radius 0.8 h) centred on the skin at height y,
 * spanning z0..z1 metres off the skin along its normal (pebble lamp bezel, bowl, lens and LED bar).
 */
export function shieldCapsule(w: number, h: number, z0: number, z1: number, y: number, p = WIDE) {
  const c = Math.min(h * 0.8, w)
  const s = new T.Shape()
  for (let a = 0; a < 4; a++) {
    const [x, yy] = [a % 3 ? c - w : w - c, a < 2 ? h - c : c - h]
    s.absarc(x, yy, c, (a * Math.PI) / 2, ((a + 1) * Math.PI) / 2, false)
  }
  const g = new T.ExtrudeGeometry(s, {depth: z1 - z0, bevelEnabled: false, curveSegments: 4})
  return shieldPlace(g.translate(0, 0, z0), y, 0, 0, p)
}

const outAt = (y: number, u: number, p: ShieldProfile) => shieldNormal(y, u, p).toArray() as V3

/** Side walls from a raised outline (`top`) back to `base`, each wall facing away from the decal centre `c`. */
function walls(soup: TriSoup, top: V3[], base: V3[], c: V3) {
  for (let i = 0; i < top.length; i++) {
    const j = (i + 1) % top.length
    const m = (k: number) => (top[i][k] + top[j][k]) / 2 - c[k]
    soup.quad(top[i], top[j], base[j], base[i], [m(0), m(1), m(2)], 0xffffff, 0)
  }
}

/** Flat-shaded position + normal geometry (the caller's PartKit adds colour and class). */
function finish(soup: TriSoup) {
  const g = soup.build()
  g.deleteAttribute('color')
  g.deleteAttribute('aMat')
  return g
}

/**
 * Decal patch on the shield between heights y0..y1 and lateral u0..u1 (u0 < u1), `off` metres proud of the
 * skin. Split at every shield row and lateral sample inside the range, so each quad lies on one facet; every
 * quad is wound to face along its facet's outward normal. `depth` > 0 adds side walls `depth` metres back
 * towards the skin, so the patch reads as a solid lens / strip instead of a coplanar sticker.
 */
export function shieldPatch(y0: number, y1: number, u0: number, u1: number, off: number, p = WIDE, depth = 0) {
  const ys = [y0, ...p.rows.map(r => r[0]).filter(y => y > y0 + 1e-4 && y < y1 - 1e-4), y1]
  const us = [u0, ...p.us.filter(u => u > u0 + 1e-4 && u < u1 - 1e-4), u1]
  const soup = new TriSoup()
  for (let j = 0; j < ys.length - 1; j++)
    for (let i = 0; i < us.length - 1; i++) {
      // Offset along the facet normal at the cell centre (uniform per cell keeps it planar).
      const ym = (ys[j] + ys[j + 1]) / 2
      const um = (us[i] + us[i + 1]) / 2
      const c = shieldPoint(ym, um, 0, p)
      const o = shieldPoint(ym, um, off, p)
      const P = (y: number, u: number): V3 => {
        const q = shieldPoint(y, u, 0, p)
        return [q[0] + o[0] - c[0], q[1] + o[1] - c[1], q[2] + o[2] - c[2]]
      }
      const [ya, yb, ua, ub] = [ys[j], ys[j + 1], us[i], us[i + 1]]
      soup.quad(P(ya, ua), P(ya, ub), P(yb, ub), P(yb, ua), outAt(ym, um, p), 0xffffff, 0)
    }
  if (depth > 0) {
    const ring: Pair[] = [
      ...us.map((u): Pair => [y0, u]),
      ...ys.slice(1).map((y): Pair => [y, u1]),
      ...us
        .slice(0, -1)
        .reverse()
        .map((u): Pair => [y1, u]),
      ...ys
        .slice(1, -1)
        .reverse()
        .map((y): Pair => [y, u0]),
    ]
    const at = (o: number) => ring.map(([y, u]) => shieldPoint(y, u, o, p))
    walls(soup, at(off), at(off - depth), shieldPoint((y0 + y1) / 2, (u0 + u1) / 2, off, p))
  }
  return finish(soup)
}

/** Mirrored pair of patches at |u| in [u0, u1] (left and right). */
export function shieldPair(y0: number, y1: number, u0: number, u1: number, off: number, p = WIDE, depth = 0) {
  return [shieldPatch(y0, y1, -u1, -u0, off, p, depth), shieldPatch(y0, y1, u0, u1, off, p, depth)]
}

/**
 * Slanted strip across lateral range u = [uA, uB]: its height range runs from `a` (at uA) to `b` (at uB). Every
 * vertex sits `off` metres proud along its own facet normal (eagle-eye lamps, V grilles, bow-tie inlays, swept
 * DRL wings). `steps` cells along the strip; `depth` > 0 adds side walls (solid part).
 */
export function shieldWedge(u: Pair, a: Pair, b: Pair, off: number, p = WIDE, steps = 4, depth = 0) {
  const soup = new TriSoup()
  const Y = (s: number, t: number) => a[0] + (b[0] - a[0]) * s + (a[1] - a[0] + (b[1] - a[1] - b[0] + a[0]) * s) * t
  const U = (s: number) => u[0] + (u[1] - u[0]) * s
  const P = (s: number, t: number, o = off): V3 => shieldPoint(Y(s, t), U(s), o, p)
  for (let i = 0; i < steps; i++) {
    const s0 = i / steps
    const s1 = (i + 1) / steps
    const sm = (s0 + s1) / 2
    soup.quad(P(s0, 0), P(s1, 0), P(s1, 1), P(s0, 1), outAt(Y(sm, 0.5), U(sm), p), 0xffffff, 0)
  }
  if (depth > 0) {
    const ring: Pair[] = []
    for (let i = 0; i <= steps; i++) ring.push([i / steps, 0])
    for (let i = steps; i >= 0; i--) ring.push([i / steps, 1])
    walls(
      soup,
      ring.map(([s, t]) => P(s, t)),
      ring.map(([s, t]) => P(s, t, off - depth)),
      P(0.5, 0.5),
    )
  }
  return finish(soup)
}

/**
 * Lofted outer skin (paint: face, top cap and the two side returns) and matte inner knee guard (with the bottom
 * cap) as two finished parts. The side returns join the outer edge to the knee guard edge on every row, so the
 * shell has no open seam from any angle.
 */
export function shieldSkin(p: ShieldProfile, innerColor: number): T.BufferGeometry[] {
  const rows = p.rows
  const us = p.us
  const paint = new TriSoup()
  const inner = new TriSoup()
  const o = (row: ShieldRow, u: number) => shieldOuter(row, u, p)
  const n = (row: ShieldRow, u: number) => shieldInner(row, u, p)
  for (let r = 0; r < rows.length - 1; r++) {
    const [A, B] = [rows[r], rows[r + 1]]
    for (let i = 0; i < us.length - 1; i++) {
      const [a, b] = [us[i], us[i + 1]]
      const um = (a + b) / 2
      paint.quad(o(A, a), o(A, b), o(B, b), o(B, a), [um * 0.6, 0.1, -1], 0xffffff, M.PAINT)
      inner.quad(n(A, a), n(A, b), n(B, b), n(B, a), [um * 0.3, 0, 1], innerColor, M.TRIM)
    }
    for (const u of [-1, 1]) paint.quad(o(A, u), o(B, u), n(B, u), n(A, u), [u, 0, 0.25], 0xffffff, M.PAINT)
  }
  const top = rows[rows.length - 1]
  const bottom = rows[0]
  for (let i = 0; i < us.length - 1; i++) {
    const a = us[i]
    const b = us[i + 1]
    paint.quad(o(top, a), o(top, b), n(top, b), n(top, a), [0, 1, 0], 0xffffff, M.PAINT)
    inner.quad(o(bottom, a), o(bottom, b), n(bottom, b), n(bottom, a), [0, -1, 0], innerColor, M.TRIM)
  }
  return [paint.build(p.crease), inner.build(Math.max(p.crease, 60))]
}
