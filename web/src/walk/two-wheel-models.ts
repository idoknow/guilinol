import * as T from 'three'
import {mergeGeometries} from 'three/addons/utils/BufferGeometryUtils.js'
import {VEHICLE_MAT as M, type VehicleMatClass} from '../look/vehicle-material'
import {cowlLamp} from './ebike-mounts'
import {
  SHIELD_PROFILES,
  type ShieldProfile,
  shieldPair,
  shieldPatch,
  shieldPlace,
  shieldPoint,
  shieldSkin,
  shieldWedge,
} from './scooter-shield'
import {
  TWO_WHEEL_CATALOG,
  type TwoWheelCatalogEntry,
  type TwoWheelModelId,
  type TwoWheelPlate,
  type TwoWheelStyle,
  twoWheelModelFor,
} from './two-wheel-catalog'
import {EBIKE_AXLES} from './two-wheel-ground'
import {PartKit, TriSoup, chamferBox, fenderArc, frustumBox, latheSolid, latheX, plateStrokes} from './vehicle-parts'

export type {TwoWheelModelId, TwoWheelPlate, TwoWheelStyle} from './two-wheel-catalog'
export {
  TWO_WHEEL_CATALOG,
  TWO_WHEEL_MODELS,
  TWO_WHEEL_PALETTES,
  pickTwoWheelModel,
  pickTwoWheelPaint,
  twoWheelBaseStyle,
  twoWheelModelFor,
} from './two-wheel-catalog'

// IDOK-1042 广西街头 12 款两轮车精模（车头朝 −Z，轮胎最低点 y = 0），目录与调色板见 two-wheel-catalog.ts：
// - 国标电动自行车 ebike_std / 共享车 ebike_shared：外露 U 型低跨钢管车架、20 段闭合截面细胎、黑色金属网车筐、
//   曲柄脚踏 + 椭圆细链罩、单人小鞍座、镀铬圆大灯、碟刹卡钳、前叉防尘套、小绿牌；共享车另加暖白下梁护板、
//   车筐中性提示牌与车尾智能锁（无任何商业字样和品牌色）。
// - 十款踏板电摩共用一套骨架：放样前护板（八套轮廓，见 scooter-shield.ts）+ 内侧储物兜与挂菜钩、双筒前避震
//   （镀铬内管 + 防尘套）、打孔碟盘 + 卡钳、封闭式后轮毂电机大盖、外露后减震、防滑胶条平踏板、放样座桶与坐垫、
//   把套滚花 + 牛角刹把 + 发光液晶仪表、蓝牌 / 黄牌；每款再叠加一眼可辨的专属件（见 head* 灯组与 SPECS）。
// 关节：0 前轮、1 后轮、2 转向总成（绕 z = steeringZ 竖轴转）、3 车身。所有车型的轮半径、轴距、把手抓握点
// （x = ±0.264, y = 1.128, z = −0.262）、坐垫顶高（≈ 0.79 m）与 ebike-mounts.ts 改装挂点一致。

export const TWO_WHEEL_STYLES: readonly TwoWheelStyle[] = ['ebike', 'emoto']

const FZ = -EBIKE_AXLES.front
const RZ = EBIKE_AXLES.rear
const R = EBIKE_AXLES.radius
const AY = R
/** Handlebar grip centre (right hand; mirror x for the left). */
export const TWO_WHEEL_GRIP = {x: 0.264, y: 1.128, z: -0.262} as const
/** Seat top height shared by every body (rider rig sits at the same hip height on all of them). */
export const TWO_WHEEL_SEAT_TOP = 0.79

const C = {
  tire: 0x1d1f22,
  rim: 0xb9c0c6,
  spoke: 0xa5acb2,
  hub: 0x8d949a,
  black: 0x1f2226,
  trim: 0x26292e,
  knurl: 0x34373c,
  wire: 0x2b2e32,
  leather: 0x222428,
  chrome: 0xcdd2d8,
  alloy: 0xbcc2c8,
  alloyDark: 0x34383e,
  disc: 0x9aa1a8,
  caliper: 0x5b6067,
  red: 0xc42a26,
  gold: 0xd9a43a,
  smoke: 0x1a1d21,
  head: 0xfff1d8,
  led: 0xebf4ff,
  lcd: 0x8fdcec,
  tail: 0xc8161d,
  amber: 0xff8c1a,
  glass: 0x1b2a34,
  mirror: 0xa9bfcb,
  cream: 0xeee3cf,
  caramel: 0x8a5a36,
  stitch: 0xe0cfae,
  sofa: 0x2a2522,
  box: 0xd9a02e,
  seam: 0x15171a,
  reflect: 0xcfd6dc,
  // Shared e-bike identifiers: neutral warm white / light grey / graphite, no brand colours.
  sharedGuard: 0xece6d8,
  sharedSign: 0xe2e4e1,
  sharedLock: 0x3a3f44,
  sharedLight: 0xdfe6e8,
}

/** Plate background, ink, width, height. Matte TRIM a notch darker than car plates: no night "sticker glow". */
const PLATE: Readonly<Record<TwoWheelPlate, readonly [number, number, number, number]>> = {
  green: [0x28995a, 0xd9dcdf, 0.15, 0.1],
  blue: [0x1b468c, 0xd9dcdf, 0.2, 0.13],
  yellow: [0xc99a1e, 0x1f2226, 0.22, 0.14],
}

export interface TwoWheelBuildOptions {
  /** Colour of PAINT parts (frame, fenders, panels). Use white when a material colour or batch colour tints them. */
  paint: number
  /** Distance stand-in (<= 300 tris, all joints merged). */
  far?: boolean
  /** Only this joint (0 front wheel, 1 rear wheel, 2 steering, 3 body). */
  joint?: 0 | 1 | 2 | 3
  /** true: only PAINT parts; false: only the others; undefined: both. */
  painted?: boolean
  /** Shared national-standard e-bike: warm-white down-tube guard, basket notice frame, rear smart lock. */
  shared?: boolean
  /** Scooter grab rail (default on); turned off when a top box or tail wing takes its place. */
  grabRail?: boolean
  /** One of the twelve catalogue bodies; defaults follow `twoWheelModelFor(style, shared)`. */
  modelId?: TwoWheelModelId
}

/** Collects parts per joint so the dynamic rig can take them apart again. */
class JointKit extends PartKit {
  owner: number[] = []
  seal(joint: number) {
    while (this.owner.length < this.parts.length) this.owner.push(joint)
  }
}

/** Point in vehicle space (same shape as vehicle-parts' V3). */
type V3 = readonly [number, number, number]
/** Loft section: z, bottom y, top y, half width. */
type Sec = readonly [number, number, number, number]
type Side = (b: number, t: number, w: number) => [number, number][]
/** Colour and material class of a part. */
type Finish = readonly [number, VehicleMatClass]

/** Flat [x, y, z, …] → points. */
function pts(n: readonly number[]): V3[] {
  const out: V3[] = []
  for (let i = 0; i < n.length; i += 3) out.push([n[i], n[i + 1], n[i + 2]])
  return out
}
/** Flat [a, b, …] → pairs. */
function pairs(n: readonly number[]): [number, number][] {
  const out: [number, number][] = []
  for (let i = 0; i < n.length; i += 2) out.push([n[i], n[i + 1]])
  return out
}
/** Flat [z, yBot, yTop, half width, …] → loft sections. */
function secs(n: readonly number[]): Sec[] {
  const out: Sec[] = []
  for (let i = 0; i < n.length; i += 4) out.push([n[i], n[i + 1], n[i + 2], n[i + 3]])
  return out
}
/** Points mirrored to side s (x → s·x). */
const sx = (s: number, p: readonly V3[]) => p.map(q => [q[0] * s, q[1], q[2]] as V3)
const mix = (a: V3, b: V3, t: number): V3 => [
  a[0] + (b[0] - a[0]) * t,
  a[1] + (b[1] - a[1]) * t,
  a[2] + (b[2] - a[2]) * t,
]

/** Half width of a loft at z (linear between sections). */
function secW(list: readonly Sec[], z: number) {
  let i = 0
  while (i < list.length - 2 && z > list[i + 1][0]) i++
  const a = list[i]
  const b = list[i + 1]
  return a[3] + (b[3] - a[3]) * Math.min(Math.max((z - a[0]) / (b[0] - a[0]), 0), 1)
}

/** Flat quad facing +z (dir 1) or −z (dir −1). */
function face(k: PartKit, w: number, h: number, at: V3, dir: number, color: number, cls: VehicleMatClass = M.LAMP) {
  const g = new T.PlaneGeometry(w, h)
  if (dir < 0) g.rotateY(Math.PI)
  k.add(g, color, cls, ...at)
}

/**
 * Rear plate tilted by `tilt` about X, facing backwards: black metal backing, raised frame, matte background
 * (TRIM, so it never reads as a self-lit sticker at night) and two rows of original stroke glyphs.
 */
function bikePlate(k: PartKit, plate: TwoWheelPlate, no: string, y: number, z: number, tilt: number) {
  const [bg, ink, w, h] = PLATE[plate]
  const part = (g: T.BufferGeometry, d: number, color: number, cls: VehicleMatClass) =>
    k.add(g.translate(0, 0, d).rotateX(tilt), color, cls, 0, y, z)
  part(new T.BoxGeometry(w + 0.02, h + 0.02, 0.006), -0.004, C.black, M.METAL)
  part(new T.BoxGeometry(w, h, 0.004), 0, 0xcfd3d6, M.TRIM)
  part(new T.PlaneGeometry(w - 0.014, h - 0.014), 0.0035, bg, M.TRIM)
  const rows: [string, number, number, number][] = [
    ['桂C', h * 0.2, h * 0.25, w * 0.15],
    [no, h * 0.34, -h * 0.14, w * (no.length > 4 ? 0.16 : 0.2)],
  ]
  for (const [text, gh, gy, pitch] of rows) {
    for (const s of plateStrokes(text, w * 0.11, gh, pitch))
      part(new T.PlaneGeometry(s.w, s.h).translate(s.x, gy + s.y, 0), 0.0055, ink, M.TRIM)
  }
}

/** Rubber grips on the rider's hands with a knurled band, chrome bar-end weights, lever perches, horn levers. */
function grips(k: JointKit, r: number) {
  for (const s of [-1, 1]) {
    const a: V3 = [s * 0.205, 1.128, -0.271]
    const b: V3 = [s * 0.322, 1.128, -0.255]
    k.tube(r, a, b, C.black, M.TRIM, 6)
    k.tube(r + 0.0016, mix(a, b, 0.42), mix(a, b, 0.58), C.knurl, M.RUBBER, 6, true)
    k.tube(r * 0.85, b, [s * 0.334, 1.128, -0.253], C.chrome, M.METAL, 6, true)
    k.box(0.026, 0.028, 0.034, s * 0.197, 1.136, -0.283, C.alloyDark, M.METAL)
    k.box(0.12, 0.012, 0.02, s * 0.25, 1.142, -0.3, C.trim, M.TRIM, 0, s * 0.15, s * -0.06)
  }
}

// ---------------------------------------------------------------------------------------------------------------
// National-standard e-bike

/** Spoked e-bike wheel: one closed 20-segment section (chamfered rim + slim tyre), spokes, hub, front disc. */
function ebikeWheel(k: JointKit, rear: boolean, z: number) {
  const rim = [C.rim, M.METAL] as const
  const tyre = [C.tire, M.RUBBER] as const
  const loop = pairs([0.162, -0.016, 0.184, -0.033, R, 0, 0.184, 0.033, 0.162, 0.016])
  k.push(latheSolid(loop, [rim, tyre, tyre, rim, rim], 20, 70).translate(0, AY, z))
  const hubR = rear ? 0.085 : 0.035
  for (let i = 0; i < 6; i++) {
    const a = (i * Math.PI) / 3 + (rear ? 0.2 : 0)
    const side = i % 2 ? 1 : -1
    const hub: V3 = [side * 0.016, AY + Math.sin(a) * hubR * 0.8, z + Math.cos(a) * hubR * 0.8]
    k.tube(0.0045, hub, [side * 0.006, AY + Math.sin(a) * 0.164, z + Math.cos(a) * 0.164], C.spoke, M.METAL, 3, true)
  }
  if (rear) {
    // Closed hub motor with chrome axle caps.
    k.cyl(0.085, 0.085, 0.075, 10, 0, AY, z, C.hub, M.METAL, 'x')
    k.cyl(0.022, 0.022, 0.095, 6, 0, AY, z, C.chrome, M.METAL, 'x')
    return
  }
  k.cyl(0.035, 0.035, 0.07, 6, 0, AY, z, C.hub, M.METAL, 'x')
  for (const s of [-1, 1]) {
    const disc = new T.RingGeometry(0.036, 0.07, 10, 1).rotateY((s * Math.PI) / 2)
    k.add(disc, C.disc, M.METAL, -0.043 + s * 0.001, AY, z)
  }
}

/** Open wire basket: rims, corner posts and a sparse grid of thin bars, lowered below the round lamp. */
function basket(k: JointKit, shared: boolean) {
  const x0 = 0.152
  const zf = -0.785
  const zb = -0.535
  const yb = 0.785
  const yt = 1.0
  const ym = (yb + yt) / 2
  const rim = (a: V3, b: V3) => k.tube(0.007, a, b, C.wire, M.TRIM, 3, true)
  const bar = (a: V3, b: V3) => k.tube(0.0045, a, b, C.wire, M.TRIM, 3, true)
  for (const z of [zf, zb]) rim([-x0, yt, z], [x0, yt, z])
  for (const s of [-1, 1]) rim([s * x0, yt, zf], [s * x0, yt, zb])
  for (const z of [zf, zb]) bar([-x0, yb, z], [x0, yb, z])
  for (const s of [-1, 1]) bar([s * x0, yb, zf], [s * x0, yb, zb])
  bar([0, yb, zf], [0, yb, zb])
  for (const s of [-1, 1]) for (const z of [zf, zb]) rim([s * x0, yb, z], [s * x0, yt, z])
  for (const x of [-0.076, 0, 0.076]) bar([x, yb, zf], [x, yt, zf])
  bar([-x0, ym, zf], [x0, ym, zf])
  for (const s of [-1, 1]) bar([s * x0, ym, zf], [s * x0, ym, zb])
  bar([-x0, ym, zb], [x0, ym, zb])
  // Slim flat strap from the head tube to the basket back wall (no bulky block).
  k.box(0.05, 0.014, 0.06, 0, 0.915, -0.507, C.black, M.TRIM)
  if (shared) {
    // Light-grey notice plate on the basket front with an original mark: a small graphite square frame and two
    // short bars (no lettering, no brand colour).
    const zs = zf - 0.0115
    k.box(0.16, 0.08, 0.006, 0, 0.9, zf - 0.008, C.sharedSign, M.TRIM)
    face(k, 0.026, 0.026, [0.048, 0.9, zs], -1, C.sharedLock, M.TRIM)
    face(k, 0.014, 0.014, [0.048, 0.9, zs - 0.0006], -1, C.sharedSign, M.TRIM)
    face(k, 0.075, 0.008, [-0.022, 0.912, zs], -1, C.sharedLock, M.TRIM)
    face(k, 0.052, 0.008, [-0.034, 0.889, zs], -1, C.sharedLock, M.TRIM)
  }
}

function ebikeSteering(k: JointKit, shared: boolean) {
  // Thin hydraulic fork: black sliders, rubber dust boots, chrome stanchions, crown, head tube, stem.
  for (const s of [-1, 1]) {
    k.tube(0.021, [s * 0.055, AY, FZ], [s * 0.055, 0.46, -0.597], C.black, M.TRIM, 5, true)
    k.tube(0.024, [s * 0.055, 0.43, -0.607], [s * 0.054, 0.5, -0.587], C.knurl, M.RUBBER, 5, true)
    k.tube(0.017, [s * 0.055, 0.44, -0.604], [s * 0.05, 0.8, -0.505], C.chrome, M.METAL, 5, true)
  }
  // Disc-brake caliper on the left slider.
  k.box(0.02, 0.05, 0.04, -0.05, 0.29, -0.62, C.red, M.METAL, 0.6)
  k.box(0.15, 0.04, 0.06, 0, 0.8, -0.505, C.black, M.TRIM, -0.26)
  k.tube(0.026, [0, 0.78, -0.512], [0, 1.02, -0.45], 0xffffff, M.PAINT, 6)
  k.tube(0.022, [0, 1.02, -0.45], [0, 1.1, -0.385], C.black, M.TRIM, 6, true)
  // Small painted guard on the front of the head tube; chrome shopping-bag hook behind it.
  k.box(0.13, 0.2, 0.016, 0, 0.86, -0.52, 0xffffff, M.PAINT, -0.26)
  k.path(0.005, pts([0, 0.96, -0.452, 0, 0.96, -0.415, 0, 0.93, -0.405]), C.chrome, M.METAL, 4)
  // Bare swept handlebar into the grips.
  k.tube(0.012, [-0.13, 1.1, -0.38], [0.13, 1.1, -0.38], C.chrome, M.METAL, 6, true)
  for (const s of [-1, 1]) {
    k.tube(0.012, [s * 0.13, 1.1, -0.38], [s * 0.205, 1.126, -0.272], C.chrome, M.METAL, 6, true)
    // Thin-stalk round mirrors: graphite shell, mirror glass facing the rider.
    k.tube(0.006, [s * 0.17, 1.105, -0.36], [s * 0.23, 1.36, -0.37], C.chrome, M.METAL, 4, true)
    k.cyl(0.042, 0.042, 0.012, 6, s * 0.235, 1.39, -0.37, C.wire, M.TRIM, 'z', true)
    k.add(new T.CircleGeometry(0.042, 6).rotateY(Math.PI), C.wire, M.TRIM, s * 0.235, 1.39, -0.376)
    k.add(new T.CircleGeometry(0.038, 6), C.mirror, M.GLASS, s * 0.235, 1.39, -0.3635)
    k.box(0.04, 0.03, 0.02, s * 0.16, 1.06, -0.47, C.amber, M.LAMP)
  }
  grips(k, 0.017)
  // Retro round headlamp: chrome bucket open at the front (ring + glass close it), warm-white glass, bright core.
  const L = cowlLamp
  k.cyl(0.066, 0.084, 0.075, 10, 0, L.y, L.z + 0.0125, C.chrome, M.METAL, 'z', true)
  k.add(new T.CircleGeometry(0.066, 8), C.chrome, M.METAL, 0, L.y, L.z + 0.05)
  k.add(new T.CircleGeometry(0.065, 10).rotateY(Math.PI), C.head, M.LAMP, 0, L.y, L.z - 0.022)
  k.add(new T.RingGeometry(0.063, 0.0845, 10, 1).rotateY(Math.PI), C.chrome, M.METAL, 0, L.y, L.z - 0.025)
  k.add(new T.CircleGeometry(0.026, 6).rotateY(Math.PI), C.led, M.LAMP, 0, L.y, L.z - 0.0245)
  k.box(0.03, 0.08, 0.03, 0, 1.05, -0.44, C.black, M.TRIM)
  // Small colour LCD facing the rider: glass, lit speed field.
  k.box(0.1, 0.05, 0.02, 0, 1.13, -0.4, C.black, M.TRIM, -0.5)
  k.add(new T.PlaneGeometry(0.085, 0.035).translate(0, 0, 0.011).rotateX(-0.5), C.glass, M.GLASS, 0, 1.13, -0.4)
  k.add(new T.PlaneGeometry(0.04, 0.018).translate(0, 0.002, 0.012).rotateX(-0.5), C.lcd, M.LAMP, 0, 1.13, -0.4)
  // Rounded front fender on the fork
  k.add(fenderArc(0.262, 0.085, 0.012, 0.3, 2.05, 5), 0xffffff, M.PAINT, 0, AY, FZ)
  basket(k, shared)
}

function ebikeBody(k: JointKit, shared: boolean, no: string) {
  // Exposed low-step U steel tube frame (body colour)
  k.path(0.024, pts([0, 0.8, -0.5, 0, 0.5, -0.42, 0, 0.24, -0.3, 0, 0.23, -0.06]), 0xffffff, M.PAINT, 4)
  for (const s of [-1, 1]) {
    k.tube(0.016, [s * 0.07, 0.225, -0.32], [s * 0.07, 0.225, 0.1], 0xffffff, M.PAINT, 4, true)
    k.tube(0.016, [s * 0.07, 0.235, 0.08], [s * 0.08, 0.7, 0.36], 0xffffff, M.PAINT, 4, true)
    k.tube(0.014, [s * 0.08, 0.7, 0.36], [s * 0.08, 0.72, 0.81], 0xffffff, M.PAINT, 4, true)
    k.tube(0.016, [s * 0.065, 0.235, 0.1], [s * 0.065, AY, RZ], 0xffffff, M.PAINT, 4, true)
    // Twin rear shocks: chrome rod on the chain stay into a black body bolted under the rack rail.
    k.tube(0.011, [s * 0.07, 0.252, 0.585], [s * 0.08, 0.47, 0.52], C.chrome, M.METAL, 4, true)
    k.tube(0.019, [s * 0.08, 0.46, 0.523], [s * 0.085, 0.705, 0.45], C.black, M.TRIM, 6, true)
    k.box(0.04, 0.03, 0.02, s * 0.09, 0.67, 0.82, C.amber, M.LAMP)
  }
  // Low flat footboard (rubber-mat top at y = 0.236 matching rider shoe soles, clearance 0.20 m >= 0.15 m).
  k.box(0.29, 0.034, 0.34, 0, 0.218, -0.17, 0xffffff, M.PAINT)
  k.add(new T.PlaneGeometry(0.27, 0.3).rotateX(-Math.PI / 2), C.trim, M.TRIM, 0, 0.236, -0.17)
  // Upright battery pack under the seat
  k.box(0.15, 0.3, 0.2, 0, 0.5, 0.22, 0xffffff, M.PAINT)
  k.box(0.152, 0.04, 0.202, 0, 0.6, 0.22, C.black, M.TRIM)
  // Short single saddle
  k.add(chamferBox(0.24, 0.075, 0.38, 0.025), C.leather, M.TRIM, 0, TWO_WHEEL_SEAT_TOP - 0.0375, 0.24)
  k.box(0.18, 0.05, 0.3, 0, 0.69, 0.24, C.black, M.TRIM)
  // Rear fender, short compact rack, tail lamp tucked under its end, small green plate on a black backing.
  k.add(fenderArc(0.262, 0.085, 0.012, 1.35, 2.75, 4), 0xffffff, M.PAINT, 0, AY, RZ)
  k.box(0.16, 0.012, 0.22, 0, 0.728, 0.7, C.black, M.TRIM)
  k.box(0.11, 0.084, 0.04, 0, 0.682, 0.8, C.black, M.TRIM)
  k.box(0.09, 0.04, 0.03, 0, 0.67, 0.817, C.tail, M.LAMP)
  k.box(0.03, 0.1, 0.02, 0, 0.6, 0.815, C.black, M.TRIM)
  bikePlate(k, 'green', no, 0.55, 0.829, -0.2)
  // Slim rounded chain case on the right, ending in front of the rear motor hub; crank arms on one line through
  // the bottom bracket (left arm forward-down, clear of the side stand at z = 0.14), flat pedals.
  k.cyl(0.014, 0.014, 0.26, 6, 0, 0.27, 0.08, C.hub, M.METAL, 'x', true)
  const chainCase = new T.CylinderGeometry(0.042, 0.055, 0.51, 8).rotateX(Math.PI / 2).rotateX(0.068)
  k.add(chainCase.scale(0.28, 1, 1), 0xffffff, M.PAINT, 0.098, 0.2525, 0.275)
  k.box(0.014, 0.022, 0.15, 0.122, 0.305, 0.14, C.alloyDark, M.METAL, -0.528)
  k.box(0.014, 0.022, 0.15, -0.095, 0.235, 0.02, C.alloyDark, M.METAL, -0.528)
  k.box(0.09, 0.022, 0.06, 0.175, 0.34, 0.2, C.black, M.TRIM)
  k.box(0.09, 0.022, 0.06, -0.15, 0.2, -0.04, C.black, M.TRIM)
  if (shared) {
    // Warm-white guard over the lower down tube, graphite smart-lock module on the rack.
    k.box(0.065, 0.24, 0.05, 0, 0.415, -0.36, C.sharedGuard, M.TRIM, -0.615)
    k.box(0.14, 0.07, 0.09, 0, 0.77, 0.7, C.sharedLock, M.TRIM)
    face(k, 0.06, 0.018, [0, 0.785, 0.7455], 1, C.sharedLight)
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Scooter building blocks

interface WheelSpec {
  /** Spoke count; 0 = retro pressed disc with round holes. */
  readonly spokes: number
  /** Each spoke split into a slim Y. */
  readonly y?: boolean
  readonly rim: number
  /** Contrast pin-stripe on the rim lip. */
  readonly stripe?: number
  /** Tyre half width. */
  readonly hw: number
}

/** Fat scooter wheel: 16-segment tyre, alloy lips, spokes or disc, front drilled brake disc, rear hub-motor cover. */
function scooterWheel(k: JointKit, rear: boolean, z: number, w: WheelSpec) {
  const hw = w.hw
  const q = Math.PI / 2
  const tyre = pairs([R * 0.68, -hw, R * 0.95, -hw, R, 0, R * 0.95, hw, R * 0.68, hw])
  k.add(latheX(tyre, 16, 55), C.tire, M.RUBBER, 0, AY, z)
  for (const s of [-1, 1]) {
    const lip = pairs([R * 0.68, s * hw, R * 0.6, s * (hw + 0.002)])
    k.add(latheX(s > 0 ? lip : lip.reverse(), 16, 70), w.rim, M.METAL, 0, AY, z)
    if (w.stripe !== undefined) {
      const stripe = new T.RingGeometry(R * 0.6, R * 0.64, 10, 1).rotateY(s * q)
      k.add(stripe, w.stripe, M.TRIM, s * (hw + 0.003), AY, z)
    }
    if (w.spokes) {
      // Dark wheel barrel face behind the spokes (its side is hidden inside the tyre).
      k.add(new T.CircleGeometry(R * 0.6, 10).rotateY(s * q), C.alloyDark, M.TRIM, s * (hw - 0.01), AY, z)
      continue
    }
    k.add(new T.CircleGeometry(R * 0.6, 12).rotateY(s * q), w.rim, M.METAL, s * (hw - 0.004), AY, z)
    for (let i = 0; i < 4; i++) {
      const a = (i * Math.PI) / 2 + (rear ? 0.4 : 0)
      const hole = new T.CircleGeometry(0.021, 6).rotateY(s * q)
      k.add(hole, C.alloyDark, M.TRIM, s * (hw - 0.003), AY + Math.sin(a) * R * 0.38, z + Math.cos(a) * R * 0.38)
    }
  }
  for (let i = 0; i < w.spokes; i++) {
    const a = (i * Math.PI * 2) / w.spokes + (rear ? 0.4 : 0)
    for (const t of w.y ? [-0.11, 0.11] : [0]) {
      const spoke = new T.BoxGeometry(2 * hw - 0.008, R * 0.44, w.y ? 0.016 : 0.028).translate(0, R * 0.36, 0)
      k.add(spoke.rotateX(a + t), w.rim, M.METAL, 0, AY, z)
    }
  }
  if (rear) {
    // Closed hub-motor cover proud of both tyre walls, chrome axle nut.
    k.cyl(0.092, 0.092, 2 * hw + 0.014, 10, 0, AY, z, C.hub, M.METAL, 'x')
    k.cyl(0.03, 0.03, 2 * hw + 0.03, 6, 0, AY, z, C.chrome, M.METAL, 'x')
    return
  }
  k.cyl(R * 0.16, R * 0.16, 2 * hw + 0.004, 6, 0, AY, z, C.chrome, M.METAL, 'x')
  // Drilled brake disc on the left, both faces.
  const dx = -hw - 0.008
  for (const s of [-1, 1]) {
    const disc = new T.RingGeometry(0.062, 0.118, 12, 1).rotateY(s * q)
    k.add(disc, C.disc, M.METAL, dx + s * 0.0015, AY, z)
  }
  for (let i = 0; i < 6; i++) {
    const a = (i * Math.PI) / 3
    const hole = new T.CircleGeometry(0.008, 4).rotateY(-q)
    k.add(hole, C.alloyDark, M.TRIM, dx - 0.0022, AY + Math.sin(a) * 0.09, z + Math.cos(a) * 0.09)
  }
}

type Fork = 'boot' | 'chrome' | 'heavy'
type Bar = 'cowl' | 'big' | 'square' | 'bare'
type Mirror = 'oval' | 'round' | 'square'
type Dash = 'wide' | 'square' | 'round' | 'frame'
type Rail = 'u' | 'back' | 'horn' | 'none'
type TailLamp = 'flush' | 'round' | 'c' | 'split' | 'float' | 'tip'

/** Telescopic fork outside the tyre: slider, rubber dust boot, chrome stanchion; caliper on the left disc. */
function scooterFork(k: JointKit, kind: Fork, hw: number, caliper: number) {
  const r = kind === 'heavy' ? 0.035 : 0.03
  const x = hw + r + 0.004
  const lower = kind === 'chrome' ? C.chrome : C.alloyDark
  for (const s of [-1, 1]) {
    k.tube(r, [s * x, AY, FZ], [s * x, 0.42, -0.6], lower, kind === 'chrome' ? M.METAL : M.TRIM, 6, true)
    k.tube(r + 0.004, [s * x, 0.4, -0.606], [s * x, 0.52, -0.573], C.black, M.TRIM, 6, true)
    k.tube(r - 0.004, [s * x, 0.5, -0.578], [s * 0.07, 0.8, -0.5], C.chrome, M.METAL, 6, true)
  }
  k.box(0.04, 0.09, 0.05, -(hw + 0.016), 0.3, -0.73, caliper, M.METAL, 0.8)
}

/** Cowl top height per bar style (mirror stalks start just under it). */
const COWL_TOP: Readonly<Record<Bar, number>> = {cowl: 1.165, big: 1.178, square: 1.15, bare: 1.19}
/** Cowl frustum: base width, base depth, top width, top depth, height. */
const COWL: Readonly<Record<Exclude<Bar, 'bare'>, readonly number[]>> = {
  cowl: [0.4, 0.22, 0.3, 0.16, 0.1],
  big: [0.44, 0.24, 0.34, 0.17, 0.12],
  square: [0.35, 0.2, 0.33, 0.18, 0.085],
}

function handlebar(k: JointKit, bar: Bar) {
  if (bar === 'bare') {
    // Exposed chrome high-rise bar on a painted headstock cap (no cowl).
    k.box(0.17, 0.07, 0.15, 0, 1.085, -0.43, 0xffffff, M.PAINT)
    k.tube(0.015, [0, 1.1, -0.43], [0, 1.19, -0.41], C.chrome, M.METAL, 6)
    k.tube(0.012, [-0.15, 1.19, -0.4], [0.15, 1.19, -0.4], C.chrome, M.METAL, 6)
    for (const s of [-1, 1]) k.tube(0.012, [s * 0.15, 1.19, -0.4], [s * 0.21, 1.128, -0.272], C.chrome, M.METAL, 6)
    return
  }
  const [wb, db, wt, dt, h] = COWL[bar]
  // The shield's top row rises into the cowl's underside: no separate neck tube, no gap (scooter-shield.ts).
  k.add(frustumBox(wb, db, wt, dt, h), 0xffffff, M.PAINT, 0, COWL_TOP[bar] - h, -0.37)
  for (const s of [-1, 1]) k.tube(0.012, [s * 0.16, 1.115, -0.3], [s * 0.21, 1.128, -0.271], C.chrome, M.METAL, 6)
}

/** Mirrors: oval sport shells, round chrome retro shells or square minimalist shells; glass faces the rider. */
function mirrors(k: JointKit, kind: Mirror, bar: Bar) {
  const round = kind === 'round'
  const segs = kind === 'square' ? 4 : round ? 8 : 6
  const t0 = kind === 'square' ? Math.PI / 4 : 0
  const r = round ? 0.045 : 0.04
  const shell = round ? C.chrome : C.black
  const cls = round ? M.METAL : M.TRIM
  const [sxs, sys] = kind === 'oval' ? [1.9, 0.8] : [kind === 'square' ? 1.6 : 1, 1]
  const base: V3 = bar === 'bare' ? [0.12, 1.19, -0.4] : [0.15, COWL_TOP[bar] - 0.005, -0.38]
  for (const s of [-1, 1]) {
    const c: V3 = [s * 0.27, 1.355, -0.4]
    k.tube(round ? 0.006 : 0.008, [s * base[0], base[1], base[2]], [s * 0.255, 1.33, -0.4], shell, cls, 4, true)
    const fit = (g: T.BufferGeometry) => g.scale(sxs, sys, 1).rotateY(s * 0.2)
    k.add(fit(new T.CylinderGeometry(r, r, 0.025, segs, 1, true, t0).rotateX(Math.PI / 2)), shell, cls, ...c)
    k.add(fit(new T.CircleGeometry(r, segs, t0).rotateY(Math.PI).translate(0, 0, -0.0125)), shell, cls, ...c)
    k.add(fit(new T.CircleGeometry(r * 0.9, segs, t0).translate(0, 0, 0.0135)), C.mirror, M.GLASS, ...c)
  }
}

/** Floating instrument facing the rider: wide / square / framed LCD or a round chrome dial, softly lit. */
function dash(k: JointKit, kind: Dash, bar: Bar) {
  const y = bar === 'bare' ? 1.235 : 1.225
  const z = bar === 'bare' ? -0.41 : -0.36
  const tilt = -0.55
  const plane = (w: number, h: number, dy: number, dz: number) =>
    new T.PlaneGeometry(w, h).translate(0, dy, dz).rotateX(tilt)
  const lit = (w: number, h: number, dy: number, color: number) =>
    k.add(plane(w, h, dy, 0.0125), color, M.LAMP, 0, y, z)
  k.box(0.03, 0.06, 0.02, 0, y - 0.045, z, C.black, M.TRIM)
  if (kind === 'round') {
    const dial = new T.CylinderGeometry(0.058, 0.058, 0.022, 8).rotateX(Math.PI / 2).rotateX(tilt)
    k.add(dial, C.chrome, M.METAL, 0, y, z)
    k.add(new T.CircleGeometry(0.05, 8).translate(0, 0, 0.0115).rotateX(tilt), C.glass, M.GLASS, 0, y, z)
    lit(0.05, 0.018, -0.012, C.lcd)
    return
  }
  const [w, h] = kind === 'wide' ? [0.22, 0.085] : kind === 'frame' ? [0.17, 0.09] : [0.13, 0.085]
  if (kind === 'frame') k.box(w + 0.016, h + 0.016, 0.01, 0, y, z, C.alloy, M.METAL, tilt)
  k.box(w, h, 0.02, 0, y, z, C.black, M.TRIM, tilt)
  k.add(plane(w - 0.03, h - 0.022, 0, 0.0105), C.glass, M.GLASS, 0, y, z)
  lit(w * 0.34, h * 0.34, -h * 0.06, C.lcd)
  lit(w - 0.07, 0.008, h * 0.27, C.led)
}

/** Double-sided wrap-around screen (4 × 2 cells, horizontal radius 0.5 m, top 12 % narrower). */
function visor(k: JointKit, w: number, h: number, yb: number, zb: number, lean: number) {
  const soup = new TriSoup()
  const P = (i: number, j: number): V3 => {
    const v = (h * j) / 2
    const x = (-w / 2 + (w * i) / 4) * (1 - 0.06 * j)
    return [x, yb + v * Math.cos(lean), zb + v * Math.sin(lean) + x * x]
  }
  for (let j = 0; j < 2; j++)
    for (let i = 0; i < 4; i++) {
      const q = [P(i, j), P(i + 1, j), P(i + 1, j + 1), P(i, j + 1)] as const
      for (const o of [-1, 1]) soup.quad(...q, [0, 0.3, o], C.glass, M.GLASS)
    }
  k.push(soup.build(60))
}

/** z of the inner knee guard at height y (centre line). */
function innerZ(p: ShieldProfile, y: number) {
  const rows = p.rows
  let r = 0
  while (r < rows.length - 2 && y > rows[r + 1][0]) r++
  const a = rows[r]
  const b = rows[r + 1]
  const t = (y - a[0]) / (b[0] - a[0])
  return a[1] + a[3] + (b[1] + b[3] - a[1] - a[3]) * t
}

/** Closed loft along z (sides in `color`, black underside, optional two-tone lower panels) from sections. */
function loft(k: JointKit, list: readonly Sec[], side: Side, paint: Finish, crease: number, tone?: number) {
  const [color, cls] = paint
  const rings = list.map(([z, b, t, w]) => {
    const s = side(b, t, w)
    return [...s.map(([x, y]) => [x, y, z] as V3), ...s.reverse().map(([x, y]) => [-x, y, z] as V3)]
  })
  const m = rings[0].length
  const main = new TriSoup()
  const under = new TriSoup()
  for (let i = 0; i < rings.length - 1; i++) {
    const yc = (list[i][1] + list[i][2]) / 2
    for (let q = 0; q < m; q++) {
      const a = rings[i][q]
      const b = rings[i][(q + 1) % m]
      const c = rings[i + 1][(q + 1) % m]
      const d = rings[i + 1][q]
      const low = tone !== undefined && (q === 0 || q === m - 2)
      if (q === m - 1) under.quad(a, b, c, d, [0, -1, 0], C.black, M.TRIM)
      else {
        const out: V3 = q === m / 2 - 1 ? [0, 1, 0] : [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2 - yc, 0]
        main.quad(a, b, c, d, out, low ? (tone as number) : color, low ? M.TRIM : cls)
      }
    }
  }
  for (const [ri, dir] of [
    [0, -1],
    [rings.length - 1, 1],
  ] as const) {
    const r = rings[ri]
    const s = list[ri]
    const centre: V3 = [0, (s[1] + s[2]) / 2, s[0]]
    for (let q = 0; q < m; q++) {
      const a = r[q]
      const b = r[(q + 1) % m]
      const cross = (a[0] - centre[0]) * (b[1] - centre[1]) - (a[1] - centre[1]) * (b[0] - centre[0])
      if (cross * dir >= 0) main.tri(centre, a, b, color, cls)
      else main.tri(centre, b, a, color, cls)
    }
  }
  k.push(main.build(crease))
  k.push(under.build(crease))
}

/** Cross section from factors [x / w, (y − yBot) / height, …], right half, bottom to top. */
const shape =
  (f: readonly number[]): Side =>
  (b, t, w) =>
    pairs(f).map(([x, y]): [number, number] => [w * x, b + (t - b) * y])
const SOFT = shape([0.75, 0, 1, 0.28, 1, 0.6, 0.96, 0.85, 0.62, 1])
const ROUND = shape([0.6, 0, 0.94, 0.22, 1, 0.52, 0.9, 0.88, 0.55, 1])
const FACET = shape([0.72, 0, 1, 0.36, 0.97, 0.62, 0.84, 0.92, 0.5, 1])
const CUSHION = shape([0.86, 0, 1, 0.5, 0.86, 0.82, 0.45, 1])
const SOFA = shape([0.84, 0, 1, 0.45, 0.92, 0.76, 0.5, 1])

/** Flat footboard: paint body, rubber mat at y = 0.236 (rider shoe soles), anti-slip ribs, chamfered under-guard. */
function board(k: JointKit, w: number, d: number, z: number, ribs: number) {
  k.add(chamferBox(w, 0.05, d, 0.02), 0xffffff, M.PAINT, 0, 0.211, z)
  k.add(new T.PlaneGeometry(w - 0.04, d - 0.04).rotateX(-Math.PI / 2), C.trim, M.TRIM, 0, 0.2365, z)
  for (let i = 0; i < ribs; i++) {
    const x = (i / (ribs - 1) - 0.5) * (w - 0.1)
    k.box(0.012, 0.004, d - 0.08, x, 0.2385, z, C.knurl, M.RUBBER)
  }
  k.add(frustumBox(w * 0.65, d * 0.78, w * 0.95, d * 0.91, 0.031), C.trim, M.TRIM, 0, 0.16, z)
}

function rails(k: JointKit, kind: Rail, pad: number, x: number) {
  if (kind === 'none') return
  if (kind === 'horn') {
    // Split "horn" grab handles either side of the raised pillion.
    const horn = pts([0.205, 0.76, 0.56, 0.215, 0.835, 0.8, 0.15, 0.852, 0.9])
    for (const s of [-1, 1]) k.path(0.013, sx(s, horn), C.alloy, M.METAL, 4)
    return
  }
  // U rail: open tubes, both feet sink into the tail shell.
  const u = pts([-x, 0.77, 0.6, -x, 0.8, 0.9, x, 0.8, 0.9, x, 0.77, 0.6])
  for (let i = 0; i < 3; i++) k.tube(0.014, u[i], u[i + 1], C.chrome, M.METAL, 5, true)
  if (kind !== 'back') return
  // Small pillion backrest on the rail.
  for (const s of [-1, 1]) k.tube(0.009, [s * 0.07, 0.795, 0.9], [s * 0.07, 0.86, 0.915], C.black, M.TRIM, 4)
  k.add(chamferBox(0.22, 0.11, 0.045, 0.014), pad, M.TRIM, 0, 0.89, 0.928, -0.2)
}

/** Rear shocks standing on the swing arm; sport bodies add coil springs and piggy-back gas cans. */
function shocks(k: JointKit, coil?: readonly [number, number]) {
  for (const s of [-1, 1]) {
    const a: V3 = [s * 0.09, 0.293, 0.58]
    const b: V3 = [s * 0.1, 0.56, 0.42]
    k.tube(0.02, a, b, C.chrome, M.METAL, 6, true)
    if (!coil) continue
    for (const t of [0.08, 0.18, 0.28]) k.tube(0.03, mix(a, b, t), mix(a, b, t + 0.03), coil[0], M.METAL, 5, true)
    const o = (p: V3): V3 => [p[0] + s * 0.032, p[1], p[2] + 0.03]
    k.tube(0.017, o(mix(a, b, 0.08)), o(mix(a, b, 0.42)), coil[1], M.METAL, 5)
  }
}

/** Swing arm: tapered alloy motor arm on the left; slim black arm on the right, or a second cast arm. */
function swingArm(k: JointKit, cast: boolean) {
  const w = cast ? 0.058 : 0.048
  k.add(frustumBox(w, 0.48, w - 0.012, 0.4, 0.07, 0.02), C.alloy, M.METAL, -0.09, 0.215, 0.38)
  if (cast) k.add(frustumBox(w, 0.48, w - 0.012, 0.4, 0.07, 0.02), C.alloy, M.METAL, 0.09, 0.215, 0.38)
  else k.box(0.026, 0.056, 0.48, 0.09, 0.257, 0.38, C.black, M.TRIM)
}

/** Tail lamp on the flat end cap of the tail loft (end = last section). */
function tailLamp(k: JointKit, kind: TailLamp, end: Sec) {
  const [z, b, t, w] = end
  const y = b + (t - b) * 0.62
  const zf = z + 0.0015
  const amber = (x: number, yy: number) => face(k, 0.04, 0.02, [x, yy, zf + 0.001], 1, C.amber)
  if (kind === 'flush') {
    face(k, w * 1.36, 0.05, [0, y, zf], 1, C.smoke, M.TRIM)
    face(k, w * 1.21, 0.026, [0, y + 0.003, zf + 0.002], 1, C.tail)
    for (const s of [-1, 1]) amber(s * w * 0.43, y - 0.05)
  } else if (kind === 'round') {
    const yc = (b + t) / 2
    k.add(new T.RingGeometry(0.03, 0.037, 10, 1), C.chrome, M.METAL, 0, yc, zf + 0.001)
    k.add(new T.CircleGeometry(0.031, 10), C.tail, M.LAMP, 0, yc, zf + 0.002)
    for (const s of [-1, 1]) amber(s * w * 0.6, b + 0.03)
  } else if (kind === 'c') {
    face(k, w * 1.5, 0.075, [0, y, zf], 1, C.smoke, M.TRIM)
    for (const s of [-1, 1]) {
      face(k, 0.012, 0.052, [s * 0.1, y, zf + 0.002], 1, C.tail)
      for (const dy of [-0.02, 0.02]) face(k, 0.04, 0.012, [s * 0.084, y + dy, zf + 0.002], 1, C.tail)
    }
  } else if (kind === 'split') {
    face(k, w * 1.4, 0.06, [0, y, zf], 1, C.smoke, M.TRIM)
    for (const s of [-1, 1]) {
      k.add(new T.PlaneGeometry(0.075, 0.02).rotateZ(s * 0.35), C.tail, M.LAMP, s * w * 0.42, y, zf + 0.002)
      amber(s * w * 0.5, y - 0.045)
    }
  } else if (kind === 'float') {
    // Slim tail light floating behind the kicked-up tail on a dark stub.
    k.box(0.03, 0.04, 0.05, 0, t - 0.05, z + 0.015, C.black, M.TRIM)
    k.box(0.25, 0.026, 0.008, 0, t - 0.03, z + 0.036, C.black, M.TRIM)
    k.box(0.24, 0.016, 0.014, 0, t - 0.03, z + 0.045, C.tail, M.LAMP)
    for (const s of [-1, 1]) amber(s * w * 0.5, b + 0.04)
  } else {
    // Tiny tip lamp in the pointed tail; turn signals on short black stalks.
    k.box(0.07, 0.022, 0.012, 0, y, zf + 0.004, C.tail, M.LAMP)
    for (const s of [-1, 1]) {
      k.tube(0.006, [s * 0.03, b + 0.02, z - 0.05], [s * 0.12, b + 0.02, z - 0.02], C.black, M.TRIM, 4, true)
      k.box(0.035, 0.02, 0.025, s * 0.13, b + 0.02, z - 0.018, C.amber, M.LAMP)
    }
  }
}

/** Rear hugger, plate bracket (or a long tail-tidy arm) and the plate. */
function rearPlate(k: JointKit, e: TwoWheelCatalogEntry, at: readonly [number, number, number], tidy: boolean) {
  const [y, z, tilt] = at
  k.add(fenderArc(0.27, 0.13, 0.02, 1.7, 2.6, 4), C.black, M.TRIM, 0, AY, RZ)
  if (tidy) k.tube(0.013, [0, 0.66, 0.86], [0, y + 0.04, z - 0.02], C.black, M.TRIM, 5)
  else k.box(0.06, 0.1, 0.03, 0, y + 0.06, z - 0.023, C.black, M.TRIM)
  bikePlate(k, e.plate, e.plateNo, y, z, tilt)
}

/** Crash bars hugging the shield's lower corners, from the footboard front corners up into the skin. */
function legGuard(k: JointKit, p: ShieldProfile, half: number, r: number, color: number, cls: VehicleMatClass) {
  for (const s of [-1, 1]) {
    const a: V3 = [s * (half - 0.03), 0.215, -0.3]
    const b = shieldPoint(0.36, s, 0.04, p)
    const c = shieldPoint(0.6, s * 0.98, 0.04, p)
    const d = shieldPoint(0.74, s * 0.9, -0.004, p)
    k.path(r, [a, b, c, d], color, cls, 4)
  }
}

// Headlamps (body-fixed, on the shield skin)
function housing(k: JointKit, p: ShieldProfile) {
  const H = p.lamp.housing
  k.add(shieldPatch(H.y0, H.y1, -H.u, H.u, 0.004, p), C.smoke, M.TRIM)
}

function lampBand(k: JointKit, p: ShieldProfile) {
  const L = p.lamp.lens
  housing(k, p)
  for (const g of shieldPair(L.y0, L.y1, L.u0, L.u1, 0.007, p)) k.add(g, C.led, M.LAMP)
}

/** Wide shield: twin flat LED lenses in a smoked band, flying-wing DRLs sweeping up and out. */
function headWing(k: JointKit, p: ShieldProfile) {
  lampBand(k, p)
  const b = p.lamp.brow
  for (const s of [-1, 1]) {
    const wing = shieldWedge([s * 0.06, s * 0.9], [b.y0, b.y1], [b.y0 + 0.034, b.y1 + 0.05], 0.007, p, 5)
    k.add(wing, C.led, M.LAMP)
  }
}

/** Cruiser: wide matrix of three lens cells per side and a long DRL brow. */
function headMatrix(k: JointKit, p: ShieldProfile) {
  const L = p.lamp
  housing(k, p)
  for (let i = 0; i < 3; i++) {
    const u0 = L.lens.u0 + i * 0.16
    for (const g of shieldPair(L.lens.y0, L.lens.y1, u0, u0 + 0.12, 0.007, p)) k.add(g, C.led, M.LAMP)
  }
  for (const g of shieldPair(L.brow.y0, L.brow.y1, L.brow.u0, L.brow.u1, 0.007, p)) k.add(g, C.led, M.LAMP)
}

/** Mecha face: light-saber DRL across the whole face split by matrix dividers, black chevrons below. */
function headMecha(k: JointKit, p: ShieldProfile) {
  lampBand(k, p)
  const b = p.lamp.brow
  k.add(shieldPatch(b.y0, b.y1, -b.u1, b.u1, 0.007, p), C.led, M.LAMP)
  for (let i = -3; i <= 3; i++) {
    const u = i * 0.13
    k.add(shieldPatch(b.y0 - 0.002, b.y1 + 0.002, u - 0.008, u + 0.008, 0.009, p), C.smoke, M.TRIM)
  }
  for (const s of [-1, 1]) {
    k.add(shieldWedge([s * 0.7, s * 0.04], [0.585, 0.615], [0.45, 0.48], 0.005, p, 3), C.black, M.TRIM)
  }
}

/** Places a +Z-facing lamp part on the shield centre line at the profile's halo height. */
function onHalo(k: JointKit, p: ShieldProfile, g: T.BufferGeometry, off: number, color: number, cls: VehicleMatClass) {
  const h = p.halo
  if (h) k.add(shieldPlace(g.scale(h.sx, 1, 1), h.y, 0, off, p), color, cls)
}

/** Round chrome bucket lamp (sx > 1: oval) standing proud of the skin, turned to its normal. */
function headRetro(k: JointKit, p: ShieldProfile) {
  const r = p.halo?.r ?? 0.08
  const d = p.halo?.proud ?? 0.04
  const bucket = new T.CylinderGeometry(r + 0.01, r * 0.8, d + 0.03, 12, 1, true).rotateX(Math.PI / 2)
  onHalo(k, p, bucket, d / 2 - 0.015, C.chrome, M.METAL)
  onHalo(k, p, new T.RingGeometry(r - 0.006, r + 0.012, 12, 1), d + 0.001, C.chrome, M.METAL)
  onHalo(k, p, new T.CircleGeometry(r - 0.004, 12), d - 0.004, C.head, M.LAMP)
  onHalo(k, p, new T.CircleGeometry(r * 0.36, 8), d - 0.003, C.led, M.LAMP)
}

/** Pebble face: oval chrome lamp over a warm-cream bow-tie inlay with a chrome knot. */
function headPebble(k: JointKit, p: ShieldProfile) {
  headRetro(k, p)
  for (const s of [-1, 1]) {
    k.add(shieldWedge([s * 0.05, s * 0.5], [0.745, 0.775], [0.71, 0.82], 0.006, p), C.cream, M.TRIM)
  }
  k.add(shieldPatch(0.738, 0.782, -0.06, 0.06, 0.008, p), C.chrome, M.METAL)
}

/** Minimal flat face: an oversized glowing ring (angel eye) round a rounded-rectangle main lens. */
function headRing(k: JointKit, p: ShieldProfile) {
  const r = p.halo?.r ?? 0.1
  const d = p.halo?.proud ?? 0.02
  const bezel = new T.CylinderGeometry(r + 0.012, r + 0.012, d + 0.03, 16, 1, true).rotateX(Math.PI / 2)
  onHalo(k, p, bezel, d / 2 - 0.015, C.alloy, M.METAL)
  onHalo(k, p, new T.CircleGeometry(r + 0.012, 16), d - 0.003, C.smoke, M.TRIM)
  onHalo(k, p, new T.RingGeometry(r - 0.026, r, 16, 1), d - 0.001, C.led, M.LAMP)
  onHalo(k, p, new T.RingGeometry(r, r + 0.013, 16, 1), d, C.chrome, M.METAL)
  onHalo(k, p, new T.BoxGeometry(r * 0.95, r * 0.42, 0.012), d - 0.004, C.head, M.LAMP)
}

/** Diving beak: black V grille low on the nose, split eagle-eye lamps slashed up and out. */
function headEagle(k: JointKit, p: ShieldProfile) {
  for (const s of [-1, 1]) {
    k.add(shieldWedge([s * 0.62, s * 0.02], [0.6, 0.66], [0.47, 0.53], 0.006, p, 3), C.black, M.TRIM)
    k.add(shieldWedge([s * 0.7, s * 0.12], [0.868, 0.918], [0.82, 0.852], 0.005, p, 3), C.smoke, M.TRIM)
    k.add(shieldWedge([s * 0.64, s * 0.16], [0.876, 0.904], [0.83, 0.846], 0.009, p, 3), C.led, M.LAMP)
  }
}

/** Low pointed bird beak: twin chrome-ringed projector lenses in a smoked band, sharp rising DRL brows. */
function headBeak(k: JointKit, p: ShieldProfile) {
  const L = p.lamp
  const y = (L.lens.y0 + L.lens.y1) / 2
  const b = L.brow
  housing(k, p)
  for (const s of [-1, 1]) {
    k.add(shieldPlace(new T.RingGeometry(0.024, 0.032, 8, 1), y, s * 0.3, 0.008, p), C.chrome, M.METAL)
    k.add(shieldPlace(new T.CircleGeometry(0.025, 8), y, s * 0.3, 0.009, p), C.led, M.LAMP)
    k.add(shieldWedge([s * 0.08, s * 0.68], [b.y0, b.y1], [b.y0 + 0.03, b.y1 + 0.04], 0.007, p), C.led, M.LAMP)
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Scooter bodies

interface ScooterSpec {
  readonly wheel: WheelSpec
  readonly fork: Fork
  readonly caliper: number
  readonly bar: Bar
  readonly mirror: Mirror
  readonly dash: Dash
  /** Front fender: width, start / end angle. */
  readonly fender: readonly [number, number, number]
  /** Footboard: width, depth, centre z, anti-slip ribs. */
  readonly board: readonly [number, number, number, number]
  readonly tail: readonly Sec[]
  readonly side: Side
  readonly crease: number
  /** Contrast colour of the lower side panels (two-tone). */
  readonly tone?: number
  readonly seat: readonly Sec[]
  readonly seatSide: Side
  readonly seatColor: number
  readonly rail: Rail
  /** Coil-spring colour and gas-can colour of exposed sport shocks. */
  readonly coil?: readonly [number, number]
  readonly cast?: boolean
  readonly tailLamp: TailLamp
  /** Plate centre y, z and tilt. */
  readonly plateAt: readonly [number, number, number]
  /** Long tail-tidy arm instead of the short bracket. */
  readonly tidy?: boolean
  readonly head: (k: JointKit, p: ShieldProfile) => void
  readonly body?: (k: JointKit, p: ShieldProfile, s: ScooterSpec) => void
  readonly steer?: (k: JointKit) => void
  /** Silhouette marker in the distance stand-in. */
  readonly far?: (k: JointKit) => void
}

const TAIL = secs([
  -0.06, 0.23, 0.58, 0.17, 0.06, 0.228, 0.66, 0.2, 0.24, 0.28, 0.71, 0.23, 0.46, 0.4, 0.72, 0.245, 0.66, 0.48, 0.725,
  0.235, 0.84, 0.52, 0.72, 0.2, 0.96, 0.56, 0.69, 0.14,
])
const SEAT = secs([
  -0.05, 0.575, 0.7, 0.13, 0.08, 0.645, 0.78, 0.17, 0.26, 0.69, 0.79, 0.19, 0.46, 0.705, 0.795, 0.2, 0.64, 0.713, 0.802,
  0.19, 0.8, 0.708, 0.79, 0.155,
])
/** Rider-only seat ending in front of a rack or box. */
const SOLO = [...SEAT.slice(0, 4), ...secs([0.6, 0.712, 0.79, 0.17])]
/** Stepped seat: rider at 0.79 m, raised pillion. */
const STEP = [
  ...SEAT.slice(0, 3),
  ...secs([0.44, 0.7, 0.795, 0.195, 0.56, 0.725, 0.84, 0.185, 0.72, 0.74, 0.852, 0.165, 0.84, 0.75, 0.836, 0.12]),
]

const BASE: ScooterSpec = {
  wheel: {spokes: 5, rim: C.alloy, hw: 0.058},
  fork: 'boot',
  caliper: C.caliper,
  bar: 'cowl',
  mirror: 'oval',
  dash: 'wide',
  fender: [0.135, 0.25, 1.6],
  board: [0.4, 0.46, -0.115, 4],
  tail: TAIL,
  side: SOFT,
  crease: 40,
  seat: SEAT,
  seatSide: CUSHION,
  seatColor: C.leather,
  rail: 'back',
  tailLamp: 'flush',
  plateAt: [0.46, 0.903, 0.25],
  head: headWing,
}

type ScooterId = Exclude<TwoWheelModelId, 'ebike_std' | 'ebike_shared'>

const SPECS: Readonly<Record<ScooterId, ScooterSpec>> = {
  emoto_commuter: BASE,
  emoto_guiwang: {
    ...BASE,
    wheel: {spokes: 0, rim: C.chrome, hw: 0.06},
    fork: 'chrome',
    bar: 'bare',
    mirror: 'round',
    dash: 'round',
    fender: [0.15, 0.25, 1.62],
    board: [0.44, 0.48, -0.115, 0],
    tail: secs([
      -0.06, 0.23, 0.58, 0.19, 0.06, 0.226, 0.66, 0.23, 0.24, 0.27, 0.71, 0.27, 0.46, 0.4, 0.725, 0.275, 0.66, 0.48,
      0.73, 0.26, 0.84, 0.52, 0.72, 0.22, 0.97, 0.56, 0.68, 0.15,
    ]),
    side: ROUND,
    crease: 60,
    seat: secs([
      -0.05, 0.56, 0.7, 0.15, 0.1, 0.625, 0.788, 0.2, 0.36, 0.668, 0.798, 0.22, 0.62, 0.688, 0.806, 0.212, 0.82, 0.69,
      0.79, 0.17,
    ]),
    seatSide: SOFA,
    seatColor: C.sofa,
    rail: 'u',
    tailLamp: 'round',
    head: headRetro,
    body: (k, _p, s) => {
      // Thin chrome guard loop round the tail, under the fat belly and behind the plate; ends sink into the shell.
      const a = secW(s.tail, 0.32) + 0.035
      const b = secW(s.tail, 0.78) + 0.035
      const half = pts([a - 0.05, 0.42, 0.3, b, 0.45, 0.78, 0.13, 0.47, 1])
      k.path(0.009, [...sx(-1, half), ...sx(1, half).reverse()], C.chrome, M.METAL, 4)
    },
    steer: k => {
      // Chrome guard bars either side of the front fender, tied across its nose and back to the fork.
      const at = (a: number, x: number): V3 => [x, AY + Math.sin(a) * 0.262, FZ - Math.cos(a) * 0.262]
      for (const s of [-1, 1]) {
        const stay: V3 = [s * 0.09, 0.45, -0.6]
        k.path(0.007, [at(0.35, s * 0.082), at(1, s * 0.082), at(1.62, s * 0.082), stay], C.chrome, M.METAL, 4)
      }
      k.tube(0.007, at(0.35, -0.082), at(0.35, 0.082), C.chrome, M.METAL, 4, true)
    },
    far: k => k.box(0.6, 0.02, 0.02, 0, 0.45, 0.78, C.chrome, M.METAL),
  },
  emoto_mecha: {
    ...BASE,
    wheel: {spokes: 3, y: true, rim: C.alloy, hw: 0.058},
    caliper: C.red,
    mirror: 'square',
    dash: 'frame',
    tail: secs([
      -0.06, 0.23, 0.58, 0.17, 0.06, 0.228, 0.66, 0.205, 0.24, 0.28, 0.71, 0.23, 0.46, 0.4, 0.725, 0.235, 0.66, 0.48,
      0.735, 0.22, 0.86, 0.53, 0.76, 0.17, 0.98, 0.6, 0.78, 0.1,
    ]),
    side: FACET,
    crease: 22,
    tone: C.black,
    rail: 'none',
    cast: true,
    tailLamp: 'float',
    head: headMecha,
    body: k => {
      // Short kicked-up tail fin on two black stubs.
      k.add(chamferBox(0.26, 0.022, 0.13, 0.008), 0xffffff, M.PAINT, 0, 0.805, 0.93, -0.22)
      for (const s of [-1, 1]) k.box(0.014, 0.05, 0.05, s * 0.07, 0.78, 0.9, C.black, M.TRIM)
    },
    far: k => k.box(0.4, 0.016, 0.02, 0, 0.8, -0.6, C.led, M.LAMP),
  },
  emoto_halo: {
    ...BASE,
    wheel: {spokes: 5, rim: C.alloyDark, hw: 0.058},
    bar: 'square',
    mirror: 'square',
    dash: 'square',
    fender: [0.13, 0.3, 1.55],
    tail: secs([
      -0.06, 0.23, 0.58, 0.165, 0.06, 0.228, 0.66, 0.2, 0.24, 0.28, 0.71, 0.225, 0.46, 0.4, 0.72, 0.23, 0.66, 0.48,
      0.72, 0.225, 0.88, 0.5, 0.72, 0.21, 0.93, 0.52, 0.71, 0.2,
    ]),
    crease: 30,
    rail: 'none',
    tailLamp: 'c',
    head: headRing,
    body: k => {
      // Exposed thick steel side guard bars along the footboard.
      const bar = pts([0.17, 0.215, -0.33, 0.232, 0.3, -0.25, 0.24, 0.31, 0.02, 0.17, 0.25, 0.14])
      for (const s of [-1, 1]) k.path(0.015, sx(s, bar), C.alloyDark, M.METAL, 5)
    },
  },
  emoto_pebble: {
    ...BASE,
    wheel: {spokes: 0, rim: C.chrome, hw: 0.056},
    mirror: 'round',
    board: [0.38, 0.46, -0.115, 3],
    tail: secs([
      -0.06, 0.23, 0.58, 0.17, 0.06, 0.228, 0.66, 0.2, 0.24, 0.28, 0.71, 0.225, 0.46, 0.4, 0.72, 0.235, 0.66, 0.48,
      0.72, 0.225, 0.84, 0.52, 0.71, 0.19, 0.95, 0.56, 0.68, 0.13,
    ]),
    side: ROUND,
    crease: 60,
    seatColor: C.caramel,
    tailLamp: 'round',
    head: headPebble,
    body: (k, _p, s) => {
      // Contrast stitching along both upper seat edges.
      for (const side of [-1, 1]) {
        const seam = s.seat.slice(1, 4).map(q => [side * (q[3] * 0.87 + 0.003), q[2] - 0.02, q[0]] as V3)
        k.path(0.0035, seam, C.stitch, M.TRIM, 3)
      }
    },
  },
  emoto_xunying: {
    ...BASE,
    wheel: {spokes: 5, rim: C.alloyDark, hw: 0.06},
    caliper: C.red,
    tail: secs([
      -0.06, 0.23, 0.58, 0.18, 0.06, 0.228, 0.67, 0.215, 0.24, 0.28, 0.72, 0.245, 0.46, 0.4, 0.735, 0.25, 0.66, 0.48,
      0.76, 0.235, 0.84, 0.53, 0.78, 0.19, 0.97, 0.58, 0.76, 0.12,
    ]),
    side: FACET,
    crease: 26,
    tone: C.black,
    seat: STEP,
    rail: 'horn',
    coil: [C.red, C.gold],
    tailLamp: 'split',
    plateAt: [0.47, 0.91, 0.25],
    head: headEagle,
    body: (k, _p, s) => {
      // Chrome dive line along the upper side crease.
      for (const side of [-1, 1]) {
        const edge = (q: Sec): V3 => [side * (q[3] * 0.975 + 0.004), q[1] + (q[2] - q[1]) * 0.62, q[0]]
        k.path(0.006, s.tail.slice(2, 6).map(edge), C.chrome, M.METAL, 3)
      }
    },
  },
  emoto_guihuo: {
    ...BASE,
    wheel: {spokes: 5, rim: C.black, stripe: C.red, hw: 0.056},
    caliper: C.red,
    mirror: 'square',
    fender: [0.12, 0.6, 1.5],
    board: [0.34, 0.44, -0.11, 3],
    tail: secs([
      -0.06, 0.23, 0.56, 0.15, 0.06, 0.228, 0.64, 0.18, 0.24, 0.28, 0.69, 0.2, 0.46, 0.4, 0.71, 0.205, 0.64, 0.5, 0.75,
      0.18, 0.82, 0.6, 0.82, 0.12, 0.95, 0.7, 0.86, 0.05,
    ]),
    side: FACET,
    crease: 26,
    seat: secs([
      -0.05, 0.575, 0.69, 0.12, 0.08, 0.64, 0.775, 0.15, 0.26, 0.69, 0.79, 0.165, 0.44, 0.7, 0.792, 0.165, 0.6, 0.72,
      0.83, 0.14, 0.74, 0.76, 0.855, 0.1,
    ]),
    rail: 'none',
    coil: [C.gold, C.red],
    tailLamp: 'tip',
    plateAt: [0.6, 1.0, 0.35],
    tidy: true,
    head: headBeak,
  },
  emoto_cargo: {
    ...BASE,
    wheel: {spokes: 5, rim: C.alloyDark, hw: 0.062},
    fork: 'heavy',
    board: [0.46, 0.54, -0.12, 4],
    tail: secs([
      -0.06, 0.228, 0.58, 0.18, 0.06, 0.226, 0.66, 0.215, 0.24, 0.24, 0.71, 0.25, 0.46, 0.4, 0.72, 0.25, 0.66, 0.48,
      0.725, 0.235, 0.84, 0.52, 0.72, 0.2, 0.96, 0.56, 0.69, 0.15,
    ]),
    seat: [...SEAT.slice(0, 4), ...secs([0.56, 0.712, 0.785, 0.17])],
    rail: 'none',
    body: (k, p) => {
      legGuard(k, p, 0.23, 0.016, C.black, M.TRIM)
      // Wide black steel flat rack with flip-up side wings, stayed down into the tail.
      const y = 0.79
      const x = 0.21
      const xw = x + 0.035
      const yw = y + 0.065
      k.path(0.011, pts([-x, y, 0.5, -x, y, 0.99, x, y, 0.99, x, y, 0.5, -x, y, 0.5]), C.black, M.TRIM, 4)
      for (const z of [0.66, 0.82]) k.box(2 * x, 0.012, 0.03, 0, y, z, C.black, M.TRIM)
      const wing = pts([x, y, 0.56, xw, yw, 0.56, xw, yw, 0.94, x, y, 0.94])
      for (const s of [-1, 1]) {
        k.path(0.009, sx(s, wing), C.black, M.TRIM, 4)
        k.tube(0.01, [s * 0.16, y, 0.55], [s * 0.2, 0.6, 0.45], C.black, M.TRIM, 4, true)
        k.tube(0.01, [s * 0.15, y, 0.96], [s * 0.12, 0.64, 0.9], C.black, M.TRIM, 4, true)
      }
    },
    far: k => k.box(0.44, 0.02, 0.5, 0, 0.79, 0.745, C.black, M.TRIM),
  },
  emoto_delivery: {
    ...BASE,
    seat: SOLO,
    rail: 'none',
    body: (k, p) => {
      legGuard(k, p, 0.2, 0.014, C.black, M.TRIM)
      // Insulated delivery box (plain colour, no marks) on a black bracket: lid seam, reflective strips.
      k.box(0.34, 0.014, 0.3, 0, 0.792, 0.84, C.black, M.TRIM)
      for (const s of [-1, 1]) k.tube(0.01, [s * 0.14, 0.79, 0.74], [s * 0.18, 0.62, 0.6], C.black, M.TRIM, 4, true)
      k.add(chamferBox(0.44, 0.4, 0.38, 0.03), C.box, M.TRIM, 0, 0.999, 0.86)
      k.box(0.446, 0.008, 0.386, 0, 1.135, 0.86, C.seam, M.TRIM)
      k.box(0.32, 0.024, 0.004, 0, 0.93, 1.051, C.reflect, M.METAL)
      for (const s of [-1, 1]) k.box(0.004, 0.024, 0.26, s * 0.221, 0.93, 0.86, C.reflect, M.METAL)
    },
    steer: k => {
      // Short clear wind deflector and a centred phone-navigation cradle.
      visor(k, 0.3, 0.2, 1.17, -0.47, 0.35)
      for (const s of [-1, 1]) k.tube(0.005, [s * 0.1, 1.16, -0.43], [s * 0.12, 1.24, -0.44], C.black, M.TRIM, 4, true)
      k.tube(0.006, [0, 1.26, -0.37], [0, 1.31, -0.355], C.black, M.TRIM, 4, true)
      k.box(0.16, 0.085, 0.014, 0, 1.33, -0.35, C.black, M.TRIM, -0.5)
      k.add(new T.PlaneGeometry(0.145, 0.07).translate(0, 0, 0.0075).rotateX(-0.5), C.glass, M.GLASS, 0, 1.33, -0.35)
    },
    far: k => k.box(0.44, 0.4, 0.38, 0, 0.999, 0.86, C.box, M.TRIM),
  },
  emoto_cruiser: {
    ...BASE,
    wheel: {spokes: 8, rim: C.alloy, hw: 0.062},
    bar: 'big',
    board: [0.42, 0.48, -0.115, 4],
    tail: secs([
      -0.06, 0.23, 0.58, 0.19, 0.06, 0.226, 0.66, 0.23, 0.24, 0.28, 0.72, 0.26, 0.46, 0.4, 0.74, 0.265, 0.66, 0.48,
      0.75, 0.25, 0.84, 0.52, 0.74, 0.22, 0.96, 0.56, 0.71, 0.17,
    ]),
    seat: STEP,
    rail: 'none',
    head: headMatrix,
    body: k => {
      // One-piece colour-matched trunk: lid seam, LED strip, padded pillion backrest on its front.
      k.add(chamferBox(0.42, 0.26, 0.3, 0.04), 0xffffff, M.PAINT, 0, 0.87, 0.86)
      k.box(0.426, 0.008, 0.306, 0, 0.92, 0.86, C.seam, M.TRIM)
      k.box(0.3, 0.03, 0.004, 0, 0.83, 1.011, C.tail, M.LAMP)
      k.box(0.3, 0.14, 0.05, 0, 0.93, 0.7, C.leather, M.TRIM, -0.15)
    },
    steer: k => {
      visor(k, 0.42, 0.36, 1.18, -0.5, 0.42)
      for (const s of [-1, 1]) k.tube(0.006, [s * 0.14, 1.17, -0.44], [s * 0.16, 1.27, -0.47], C.black, M.TRIM, 4)
    },
    far: k => {
      k.box(0.42, 0.26, 0.3, 0, 0.87, 0.86, 0xffffff, M.PAINT)
      k.box(0.4, 0.3, 0.02, 0, 1.3, -0.45, C.glass, M.GLASS, -0.42)
    },
  },
}

function scooterSteering(k: JointKit, s: ScooterSpec) {
  scooterFork(k, s.fork, s.wheel.hw, s.caliper)
  handlebar(k, s.bar)
  mirrors(k, s.mirror, s.bar)
  dash(k, s.dash, s.bar)
  grips(k, 0.018)
  k.add(fenderArc(0.255, s.fender[0], 0.018, s.fender[1], s.fender[2], 6), 0xffffff, M.PAINT, 0, AY, FZ)
  s.steer?.(k)
}

function scooterBody(k: JointKit, s: ScooterSpec, e: TwoWheelCatalogEntry, grabRail: boolean) {
  const p = SHIELD_PROFILES[e.shield ?? 'wide']
  const T0 = p.lamp.turn
  for (const g of shieldSkin(p, C.trim)) k.push(g)
  s.head(k, p)
  for (const g of shieldPair(T0.y0, T0.y1, T0.u0, T0.u1, 0.003, p)) k.add(g, C.amber, M.LAMP)
  // Storage pocket in the inner knee guard and the shopping-bag hook above it.
  const zp = innerZ(p, 0.66)
  const zh = innerZ(p, 0.92)
  k.box(0.2, 0.11, 0.05, 0, 0.66, zp + 0.02, C.trim, M.TRIM)
  k.box(0.17, 0.008, 0.012, 0, 0.71, zp + 0.044, C.black, M.TRIM)
  k.tube(0.005, [0, 0.92, zh - 0.01], [0, 0.92, zh + 0.035], C.chrome, M.METAL, 4, true)
  k.tube(0.005, [0, 0.92, zh + 0.035], [0, 0.885, zh + 0.045], C.chrome, M.METAL, 4, true)
  board(k, ...s.board)
  loft(k, s.tail, s.side, [0xffffff, M.PAINT], s.crease, s.tone)
  loft(k, s.seat, s.seatSide, [s.seatColor, M.TRIM], 50)
  if (grabRail) rails(k, s.rail, s.seatColor, 0.17 + Math.max(...s.seat.map(q => q[3])) - 0.2)
  // Pillion foot pegs on the tail sides.
  const peg = secW(s.tail, 0.34) - 0.025
  for (const side of [-1, 1]) k.box(0.1, 0.02, 0.05, side * peg, 0.375, 0.34, C.alloy, M.METAL)
  shocks(k, s.coil)
  tailLamp(k, s.tailLamp, s.tail[s.tail.length - 1])
  rearPlate(k, e, s.plateAt, !!s.tidy)
  swingArm(k, !!s.cast)
  s.body?.(k, p, s)
}

/** 10-sided tyre drum with a vertex straight down, so the stand-in also touches y = 0 exactly. */
function farTyre(k: JointKit, width: number) {
  for (const z of [FZ, RZ]) {
    const drum = new T.CylinderGeometry(R, R, width, 10, 1, false, Math.PI / 2).rotateZ(-Math.PI / 2)
    k.add(drum, C.tire, M.RUBBER, 0, AY, z)
  }
}

function farEbike(k: JointKit, shared: boolean) {
  farTyre(k, 0.07)
  for (const s of [-1, 1]) k.tube(0.018, [s * 0.06, AY, FZ], [s * 0.05, 0.8, -0.5], C.chrome, M.METAL, 4, true)
  k.box(0.56, 0.025, 0.025, 0, 1.128, -0.27, C.black, M.TRIM)
  k.tube(0.026, [0, 0.8, -0.5], [0, 0.3, -0.08], 0xffffff, M.PAINT, 4, true)
  k.tube(0.022, [0, 0.29, 0.08], [0, 0.7, 0.36], 0xffffff, M.PAINT, 4, true)
  k.box(0.29, 0.04, 0.34, 0, 0.335, -0.17, 0xffffff, M.PAINT)
  k.box(0.15, 0.3, 0.2, 0, 0.5, 0.22, 0xffffff, M.PAINT)
  k.box(0.24, 0.075, 0.38, 0, TWO_WHEEL_SEAT_TOP - 0.0375, 0.24, C.leather, M.TRIM)
  k.box(0.16, 0.03, 0.24, 0, 0.725, 0.7, shared ? C.sharedLock : C.black, M.TRIM)
  k.box(0.3, 0.21, 0.24, 0, 0.89, -0.66, C.wire, M.TRIM)
  k.box(0.14, 0.12, 0.06, 0, cowlLamp.y, cowlLamp.z, C.head, M.LAMP)
  k.box(0.09, 0.03, 0.3, 0, 0.49, FZ, 0xffffff, M.PAINT)
  k.box(0.09, 0.03, 0.3, 0, 0.49, RZ + 0.08, 0xffffff, M.PAINT)
  k.box(0.09, 0.04, 0.03, 0, 0.67, 0.817, C.tail, M.LAMP)
}

/** Box spanning a loft: front / rear z, top y, max half width. */
function span(list: readonly Sec[]) {
  const top = Math.max(...list.map(q => q[2]))
  return {z0: list[1][0], z1: list[list.length - 1][0], top, w: Math.max(...list.map(q => q[3]))}
}

function farScooter(k: JointKit, s: ScooterSpec, e: TwoWheelCatalogEntry, grabRail: boolean) {
  const p = SHIELD_PROFILES[e.shield ?? 'wide']
  const hwMax = Math.max(...p.rows.map(r => r[2]))
  farTyre(k, 2 * s.wheel.hw)
  for (const side of [-1, 1]) k.tube(0.03, [side * 0.09, AY, FZ], [side * 0.07, 0.8, -0.5], C.black, M.METAL, 4, true)
  k.box(0.56, 0.025, 0.025, 0, 1.128, -0.27, C.black, M.TRIM)
  k.add(frustumBox(2 * p.rows[1][2], 0.14, 2 * hwMax, 0.14, 0.74, -0.06), 0xffffff, M.PAINT, 0, 0.3, -0.53)
  k.box(s.board[0], 0.05, s.board[1], 0, 0.211, s.board[2], 0xffffff, M.PAINT)
  const t = span(s.tail)
  const st = span(s.seat)
  k.box(2 * t.w, t.top - 0.43, t.z1 - t.z0 + 0.06, 0, (t.top + 0.43) / 2, (t.z0 + t.z1) / 2, 0xffffff, M.PAINT)
  k.box(1.6 * st.w, 0.08, st.z1 - st.z0 + 0.1, 0, st.top - 0.04, (st.z0 + st.z1) / 2, s.seatColor, M.TRIM)
  const bare = s.bar === 'bare'
  k.box(0.4, 0.1, 0.2, 0, 1.115, -0.37, bare ? C.chrome : 0xffffff, bare ? M.METAL : M.PAINT)
  if (p.halo) {
    const r = p.halo.r * p.halo.sx
    k.cyl(r, r, 0.04, 8, 0, p.halo.y, shieldPoint(p.halo.y, 0, 0, p)[2] - 0.01, C.head, M.LAMP, 'z')
  } else {
    const y = (p.lamp.lens.y0 + p.lamp.lens.y1) / 2
    k.box(0.26, 0.06, 0.03, 0, y, shieldPoint(y, 0, 0, p)[2] - 0.005, C.led, M.LAMP)
  }
  if (grabRail && s.rail !== 'none') k.box(0.34, 0.03, 0.3, 0, 0.8, 0.75, C.chrome, M.METAL)
  const end = s.tail[s.tail.length - 1]
  k.box(Math.max(end[3] * 1.4, 0.08), 0.03, 0.03, 0, end[1] + (end[2] - end[1]) * 0.62, end[0], C.tail, M.LAMP)
  k.box(s.fender[0], 0.03, 0.3, 0, 0.5, FZ, 0xffffff, M.PAINT)
  k.box(0.13, 0.03, 0.24, 0, 0.48, RZ + 0.12, C.black, M.TRIM)
  const plate = PLATE[e.plate]
  k.box(plate[2], plate[3], 0.01, 0, s.plateAt[0], s.plateAt[1], plate[0], M.TRIM)
  s.far?.(k)
}

function buildModel(id: TwoWheelModelId, far: boolean, grabRail: boolean): JointKit {
  const k = new JointKit()
  const e = TWO_WHEEL_CATALOG[id]
  const shared = id === 'ebike_shared'
  const s = e.base === 'emoto' ? SPECS[id as ScooterId] : undefined
  if (far) {
    if (s) farScooter(k, s, e, grabRail)
    else farEbike(k, shared)
    k.seal(3)
    return k
  }
  if (s) scooterWheel(k, false, FZ, s.wheel)
  else ebikeWheel(k, false, FZ)
  k.seal(0)
  if (s) scooterWheel(k, true, RZ, s.wheel)
  else ebikeWheel(k, true, RZ)
  k.seal(1)
  if (s) scooterSteering(k, s)
  else ebikeSteering(k, shared)
  k.seal(2)
  if (s) scooterBody(k, s, e, grabRail)
  else ebikeBody(k, shared, e.plateNo)
  k.seal(3)
  return k
}

const isPaint = (g: T.BufferGeometry) => Math.round((g.attributes.aMat as T.BufferAttribute).getX(0)) === M.PAINT

function emptyPart() {
  const g = new T.BufferGeometry()
  for (const [name, size] of [
    ['position', 3],
    ['normal', 3],
    ['color', 3],
    ['aMat', 1],
  ] as const)
    g.setAttribute(name, new T.BufferAttribute(new Float32Array(0), size))
  return g
}

/**
 * Two-wheeler geometry in vehicle space (nose −Z, tyres on y = 0, wheels at z = −0.660 / +0.620, radius 0.228),
 * attributes position / normal / color / aMat. `options.modelId` picks one of the twelve catalogue bodies, else
 * `twoWheelModelFor(style, shared)`. Near: about 1,600–2,150 tris; far: 180–280 tris.
 */
export function buildTwoWheelGeometry(style: TwoWheelStyle, options: TwoWheelBuildOptions): T.BufferGeometry {
  const id = twoWheelModelFor(style, !!options.shared, options.modelId)
  const k = buildModel(id, !!options.far, options.grabRail ?? true)
  const keep: T.BufferGeometry[] = []
  k.parts.forEach((g, i) => {
    const ok =
      (options.far || options.joint === undefined || k.owner[i] === options.joint) &&
      (options.painted === undefined || options.painted === isPaint(g))
    if (ok) keep.push(g)
    else g.dispose()
  })
  k.parts = []
  if (options.paint !== 0xffffff) {
    const tint = new T.Color(options.paint)
    for (const g of keep)
      if (isPaint(g)) {
        const c = g.attributes.color as T.BufferAttribute
        for (let i = 0; i < c.count; i++) c.setXYZ(i, c.getX(i) * tint.r, c.getY(i) * tint.g, c.getZ(i) * tint.b)
      }
  }
  if (!keep.length) return emptyPart()
  const merged = mergeGeometries(keep, false)
  for (const g of keep) g.dispose()
  if (!merged) throw new Error('two-wheeler merge failed')
  merged.computeBoundingBox()
  merged.computeBoundingSphere()
  return merged
}

/** Body style a parked / personal e-bike shows: shared bikes are always the national-standard e-bike. */
export function ebikeBodyStyleFor(paint: number, shared = false, modelId?: string): TwoWheelStyle {
  if (shared) return 'ebike'
  if (modelId) return modelId === 'lijiang_light' ? 'ebike' : 'emoto'
  return ((paint % 4) + 4) % 4 >= 2 ? 'emoto' : 'ebike'
}

/** Material class helper for ebike-mounts accessories merged into static or traffic meshes. */
export function accessoryClass(
  joint: 'front' | 'body' | 'glow',
  color: number,
  lampColors: readonly number[],
): VehicleMatClass {
  if (joint === 'glow' || color === 0xfff3d4 || lampColors.includes(color)) return M.LAMP
  if (color === 0xc2e0ec || color === 0x16202a) return M.GLASS
  if (color === 0xb6bec4 || color === 0xe3b23c) return M.METAL
  return M.TRIM
}
