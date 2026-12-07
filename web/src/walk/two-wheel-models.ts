import * as T from 'three'
import {mergeGeometries} from 'three/addons/utils/BufferGeometryUtils.js'
import {VEHICLE_MAT as M, type VehicleMatClass} from '../look/vehicle-material'
import {EBIKE_AXLES} from './two-wheel-ground'
import {cowlLamp} from './ebike-mounts'
import {SHIELD_LAMP, SHIELD_ROWS, SHIELD_US, shieldOuter, shieldPair, shieldPatch} from './scooter-shield'
import {
  PartKit,
  TriSoup,
  chamferBox,
  fenderArc,
  frustumBox,
  latheSolid,
  latheX,
  plateStrokes,
  type V3,
} from './vehicle-parts'

// IDOK-1042 两轮车两套一眼可辨的造型（车头朝 −Z，轮胎最低点 y = 0）：
// - 国标电动自行车 `ebike`：车宽约 0.33 m、外露钢管车架、细前叉 + 立管小护板、20 段闭合截面细胎 + 倒角轮圈
//   + 电机轮毂、圆弧挡泥板、0.29 m 宽踏板 + 椭圆细链罩（止于后轮毂前）+ 曲柄脚踏、立式电池仓、裸管弯把、
//   细杆圆后视镜、镀铬灯圈复古圆大灯、下移 4 cm 的通透黑色金属网车筐、短单人坐垫、双筒后避震、
//   缩短的后货架 + 小尾灯与立体边框小绿牌（原创笔画字）。
//   共享车（shared）另加暖白下梁护板、车筐正面浅灰提示牌（原创小方框 + 双横条）、车尾深灰智能锁
//   （无任何商业字样和品牌色）。
// - 宽体踏板电摩 `emoto`：车宽约 0.49 m、放样盾形前护板（内嵌熏黑灯腔 + 双透镜 LED + 日行灯眉 + 角部薄转向灯，
//   顶缘伸进把头壳底部充当颈部护罩）、粗前叉防尘套、18 段宽胖胎 + 5 辐合金轮毂 + 碟刹深灰卡钳、
//   踏面 0.236 m 的低平踏板 + 斜切内收底护板、前倾收口的座桶 + 一体流线双人长坐垫、肥厚尾壳 + 齐平内嵌尾灯、
//   锥形合金平叉、可选银色 U 型扶手、立体边框摩托车大牌。
// 关节：0 前轮、1 后轮、2 转向总成（绕 z = steeringZ 竖轴转）、3 车身。两种车的轮半径、轴距、把手抓握点
// （x = ±0.264, y = 1.128, z = −0.262）、坐垫顶高（≈ 0.79 m）与 ebike-mounts.ts 改装挂点完全一致。

export type TwoWheelStyle = 'ebike' | 'emoto'
export const TWO_WHEEL_STYLES: readonly TwoWheelStyle[] = ['ebike', 'emoto']

const FZ = -EBIKE_AXLES.front,
  RZ = EBIKE_AXLES.rear,
  R = EBIKE_AXLES.radius,
  AY = R
/** Handlebar grip centre (right hand; mirror x for the left). */
export const TWO_WHEEL_GRIP = {x: 0.264, y: 1.128, z: -0.262} as const
/** Seat top height shared by both bodies (rider rig sits at the same hip height on either). */
export const TWO_WHEEL_SEAT_TOP = 0.79

const C = {
  tire: 0x1d1f22,
  rim: 0xb9c0c6,
  spoke: 0xa5acb2,
  hub: 0x8d949a,
  black: 0x1f2226,
  trim: 0x26292e,
  wire: 0x2b2e32,
  leather: 0x222428,
  chrome: 0xcdd2d8,
  alloy: 0xbcc2c8,
  alloyDark: 0x34383e,
  caliper: 0x5b6067,
  smoke: 0x1a1d21,
  head: 0xfff1d8,
  led: 0xebf4ff,
  tail: 0xc8161d,
  amber: 0xff8c1a,
  glass: 0x1b2a34,
  mirror: 0xa9bfcb,
  // Plates a notch darker than the car plates: matte, no night "sticker glow".
  plateGreen: 0x28995a,
  plateBlue: 0x1b468c,
  plateFrame: 0xcfd3d6,
  plateInk: 0xd9dcdf,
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
  /** Shared national-standard e-bike: warm-white down-tube guard, basket notice frame, rear smart lock (ebike only). */
  shared?: boolean
  /** Wide scooter U grab rail (default on); turned off when a top box or tail wing takes its place. */
  grabRail?: boolean
}

/** Collects parts per joint so the dynamic rig can take them apart again. */
class JointKit extends PartKit {
  owner: number[] = []
  seal(joint: number) {
    while (this.owner.length < this.parts.length) this.owner.push(joint)
  }
}

/** Flat quad facing +z (dir 1) or −z (dir −1). */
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

/**
 * Rear plate tilted by `tilt` about X, facing backwards: black metal backing, raised frame, slightly dimmed
 * background (matte TRIM, so it never reads as a self-lit sticker at night) and two rows of stroke glyphs.
 */
function bikePlate(
  k: PartKit,
  bg: number,
  w: number,
  h: number,
  y: number,
  z: number,
  tilt: number,
  top: string,
  bottom: string,
) {
  const part = (g: T.BufferGeometry, d: number, color: number, cls: VehicleMatClass) =>
    k.add(g.translate(0, 0, d).rotateX(tilt), color, cls, 0, y, z)
  part(new T.BoxGeometry(w + 0.02, h + 0.02, 0.006), -0.004, C.black, M.METAL)
  part(new T.BoxGeometry(w, h, 0.004), 0, C.plateFrame, M.TRIM)
  part(new T.PlaneGeometry(w - 0.014, h - 0.014), 0.0035, bg, M.TRIM)
  const rows: [string, number, number, number][] = [
    [top, h * 0.2, h * 0.25, w * 0.15],
    [bottom, h * 0.34, -h * 0.14, w * 0.16],
  ]
  for (const [text, gh, gy, pitch] of rows) {
    for (const s of plateStrokes(text, w * 0.11, gh, pitch))
      part(new T.PlaneGeometry(s.w, s.h).translate(s.x, gy + s.y, 0), 0.0055, C.plateInk, M.TRIM)
  }
}

/** Spoked or alloy bike wheel centred on its hub, axle along X, visible from both sides. */
function bikeWheel(k: JointKit, style: TwoWheelStyle, rear: boolean, z: number) {
  if (style === 'ebike') {
    // One closed 20-segment section: chamfered rim faces + inner rim band (alloy) and the slim tyre (rubber).
    // Being a closed solid, the far half of the tyre and rim stays visible through the spokes from any angle.
    const rim = [C.rim, M.METAL] as const,
      tyre = [C.tire, M.RUBBER] as const
    k.push(
      latheSolid(
        [
          [0.162, -0.016],
          [0.184, -0.033],
          [R, 0],
          [0.184, 0.033],
          [0.162, 0.016],
        ],
        [rim, tyre, tyre, rim, rim],
        20,
        70,
      ).translate(0, AY, z),
    )
    const hubR = rear ? 0.085 : 0.035
    for (let i = 0; i < 6; i++) {
      const a = (i * Math.PI) / 3 + (rear ? 0.2 : 0),
        side = i % 2 ? 1 : -1
      k.tube(
        0.0045,
        [side * 0.016, AY + Math.sin(a) * hubR * 0.8, z + Math.cos(a) * hubR * 0.8],
        [side * 0.006, AY + Math.sin(a) * 0.164, z + Math.cos(a) * 0.164],
        C.spoke,
        M.METAL,
        3,
        true,
      )
    }
    if (rear) k.cyl(0.085, 0.085, 0.075, 8, 0, AY, z, C.hub, M.METAL, 'x')
    else k.cyl(0.035, 0.035, 0.07, 6, 0, AY, z, C.hub, M.METAL, 'x')
    return
  }
  const hw = 0.058
  k.add(
    latheX(
      [
        [R * 0.68, -hw],
        [R * 0.95, -hw],
        [R, 0],
        [R * 0.95, hw],
        [R * 0.68, hw],
      ],
      18,
      55,
    ),
    C.tire,
    M.RUBBER,
    0,
    AY,
    z,
  )
  for (const s of [-1, 1]) {
    k.add(
      latheX(
        s > 0
          ? [
              [R * 0.68, hw],
              [R * 0.6, hw + 0.002],
            ]
          : [
              [R * 0.6, -hw - 0.002],
              [R * 0.68, -hw],
            ],
        18,
        70,
      ),
      C.alloy,
      M.METAL,
      0,
      AY,
      z,
    )
    // Dark wheel barrel face behind the spokes (its side is hidden inside the tyre).
    k.add(new T.CircleGeometry(R * 0.6, 10).rotateY((s * Math.PI) / 2), C.alloyDark, M.TRIM, s * (hw - 0.01), AY, z)
  }
  for (let i = 0; i < 5; i++) {
    k.add(
      new T.BoxGeometry(2 * hw - 0.008, R * 0.44, 0.028)
        .translate(0, R * 0.36, 0)
        .rotateX((i * Math.PI * 2) / 5 + (rear ? 0.4 : 0)),
      C.alloy,
      M.METAL,
      0,
      AY,
      z,
    )
  }
  k.cyl(R * 0.16, R * 0.16, 2 * hw + 0.004, 6, 0, AY, z, C.chrome, M.METAL, 'x')
  if (!rear)
    k.add(
      latheX(
        [
          [0.072, -hw - 0.008],
          [0.122, -hw - 0.008],
        ],
        12,
        70,
      ),
      C.chrome,
      M.METAL,
      0,
      AY,
      z,
    )
}

/** Open wire basket: rims, corner posts and a sparse grid of thin bars, lowered below the round lamp. */
function basket(k: JointKit, shared: boolean) {
  const x0 = 0.152,
    zf = -0.785,
    zb = -0.535,
    yb = 0.785,
    yt = 1.0,
    ym = (yb + yt) / 2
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
    // Shared bikes: light-grey notice plate on the basket front with an original mark: a small graphite
    // square frame and two short bars (no lettering, no brand colour).
    const zs = zf - 0.0115
    k.box(0.16, 0.08, 0.006, 0, 0.9, zf - 0.008, C.sharedSign, M.TRIM)
    face(k, 0.026, 0.026, 0.048, 0.9, zs, -1, C.sharedLock, M.TRIM)
    face(k, 0.014, 0.014, 0.048, 0.9, zs - 0.0006, -1, C.sharedSign, M.TRIM)
    face(k, 0.075, 0.008, -0.022, 0.912, zs, -1, C.sharedLock, M.TRIM)
    face(k, 0.052, 0.008, -0.034, 0.889, zs, -1, C.sharedLock, M.TRIM)
  }
}

function ebikeSteering(k: JointKit, shared: boolean) {
  // Thin hydraulic fork: silver stanchions into black sliders, crown, head tube, stem.
  for (const s of [-1, 1]) {
    k.tube(0.021, [s * 0.055, AY, FZ], [s * 0.055, 0.46, -0.597], C.black, M.TRIM, 5, true)
    k.tube(0.017, [s * 0.055, 0.44, -0.604], [s * 0.05, 0.8, -0.505], C.chrome, M.METAL, 5, true)
  }
  k.box(0.15, 0.04, 0.06, 0, 0.8, -0.505, C.black, M.TRIM, -0.26)
  k.tube(0.026, [0, 0.78, -0.512], [0, 1.02, -0.45], 0xffffff, M.PAINT, 6)
  k.tube(0.022, [0, 1.02, -0.45], [0, 1.1, -0.385], C.black, M.TRIM, 6, true)
  // Small painted guard on the front of the head tube.
  k.box(0.13, 0.2, 0.016, 0, 0.86, -0.52, 0xffffff, M.PAINT, -0.26)
  // Bare swept handlebar, rubber grips centred on the rider's hands, levers.
  k.tube(0.012, [-0.13, 1.1, -0.38], [0.13, 1.1, -0.38], C.chrome, M.METAL, 6, true)
  for (const s of [-1, 1]) {
    k.tube(0.012, [s * 0.13, 1.1, -0.38], [s * 0.205, 1.126, -0.272], C.chrome, M.METAL, 6, true)
    k.tube(0.017, [s * 0.205, 1.128, -0.271], [s * 0.322, 1.128, -0.255], C.black, M.TRIM, 6)
    k.box(0.12, 0.012, 0.02, s * 0.25, 1.142, -0.3, C.trim, M.TRIM, 0, s * 0.15, 0)
    // Thin-stalk round mirrors: graphite shell, mirror glass facing the rider.
    k.tube(0.006, [s * 0.17, 1.105, -0.36], [s * 0.23, 1.36, -0.37], C.chrome, M.METAL, 4, true)
    k.cyl(0.042, 0.042, 0.012, 6, s * 0.235, 1.39, -0.37, C.wire, M.TRIM, 'z', true)
    k.add(new T.CircleGeometry(0.042, 6).rotateY(Math.PI), C.wire, M.TRIM, s * 0.235, 1.39, -0.376)
    k.add(new T.CircleGeometry(0.038, 6), C.mirror, M.GLASS, s * 0.235, 1.39, -0.3635)
    k.box(0.04, 0.03, 0.02, s * 0.16, 1.06, -0.47, C.amber, M.LAMP)
  }
  // Retro round headlamp: chrome bezel, polished ring, warm-white glass, bright core.
  // Bezel shell is open at the front (the ring + glass close it) and capped at the back.
  k.cyl(0.066, 0.084, 0.075, 10, 0, cowlLamp.y, cowlLamp.z + 0.0125, C.chrome, M.METAL, 'z', true)
  k.add(new T.CircleGeometry(0.066, 8), C.chrome, M.METAL, 0, cowlLamp.y, cowlLamp.z + 0.05)
  k.add(new T.CircleGeometry(0.065, 10).rotateY(Math.PI), C.head, M.LAMP, 0, cowlLamp.y, cowlLamp.z - 0.022)
  k.add(new T.RingGeometry(0.063, 0.0845, 10, 1).rotateY(Math.PI), C.chrome, M.METAL, 0, cowlLamp.y, cowlLamp.z - 0.025)
  k.add(new T.CircleGeometry(0.026, 6).rotateY(Math.PI), C.led, M.LAMP, 0, cowlLamp.y, cowlLamp.z - 0.0245)
  k.box(0.03, 0.08, 0.03, 0, 1.05, -0.44, C.black, M.TRIM)
  // Small LCD facing the rider
  k.box(0.1, 0.05, 0.02, 0, 1.13, -0.4, C.black, M.TRIM, -0.5)
  k.add(new T.PlaneGeometry(0.085, 0.035).translate(0, 0, 0.011).rotateX(-0.5), C.glass, M.GLASS, 0, 1.13, -0.4)
  // Rounded front fender on the fork
  k.add(fenderArc(0.262, 0.085, 0.012, 0.3, 2.05, 5), 0xffffff, M.PAINT, 0, AY, FZ)
  basket(k, shared)
}

function ebikeBody(k: JointKit, shared: boolean) {
  // Exposed steel tube frame (body colour)
  k.path(
    0.024,
    [
      [0, 0.8, -0.5],
      [0, 0.5, -0.42],
      [0, 0.24, -0.3],
      [0, 0.23, -0.06],
    ],
    0xffffff,
    M.PAINT,
    4,
  )
  for (const s of [-1, 1]) {
    k.tube(0.016, [s * 0.07, 0.225, -0.32], [s * 0.07, 0.225, 0.1], 0xffffff, M.PAINT, 4, true)
    k.tube(0.016, [s * 0.07, 0.235, 0.08], [s * 0.08, 0.7, 0.36], 0xffffff, M.PAINT, 4, true)
    k.tube(0.014, [s * 0.08, 0.7, 0.36], [s * 0.08, 0.72, 0.81], 0xffffff, M.PAINT, 4, true)
    k.tube(0.016, [s * 0.065, 0.235, 0.1], [s * 0.065, AY, RZ], 0xffffff, M.PAINT, 4, true)
    // Twin rear shocks: chrome rod standing on the chain stay into a black body bolted under the rack rail.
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
  // Short single seat
  k.add(chamferBox(0.24, 0.075, 0.38, 0.025), C.leather, M.TRIM, 0, TWO_WHEEL_SEAT_TOP - 0.0375, 0.24)
  k.box(0.18, 0.05, 0.3, 0, 0.69, 0.24, C.black, M.TRIM)
  // Rear fender, short compact rack, tail lamp tucked under its end, small green plate on a black backing.
  k.add(fenderArc(0.262, 0.085, 0.012, 1.35, 2.75, 4), 0xffffff, M.PAINT, 0, AY, RZ)
  k.box(0.16, 0.012, 0.22, 0, 0.728, 0.7, C.black, M.TRIM)
  k.box(0.11, 0.084, 0.04, 0, 0.682, 0.8, C.black, M.TRIM)
  k.box(0.09, 0.04, 0.03, 0, 0.67, 0.817, C.tail, M.LAMP)
  k.box(0.03, 0.1, 0.02, 0, 0.6, 0.815, C.black, M.TRIM)
  bikePlate(k, C.plateGreen, 0.15, 0.1, 0.55, 0.829, -0.2, '桂C', '3171')
  // Slim rounded chain case on the right: an elliptic tapered shell from the chainring back to just in
  // front of the rear motor hub (it never covers the hub). Crank arms on one line through the bottom
  // bracket (left arm points forward-down, well clear of the side stand at z = 0.14), flat pedals.
  const bb: V3 = [0, 0.27, 0.08]
  k.cyl(0.014, 0.014, 0.26, 6, 0, bb[1], bb[2], C.hub, M.METAL, 'x', true)
  k.add(
    new T.CylinderGeometry(0.042, 0.055, 0.51, 8)
      .rotateX(Math.PI / 2)
      .rotateX(0.068)
      .scale(0.28, 1, 1),
    0xffffff,
    M.PAINT,
    0.098,
    0.2525,
    0.275,
  )
  k.box(0.014, 0.022, 0.15, 0.122, 0.305, 0.14, C.alloyDark, M.METAL, -0.528)
  k.box(0.014, 0.022, 0.15, -0.095, 0.235, 0.02, C.alloyDark, M.METAL, -0.528)
  k.box(0.09, 0.022, 0.06, 0.175, 0.34, 0.2, C.black, M.TRIM)
  k.box(0.09, 0.022, 0.06, -0.15, 0.2, -0.04, C.black, M.TRIM)
  if (shared) {
    // Shared bikes: warm-white guard over the lower down tube, graphite smart-lock module on the rack.
    k.box(0.065, 0.24, 0.05, 0, 0.415, -0.36, C.sharedGuard, M.TRIM, -0.615)
    k.box(0.14, 0.07, 0.09, 0, 0.77, 0.7, C.sharedLock, M.TRIM)
    face(k, 0.06, 0.018, 0, 0.785, 0.7455, 1, C.sharedLight, M.LAMP)
  }
}

/** Front shield: lofted outer skin (paint) and matte-black inner knee guard meeting at the edges. */
function shield(k: JointKit) {
  const rows = SHIELD_ROWS
  const inner = (row: (typeof rows)[number], u: number): V3 => {
    const o = shieldOuter(row, u)
    return [o[0] * 0.96, o[1], o[2] + row[3] * (1 - u * u)]
  }
  const us = SHIELD_US,
    paint = new TriSoup(),
    black = new TriSoup()
  for (let r = 0; r < rows.length - 1; r++)
    for (let i = 0; i < us.length - 1; i++) {
      const um = (us[i] + us[i + 1]) / 2
      paint.quad(
        shieldOuter(rows[r], us[i]),
        shieldOuter(rows[r], us[i + 1]),
        shieldOuter(rows[r + 1], us[i + 1]),
        shieldOuter(rows[r + 1], us[i]),
        [um * 0.6, 0.1, -1],
        0xffffff,
        M.PAINT,
      )
      black.quad(
        inner(rows[r], us[i]),
        inner(rows[r], us[i + 1]),
        inner(rows[r + 1], us[i + 1]),
        inner(rows[r + 1], us[i]),
        [um * 0.3, 0, 1],
        C.trim,
        M.TRIM,
      )
    }
  const top = rows[rows.length - 1],
    bottom = rows[0]
  for (let i = 0; i < us.length - 1; i++) {
    paint.quad(
      shieldOuter(top, us[i]),
      shieldOuter(top, us[i + 1]),
      inner(top, us[i + 1]),
      inner(top, us[i]),
      [0, 1, 0],
      0xffffff,
      M.PAINT,
    )
    black.quad(
      shieldOuter(bottom, us[i]),
      shieldOuter(bottom, us[i + 1]),
      inner(bottom, us[i + 1]),
      inner(bottom, us[i]),
      [0, -1, 0],
      C.trim,
      M.TRIM,
    )
  }
  k.push(paint.build(48))
  k.push(black.build(48))
  // Headlamp recessed into the shield's lower-middle curve: smoked housing band, twin flat LED lenses,
  // DRL brow; amber turn lamps in the upper outer corners. Every patch lies on the faceted skin.
  const L = SHIELD_LAMP
  k.add(shieldPatch(L.housing.y0, L.housing.y1, -L.housing.u, L.housing.u, 0.004), C.smoke, M.TRIM)
  for (const g of shieldPair(L.lens.y0, L.lens.y1, L.lens.u0, L.lens.u1, 0.007)) k.add(g, C.led, M.LAMP)
  for (const g of shieldPair(L.brow.y0, L.brow.y1, L.brow.u0, L.brow.u1, 0.007)) k.add(g, C.led, M.LAMP)
  for (const g of shieldPair(L.turn.y0, L.turn.y1, L.turn.u0, L.turn.u1, 0.003)) k.add(g, C.amber, M.LAMP)
}

/** Closed loft along z (painted sides, black underside) from rings of (z, yBot, yTop, half width). */
function loft(
  k: JointKit,
  secs: readonly (readonly [number, number, number, number])[],
  side: (b: number, t: number, w: number) => [number, number][],
  color: number,
  cls: VehicleMatClass,
  bottomColor: number,
  bottomCls: VehicleMatClass,
  crease: number,
) {
  const rings = secs.map(([z, b, t, w]) => {
    const s = side(b, t, w)
    return [
      ...s.map(([x, y]) => [x, y, z] as V3),
      ...s
        .slice()
        .reverse()
        .map(([x, y]) => [-x, y, z] as V3),
    ]
  })
  const m = rings[0].length,
    main = new TriSoup(),
    under = new TriSoup()
  for (let i = 0; i < rings.length - 1; i++) {
    const yc = (secs[i][1] + secs[i][2]) / 2
    for (let q = 0; q < m; q++) {
      const a = rings[i][q],
        b = rings[i][(q + 1) % m],
        c = rings[i + 1][(q + 1) % m],
        d = rings[i + 1][q]
      const bottom = q === m - 1
      const out: V3 = bottom ? [0, -1, 0] : q === m / 2 - 1 ? [0, 1, 0] : [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2 - yc, 0]
      ;(bottom ? under : main).quad(a, b, c, d, out, bottom ? bottomColor : color, bottom ? bottomCls : cls)
    }
  }
  for (const [ri, dir] of [
    [0, -1],
    [rings.length - 1, 1],
  ] as const) {
    const r = rings[ri],
      s = secs[ri],
      centre: V3 = [0, (s[1] + s[2]) / 2, s[0]]
    for (let q = 0; q < m; q++) {
      const a = r[q],
        b = r[(q + 1) % m],
        cross = (a[0] - centre[0]) * (b[1] - centre[1]) - (a[1] - centre[1]) * (b[0] - centre[0])
      if (cross * dir >= 0) main.tri(centre, a, b, color, cls)
      else main.tri(centre, b, a, color, cls)
    }
  }
  k.push(main.build(crease))
  k.push(under.build(crease))
}

/** Seat bucket and fat tail: its front wall leans back from the footboard into the seat line. */
function tailShell(k: JointKit) {
  loft(
    k,
    [
      // z, yBot, yTop, half width
      [-0.06, 0.23, 0.58, 0.17],
      [0.06, 0.228, 0.66, 0.2],
      [0.24, 0.28, 0.71, 0.23],
      [0.46, 0.4, 0.72, 0.245],
      [0.66, 0.48, 0.725, 0.235],
      [0.84, 0.52, 0.72, 0.2],
      [0.96, 0.56, 0.69, 0.14],
    ],
    (b, t, w) => [
      [w * 0.75, b],
      [w, b + (t - b) * 0.28],
      [w, b + (t - b) * 0.6],
      [w * 0.96, t - (t - b) * 0.15],
      [w * 0.62, t],
    ],
    0xffffff,
    M.PAINT,
    C.black,
    M.TRIM,
    40,
  )
}

/** One-piece two-up seat lofted along the bucket rim; its underside tucks just inside the bucket top. */
function seat(k: JointKit) {
  loft(
    k,
    [
      [-0.05, 0.575, 0.7, 0.13],
      [0.08, 0.645, 0.78, 0.17],
      [0.26, 0.69, 0.79, 0.19],
      [0.46, 0.705, 0.795, 0.2],
      [0.64, 0.713, 0.802, 0.19],
      [0.8, 0.708, 0.79, 0.155],
    ],
    (b, t, w) => [
      [w * 0.86, b],
      [w, b + (t - b) * 0.5],
      [w * 0.86, t - 0.018],
      [w * 0.45, t],
    ],
    C.leather,
    M.TRIM,
    C.leather,
    M.TRIM,
    50,
  )
}

function emotoSteering(k: JointKit) {
  // Thick fork with dust boots
  for (const s of [-1, 1]) {
    k.tube(0.03, [s * 0.075, AY, FZ], [s * 0.075, 0.42, -0.6], C.alloyDark, M.TRIM, 6, true)
    k.tube(0.034, [s * 0.075, 0.4, -0.606], [s * 0.075, 0.52, -0.573], C.black, M.TRIM, 6, true)
    k.tube(0.026, [s * 0.075, 0.5, -0.578], [s * 0.07, 0.8, -0.5], C.chrome, M.METAL, 6, true)
  }
  // Graphite caliper hugging the left disc edge.
  k.box(0.04, 0.09, 0.05, -0.075, 0.3, -0.73, C.caliper, M.METAL, 0.8)
  // Handlebar cowl (no lamps: the headlamp lives in the shield). There is no separate neck tube: the shield's
  // top row rises into the cowl's underside and closes the gap between them (scooter-shield.ts).
  k.add(frustumBox(0.4, 0.22, 0.3, 0.16, 0.1), 0xffffff, M.PAINT, 0, 1.065, -0.37)
  for (const s of [-1, 1]) {
    k.tube(0.012, [s * 0.16, 1.115, -0.3], [s * 0.21, 1.128, -0.271], C.chrome, M.METAL, 6, true)
    k.tube(0.018, [s * 0.205, 1.128, -0.271], [s * 0.322, 1.128, -0.255], C.black, M.TRIM, 6)
    k.box(0.12, 0.012, 0.02, s * 0.25, 1.142, -0.3, C.trim, M.TRIM, 0, s * 0.15, 0)
    // Wide sport mirrors: rounded oval shell, mirror glass facing the rider.
    k.tube(0.008, [s * 0.15, 1.16, -0.38], [s * 0.26, 1.33, -0.4], C.black, M.TRIM, 4, true)
    const oval = (g: T.BufferGeometry) => g.scale(1.9, 0.8, 1).rotateY(s * 0.2)
    k.add(
      oval(new T.CylinderGeometry(0.04, 0.04, 0.025, 6, 1, true).rotateX(Math.PI / 2)),
      C.black,
      M.TRIM,
      s * 0.28,
      1.35,
      -0.4,
    )
    k.add(
      oval(new T.CircleGeometry(0.04, 6).rotateY(Math.PI).translate(0, 0, -0.0125)),
      C.black,
      M.TRIM,
      s * 0.28,
      1.35,
      -0.4,
    )
    k.add(oval(new T.CircleGeometry(0.036, 6).translate(0, 0, 0.0135)), C.mirror, M.GLASS, s * 0.28, 1.35, -0.4)
  }
  // Slim floating dash with a lit screen
  k.box(0.03, 0.06, 0.02, 0, 1.18, -0.36, C.black, M.TRIM)
  k.box(0.22, 0.085, 0.012, 0, 1.225, -0.36, C.black, M.TRIM, -0.55)
  k.add(new T.PlaneGeometry(0.19, 0.062).translate(0, 0, 0.0065).rotateX(-0.55), C.glass, M.GLASS, 0, 1.225, -0.36)
  k.add(new T.PlaneGeometry(0.15, 0.008).translate(0, 0.022, 0.0075).rotateX(-0.55), C.led, M.LAMP, 0, 1.225, -0.36)
  // Wide front fender hugging the tyre
  k.add(fenderArc(0.255, 0.135, 0.018, 0.25, 1.6, 6), 0xffffff, M.PAINT, 0, AY, FZ)
}

function emotoBody(k: JointKit, grabRail: boolean) {
  shield(k)
  // Low wide flat footboard: rubber-mat top at y = 0.236 so the rider's shoes stand on it, front edge tucked
  // inside the leg shield; under it a slim under-guard with chamfered sides tapering in to its 0.16 m edge.
  k.add(chamferBox(0.4, 0.05, 0.46, 0.02), 0xffffff, M.PAINT, 0, 0.211, -0.115)
  k.add(new T.PlaneGeometry(0.36, 0.42).rotateX(-Math.PI / 2), C.trim, M.TRIM, 0, 0.2365, -0.115)
  k.add(frustumBox(0.26, 0.36, 0.38, 0.42, 0.031), C.trim, M.TRIM, 0, 0.16, -0.115)
  tailShell(k)
  seat(k)
  if (grabRail) {
    // Silver U grab rail
    const rail: V3[] = [
      [-0.17, 0.77, 0.6],
      [-0.17, 0.8, 0.9],
      [0.17, 0.8, 0.9],
      [0.17, 0.77, 0.6],
    ]
    for (let i = 0; i < rail.length - 1; i++) k.tube(0.014, rail[i], rail[i + 1], C.chrome, M.METAL, 5, true)
  }
  for (const s of [-1, 1]) {
    k.box(0.1, 0.02, 0.05, s * 0.215, 0.375, 0.34, C.alloy, M.METAL)
    // Rear shocks standing on the swing-arm tops (no rod through the arm).
    k.tube(0.02, [s * 0.09, 0.293, 0.58], [s * 0.1, 0.56, 0.42], C.chrome, M.METAL, 6, true)
  }
  // Tail lamps flush in the tail cap: smoked surround, ruby LED band, amber turn lamps.
  face(k, 0.19, 0.05, 0, 0.645, 0.9615, 1, C.smoke, M.TRIM)
  face(k, 0.17, 0.026, 0, 0.648, 0.9635, 1, C.tail, M.LAMP)
  for (const s of [-1, 1]) face(k, 0.04, 0.02, s * 0.06, 0.595, 0.9625, 1, C.amber, M.LAMP)
  // Thick rear hugger + big motorcycle plate
  k.add(fenderArc(0.27, 0.13, 0.02, 1.7, 2.6, 4), C.black, M.TRIM, 0, AY, RZ)
  k.box(0.06, 0.1, 0.03, 0, 0.52, 0.88, C.black, M.TRIM)
  bikePlate(k, C.plateBlue, 0.22, 0.14, 0.46, 0.903, 0.25, '桂C', '18371')
  // Swing arm: tapered alloy motor arm on the left (top rounded off toward the axle), slim arm on the right.
  k.add(frustumBox(0.048, 0.48, 0.036, 0.4, 0.07, 0.02), C.alloy, M.METAL, -0.09, 0.215, 0.38)
  k.box(0.026, 0.056, 0.48, 0.09, 0.257, 0.38, C.black, M.TRIM)
}

function farModel(style: TwoWheelStyle, grabRail: boolean): JointKit {
  const k = new JointKit(),
    w = style === 'ebike' ? 0.07 : 0.116
  for (const z of [FZ, RZ]) k.cyl(R, R, w, 10, 0, AY, z, C.tire, M.RUBBER, 'x')
  for (const s of [-1, 1])
    k.tube(
      style === 'ebike' ? 0.018 : 0.03,
      [s * 0.06, AY, FZ],
      [s * 0.05, 0.8, -0.5],
      style === 'ebike' ? C.chrome : C.black,
      M.METAL,
      4,
      true,
    )
  k.box(0.56, 0.025, 0.025, 0, 1.128, -0.27, C.black, M.TRIM)
  if (style === 'ebike') {
    k.tube(0.026, [0, 0.8, -0.5], [0, 0.3, -0.08], 0xffffff, M.PAINT, 4, true)
    k.tube(0.022, [0, 0.29, 0.08], [0, 0.7, 0.36], 0xffffff, M.PAINT, 4, true)
    k.box(0.29, 0.04, 0.34, 0, 0.335, -0.17, 0xffffff, M.PAINT)
    k.box(0.15, 0.3, 0.2, 0, 0.5, 0.22, 0xffffff, M.PAINT)
    k.box(0.24, 0.075, 0.38, 0, TWO_WHEEL_SEAT_TOP - 0.0375, 0.24, C.leather, M.TRIM)
    k.box(0.16, 0.03, 0.24, 0, 0.725, 0.7, C.black, M.TRIM)
    k.box(0.3, 0.21, 0.24, 0, 0.89, -0.66, C.wire, M.TRIM)
    k.box(0.14, 0.12, 0.06, 0, cowlLamp.y, cowlLamp.z, C.head, M.LAMP)
    k.box(0.09, 0.03, 0.3, 0, 0.49, FZ, 0xffffff, M.PAINT)
    k.box(0.09, 0.03, 0.3, 0, 0.49, RZ + 0.08, 0xffffff, M.PAINT)
    k.box(0.09, 0.04, 0.03, 0, 0.67, 0.817, C.tail, M.LAMP)
  } else {
    k.add(frustumBox(0.3, 0.14, 0.44, 0.14, 0.74, -0.06), 0xffffff, M.PAINT, 0, 0.3, -0.53)
    k.box(0.4, 0.05, 0.46, 0, 0.211, -0.115, 0xffffff, M.PAINT)
    k.box(0.46, 0.3, 0.9, 0, 0.58, 0.51, 0xffffff, M.PAINT)
    k.box(0.32, 0.08, 0.8, 0, TWO_WHEEL_SEAT_TOP - 0.04, 0.37, C.leather, M.TRIM)
    k.box(0.4, 0.1, 0.2, 0, 1.115, -0.37, 0xffffff, M.PAINT)
    if (grabRail) k.box(0.34, 0.03, 0.3, 0, 0.8, 0.75, C.chrome, M.METAL)
    k.box(0.24, 0.06, 0.03, 0, 0.705, -0.645, C.led, M.LAMP)
    k.box(0.2, 0.03, 0.03, 0, 0.65, 0.97, C.tail, M.LAMP)
    k.box(0.14, 0.03, 0.3, 0, 0.5, FZ, 0xffffff, M.PAINT)
    k.box(0.13, 0.03, 0.24, 0, 0.48, RZ + 0.12, C.black, M.TRIM)
    k.box(0.22, 0.14, 0.01, 0, 0.46, 0.9, C.plateBlue, M.TRIM)
  }
  k.seal(3)
  return k
}

function nearModel(style: TwoWheelStyle, shared: boolean, grabRail: boolean): JointKit {
  const k = new JointKit()
  bikeWheel(k, style, false, FZ)
  k.seal(0)
  bikeWheel(k, style, true, RZ)
  k.seal(1)
  if (style === 'ebike') ebikeSteering(k, shared)
  else emotoSteering(k)
  k.seal(2)
  if (style === 'ebike') ebikeBody(k, shared)
  else emotoBody(k, grabRail)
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
 * attributes position / normal / color / aMat. Near: ebike ~1580 tris (shared ~1630), emoto ~1640 tris;
 * far: < 300 tris.
 */
export function buildTwoWheelGeometry(style: TwoWheelStyle, options: TwoWheelBuildOptions): T.BufferGeometry {
  const shared = style === 'ebike' && !!options.shared,
    grabRail = options.grabRail ?? true
  const k = options.far ? farModel(style, grabRail) : nearModel(style, shared, grabRail)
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
