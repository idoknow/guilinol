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
  tire: 0x1d1f22, liner: 0x101113, under: 0x16181b, trim: 0x26292e, gloss: 0x15181c, chrome: 0xcdd2d8,
  smoke: 0x1a1d21, alloy: 0xcdd2d8, alloyGrey: 0x9aa1a8, barrel: 0x23262a, disc: 0xb9bec3, caliper: 0x5b6067,
  steel: 0x8e959c, glassF: 0x1e2a32, glassS: 0x12171d, mirror: 0xa9bfcb,
  led: 0xebf4ff, halogen: 0xffe8ba, tail: 0xc8161d, brake: 0xe41f1a, amber: 0xff8c1a, reverse: 0xefeee8,
  plateBlue: 0x1f4f9e, plateGreenTop: 0xd0e0d4, plateGreenMid: 0x8bc09a, plateGreen: 0x2ba45b, plateYellow: 0xd4a634,
  plateWhite: 0xf3f3f0, plateFrame: 0xe8eaec, plateBlack: 0x15171a, plateInk: 0xf4f6f8, plateInkDark: 0x2a2e33, plateRed: 0xc22a25,
  taxiBlue: 0x1f5db8, taxiSilver: 0xc2c7cc, taxiYellow: 0xf2b632, taxiRed: 0x842225, cream: 0xe8e0cc,
  signShell: 0xf4f4f0, signGreen: 0x16e266, signRed: 0xf2321e, policeWhite: 0xf2f2ee, policeBlue: 0x1f4f9c,
  policeRed: 0xe8342e, policeLamp: 0x2f62e8, cargo: 0xd9dcdc, cargoRib: 0xb3b8bb, jade: 0x2f7d6e, stripeBlue: 0x2357a8,
}

/** Lightbar lens colours: traffic maps these to the red / blue flash channels. */
export const POLICE_LENS = {red: C.policeRed, blue: C.policeLamp} as const

// Station: z, yBot (underside), yBelt (window line / hood edge), yTop (roof, hood or deck centre),
// wBot, wMax (door bulge), wBelt, wTop (half widths).
type Station = readonly [number, number, number, number, number, number, number, number]
type Zone = readonly [number, number, 'glass' | 'pillar']
interface Feat {
  /** Headlamp on the nose cap: centre x (abs), y, width, height. */
  head: {x: number, y: number, w: number, h: number}
  grille: {y: number, w: number, h: number, slats: number}
  intake: {y: number, w: number, h: number}
  fogY: number
  plateF: number
  plateR: number
  /** Tail lamp on the tail cap; `bar` is the height of the through-type light bar (0 = none). */
  tail: {x: number, y: number, w: number, h: number, bar: number, vertical?: boolean}
  bumperR: number
  mirror: {x: number, y: number, z: number}
  handles: {y: number, z: readonly number[]}
  wiperZ: number
  fin?: number
}
interface Shape {
  st: readonly Station[]
  far: readonly number[]
  r: number, tw: number, track: number, wz: readonly [number, number], arch: number, flare: number, crown: number
  ws: readonly [number, number], rg: readonly [number, number]
  zones: readonly Zone[]
  /** SUV: narrow raised black arch mouldings around the wheel openings (body sides stay painted). */
  archTrim: boolean
  chrome: boolean, floatRoof: boolean
  segs: number, spoke: number
  feat: Feat
}

const SEDAN: Shape = {
  st: [
    [-2.23, .23, .63, .68, .66, .74, .72, .58],
    [-2.17, .19, .69, .75, .76, .84, .82, .68],
    [-1.98, .18, .75, .80, .82, .89, .86, .75],
    [-1.70, .175, .80, .83, .84, .905, .875, .78],
    [-1.52, .175, .82, .845, .84, .91, .88, .79],
    [-1.34, .175, .835, .86, .84, .91, .885, .795],
    [-1.16, .175, .845, .87, .84, .91, .885, .80],
    [-.97, .17, .855, .885, .84, .91, .885, .80],
    [-.84, .17, .865, .91, .84, .91, .885, .79],
    // A-pillar root: the windshield base curves up out of the cowl instead of one long twisted wedge.
    [-.70, .17, .872, .99, .84, .91, .883, .765],
    [-.55, .17, .88, 1.17, .84, .91, .88, .72],
    [-.25, .17, .895, 1.415, .84, .91, .875, .645],
    [.06, .17, .905, 1.443, .84, .91, .875, .64],
    [.16, .17, .91, 1.445, .84, .91, .875, .64],
    [.58, .17, .925, 1.41, .84, .91, .875, .635],
    [.92, .175, .94, 1.19, .84, .91, .875, .69],
    [1.14, .18, .95, .98, .84, .91, .88, .76],
    [1.31, .18, .955, .98, .84, .91, .88, .765],
    [1.48, .185, .96, .98, .835, .905, .875, .76],
    [1.68, .19, .965, .985, .825, .895, .865, .75],
    [1.98, .205, .955, .99, .79, .86, .83, .71],
    [2.16, .225, .90, .94, .74, .81, .78, .66],
    [2.23, .26, .80, .85, .65, .72, .69, .57],
  ],
  far: [0, 2, 5, 8, 11, 14, 16, 22],
  r: .306, tw: .20, track: .795, wz: [-1.34, 1.31], arch: .375, flare: .022, crown: .022,
  ws: [-.84, -.25], rg: [.58, 1.14],
  zones: [[-.55, .06, 'glass'], [.06, .16, 'pillar'], [.16, .92, 'glass']],
  archTrim: false, chrome: true, floatRoof: false, segs: 18, spoke: C.alloy,
  feat: {
    head: {x: .51, y: .575, w: .30, h: .085},
    // Wide, low grille (~49 % of the nose width) clear of the lamp housings above it.
    grille: {y: .484, w: .70, h: .094, slats: 2},
    intake: {y: .275, w: 1.10, h: .05},
    fogY: .285, plateF: .36, plateR: .62,
    tail: {x: .49, y: .74, w: .34, h: .09, bar: .765},
    bumperR: .31,
    mirror: {x: .87, y: .925, z: -.64},
    handles: {y: .785, z: [-.12, .55]},
    wiperZ: -.80, fin: .45,
  },
}

const SUV: Shape = {
  st: [
    [-2.25, .36, .76, .80, .68, .77, .75, .62],
    [-2.19, .30, .87, .91, .80, .87, .85, .74],
    [-2.00, .28, .95, .99, .85, .91, .89, .80],
    [-1.75, .27, .99, 1.02, .86, .92, .90, .82],
    [-1.56, .27, 1.0, 1.03, .86, .92, .905, .83],
    [-1.36, .27, 1.005, 1.035, .86, .92, .905, .83],
    [-1.16, .27, 1.01, 1.04, .86, .92, .905, .83],
    [-.95, .27, 1.02, 1.05, .86, .92, .905, .83],
    [-.80, .27, 1.025, 1.06, .86, .92, .905, .82],
    [-.52, .27, 1.035, 1.36, .86, .92, .90, .78],
    [-.24, .27, 1.045, 1.60, .86, .92, .895, .74],
    [.08, .27, 1.055, 1.625, .86, .92, .895, .74],
    [.18, .27, 1.06, 1.625, .86, .92, .895, .74],
    [.80, .27, 1.075, 1.615, .86, .92, .89, .735],
    [.92, .27, 1.08, 1.61, .86, .92, .89, .73],
    [1.34, .28, 1.085, 1.59, .86, .92, .885, .72],
    [1.62, .29, 1.085, 1.55, .85, .91, .88, .70],
    [1.80, .30, 1.08, 1.50, .84, .90, .87, .69],
    [2.00, .31, 1.06, 1.22, .82, .88, .85, .70],
    [2.18, .33, .98, 1.06, .78, .84, .81, .66],
    [2.25, .38, .84, .90, .70, .76, .72, .58],
  ],
  far: [0, 2, 5, 8, 10, 13, 17, 20],
  r: .345, tw: .225, track: .82, wz: [-1.36, 1.34], arch: .41, flare: .03, crown: .02,
  ws: [-.80, -.24], rg: [1.80, 2.00],
  zones: [[-.52, .08, 'glass'], [.08, .18, 'pillar'], [.18, .80, 'glass'], [.80, .92, 'pillar'], [.92, 1.50, 'glass']],
  archTrim: true, chrome: false, floatRoof: true, segs: 18, spoke: C.alloy,
  feat: {
    head: {x: .52, y: .69, w: .30, h: .085},
    grille: {y: .565, w: .74, h: .16, slats: 2},
    intake: {y: .40, w: 1.16, h: .06},
    fogY: 0, plateF: .435, plateR: .62,
    tail: {x: .51, y: .80, w: .32, h: .08, bar: .82},
    bumperR: .44,
    mirror: {x: .89, y: 1.075, z: -.66},
    handles: {y: .935, z: [-.10, .62]},
    wiperZ: -.76, fin: 1.40,
  },
}

const MPV: Shape = {
  st: [
    [-2.15, .32, .74, .78, .62, .70, .67, .56],
    [-2.10, .27, .84, .88, .72, .80, .78, .66],
    [-1.97, .245, .93, .97, .76, .83, .81, .71],
    [-1.86, .24, .99, 1.02, .77, .845, .825, .73],
    [-1.77, .24, 1.03, 1.08, .77, .845, .825, .73],
    [-1.70, .24, 1.06, 1.16, .77, .845, .825, .72],
    [-1.58, .24, 1.09, 1.30, .77, .845, .825, .71],
    [-1.40, .235, 1.11, 1.50, .77, .845, .825, .70],
    [-1.22, .235, 1.12, 1.66, .77, .845, .825, .70],
    [-1.10, .235, 1.12, 1.735, .77, .845, .825, .70],
    [-1.03, .235, 1.12, 1.755, .77, .845, .825, .70],
    [-.42, .235, 1.12, 1.765, .77, .845, .825, .70],
    [-.32, .235, 1.12, 1.765, .77, .845, .825, .70],
    [.62, .235, 1.12, 1.765, .77, .845, .825, .70],
    [.72, .235, 1.12, 1.765, .77, .845, .825, .70],
    [.95, .235, 1.12, 1.765, .77, .845, .825, .70],
    [1.14, .235, 1.12, 1.765, .77, .845, .825, .70],
    [1.32, .235, 1.12, 1.765, .77, .845, .825, .70],
    [1.50, .235, 1.12, 1.76, .77, .845, .825, .70],
    [1.69, .24, 1.12, 1.76, .77, .845, .825, .70],
    [1.86, .25, 1.12, 1.755, .765, .84, .82, .70],
    [2.03, .27, 1.11, 1.74, .75, .83, .81, .69],
    [2.10, .30, 1.0, 1.12, .72, .80, .78, .66],
    [2.15, .34, .90, .96, .66, .74, .71, .58],
  ],
  far: [0, 3, 6, 10, 14, 19, 21, 22, 23],
  r: .31, tw: .19, track: .76, wz: [-1.40, 1.32], arch: .37, flare: .015, crown: .015,
  ws: [-1.80, -1.08], rg: [2.03, 2.10],
  zones: [[-1.40, -.42, 'glass'], [-.42, -.32, 'pillar'], [-.32, .62, 'glass'], [.62, .72, 'pillar'], [.72, 1.86, 'glass']],
  archTrim: false, chrome: false, floatRoof: false, segs: 18, spoke: C.alloyGrey,
  feat: {
    head: {x: .50, y: .675, w: .30, h: .085},
    grille: {y: .603, w: .68, h: .06, slats: 1},
    intake: {y: .38, w: 1.24, h: .12},
    fogY: .38, plateF: .50, plateR: .80,
    tail: {x: .64, y: .74, w: .11, h: .30, bar: 0, vertical: true},
    bumperR: .42,
    mirror: {x: .83, y: 1.16, z: -1.36},
    handles: {y: .98, z: [-.95, .45]},
    wiperZ: -1.76,
  },
}

function shapeOf(kind: CarKind): Shape {
  return kind === 'suv' ? SUV : kind === 'mpv' ? MPV : SEDAN
}

/** Wheel layout (pre-scale): centre height = radius, track = |x| of the wheel centre, wz = [front, rear]. */
export function carLayout(kind: CarKind) {
  if (kind === 'truck') return {r: TRUCK.r, tw: .24, track: TRUCK.track, wz: TRUCK.wz} as const
  const s = shapeOf(kind)
  return {r: s.r, tw: s.tw, track: s.track, wz: s.wz} as const
}

/** Linear lookup of one station column (1..7) at z. */
function at(sh: Shape, z: number, col: number) {
  const st = sh.st
  if (z <= st[0][0]) return st[0][col]
  for (let i = 1; i < st.length; i++) {
    if (z <= st[i][0]) {
      const a = st[i - 1], b = st[i], t = (z - a[0]) / Math.max(1e-6, b[0] - a[0])
      return a[col] + (b[col] - a[col]) * t
    }
  }
  return st[st.length - 1][col]
}
function roofY(sh: Shape, z: number) {
  const y = at(sh, z, 3)
  return y + (y > 1.02 ? sh.crown : sh.crown * .65)
}
function stationAt(sh: Shape, z: number): Station {
  return [z, at(sh, z, 1), at(sh, z, 2), at(sh, z, 3), at(sh, z, 4), at(sh, z, 5), at(sh, z, 6), at(sh, z, 7)]
}

/** One side of a station ring (x >= 0), 10 points from the underside edge to the roof centre line. */
function ringSide(sh: Shape, s: Station): [number, number][] {
  const [z, yBot, yBelt, yTop, wBot, wMax0, wBelt, wTop] = s
  let ySill = yBot + .05, fl = 0
  for (const wz of sh.wz) {
    const dz = Math.abs(z - wz)
    if (dz < sh.arch) {
      const h = Math.sqrt(sh.arch * sh.arch - dz * dz)
      ySill = Math.max(ySill, sh.r + h)
      fl = Math.max(fl, sh.flare * h / sh.arch)
    }
  }
  const wMax = wMax0 + fl, gh = Math.max(0, yTop - yBelt), crown = yTop > 1.02 ? sh.crown : sh.crown * .65
  const yShoulder = Math.max(ySill + .03, yBelt - Math.min(.12, (yBelt - ySill) * .4))
  const yLow = ySill + (yShoulder - ySill) * .45
  // Keep the wheel-arch opening flush on the outer fender sheet instead of tucking 8-9 cm inward to wBot:
  // eliminates radial origami normal smudges above MPV/SUV/sedan wheel arches.
  const lift = Math.min(1, Math.max(0, (ySill - (yBot + .05)) / .24))
  const xSill = wBot + (wMax - wBot) * (lift * lift * (3 - 2 * lift))
  return [
    [wBot * .58, yBot],
    [xSill, ySill],
    [wMax, yLow],
    [wMax - .006, yShoulder],
    [wBelt, yBelt],
    [wBelt + (wTop - wBelt) * .05, yBelt + gh * .04],
    [wBelt + (wTop - wBelt) * .5 + gh * .02, yBelt + gh * .52],
    [wBelt + (wTop - wBelt) * .93, yBelt + gh * .93],
    [wTop, yBelt + gh * .985],
    [wTop * .42, yTop + crown],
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
    const a = ringSide(sh, st[i - 1]), b = ringSide(sh, st[i]), t = (z - st[i - 1][0]) / Math.max(1e-6, st[i][0] - st[i - 1][0])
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
    const a = p[i], b = p[i + 1]
    if (y <= b[1]) return a[0] + (b[0] - a[0]) * (y - a[1]) / Math.max(1e-6, b[1] - a[1])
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
      return (lo, _y, z) => lo <= 1 ? C.taxiSilver : lo === 2 && z > .16 && z < .92 ? C.taxiYellow : C.taxiBlue
    case 'taxi_ice':
      // 经典枣红金属漆通体；前门的蓝白小标识条是单独的贴面色带（extras）。
      return () => C.taxiRed
    case 'police':
      // 白车身；近景的深蓝腰线是一条等高平直贴面色带（extras），远景用 tag 1 色带代替。
      return (lo, _y, z) => far && lo === 1 && Math.abs(z) < 2.1 ? C.policeBlue : C.policeWhite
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
  const tags: readonly number[] = far ? FAR_TAGS : NEAR_TAGS, n = tags.length
  const sts = (far ? sh.far : sh.st.map((_, i) => i)).map(i => sh.st[i])
  const rings = sts.map(s => {
    const all = ringSide(sh, s), side = tags.map(t => all[t])
    return [...side.map(([x, y]) => [x, y, s[0]] as V3), ...side.slice().reverse().map(([x, y]) => [-x, y, s[0]] as V3)]
  })
  const soup = new TriSoup(), m = 2 * n
  const tagOf = (q: number): [number, number] => {
    if (q < n - 1) return [tags[q], tags[q + 1]]
    if (q === n - 1) return [10, 10]
    if (q < m - 1) return [tags[m - 2 - q], tags[m - 1 - q]]
    return [-1, -1]
  }
  for (let i = 0; i < rings.length - 1; i++) {
    const r0 = rings[i], r1 = rings[i + 1], yc = (sts[i][1] + sts[i][3]) / 2
    for (let q = 0; q < m; q++) {
      const q1 = (q + 1) % m, [lo, hi] = tagOf(q)
      const a = r0[q], b = r0[q1], c = r1[q1], d = r1[q]
      const mx = (a[0] + b[0] + c[0] + d[0]) / 4, my = (a[1] + b[1] + c[1] + d[1]) / 4, mz = (a[2] + c[2]) / 2
      const out: V3 = lo === 10 ? [0, 1, 0] : lo === -1 ? [0, -1, 0] : [mx, my - yc, 0]
      const [color, cls] = quadClass(sh, lo, hi, mz, my, paint)
      soup.quad(a, b, c, d, out, color, cls)
    }
  }
  // Nose and tail caps: every fan triangle takes the body paint of its rim edge (no dark underside wedge
  // showing under the plates); two-tone liveries split along straight lines from the rim to the centre.
  for (const [ring, s, dir] of [[rings[0], sts[0], -1], [rings[rings.length - 1], sts[sts.length - 1], 1]] as const) {
    const centre: V3 = [0, (s[1] + s[3]) / 2, s[0]]
    for (let q = 0; q < m; q++) {
      const a = ring[q], b = ring[(q + 1) % m]
      const ux = a[0] - centre[0], uy = a[1] - centre[1], vx = b[0] - centre[0], vy = b[1] - centre[1]
      const color = paint(tagOf(q)[0], (a[1] + b[1]) / 2, s[0])
      if ((ux * vy - uy * vx) * dir >= 0) soup.tri(centre, a, b, color, M.PAINT)
      else soup.tri(centre, b, a, color, M.PAINT)
    }
  }
  // 34°: hood, fender and arch folds stay crisp instead of averaging into dark smudges.
  return soup.build(34)
}

interface WheelOptions {far?: boolean, caliper?: boolean, segs?: number, spoke?: number, steel?: boolean}

/** Brake caliper hugging the disc's rear-upper edge (right-hand wheel frame, hub at the origin). */
function caliperPart(k: PartKit, R: number, hw: number) {
  k.box(.032, R * .15, R * .30, hw - .056, R * .38, R * .27, C.caliper, M.METAL, .66)
}

/** Right-hand wheel centred on its hub, axle along X, outer face toward +X. Near alloy: 306 tris (18 segments). */
function wheel(R: number, W: number, o: WheelOptions = {}): T.BufferGeometry {
  const k = new PartKit(), hw = W / 2, segs = o.segs ?? 18
  if (o.far) {
    k.cyl(R, R, W, 8, 0, 0, 0, C.tire, M.RUBBER, 'x', true)
    k.add(new T.CircleGeometry(R * .64, 6).rotateY(Math.PI / 2), C.alloy, M.METAL, hw + .002)
    return k.merge()
  }
  // Tyre with a rounded outer shoulder (inner side simplified: it faces the arch liner). Truck tyres also get
  // a circumferential tread groove in the crown.
  const tyre: [number, number][] = o.steel
    ? [[R * .80, -hw], [R, -.016], [R * .968, 0], [R, .016], [R, hw * .35], [R * .955, hw * .82], [R * .70, hw]]
    : [[R * .80, -hw], [R, -hw * .5], [R, hw * .35], [R * .955, hw * .82], [R * .70, hw]]
  k.add(latheX(tyre, segs, 50), C.tire, M.RUBBER)
  // Polished rim lip, then a deep dark barrel: the spokes sit in front of it, so the face reads concave.
  k.add(latheX([[R * .70, hw], [R * .63, hw + .003]], segs, 60), o.steel ? C.steel : C.alloy, M.METAL)
  k.add(new T.CircleGeometry(R * .64, segs).rotateY(Math.PI / 2), C.barrel, M.TRIM, hw - .075)
  if (o.steel) {
    // Light-truck steel wheel: dished disc with five vent holes on the cone, raised hub boss and cap.
    k.add(latheX([[R * .63, hw - .004], [R * .36, hw - .03], [R * .2, hw - .022]], segs, 40), C.steel, M.METAL)
    const slope = Math.atan2(.026, R * .27), rh = R * .48, xh = hw - .004 - .026 * (.15 / .27) + .0015
    for (let i = 0; i < 5; i++) {
      const g = new T.CircleGeometry(R * .075, 6).rotateY(Math.PI / 2).rotateZ(-slope).translate(0, rh, 0).rotateX(i * Math.PI * 2 / 5 + .3)
      k.add(g, C.barrel, M.TRIM, xh)
    }
    k.cyl(R * .2, R * .2, .03, 8, hw - .02, 0, 0, C.steel, M.METAL, 'x', true)
    k.add(new T.CircleGeometry(R * .2, 8).rotateY(Math.PI / 2), C.chrome, M.METAL, hw - .004)
    return k.merge()
  }
  k.add(new T.CircleGeometry(R * .52, segs).rotateY(Math.PI / 2), C.disc, M.METAL, hw - .05)
  // Five spokes leaning outward from a recessed hub to the lip.
  for (let i = 0; i < 5; i++) {
    const g = new T.BoxGeometry(.024, R * .52, R * .13).translate(0, R * .38, 0).rotateZ(-.16).rotateX(i * Math.PI * 2 / 5 + .3)
    k.add(g, o.spoke ?? C.alloy, M.METAL, hw - .042)
  }
  k.cyl(R * .15, R * .17, .03, 6, hw - .013, 0, 0, C.alloyGrey, M.METAL, 'x', true)
  k.add(new T.CircleGeometry(R * .15, 6).rotateY(Math.PI / 2), C.chrome, M.METAL, hw + .002)
  if (o.caliper) caliperPart(k, R, hw)
  return k.merge()
}

/** One spinning wheel for the dynamic player car (no caliper: it stays on the knuckle). */
export function buildCarWheel(kind: CarKind, side: -1 | 1): T.BufferGeometry {
  const l = carLayout(kind), sh = kind === 'truck' ? SEDAN : shapeOf(kind)
  const g = wheel(l.r, l.tw, {segs: sh.segs, spoke: sh.spoke, steel: kind === 'truck'})
  return side < 0 ? mirrorX(g) : g
}

/** Brake caliper for the dynamic car, in the wheel's steering frame (right-hand side; mirror x for the left). */
export function carCaliper(kind: CarKind): T.BufferGeometry {
  const l = carLayout(kind), k = new PartKit()
  caliperPart(k, l.r, l.tw / 2)
  return k.merge()
}

/** Flat one-sided quad facing +z (dir 1) or −z (dir −1): plate glyphs, lamp cores, DRL strips. */
function face(k: PartKit, w: number, h: number, x: number, y: number, z: number, dir: number, color: number, cls: VehicleMatClass) {
  const g = new T.PlaneGeometry(w, h)
  if (dir < 0) g.rotateY(Math.PI)
  k.add(g, color, cls, x, y, z)
}

type PlateKind = 'blue' | 'green' | 'yellow' | 'police'

/** Plate text per kind (original stroke font, `PLATE_GLYPHS`): 桂C, separator dot, then the serial. */
const PLATE_TEXT: Record<PlateKind, string> = {blue: '桂C·D3851', green: '桂C·D38561', yellow: '桂C·T3681', police: '桂C·1381警'}

/**
 * Stroke glyphs laid flat on the plate (read left to right from outside): every stroke is one quad on the
 * shared vehicle material, so the plate adds no draw call. `last` tints the final character (police mark).
 */
function plateGlyphs(k: PartKit, text: string, y: number, z: number, dir: number, ink: number, last: number) {
  const n = [...text].filter(ch => ch !== '·').length, pitch = n === 8 ? .045 : .051
  for (const s of plateStrokes(text, pitch * .78, .078, pitch, .018)) {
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
  const bg = kind === 'green' ? C.plateGreen : kind === 'yellow' ? C.plateYellow : kind === 'police' ? C.plateWhite : C.plateBlue
  if (far) { k.box(.44, .13, .012, 0, y, z(.03), bg, M.TRIM); return }
  k.box(.46, .15, .012, 0, y, z(.032), kind === 'blue' ? C.plateFrame : C.plateBlack, M.TRIM)
  if (kind === 'green') {
    face(k, .43, .034, 0, y + .0455, z(.0415), dir, C.plateGreenTop, M.TRIM)
    face(k, .43, .034, 0, y + .0115, z(.0415), dir, C.plateGreenMid, M.TRIM)
    face(k, .43, .057, 0, y - .034, z(.0415), dir, C.plateGreen, M.TRIM)
  } else face(k, .43, .125, 0, y, z(.0415), dir, bg, M.TRIM)
  const ink = kind === 'blue' ? C.plateInk : C.plateInkDark
  plateGlyphs(k, PLATE_TEXT[kind], y, z(.0445), dir, ink, kind === 'police' ? C.plateRed : ink)
}

/**
 * Thin flush headlamp on the nose cap (6 mm proud): smoked housing, chrome reflector rings, twin lenses,
 * L-shaped LED DRL, amber; each layer 2 mm in front of the one below. The lamp sits inside the cap outline.
 */
function headLamp(k: PartKit, s: -1 | 1, F: Feat, zf: number, lens: number) {
  const {x, y, w, h} = F.head, cx = s * x
  k.box(w, h, .012, cx, y, zf, C.smoke, M.TRIM)
  for (const ox of [-.2, .13]) {
    const px = cx + s * w * ox, py = y - h * .1
    k.add(new T.CircleGeometry(h * .33, 8).rotateY(Math.PI), C.chrome, M.METAL, px, py, zf - .008)
    k.add(new T.CircleGeometry(h * .23, 8).rotateY(Math.PI), lens, M.LAMP, px, py, zf - .010)
  }
  face(k, w * .86, .012, cx - s * w * .02, y + h * .5 - .014, zf - .010, -1, C.led, M.LAMP)
  face(k, .012, h * .55, cx + s * (w / 2 - .02), y + h * .08, zf - .010, -1, C.led, M.LAMP)
  face(k, .035, h * .3, cx + s * (w / 2 - .048), y - h * .25, zf - .010, -1, C.amber, M.LAMP)
}

/** Thin tail lamp on the tail cap (≤ 1 cm proud): smoked surround, ruby lens block, brake core, reverse window. */
function tailLamp(k: PartKit, s: -1 | 1, F: Feat, zr: number) {
  const {x, y, w, h} = F.tail, cx = s * x
  if (F.tail.vertical) {
    // MPV: upright red-over-white clusters with rounded edges, tucked into the tailgate corners.
    k.rbox(w, h, .03, .012, cx, y, zr + .004, C.tail, M.LAMP)
    face(k, w * .7, h * .24, cx, y - h * .3, zr + .0215, 1, C.reverse, M.LAMP)
    face(k, w * .7, h * .3, cx, y + h * .18, zr + .0215, 1, C.brake, M.LAMP)
    return
  }
  k.box(w + .02, h + .02, .012, cx, y, zr + .001, C.smoke, M.TRIM)
  k.box(w, h, .012, cx, y, zr + .004, C.tail, M.LAMP)
  face(k, w * .5, h * .38, cx + s * w * .14, y + h * .12, zr + .0115, 1, C.brake, M.LAMP)
  face(k, w * .22, h * .3, cx - s * w * .3, y - h * .22, zr + .0115, 1, C.reverse, M.LAMP)
}

function details(k: PartKit, kind: CarKind, sh: Shape, far: boolean, paint: Paint) {
  const F = sh.feat, zf = sh.st[0][0], zr = sh.st[sh.st.length - 1][0]
  const plateKind: PlateKind = kind === 'taxi_ev' || kind === 'suv' ? 'green' : kind === 'police' ? 'police' : 'blue'
  if (far) {
    for (const s of [-1, 1]) k.box(F.head.w, F.head.h, .03, s * F.head.x, F.head.y, zf - .004, C.led, M.LAMP)
    if (F.tail.vertical) for (const s of [-1, 1]) k.box(F.tail.w, F.tail.h, .03, s * F.tail.x, F.tail.y, zr + .006, C.tail, M.LAMP)
    else k.box(2 * F.tail.x + F.tail.w, F.tail.h, .03, 0, F.tail.y, zr + .006, C.tail, M.LAMP)
    return
  }
  // Nose (all flush on the cap at z = zf): emblem-free grille with slats, lower intake, lamps, fog lamps, plate.
  k.box(F.grille.w, F.grille.h, .03, 0, F.grille.y, zf - .002, C.gloss, M.TRIM)
  for (let i = 0; i < F.grille.slats; i++) {
    const y = F.grille.y + (F.grille.slats === 1 ? 0 : (i / (F.grille.slats - 1) - .5) * F.grille.h * .5)
    k.box(F.grille.w * .92, .014, .012, 0, y, zf - .021, C.chrome, M.METAL)
  }
  k.box(F.intake.w, F.intake.h, .03, 0, F.intake.y, zf, C.trim, M.TRIM)
  for (const s of [-1, 1] as const) {
    headLamp(k, s, F, zf, kind === 'mpv' ? C.halogen : C.led)
    if (F.fogY) k.box(.11, .035, .02, s * (F.intake.w / 2 - .09), F.fogY, zf - .01, kind === 'mpv' ? C.halogen : C.led, M.LAMP)
  }
  plate(k, F.plateF, zf, -1, plateKind, false)
  // Tail (flush on the cap at z = zr): lamp clusters, through-type bar, bumper valance, reflectors, plate.
  for (const s of [-1, 1] as const) {
    tailLamp(k, s, F, zr)
    k.box(.12, .025, .012, s * (F.tail.x + .02), F.bumperR + .09, zr + .004, C.tail, M.LAMP)
  }
  if (F.tail.bar) k.box(2 * (F.tail.x - F.tail.w / 2) + .04, .022, .012, 0, F.tail.bar, zr + .002, C.tail, M.LAMP)
  else k.box(.40, .03, .03, 0, roofY(sh, zr - .14) - .07, zr - .115, C.brake, M.LAMP)
  k.box(1.28, .12, .05, 0, F.bumperR, zr + .002, C.trim, M.TRIM)
  if (kind === 'mpv') k.box(.5, .19, .01, 0, F.plateR, zr + .004, C.trim, M.TRIM)
  plate(k, F.plateR, zr, 1, plateKind, false)
  // Sides: mirrors (black stalk, body-colour shell, mirror glass, LED repeater), door handles, wheel-arch liners.
  for (const s of [-1, 1] as const) {
    const {x, y, z} = F.mirror
    k.box(.10, .028, .05, s * (x + .03), y, z, C.gloss, M.TRIM)
    k.add(frustumBox(.15, .08, .13, .07, .09), paint(9, y, z), M.PAINT, s * (x + .11), y - .045, z + .01)
    face(k, .12, .065, s * (x + .11), y, z + .052, 1, C.mirror, M.GLASS)
    k.box(.11, .012, .02, s * (x + .11), y - .03, z - .034, C.amber, M.LAMP)
    for (const hz of F.handles.z) k.box(.022, .028, .15, s * (sideX(sh, hz, F.handles.y) + .008), F.handles.y, hz, C.chrome, M.METAL)
    for (const wz of sh.wz) {
      k.push(liner(sh, s, wz))
      if (sh.archTrim) k.push(archTrim(sh, s, wz))
    }
  }
  for (const wx of [-.24, .20]) k.box(.44, .012, .022, wx, at(sh, F.wiperZ, 3) + .014, F.wiperZ, C.gloss, M.TRIM, 0, .06, 0)
  if (F.fin !== undefined) k.add(frustumBox(.07, .17, .02, .06, .065, .04), C.gloss, M.TRIM, 0, roofY(sh, F.fin) - .004, F.fin)
}

/**
 * Dark wheel-well cavity: arch skin facing the tyre plus an inner wall behind it, so no hollow body shows.
 * Every arc point is clamped inside the built shell: below the sill the body tucks under toward the floor,
 * and the cavity follows it inward there instead of poking out of the side as a black wedge.
 */
function liner(sh: Shape, s: -1 | 1, wz: number): T.BufferGeometry {
  const soup = new TriSoup(), r = sh.arch - .012, segs = 7, a0 = -.18, a1 = Math.PI + .18
  const xIn = sh.track - .16, xOut = at(sh, wz, 4) - .005
  const pts = Array.from({length: segs + 1}, (_, i) => {
    const a = a0 + (a1 - a0) * i / segs, y = sh.r + Math.sin(a) * r, z = wz - Math.cos(a) * r
    const x1 = Math.min(xOut, sideX(sh, z, y) - .008)
    return {a, y, z, x0: Math.min(xIn, x1 - .03), x1}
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
  const soup = new TriSoup(), band = .048, zs = sh.st.map(t => t[0])
  // Stay strictly inside the wheel-arch opening [wz - arch, wz + arch] so the front end never overshoots onto the bumper.
  const lo = Math.max(zs[1] + .04, wz - sh.arch), hi = Math.min(zs[zs.length - 2] - .04, wz + sh.arch)
  const archZ = [lo, ...zs.filter(z => z > lo + .02 && z < hi - .02), hi]
  const inner = archZ.map(z => [z, sillY(sh, z) + .004] as const)
  const sillLo = inner[0][1], sillHi = inner[inner.length - 1][1]
  // Outward (away from the wheel) unit normal of the polyline in (z, y), averaged at joints; ends finish vertically on the sill.
  const outer = inner.map(([z, y], i) => {
    if (i === 0) return [Math.max(zs[1] + .02, z - band), sillLo] as const
    if (i === inner.length - 1) return [Math.min(zs[zs.length - 2] - .02, z + band), sillHi] as const
    let nz = 0, ny = 0
    for (const j of [i - 1, i]) {
      const dz = inner[j + 1][0] - inner[j][0], dy = inner[j + 1][1] - inner[j][1], l = Math.hypot(dz, dy) || 1
      nz -= dy / l; ny += dz / l
    }
    const l = Math.hypot(nz, ny) || 1
    return [z + nz / l * band, y + ny / l * band] as const
  })
  const pt = ([z, y]: readonly [number, number], off: number): V3 => [s * (sideX(sh, z, y) + off), y, z]
  for (let i = 0; i < inner.length - 1; i++) {
    const dz = inner[i + 1][0] - inner[i][0], dy = inner[i + 1][1] - inner[i][1]
    const up: V3 = [0, dz, -dy], down: V3 = [0, -dz, dy]
    soup.quad(pt(inner[i], .013), pt(outer[i], .011), pt(outer[i + 1], .011), pt(inner[i + 1], .013), [s, 0, 0], C.trim, M.TRIM)
    soup.quad(pt(outer[i], .011), pt(outer[i], .001), pt(outer[i + 1], .001), pt(outer[i + 1], .011), up, C.trim, M.TRIM)
    soup.quad(pt(inner[i], .013), pt(inner[i], .001), pt(inner[i + 1], .001), pt(inner[i + 1], .013), down, C.trim, M.TRIM)
  }
  for (const [i, dir] of [[0, -1], [inner.length - 1, 1]] as const) {
    soup.quad(pt(inner[i], .013), pt(outer[i], .011), pt(outer[i], .001), pt(inner[i], .001), [0, -1, dir * .3], C.trim, M.TRIM)
  }
  return soup.build(50)
}

/** Straight paint stripe laid on the body side at constant height (police belt, taxi door mark). */
function sideStrip(sh: Shape, s: -1 | 1, z0: number, z1: number, y0: number, y1: number, color: number, off = .005): T.BufferGeometry {
  const soup = new TriSoup(), zs = [z0, ...sh.st.map(t => t[0]).filter(z => z > z0 + .01 && z < z1 - .01), z1]
  const p = (z: number, y: number): V3 => [s * (sideX(sh, z, y) + off), y, z]
  for (let i = 0; i < zs.length - 1; i++) soup.quad(p(zs[i], y0), p(zs[i], y1), p(zs[i + 1], y1), p(zs[i + 1], y0), [s, 0, 0], color, M.PAINT)
  return soup.build(30)
}

/** Taxi roof sign: dark base, white trapezoid shell, lit front and back faces (green = vacant EV, red = ICE). */
function roofSign(k: PartKit, sh: Shape, band: number, far: boolean) {
  const z = .05, y = roofY(sh, z), wb = .60, db = .28, wt = .48, dt = .18, h = .16, y0 = y + .02
  if (!far) k.box(.64, .03, .32, 0, y + .006, z, C.gloss, M.TRIM)
  k.add(frustumBox(wb, db, wt, dt, h), C.signShell, M.TRIM, 0, y0, z)
  const alpha = Math.atan2((db - dt) / 2, h), slant = Math.hypot((db - dt) / 2, h)
  for (const d of [-1, 1]) {
    const g = new T.PlaneGeometry((wb + wt) / 2 * .86, slant * .56).rotateX(d < 0 ? Math.PI + alpha : -alpha)
    k.add(g, band, M.LAMP, 0, y0 + h / 2 + .004 * Math.sin(alpha), z + d * ((db + dt) / 4 + .004 * Math.cos(alpha)))
  }
}

function extras(k: PartKit, kind: CarKind, sh: Shape, far: boolean, paint: Paint) {
  if (kind === 'taxi_ev' || kind === 'taxi_ice') {
    roofSign(k, sh, kind === 'taxi_ev' ? C.signGreen : C.signRed, far)
    if (kind === 'taxi_ice' && !far) for (const s of [-1, 1] as const) {
      // Original blue-and-white door mark on the front doors only.
      k.push(sideStrip(sh, s, -.72, -.24, .70, .735, C.stripeBlue))
      k.push(sideStrip(sh, s, -.72, -.24, .742, .76, C.cream))
    }
  } else if (kind === 'police') {
    const z = -.12, y = roofY(sh, z)
    if (far) {
      k.box(.46, .085, .22, -.25, y + .06, z, C.policeRed, M.LAMP)
      k.box(.46, .085, .22, .25, y + .06, z, C.policeLamp, M.LAMP)
    } else {
      // Black low base, two rounded translucent-looking lenses; straight dark-blue belt stripe on both sides.
      k.box(1.06, .045, .24, 0, y + .012, z, C.gloss, M.TRIM)
      k.rbox(.47, .085, .21, .025, -.25, y + .075, z, C.policeRed, M.LAMP)
      k.rbox(.47, .085, .21, .025, .25, y + .075, z, C.policeLamp, M.LAMP)
      // Level band 2 cm above the front arch crown, 7 mm proud: runs straight over the arch, never clipped.
      for (const s of [-1, 1] as const) k.push(sideStrip(sh, s, -1.85, 2.10, .70, .77, C.policeBlue, .007))
    }
  } else if (kind === 'sedan' && !far) {
    k.box(1.30, .022, .12, 0, at(sh, 2.08, 3) + .012, 2.08, paint(9, 1, 2.08), M.PAINT, -.12)
  }
  if ((kind === 'suv' || kind === 'mpv') && !far) {
    // Low twin roof rails hugging the roof line.
    const [z0, z1, x] = kind === 'suv' ? [-.10, 1.45, .58] : [-1.0, 1.70, .58]
    const zm = (z0 + z1) / 2
    for (const s of [-1, 1]) k.path(.014, [[s * x, at(sh, z0, 3) + .012, z0], [s * x, at(sh, zm, 3) + .016, zm], [s * x, at(sh, z1, 3) + .012, z1]], C.gloss, M.TRIM, 4)
    if (kind === 'suv') {
      k.box(1.32, .035, .20, 0, roofY(sh, 1.76) - .008, 1.82, paint(9, 1.6, 1.82), M.PAINT, .10)
      k.box(.86, .05, .05, 0, .33, sh.st[0][0] + .045, C.chrome, M.METAL)
      k.box(.90, .05, .05, 0, .40, sh.st[sh.st.length - 1][0] - .02, C.chrome, M.METAL)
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
  const sh = shapeOf(kind), far = !!options.far, paint = livery(kind, options.paint ?? 0xffffff, far)
  const k = new PartKit()
  k.push(shell(sh, far, paint))
  details(k, kind, sh, far, paint)
  extras(k, kind, sh, far, paint)
  if (options.wheels ?? true) {
    for (const s of [-1, 1] as const) for (const wz of sh.wz) {
      const g = wheel(sh.r, sh.tw, {far, caliper: options.caliper ?? true, segs: sh.segs, spoke: sh.spoke})
      if (s < 0) mirrorX(g)
      g.translate(s * sh.track, sh.r, wz)
      k.push(g)
    }
  }
  const g = k.merge()
  g.userData.wheels = sh.wz.flatMap(z => [{x: -sh.track, y: 0, z}, {x: sh.track, y: 0, z}])
  g.userData.kind = kind
  return g
}

const TRUCK = {r: .36, track: .80, wz: [-1.75, 1.25] as const}

/**
 * Light-duty box truck (~2980 tris): cab-over with a raked windshield and side glass in black rubber
 * surrounds, twin wipers, door shut lines and a recessed handle, front arch flares, step, bumper with inset
 * lamps, dark under-cab block + front axle, chassis rails, side guards, fuel tank, ribbed aluminium box with
 * rear-door lock bars, tail lamps inset in the rear bar, slim twin mirrors on thin arms, grooved 18-segment
 * tyres on vented steel wheels (inner rear duals simplified), yellow plates.
 */
function truck(far: boolean, paint: number): T.BufferGeometry {
  const k = new PartKit(), {r, track, wz} = TRUCK, zc = -2.48
  if (far) {
    k.box(1.0, .2, 4.9, 0, .58, .30, C.under, M.TRIM)
    k.box(1.86, 1.36, 1.40, 0, 1.36, -1.78, paint, M.PAINT)
    k.box(1.60, .56, .02, 0, 1.70, -2.49, C.glassF, M.GLASS)
    k.box(2.0, 2.0, 3.6, 0, 1.98, .80, C.cargo, M.TRIM)
    k.box(1.4, .12, .03, 0, .95, -2.49, C.led, M.LAMP)
    k.box(1.8, .1, .03, 0, .72, 2.61, C.tail, M.LAMP)
  } else {
    // Cab: lower body and a raked greenhouse whose front face tilts back ~14°.
    k.rbox(1.86, .66, 1.40, .06, 0, 1.11, -1.78, paint, M.PAINT)
    const gh = .62, db = 1.40, dt = 1.20, topZ = .06, y0 = 1.43
    k.add(frustumBox(1.86, db, 1.80, dt, gh, topZ), paint, M.PAINT, 0, y0, -1.78)
    const lean = Math.atan2((db - dt) / 2 + topZ, gh), slant = Math.hypot((db - dt) / 2 + topZ, gh), wsH = slant * .8
    // Windshield parts are laid in the glass plane (local +y runs down the glass) and lifted `off` along its normal.
    const onGlass = (g: T.BufferGeometry, color: number, cls: VehicleMatClass, off: number) =>
      k.add(g.rotateX(Math.PI + lean), color, cls, 0, y0 + gh * .5 + off * Math.sin(lean), -1.78 - (db / 2 + dt / 2 - topZ) / 2 - off * Math.cos(lean))
    onGlass(new T.PlaneGeometry(1.6, wsH), C.glassF, M.GLASS, .005)
    // Black rubber surround over the glass edge, and twin wipers parked on its lower edge.
    for (const v of [-1, 1]) onGlass(new T.PlaneGeometry(1.66, .035).translate(0, v * wsH / 2, 0), C.gloss, M.TRIM, .007)
    for (const u of [-1, 1]) onGlass(new T.PlaneGeometry(.035, wsH).translate(u * .8, 0, 0), C.gloss, M.TRIM, .007)
    for (const u of [-.42, .36]) onGlass(new T.BoxGeometry(.62, .014, .01).rotateZ(.07).translate(u, wsH / 2 - .06, 0), C.gloss, M.TRIM, .013)
    for (const s of [-1, 1] as const) {
      k.add(new T.PlaneGeometry(.62, .44).rotateY(s * Math.PI / 2), C.glassS, M.GLASS, s * .925, y0 + .3, -2.05)
      // Side window rubber frame.
      for (const dy of [-1, 1]) k.add(new T.PlaneGeometry(.66, .03).rotateY(s * Math.PI / 2), C.gloss, M.TRIM, s * .927, y0 + .3 + dy * .22, -2.05)
      for (const dz of [-1, 1]) k.add(new T.PlaneGeometry(.03, .47).rotateY(s * Math.PI / 2), C.gloss, M.TRIM, s * .927, y0 + .3, -2.05 + dz * .31)
      // Door shut lines (front, rear, bottom), recessed pull handle.
      k.box(.012, .62, .02, s * .935, 1.12, -1.36, C.gloss, M.TRIM)
      k.box(.012, .60, .02, s * .935, 1.125, -2.30, C.gloss, M.TRIM)
      k.box(.012, .012, .94, s * .935, .86, -1.83, C.gloss, M.TRIM)
      k.box(.008, .05, .15, s * .936, 1.28, -1.52, C.gloss, M.TRIM)
      k.box(.03, .04, .12, s * .945, 1.28, -1.52, C.chrome, M.METAL)
      // Front arch flare over the steer wheel and a boarding step behind it.
      k.add(fenderArc(r + .07, .10, .04, .18, Math.PI - .18, 6), C.trim, M.TRIM, s * .9, r, wz[0])
      k.box(.26, .035, .22, s * .85, .55, -1.24, C.trim, M.TRIM)
      k.box(.03, .2, .03, s * .9, .64, -1.24, C.gloss, M.TRIM)
      // Truck mirrors on thin arms and a slim upright bracket rod: tall flat glass above a small convex one.
      k.tube(.009, [s * .93, 1.62, -2.36], [s * 1.12, 1.70, -2.345], C.gloss, M.TRIM, 4, true)
      k.tube(.009, [s * .93, 1.30, -2.36], [s * 1.12, 1.30, -2.345], C.gloss, M.TRIM, 4, true)
      k.tube(.008, [s * 1.12, 1.27, -2.345], [s * 1.12, 1.77, -2.345], C.gloss, M.TRIM, 4, true)
      k.box(.09, .24, .03, s * 1.135, 1.60, -2.32, C.gloss, M.TRIM)
      face(k, .078, .22, s * 1.135, 1.60, -2.3045, 1, C.mirror, M.GLASS)
      k.box(.08, .07, .03, s * 1.135, 1.37, -2.32, C.gloss, M.TRIM)
      face(k, .068, .058, s * 1.135, 1.37, -2.3045, 1, C.mirror, M.GLASS)
      // Headlamps inset in the cab front, amber corners.
      k.box(.34, .13, .02, s * .66, .98, zc - .002, C.smoke, M.TRIM)
      face(k, .2, .07, s * .70, .985, zc - .014, -1, C.led, M.LAMP)
      face(k, .07, .07, s * .53, .985, zc - .014, -1, C.amber, M.LAMP)
      // Chassis rail (running forward to the bumper), box sill, side guard (two bars on brackets).
      k.box(.08, .16, 4.8, s * .42, .58, .05, C.under, M.TRIM)
      k.box(.10, .30, 3.6, s * .42, .83, .80, C.under, M.TRIM)
      for (const y of [.46, .62]) k.box(.03, .045, 2.0, s * .98, y, -.15, C.steel, M.METAL)
      for (const z of [-1.0, .7]) k.box(.03, .24, .04, s * .96, .54, z, C.gloss, M.TRIM)
      k.box(.32, .30, .012, s * (track - .13), .42, wz[1] + .45, C.trim, M.TRIM)
      // Cargo box ribs and the jade stripe (original livery).
      k.box(.02, .32, 3.56, s * 1.006, 2.32, .80, C.jade, M.TRIM)
      for (const z of [-.7, .1, .9, 1.7]) k.box(.03, 1.92, .05, s * 1.008, 1.98, z, C.cargoRib, M.TRIM)
      // Rear-door lock bars and handles, rear mudguards, tail lamps inset in the rear bar.
      for (const x of [.22, .72]) {
        k.tube(.012, [s * x, 1.04, 2.615], [s * x, 2.92, 2.615], C.chrome, M.METAL, 4, true)
        k.box(.04, .12, .03, s * x, 1.6, 2.625, C.steel, M.METAL)
      }
      k.box(.40, .03, .50, s * (track - .13), .82, wz[1], C.trim, M.TRIM)
      face(k, .2, .08, s * .70, .62, 2.672, 1, C.tail, M.LAMP)
      face(k, .07, .08, s * .52, .62, 2.672, 1, C.amber, M.LAMP)
      face(k, .07, .08, s * .88, .62, 2.672, 1, C.reverse, M.LAMP)
    }
    k.cyl(.17, .17, .62, 10, -.68, .56, -.55, C.steel, M.METAL, 'z')
    // Dark under-cab block (engine / sump) and the front axle beam: the cab no longer floats over empty space.
    k.box(1.2, .34, 1.0, 0, .62, -1.85, C.under, M.TRIM)
    k.box(1.36, .07, .09, 0, r, wz[0], C.under, M.TRIM)
    // Front fascia: dark grille panel with slats, wrap bumper.
    k.box(.94, .30, .02, 0, 1.10, zc - .002, C.gloss, M.TRIM)
    for (const y of [1.05, 1.15]) k.box(.88, .016, .012, 0, y, zc - .016, C.chrome, M.METAL)
    k.rbox(1.94, .22, .18, .04, 0, .66, zc + .02, C.trim, M.TRIM)
    k.box(.5, .2, .02, 0, .86, 2.63, C.gloss, M.TRIM)
    k.rbox(2.0, 2.0, 3.6, .03, 0, 1.98, .80, C.cargo, M.TRIM)
    for (const s of [-1, 1]) k.box(2.02, .05, .05, 0, s > 0 ? 2.96 : 1.0, 2.6, C.cargoRib, M.TRIM)
    k.box(.02, 1.9, .02, 0, 1.98, 2.605, C.cargoRib, M.TRIM)
    k.box(1.9, .12, .12, 0, .62, 2.60, C.trim, M.TRIM)
    plate(k, .66, zc - .07, -1, 'yellow', false)
    plate(k, .86, 2.62, 1, 'yellow', false)
  }
  const truckWheel = (x: number, z: number, side: -1 | 1) => {
    const g = wheel(r, .24, {far, segs: 18, steel: true})
    if (side < 0) mirrorX(g)
    g.translate(x, r, z)
    k.push(g)
  }
  for (const s of [-1, 1] as const) {
    truckWheel(s * track, wz[0], s)
    truckWheel(s * track, wz[1], s)
    // Inner rear dual: tucked behind the outer wheel, only its tread and inner face ever show.
    if (!far) k.cyl(r, r, .24, 12, s * (track - .26), r, wz[1], C.tire, M.RUBBER, 'x')
  }
  const g = k.merge()
  g.userData.wheels = wz.flatMap(z => [{x: -track, y: 0, z}, {x: track, y: 0, z}])
  g.userData.kind = 'truck'
  return g
}
