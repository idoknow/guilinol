import * as T from 'three'
import {VEHICLE_MAT as M, type VehicleMatClass} from '../look/vehicle-material'
import {PartKit, TriSoup, fenderArc, frustumBox, latheX, mirrorX, plateStrokes, type V3} from './vehicle-parts'

// IDOK-1042 桂林街头汽车精模：出租车（新能源宝蓝银裙 / 燃油枣红）、家用三厢轿车、紧凑 SUV、五菱宏光系 MPV、
// 警车与轻卡。车身是按站位（z 截面）放样的一整张光滑壳，玻璃、窗框、A 柱、轮拱黑塑料都按四边形分类上色，
// 不另叠玻璃片（零 z-fighting）；灯组、格栅、牌照、后视镜、门把手、SUV 轮眉、涂装色带等小件用硬边零件或
// 贴着车壳表面计算的贴片合并进同一个 draw call。
// 灯组一律平贴在车头 / 车尾端面（z = 首尾站位）上：熏黑灯腔 + 镀铬反光圈 + 透镜 + LED 日行灯带，
// 各层沿法线错开 ≥ 2 mm，不穿车壳、不浮空、不 z-fighting。
// 坐标：车头朝 −Z，轮胎最低点 y = 0，未乘 CAR_SCALE（与 createDynamicCar 的轮位同一坐标系）。
// 顶点属性统一为 position / normal / color / aMat（见 web/src/look/vehicle-material.ts）。

export type CarKind = 'sedan' | 'taxi_ev' | 'taxi_ice' | 'police' | 'suv' | 'mpv' | 'truck'
export const CAR_KINDS: readonly CarKind[] = ['sedan', 'taxi_ev', 'taxi_ice', 'police', 'suv', 'mpv', 'truck']

/** Player / parked walk sedan finishes: pearl white, deep-sea blue, metallic silver, jujube red. */
export const WALK_SEDAN_PAINTS = [0xe8e9e6, 0x24436e, 0xbdc0c4, 0x8e292b] as const

const C = {
  tire: 0x1d1f22,
  liner: 0x101113,
  under: 0x16181b,
  trim: 0x26292e,
  gloss: 0x15181c,
  chrome: 0xcdd2d8,
  smoke: 0x1a1d21,
  alloy: 0xcdd2d8,
  alloyGrey: 0x9aa1a8,
  barrel: 0x23262a,
  disc: 0xb9bec3,
  caliper: 0x5b6067,
  steel: 0x8e959c,
  glassF: 0x1e2a32,
  glassS: 0x12171d,
  mirror: 0xa9bfcb,
  led: 0xebf4ff,
  halogen: 0xffe8ba,
  tail: 0xc8161d,
  brake: 0xe41f1a,
  amber: 0xff8c1a,
  reverse: 0xefeee8,
  plateBlue: 0x1f4f9e,
  plateGreenTop: 0xd0e0d4,
  plateGreenMid: 0x8bc09a,
  plateGreen: 0x2ba45b,
  plateYellow: 0xd4a634,
  plateWhite: 0xf3f3f0,
  plateFrame: 0xe8eaec,
  plateBlack: 0x15171a,
  plateInk: 0xf4f6f8,
  plateInkDark: 0x2a2e33,
  plateRed: 0xc22a25,
  taxiBlue: 0x1f5db8,
  taxiSilver: 0xc2c7cc,
  taxiYellow: 0xf2b632,
  taxiRed: 0x842225,
  cream: 0xe8e0cc,
  signShell: 0xf4f4f0,
  signGreen: 0x16e266,
  signRed: 0xf2321e,
  policeWhite: 0xf2f2ee,
  policeBlue: 0x1f4f9c,
  policeRed: 0xe8342e,
  policeLamp: 0x2f62e8,
  cargo: 0xd9dcdc,
  cargoRib: 0xb3b8bb,
  jade: 0x2f7d6e,
  stripeBlue: 0x2357a8,
}

/** Lightbar lens colours: traffic maps these to the red / blue flash channels. */
export const POLICE_LENS = {red: C.policeRed, blue: C.policeLamp} as const

// Station: z, yBot (underside), yBelt (window line / hood edge), yTop (roof, hood or deck centre),
// wBot, wMax (door bulge), wBelt, wTop (half widths).
type Station = readonly [number, number, number, number, number, number, number, number]
type Zone = readonly [number, number, 'glass' | 'pillar']
interface Feat {
  /** Headlamp on the nose cap: centre x (abs), y, width, height. */
  head: {x: number; y: number; w: number; h: number}
  grille: {y: number; w: number; h: number; slats: number}
  intake: {y: number; w: number; h: number}
  fogY: number
  plateF: number
  plateR: number
  /** Tail lamp on the tail cap; `bar` is the height of the through-type light bar (0 = none). */
  tail: {x: number; y: number; w: number; h: number; bar: number; vertical?: boolean}
  bumperR: number
  mirror: {x: number; y: number; z: number}
  handles: {y: number; z: readonly number[]}
  wiperZ: number
  fin?: number
}
interface Shape {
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
  zones: readonly Zone[]
  /** SUV: narrow raised black arch mouldings around the wheel openings (body sides stay painted). */
  archTrim: boolean
  chrome: boolean
  floatRoof: boolean
  segs: number
  spoke: number
  feat: Feat
}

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
  zones: [
    [-0.55, 0.06, 'glass'],
    [0.06, 0.16, 'pillar'],
    [0.16, 0.92, 'glass'],
  ],
  archTrim: false,
  chrome: true,
  floatRoof: false,
  segs: 18,
  spoke: C.alloy,
  feat: {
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
  },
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
  zones: [
    [-0.52, 0.08, 'glass'],
    [0.08, 0.18, 'pillar'],
    [0.18, 0.8, 'glass'],
    [0.8, 0.92, 'pillar'],
    [0.92, 1.5, 'glass'],
  ],
  archTrim: true,
  chrome: false,
  floatRoof: true,
  segs: 18,
  spoke: C.alloy,
  feat: {
    head: {x: 0.52, y: 0.69, w: 0.3, h: 0.085},
    grille: {y: 0.565, w: 0.74, h: 0.16, slats: 2},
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
  zones: [
    [-1.4, -0.42, 'glass'],
    [-0.42, -0.32, 'pillar'],
    [-0.32, 0.62, 'glass'],
    [0.62, 0.72, 'pillar'],
    [0.72, 1.86, 'glass'],
  ],
  archTrim: false,
  chrome: false,
  floatRoof: false,
  segs: 18,
  spoke: C.alloyGrey,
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
}

function shapeOf(kind: CarKind): Shape {
  return kind === 'suv' ? SUV : kind === 'mpv' ? MPV : SEDAN
}

/** Wheel layout (pre-scale): centre height = radius, track = |x| of the wheel centre, wz = [front, rear]. */
export function carLayout(kind: CarKind) {
  if (kind === 'truck') return {r: TRUCK.r, tw: 0.24, track: TRUCK.track, wz: TRUCK.wz} as const
  const s = shapeOf(kind)
  return {r: s.r, tw: s.tw, track: s.track, wz: s.wz} as const
}

/** Linear lookup of one station column (1..7) at z. */
function at(sh: Shape, z: number, col: number) {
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
function roofY(sh: Shape, z: number) {
  const y = at(sh, z, 3)
  return y + (y > 1.02 ? sh.crown : sh.crown * 0.65)
}
function stationAt(sh: Shape, z: number): Station {
  return [z, at(sh, z, 1), at(sh, z, 2), at(sh, z, 3), at(sh, z, 4), at(sh, z, 5), at(sh, z, 6), at(sh, z, 7)]
}

/** One side of a station ring (x >= 0), 10 points from the underside edge to the roof centre line. */
function ringSide(sh: Shape, s: Station): [number, number][] {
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
  const wMax = wMax0 + fl,
    gh = Math.max(0, yTop - yBelt),
    crown = yTop > 1.02 ? sh.crown : sh.crown * 0.65
  const yShoulder = Math.max(ySill + 0.03, yBelt - Math.min(0.12, (yBelt - ySill) * 0.4))
  const yLow = ySill + (yShoulder - ySill) * 0.45
  // Keep the wheel-arch opening flush on the outer fender sheet instead of tucking 8-9 cm inward to wBot:
  // eliminates radial origami normal smudges above MPV/SUV/sedan wheel arches.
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

/**
 * Ring side as the shell is actually built: the linear blend of the two neighbouring station rings. Near the
 * wheel arches this differs from ringSide(stationAt(z)) (which follows the true arch circle), because the
 * shell's opening edge is the polyline through the station sills.
 */
function builtSide(sh: Shape, z: number): [number, number][] {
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
function sillY(sh: Shape, z: number) {
  return builtSide(sh, z)[1][1]
}

/** Outer x of the built body side at (z, y), from the underside tuck (ring point 0) up to the belt line. */
function sideX(sh: Shape, z: number, y: number): number {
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
 * Right-hand body cross-section (x >= 0) of a car at z, from the sill (index 0) up to the roof edge (index 7):
 * sill, lower door, shoulder crease, belt line, then four greenhouse points. Used by the taxi ride's opening door.
 */
export function carSideProfile(kind: CarKind, z: number): [number, number][] {
  const sh = shapeOf(kind === 'truck' ? 'sedan' : kind)
  return ringSide(sh, stationAt(sh, z)).slice(1, 9)
}

/** Paint for one shell quad: `lo` is the ring tag of its lower edge (-1 underside … 10 roof). */
type Paint = (lo: number, y: number, z: number) => number

function livery(kind: CarKind, paint: number, far: boolean): Paint {
  switch (kind) {
    case 'taxi_ev':
      // 宝蓝车身 + 金属银灰下裙（分界沿 tag 2 腰下折线，车头车尾端面是两条平直斜线）；后门一块原创暖黄几何色块。
      return (lo, _y, z) => (lo <= 1 ? C.taxiSilver : lo === 2 && z > 0.16 && z < 0.92 ? C.taxiYellow : C.taxiBlue)
    case 'taxi_ice':
      // 经典枣红金属漆通体；前门的蓝白小标识条是单独的贴面色带（extras）。
      return () => C.taxiRed
    case 'police':
      // 白车身；近景的深蓝腰线是一条等高平直贴面色带（extras），远景用 tag 1 色带代替。
      return (lo, _y, z) => (far && lo === 1 && Math.abs(z) < 2.1 ? C.policeBlue : C.policeWhite)
    default:
      return () => paint
  }
}

/** Colour and material class of one shell quad; `lo`/`hi` are the ring tags of its two edges (-1 underside, 10 roof). */
function quadClass(sh: Shape, lo: number, hi: number, zm: number, ym: number, paint: Paint): [number, VehicleMatClass] {
  const body = (): [number, VehicleMatClass] => [paint(lo, ym, zm), M.PAINT]
  if (lo < 0) return [C.under, M.TRIM]
  if (lo === 0) return [C.trim, M.TRIM]
  if (lo <= 3) return body()
  const zone = sh.zones.find(([a, b]) => zm > a && zm < b)?.[2]
  const roof = zm > sh.ws[0] && zm < sh.ws[1] ? 'ws' : zm > sh.rg[0] && zm < sh.rg[1] ? 'rg' : undefined
  if (lo === 4 && hi === 5) return zone === 'glass' ? (sh.chrome ? [C.chrome, M.METAL] : [C.gloss, M.TRIM]) : body()
  if (lo === 4 || lo === 5 || lo === 6) {
    if (zone === 'glass') return [C.glassS, M.GLASS]
    // Pillars and the A-pillar wedge between windshield and front door glass are gloss black, so the
    // greenhouse reads as one continuous glass band instead of painted triangles wedged into the gaps.
    if (zone === 'pillar' || roof === 'ws') return [C.gloss, M.TRIM]
    return body()
  }
  if (lo === 7 && hi === 8) return sh.floatRoof && (zone || roof === 'ws') ? [C.gloss, M.TRIM] : body()
  if (roof === 'ws') return [C.glassF, M.GLASS]
  if (roof === 'rg') return [C.glassS, M.GLASS]
  return body()
}

const NEAR_TAGS = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9] as const
const FAR_TAGS = [0, 1, 3, 4, 7, 9] as const

/** Lofted body shell: one closed ring per station, smooth normals with crisp creases, capped nose and tail. */
function shell(sh: Shape, far: boolean, paint: Paint): T.BufferGeometry {
  const tags: readonly number[] = far ? FAR_TAGS : NEAR_TAGS,
    n = tags.length
  const sts = (far ? sh.far : sh.st.map((_, i) => i)).map(i => sh.st[i])
  const rings = sts.map(s => {
    const all = ringSide(sh, s),
      side = tags.map(t => all[t])
    return [
      ...side.map(([x, y]) => [x, y, s[0]] as V3),
      ...side
        .slice()
        .reverse()
        .map(([x, y]) => [-x, y, s[0]] as V3),
    ]
  })
  const soup = new TriSoup(),
    m = 2 * n
  const tagOf = (q: number): [number, number] => {
    if (q < n - 1) return [tags[q], tags[q + 1]]
    if (q === n - 1) return [10, 10]
    if (q < m - 1) return [tags[m - 2 - q], tags[m - 1 - q]]
    return [-1, -1]
  }
  for (let i = 0; i < rings.length - 1; i++) {
    const r0 = rings[i],
      r1 = rings[i + 1],
      yc = (sts[i][1] + sts[i][3]) / 2
    for (let q = 0; q < m; q++) {
      const q1 = (q + 1) % m,
        [lo, hi] = tagOf(q)
      const a = r0[q],
        b = r0[q1],
        c = r1[q1],
        d = r1[q]
      const mx = (a[0] + b[0] + c[0] + d[0]) / 4,
        my = (a[1] + b[1] + c[1] + d[1]) / 4,
        mz = (a[2] + c[2]) / 2
      const out: V3 = lo === 10 ? [0, 1, 0] : lo === -1 ? [0, -1, 0] : [mx, my - yc, 0]
      const [color, cls] = quadClass(sh, lo, hi, mz, my, paint)
      soup.quad(a, b, c, d, out, color, cls)
    }
  }
  // Nose and tail caps: every fan triangle takes the body paint of its rim edge (no dark underside wedge
  // showing under the plates); two-tone liveries split along straight lines from the rim to the centre.
  for (const [ring, s, dir] of [
    [rings[0], sts[0], -1],
    [rings[rings.length - 1], sts[sts.length - 1], 1],
  ] as const) {
    const centre: V3 = [0, (s[1] + s[3]) / 2, s[0]]
    for (let q = 0; q < m; q++) {
      const a = ring[q],
        b = ring[(q + 1) % m]
      const ux = a[0] - centre[0],
        uy = a[1] - centre[1],
        vx = b[0] - centre[0],
        vy = b[1] - centre[1]
      const color = paint(tagOf(q)[0], (a[1] + b[1]) / 2, s[0])
      if ((ux * vy - uy * vx) * dir >= 0) soup.tri(centre, a, b, color, M.PAINT)
      else soup.tri(centre, b, a, color, M.PAINT)
    }
  }
  // 34°: hood, fender and arch folds stay crisp instead of averaging into dark smudges.
  return soup.build(34)
}

interface WheelOptions {
  far?: boolean
  caliper?: boolean
  segs?: number
  spoke?: number
  steel?: boolean
}

/** Brake caliper hugging the disc's rear-upper edge (right-hand wheel frame, hub at the origin). */
function caliperPart(k: PartKit, R: number, hw: number) {
  k.box(0.032, R * 0.15, R * 0.3, hw - 0.056, R * 0.38, R * 0.27, C.caliper, M.METAL, 0.66)
}

/** Right-hand wheel centred on its hub, axle along X, outer face toward +X. Near alloy: 306 tris (18 segments). */
function wheel(R: number, W: number, o: WheelOptions = {}): T.BufferGeometry {
  const k = new PartKit(),
    hw = W / 2,
    segs = o.segs ?? 18
  if (o.far) {
    k.cyl(R, R, W, 8, 0, 0, 0, C.tire, M.RUBBER, 'x', true)
    k.add(new T.CircleGeometry(R * 0.64, 6).rotateY(Math.PI / 2), C.alloy, M.METAL, hw + 0.002)
    return k.merge()
  }
  // Tyre with a rounded outer shoulder (inner side simplified: it faces the arch liner). Truck tyres also get
  // a circumferential tread groove in the crown.
  const tyre: [number, number][] = o.steel
    ? [
        [R * 0.8, -hw],
        [R, -0.016],
        [R * 0.968, 0],
        [R, 0.016],
        [R, hw * 0.35],
        [R * 0.955, hw * 0.82],
        [R * 0.7, hw],
      ]
    : [
        [R * 0.8, -hw],
        [R, -hw * 0.5],
        [R, hw * 0.35],
        [R * 0.955, hw * 0.82],
        [R * 0.7, hw],
      ]
  k.add(latheX(tyre, segs, 50), C.tire, M.RUBBER)
  // Polished rim lip, then a deep dark barrel: the spokes sit in front of it, so the face reads concave.
  k.add(
    latheX(
      [
        [R * 0.7, hw],
        [R * 0.63, hw + 0.003],
      ],
      segs,
      60,
    ),
    o.steel ? C.steel : C.alloy,
    M.METAL,
  )
  k.add(new T.CircleGeometry(R * 0.64, segs).rotateY(Math.PI / 2), C.barrel, M.TRIM, hw - 0.075)
  if (o.steel) {
    // Light-truck steel wheel: dished disc with five vent holes on the cone, raised hub boss and cap.
    k.add(
      latheX(
        [
          [R * 0.63, hw - 0.004],
          [R * 0.36, hw - 0.03],
          [R * 0.2, hw - 0.022],
        ],
        segs,
        40,
      ),
      C.steel,
      M.METAL,
    )
    const slope = Math.atan2(0.026, R * 0.27),
      rh = R * 0.48,
      xh = hw - 0.004 - 0.026 * (0.15 / 0.27) + 0.0015
    for (let i = 0; i < 5; i++) {
      const g = new T.CircleGeometry(R * 0.075, 6)
        .rotateY(Math.PI / 2)
        .rotateZ(-slope)
        .translate(0, rh, 0)
        .rotateX((i * Math.PI * 2) / 5 + 0.3)
      k.add(g, C.barrel, M.TRIM, xh)
    }
    k.cyl(R * 0.2, R * 0.2, 0.03, 8, hw - 0.02, 0, 0, C.steel, M.METAL, 'x', true)
    k.add(new T.CircleGeometry(R * 0.2, 8).rotateY(Math.PI / 2), C.chrome, M.METAL, hw - 0.004)
    return k.merge()
  }
  k.add(new T.CircleGeometry(R * 0.52, segs).rotateY(Math.PI / 2), C.disc, M.METAL, hw - 0.05)
  // Five spokes leaning outward from a recessed hub to the lip.
  for (let i = 0; i < 5; i++) {
    const g = new T.BoxGeometry(0.024, R * 0.52, R * 0.13)
      .translate(0, R * 0.38, 0)
      .rotateZ(-0.16)
      .rotateX((i * Math.PI * 2) / 5 + 0.3)
    k.add(g, o.spoke ?? C.alloy, M.METAL, hw - 0.042)
  }
  k.cyl(R * 0.15, R * 0.17, 0.03, 6, hw - 0.013, 0, 0, C.alloyGrey, M.METAL, 'x', true)
  k.add(new T.CircleGeometry(R * 0.15, 6).rotateY(Math.PI / 2), C.chrome, M.METAL, hw + 0.002)
  if (o.caliper) caliperPart(k, R, hw)
  return k.merge()
}

/** One spinning wheel for the dynamic player car (no caliper: it stays on the knuckle). */
export function buildCarWheel(kind: CarKind, side: -1 | 1): T.BufferGeometry {
  const l = carLayout(kind),
    sh = kind === 'truck' ? SEDAN : shapeOf(kind)
  const g = wheel(l.r, l.tw, {segs: sh.segs, spoke: sh.spoke, steel: kind === 'truck'})
  return side < 0 ? mirrorX(g) : g
}

/** Brake caliper for the dynamic car, in the wheel's steering frame (right-hand side; mirror x for the left). */
export function carCaliper(kind: CarKind): T.BufferGeometry {
  const l = carLayout(kind),
    k = new PartKit()
  caliperPart(k, l.r, l.tw / 2)
  return k.merge()
}

/** Flat one-sided quad facing +z (dir 1) or −z (dir −1): plate glyphs, lamp cores, DRL strips. */
function face(
  k: PartKit,
  w: number,
  h: number,
  x: number,
  y: number,
  z: number,
  dir: number,
  color: number,
  cls: VehicleMatClass,
) {
  const g = new T.PlaneGeometry(w, h)
  if (dir < 0) g.rotateY(Math.PI)
  k.add(g, color, cls, x, y, z)
}

type PlateKind = 'blue' | 'green' | 'yellow' | 'police'

/** Plate text per kind (original stroke font, `PLATE_GLYPHS`): 桂C, separator dot, then the serial. */
const PLATE_TEXT: Record<PlateKind, string> = {
  blue: '桂C·D3851',
  green: '桂C·D38561',
  yellow: '桂C·T3681',
  police: '桂C·1381警',
}

/**
 * Stroke glyphs laid flat on the plate (read left to right from outside): every stroke is one quad on the
 * shared vehicle material, so the plate adds no draw call. `last` tints the final character (police mark).
 */
function plateGlyphs(k: PartKit, text: string, y: number, z: number, dir: number, ink: number, last: number) {
  const n = [...text].filter(ch => ch !== '·').length,
    pitch = n === 8 ? 0.045 : 0.051
  for (const s of plateStrokes(text, pitch * 0.78, 0.078, pitch, 0.018)) {
    face(k, s.w, s.h, s.x * dir, y + s.y, z, dir, s.i === n - 1 ? last : ink, M.TRIM)
  }
}

/**
 * Guilin C plate standing proud of the surface at `zs` (dir = outward ±z): raised frame, background,
 * segmented glyph blocks. Blue 7-digit (white rim + white glyphs), green 8-digit NEV (pale-to-emerald
 * stepped background, black rim, dark glyphs), yellow light-truck, white police (red last mark).
 */
function plate(k: PartKit, y: number, zs: number, dir: -1 | 1, kind: PlateKind, far: boolean) {
  const z = (o: number) => zs + dir * o
  const bg =
    kind === 'green' ? C.plateGreen : kind === 'yellow' ? C.plateYellow : kind === 'police' ? C.plateWhite : C.plateBlue
  if (far) {
    k.box(0.44, 0.13, 0.012, 0, y, z(0.03), bg, M.TRIM)
    return
  }
  k.box(0.46, 0.15, 0.012, 0, y, z(0.032), kind === 'blue' ? C.plateFrame : C.plateBlack, M.TRIM)
  if (kind === 'green') {
    face(k, 0.43, 0.034, 0, y + 0.0455, z(0.0415), dir, C.plateGreenTop, M.TRIM)
    face(k, 0.43, 0.034, 0, y + 0.0115, z(0.0415), dir, C.plateGreenMid, M.TRIM)
    face(k, 0.43, 0.057, 0, y - 0.034, z(0.0415), dir, C.plateGreen, M.TRIM)
  } else face(k, 0.43, 0.125, 0, y, z(0.0415), dir, bg, M.TRIM)
  const ink = kind === 'blue' ? C.plateInk : C.plateInkDark
  plateGlyphs(k, PLATE_TEXT[kind], y, z(0.0445), dir, ink, kind === 'police' ? C.plateRed : ink)
}

/**
 * Thin flush headlamp on the nose cap (6 mm proud): smoked housing, chrome reflector rings, twin lenses,
 * L-shaped LED DRL, amber; each layer 2 mm in front of the one below. The lamp sits inside the cap outline.
 */
function headLamp(k: PartKit, s: -1 | 1, F: Feat, zf: number, lens: number) {
  const {x, y, w, h} = F.head,
    cx = s * x
  k.box(w, h, 0.012, cx, y, zf, C.smoke, M.TRIM)
  for (const ox of [-0.2, 0.13]) {
    const px = cx + s * w * ox,
      py = y - h * 0.1
    k.add(new T.CircleGeometry(h * 0.33, 8).rotateY(Math.PI), C.chrome, M.METAL, px, py, zf - 0.008)
    k.add(new T.CircleGeometry(h * 0.23, 8).rotateY(Math.PI), lens, M.LAMP, px, py, zf - 0.01)
  }
  face(k, w * 0.86, 0.012, cx - s * w * 0.02, y + h * 0.5 - 0.014, zf - 0.01, -1, C.led, M.LAMP)
  face(k, 0.012, h * 0.55, cx + s * (w / 2 - 0.02), y + h * 0.08, zf - 0.01, -1, C.led, M.LAMP)
  face(k, 0.035, h * 0.3, cx + s * (w / 2 - 0.048), y - h * 0.25, zf - 0.01, -1, C.amber, M.LAMP)
}

/** Thin tail lamp on the tail cap (≤ 1 cm proud): smoked surround, ruby lens block, brake core, reverse window. */
function tailLamp(k: PartKit, s: -1 | 1, F: Feat, zr: number) {
  const {x, y, w, h} = F.tail,
    cx = s * x
  if (F.tail.vertical) {
    // MPV: upright red-over-white clusters with rounded edges, tucked into the tailgate corners.
    k.rbox(w, h, 0.03, 0.012, cx, y, zr + 0.004, C.tail, M.LAMP)
    face(k, w * 0.7, h * 0.24, cx, y - h * 0.3, zr + 0.0215, 1, C.reverse, M.LAMP)
    face(k, w * 0.7, h * 0.3, cx, y + h * 0.18, zr + 0.0215, 1, C.brake, M.LAMP)
    return
  }
  k.box(w + 0.02, h + 0.02, 0.012, cx, y, zr + 0.001, C.smoke, M.TRIM)
  k.box(w, h, 0.012, cx, y, zr + 0.004, C.tail, M.LAMP)
  face(k, w * 0.5, h * 0.38, cx + s * w * 0.14, y + h * 0.12, zr + 0.0115, 1, C.brake, M.LAMP)
  face(k, w * 0.22, h * 0.3, cx - s * w * 0.3, y - h * 0.22, zr + 0.0115, 1, C.reverse, M.LAMP)
}

function details(k: PartKit, kind: CarKind, sh: Shape, far: boolean, paint: Paint) {
  const F = sh.feat,
    zf = sh.st[0][0],
    zr = sh.st[sh.st.length - 1][0]
  const plateKind: PlateKind = kind === 'taxi_ev' || kind === 'suv' ? 'green' : kind === 'police' ? 'police' : 'blue'
  if (far) {
    for (const s of [-1, 1]) k.box(F.head.w, F.head.h, 0.03, s * F.head.x, F.head.y, zf - 0.004, C.led, M.LAMP)
    if (F.tail.vertical)
      for (const s of [-1, 1]) k.box(F.tail.w, F.tail.h, 0.03, s * F.tail.x, F.tail.y, zr + 0.006, C.tail, M.LAMP)
    else k.box(2 * F.tail.x + F.tail.w, F.tail.h, 0.03, 0, F.tail.y, zr + 0.006, C.tail, M.LAMP)
    return
  }
  // Nose (all flush on the cap at z = zf): emblem-free grille with slats, lower intake, lamps, fog lamps, plate.
  k.box(F.grille.w, F.grille.h, 0.03, 0, F.grille.y, zf - 0.002, C.gloss, M.TRIM)
  for (let i = 0; i < F.grille.slats; i++) {
    const y = F.grille.y + (F.grille.slats === 1 ? 0 : (i / (F.grille.slats - 1) - 0.5) * F.grille.h * 0.5)
    k.box(F.grille.w * 0.92, 0.014, 0.012, 0, y, zf - 0.021, C.chrome, M.METAL)
  }
  k.box(F.intake.w, F.intake.h, 0.03, 0, F.intake.y, zf, C.trim, M.TRIM)
  for (const s of [-1, 1] as const) {
    headLamp(k, s, F, zf, kind === 'mpv' ? C.halogen : C.led)
    if (F.fogY)
      k.box(
        0.11,
        0.035,
        0.02,
        s * (F.intake.w / 2 - 0.09),
        F.fogY,
        zf - 0.01,
        kind === 'mpv' ? C.halogen : C.led,
        M.LAMP,
      )
  }
  plate(k, F.plateF, zf, -1, plateKind, false)
  // Tail (flush on the cap at z = zr): lamp clusters, through-type bar, bumper valance, reflectors, plate.
  for (const s of [-1, 1] as const) {
    tailLamp(k, s, F, zr)
    k.box(0.12, 0.025, 0.012, s * (F.tail.x + 0.02), F.bumperR + 0.09, zr + 0.004, C.tail, M.LAMP)
  }
  if (F.tail.bar) k.box(2 * (F.tail.x - F.tail.w / 2) + 0.04, 0.022, 0.012, 0, F.tail.bar, zr + 0.002, C.tail, M.LAMP)
  else k.box(0.4, 0.03, 0.03, 0, roofY(sh, zr - 0.14) - 0.07, zr - 0.115, C.brake, M.LAMP)
  k.box(1.28, 0.12, 0.05, 0, F.bumperR, zr + 0.002, C.trim, M.TRIM)
  if (kind === 'mpv') k.box(0.5, 0.19, 0.01, 0, F.plateR, zr + 0.004, C.trim, M.TRIM)
  plate(k, F.plateR, zr, 1, plateKind, false)
  // Sides: mirrors (black stalk, body-colour shell, mirror glass, LED repeater), door handles, wheel-arch liners.
  for (const s of [-1, 1] as const) {
    const {x, y, z} = F.mirror
    k.box(0.1, 0.028, 0.05, s * (x + 0.03), y, z, C.gloss, M.TRIM)
    k.add(frustumBox(0.15, 0.08, 0.13, 0.07, 0.09), paint(9, y, z), M.PAINT, s * (x + 0.11), y - 0.045, z + 0.01)
    face(k, 0.12, 0.065, s * (x + 0.11), y, z + 0.052, 1, C.mirror, M.GLASS)
    k.box(0.11, 0.012, 0.02, s * (x + 0.11), y - 0.03, z - 0.034, C.amber, M.LAMP)
    for (const hz of F.handles.z)
      k.box(0.022, 0.028, 0.15, s * (sideX(sh, hz, F.handles.y) + 0.008), F.handles.y, hz, C.chrome, M.METAL)
    for (const wz of sh.wz) {
      k.push(liner(sh, s, wz))
      if (sh.archTrim) k.push(archTrim(sh, s, wz))
    }
  }
  for (const wx of [-0.24, 0.2])
    k.box(0.44, 0.012, 0.022, wx, at(sh, F.wiperZ, 3) + 0.014, F.wiperZ, C.gloss, M.TRIM, 0, 0.06, 0)
  if (F.fin !== undefined)
    k.add(frustumBox(0.07, 0.17, 0.02, 0.06, 0.065, 0.04), C.gloss, M.TRIM, 0, roofY(sh, F.fin) - 0.004, F.fin)
}

/**
 * Dark wheel-well cavity: arch skin facing the tyre plus an inner wall behind it, so no hollow body shows.
 * Every arc point is clamped inside the built shell: below the sill the body tucks under toward the floor,
 * and the cavity follows it inward there instead of poking out of the side as a black wedge.
 */
function liner(sh: Shape, s: -1 | 1, wz: number): T.BufferGeometry {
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
    soup.quad(p(i, 'x0'), p(i, 'x1'), p(i + 1, 'x1'), p(i + 1, 'x0'), [0, -Math.sin(tm), Math.cos(tm)], C.liner, M.TRIM)
    if (s > 0) soup.tri(hub, p(i, 'x0'), p(i + 1, 'x0'), C.liner, M.TRIM)
    else soup.tri(hub, p(i + 1, 'x0'), p(i, 'x0'), C.liner, M.TRIM)
  }
  return soup.build(60)
}

/**
 * SUV arch moulding: a ~5 cm black band riding exactly on the built opening edge (the shell's sill polyline
 * through the arch stations, from the last station before the arch to the first one after it), standing
 * 12–14 mm proud with closed top / bottom lips and end caps. It never floats over paint or over the opening.
 */
function archTrim(sh: Shape, s: -1 | 1, wz: number): T.BufferGeometry {
  const soup = new TriSoup(),
    band = 0.048,
    zs = sh.st.map(t => t[0])
  // Stay strictly inside the wheel-arch opening [wz - arch, wz + arch] so the front end never overshoots onto the bumper.
  const lo = Math.max(zs[1] + 0.04, wz - sh.arch),
    hi = Math.min(zs[zs.length - 2] - 0.04, wz + sh.arch)
  const archZ = [lo, ...zs.filter(z => z > lo + 0.02 && z < hi - 0.02), hi]
  const inner = archZ.map(z => [z, sillY(sh, z) + 0.004] as const)
  const sillLo = inner[0][1],
    sillHi = inner[inner.length - 1][1]
  // Outward (away from the wheel) unit normal of the polyline in (z, y), averaged at joints; ends finish vertically on the sill.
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
    const l = Math.hypot(nz, ny) || 1
    return [z + (nz / l) * band, y + (ny / l) * band] as const
  })
  const pt = ([z, y]: readonly [number, number], off: number): V3 => [s * (sideX(sh, z, y) + off), y, z]
  for (let i = 0; i < inner.length - 1; i++) {
    const dz = inner[i + 1][0] - inner[i][0],
      dy = inner[i + 1][1] - inner[i][1]
    const up: V3 = [0, dz, -dy],
      down: V3 = [0, -dz, dy]
    soup.quad(
      pt(inner[i], 0.013),
      pt(outer[i], 0.011),
      pt(outer[i + 1], 0.011),
      pt(inner[i + 1], 0.013),
      [s, 0, 0],
      C.trim,
      M.TRIM,
    )
    soup.quad(
      pt(outer[i], 0.011),
      pt(outer[i], 0.001),
      pt(outer[i + 1], 0.001),
      pt(outer[i + 1], 0.011),
      up,
      C.trim,
      M.TRIM,
    )
    soup.quad(
      pt(inner[i], 0.013),
      pt(inner[i], 0.001),
      pt(inner[i + 1], 0.001),
      pt(inner[i + 1], 0.013),
      down,
      C.trim,
      M.TRIM,
    )
  }
  for (const [i, dir] of [
    [0, -1],
    [inner.length - 1, 1],
  ] as const) {
    soup.quad(
      pt(inner[i], 0.013),
      pt(outer[i], 0.011),
      pt(outer[i], 0.001),
      pt(inner[i], 0.001),
      [0, -1, dir * 0.3],
      C.trim,
      M.TRIM,
    )
  }
  return soup.build(50)
}

/** Straight paint stripe laid on the body side at constant height (police belt, taxi door mark). */
function sideStrip(
  sh: Shape,
  s: -1 | 1,
  z0: number,
  z1: number,
  y0: number,
  y1: number,
  color: number,
  off = 0.005,
): T.BufferGeometry {
  const soup = new TriSoup(),
    zs = [z0, ...sh.st.map(t => t[0]).filter(z => z > z0 + 0.01 && z < z1 - 0.01), z1]
  const p = (z: number, y: number): V3 => [s * (sideX(sh, z, y) + off), y, z]
  for (let i = 0; i < zs.length - 1; i++)
    soup.quad(p(zs[i], y0), p(zs[i], y1), p(zs[i + 1], y1), p(zs[i + 1], y0), [s, 0, 0], color, M.PAINT)
  return soup.build(30)
}

/** Taxi roof sign: dark base, white trapezoid shell, lit front and back faces (green = vacant EV, red = ICE). */
function roofSign(k: PartKit, sh: Shape, band: number, far: boolean) {
  const z = 0.05,
    y = roofY(sh, z),
    wb = 0.6,
    db = 0.28,
    wt = 0.48,
    dt = 0.18,
    h = 0.16,
    y0 = y + 0.02
  if (!far) k.box(0.64, 0.03, 0.32, 0, y + 0.006, z, C.gloss, M.TRIM)
  k.add(frustumBox(wb, db, wt, dt, h), C.signShell, M.TRIM, 0, y0, z)
  const alpha = Math.atan2((db - dt) / 2, h),
    slant = Math.hypot((db - dt) / 2, h)
  for (const d of [-1, 1]) {
    const g = new T.PlaneGeometry(((wb + wt) / 2) * 0.86, slant * 0.56).rotateX(d < 0 ? Math.PI + alpha : -alpha)
    k.add(g, band, M.LAMP, 0, y0 + h / 2 + 0.004 * Math.sin(alpha), z + d * ((db + dt) / 4 + 0.004 * Math.cos(alpha)))
  }
}

function extras(k: PartKit, kind: CarKind, sh: Shape, far: boolean, paint: Paint) {
  if (kind === 'taxi_ev' || kind === 'taxi_ice') {
    roofSign(k, sh, kind === 'taxi_ev' ? C.signGreen : C.signRed, far)
    if (kind === 'taxi_ice' && !far)
      for (const s of [-1, 1] as const) {
        // Original blue-and-white door mark on the front doors only.
        k.push(sideStrip(sh, s, -0.72, -0.24, 0.7, 0.735, C.stripeBlue))
        k.push(sideStrip(sh, s, -0.72, -0.24, 0.742, 0.76, C.cream))
      }
  } else if (kind === 'police') {
    const z = -0.12,
      y = roofY(sh, z)
    if (far) {
      k.box(0.46, 0.085, 0.22, -0.25, y + 0.06, z, C.policeRed, M.LAMP)
      k.box(0.46, 0.085, 0.22, 0.25, y + 0.06, z, C.policeLamp, M.LAMP)
    } else {
      // Black low base, two rounded translucent-looking lenses; straight dark-blue belt stripe on both sides.
      k.box(1.06, 0.045, 0.24, 0, y + 0.012, z, C.gloss, M.TRIM)
      k.rbox(0.47, 0.085, 0.21, 0.025, -0.25, y + 0.075, z, C.policeRed, M.LAMP)
      k.rbox(0.47, 0.085, 0.21, 0.025, 0.25, y + 0.075, z, C.policeLamp, M.LAMP)
      // Level band 2 cm above the front arch crown, 7 mm proud: runs straight over the arch, never clipped.
      for (const s of [-1, 1] as const) k.push(sideStrip(sh, s, -1.85, 2.1, 0.7, 0.77, C.policeBlue, 0.007))
    }
  } else if (kind === 'sedan' && !far) {
    k.box(1.3, 0.022, 0.12, 0, at(sh, 2.08, 3) + 0.012, 2.08, paint(9, 1, 2.08), M.PAINT, -0.12)
  }
  if ((kind === 'suv' || kind === 'mpv') && !far) {
    // Low twin roof rails hugging the roof line.
    const [z0, z1, x] = kind === 'suv' ? [-0.1, 1.45, 0.58] : [-1.0, 1.7, 0.58]
    const zm = (z0 + z1) / 2
    for (const s of [-1, 1])
      k.path(
        0.014,
        [
          [s * x, at(sh, z0, 3) + 0.012, z0],
          [s * x, at(sh, zm, 3) + 0.016, zm],
          [s * x, at(sh, z1, 3) + 0.012, z1],
        ],
        C.gloss,
        M.TRIM,
        4,
      )
    if (kind === 'suv') {
      k.box(1.32, 0.035, 0.2, 0, roofY(sh, 1.76) - 0.008, 1.82, paint(9, 1.6, 1.82), M.PAINT, 0.1)
      k.box(0.86, 0.05, 0.05, 0, 0.33, sh.st[0][0] + 0.045, C.chrome, M.METAL)
      k.box(0.9, 0.05, 0.05, 0, 0.4, sh.st[sh.st.length - 1][0] - 0.02, C.chrome, M.METAL)
    }
  }
}

interface CarBuildOptions {
  /** Body colour for PAINT quads of plain cars (white = traffic per-instance paint). */
  paint?: number
  /** Distance stand-in (< 420 tris). */
  far?: boolean
  /** Include the four wheels (static cars); the dynamic player car spins its own. */
  wheels?: boolean
  /** Brake calipers on static wheels. */
  caliper?: boolean
}

/**
 * Builds one car (pre-scale, nose toward −Z, tyres on y = 0). `userData.wheels` holds the four tyre contact
 * points (x, 0, z) for ground alignment. Sedan near model ~2820 tris, LOD ~340 tris.
 */
export function buildCarGeometry(kind: CarKind, options: CarBuildOptions = {}): T.BufferGeometry {
  if (kind === 'truck') return truck(!!options.far, options.paint ?? 0xffffff)
  const sh = shapeOf(kind),
    far = !!options.far,
    paint = livery(kind, options.paint ?? 0xffffff, far)
  const k = new PartKit()
  k.push(shell(sh, far, paint))
  details(k, kind, sh, far, paint)
  extras(k, kind, sh, far, paint)
  if (options.wheels ?? true) {
    for (const s of [-1, 1] as const)
      for (const wz of sh.wz) {
        const g = wheel(sh.r, sh.tw, {far, caliper: options.caliper ?? true, segs: sh.segs, spoke: sh.spoke})
        if (s < 0) mirrorX(g)
        g.translate(s * sh.track, sh.r, wz)
        k.push(g)
      }
  }
  const g = k.merge()
  g.userData.wheels = sh.wz.flatMap(z => [
    {x: -sh.track, y: 0, z},
    {x: sh.track, y: 0, z},
  ])
  g.userData.kind = kind
  return g
}

const TRUCK = {r: 0.36, track: 0.8, wz: [-1.75, 1.25] as const}

/**
 * Light-duty box truck (~2980 tris): cab-over with a raked windshield and side glass in black rubber
 * surrounds, twin wipers, door shut lines and a recessed handle, front arch flares, step, bumper with inset
 * lamps, dark under-cab block + front axle, chassis rails, side guards, fuel tank, ribbed aluminium box with
 * rear-door lock bars, tail lamps inset in the rear bar, slim twin mirrors on thin arms, grooved 18-segment
 * tyres on vented steel wheels (inner rear duals simplified), yellow plates.
 */
function truck(far: boolean, paint: number): T.BufferGeometry {
  const k = new PartKit(),
    {r, track, wz} = TRUCK,
    zc = -2.48
  if (far) {
    k.box(1.0, 0.2, 4.9, 0, 0.58, 0.3, C.under, M.TRIM)
    k.box(1.86, 1.36, 1.4, 0, 1.36, -1.78, paint, M.PAINT)
    k.box(1.6, 0.56, 0.02, 0, 1.7, -2.49, C.glassF, M.GLASS)
    k.box(2.0, 2.0, 3.6, 0, 1.98, 0.8, C.cargo, M.TRIM)
    k.box(1.4, 0.12, 0.03, 0, 0.95, -2.49, C.led, M.LAMP)
    k.box(1.8, 0.1, 0.03, 0, 0.72, 2.61, C.tail, M.LAMP)
  } else {
    // Cab: lower body and a raked greenhouse whose front face tilts back ~14°.
    k.rbox(1.86, 0.66, 1.4, 0.06, 0, 1.11, -1.78, paint, M.PAINT)
    const gh = 0.62,
      db = 1.4,
      dt = 1.2,
      topZ = 0.06,
      y0 = 1.43
    k.add(frustumBox(1.86, db, 1.8, dt, gh, topZ), paint, M.PAINT, 0, y0, -1.78)
    const lean = Math.atan2((db - dt) / 2 + topZ, gh),
      slant = Math.hypot((db - dt) / 2 + topZ, gh),
      wsH = slant * 0.8
    // Windshield parts are laid in the glass plane (local +y runs down the glass) and lifted `off` along its normal.
    const onGlass = (g: T.BufferGeometry, color: number, cls: VehicleMatClass, off: number) =>
      k.add(
        g.rotateX(Math.PI + lean),
        color,
        cls,
        0,
        y0 + gh * 0.5 + off * Math.sin(lean),
        -1.78 - (db / 2 + dt / 2 - topZ) / 2 - off * Math.cos(lean),
      )
    onGlass(new T.PlaneGeometry(1.6, wsH), C.glassF, M.GLASS, 0.005)
    // Black rubber surround over the glass edge, and twin wipers parked on its lower edge.
    for (const v of [-1, 1])
      onGlass(new T.PlaneGeometry(1.66, 0.035).translate(0, (v * wsH) / 2, 0), C.gloss, M.TRIM, 0.007)
    for (const u of [-1, 1]) onGlass(new T.PlaneGeometry(0.035, wsH).translate(u * 0.8, 0, 0), C.gloss, M.TRIM, 0.007)
    for (const u of [-0.42, 0.36])
      onGlass(
        new T.BoxGeometry(0.62, 0.014, 0.01).rotateZ(0.07).translate(u, wsH / 2 - 0.06, 0),
        C.gloss,
        M.TRIM,
        0.013,
      )
    for (const s of [-1, 1] as const) {
      k.add(new T.PlaneGeometry(0.62, 0.44).rotateY((s * Math.PI) / 2), C.glassS, M.GLASS, s * 0.925, y0 + 0.3, -2.05)
      // Side window rubber frame.
      for (const dy of [-1, 1])
        k.add(
          new T.PlaneGeometry(0.66, 0.03).rotateY((s * Math.PI) / 2),
          C.gloss,
          M.TRIM,
          s * 0.927,
          y0 + 0.3 + dy * 0.22,
          -2.05,
        )
      for (const dz of [-1, 1])
        k.add(
          new T.PlaneGeometry(0.03, 0.47).rotateY((s * Math.PI) / 2),
          C.gloss,
          M.TRIM,
          s * 0.927,
          y0 + 0.3,
          -2.05 + dz * 0.31,
        )
      // Door shut lines (front, rear, bottom), recessed pull handle.
      k.box(0.012, 0.62, 0.02, s * 0.935, 1.12, -1.36, C.gloss, M.TRIM)
      k.box(0.012, 0.6, 0.02, s * 0.935, 1.125, -2.3, C.gloss, M.TRIM)
      k.box(0.012, 0.012, 0.94, s * 0.935, 0.86, -1.83, C.gloss, M.TRIM)
      k.box(0.008, 0.05, 0.15, s * 0.936, 1.28, -1.52, C.gloss, M.TRIM)
      k.box(0.03, 0.04, 0.12, s * 0.945, 1.28, -1.52, C.chrome, M.METAL)
      // Front arch flare over the steer wheel and a boarding step behind it.
      k.add(fenderArc(r + 0.07, 0.1, 0.04, 0.18, Math.PI - 0.18, 6), C.trim, M.TRIM, s * 0.9, r, wz[0])
      k.box(0.26, 0.035, 0.22, s * 0.85, 0.55, -1.24, C.trim, M.TRIM)
      k.box(0.03, 0.2, 0.03, s * 0.9, 0.64, -1.24, C.gloss, M.TRIM)
      // Truck mirrors on thin arms and a slim upright bracket rod: tall flat glass above a small convex one.
      k.tube(0.009, [s * 0.93, 1.62, -2.36], [s * 1.12, 1.7, -2.345], C.gloss, M.TRIM, 4, true)
      k.tube(0.009, [s * 0.93, 1.3, -2.36], [s * 1.12, 1.3, -2.345], C.gloss, M.TRIM, 4, true)
      k.tube(0.008, [s * 1.12, 1.27, -2.345], [s * 1.12, 1.77, -2.345], C.gloss, M.TRIM, 4, true)
      k.box(0.09, 0.24, 0.03, s * 1.135, 1.6, -2.32, C.gloss, M.TRIM)
      face(k, 0.078, 0.22, s * 1.135, 1.6, -2.3045, 1, C.mirror, M.GLASS)
      k.box(0.08, 0.07, 0.03, s * 1.135, 1.37, -2.32, C.gloss, M.TRIM)
      face(k, 0.068, 0.058, s * 1.135, 1.37, -2.3045, 1, C.mirror, M.GLASS)
      // Headlamps inset in the cab front, amber corners.
      k.box(0.34, 0.13, 0.02, s * 0.66, 0.98, zc - 0.002, C.smoke, M.TRIM)
      face(k, 0.2, 0.07, s * 0.7, 0.985, zc - 0.014, -1, C.led, M.LAMP)
      face(k, 0.07, 0.07, s * 0.53, 0.985, zc - 0.014, -1, C.amber, M.LAMP)
      // Chassis rail (running forward to the bumper), box sill, side guard (two bars on brackets).
      k.box(0.08, 0.16, 4.8, s * 0.42, 0.58, 0.05, C.under, M.TRIM)
      k.box(0.1, 0.3, 3.6, s * 0.42, 0.83, 0.8, C.under, M.TRIM)
      for (const y of [0.46, 0.62]) k.box(0.03, 0.045, 2.0, s * 0.98, y, -0.15, C.steel, M.METAL)
      for (const z of [-1.0, 0.7]) k.box(0.03, 0.24, 0.04, s * 0.96, 0.54, z, C.gloss, M.TRIM)
      k.box(0.32, 0.3, 0.012, s * (track - 0.13), 0.42, wz[1] + 0.45, C.trim, M.TRIM)
      // Cargo box ribs and the jade stripe (original livery).
      k.box(0.02, 0.32, 3.56, s * 1.006, 2.32, 0.8, C.jade, M.TRIM)
      for (const z of [-0.7, 0.1, 0.9, 1.7]) k.box(0.03, 1.92, 0.05, s * 1.008, 1.98, z, C.cargoRib, M.TRIM)
      // Rear-door lock bars and handles, rear mudguards, tail lamps inset in the rear bar.
      for (const x of [0.22, 0.72]) {
        k.tube(0.012, [s * x, 1.04, 2.615], [s * x, 2.92, 2.615], C.chrome, M.METAL, 4, true)
        k.box(0.04, 0.12, 0.03, s * x, 1.6, 2.625, C.steel, M.METAL)
      }
      k.box(0.4, 0.03, 0.5, s * (track - 0.13), 0.82, wz[1], C.trim, M.TRIM)
      face(k, 0.2, 0.08, s * 0.7, 0.62, 2.672, 1, C.tail, M.LAMP)
      face(k, 0.07, 0.08, s * 0.52, 0.62, 2.672, 1, C.amber, M.LAMP)
      face(k, 0.07, 0.08, s * 0.88, 0.62, 2.672, 1, C.reverse, M.LAMP)
    }
    k.cyl(0.17, 0.17, 0.62, 10, -0.68, 0.56, -0.55, C.steel, M.METAL, 'z')
    // Dark under-cab block (engine / sump) and the front axle beam: the cab no longer floats over empty space.
    k.box(1.2, 0.34, 1.0, 0, 0.62, -1.85, C.under, M.TRIM)
    k.box(1.36, 0.07, 0.09, 0, r, wz[0], C.under, M.TRIM)
    // Front fascia: dark grille panel with slats, wrap bumper.
    k.box(0.94, 0.3, 0.02, 0, 1.1, zc - 0.002, C.gloss, M.TRIM)
    for (const y of [1.05, 1.15]) k.box(0.88, 0.016, 0.012, 0, y, zc - 0.016, C.chrome, M.METAL)
    k.rbox(1.94, 0.22, 0.18, 0.04, 0, 0.66, zc + 0.02, C.trim, M.TRIM)
    k.box(0.5, 0.2, 0.02, 0, 0.86, 2.63, C.gloss, M.TRIM)
    k.rbox(2.0, 2.0, 3.6, 0.03, 0, 1.98, 0.8, C.cargo, M.TRIM)
    for (const s of [-1, 1]) k.box(2.02, 0.05, 0.05, 0, s > 0 ? 2.96 : 1.0, 2.6, C.cargoRib, M.TRIM)
    k.box(0.02, 1.9, 0.02, 0, 1.98, 2.605, C.cargoRib, M.TRIM)
    k.box(1.9, 0.12, 0.12, 0, 0.62, 2.6, C.trim, M.TRIM)
    plate(k, 0.66, zc - 0.07, -1, 'yellow', false)
    plate(k, 0.86, 2.62, 1, 'yellow', false)
  }
  const truckWheel = (x: number, z: number, side: -1 | 1) => {
    const g = wheel(r, 0.24, {far, segs: 18, steel: true})
    if (side < 0) mirrorX(g)
    g.translate(x, r, z)
    k.push(g)
  }
  for (const s of [-1, 1] as const) {
    truckWheel(s * track, wz[0], s)
    truckWheel(s * track, wz[1], s)
    // Inner rear dual: tucked behind the outer wheel, only its tread and inner face ever show.
    if (!far) k.cyl(r, r, 0.24, 12, s * (track - 0.26), r, wz[1], C.tire, M.RUBBER, 'x')
  }
  const g = k.merge()
  g.userData.wheels = wz.flatMap(z => [
    {x: -track, y: 0, z},
    {x: track, y: 0, z},
  ])
  g.userData.kind = 'truck'
  return g
}
