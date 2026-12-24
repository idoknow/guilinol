import * as T from 'three'
import {mergeGeometries} from 'three/addons/utils/BufferGeometryUtils.js'
import {VEHICLE_MAT as M, type VehicleMatClass} from '../look/vehicle-material'
import {belt, cowlLamp, STOCK_SCREENS, type Screen, screen, screenPoint, springGeometry} from './ebike-mounts'
import {
  COWL_SECTIONS,
  type CowlKey,
  SHIELD_PROFILES,
  type ShieldProfile,
  shieldCapsule,
  shieldInnerZ,
  shieldPair,
  shieldPatch,
  shieldPlace,
  shieldPoint,
  shieldSkin,
  shieldWedge,
} from './scooter-shield'
import {
  TWO_WHEEL_CATALOG,
  TWO_WHEEL_PLATE_LOOK as PLATE,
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
// - 国标车 ebike_std：U 型低跨钢管车架、粗口沿车筐（实心底托 + 撑杆）、大链轮 + 曲柄 + 脚踏 + 椭圆链罩、6 位小绿牌；
//   共享车 ebike_shared（车身色锁定）：内置电池粗主梁、防盗圆管车筐、把心扫码中控盒、圆润厚鞍座、车尾头盔锁盒。
// - 十款踏板电摩共用骨架：有体积的放样前护板（包颊侧墙，见 scooter-shield.ts）、开口储物格、前叉只在黑色下联板以下
//   外露（波纹防尘套）、24 段轮胎、实体打孔碟盘 + 跨骑卡钳、螺旋弹簧后减震、流线龙头罩 + 嵌入式仪表、弯弧刹把、
//   立体边框车牌、反光碗底尾灯；每款再叠加一眼可辨的专属件（见 head* 灯组与 SPECS）。
// 关节：0 前轮、1 后轮、2 转向总成（绕 z = steeringZ 竖轴转）、3 车身。轮半径、轴距、把手抓握点
// （x = ±0.264, y = 1.128, z = −0.262）、坐垫顶高（≈ 0.79 m）与 ebike-mounts.ts 改装挂点一致。
// 一个零件只用一种材质类（喷漆件单独成件），动态车模按件拆分喷漆 / 非喷漆时颜色永远随车身色。

export const TWO_WHEEL_STYLES: readonly TwoWheelStyle[] = ['ebike', 'emoto']

const FZ = -EBIKE_AXLES.front
const RZ = EBIKE_AXLES.rear
const R = EBIKE_AXLES.radius
const AY = R
/** Handlebar grip centre (right hand; mirror x for the left). */
export const TWO_WHEEL_GRIP = {x: 0.264, y: 1.128, z: -0.262} as const
/** Seat top height shared by every body (rider rig sits at the same hip height on all of them). */
export const TWO_WHEEL_SEAT_TOP = 0.79

export const TWO_WHEEL_LENSES = {head: 0xfff1d8, led: 0xebf4ff, tail: 0xc8161d, amber: 0xff8c1a}

const C = {
  ...TWO_WHEEL_LENSES,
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
  disc: 0xa7aeb5,
  caliper: 0x4b5057,
  red: 0xc42a26,
  gold: 0xd9a43a,
  smoke: 0x1a1d21,
  lcd: 0x8fdcec,
  glass: 0x1b2a34,
  clear: 0xa8c2d0,
  mirror: 0xa9bfcb,
  cream: 0xeee3cf,
  caramel: 0x8a5a36,
  chocolate: 0x4a2e20,
  stitch: 0xe0cfae,
  sofa: 0x2a2522,
  box: 0xd9a02e,
  seam: 0x15171a,
  cavity: 0x0b0c0e,
  reflect: 0xcfd6dc,
  // Shared e-bike identifiers: neutral warm white / light grey / graphite, no brand colours.
  sharedGuard: 0xece6d8,
  sharedSign: 0xe2e4e1,
  sharedLock: 0x3a3f44,
  sharedLight: 0xdfe6e8,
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
  /** Shared national-standard e-bike: battery down beam, anti-theft basket, scan box, helmet box. */
  shared?: boolean
  /** Scooter grab rail (default on); turned off when a top box or tail wing takes its place. */
  grabRail?: boolean
  /** One of the twelve catalogue bodies; defaults follow `twoWheelModelFor(style, shared)`. */
  modelId?: TwoWheelModelId
  /** Include opaque built-in windscreen pane (default true for single-pass traffic; false when walk renders translucent glass). */
  stockScreen?: boolean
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

/** Flat number list cut into tuples of `size`. */
const chunk = <Q>(n: readonly number[], size: number) =>
  Array.from({length: n.length / size}, (_, i) => n.slice(i * size, i * size + size) as unknown as Q)
/** Flat [x, y, z, …] → points; [a, b, …] → pairs; [z, yBot, yTop, half width, …] → loft sections. */
const pts = (n: readonly number[]) => chunk<V3>(n, 3)
const pairs = (n: readonly number[]) => chunk<[number, number]>(n, 2)
const secs = (n: readonly number[]) => chunk<Sec>(n, 4)
/** Points mirrored to side s (x → s·x); point between a and b. */
const sx = (s: number, p: readonly V3[]) => p.map(q => [q[0] * s, q[1], q[2]] as V3)
const mix = (a: V3, b: V3, t: number) => a.map((v, i) => v + (b[i] - v) * t) as unknown as V3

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

/** Closed annulus r0..r1, `thick` metres across, around the X axis (brake discs, chainrings), one finish. */
function ring(r0: number, r1: number, thick: number, f: Finish, segs = 20) {
  const t = thick / 2
  return latheSolid(pairs([r0, -t, r1, -t, r1, t, r0, t]), [f, f, f, f], segs)
}

/** Rounded padded cushion (backrests): a squashed 14 × 7 sphere, tilted about X. */
function cushion(k: PartKit, w: number, h: number, d: number, at: V3, tilt: number, color: number) {
  k.add(new T.SphereGeometry(1, 14, 7).scale(w / 2, h / 2, d / 2).rotateX(tilt), color, M.TRIM, ...at)
}

/** Rear plate tilted about X, facing back: metal backing, matte plate, raised border, two rows of stroke glyphs. */
function bikePlate(k: PartKit, plate: TwoWheelPlate, no: string, y: number, z: number, tilt: number) {
  const [bg, ink, w, h] = PLATE[plate]
  const part = (g: T.BufferGeometry, d: number, color: number, cls: VehicleMatClass) =>
    k.add(g.translate(0, 0, d).rotateX(tilt), color, cls, 0, y, z)
  part(new T.BoxGeometry(w + 0.02, h + 0.02, 0.006), -0.004, C.black, M.METAL)
  part(new T.BoxGeometry(w, h, 0.004), 0, bg, M.TRIM)
  const [bx, by] = [(w - 0.012) / 2, (h - 0.012) / 2]
  for (const s of [-1, 1]) {
    part(new T.PlaneGeometry(2 * bx, 0.004).translate(0, s * by, 0), 0.0045, ink, M.TRIM)
    part(new T.PlaneGeometry(0.004, 2 * by).translate(s * bx, 0, 0), 0.0045, ink, M.TRIM)
  }
  const six = no.length > 5
  const rows: [string, number, number, number, number][] = [
    ['桂C', h * 0.28, h * 0.22, w * 0.15, w * 0.12],
    [no, h * 0.36, -h * 0.17, w * (six ? 0.14 : no.length > 4 ? 0.17 : 0.2), w * (six ? 0.1 : 0.12)],
  ]
  for (const [text, gh, gy, pitch, cell] of rows) {
    for (const s of plateStrokes(text, cell, gh, pitch))
      part(new T.PlaneGeometry(s.w, s.h).translate(s.x, gy + s.y, 0), 0.0045, ink, M.TRIM)
  }
}

/** Grips, knurled band, bar-end weights, perches and curved alloy brake levers 5 cm ahead of the grip axis. */
function grips(k: JointKit, r: number) {
  for (const s of [-1, 1]) {
    const a: V3 = [s * 0.205, 1.128, -0.271]
    const b: V3 = [s * 0.322, 1.128, -0.255]
    k.tube(r, a, b, C.black, M.TRIM, 6)
    k.tube(r + 0.0016, mix(a, b, 0.42), mix(a, b, 0.58), C.knurl, M.RUBBER, 6, true)
    k.tube(r * 0.85, b, [s * 0.334, 1.128, -0.253], C.chrome, M.METAL, 6, true)
    k.box(0.026, 0.028, 0.034, s * 0.197, 1.136, -0.283, C.alloyDark, M.METAL)
    const lever = pts([0.2, 1.14, -0.3, 0.26, 1.146, -0.313, 0.322, 1.14, -0.299])
    k.path(0.0055, sx(s, lever), C.alloy, M.METAL, 4)
  }
}

// ---------------------------------------------------------------------------------------------------------------
// National-standard e-bike

/** Spoked e-bike wheel: one closed 24-segment section (chamfered rim + slim tyre), spokes, hub, front disc. */
function ebikeWheel(k: JointKit, rear: boolean, z: number) {
  const rim = [C.rim, M.METAL] as const
  const tyre = [C.tire, M.RUBBER] as const
  const loop = pairs([0.162, -0.016, 0.184, -0.033, R, 0, 0.184, 0.033, 0.162, 0.016])
  k.push(latheSolid(loop, [rim, tyre, tyre, rim, rim], 24, 70).translate(0, AY, z))
  const hubR = rear ? 0.085 : 0.035
  for (let i = 0; i < 6; i++) {
    const a = (i * Math.PI) / 3 + (rear ? 0.2 : 0)
    const side = i % 2 ? 1 : -1
    const hub: V3 = [side * 0.016, AY + Math.sin(a) * hubR * 0.8, z + Math.cos(a) * hubR * 0.8]
    k.tube(0.0045, hub, [side * 0.006, AY + Math.sin(a) * 0.164, z + Math.cos(a) * 0.164], C.spoke, M.METAL, 3, true)
  }
  if (rear) {
    // Closed hub motor with chrome axle caps.
    k.cyl(0.085, 0.085, 0.075, 16, 0, AY, z, C.hub, M.METAL, 'x')
    k.cyl(0.022, 0.022, 0.095, 6, 0, AY, z, C.chrome, M.METAL, 'x')
    return
  }
  k.cyl(0.035, 0.035, 0.07, 8, 0, AY, z, C.hub, M.METAL, 'x')
  k.push(ring(0.036, 0.07, 0.003, [C.disc, M.METAL]).translate(-0.043, AY, z))
}

/** Wire basket: thick rim, solid floor tray, stays to the fork ends; shared: heavy anti-theft tubes, notice plate. */
function basket(k: JointKit, shared: boolean) {
  const [x0, zf, zb, yb, yt] = [0.152, -0.785, -0.535, 0.785, 1.0]
  const ym = (yb + yt) / 2
  const rim = (a: V3, b: V3) => k.tube(shared ? 0.012 : 0.009, a, b, C.wire, M.TRIM, 6, true)
  const bar = (a: V3, b: V3) => k.tube(shared ? 0.008 : 0.0045, a, b, C.wire, M.TRIM, shared ? 5 : 3, true)
  for (const z of [zf, zb]) rim([-x0, yt, z], [x0, yt, z])
  for (const s of [-1, 1]) rim([s * x0, yt, zf], [s * x0, yt, zb])
  for (const s of [-1, 1]) for (const z of [zf, zb]) rim([s * x0, yb, z], [s * x0, yt, z])
  for (const x of shared ? [0] : [-0.076, 0, 0.076]) bar([x, yb, zf], [x, yt, zf])
  bar([-x0, ym, zf], [x0, ym, zf])
  for (const s of [-1, 1]) bar([s * x0, ym, zf], [s * x0, ym, zb])
  if (!shared) bar([-x0, ym, zb], [x0, ym, zb])
  k.add(chamferBox(2 * x0 + 0.01, 0.016, zb - zf + 0.01, 0.005), C.black, M.TRIM, 0, yb, (zf + zb) / 2)
  for (const s of [-1, 1]) k.tube(0.007, [s * 0.11, yb - 0.01, zf + 0.03], [s * 0.08, AY + 0.01, FZ], C.wire, M.TRIM, 5)
  // Slim flat strap from the head tube to the basket back wall (no bulky block).
  k.box(0.05, 0.014, 0.06, 0, 0.915, -0.507, C.black, M.TRIM)
  if (shared) {
    // Light-grey notice plate on the basket front with an original mark: a small graphite square frame and two
    // short bars (no lettering, no brand colour).
    const zs = zf - 0.0155
    k.box(0.16, 0.08, 0.006, 0, 0.9, zf - 0.012, C.sharedSign, M.TRIM)
    face(k, 0.026, 0.026, [0.048, 0.9, zs], -1, C.sharedLock, M.TRIM)
    face(k, 0.014, 0.014, [0.048, 0.9, zs - 0.0006], -1, C.sharedSign, M.TRIM)
    face(k, 0.075, 0.008, [-0.022, 0.912, zs], -1, C.sharedLock, M.TRIM)
    face(k, 0.052, 0.008, [-0.034, 0.889, zs], -1, C.sharedLock, M.TRIM)
  }
}

function ebikeSteering(k: JointKit, shared: boolean) {
  // Thin hydraulic fork: black sliders, rubber dust boots, chrome stanchions, crown, head tube, stem.
  for (const s of [-1, 1]) {
    k.tube(0.021, [s * 0.055, AY, FZ], [s * 0.055, 0.46, -0.597], C.black, M.TRIM, 6, true)
    k.tube(0.024, [s * 0.055, 0.43, -0.607], [s * 0.054, 0.5, -0.587], C.knurl, M.RUBBER, 6, true)
    k.tube(0.017, [s * 0.055, 0.44, -0.604], [s * 0.05, 0.8, -0.505], C.chrome, M.METAL, 6, true)
  }
  // Disc-brake caliper straddling the left disc's outer edge.
  k.box(0.02, 0.05, 0.04, -0.05, 0.29, -0.62, C.red, M.METAL, 0.6)
  k.box(0.15, 0.04, 0.06, 0, 0.8, -0.505, C.black, M.TRIM, -0.26)
  k.tube(0.026, [0, 0.78, -0.512], [0, 1.02, -0.45], 0xffffff, M.PAINT, 6)
  k.tube(0.022, [0, 1.02, -0.45], [0, 1.1, -0.385], C.black, M.TRIM, 6, true)
  // Small painted guard on the front of the head tube; chrome shopping-bag hook behind it.
  k.box(0.13, 0.2, 0.016, 0, 0.86, -0.52, 0xffffff, M.PAINT, -0.26)
  k.path(0.006, pts([0, 0.96, -0.452, 0, 0.96, -0.415, 0, 0.93, -0.405]), C.chrome, M.METAL, 5)
  // Bare swept handlebar into the grips.
  k.tube(0.012, [-0.13, 1.1, -0.38], [0.13, 1.1, -0.38], C.chrome, M.METAL, 6, true)
  for (const s of [-1, 1]) {
    k.tube(0.012, [s * 0.13, 1.1, -0.38], [s * 0.205, 1.126, -0.272], C.chrome, M.METAL, 6, true)
    // Short-stalk round mirrors: graphite shell, mirror glass facing the rider.
    k.path(0.006, sx(s, pts([0.17, 1.105, -0.36, 0.2, 1.22, -0.365, 0.222, 1.29, -0.37])), C.chrome, M.METAL, 4)
    k.cyl(0.04, 0.04, 0.012, 12, s * 0.228, 1.32, -0.37, C.wire, M.TRIM, 'z', true)
    k.add(new T.CircleGeometry(0.04, 12).rotateY(Math.PI), C.wire, M.TRIM, s * 0.228, 1.32, -0.376)
    k.add(new T.CircleGeometry(0.036, 12), C.mirror, M.GLASS, s * 0.228, 1.32, -0.3635)
    // Turn signal on a 6 mm black stalk out of the lamp bracket: small black shell, amber lens facing forward.
    k.tube(0.003, [s * 0.045, 1.055, -0.45], [s * 0.112, 1.06, -0.453], C.black, M.TRIM, 4)
    k.box(0.036, 0.028, 0.022, s * 0.125, 1.06, -0.455, C.black, M.TRIM)
    k.box(0.03, 0.022, 0.008, s * 0.125, 1.06, -0.466, C.amber, M.LAMP)
  }
  grips(k, 0.017)
  // Retro round headlamp: chrome bucket open at the front (ring + glass close it), warm-white glass, bright core.
  const L = cowlLamp
  k.cyl(0.066, 0.084, 0.075, 16, 0, L.y, L.z + 0.0125, C.chrome, M.METAL, 'z', true)
  k.add(new T.CircleGeometry(0.066, 12), C.chrome, M.METAL, 0, L.y, L.z + 0.05)
  k.add(new T.CircleGeometry(0.065, 16).rotateY(Math.PI), C.head, M.LAMP, 0, L.y, L.z - 0.022)
  k.add(new T.RingGeometry(0.063, 0.0845, 16, 1).rotateY(Math.PI), C.chrome, M.METAL, 0, L.y, L.z - 0.025)
  k.add(new T.CircleGeometry(0.026, 8).rotateY(Math.PI), C.led, M.LAMP, 0, L.y, L.z - 0.0245)
  k.box(0.03, 0.08, 0.03, 0, 1.05, -0.44, C.black, M.TRIM)
  if (shared) {
    // Big scan-to-ride box over the bar centre: lit screen to the rider, original three-square code mark on top.
    const box: V3 = [0, 1.21, -0.355]
    k.box(0.03, 0.06, 0.03, 0, 1.135, -0.36, C.black, M.TRIM)
    k.add(chamferBox(0.16, 0.07, 0.095, 0.018), C.sharedLock, M.TRIM, ...box, -0.3)
    k.add(new T.PlaneGeometry(0.11, 0.04).translate(0, 0, 0.0485).rotateX(-0.3), C.lcd, M.LAMP, ...box)
    const top = (w: number, x: number, z: number, d: number, color: number) => {
      const g = new T.PlaneGeometry(w, w).rotateX(-Math.PI / 2).translate(x, 0.035 + d, z)
      k.add(g.rotateX(-0.3), color, M.TRIM, ...box)
    }
    top(0.064, 0, 0, 0.0012, C.sharedSign)
    for (let i = 0; i < 3; i++) top(0.018, i === 1 ? 0.018 : -0.018, i === 2 ? 0.018 : -0.018, 0.0024, C.sharedLock)
  } else {
    // Small colour LCD facing the rider: glass, lit speed field.
    k.box(0.1, 0.05, 0.02, 0, 1.13, -0.4, C.black, M.TRIM, -0.5)
    k.add(new T.PlaneGeometry(0.085, 0.035).translate(0, 0, 0.011).rotateX(-0.5), C.glass, M.GLASS, 0, 1.13, -0.4)
    k.add(new T.PlaneGeometry(0.04, 0.018).translate(0, 0.002, 0.012).rotateX(-0.5), C.lcd, M.LAMP, 0, 1.13, -0.4)
  }
  // Rounded front fender on the fork
  k.add(fenderArc(0.262, 0.085, 0.012, 0.3, 2.05, 6), 0xffffff, M.PAINT, 0, AY, FZ)
  basket(k, shared)
}

function ebikeBody(k: JointKit, shared: boolean, no: string) {
  if (shared) {
    // Fat one-piece down beam with the battery built in (warm-white battery cover), seat tube to the saddle.
    k.path(0.046, pts([0, 0.82, -0.5, 0, 0.36, -0.36, 0, 0.255, -0.22, 0, 0.25, 0.06]), 0xffffff, M.PAINT, 10)
    k.tube(0.0475, [0, 0.74, -0.475], [0, 0.42, -0.38], C.sharedGuard, M.TRIM, 10, true)
    k.tube(0.03, [0, 0.26, 0.06], [0, 0.7, 0.24], 0xffffff, M.PAINT, 8)
  } else {
    // Exposed low-step U steel tube frame (body colour) and the upright battery pack under the seat.
    k.path(0.024, pts([0, 0.8, -0.5, 0, 0.5, -0.42, 0, 0.24, -0.3, 0, 0.23, -0.06]), 0xffffff, M.PAINT, 6)
    k.box(0.15, 0.3, 0.2, 0, 0.5, 0.22, 0xffffff, M.PAINT)
    k.box(0.152, 0.04, 0.202, 0, 0.6, 0.22, C.black, M.TRIM)
  }
  for (const s of [-1, 1]) {
    k.tube(0.016, [s * 0.07, 0.225, -0.32], [s * 0.07, 0.225, 0.1], 0xffffff, M.PAINT, 6, true)
    k.tube(0.016, [s * 0.07, 0.235, 0.08], [s * 0.08, 0.7, 0.36], 0xffffff, M.PAINT, 6, true)
    k.tube(0.014, [s * 0.08, 0.7, 0.36], [s * 0.08, 0.72, 0.81], 0xffffff, M.PAINT, 6, true)
    k.tube(0.016, [s * 0.065, 0.235, 0.1], [s * 0.065, AY, RZ], 0xffffff, M.PAINT, 6, true)
    // Twin rear shocks: chrome rod on the chain stay into a black body bolted under the rack rail.
    k.tube(0.011, [s * 0.07, 0.252, 0.585], [s * 0.08, 0.47, 0.52], C.chrome, M.METAL, 6, true)
    k.tube(0.019, [s * 0.08, 0.46, 0.523], [s * 0.085, 0.705, 0.45], C.black, M.TRIM, 6, true)
    k.box(0.04, 0.03, 0.02, s * 0.09, 0.67, 0.82, C.amber, M.LAMP)
  }
  // Low flat footboard (mat top y = 0.236 = shoe soles), ending at z = −0.09 so the left crank and pedal clear it.
  k.box(0.26, 0.034, 0.26, 0, 0.218, -0.22, 0xffffff, M.PAINT)
  k.add(new T.PlaneGeometry(0.24, 0.23).rotateX(-Math.PI / 2), C.trim, M.TRIM, 0, 0.236, -0.22)
  // Saddle: slim single seat, or the shared bike's thick rounded one-piece seat.
  if (shared) k.add(chamferBox(0.26, 0.1, 0.36, 0.04), C.leather, M.TRIM, 0, TWO_WHEEL_SEAT_TOP - 0.05, 0.24)
  else k.add(chamferBox(0.24, 0.075, 0.38, 0.025), C.leather, M.TRIM, 0, TWO_WHEEL_SEAT_TOP - 0.0375, 0.24)
  k.box(0.18, 0.05, 0.3, 0, 0.69, 0.24, C.black, M.TRIM)
  // Rear fender, short compact rack, tail lamp tucked under its end, small green plate on a black backing.
  k.add(fenderArc(0.262, 0.085, 0.012, 1.35, 2.75, 5), 0xffffff, M.PAINT, 0, AY, RZ)
  k.box(0.16, 0.012, 0.22, 0, 0.728, 0.7, C.black, M.TRIM)
  k.box(0.11, 0.084, 0.04, 0, 0.682, 0.8, C.black, M.TRIM)
  k.box(0.09, 0.04, 0.03, 0, 0.67, 0.817, C.tail, M.LAMP)
  k.box(0.03, 0.1, 0.02, 0, 0.6, 0.815, C.black, M.TRIM)
  bikePlate(k, 'green', no, 0.55, 0.829, -0.2)
  // Spindle, alloy chainring (spider, chain band), oval chain case over its rear half, chunky cranks, pedals.
  k.cyl(0.016, 0.016, 0.27, 8, 0, 0.27, 0.08, C.hub, M.METAL, 'x', true)
  k.push(ring(0.05, 0.082, 0.006, [C.alloy, M.METAL]).translate(0.085, 0.27, 0.08))
  k.add(new T.TorusGeometry(0.084, 0.0045, 3, 20).rotateY(Math.PI / 2), C.black, M.TRIM, 0.085, 0.27, 0.08)
  for (let i = 0; i < 5; i++) {
    const arm = new T.BoxGeometry(0.008, 0.05, 0.012).translate(0, 0.03, 0)
    k.add(arm, C.alloyDark, M.METAL, 0.088, 0.27, 0.08, (i * 2 * Math.PI) / 5)
  }
  const chainCase = new T.CylinderGeometry(0.05, 0.056, 0.4, 10).rotateX(Math.PI / 2).rotateX(0.07)
  k.add(chainCase.scale(0.3, 1, 1), 0xffffff, M.PAINT, 0.1, 0.262, 0.33)
  k.box(0.018, 0.03, 0.17, 0.128, 0.305, 0.14, C.alloyDark, M.METAL, -0.528)
  k.box(0.018, 0.03, 0.17, -0.118, 0.235, 0.02, C.alloyDark, M.METAL, -0.528)
  k.box(0.1, 0.026, 0.065, 0.186, 0.345, 0.205, C.black, M.RUBBER)
  k.box(0.1, 0.026, 0.065, -0.178, 0.195, -0.045, C.black, M.RUBBER)
  if (shared) {
    // Helmet box with the smart lock on the rack: rounded graphite shell, light strip and key slot facing back.
    k.add(chamferBox(0.24, 0.16, 0.22, 0.035), C.sharedLock, M.TRIM, 0, 0.815, 0.7)
    face(k, 0.15, 0.016, [0, 0.85, 0.8115], 1, C.sharedLight)
    face(k, 0.03, 0.03, [0, 0.79, 0.8115], 1, C.black, M.TRIM)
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

/** Fat scooter wheel: 24-segment tyre and lips; front: solid drilled 4 mm brake disc; rear: hub-motor cover. */
function scooterWheel(k: JointKit, rear: boolean, z: number, w: WheelSpec) {
  const hw = w.hw
  const q = Math.PI / 2
  const tyre = pairs([R * 0.68, -hw, R * 0.95, -hw, R, 0, R * 0.95, hw, R * 0.68, hw])
  k.add(latheX(tyre, 24, 55), C.tire, M.RUBBER, 0, AY, z)
  for (const s of [-1, 1]) {
    const lip = pairs([R * 0.68, s * hw, R * 0.6, s * (hw + 0.002)])
    k.add(latheX(s > 0 ? lip : lip.reverse(), 24, 70), w.rim, M.METAL, 0, AY, z)
    if (w.stripe !== undefined) {
      const stripe = new T.RingGeometry(R * 0.6, R * 0.64, 24, 1).rotateY(s * q)
      k.add(stripe, w.stripe, M.TRIM, s * (hw + 0.003), AY, z)
    }
    if (w.spokes) {
      // Dark wheel barrel face behind the spokes (its side is hidden inside the tyre).
      k.add(new T.CircleGeometry(R * 0.61, 12).rotateY(s * q), C.alloyDark, M.TRIM, s * (hw - 0.01), AY, z)
      continue
    }
    k.add(new T.CircleGeometry(R * 0.61, 16).rotateY(s * q), w.rim, M.METAL, s * (hw - 0.004), AY, z)
    for (let i = 0; i < 4; i++) {
      const a = (i * Math.PI) / 2 + (rear ? 0.4 : 0)
      const hole = new T.CircleGeometry(0.021, 7).rotateY(s * q)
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
    k.cyl(0.092, 0.092, 2 * hw + 0.014, 12, 0, AY, z, C.hub, M.METAL, 'x')
    k.cyl(0.03, 0.03, 2 * hw + 0.03, 6, 0, AY, z, C.chrome, M.METAL, 'x')
    return
  }
  k.cyl(R * 0.16, R * 0.16, 2 * hw + 0.004, 8, 0, AY, z, C.chrome, M.METAL, 'x')
  // Real brake disc on the left: solid 4 mm alloy ring, dark carrier, eight drilled holes on the outer face.
  const dx = -hw - 0.007
  k.push(ring(0.064, 0.118, 0.004, [C.disc, M.METAL], 18).translate(dx, AY, z))
  k.add(new T.RingGeometry(R * 0.16, 0.066, 10, 1).rotateY(-q), C.alloyDark, M.METAL, dx - 0.001, AY, z)
  for (let i = 0; i < 8; i++) {
    const a = (i * Math.PI) / 4
    const hole = new T.CircleGeometry(0.0075, 4).rotateY(-q)
    k.add(hole, C.alloyDark, M.TRIM, dx - 0.003, AY + Math.sin(a) * 0.091, z + Math.cos(a) * 0.091)
  }
}

type Fork = 'boot' | 'chrome' | 'heavy'
type Bar = CowlKey
type Mirror = 'oval' | 'round' | 'square'
type Dash = 'wide' | 'square' | 'round' | 'frame'
type Rail = 'u' | 'back' | 'horn' | 'none'
type TailLamp = 'flush' | 'round' | 'c' | 'split' | 'float' | 'tip'

/**
 * Fork shown only below y = 0.5: sliders, rubber gaiters, then a slim matte-black lower clamp tilted square to the
 * rake, just behind the fender crown and 1.4 cm over the tyre; no tube reaches the shield, lamps or grille.
 * Caliper straddles the disc's outer edge behind the axle.
 */
function scooterFork(k: JointKit, kind: Fork, hw: number, caliper: number) {
  const r = kind === 'heavy' ? 0.035 : 0.03
  const x = hw + r + 0.012
  const leg = (s: number, y: number): V3 => [s * x, y, FZ + (y - AY) * 0.27]
  const [lower, cls]: Finish = kind === 'chrome' ? [C.chrome, M.METAL] : [C.alloyDark, M.TRIM]
  for (const s of [-1, 1]) {
    k.tube(r, leg(s, AY - 0.025), leg(s, 0.38), lower, cls, 6)
    for (let i = 0; i < 3; i++) {
      const y = 0.365 + i * 0.035
      k.tube(r + (i % 2 ? 0.002 : 0.006), leg(s, y), leg(s, y + 0.035), C.black, M.RUBBER, 6, true)
    }
  }
  k.add(chamferBox(2 * (x + r) + 0.016, 0.028, 2 * r + 0.018, 0.008), C.black, M.TRIM, ...leg(0, 0.482), 0.264)
  const a = -0.35
  const cy = AY + 0.112 * Math.sin(a)
  const cz = FZ + 0.112 * Math.cos(a)
  k.box(0.024, 0.034, 0.075, -(hw + 0.011), cy, cz, caliper, M.METAL, Math.PI / 2 - a)
  k.tube(0.009, [-(hw + 0.016), cy + 0.012, cz - 0.02], [-x, AY + 0.01, FZ + 0.02], C.alloyDark, M.METAL, 5)
}

/** Mirrors on short graceful stalks: oval sport shells, round chrome retro shells or square minimalist shells. */
function mirrors(k: JointKit, kind: Mirror) {
  const round = kind === 'round'
  const segs = kind === 'square' ? 4 : round ? 12 : 10
  const t0 = kind === 'square' ? Math.PI / 4 : 0
  const r = round ? 0.043 : 0.038
  const shell = round ? C.chrome : C.black
  const cls = round ? M.METAL : M.TRIM
  const [sxs, sys] = kind === 'oval' ? [1.9, 0.8] : [kind === 'square' ? 1.6 : 1, 1]
  for (const s of [-1, 1]) {
    const c: V3 = [s * 0.252, 1.3, -0.4]
    k.path(round ? 0.006 : 0.007, sx(s, pts([0.15, 1.15, -0.4, 0.2, 1.245, -0.405, 0.24, 1.282, -0.4])), shell, cls, 4)
    const fit = (g: T.BufferGeometry) => g.scale(sxs, sys, 1).rotateY(s * 0.2)
    k.add(fit(new T.CylinderGeometry(r, r, 0.025, segs, 1, true, t0).rotateX(Math.PI / 2)), shell, cls, ...c)
    k.add(fit(new T.CircleGeometry(r, segs, t0).rotateY(Math.PI).translate(0, 0, -0.0125)), shell, cls, ...c)
    k.add(fit(new T.CircleGeometry(r * 0.9, segs, t0).translate(0, 0, 0.0135)), C.mirror, M.GLASS, ...c)
  }
}

/** Head cowl (steering joint): painted loft, then the short black bar stubs out to the grips. */
function handlebar(k: JointKit, bar: Bar) {
  loft(k, secs(COWL_SECTIONS[bar]), COWL_SHAPE[bar], [0xffffff, M.PAINT], bar === 'sport' ? 24 : 44)
  const [color, cls]: Finish = bar === 'shell' ? [C.chrome, M.METAL] : [C.black, M.TRIM]
  for (const s of [-1, 1]) k.tube(0.012, [s * 0.15, 1.112, -0.3], [s * 0.21, 1.128, -0.271], color, cls, 6)
}

/** Instrument flush in the cowl's rear slope (last two sections): colour LCD or round chrome dial, no stalk. */
function dash(k: JointKit, kind: Dash, bar: Bar) {
  const [a, b] = secs(COWL_SECTIONS[bar]).slice(-2)
  const y = (a[2] + b[2]) / 2
  const z = (a[0] + b[0]) / 2
  const tilt = Math.atan2(a[2] - b[2], b[0] - a[0]) - Math.PI / 2
  const at = (g: T.BufferGeometry, dz: number, color: number, cls: VehicleMatClass) =>
    k.add(g.translate(0, 0, dz).rotateX(tilt), color, cls, 0, y, z)
  if (kind === 'round') {
    at(new T.CylinderGeometry(0.056, 0.056, 0.016, 16, 1, true).rotateX(Math.PI / 2), 0.002, C.chrome, M.METAL)
    at(new T.CircleGeometry(0.05, 16), 0.007, C.glass, M.GLASS)
    at(new T.PlaneGeometry(0.05, 0.016), 0.0085, C.lcd, M.LAMP)
    return
  }
  const [w, h] = kind === 'wide' ? [0.19, 0.07] : kind === 'frame' ? [0.16, 0.075] : [0.13, 0.075]
  if (kind === 'frame') at(new T.BoxGeometry(w + 0.014, h + 0.014, 0.008), 0, C.alloy, M.METAL)
  at(new T.BoxGeometry(w, h, 0.01), 0.001, C.black, M.TRIM)
  at(new T.PlaneGeometry(w - 0.02, h - 0.016), 0.0075, C.glass, M.GLASS)
  at(new T.PlaneGeometry(w * 0.34, h * 0.36).translate(0, -h * 0.06, 0), 0.0085, C.lcd, M.LAMP)
  at(new T.PlaneGeometry(w - 0.06, 0.007).translate(0, h * 0.28, 0), 0.0085, C.led, M.LAMP)
}

/** Closed loft along z: sides in `paint`, black underside, optional two-tone lower panels, one part per finish. */
function loft(k: JointKit, list: readonly Sec[], side: Side, paint: Finish, crease: number, tone?: number) {
  const [color, cls] = paint
  const rings = list.map(([z, b, t, w]) => {
    const s = side(b, t, w)
    return [...s.map(([x, y]) => [x, y, z] as V3), ...s.reverse().map(([x, y]) => [-x, y, z] as V3)]
  })
  const m = rings[0].length
  const main = new TriSoup()
  const low = new TriSoup()
  const under = new TriSoup()
  for (let i = 0; i < rings.length - 1; i++) {
    const yc = (list[i][1] + list[i][2]) / 2
    for (let q = 0; q < m; q++) {
      const a = rings[i][q]
      const b = rings[i][(q + 1) % m]
      const c = rings[i + 1][(q + 1) % m]
      const d = rings[i + 1][q]
      if (q === m - 1) under.quad(a, b, c, d, [0, -1, 0], C.black, M.TRIM)
      else {
        const out: V3 = q === m / 2 - 1 ? [0, 1, 0] : [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2 - yc, 0]
        if (tone !== undefined && (q === 0 || q === m - 2)) low.quad(a, b, c, d, out, tone, M.TRIM)
        else main.quad(a, b, c, d, out, color, cls)
      }
    }
  }
  for (const ri of [0, rings.length - 1]) {
    const dir = ri ? 1 : -1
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
  for (const soup of [main, low, under]) if (soup.pos.length) k.push(soup.build(crease))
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
/** Head cowl cross sections: chamfered streamline, boxy minimal, round retro shell. */
const COWL_SIDE = shape([0.97, 0, 1, 0.35, 0.92, 0.8, 0.56, 1])
const COWL_SHAPE: Readonly<Record<Bar, Side>> = {
  cowl: COWL_SIDE,
  big: COWL_SIDE,
  sport: COWL_SIDE,
  square: shape([0.95, 0, 1, 0.5, 0.97, 0.9, 0.85, 1]),
  shell: shape([0.9, 0, 1, 0.3, 0.95, 0.65, 0.75, 0.9, 0.45, 1]),
}

/** x of a loft's side surface at (z, y), interpolated between sections and between the side shape's points. */
function sideX(list: readonly Sec[], side: Side, z: number, y: number) {
  let i = 0
  while (i < list.length - 2 && z > list[i + 1][0]) i++
  const t = Math.min(Math.max((z - list[i][0]) / (list[i + 1][0] - list[i][0]), 0), 1)
  const [b, top, w] = [1, 2, 3].map(j => list[i][j] + (list[i + 1][j] - list[i][j]) * t)
  const ps = side(b, top, w)
  for (let j = 0; j < ps.length - 1; j++) {
    const [p, q] = [ps[j], ps[j + 1]]
    if (y <= q[1]) return p[0] + ((q[0] - p[0]) * (y - p[1])) / (q[1] - p[1] || 1)
  }
  return ps[ps.length - 1][0]
}

/**
 * Armour plate on both tail sides over a convex (z, y) outline, face `off` proud of the skin, walls `thick` deep.
 * The face is a grid laid on the curved skin (a column every ≤ 7 cm and at every tail section, four rows), so no
 * chord cuts back into the bulging shell.
 */
function sidePlate(k: JointKit, s: ScooterSpec, outline: readonly number[], off: number, thick: number, f: Finish) {
  const zy = pairs(outline)
  const [z0, z1] = [Math.min(...zy.map(q => q[0])) + 0.002, Math.max(...zy.map(q => q[0])) - 0.002]
  const n = Math.ceil((z1 - z0) / 0.07)
  const zs = [...Array.from({length: n + 1}, (_, i) => z0 + ((z1 - z0) * i) / n), ...s.tail.map(q => q[0])]
    .filter(z => z >= z0 && z <= z1)
    .sort((a, b) => a - b)
    .filter((z, i, l) => !i || z - l[i - 1] > 0.01)
  // Lowest / highest crossing of the outline's edges at z, split into four rows on the skin.
  const grid = zs.map(z => {
    const ys = zy.flatMap((p, i) => {
      const q = zy[(i + 1) % zy.length]
      const t = (z - p[0]) / (q[0] - p[0])
      return t >= 0 && t <= 1 ? [p[1] + (q[1] - p[1]) * t] : []
    })
    const [lo, hi] = [Math.min(...ys), Math.max(...ys)]
    return [0, 1, 2, 3, 4].map(r => {
      const y = lo + ((hi - lo) * r) / 4
      return [z, y, sideX(s.tail, s.side, z, y)]
    })
  })
  const last = grid.length - 1
  for (const side of [-1, 1]) {
    const soup = new TriSoup()
    const at = (q: readonly number[], o: number): V3 => [side * (q[2] + o), q[1], q[0]]
    const wall = (p: number[], q: number[], out: V3) =>
      soup.quad(at(p, off), at(q, off), at(q, off - thick), at(p, off - thick), out, ...f)
    for (let c = 0; c < last; c++) {
      const [A, B] = [grid[c], grid[c + 1]]
      for (let r = 0; r < 4; r++) {
        soup.quad(at(A[r], off), at(B[r], off), at(B[r + 1], off), at(A[r + 1], off), [side, 0, 0], ...f)
      }
      wall(A[0], B[0], [0, A[0][0] - B[0][0], B[0][1] - A[0][1]])
      wall(A[4], B[4], [0, B[4][0] - A[4][0], A[4][1] - B[4][1]])
    }
    for (let r = 0; r < 4; r++) {
      wall(grid[0][r], grid[0][r + 1], [0, 0, -1])
      wall(grid[last][r], grid[last][r + 1], [0, 0, 1])
    }
    k.push(soup.build(20))
  }
}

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
    for (const s of [-1, 1]) k.path(0.013, sx(s, horn), C.alloy, M.METAL, 6)
    return
  }
  // U rail: open tubes, both feet sink into the tail shell.
  const u = pts([-x, 0.77, 0.6, -x, 0.8, 0.9, x, 0.8, 0.9, x, 0.77, 0.6])
  for (let i = 0; i < 3; i++) k.tube(0.014, u[i], u[i + 1], C.chrome, M.METAL, 6, true)
  if (kind !== 'back') return
  // Small full, rounded pillion backrest on the rail.
  for (const s of [-1, 1]) k.tube(0.009, [s * 0.07, 0.795, 0.9], [s * 0.07, 0.86, 0.915], C.black, M.TRIM, 5)
  cushion(k, 0.23, 0.12, 0.055, [0, 0.89, 0.93], -0.2, pad)
}

/**
 * Rear coil-overs: clevis eyes and bolts, chrome rod, helical spring between collars, damper body; sport bodies
 * colour the spring and add a gas can. Everything stays inside the aftermarket gold coil-over (ebike-mounts).
 */
function shocks(k: JointKit, coil?: readonly [number, number]) {
  for (const s of [-1, 1]) {
    const a: V3 = [s * 0.09, 0.293, 0.58]
    const b: V3 = [s * 0.1, 0.56, 0.42]
    k.tube(0.011, mix(a, b, 0.05), mix(a, b, 0.62), C.chrome, M.METAL, 6, true)
    k.tube(0.019, mix(a, b, 0.6), mix(a, b, 0.95), C.black, M.TRIM, 6)
    k.tube(0.028, mix(a, b, 0.1), mix(a, b, 0.125), C.alloy, M.METAL, 8, true)
    k.add(springGeometry(a, b, 0.13, 0.64, 0.022, 0.0045, 4, 4), coil ? coil[0] : C.black, M.METAL)
    // Lower U clevis on the swing arm (the upper eye sits inside the tail shell).
    k.box(0.032, 0.024, 0.026, ...a, C.alloyDark, M.METAL)
    if (!coil) continue
    // Piggyback gas can: placed beside the lower open coil so wide-skirt sport bodies (xunying, guihuo) show it clearly.
    const o = (t: number): V3 => [mix(a, b, t)[0] + s * 0.052, mix(a, b, t)[1], mix(a, b, t)[2] + 0.048]
    k.tube(0.023, o(0.22), o(0.66), coil[1], M.METAL, 10)
    for (const t of [0.19, 0.65]) k.tube(0.025, o(t), o(t + 0.04), C.alloyDark, M.METAL, 10)
    for (const t of [0.34, 0.52]) k.tube(0.0245, o(t), o(t + 0.012), C.black, M.TRIM, 10, true)
    k.tube(0.006, mix(a, b, 0.6), o(0.6), C.alloyDark, M.METAL, 4, true)
  }
}

/** Swing arm: tapered alloy motor arm on the left; slim black arm on the right, or a second cast arm. */
function swingArm(k: JointKit, cast: boolean) {
  const w = cast ? 0.058 : 0.048
  for (const x of cast ? [-0.09, 0.09] : [-0.09]) {
    k.add(frustumBox(w, 0.48, w - 0.012, 0.4, 0.07, 0.02), C.alloy, M.METAL, x, 0.215, 0.38)
    // Round cast boss over the rear axle: the arm ends in a rounded eye, not a square block.
    k.cyl(0.044, 0.044, w + 0.004, 16, x, AY, RZ, C.alloy, M.METAL, 'x')
  }
  if (!cast) k.box(0.026, 0.056, 0.48, 0.09, 0.257, 0.38, C.black, M.TRIM)
}

/** Tail lamps on the tail's end cap: each in a dark reflector bowl, its light bar 1.5 mm proud of the bowl. */
function tailLamp(k: JointKit, kind: TailLamp, end: Sec) {
  const [z, b, t, w] = end
  const y = b + (t - b) * 0.62
  const zf = z + 0.012
  const bowl = (bw: number, bh: number, x = 0, yy = y) => k.box(bw, bh, 0.012, x, yy, z + 0.0045, C.smoke, M.METAL)
  const lit = (lw: number, lh: number, x: number, yy: number, color = C.tail) => face(k, lw, lh, [x, yy, zf], 1, color)
  const amber = (x: number, yy: number, s = 1) => {
    bowl(0.046 * s, 0.026 * s, x, yy)
    lit(0.036 * s, 0.017 * s, x, yy, C.amber)
  }
  if (kind === 'flush') {
    bowl(w * 1.36, 0.05)
    lit(w * 1.22, 0.022, 0, y + 0.004)
    for (const s of [-1, 1]) amber(s * w * 0.43, y - 0.05)
  } else if (kind === 'round') {
    const yc = (b + t) / 2
    k.add(new T.CylinderGeometry(0.038, 0.038, 0.012, 20, 1, true).rotateX(Math.PI / 2), C.chrome, M.METAL, 0, yc, z)
    k.add(new T.CircleGeometry(0.038, 20), C.smoke, M.METAL, 0, yc, z + 0.004)
    k.add(new T.RingGeometry(0.011, 0.03, 20, 1), C.tail, M.LAMP, 0, yc, z + 0.0055)
    for (const s of [-1, 1]) amber(s * w * 0.62, b + 0.03)
  } else if (kind === 'c') {
    bowl(w * 1.5, 0.075)
    for (const s of [-1, 1]) {
      lit(0.012, 0.052, s * 0.1, y)
      lit(0.026, 0.014, s * 0.075, y, C.amber)
      for (const dy of [-0.02, 0.02]) lit(0.04, 0.012, s * 0.084, y + dy)
    }
  } else if (kind === 'split') {
    bowl(w * 1.4, 0.06)
    for (const s of [-1, 1]) {
      k.add(new T.PlaneGeometry(0.075, 0.02).rotateZ(s * 0.35), C.tail, M.LAMP, s * w * 0.42, y, zf)
      amber(s * w * 0.5, y - 0.045)
    }
  } else if (kind === 'float') {
    // Slim tail light floating behind the kicked-up tail on a dark stub.
    k.box(0.03, 0.04, 0.05, 0, t - 0.05, z + 0.015, C.black, M.TRIM)
    k.box(0.25, 0.026, 0.012, 0, t - 0.03, z + 0.036, C.smoke, M.METAL)
    k.box(0.24, 0.014, 0.008, 0, t - 0.03, z + 0.045, C.tail, M.LAMP)
    for (const s of [-1, 1]) amber(s * w * 0.5, b + 0.04)
  } else {
    // Tip lamp in the pointed tail with compact turn lamps hugging the same end cap (no stalks).
    bowl(0.07, 0.026)
    lit(0.06, 0.016, 0, y)
    for (const s of [-1, 1]) amber(s * w * 0.75, y - 0.034, 0.7)
  }
}

/** Rear hugger, plate bracket (or a solid tail-tidy blade from under the tail) and the plate. */
function rearPlate(k: JointKit, e: TwoWheelCatalogEntry, at: readonly [number, number, number], tidy: boolean) {
  const [y, z, tilt] = at
  k.add(fenderArc(0.27, 0.13, 0.02, 1.7, 2.6, 6), C.black, M.TRIM, 0, AY, RZ)
  if (tidy) {
    // Thick solid tail-tidy blade sloping from the tail underside straight into the plate's top edge.
    k.add(chamferBox(0.08, 0.022, 0.17, 0.007), C.black, M.TRIM, 0, (y + 0.74) / 2 + 0.03, z - 0.08, 0.4)
    k.box(0.06, 0.05, 0.02, 0, y + 0.055, z - 0.02, C.black, M.TRIM, tilt)
  } else k.box(0.06, 0.1, 0.03, 0, y + 0.06, z - 0.023, C.black, M.TRIM)
  bikePlate(k, e.plate, e.plateNo, y, z, tilt)
}

/** Crash bars hugging the shield's lower corners, from the footboard front corners up into the skin. */
function legGuard(k: JointKit, p: ShieldProfile, half: number, r: number, color: number, cls: VehicleMatClass) {
  for (const s of [-1, 1]) {
    const a: V3 = [s * (half - 0.03), 0.215, -0.3]
    const b = shieldPoint(0.36, s, 0.04, p)
    const c = shieldPoint(0.6, s * 0.98, 0.04, p)
    const d = shieldPoint(0.74, s * 0.9, -0.004, p)
    k.path(r, [a, b, c, d], color, cls, 5)
  }
}

// Headlamps (body-fixed, on the shield skin). Every lens, strip and housing is a solid part with side walls.
function housing(k: JointKit, p: ShieldProfile) {
  const H = p.lamp.housing
  k.add(shieldPatch(H.y0, H.y1, -H.u, H.u, 0.005, p, 0.004), C.smoke, M.TRIM)
}

function lampBand(k: JointKit, p: ShieldProfile) {
  const L = p.lamp.lens
  housing(k, p)
  for (const g of shieldPair(L.y0, L.y1, L.u0, L.u1, 0.009, p, 0.005)) k.add(g, C.led, M.LAMP)
}

/** Wide shield: twin flat LED lenses in a smoked band, flying-wing DRLs sweeping up, ending inside the face crease. */
function headWing(k: JointKit, p: ShieldProfile) {
  lampBand(k, p)
  const b = p.lamp.brow
  for (const s of [-1, 1]) {
    const wing = shieldWedge([s * 0.06, s * 0.68], [b.y0, b.y1], [b.y0 + 0.034, b.y1 + 0.05], 0.0055, p, 7, 0.004)
    k.add(wing, C.led, M.LAMP)
  }
}

/** Cruiser: wide matrix of three equal lens cells per side (evenly spaced inside the lens band), long DRL brow. */
function headMatrix(k: JointKit, p: ShieldProfile) {
  const L = p.lamp
  housing(k, p)
  const gap = 0.03
  const cell = (L.lens.u1 - L.lens.u0 - 2 * gap) / 3
  for (let i = 0; i < 3; i++) {
    const u0 = L.lens.u0 + i * (cell + gap)
    for (const g of shieldPair(L.lens.y0, L.lens.y1, u0, u0 + cell, 0.009, p, 0.005)) k.add(g, C.led, M.LAMP)
  }
  for (const g of shieldPair(L.brow.y0, L.brow.y1, L.brow.u0, L.brow.u1, 0.009, p, 0.004)) k.add(g, C.led, M.LAMP)
}

/** Mecha face: 2 + 2 matrix cells and a divided DRL brow, all inside the centre facets; black chevrons below. */
function headMecha(k: JointKit, p: ShieldProfile) {
  const L = p.lamp
  housing(k, p)
  for (const i of [0, 1]) {
    const [u0, u1] = i ? [0.34, L.lens.u1] : [L.lens.u0, 0.28]
    for (const g of shieldPair(L.lens.y0, L.lens.y1, u0, u1, 0.009, p, 0.005)) k.add(g, C.led, M.LAMP)
  }
  const b = L.brow
  k.add(shieldPatch(b.y0, b.y1, -b.u1, b.u1, 0.008, p, 0.004), C.led, M.LAMP)
  for (let i = -3; i <= 3; i++) {
    const u = i * 0.15
    k.add(shieldPatch(b.y0 - 0.002, b.y1 + 0.002, u - 0.008, u + 0.008, 0.0105, p), C.smoke, M.TRIM)
  }
  for (const s of [-1, 1]) {
    k.add(shieldWedge([s * 0.56, s * 0.04], [0.585, 0.615], [0.45, 0.48], 0.006, p, 3, 0.004), C.black, M.TRIM)
  }
}

/** Places a +Z-facing lamp part on the shield centre line at the profile's halo height. */
function onHalo(k: JointKit, p: ShieldProfile, g: T.BufferGeometry, off: number, color: number, cls: VehicleMatClass) {
  const h = p.halo
  if (h) k.add(shieldPlace(g.scale(h.sx, 1, 1), h.y, 0, off, p), color, cls)
}

/** Embedded retro lamp (sx > 1: oval): paint hood, dark reflector bowl, 24-segment chrome bezel, recessed lens. */
function headRetro(k: JointKit, p: ShieldProfile) {
  const r = p.halo?.r ?? 0.08
  const d = p.halo?.proud ?? 0.04
  const hood = new T.CylinderGeometry(r + 0.016, r + 0.03, d + 0.03, 20, 1, true).rotateX(Math.PI / 2)
  onHalo(k, p, hood, d / 2 - 0.015, 0xffffff, M.PAINT)
  // Reflector cone seen from inside: mirrored so its faces point into the bowl, normals rebuilt from winding.
  const bowl = new T.CylinderGeometry(r, r * 0.7, 0.03, 20, 1, true).rotateX(Math.PI / 2).scale(-1, 1, 1)
  bowl.deleteAttribute('normal')
  onHalo(k, p, bowl, d - 0.015, C.smoke, M.METAL)
  onHalo(k, p, new T.TorusGeometry(r + 0.006, 0.0095, 3, 24), d, C.chrome, M.METAL)
  onHalo(k, p, new T.CircleGeometry(r * 0.82, 20), d - 0.016, C.head, M.LAMP)
  onHalo(k, p, new T.CircleGeometry(r * 0.3, 12), d - 0.015, C.led, M.LAMP)
}

/** Pebble face: wide rounded capsule lamp in a warm cream bezel pod (LED bar inside), soft cream bow-tie below. */
function headPebble(k: JointKit, p: ShieldProfile) {
  const {y, r, sx: s, proud: d} = p.halo ?? {y: 0.86, r: 0.065, sx: 1.55, proud: 0.03}
  const pod = (e: number, z0: number, z1: number, f: Finish) =>
    k.add(shieldCapsule(r * s + e, r * 0.85 + e, z0, z1, y, p), ...f)
  pod(0.02, -0.05, d, [C.cream, M.TRIM])
  pod(0.007, d - 0.004, d + 0.002, [C.smoke, M.METAL])
  pod(0, d - 0.002, d + 0.005, [C.head, M.LAMP])
  pod(-0.032, d + 0.005, d + 0.0065, [C.led, M.LAMP])
  for (const u of [-0.52, 0.52]) {
    k.add(shieldWedge([u * 0.1, u], [0.725, 0.765], [0.68, 0.79], 0.006, p, 4, 0.004), C.cream, M.TRIM)
  }
  k.add(shieldPatch(0.72, 0.77, -0.065, 0.065, 0.009, p, 0.004), C.cream, M.TRIM)
}

/** Minimal box face: an oversized smooth glowing ring (angel eye) in a dark bowl round a rounded main lens. */
function headRing(k: JointKit, p: ShieldProfile) {
  const r = p.halo?.r ?? 0.1
  const d = p.halo?.proud ?? 0.02
  const bezel = new T.CylinderGeometry(r + 0.014, r + 0.014, d + 0.03, 24, 1, true).rotateX(Math.PI / 2)
  onHalo(k, p, bezel, d / 2 - 0.015, C.alloy, M.METAL)
  onHalo(k, p, new T.CircleGeometry(r + 0.014, 24), d - 0.004, C.smoke, M.METAL)
  onHalo(k, p, new T.RingGeometry(r - 0.024, r, 32, 1), d - 0.001, C.led, M.LAMP)
  onHalo(k, p, new T.RingGeometry(r, r + 0.014, 32, 1), d, C.chrome, M.METAL)
  onHalo(k, p, chamferBox(r * 1.05, r * 0.42, 0.014, 0.005), d - 0.006, C.head, M.LAMP)
}

/** Diving beak: full solid V grille above the fork cover, symmetric slashed eagle eyes (both read at 45°). */
function headEagle(k: JointKit, p: ShieldProfile) {
  for (const s of [-1, 1]) {
    k.add(shieldWedge([s * 0.62, 0], [0.66, 0.72], [0.56, 0.62], 0.006, p, 4, 0.006), C.black, M.TRIM)
    for (const f of [0.33, 0.67]) {
      const [lo, hi] = [0.66 + 0.06 * f, 0.56 + 0.06 * f]
      const slat = shieldWedge([s * 0.58, s * 0.03], [lo - 0.004, lo + 0.004], [hi - 0.004, hi + 0.004], 0.0085, p)
      k.add(slat, C.alloyDark, M.METAL)
    }
    k.add(shieldWedge([s * 0.66, s * 0.1], [0.872, 0.922], [0.81, 0.85], 0.006, p, 4, 0.006), C.smoke, M.TRIM)
    k.add(shieldWedge([s * 0.6, s * 0.14], [0.88, 0.908], [0.82, 0.838], 0.01, p, 4, 0.004), C.led, M.LAMP)
  }
}

/** Low bird beak: slashed smoked eye housings, small projector lenses set into them, sharp rising DRL brows. */
function headBeak(k: JointKit, p: ShieldProfile) {
  const L = p.lamp
  const y = (L.lens.y0 + L.lens.y1) / 2
  const b = L.brow
  for (const s of [-1, 1]) {
    const eye = shieldWedge([s * 0.12, s * 0.54], [y - 0.03, y + 0.02], [y - 0.006, y + 0.05], 0.005, p, 4, 0.006)
    k.add(eye, C.smoke, M.TRIM)
    // Lens ring sunk into the eye (−1…11 mm off the skin), well inside the narrow dart face from every side.
    const lens = new T.CylinderGeometry(0.02, 0.02, 0.012, 16, 1, true).rotateX(Math.PI / 2)
    k.add(shieldPlace(lens, y + 0.008, s * 0.24, 0.005, p), C.chrome, M.METAL)
    k.add(shieldPlace(new T.CircleGeometry(0.017, 16), y + 0.008, s * 0.24, 0.0085, p), C.led, M.LAMP)
    const brow = shieldWedge([s * 0.1, s * 0.56], [b.y0, b.y1], [b.y0 + 0.034, b.y1 + 0.044], 0.009, p, 4, 0.004)
    k.add(brow, C.led, M.LAMP)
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
  /** Second leather colour from the pillion section on (two-tone seat). */
  readonly seatTone?: number
  readonly rail: Rail
  /** Coil-spring colour and gas-can colour of exposed sport shocks. */
  readonly coil?: readonly [number, number]
  readonly cast?: boolean
  readonly tailLamp: TailLamp
  /** Plate centre y, z and tilt. */
  readonly plateAt: readonly [number, number, number]
  /** Solid tail-tidy blade instead of the short bracket. */
  readonly tidy?: boolean
  readonly head: (k: JointKit, p: ShieldProfile) => void
  readonly body?: (k: JointKit, p: ShieldProfile, s: ScooterSpec) => void
  readonly steer?: (k: JointKit, stockScreen: boolean) => void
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
    bar: 'shell',
    mirror: 'round',
    dash: 'round',
    fender: [0.15, 0.25, 1.62],
    board: [0.44, 0.48, -0.115, 0],
    tail: secs([
      -0.06, 0.23, 0.58, 0.19, 0.06, 0.226, 0.66, 0.23, 0.24, 0.27, 0.71, 0.27, 0.46, 0.4, 0.725, 0.275, 0.66, 0.48,
      0.73, 0.26, 0.84, 0.52, 0.72, 0.22, 0.97, 0.56, 0.7, 0.15,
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
    body: (k, p, s) => {
      // Fat full chrome crash cage: front corner bars round the shield, footboard outer rails and rear hip hoops
      // anchored deep in the fat tail sides through black round mounts (the plate stays clear).
      legGuard(k, p, 0.24, 0.016, C.chrome, M.METAL)
      const mount = sideX(s.tail, s.side, 0.4, 0.445) + 0.003
      for (const side of [-1, 1]) {
        const rail = pts([0.215, 0.205, -0.33, 0.245, 0.222, -0.29, 0.245, 0.222, 0.09, 0.215, 0.205, 0.13])
        k.path(0.014, sx(side, rail), C.chrome, M.METAL, 5)
        const hip = (z: number, y: number, o = 0.04): V3 => [side * (secW(s.tail, z) + o), y, z]
        const hoop: V3[] = [hip(0.3, 0.42, -0.06), hip(0.5, 0.47), hip(0.74, 0.54), [side * 0.11, 0.6, 0.93]]
        k.path(0.016, hoop, C.chrome, M.METAL, 6)
        k.cyl(0.028, 0.028, 0.012, 14, side * mount, 0.445, 0.4, C.black, M.TRIM, 'x')
      }
    },
    far: k => {
      for (const s of [-1, 1]) k.box(0.03, 0.03, 0.5, s * 0.3, 0.5, 0.62, C.chrome, M.METAL)
    },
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
    body: (k, _p, s) => {
      // Twin-layer armour: sharp matte-black under-plate, sharp painted plate on top (follows the paint).
      const under = [0.02, 0.38, 0.5, 0.5, 0.86, 0.6, 0.84, 0.66, 0.42, 0.6, 0.06, 0.5]
      sidePlate(k, s, under, 0.009, 0.01, [C.black, M.TRIM])
      sidePlate(k, s, [0.1, 0.44, 0.52, 0.55, 0.8, 0.63, 0.46, 0.6, 0.12, 0.52], 0.017, 0.008, [0xffffff, M.PAINT])
      // Short kicked-up tail fin on two black stubs.
      k.add(chamferBox(0.26, 0.022, 0.13, 0.008), 0xffffff, M.PAINT, 0, 0.805, 0.93, -0.22)
      for (const side of [-1, 1]) k.box(0.014, 0.05, 0.05, side * 0.07, 0.78, 0.9, C.black, M.TRIM)
    },
    far: k => k.box(0.32, 0.016, 0.02, 0, 0.8, -0.6, C.led, M.LAMP),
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
      // Exposed thick black round-tube side guards along the footboard.
      const bar = pts([0.17, 0.2, -0.33, 0.235, 0.3, -0.25, 0.245, 0.31, 0.02, 0.18, 0.24, 0.14])
      for (const s of [-1, 1]) k.path(0.019, sx(s, bar), C.black, M.METAL, 8)
    },
  },
  emoto_pebble: {
    ...BASE,
    wheel: {spokes: 0, rim: C.chrome, hw: 0.056},
    bar: 'shell',
    mirror: 'round',
    dash: 'round',
    board: [0.38, 0.42, -0.1, 3],
    // Soft, low and plump: rounded fat rear end, no chrome rail (body-colour grab lips instead), cream side bands.
    tail: secs([
      -0.06, 0.23, 0.57, 0.165, 0.06, 0.228, 0.64, 0.195, 0.24, 0.28, 0.69, 0.22, 0.46, 0.4, 0.705, 0.23, 0.64, 0.47,
      0.705, 0.22, 0.8, 0.505, 0.69, 0.195, 0.9, 0.535, 0.665, 0.145,
    ]),
    side: ROUND,
    crease: 60,
    seatColor: C.caramel,
    seatTone: C.chocolate,
    rail: 'none',
    tailLamp: 'round',
    plateAt: [0.45, 0.845, 0.25],
    head: headPebble,
    body: (k, _p, s) => {
      sidePlate(k, s, [0.02, 0.5, 0.84, 0.585, 0.84, 0.607, 0.04, 0.522], 0.005, 0.004, [C.cream, M.TRIM])
      for (const side of [-1, 1]) {
        // Contrast stitching along both upper seat edges; short soft grab lip half sunk into each tail flank.
        const seam = s.seat.slice(1, 5).map(q => [side * (q[3] * 0.87 + 0.003), q[2] - 0.02, q[0]] as V3)
        k.path(0.0035, seam, C.stitch, M.TRIM, 3)
        const lip = (z: number, o: number): V3 => [side * (sideX(s.tail, s.side, z, 0.655) + o), 0.655, z]
        k.path(0.017, [lip(0.5, -0.012), lip(0.6, 0.012), lip(0.74, 0.012), lip(0.84, -0.012)], 0xffffff, M.PAINT, 8)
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
      // Diving twin-layer side fairings: black blade swooping down to the front, painted blade over it.
      const blade = [0, 0.34, 0.62, 0.52, 0.92, 0.62, 0.9, 0.66, 0.5, 0.6, 0.04, 0.45]
      sidePlate(k, s, blade, 0.009, 0.01, [C.black, M.TRIM])
      sidePlate(k, s, [0.08, 0.47, 0.7, 0.6, 0.94, 0.7, 0.62, 0.7, 0.14, 0.56], 0.017, 0.008, [0xffffff, M.PAINT])
    },
  },
  emoto_guihuo: {
    ...BASE,
    wheel: {spokes: 5, rim: C.black, stripe: C.red, hw: 0.056},
    caliper: C.red,
    bar: 'sport',
    mirror: 'square',
    dash: 'square',
    fender: [0.12, 0.6, 1.5],
    board: [0.34, 0.44, -0.11, 3],
    tail: secs([
      -0.06, 0.23, 0.56, 0.15, 0.06, 0.228, 0.64, 0.18, 0.24, 0.28, 0.69, 0.2, 0.46, 0.4, 0.71, 0.205, 0.64, 0.5, 0.75,
      0.18, 0.82, 0.6, 0.82, 0.12, 0.95, 0.7, 0.86, 0.08,
    ]),
    side: FACET,
    crease: 26,
    seat: secs([
      -0.05, 0.575, 0.69, 0.12, 0.08, 0.64, 0.775, 0.15, 0.26, 0.69, 0.79, 0.165, 0.46, 0.7, 0.794, 0.165, 0.54, 0.73,
      0.858, 0.15, 0.72, 0.76, 0.885, 0.12, 0.82, 0.78, 0.87, 0.075,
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
    board: [0.46, 0.64, -0.03, 6],
    // Tail and seat start 14 cm further back: a long flat load floor between the shield and the short seat.
    tail: secs([
      0.08, 0.228, 0.6, 0.17, 0.18, 0.226, 0.67, 0.215, 0.32, 0.24, 0.71, 0.25, 0.48, 0.4, 0.72, 0.25, 0.66, 0.48,
      0.725, 0.235, 0.84, 0.52, 0.72, 0.2, 0.96, 0.56, 0.69, 0.15,
    ]),
    seat: secs([
      0.08, 0.6, 0.71, 0.13, 0.18, 0.66, 0.782, 0.17, 0.3, 0.69, 0.79, 0.19, 0.5, 0.705, 0.795, 0.195, 0.58, 0.712,
      0.785, 0.17,
    ]),
    rail: 'none',
    body: (k, p) => {
      // Heavy black front bumper: corner bars round the shield and a cross bar over the nose.
      legGuard(k, p, 0.23, 0.022, C.black, M.TRIM)
      k.path(
        0.022,
        [-1, -0.6, 0, 0.6, 1].map(u => shieldPoint(0.61, u, 0.05, p)),
        C.black,
        M.TRIM,
        8,
      )
      // Heavy-duty flat rack (tubes twice as thick) with flip-up side wings, stayed into the frame.
      const y = 0.79
      const x = 0.21
      const xw = x + 0.04
      const yw = y + 0.07
      k.path(0.022, pts([-x, y, 0.5, -x, y, 0.99, x, y, 0.99, x, y, 0.5, -x, y, 0.5]), C.black, M.TRIM, 6)
      for (const z of [0.66, 0.82]) k.tube(0.016, [-x, y, z], [x, y, z], C.black, M.TRIM, 6, true)
      const wing = pts([x, y, 0.56, xw, yw, 0.56, xw, yw, 0.94, x, y, 0.94])
      for (const s of [-1, 1]) {
        k.path(0.018, sx(s, wing), C.black, M.TRIM, 6)
        k.tube(0.02, [s * 0.17, y, 0.55], [s * 0.1, 0.56, 0.42], C.black, M.TRIM, 6, true)
        k.tube(0.02, [s * 0.15, y, 0.97], [s * 0.12, 0.62, 0.9], C.black, M.TRIM, 6, true)
      }
    },
    far: k => k.box(0.44, 0.04, 0.5, 0, 0.79, 0.745, C.black, M.TRIM),
  },
  emoto_delivery: {
    ...BASE,
    board: [0.4, 0.52, -0.1, 5],
    seat: SOLO,
    rail: 'none',
    body: (k, p) => {
      legGuard(k, p, 0.2, 0.014, C.black, M.TRIM)
      // Square-tube carrier frame right under the box, stayed to the shock top mounts and the tail frame.
      const y = 0.782
      const x = 0.17
      k.path(0.014, pts([-x, y, 0.69, -x, y, 1.03, x, y, 1.03, x, y, 0.69, -x, y, 0.69]), C.black, M.METAL, 4)
      for (const z of [0.8, 0.92]) k.tube(0.012, [-x, y, z], [x, y, z], C.black, M.METAL, 4, true)
      for (const s of [-1, 1]) {
        k.tube(0.016, [s * x, y, 0.7], [s * 0.1, 0.56, 0.42], C.black, M.METAL, 4, true)
        k.tube(0.016, [s * x, y, 1.02], [s * 0.12, 0.6, 0.93], C.black, M.METAL, 4, true)
      }
      // Insulated delivery box (plain colour, no marks): lid seam hugging its chamfers, reflective strips.
      k.add(chamferBox(0.44, 0.4, 0.38, 0.03), C.box, M.TRIM, 0, 0.999, 0.86)
      k.add(belt(0.44, 0.38, 0.03, 0.008), C.seam, M.TRIM, 0, 1.135, 0.86)
      k.box(0.32, 0.024, 0.004, 0, 0.93, 1.051, C.reflect, M.METAL)
      for (const s of [-1, 1]) k.box(0.004, 0.024, 0.26, s * 0.221, 0.93, 0.86, C.reflect, M.METAL)
    },
    steer: (k, stockScreen) => {
      // Clear half-height wind deflector on two stays; phone cradle with a softly lit screen at the bar centre.
      if (stockScreen) k.add(screen(STOCK_SCREENS.emoto_delivery as Screen), 0xb0cad8, M.PLAIN)
      for (const x of [-1, 1]) k.tube(0.005, [x * 0.1, 1.16, -0.45], [x * 0.12, 1.205, -0.5], C.black, M.TRIM, 4, true)
      k.tube(0.007, [0, 1.17, -0.37], [0, 1.27, -0.37], C.black, M.TRIM, 5)
      k.box(0.092, 0.155, 0.014, 0, 1.33, -0.365, C.black, M.TRIM, -0.4)
      for (const y of [-1, 1]) k.box(0.1, 0.012, 0.024, 0, 1.33 + y * 0.072, -0.365 - y * 0.029, C.black, M.TRIM, -0.4)
      k.add(new T.PlaneGeometry(0.076, 0.13).translate(0, 0, 0.0075).rotateX(-0.4), 0x6fa8c0, M.LAMP, 0, 1.33, -0.365)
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
      // Forward cruise footrests leaning on the lower knee guard.
      for (const x of [-1, 1]) k.add(chamferBox(0.1, 0.022, 0.15, 0.006), C.trim, M.TRIM, x * 0.1, 0.275, -0.25, 0.6)
      // Matte-black alloy carrier: flat tray (top y = 0.748) braced by four thick stays into the shock top mounts
      // and the tail subframe, plus a rear cross tube under the tray lip.
      k.add(chamferBox(0.34, 0.014, 0.32, 0.005), C.black, M.TRIM, 0, 0.741, 0.88)
      for (const s of [-1, 1]) {
        k.tube(0.013, [s * 0.15, 0.736, 0.75], [s * 0.1, 0.56, 0.42], C.black, M.TRIM, 6, true)
        k.tube(0.013, [s * 0.15, 0.736, 1.02], [s * 0.12, 0.62, 0.9], C.black, M.TRIM, 6, true)
      }
      k.tube(0.011, [-0.15, 0.733, 1.025], [0.15, 0.733, 1.025], C.black, M.TRIM, 6, true)
      // Flowing colour-matched one-piece trunk seated on the tray, LED strip and a full rounded padded backrest.
      const trunk = [0.8, 0.765, 0.96, 0.16, 0.86, 0.748, 1.0, 0.215, 1.0, 0.748, 0.99, 0.212, 1.08, 0.77, 0.94, 0.16]
      loft(k, secs(trunk), ROUND, [0xffffff, M.PAINT], 60)
      k.box(0.3, 0.026, 0.006, 0, 0.84, 1.083, C.tail, M.LAMP)
      cushion(k, 0.26, 0.15, 0.06, [0, 0.9, 0.79], -0.15, C.leather)
    },
    steer: (k, stockScreen) => {
      // Mid touring screen (top y ≈ 1.40), black rubber edge, two double-L black clamps per side into the cowl.
      const s = STOCK_SCREENS.emoto_cruiser as Screen
      const P = (x: number, v: number) => screenPoint(s, x * (1 - (0.14 * v) / s.h), v)
      if (stockScreen) k.add(screen(s), 0xb0cad8, M.PLAIN)
      const rim = [0, 1, 2, 3].map(i => P(-s.w / 2, (s.h * i) / 3))
      for (let i = 1; i < 8; i++) rim.push(P(-s.w / 2 + (s.w * i) / 8, s.h))
      k.path(0.0035, [...rim, ...[3, 2, 1, 0].map(i => P(s.w / 2, (s.h * i) / 3))], C.black, M.TRIM, 4)
      const back = (p: V3, d: number): V3 => [p[0], p[1] - 0.352 * d, p[2] + 0.936 * d]
      for (const x of [-0.16, -0.1, 0.1, 0.16]) {
        const q = P(x, 0.035)
        k.path(0.0045, [[x * 0.97, 1.15, -0.44], back(P(x, 0), 0.008), back(P(x, 0.06), 0.008)], C.black, M.METAL, 4)
        k.cyl(0.009, 0.009, 0.01, 8, q[0], q[1], q[2] - 0.004, C.black, M.METAL, 'z')
      }
    },
    far: k => {
      k.box(0.42, 0.24, 0.28, 0, 0.87, 0.94, 0xffffff, M.PAINT)
      k.box(0.42, 0.26, 0.012, 0, 1.29, -0.46, 0xb0cad8, M.PLAIN, 0.45)
    },
  },
}

function scooterSteering(k: JointKit, s: ScooterSpec, stockScreen: boolean) {
  scooterFork(k, s.fork, s.wheel.hw, s.caliper)
  handlebar(k, s.bar)
  mirrors(k, s.mirror)
  dash(k, s.dash, s.bar)
  grips(k, 0.018)
  k.add(fenderArc(0.255, s.fender[0], 0.018, s.fender[1], s.fender[2], 8), 0xffffff, M.PAINT, 0, AY, FZ)
  s.steer?.(k, stockScreen)
}

function scooterBody(k: JointKit, s: ScooterSpec, e: TwoWheelCatalogEntry, grabRail: boolean) {
  const p = SHIELD_PROFILES[e.shield ?? 'wide']
  const T0 = p.lamp.turn
  for (const g of shieldSkin(p, C.trim)) k.push(g)
  s.head(k, p)
  // Turn signals: solid amber blocks 6 mm proud with 4 mm walls (no coplanar shimmer on the paint).
  for (const g of shieldPair(T0.y0, T0.y1, T0.u0, T0.u1, 0.006, p, 0.004)) k.add(g, C.amber, M.LAMP)
  // Open storage bin on the knee guard (dark cavity, lip walls, open top) and a sturdy hook on a base plate.
  const zp = shieldInnerZ(p, 0.66)
  const zh = shieldInnerZ(p, 0.92)
  k.box(0.2, 0.012, 0.07, 0, 0.6, zp + 0.035, C.trim, M.TRIM)
  k.box(0.2, 0.11, 0.01, 0, 0.65, zp + 0.068, C.trim, M.TRIM)
  for (const side of [-1, 1]) k.box(0.01, 0.11, 0.07, side * 0.095, 0.65, zp + 0.035, C.trim, M.TRIM)
  face(k, 0.18, 0.1, [0, 0.655, zp + 0.012], 1, C.cavity, M.TRIM)
  k.add(new T.PlaneGeometry(0.18, 0.05).rotateX(-Math.PI / 2), C.cavity, M.TRIM, 0, 0.6065, zp + 0.037)
  k.box(0.05, 0.04, 0.008, 0, 0.93, zh + 0.004, C.alloyDark, M.METAL)
  const hook = pts([0, 0.93, zh + 0.006, 0, 0.93, zh + 0.045, 0, 0.9, zh + 0.058, 0, 0.884, zh + 0.044])
  k.path(0.0075, hook, C.chrome, M.METAL, 4)
  board(k, ...s.board)
  loft(k, s.tail, s.side, [0xffffff, M.PAINT], s.crease, s.tone)
  if (s.seatTone === undefined) loft(k, s.seat, s.seatSide, [s.seatColor, M.TRIM], 50)
  else {
    loft(k, s.seat.slice(0, 4), s.seatSide, [s.seatColor, M.TRIM], 50)
    loft(k, s.seat.slice(3), s.seatSide, [s.seatTone, M.TRIM], 50)
  }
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
  k.tube(shared ? 0.046 : 0.026, [0, 0.8, -0.5], [0, 0.3, -0.08], 0xffffff, M.PAINT, 4, true)
  k.tube(0.022, [0, 0.29, 0.08], [0, 0.7, 0.36], 0xffffff, M.PAINT, 4, true)
  k.box(0.26, 0.04, 0.26, 0, 0.335, -0.22, 0xffffff, M.PAINT)
  k.box(0.15, 0.3, 0.2, 0, 0.5, 0.22, 0xffffff, M.PAINT)
  k.box(0.24, 0.075, 0.38, 0, TWO_WHEEL_SEAT_TOP - 0.0375, 0.24, C.leather, M.TRIM)
  if (shared) k.box(0.24, 0.16, 0.22, 0, 0.815, 0.7, C.sharedLock, M.TRIM)
  else k.box(0.16, 0.03, 0.24, 0, 0.725, 0.7, C.black, M.TRIM)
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
  // Fork legs stop in the painted fork cover (never up through the shield).
  for (const side of [-1, 1]) k.tube(0.03, [side * 0.1, AY, FZ], [side * 0.1, 0.47, -0.595], C.black, M.METAL, 4, true)
  k.box(0.27, 0.028, 0.08, 0, 0.482, -0.59, C.black, M.TRIM)
  k.box(0.56, 0.025, 0.025, 0, 1.128, -0.27, C.black, M.TRIM)
  k.add(frustumBox(2 * p.rows[1][2], 0.14, 2 * hwMax, 0.14, 0.74, -0.06), 0xffffff, M.PAINT, 0, 0.3, -0.53)
  k.box(s.board[0], 0.05, s.board[1], 0, 0.211, s.board[2], 0xffffff, M.PAINT)
  const t = span(s.tail)
  const st = span(s.seat)
  k.box(2 * t.w, t.top - 0.43, t.z1 - t.z0 + 0.06, 0, (t.top + 0.43) / 2, (t.z0 + t.z1) / 2, 0xffffff, M.PAINT)
  k.box(1.6 * st.w, 0.08, st.z1 - st.z0 + 0.1, 0, st.top - 0.04, (st.z0 + st.z1) / 2, s.seatColor, M.TRIM)
  k.box(0.4, 0.11, 0.22, 0, 1.115, -0.38, 0xffffff, M.PAINT)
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

function buildModel(id: TwoWheelModelId, far: boolean, grabRail: boolean, stockScreen: boolean): JointKit {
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
  for (const rear of [false, true]) {
    if (s) scooterWheel(k, rear, rear ? RZ : FZ, s.wheel)
    else ebikeWheel(k, rear, rear ? RZ : FZ)
    k.seal(rear ? 1 : 0)
  }
  if (s) scooterSteering(k, s, stockScreen)
  else ebikeSteering(k, shared)
  k.seal(2)
  if (s) scooterBody(k, s, e, grabRail)
  else ebikeBody(k, shared, e.plateNo)
  k.seal(3)
  return k
}

const isPaint = (g: T.BufferGeometry) => Math.round((g.attributes.aMat as T.BufferAttribute).getX(0)) === M.PAINT

function emptyPart() {
  const a = (size: number) => new T.BufferAttribute(new Float32Array(0), size)
  const g = new T.BufferGeometry().setAttribute('position', a(3)).setAttribute('normal', a(3))
  return g.setAttribute('color', a(3)).setAttribute('aMat', a(1))
}

/**
 * Two-wheeler geometry in vehicle space (nose −Z, tyres on y = 0, wheels at z = −0.660 / +0.620, radius 0.228),
 * attributes position / normal / color / aMat. `options.modelId` picks one of the twelve catalogue bodies, else
 * `twoWheelModelFor(style, shared)`. Near: about 1,700–2,600 tris; far: 180–300 tris.
 */
export function buildTwoWheelGeometry(style: TwoWheelStyle, options: TwoWheelBuildOptions): T.BufferGeometry {
  const id = twoWheelModelFor(style, !!options.shared, options.modelId)
  const k = buildModel(id, !!options.far, options.grabRail ?? true, options.stockScreen ?? true)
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
  return ((paint % 4) + 4) % 4 === 0 ? 'ebike' : 'emoto'
}

/** Material class helper for ebike-mounts accessories merged into static or traffic meshes. */
export function accessoryClass(joint: string, color: number, lampColors: readonly number[]) {
  if (joint === 'glow' || joint === 'lit' || color === 0xfff3d4 || lampColors.includes(color)) return M.LAMP
  if (color === 0xc2e0ec || color === 0xd4eef8 || color === 0x16202a) return M.GLASS
  if (color === 0xb6bec4 || color === 0xe3b23c) return M.METAL
  return M.TRIM
}
