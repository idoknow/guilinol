import type * as T from 'three'
import {VEHICLE_MAT as M, type VehicleMatClass} from '../look/vehicle-material'
import type {CarKind} from './car-catalog'
import {TriSoup, type V3} from './vehicle-parts'

// IDOK-1042 汽车形体描述：每款车的放样站位（z 截面）、玻璃 / 立柱分区、风挡与后窗范围、车顶样式，以及
// 前脸 / 尾灯 / 格栅签名与附件。坐标与 car-models.ts 相同：车头朝 −Z，轮胎最低点 y = 0，未乘 CAR_SCALE。
//
// 三厢家轿 SEDAN、紧凑 SUV、家用微面 MPV 保留手调站位（SEDAN 与龟龟打车车门、动态车灯组严格对齐，不得改）；
// 其余车型用 plan() 从「侧视关键帧 [z, 腰线高, 车顶 / 机盖中线高]」按单调三次插值生成站位，平面圆角、
// 轮拱采样、风挡曲率站位都自动补齐，远景 LOD 站位自动挑选。

/** Station: z, yBot (underside), yBelt (window line / hood edge), yTop (roof / hood / deck centre), wBot, wMax,
 * wBelt, wTop (half widths). */
export type Station = readonly [number, number, number, number, number, number, number, number]
export type Zone = readonly [number, number, 'glass' | 'pillar']
export type HeadStyle =
  | 'projector'
  | 'starRing'
  | 'splitTech'
  | 'roundRetro'
  | 'waterdrop'
  | 'blade'
  | 'squareBox'
  | 'frogEye'
/** hexSlat: hexagonal chrome frame with horizontal bars; trapMesh: trapezoid chrome frame over a diamond mesh. */
type PolyMouth = 'hexSlat' | 'trapMesh'
export type GrilleStyle = 'closedEv' | 'slat' | 'waterfall' | 'hexMesh' | 'offroadBar' | 'retroOct' | PolyMouth
export type TailStyle = 'bar' | 'twin' | 'vertical' | 'ring' | 'wing'
/** body: painted roof; float: black pillars around glass; black: whole black roof + pillars; cream: warm white contrast
 * roof + black pillars; glass: panoramic glass roof + black pillars. */
export type RoofStyle = 'body' | 'float' | 'black' | 'cream' | 'glass'

export interface Feat {
  /** Headlamp box on the nose cap: centre x (abs), y, width, height. */
  head: {x: number; y: number; w: number; h: number}
  grille: {y: number; w: number; h: number; slats: number}
  intake: {y: number; w: number; h: number}
  fogY: number
  plateF: number
  plateR: number
  /** Rear plate x offset (off-roader: plate on the left, clear of the tailgate spare). */
  plateRX?: number
  /** Tail lamp on the tail cap; `bar` is the height of the through-type light bar (0 = none). */
  tail: {x: number; y: number; w: number; h: number; bar: number; vertical?: boolean; frame?: boolean}
  bumperR: number
  mirror: {x: number; y: number; z: number}
  handles: {y: number; z: readonly number[]}
  wiperZ: number
  fin?: number
}

/** Accessories and signature details, all merged into the one car geometry. */
export interface Extras {
  rails?: 'black' | 'silver'
  /** Roof lidar hump at this z (windshield header). */
  lidar?: number
  spoiler?: 'lip' | 'duck' | 'wing' | 'roof' | 'twin'
  spare?: 'wheel' | 'box'
  guards?: boolean
  steps?: boolean
  rack?: boolean
  skid?: boolean
  rollbar?: boolean
  toolbox?: boolean
  beacon?: boolean
  ac?: boolean
  busDoor?: boolean
  busMirror?: boolean
  rearDoors?: boolean
  exhaust?: 'quad' | 'twin'
  /** Side glass behind this z is dark privacy glass. */
  privacy?: number
  /** Head lamp variants: through LED bar across the nose, double-L / claw / stepped matrix DRLs, oval lamps. */
  through?: boolean
  /** seven: blade lamp with an outer drop (「7」字灯); sickle: blade lamp with a hooked outer tip. */
  drl?: 'L' | 'doubleL' | 'claw' | 'matrix' | 'seven' | 'sickle'
  oval?: boolean
  /** Streamlined teardrop door mirrors (sports cars) instead of the boxy family mirror. */
  dropMirror?: boolean
  /** Roof beacon with yellow / black warning segments (works pickup). */
  warnBar?: boolean
  /** Front: gloss black closed mask between the lamps; smile lip under the bumper. */
  mask?: boolean
  smile?: boolean
  halogen?: boolean
  /** Number of door handles per side (2-door cars: 1). */
  doors?: 1 | 2
  /** Twin slim retro racing stripes on the bonnet, a shade darker than the body. */
  stripes?: boolean
}

export interface Shape {
  st: readonly Station[]
  far: readonly number[]
  r: number
  tw: number
  track: number
  wz: readonly [number, number]
  arch: number
  flare: number
  crown: number
  ws: readonly [number, number]
  rg: readonly [number, number]
  /** Roof panel range (contrast roofs, rails, roof racks). */
  roofZ: readonly [number, number]
  zones: readonly Zone[]
  /** Raised black arch mouldings around the wheel openings (body sides stay painted). */
  archTrim: boolean
  /** Chrome window line instead of gloss black. */
  chrome: boolean
  roof: RoofStyle
  /** Hand-tuned SEDAN keeps its original crown rule (hood vs roof split at y = 1.02). */
  legacyCrown?: boolean
  segs: number
  head: HeadStyle
  grille: GrilleStyle
  tail: TailStyle
  feat: Feat
  x: Extras
  /** Pickup: open bed from z to the tail, floor height. */
  bed?: {z: number; floor: number}
}

// ---------------------------------------------------------------------------------------------------------------
// Station queries (shared by the shell builder, the details and the taxi ride's opening door).

/** Linear lookup of one station column (1..7) at z. */
export function at(sh: Shape, z: number, col: number) {
  const st = sh.st
  if (z <= st[0][0]) return st[0][col]
  for (let i = 1; i < st.length; i++) {
    if (z <= st[i][0]) {
      const a = st[i - 1],
        b = st[i],
        t = (z - a[0]) / Math.max(1e-6, b[0] - a[0])
      return a[col] + (b[col] - a[col]) * t
    }
  }
  return st[st.length - 1][col]
}
function crownOf(sh: Shape, yBelt: number, yTop: number) {
  const full = sh.legacyCrown ? yTop > 1.02 : yTop - yBelt > 0.12
  return full ? sh.crown : sh.crown * 0.65
}
export function roofY(sh: Shape, z: number) {
  return at(sh, z, 3) + crownOf(sh, at(sh, z, 2), at(sh, z, 3))
}
export function stationAt(sh: Shape, z: number): Station {
  return [z, at(sh, z, 1), at(sh, z, 2), at(sh, z, 3), at(sh, z, 4), at(sh, z, 5), at(sh, z, 6), at(sh, z, 7)]
}

/** One side of a station ring (x >= 0), 10 points from the underside edge to the roof centre line. */
export function ringSide(sh: Shape, s: Station): [number, number][] {
  const [z, yBot, yBelt, yTop, wBot, wMax0, wBelt, wTop] = s
  let ySill = yBot + 0.05,
    fl = 0
  for (const wz of sh.wz) {
    const dz = Math.abs(z - wz)
    if (dz < sh.arch) {
      const h = Math.sqrt(sh.arch * sh.arch - dz * dz)
      ySill = Math.max(ySill, sh.r + h)
      fl = Math.max(fl, (sh.flare * h) / sh.arch)
    }
  }
  // An arch may never reach the belt: otherwise the shoulder point climbs above the belt, the ring folds over
  // itself and a black back-face triangle opens between the arch top and the A-pillar root (low sports cars).
  ySill = Math.max(Math.min(yBot + 0.05, yBelt - 0.08), Math.min(ySill, yBelt - 0.05))
  const wMax = wMax0 + fl,
    gh = Math.max(0, yTop - yBelt),
    crown = crownOf(sh, yBelt, yTop)
  const yShoulder = Math.max(ySill + 0.03, yBelt - Math.min(0.12, (yBelt - ySill) * 0.4))
  const yLow = ySill + (yShoulder - ySill) * 0.45
  // Keep the wheel-arch opening flush on the outer fender sheet instead of tucking inward to wBot.
  const lift = Math.min(1, Math.max(0, (ySill - (yBot + 0.05)) / 0.24))
  const xSill = wBot + (wMax - wBot) * (lift * lift * (3 - 2 * lift))
  return [
    [wBot * 0.58, yBot],
    [xSill, ySill],
    [wMax, yLow],
    [wMax - 0.006, yShoulder],
    [wBelt, yBelt],
    [wBelt + (wTop - wBelt) * 0.05, yBelt + gh * 0.04],
    [wBelt + (wTop - wBelt) * 0.5 + gh * 0.02, yBelt + gh * 0.52],
    [wBelt + (wTop - wBelt) * 0.93, yBelt + gh * 0.93],
    [wTop, yBelt + gh * 0.985],
    [wTop * 0.42, yTop + crown],
  ]
}

/** Ring side as the shell is actually built: the linear blend of the two neighbouring station rings. */
export function builtSide(sh: Shape, z: number): [number, number][] {
  const st = sh.st
  if (z <= st[0][0]) return ringSide(sh, st[0])
  for (let i = 1; i < st.length; i++) {
    if (z > st[i][0]) continue
    const a = ringSide(sh, st[i - 1]),
      b = ringSide(sh, st[i]),
      t = (z - st[i - 1][0]) / Math.max(1e-6, st[i][0] - st[i - 1][0])
    return a.map(([x, y], j): [number, number] => [x + (b[j][0] - x) * t, y + (b[j][1] - y) * t])
  }
  return ringSide(sh, st[st.length - 1])
}

/** Height of the built shell's sill (the wheel-arch opening edge inside an arch) at z. */
export function sillY(sh: Shape, z: number) {
  return builtSide(sh, z)[1][1]
}

/** Outer x of the built body side at (z, y), from the underside tuck (ring point 0) up to the belt line. */
export function sideX(sh: Shape, z: number, y: number): number {
  const p = builtSide(sh, z)
  if (y <= p[0][1]) return p[0][0]
  for (let i = 0; i < 4; i++) {
    const a = p[i],
      b = p[i + 1]
    if (y <= b[1]) return a[0] + ((b[0] - a[0]) * (y - a[1])) / Math.max(1e-6, b[1] - a[1])
  }
  return p[4][0]
}

/**
 * Height of the built roof surface at (z, |x|): flat centre panel inside the crown point, then the roof edge
 * falling to the side-glass top (ring points 9 → 8 → 7). Roof racks, rails and beacons stand on this, not above.
 */
export function roofSurfY(sh: Shape, z: number, x: number): number {
  const p = builtSide(sh, z),
    ax = Math.abs(x)
  if (ax <= p[9][0]) return p[9][1]
  for (let i = 9; i > 6; i--) {
    const a = p[i],
      b = p[i - 1]
    if (ax <= b[0]) return a[1] + ((b[1] - a[1]) * (ax - a[0])) / Math.max(1e-6, b[0] - a[0])
  }
  return p[6][1]
}

// ---------------------------------------------------------------------------------------------------------------
// Hand-tuned legacy shapes.

const SEDAN_FEAT: Feat = {
  head: {x: 0.51, y: 0.575, w: 0.3, h: 0.085},
  // Wide, low grille (~49 % of the nose width) clear of the lamp housings above it.
  grille: {y: 0.484, w: 0.7, h: 0.094, slats: 2},
  intake: {y: 0.275, w: 1.1, h: 0.05},
  fogY: 0.285,
  plateF: 0.36,
  plateR: 0.62,
  tail: {x: 0.49, y: 0.74, w: 0.34, h: 0.09, bar: 0.765},
  bumperR: 0.31,
  mirror: {x: 0.87, y: 0.925, z: -0.64},
  handles: {y: 0.785, z: [-0.12, 0.55]},
  wiperZ: -0.8,
  fin: 0.45,
}

/** National compact sedan: the reference body (taxi ride door, dynamic car lamps and wheel layout depend on it). */
const SEDAN: Shape = {
  st: [
    [-2.23, 0.23, 0.63, 0.68, 0.66, 0.74, 0.72, 0.58],
    [-2.17, 0.19, 0.69, 0.75, 0.76, 0.84, 0.82, 0.68],
    [-1.98, 0.18, 0.75, 0.8, 0.82, 0.89, 0.86, 0.75],
    [-1.7, 0.175, 0.8, 0.83, 0.84, 0.905, 0.875, 0.78],
    [-1.52, 0.175, 0.82, 0.845, 0.84, 0.91, 0.88, 0.79],
    [-1.34, 0.175, 0.835, 0.86, 0.84, 0.91, 0.885, 0.795],
    [-1.16, 0.175, 0.845, 0.87, 0.84, 0.91, 0.885, 0.8],
    [-0.97, 0.17, 0.855, 0.885, 0.84, 0.91, 0.885, 0.8],
    [-0.84, 0.17, 0.865, 0.91, 0.84, 0.91, 0.885, 0.79],
    // A-pillar root: the windshield base curves up out of the cowl instead of one long twisted wedge.
    [-0.7, 0.17, 0.872, 0.99, 0.84, 0.91, 0.883, 0.765],
    [-0.55, 0.17, 0.88, 1.17, 0.84, 0.91, 0.88, 0.72],
    [-0.25, 0.17, 0.895, 1.415, 0.84, 0.91, 0.875, 0.645],
    [0.06, 0.17, 0.905, 1.444, 0.84, 0.91, 0.875, 0.64],
    [0.16, 0.17, 0.91, 1.445, 0.84, 0.91, 0.875, 0.64],
    [0.58, 0.17, 0.925, 1.41, 0.84, 0.91, 0.875, 0.635],
    [0.92, 0.175, 0.94, 1.19, 0.84, 0.91, 0.875, 0.69],
    [1.14, 0.18, 0.95, 0.98, 0.84, 0.91, 0.88, 0.76],
    [1.31, 0.18, 0.955, 0.98, 0.84, 0.91, 0.88, 0.765],
    [1.48, 0.185, 0.96, 0.98, 0.835, 0.905, 0.875, 0.76],
    [1.68, 0.19, 0.965, 0.985, 0.825, 0.895, 0.865, 0.75],
    [1.98, 0.205, 0.955, 0.99, 0.79, 0.86, 0.83, 0.71],
    [2.16, 0.225, 0.9, 0.94, 0.74, 0.81, 0.78, 0.66],
    [2.23, 0.26, 0.8, 0.85, 0.65, 0.72, 0.69, 0.57],
  ],
  far: [0, 2, 5, 8, 11, 14, 16, 22],
  r: 0.306,
  tw: 0.2,
  track: 0.795,
  wz: [-1.34, 1.31],
  arch: 0.375,
  flare: 0.022,
  crown: 0.022,
  ws: [-0.84, -0.25],
  rg: [0.58, 1.14],
  roofZ: [-0.25, 0.58],
  zones: [
    [-0.55, 0.06, 'glass'],
    [0.06, 0.16, 'pillar'],
    [0.16, 0.92, 'glass'],
  ],
  archTrim: false,
  chrome: true,
  roof: 'body',
  legacyCrown: true,
  segs: 16,
  head: 'projector',
  grille: 'slat',
  tail: 'twin',
  feat: SEDAN_FEAT,
  x: {drl: 'L'},
}

const SUV: Shape = {
  st: [
    [-2.25, 0.36, 0.76, 0.8, 0.68, 0.77, 0.75, 0.62],
    [-2.19, 0.3, 0.87, 0.91, 0.8, 0.87, 0.85, 0.74],
    [-2.0, 0.28, 0.95, 0.99, 0.85, 0.91, 0.89, 0.8],
    [-1.75, 0.27, 0.99, 1.02, 0.86, 0.92, 0.9, 0.82],
    [-1.56, 0.27, 1.0, 1.03, 0.86, 0.92, 0.905, 0.83],
    [-1.36, 0.27, 1.005, 1.035, 0.86, 0.92, 0.905, 0.83],
    [-1.16, 0.27, 1.01, 1.04, 0.86, 0.92, 0.905, 0.83],
    [-0.95, 0.27, 1.02, 1.05, 0.86, 0.92, 0.905, 0.83],
    [-0.8, 0.27, 1.025, 1.06, 0.86, 0.92, 0.905, 0.82],
    [-0.52, 0.27, 1.035, 1.36, 0.86, 0.92, 0.9, 0.78],
    [-0.24, 0.27, 1.045, 1.6, 0.86, 0.92, 0.895, 0.74],
    [0.08, 0.27, 1.055, 1.625, 0.86, 0.92, 0.895, 0.74],
    [0.18, 0.27, 1.06, 1.625, 0.86, 0.92, 0.895, 0.74],
    [0.8, 0.27, 1.075, 1.615, 0.86, 0.92, 0.89, 0.735],
    [0.92, 0.27, 1.08, 1.61, 0.86, 0.92, 0.89, 0.73],
    [1.34, 0.28, 1.085, 1.59, 0.86, 0.92, 0.885, 0.72],
    [1.62, 0.29, 1.085, 1.55, 0.85, 0.91, 0.88, 0.7],
    [1.8, 0.3, 1.08, 1.5, 0.84, 0.9, 0.87, 0.69],
    [2.0, 0.31, 1.06, 1.22, 0.82, 0.88, 0.85, 0.7],
    [2.18, 0.33, 0.98, 1.06, 0.78, 0.84, 0.81, 0.66],
    [2.25, 0.38, 0.84, 0.9, 0.7, 0.76, 0.72, 0.58],
  ],
  far: [0, 2, 5, 8, 10, 13, 17, 20],
  r: 0.345,
  tw: 0.225,
  track: 0.82,
  wz: [-1.36, 1.34],
  arch: 0.41,
  flare: 0.03,
  crown: 0.02,
  ws: [-0.8, -0.24],
  rg: [1.8, 2.0],
  roofZ: [-0.24, 1.8],
  zones: [
    [-0.52, 0.08, 'glass'],
    [0.08, 0.18, 'pillar'],
    [0.18, 0.8, 'glass'],
    [0.8, 0.92, 'pillar'],
    [0.92, 1.5, 'glass'],
  ],
  archTrim: true,
  chrome: false,
  roof: 'float',
  segs: 16,
  head: 'projector',
  grille: 'hexMesh',
  tail: 'bar',
  feat: {
    head: {x: 0.52, y: 0.69, w: 0.3, h: 0.085},
    grille: {y: 0.555, w: 0.72, h: 0.16, slats: 2},
    intake: {y: 0.4, w: 1.16, h: 0.06},
    fogY: 0,
    plateF: 0.435,
    plateR: 0.62,
    tail: {x: 0.51, y: 0.8, w: 0.32, h: 0.08, bar: 0.82},
    bumperR: 0.44,
    mirror: {x: 0.89, y: 1.075, z: -0.66},
    handles: {y: 0.935, z: [-0.1, 0.62]},
    wiperZ: -0.76,
    fin: 1.4,
  },
  x: {rails: 'black', drl: 'L', skid: true, spoiler: 'roof'},
}

const MPV: Shape = {
  st: [
    [-2.15, 0.32, 0.74, 0.78, 0.62, 0.7, 0.67, 0.56],
    [-2.1, 0.27, 0.84, 0.88, 0.72, 0.8, 0.78, 0.66],
    [-1.97, 0.245, 0.93, 0.97, 0.76, 0.83, 0.81, 0.71],
    [-1.86, 0.24, 0.99, 1.02, 0.77, 0.845, 0.825, 0.73],
    [-1.77, 0.24, 1.03, 1.08, 0.77, 0.845, 0.825, 0.73],
    [-1.7, 0.24, 1.06, 1.16, 0.77, 0.845, 0.825, 0.72],
    [-1.58, 0.24, 1.09, 1.3, 0.77, 0.845, 0.825, 0.71],
    [-1.4, 0.235, 1.11, 1.5, 0.77, 0.845, 0.825, 0.7],
    [-1.22, 0.235, 1.12, 1.66, 0.77, 0.845, 0.825, 0.7],
    [-1.1, 0.235, 1.12, 1.735, 0.77, 0.845, 0.825, 0.7],
    [-1.03, 0.235, 1.12, 1.755, 0.77, 0.845, 0.825, 0.7],
    [-0.42, 0.235, 1.12, 1.765, 0.77, 0.845, 0.825, 0.7],
    [-0.32, 0.235, 1.12, 1.765, 0.77, 0.845, 0.825, 0.7],
    [0.62, 0.235, 1.12, 1.765, 0.77, 0.845, 0.825, 0.7],
    [0.72, 0.235, 1.12, 1.765, 0.77, 0.845, 0.825, 0.7],
    [0.95, 0.235, 1.12, 1.765, 0.77, 0.845, 0.825, 0.7],
    [1.14, 0.235, 1.12, 1.765, 0.77, 0.845, 0.825, 0.7],
    [1.32, 0.235, 1.12, 1.765, 0.77, 0.845, 0.825, 0.7],
    [1.5, 0.235, 1.12, 1.76, 0.77, 0.845, 0.825, 0.7],
    [1.69, 0.24, 1.12, 1.76, 0.77, 0.845, 0.825, 0.7],
    [1.86, 0.25, 1.12, 1.755, 0.765, 0.84, 0.82, 0.7],
    [2.03, 0.27, 1.11, 1.74, 0.75, 0.83, 0.81, 0.69],
    [2.1, 0.3, 1.0, 1.12, 0.72, 0.8, 0.78, 0.66],
    [2.15, 0.34, 0.9, 0.96, 0.66, 0.74, 0.71, 0.58],
  ],
  far: [0, 3, 6, 10, 14, 19, 21, 22, 23],
  r: 0.31,
  tw: 0.19,
  track: 0.76,
  wz: [-1.4, 1.32],
  arch: 0.37,
  flare: 0.015,
  crown: 0.015,
  ws: [-1.8, -1.08],
  rg: [2.03, 2.1],
  roofZ: [-1.03, 2.03],
  zones: [
    [-1.4, -0.42, 'glass'],
    [-0.42, -0.32, 'pillar'],
    [-0.32, 0.62, 'glass'],
    [0.62, 0.72, 'pillar'],
    [0.72, 1.86, 'glass'],
  ],
  archTrim: false,
  chrome: false,
  roof: 'body',
  segs: 14,
  head: 'projector',
  grille: 'slat',
  tail: 'vertical',
  feat: {
    head: {x: 0.5, y: 0.675, w: 0.3, h: 0.085},
    grille: {y: 0.603, w: 0.68, h: 0.06, slats: 1},
    intake: {y: 0.38, w: 1.24, h: 0.12},
    fogY: 0.38,
    plateF: 0.5,
    plateR: 0.8,
    tail: {x: 0.64, y: 0.74, w: 0.11, h: 0.3, bar: 0, vertical: true},
    bumperR: 0.42,
    mirror: {x: 0.83, y: 1.16, z: -1.36},
    handles: {y: 0.98, z: [-0.95, 0.45]},
    wiperZ: -1.76,
  },
  x: {halogen: true, drl: 'L', rails: 'black'},
}

// ---------------------------------------------------------------------------------------------------------------
// Parametric bodies.

interface Plan {
  /** Side elevation keyframes, flat triples [z, yBelt, yTop]; first = nose cap, last = tail cap. */
  prof: readonly number[]
  /** Half width at the door bulge. */
  w: number
  r: number
  wz: readonly [number, number]
  ws: readonly [number, number]
  rg: readonly [number, number]
  /** Side glass boundaries along z: glass, pillar, glass, pillar, … */
  win: readonly number[]
  head: HeadStyle
  grille: GrilleStyle
  tail: TailStyle
  roof?: RoofStyle
  roofZ?: readonly [number, number]
  arch?: number
  tw?: number
  track?: number
  flare?: number
  crown?: number
  /** Roof inset from the belt (half width): sedans ~0.24, boxes ~0.08. */
  tumble?: number
  clear?: number
  noseY?: number
  tailY?: number
  /** Plan-view corner radius (m) and nose / tail cap half-width ratio. */
  round?: number
  capW?: number
  archTrim?: boolean
  chrome?: boolean
  x?: Extras
  /** Grille width as a share of the nose cap width, and its slat / bar count. */
  gw?: number
  slats?: number
  bed?: {z: number; floor: number}
  /** Hand-placed feature overrides merged over the automatic layout (signature front ends). */
  tune?: Partial<Feat>
}

/** Monotone cubic (Fritsch–Butland) through (xs, ys): smooth, no overshoot, passes every keyframe. */
function mono(xs: readonly number[], ys: readonly number[], x: number) {
  const n = xs.length
  if (x <= xs[0]) return ys[0]
  if (x >= xs[n - 1]) return ys[n - 1]
  let i = 0
  while (x > xs[i + 1]) i++
  const sl = (k: number) => (ys[k + 1] - ys[k]) / (xs[k + 1] - xs[k])
  const tan = (k: number) => {
    if (k <= 0) return sl(0)
    if (k >= n - 1) return sl(n - 2)
    const a = sl(k - 1),
      b = sl(k)
    return a * b <= 0 ? 0 : (2 * a * b) / (a + b)
  }
  const h = xs[i + 1] - xs[i],
    t = (x - xs[i]) / h,
    t2 = t * t,
    t3 = t2 * t
  return (
    (2 * t3 - 3 * t2 + 1) * ys[i] +
    (t3 - 2 * t2 + t) * h * tan(i) +
    (3 * t2 - 2 * t3) * ys[i + 1] +
    (t3 - t2) * h * tan(i + 1)
  )
}

const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v))

/** Feature placement derived from the nose / tail caps and the glass layout (overridable per plan). */
function autoFeat(sh: Shape, gw = 0.92, slats = 2): Feat {
  const s0 = sh.st[0],
    sN = sh.st[sh.st.length - 1]
  const [, yb0, belt0, , , wm0] = s0,
    [, ybN, beltN, , , wmN] = sN
  const H0 = belt0 - yb0,
    hh = clamp(H0 * 0.18, 0.07, 0.11),
    hw = wm0 * 0.42
  const head = {x: wm0 - hw / 2 - 0.07, y: belt0 - hh / 2 - 0.03, w: hw, h: hh}
  const plateF = yb0 + clamp(H0 * 0.32, 0.17, 0.3)
  const gTop = head.y - hh / 2 - 0.02,
    gBot = plateF + 0.09
  const th = clamp((beltN - ybN) * 0.16, 0.07, 0.1),
    tw = wmN * 0.4
  const tail = {x: wmN - tw / 2 - 0.05, y: beltN - th / 2 - 0.035, w: tw, h: th, bar: beltN - 0.035 + th * 0.28}
  const mz = sh.ws[0] + 0.2,
    glass = sh.zones.filter(zn => zn[2] === 'glass' && zn[1] - zn[0] > 0.45)
  const hz = glass.length > 1 && sh.x.doors !== 1 ? [glass[0][1] - 0.18, glass[1][0] + 0.4] : [glass[0][1] - 0.22]
  return {
    head,
    grille: {y: (gTop + gBot) / 2, w: wm0 * gw, h: Math.max(0.06, gTop - gBot), slats},
    intake: {y: yb0 + 0.075, w: wm0 * 1.45, h: 0.055},
    fogY: yb0 + 0.09,
    plateF,
    plateR: Math.max(ybN + 0.2, tail.y - th / 2 - 0.13),
    tail,
    bumperR: ybN + 0.09,
    mirror: {x: at(sh, mz, 6) - 0.01, y: at(sh, mz, 2) + 0.055, z: mz},
    handles: {y: at(sh, 0, 2) - 0.075, z: hz},
    wiperZ: sh.ws[0] + 0.04,
    fin: sh.roofZ[1] - 0.12,
  }
}

/** Builds a Shape from a side-elevation plan: stations at keyframes, nose / tail rounding, arches and fill. */
function plan(p: Plan): Shape {
  const kz: number[] = [],
    kb: number[] = [],
    kt: number[] = []
  for (let i = 0; i < p.prof.length; i += 3) {
    kz.push(p.prof[i])
    kb.push(p.prof[i + 1])
    kt.push(p.prof[i + 2])
  }
  const z0 = kz[0],
    z1 = kz[kz.length - 1],
    tw = p.tw ?? Math.round(p.r * 65) / 100,
    arch = p.arch ?? p.r + 0.068
  const round = p.round ?? 0.42,
    capW = p.capW ?? 0.8,
    tumble = p.tumble ?? 0.2,
    clear = p.clear ?? 0.17
  const noseY = p.noseY ?? clear + 0.06,
    tailY = p.tailY ?? clear + 0.08
  const cand = [...kz, z0 + 0.05, z0 + 0.17, z0 + 0.36, z1 - 0.05, z1 - 0.17, z1 - 0.36]
  for (const wz of p.wz) for (const k of [-0.96, -0.55, 0, 0.55, 0.96]) cand.push(wz + k * arch)
  // Flat sill stations just clear of each arch: without them the rocker is lofted straight from the arch lip
  // (high) to the next body station (low) and the skirt slants up into the rear arch like a boat hull.
  for (const wz of p.wz) cand.push(wz - arch * 1.15, wz + arch * 1.15)
  if (p.bed) cand.push(p.bed.z, p.bed.z + 0.04)
  const sorted = cand.filter(z => z >= z0 && z <= z1).sort((a, b) => a - b)
  // Keyframes (and the bed wall) win over helper samples; two keyframes may sit 2.5 cm apart; caps always stay.
  const isKey = (z: number) => kz.includes(z) || z === p.bed?.z
  const zs: number[] = []
  for (const z of sorted) {
    const last = zs[zs.length - 1]
    if (last === undefined || z - last > (isKey(z) && isKey(last) ? 0.025 : 0.035)) zs.push(z)
    else if (z === z1 || (isKey(z) && !isKey(last))) zs[zs.length - 1] = z
  }
  // Long flat runs (roofs, cargo sides) only need a station every ~1.2 m.
  for (let i = 0; i < zs.length - 1; i++) if (zs[i + 1] - zs[i] > 1.2) zs.splice(i + 1, 0, (zs[i] + zs[i + 1]) / 2)
  const st: Station[] = zs.map(z => {
    const belt = mono(kz, kb, z),
      top = mono(kz, kt, z)
    const d = Math.min(z - z0, z1 - z),
      e = d >= round ? 1 : Math.sqrt(1 - (1 - d / round) ** 2)
    const wMax = p.w * (capW + (1 - capW) * e),
      wBelt = wMax - 0.03 - (1 - e) * 0.02
    const cab = clamp((top - belt - 0.05) / 0.25, 0, 1)
    const wTop = wBelt - (0.09 + (tumble - 0.09) * cab * cab * (3 - 2 * cab))
    const yBot = (z < (z0 + z1) / 2 ? noseY : tailY) + (clear - (z < (z0 + z1) / 2 ? noseY : tailY)) * e
    return [z, yBot, belt, top, wMax - 0.07, wMax, wBelt, wTop] as Station
  })
  const near = (z: number) => {
    let best = 0
    for (let i = 1; i < zs.length; i++) if (Math.abs(zs[i] - z) < Math.abs(zs[best] - z)) best = i
    return best
  }
  const far = [
    ...new Set([z0, z0 + 0.3, p.ws[0], p.ws[1], (p.ws[1] + p.rg[0]) / 2, p.rg[0], p.rg[1], z1 - 0.25, z1].map(near)),
  ].sort((a, b) => a - b)
  if (far[0] !== 0) far.unshift(0)
  if (far[far.length - 1] !== zs.length - 1) far.push(zs.length - 1)
  const zones: Zone[] = []
  for (let i = 0; i < p.win.length - 1; i++) zones.push([p.win[i], p.win[i + 1], i % 2 ? 'pillar' : 'glass'])
  const sh: Shape = {
    st,
    far,
    r: p.r,
    tw,
    track: p.track ?? p.w - tw / 2 - 0.016,
    wz: p.wz,
    arch,
    flare: p.flare ?? 0.025,
    crown: p.crown ?? 0.02,
    ws: p.ws,
    rg: p.rg,
    roofZ: p.roofZ ?? [p.ws[1], p.rg[0]],
    zones,
    archTrim: !!p.archTrim,
    chrome: !!p.chrome,
    roof: p.roof ?? 'body',
    segs: 16,
    head: p.head,
    grille: p.grille,
    tail: p.tail,
    feat: SEDAN_FEAT,
    x: p.x ?? {},
    bed: p.bed,
  }
  sh.feat = {...autoFeat(sh, p.gw, p.slats), ...p.tune}
  return sh
}

// Flat side-elevation keyframes: [z, yBelt, yTop] triples, nose cap first.
// Long, low and wide executive saloon (5.05 m): thick blind C-pillar, broad hexagonal chrome mouth.
const EXEC = plan({
  prof: [
    -2.525, 0.63, 0.68, -2.47, 0.69, 0.75, -2.25, 0.76, 0.805, -1.85, 0.815, 0.845, -1.25, 0.85, 0.88, -1.0, 0.865, 0.9,
    -0.83, 0.875, 0.99, -0.65, 0.88, 1.19, -0.35, 0.895, 1.42, -0.05, 0.905, 1.46, 0.72, 0.93, 1.44, 1.1, 0.945, 1.23,
    1.48, 0.955, 0.995, 1.65, 0.96, 0.985, 2.15, 0.96, 0.985, 2.41, 0.925, 0.945, 2.525, 0.815, 0.855,
  ],
  w: 0.95,
  r: 0.32,
  wz: [-1.52, 1.5],
  ws: [-1.0, -0.35],
  rg: [0.72, 1.48],
  win: [-0.67, 0.05, 0.15, 0.84],
  tumble: 0.24,
  chrome: true,
  head: 'projector',
  grille: 'hexSlat',
  tail: 'twin',
  x: {drl: 'L', exhaust: 'twin'},
  gw: 0.95,
  slats: 5,
})

const LUX = plan({
  prof: [
    -2.45, 0.66, 0.7, -2.4, 0.72, 0.77, -2.2, 0.79, 0.83, -1.7, 0.835, 0.865, -1.0, 0.86, 0.89, -0.75, 0.87, 0.9, -0.6,
    0.875, 0.99, -0.45, 0.88, 1.17, -0.15, 0.89, 1.42, 0.15, 0.9, 1.46, 0.65, 0.915, 1.44, 1.0, 0.93, 1.22, 1.25, 0.94,
    1.0, 1.45, 0.945, 0.985, 2.15, 0.95, 0.985, 2.36, 0.92, 0.95, 2.45, 0.82, 0.86,
  ],
  w: 0.93,
  r: 0.325,
  wz: [-1.6, 1.38],
  ws: [-0.75, -0.15],
  rg: [0.65, 1.25],
  win: [-0.48, 0.12, 0.22, 0.85],
  tumble: 0.25,
  chrome: true,
  head: 'projector',
  grille: 'waterfall',
  tail: 'twin',
  x: {drl: 'doubleL', exhaust: 'quad'},
  gw: 0.62,
  slats: 9,
  // Tall upright waterfall grille: from the hood edge down to a plate set low on the bumper.
  tune: {plateF: 0.335, grille: {y: 0.46, w: 0.46, h: 0.08, slats: 11}},
})

// Low wide electric sports saloon: flat wide cabin (no bubble), one long even fastback line from roof to deck.
const SPORT = plan({
  prof: [
    -2.49, 0.55, 0.58, -2.44, 0.6, 0.645, -2.25, 0.67, 0.71, -1.9, 0.73, 0.76, -1.3, 0.79, 0.815, -0.95, 0.81, 0.835,
    -0.8, 0.82, 0.915, -0.6, 0.83, 1.1, -0.25, 0.845, 1.33, 0.1, 0.86, 1.385, 0.45, 0.87, 1.37, 0.85, 0.885, 1.28, 1.25,
    0.9, 1.13, 1.62, 0.91, 1.0, 1.95, 0.915, 0.965, 2.25, 0.9, 0.94, 2.42, 0.86, 0.9, 2.49, 0.76, 0.8,
  ],
  w: 0.975,
  r: 0.335,
  wz: [-1.5, 1.5],
  ws: [-0.95, -0.25],
  rg: [0.5, 1.62],
  win: [-0.65, 0.1, 0.2, 0.95],
  tumble: 0.22,
  clear: 0.15,
  flare: 0.035,
  roof: 'glass',
  head: 'waterdrop',
  grille: 'closedEv',
  tail: 'bar',
  x: {lidar: -0.17, spoiler: 'duck', dropMirror: true},
})

const EVFAST = plan({
  prof: [
    -2.36, 0.56, 0.6, -2.31, 0.62, 0.67, -2.12, 0.69, 0.73, -1.7, 0.75, 0.78, -1.1, 0.8, 0.83, -0.9, 0.81, 0.845, -0.75,
    0.82, 0.94, -0.55, 0.83, 1.14, -0.15, 0.845, 1.4, 0.15, 0.855, 1.44, 0.4, 0.865, 1.42, 0.85, 0.88, 1.27, 1.25, 0.9,
    1.1, 1.55, 0.91, 0.99, 1.95, 0.915, 0.975, 2.24, 0.89, 0.94, 2.36, 0.79, 0.83,
  ],
  w: 0.935,
  r: 0.32,
  wz: [-1.43, 1.45],
  ws: [-0.9, -0.15],
  rg: [0.4, 1.55],
  win: [-0.6, 0.1, 0.2, 0.92],
  tumble: 0.26,
  clear: 0.15,
  round: 0.55,
  roof: 'glass',
  head: 'blade',
  grille: 'closedEv',
  tail: 'bar',
  x: {spoiler: 'lip', drl: 'sickle', dropMirror: true},
})

const HATCH = plan({
  prof: [
    -2.06, 0.64, 0.69, -2.01, 0.7, 0.76, -1.85, 0.77, 0.82, -1.55, 0.83, 0.87, -1.2, 0.87, 0.905, -1.02, 0.88, 0.935,
    -0.85, 0.89, 1.08, -0.6, 0.9, 1.32, -0.3, 0.91, 1.5, 0, 0.92, 1.565, 0.6, 0.935, 1.56, 1.1, 0.95, 1.5, 1.5, 0.96,
    1.4, 1.78, 0.965, 1.24, 1.96, 0.955, 1.1, 2.06, 0.86, 0.94,
  ],
  w: 0.9,
  r: 0.315,
  wz: [-1.36, 1.36],
  ws: [-1.02, -0.3],
  rg: [1.4, 1.96],
  win: [-0.75, 0.1, 0.2, 1.1],
  tumble: 0.22,
  round: 0.5,
  roof: 'black',
  head: 'blade',
  grille: 'closedEv',
  tail: 'bar',
  x: {mask: true, through: true, spoiler: 'roof'},
})

const WAGON = plan({
  prof: [
    -2.475, 0.62, 0.58, -2.42, 0.68, 0.64, -2.22, 0.75, 0.71, -1.85, 0.8, 0.77, -1.3, 0.84, 0.82, -1.0, 0.855, 0.845,
    -0.85, 0.865, 0.95, -0.6, 0.875, 1.18, -0.25, 0.89, 1.43, 0.1, 0.9, 1.53, 1.1, 0.925, 1.5, 1.7, 0.94, 1.44, 2.05,
    0.95, 1.33, 2.3, 0.94, 1.15, 2.41, 0.9, 1.0, 2.475, 0.8, 0.86,
  ],
  w: 0.97,
  r: 0.34,
  wz: [-1.52, 1.48],
  ws: [-1.0, -0.25],
  rg: [2.05, 2.41],
  win: [-0.65, 0.1, 0.2, 1.0, 1.08, 1.75],
  tumble: 0.25,
  clear: 0.15,
  flare: 0.035,
  roof: 'black',
  head: 'splitTech',
  grille: 'closedEv',
  tail: 'bar',
  x: {drl: 'claw', spoiler: 'twin'},
})

// Rear-engined style coupe: low rounded nose falling away between raised front wings (no flat vertical wall),
// fender tops kept above the arches so the wing flows into the A-pillar without a fold.
const COUPE = plan({
  prof: [
    -2.27, 0.47, 0.42, -2.22, 0.555, 0.5, -2.08, 0.63, 0.56, -1.85, 0.69, 0.61, -1.55, 0.735, 0.645, -1.2, 0.755, 0.675,
    -0.9, 0.765, 0.705, -0.75, 0.77, 0.82, -0.55, 0.775, 1.02, -0.25, 0.78, 1.22, 0, 0.785, 1.285, 0.3, 0.795, 1.265,
    0.75, 0.805, 1.15, 1.2, 0.82, 1.0, 1.65, 0.83, 0.9, 2.0, 0.83, 0.86, 2.2, 0.8, 0.83, 2.26, 0.72, 0.76,
  ],
  w: 0.925,
  r: 0.32,
  wz: [-1.25, 1.2],
  ws: [-0.9, -0.25],
  rg: [0.3, 1.65],
  win: [-0.6, 0.35, 0.42, 0.75],
  tumble: 0.3,
  clear: 0.13,
  noseY: 0.2,
  flare: 0.05,
  round: 0.55,
  capW: 0.72,
  head: 'frogEye',
  grille: 'closedEv',
  tail: 'bar',
  x: {spoiler: 'wing', doors: 1, exhaust: 'twin', dropMirror: true},
})

// Classic retro two-door: wheels pushed to the corners (short front overhang), a full rounded bonnet, upright
// tail, flat white roof floating on black pillars, big round chrome lamps either side of an octagon mouth.
const MINI = plan({
  prof: [
    -1.88, 0.62, 0.66, -1.83, 0.69, 0.735, -1.7, 0.77, 0.815, -1.47, 0.83, 0.87, -1.18, 0.865, 0.9, -0.97, 0.875, 0.915,
    -0.86, 0.88, 1.04, -0.66, 0.885, 1.25, -0.46, 0.89, 1.39, -0.3, 0.895, 1.43, 1.3, 0.91, 1.43, 1.5, 0.915, 1.4, 1.62,
    0.915, 1.3, 1.72, 0.9, 1.05, 1.79, 0.82, 0.9,
  ],
  w: 0.87,
  r: 0.3,
  wz: [-1.3, 1.2],
  ws: [-0.97, -0.3],
  rg: [1.5, 1.72],
  win: [-0.64, 0.15, 0.25, 1.4],
  tumble: 0.14,
  round: 0.55,
  capW: 0.8,
  roof: 'cream',
  head: 'roundRetro',
  grille: 'retroOct',
  // Classic upright rectangular tail lamps in dark frames and twin bonnet stripes: never mistaken for the round,
  // one-colour micro_round with its smile lip and oval tail lamps.
  tail: 'vertical',
  x: {doors: 1, stripes: true},
  tune: {
    head: {x: 0.5, y: 0.5, w: 0.2, h: 0.1},
    grille: {y: 0.42, w: 0.42, h: 0.13, slats: 2},
    plateF: 0.31,
    tail: {x: 0.56, y: 0.68, w: 0.1, h: 0.2, bar: 0, vertical: true, frame: true},
  },
})

// Box micro EV: high belt and a ~43 % greenhouse (no phone-booth glass), upright full-height tail, body-colour roof.
const MICRO_BOX = plan({
  prof: [
    -1.47, 0.74, 0.78, -1.43, 0.8, 0.84, -1.32, 0.86, 0.9, -1.12, 0.92, 0.95, -0.98, 0.94, 0.97, -0.9, 0.95, 1.08,
    -0.78, 0.955, 1.32, -0.66, 0.96, 1.53, -0.55, 0.965, 1.57, 1.28, 0.98, 1.57, 1.38, 0.98, 1.54, 1.44, 0.97, 1.4,
    1.47, 0.93, 1.2,
  ],
  w: 0.76,
  r: 0.27,
  tw: 0.17,
  wz: [-0.98, 0.98],
  ws: [-0.98, -0.55],
  rg: [1.36, 1.46],
  win: [-0.8, -0.05, 0.05, 0.62, 0.7, 1.25],
  tumble: 0.08,
  round: 0.2,
  capW: 0.9,
  tailY: 0.22,
  roof: 'body',
  head: 'squareBox',
  grille: 'closedEv',
  tail: 'vertical',
  x: {mask: true, doors: 1},
})

const MICRO_ROUND = plan({
  prof: [
    -1.975, 0.64, 0.68, -1.92, 0.7, 0.75, -1.78, 0.76, 0.81, -1.55, 0.81, 0.855, -1.25, 0.845, 0.885, -1.08, 0.855, 0.9,
    -0.95, 0.86, 1.03, -0.72, 0.87, 1.28, -0.42, 0.88, 1.48, -0.1, 0.89, 1.56, 0.7, 0.9, 1.55, 1.2, 0.91, 1.48, 1.55,
    0.915, 1.34, 1.78, 0.91, 1.15, 1.9, 0.89, 1.0, 1.975, 0.8, 0.88,
  ],
  w: 0.855,
  r: 0.29,
  wz: [-1.25, 1.25],
  ws: [-1.08, -0.42],
  rg: [1.2, 1.78],
  win: [-0.75, 0.1, 0.2, 1.1],
  tumble: 0.25,
  round: 0.62,
  capW: 0.76,
  // One-colour teardrop roof (the contrast floating roof belongs to retro_mini).
  roof: 'body',
  head: 'roundRetro',
  grille: 'closedEv',
  tail: 'ring',
  x: {oval: true, smile: true},
})

// Two-seat tech pod: high belt, lower roof, one long door glass and a clean quarter light (no folded seam).
const MICRO_POD = plan({
  prof: [
    -1.44, 0.72, 0.76, -1.4, 0.78, 0.82, -1.28, 0.84, 0.88, -1.1, 0.9, 0.94, -0.95, 0.925, 0.97, -0.85, 0.935, 1.12,
    -0.7, 0.94, 1.33, -0.5, 0.945, 1.5, -0.3, 0.95, 1.55, 0.85, 0.96, 1.54, 1.15, 0.965, 1.44, 1.35, 0.95, 1.22, 1.44,
    0.87, 1.0,
  ],
  w: 0.76,
  r: 0.27,
  tw: 0.17,
  wz: [-0.92, 0.95],
  ws: [-0.95, -0.3],
  rg: [1.0, 1.36],
  win: [-0.72, 0.5, 0.6, 0.92],
  tumble: 0.16,
  round: 0.38,
  capW: 0.86,
  roof: 'float',
  head: 'squareBox',
  grille: 'closedEv',
  tail: 'bar',
  x: {drl: 'matrix', doors: 1},
})

const FLAGSHIP = plan({
  prof: [
    -2.59, 0.82, 0.87, -2.53, 0.92, 0.97, -2.35, 1.0, 1.04, -2.0, 1.05, 1.085, -1.5, 1.08, 1.11, -1.25, 1.09, 1.125,
    -1.1, 1.1, 1.24, -0.9, 1.105, 1.45, -0.55, 1.11, 1.7, -0.2, 1.12, 1.8, 1.6, 1.15, 1.8, 2.05, 1.16, 1.76, 2.35, 1.16,
    1.62, 2.5, 1.13, 1.3, 2.59, 1.02, 1.12,
  ],
  w: 0.995,
  r: 0.385,
  wz: [-1.6, 1.52],
  ws: [-1.25, -0.55],
  rg: [2.05, 2.5],
  win: [-0.95, 0.15, 0.27, 1.2, 1.3, 2.05],
  tumble: 0.16,
  capW: 0.84,
  clear: 0.21,
  roof: 'float',
  head: 'starRing',
  grille: 'closedEv',
  tail: 'bar',
  // Clean slick roof: no rails, only the pebble lidar hump at the windshield header.
  x: {lidar: -0.47},
})

const SUV_COUPE = plan({
  prof: [
    -2.38, 0.7, 0.74, -2.33, 0.78, 0.83, -2.15, 0.86, 0.9, -1.8, 0.92, 0.95, -1.3, 0.96, 0.99, -1.05, 0.97, 1.005, -0.9,
    0.98, 1.12, -0.65, 0.99, 1.36, -0.3, 1.0, 1.56, 0.1, 1.01, 1.62, 0.6, 1.02, 1.6, 1.1, 1.035, 1.5, 1.55, 1.045, 1.33,
    1.9, 1.05, 1.17, 2.2, 1.04, 1.1, 2.33, 1.0, 1.05, 2.38, 0.92, 0.98,
  ],
  w: 0.97,
  r: 0.36,
  wz: [-1.45, 1.45],
  ws: [-1.05, -0.3],
  rg: [0.9, 1.9],
  win: [-0.75, 0.12, 0.22, 1.05],
  tumble: 0.24,
  round: 0.55,
  clear: 0.2,
  roof: 'glass',
  archTrim: true,
  head: 'blade',
  grille: 'closedEv',
  tail: 'bar',
  x: {through: true, spoiler: 'duck'},
})

const OFFROAD = plan({
  prof: [
    -2.36, 0.95, 0.98, -2.33, 1.02, 1.05, -2.2, 1.08, 1.11, -1.6, 1.11, 1.135, -1.0, 1.12, 1.14, -0.95, 1.125, 1.3,
    -0.82, 1.13, 1.6, -0.72, 1.135, 1.82, -0.6, 1.14, 1.86, 2.15, 1.15, 1.86, 2.25, 1.15, 1.82, 2.33, 1.1, 1.6, 2.36,
    1.0, 1.4,
  ],
  w: 0.97,
  r: 0.39,
  tw: 0.27,
  wz: [-1.4, 1.35],
  arch: 0.47,
  ws: [-1.0, -0.6],
  rg: [2.2, 2.34],
  win: [-0.85, 0.25, 0.36, 1.3, 1.4, 2.1],
  tumble: 0.07,
  clear: 0.27,
  noseY: 0.36,
  tailY: 0.38,
  round: 0.14,
  capW: 0.94,
  crown: 0.012,
  archTrim: true,
  head: 'roundRetro',
  grille: 'offroadBar',
  tail: 'vertical',
  x: {through: true, spare: 'wheel', guards: true, steps: true, rack: true},
  // Blue plate on the left of the tailgate, clear of the spare (offset right) and fully above the tube bumper.
  tune: {plateR: 0.72, plateRX: -0.46},
})

const BOXY_LITE = plan({
  prof: [
    -2.375, 0.88, 0.92, -2.34, 0.96, 1.0, -2.2, 1.03, 1.065, -1.7, 1.07, 1.1, -1.1, 1.085, 1.115, -1.0, 1.09, 1.25,
    -0.85, 1.095, 1.52, -0.7, 1.1, 1.76, -0.55, 1.105, 1.81, 2.05, 1.12, 1.8, 2.2, 1.12, 1.74, 2.31, 1.08, 1.45, 2.375,
    0.98, 1.25,
  ],
  w: 0.96,
  r: 0.37,
  tw: 0.25,
  wz: [-1.45, 1.4],
  ws: [-1.1, -0.55],
  rg: [2.15, 2.32],
  win: [-0.85, 0.2, 0.3, 1.25, 1.42, 2.0],
  tumble: 0.09,
  clear: 0.23,
  round: 0.16,
  capW: 0.92,
  crown: 0.012,
  roof: 'black',
  archTrim: true,
  head: 'squareBox',
  grille: 'offroadBar',
  tail: 'vertical',
  x: {spare: 'box', skid: true, rails: 'black'},
})

const SUBCOMPACT = plan({
  prof: [
    -2.16, 0.72, 0.76, -2.11, 0.79, 0.84, -1.95, 0.86, 0.9, -1.6, 0.91, 0.94, -1.2, 0.94, 0.965, -1.0, 0.95, 0.98,
    -0.85, 0.96, 1.1, -0.6, 0.97, 1.36, -0.3, 0.98, 1.55, 0, 0.99, 1.6, 0.8, 1.0, 1.58, 1.35, 1.01, 1.5, 1.7, 1.02,
    1.38, 1.95, 1.02, 1.22, 2.08, 0.98, 1.08, 2.16, 0.9, 1.0,
  ],
  w: 0.9,
  r: 0.34,
  wz: [-1.33, 1.3],
  ws: [-1.0, -0.3],
  rg: [1.55, 2.05],
  win: [-0.72, 0.1, 0.2, 0.95],
  tumble: 0.2,
  round: 0.48,
  clear: 0.2,
  roof: 'float',
  archTrim: true,
  head: 'splitTech',
  grille: 'closedEv',
  tail: 'bar',
  x: {spoiler: 'roof'},
})

const LUX_FULL = plan({
  prof: [
    -2.56, 0.92, 0.96, -2.52, 1.01, 1.05, -2.36, 1.08, 1.12, -2.0, 1.12, 1.15, -1.5, 1.14, 1.165, -1.2, 1.15, 1.18,
    -1.05, 1.155, 1.33, -0.85, 1.16, 1.58, -0.6, 1.165, 1.8, -0.35, 1.17, 1.87, 1.9, 1.19, 1.87, 2.25, 1.2, 1.82, 2.42,
    1.2, 1.65, 2.5, 1.17, 1.35, 2.56, 1.06, 1.2,
  ],
  w: 1.0,
  r: 0.39,
  tw: 0.26,
  wz: [-1.55, 1.5],
  ws: [-1.2, -0.5],
  rg: [2.2, 2.48],
  win: [-0.9, 0.2, 0.32, 1.3, 1.4, 2.15],
  tumble: 0.14,
  capW: 0.88,
  round: 0.3,
  clear: 0.24,
  roof: 'black',
  chrome: true,
  head: 'blade',
  grille: 'slat',
  tail: 'bar',
  x: {rails: 'silver', skid: true},
  slats: 3,
})

const EV_TECH = plan({
  prof: [
    -2.425, 0.78, 0.82, -2.37, 0.87, 0.92, -2.2, 0.95, 0.99, -1.85, 1.0, 1.03, -1.35, 1.03, 1.055, -1.1, 1.04, 1.07,
    -0.95, 1.045, 1.19, -0.7, 1.05, 1.44, -0.35, 1.06, 1.64, 0, 1.07, 1.7, 1.2, 1.09, 1.68, 1.7, 1.1, 1.6, 2.05, 1.1,
    1.45, 2.28, 1.08, 1.25, 2.425, 0.98, 1.1,
  ],
  w: 0.98,
  r: 0.37,
  tw: 0.24,
  wz: [-1.5, 1.45],
  ws: [-1.1, -0.35],
  rg: [1.65, 2.2],
  win: [-0.8, 0.12, 0.22, 1.15, 1.22, 1.65],
  tumble: 0.2,
  round: 0.55,
  clear: 0.2,
  roof: 'float',
  head: 'splitTech',
  grille: 'closedEv',
  tail: 'bar',
  x: {lidar: -0.27},
})

const CLASSIC = plan({
  prof: [
    -2.41, 0.84, 0.88, -2.36, 0.93, 0.97, -2.2, 1.0, 1.04, -1.8, 1.05, 1.08, -1.3, 1.07, 1.1, -1.1, 1.08, 1.11, -0.95,
    1.085, 1.23, -0.75, 1.09, 1.46, -0.45, 1.1, 1.68, -0.1, 1.11, 1.74, 1.5, 1.13, 1.72, 1.9, 1.14, 1.64, 2.2, 1.13,
    1.42, 2.34, 1.08, 1.22, 2.41, 0.98, 1.1,
  ],
  w: 0.965,
  r: 0.37,
  tw: 0.24,
  wz: [-1.45, 1.4],
  ws: [-1.1, -0.45],
  rg: [1.85, 2.3],
  win: [-0.85, 0.12, 0.22, 1.05, 1.15, 1.8],
  tumble: 0.19,
  clear: 0.21,
  chrome: true,
  head: 'projector',
  grille: 'trapMesh',
  tail: 'twin',
  x: {rails: 'silver', skid: true, drl: 'L'},
  gw: 0.98,
  slats: 4,
})

const MPV_EXEC = plan({
  prof: [
    -2.61, 0.78, 0.82, -2.56, 0.88, 0.93, -2.4, 0.97, 1.01, -2.15, 1.02, 1.06, -1.8, 1.04, 1.09, -1.65, 1.05, 1.25,
    -1.45, 1.055, 1.48, -1.2, 1.06, 1.7, -0.9, 1.065, 1.83, -0.6, 1.07, 1.85, 2.1, 1.09, 1.85, 2.35, 1.1, 1.8, 2.5,
    1.09, 1.55, 2.61, 1.0, 1.2,
  ],
  w: 0.97,
  r: 0.345,
  wz: [-1.6, 1.48],
  ws: [-1.8, -0.6],
  rg: [2.3, 2.55],
  win: [-1.55, -0.5, -0.42, 0.85, 0.95, 2.15],
  tumble: 0.14,
  capW: 0.86,
  round: 0.35,
  roof: 'float',
  chrome: true,
  head: 'blade',
  grille: 'waterfall',
  tail: 'wing',
  x: {privacy: -0.42, drl: 'seven'},
  // Big upright chrome mouth over ~65 % of the nose and the full lower face, flanked by sharp 「7」 lamp sets.
  tune: {
    head: {x: 0.68, y: 0.7, w: 0.2, h: 0.1},
    grille: {y: 0.52, w: 1.08, h: 0.26, slats: 17},
    plateF: 0.37,
  },
})

const MPV_FAMILY = plan({
  prof: [
    -2.54, 0.72, 0.76, -2.49, 0.81, 0.86, -2.33, 0.9, 0.94, -2.05, 0.96, 0.99, -1.7, 0.99, 1.02, -1.5, 1.0, 1.18, -1.2,
    1.01, 1.46, -0.85, 1.02, 1.68, -0.45, 1.03, 1.77, 0, 1.04, 1.78, 1.9, 1.06, 1.76, 2.25, 1.07, 1.66, 2.43, 1.05, 1.4,
    2.54, 0.96, 1.15,
  ],
  w: 0.96,
  r: 0.34,
  wz: [-1.55, 1.45],
  ws: [-1.7, -0.6],
  rg: [2.2, 2.45],
  win: [-1.45, -0.4, -0.32, 0.9, 0.98, 2.15],
  tumble: 0.17,
  round: 0.5,
  head: 'projector',
  grille: 'slat',
  tail: 'bar',
  x: {drl: 'L'},
})

const VAN = plan({
  prof: [
    -2.44, 0.78, 0.82, -2.4, 0.86, 0.9, -2.28, 0.93, 0.97, -2.05, 0.98, 1.02, -1.8, 1.0, 1.04, -1.68, 1.01, 1.2, -1.5,
    1.015, 1.5, -1.3, 1.02, 1.8, -1.1, 1.025, 1.93, -0.9, 1.03, 1.95, 2.3, 1.05, 1.95, 2.38, 1.05, 1.9, 2.44, 1.0, 1.8,
  ],
  w: 0.9,
  r: 0.31,
  tw: 0.2,
  wz: [-1.4, 1.5],
  ws: [-1.8, -0.9],
  rg: [2.3, 2.42],
  win: [-1.55, -0.75],
  tumble: 0.07,
  round: 0.2,
  capW: 0.92,
  crown: 0.012,
  head: 'projector',
  grille: 'slat',
  tail: 'vertical',
  x: {halogen: true, rearDoors: true, doors: 1},
})

const PICKUP_PROF = [
  -2.64, 0.98, 1.02, -2.6, 1.05, 1.09, -2.45, 1.11, 1.15, -2.0, 1.15, 1.18, -1.3, 1.17, 1.2, -1.15, 1.175, 1.35, -0.95,
  1.18, 1.6, -0.75, 1.185, 1.8, -0.6, 1.19, 1.86, 0.8, 1.2, 1.86, 0.9, 1.2, 1.8, 0.95, 1.2, 1.7, 1.0, 1.2, 1.24, 2.6,
  1.2, 1.24, 2.64, 1.15, 1.2,
]
// Single cab + long tool bed: the cab ends right behind the B-pillar, the bed runs ~2.75 m to the tail.
const PICKUP_UTIL_PROF = [
  -2.64, 0.98, 1.02, -2.6, 1.05, 1.09, -2.45, 1.11, 1.15, -2.0, 1.15, 1.18, -1.3, 1.17, 1.2, -1.15, 1.175, 1.35, -0.95,
  1.18, 1.6, -0.75, 1.185, 1.8, -0.6, 1.19, 1.86, -0.32, 1.2, 1.86, -0.26, 1.2, 1.8, -0.21, 1.2, 1.7, -0.16, 1.2, 1.24,
  2.6, 1.2, 1.24, 2.64, 1.15, 1.2,
]
const pickup = (util: boolean) =>
  plan({
    prof: util ? PICKUP_UTIL_PROF : PICKUP_PROF,
    w: 0.98,
    r: 0.39,
    tw: 0.27,
    wz: [-1.7, 1.55],
    arch: 0.46,
    ws: [-1.3, -0.6],
    rg: util ? [-0.3, -0.21] : [0.84, 0.95],
    roofZ: util ? [-0.6, -0.3] : [-0.6, 0.84],
    win: util ? [-0.95, -0.36] : [-0.95, 0.05, 0.15, 0.8],
    tumble: 0.1,
    clear: 0.28,
    noseY: 0.38,
    tailY: 0.4,
    round: 0.22,
    capW: 0.92,
    crown: 0.012,
    archTrim: true,
    head: 'projector',
    grille: util ? 'slat' : 'hexMesh',
    tail: 'vertical',
    // Floor 0.8: a 40 cm deep bed under the 1.2 m rail.
    bed: {z: util ? -0.21 : 0.95, floor: 0.8},
    x: util
      ? {guards: true, toolbox: true, beacon: true, warnBar: true, halogen: true, doors: 1}
      : {steps: true, rollbar: true, drl: 'L'},
    slats: util ? 3 : 2,
  })

const MINIBUS = plan({
  prof: [
    -2.925, 1.0, 1.04, -2.89, 1.08, 1.12, -2.8, 1.12, 1.25, -2.65, 1.14, 1.7, -2.45, 1.16, 2.2, -2.2, 1.18, 2.48, -1.9,
    1.19, 2.55, 2.6, 1.2, 2.55, 2.8, 1.2, 2.48, 2.9, 1.17, 2.3, 2.925, 1.1, 2.1,
  ],
  w: 1.0,
  // Real minibus wheels (Ø 0.86 m) under smooth arches.
  r: 0.43,
  tw: 0.26,
  wz: [-1.75, 1.6],
  ws: [-2.85, -2.2],
  rg: [2.6, 2.9],
  roofZ: [-2.2, 2.6],
  // Driver window, kerb-side door glass fully behind the front arch (busDoor starts at wz + arch + 0.09), then
  // four passenger bays with clear pillars.
  win: [-2.15, -1.27, -1.17, -0.6, -0.52, 0.24, 0.32, 1.1, 1.18, 1.96, 2.04, 2.55],
  tumble: 0.1,
  clear: 0.26,
  noseY: 0.32,
  tailY: 0.34,
  round: 0.35,
  capW: 0.9,
  crown: 0.015,
  head: 'projector',
  grille: 'slat',
  tail: 'vertical',
  x: {ac: true, busDoor: true, busMirror: true, doors: 1},
  slats: 3,
})

/** Cab-over trucks are assembled from parts (no lofted shell); wheel layout only. */
export const CABOVER = {
  truck: {r: 0.36, tw: 0.24, track: 0.8, wz: [-1.75, 1.25] as const},
  truck_flatbed: {r: 0.31, tw: 0.2, track: 0.69, wz: [-1.67, 1.2] as const},
} as const
export type CabOverKind = keyof typeof CABOVER
export const isCabOver = (k: CarKind): k is CabOverKind => k === 'truck' || k === 'truck_flatbed'

const SHAPES: Partial<Record<CarKind, Shape>> = {
  sedan: SEDAN,
  taxi_ev: SEDAN,
  taxi_ice: SEDAN,
  police: SEDAN,
  sedan_exec: EXEC,
  sedan_lux: LUX,
  sedan_sport: SPORT,
  sedan_ev_fast: EVFAST,
  hatch_compact: HATCH,
  wagon_gt: WAGON,
  coupe_sports: COUPE,
  retro_mini: MINI,
  micro_box: MICRO_BOX,
  micro_round: MICRO_ROUND,
  micro_pod: MICRO_POD,
  suv: SUV,
  suv_flagship: FLAGSHIP,
  suv_coupe: SUV_COUPE,
  suv_offroad: OFFROAD,
  suv_boxy_lite: BOXY_LITE,
  suv_subcompact: SUBCOMPACT,
  suv_lux_full: LUX_FULL,
  suv_ev_tech: EV_TECH,
  suv_classic: CLASSIC,
  mpv: MPV,
  mpv_exec: MPV_EXEC,
  mpv_family: MPV_FAMILY,
  van_cargo: VAN,
  pickup_crew: pickup(false),
  pickup_util: pickup(true),
  minibus_tour: MINIBUS,
}

/** Lofted shape of a car kind (cab-over trucks fall back to the sedan for profile queries). */
export function shapeOf(kind: CarKind): Shape {
  return SHAPES[kind] ?? SEDAN
}

// ---------------------------------------------------------------------------------------------------------------
// Parts that hug the built shell surface (computed from the same station rings, so they never float or clip).

const LINER = 0x101113,
  MOULDING = 0x26292e

/**
 * Dark wheel-well cavity: arch skin facing the tyre plus an inner wall behind it, so no hollow body shows.
 * Every arc point is clamped inside the built shell (below the sill the cavity follows the underside tuck).
 */
export function wheelLiner(sh: Shape, s: -1 | 1, wz: number): T.BufferGeometry {
  const soup = new TriSoup(),
    r = sh.arch - 0.012,
    segs = 7,
    a0 = -0.18,
    a1 = Math.PI + 0.18
  const xIn = sh.track - 0.16,
    xOut = at(sh, wz, 4) - 0.005
  const pts = Array.from({length: segs + 1}, (_, i) => {
    const a = a0 + ((a1 - a0) * i) / segs,
      y = sh.r + Math.sin(a) * r,
      z = wz - Math.cos(a) * r
    const x1 = Math.min(xOut, sideX(sh, z, y) - 0.008)
    return {a, y, z, x0: Math.min(xIn, x1 - 0.03), x1}
  })
  const p = (i: number, x: 'x0' | 'x1'): V3 => [s * pts[i][x], pts[i].y, pts[i].z]
  const hub: V3 = [s * Math.min(...pts.map(q => q.x0)), sh.r, wz]
  for (let i = 0; i < segs; i++) {
    const tm = (pts[i].a + pts[i + 1].a) / 2
    soup.quad(p(i, 'x0'), p(i, 'x1'), p(i + 1, 'x1'), p(i + 1, 'x0'), [0, -Math.sin(tm), Math.cos(tm)], LINER, M.TRIM)
    if (s > 0) soup.tri(hub, p(i, 'x0'), p(i + 1, 'x0'), LINER, M.TRIM)
    else soup.tri(hub, p(i + 1, 'x0'), p(i, 'x0'), LINER, M.TRIM)
  }
  return soup.build(60)
}

/**
 * Arch moulding: a black band riding exactly on the built opening edge (the shell's sill polyline through the
 * arch stations), standing 12–14 mm proud with closed lips and end caps. Off-roaders get a wide flared band.
 */
export function archMoulding(sh: Shape, s: -1 | 1, wz: number): T.BufferGeometry {
  const soup = new TriSoup(),
    band = sh.r > 0.38 ? 0.08 : 0.048,
    proud = sh.r > 0.38 ? 0.03 : 0.013,
    lip = proud - 0.002,
    zs = sh.st.map(t => t[0])
  const lo = Math.max(zs[1] + 0.04, wz - sh.arch),
    hi = Math.min(zs[zs.length - 2] - 0.04, wz + sh.arch)
  const archZ = [lo, ...zs.filter(z => z > lo + 0.02 && z < hi - 0.02), hi]
  const inner = archZ.map(z => [z, sillY(sh, z) + 0.004] as const)
  const sillLo = inner[0][1],
    sillHi = inner[inner.length - 1][1]
  const outer = inner.map(([z, y], i) => {
    if (i === 0) return [Math.max(zs[1] + 0.02, z - band), sillLo] as const
    if (i === inner.length - 1) return [Math.min(zs[zs.length - 2] - 0.02, z + band), sillHi] as const
    let nz = 0,
      ny = 0
    for (const j of [i - 1, i]) {
      const dz = inner[j + 1][0] - inner[j][0],
        dy = inner[j + 1][1] - inner[j][1],
        l = Math.hypot(dz, dy) || 1
      nz -= dy / l
      ny += dz / l
    }
    const l = Math.hypot(nz, ny) || 1,
      oz = z + (nz / l) * band
    // The flare never hangs below the rocker / underside line.
    return [oz, Math.max(y + (ny / l) * band, at(sh, oz, 1) + 0.06)] as const
  })
  const pt = ([z, y]: readonly [number, number], off: number): V3 => [s * (sideX(sh, z, y) + off), y, z]
  const tr = (a: V3, b: V3, c: V3, d: V3, out: V3) => soup.quad(a, b, c, d, out, MOULDING, M.TRIM)
  for (let i = 0; i < inner.length - 1; i++) {
    const a = inner[i],
      b = inner[i + 1],
      oa = outer[i],
      ob = outer[i + 1],
      dz = b[0] - a[0],
      dy = b[1] - a[1]
    tr(pt(a, proud), pt(oa, lip), pt(ob, lip), pt(b, proud), [s, 0, 0])
    tr(pt(oa, lip), pt(oa, 0.001), pt(ob, 0.001), pt(ob, lip), [0, dz, -dy])
    tr(pt(a, proud), pt(a, 0.001), pt(b, 0.001), pt(b, proud), [0, -dz, dy])
  }
  for (const [i, dir] of [
    [0, -1],
    [inner.length - 1, 1],
  ] as const)
    tr(pt(inner[i], proud), pt(outer[i], lip), pt(outer[i], 0.001), pt(inner[i], 0.001), [0, -1, dir * 0.3])
  return soup.build(50)
}

/**
 * Stripe laid on the body side (police belt, taxi door mark, bus door glass). `rise` (m per m of z) slants the
 * band; `cut` (m) shears both ends forward so a slanted band ends in clean diagonal cuts, not square blocks.
 */
export function sideStrip(
  sh: Shape,
  s: -1 | 1,
  z0: number,
  z1: number,
  y0: number,
  y1: number,
  color: number,
  off = 0.005,
  cls: VehicleMatClass = M.PAINT,
  rise = 0,
  cut = 0,
): T.BufferGeometry {
  const soup = new TriSoup(),
    L = z1 - z0,
    ts = [0, ...sh.st.map(t => (t[0] - z0) / L).filter(t => t > 0.01 && t < 0.99), 1]
  const p = (z: number, y: number): V3 => {
    const yy = y + rise * (z - z0)
    return [s * (sideX(sh, z, yy) + off), yy, z]
  }
  // Subdivide vertically on tall bands (e.g. minibus door glass/seams) so quads follow the curved body side.
  const rows = y1 - y0 > 0.14 ? 4 : 1
  for (let i = 0; i < ts.length - 1; i++) {
    const a = z0 + ts[i] * L,
      b = z0 + ts[i + 1] * L
    for (let r = 0; r < rows; r++) {
      const f0 = r / rows,
        f1 = (r + 1) / rows
      const ya = y0 + (y1 - y0) * f0,
        yb = y0 + (y1 - y0) * f1
      const c0 = cut * f0,
        c1 = cut * f1
      soup.quad(p(a + c0, ya), p(a + c1, yb), p(b + c1, yb), p(b + c0, ya), [s, 0, 0], color, cls)
    }
  }
  return soup.build(30, true)
}

/**
 * Raised window-post appliqué on the greenhouse between z0 and z1 (B / C pillars, bus posts): follows the built
 * ring from the belt (point 4) to the roof rail (point 8) 6 mm proud, with closed end walls — a solid strip
 * between two panes, not a painted-on line.
 */
export function pillarTrim(sh: Shape, s: -1 | 1, z0: number, z1: number, color: number): T.BufferGeometry {
  const soup = new TriSoup(),
    J = [4, 6, 7] as const,
    zs = [z0, ...sh.st.map(t => t[0]).filter(z => z > z0 + 0.005 && z < z1 - 0.005), z1]
  const rows = zs.map(z => {
    const p = builtSide(sh, z)
    return J.map((j, k) => {
      // Outward ring normal: the tangent runs up and inward, (dx, dy) → (dy, −dx).
      const a = p[J[Math.max(0, k - 1)]],
        b = p[J[Math.min(2, k + 1)]],
        l = Math.hypot(b[1] - a[1], a[0] - b[0]) || 1
      const nx = (b[1] - a[1]) / l,
        ny = (a[0] - b[0]) / l
      const base: V3 = [s * p[j][0], p[j][1] - (k === 0 ? 0.004 : 0), z]
      return {base, top: [s * (p[j][0] + nx * 0.006), p[j][1] + ny * 0.006, z] as V3, n: [s * nx, ny, 0] as V3}
    })
  })
  for (let i = 0; i < zs.length; i++)
    for (let k = 0; k < 2; k++) {
      const r = rows[i],
        q = rows[i + 1]
      if (q) soup.quad(r[k].top, r[k + 1].top, q[k + 1].top, q[k].top, r[k].n, color, M.TRIM)
      if (i === 0 || !q) soup.quad(r[k].base, r[k].top, r[k + 1].top, r[k + 1].base, [0, 0, q ? -1 : 1], color, M.TRIM)
    }
  return soup.build(30, true)
}
