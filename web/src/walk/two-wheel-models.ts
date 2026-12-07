import * as T from 'three'
import {mergeGeometries} from 'three/addons/utils/BufferGeometryUtils.js'
import {VEHICLE_MAT as M, type VehicleMatClass} from '../look/vehicle-material'
import {EBIKE_AXLES} from './two-wheel-ground'
import {cowlLamp} from './ebike-mounts'
import {SHIELD_LAMP, SHIELD_ROWS, SHIELD_US, shieldOuter, shieldPair, shieldPatch} from './scooter-shield'
import {PartKit, TriSoup, chamferBox, fenderArc, frustumBox, latheSolid, latheX, plateStrokes, type V3} from './vehicle-parts'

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

const FZ = -EBIKE_AXLES.front, RZ = EBIKE_AXLES.rear, R = EBIKE_AXLES.radius, AY = R
/** Handlebar grip centre (right hand; mirror x for the left). */
export const TWO_WHEEL_GRIP = {x: .264, y: 1.128, z: -.262} as const
/** Seat top height shared by both bodies (rider rig sits at the same hip height on either). */
export const TWO_WHEEL_SEAT_TOP = .79

const C = {
  tire: 0x1d1f22, rim: 0xb9c0c6, spoke: 0xa5acb2, hub: 0x8d949a, black: 0x1f2226, trim: 0x26292e, wire: 0x2b2e32,
  leather: 0x222428, chrome: 0xcdd2d8, alloy: 0xbcc2c8, alloyDark: 0x34383e, caliper: 0x5b6067, smoke: 0x1a1d21,
  head: 0xfff1d8, led: 0xebf4ff, tail: 0xc8161d, amber: 0xff8c1a, glass: 0x1b2a34, mirror: 0xa9bfcb,
  // Plates a notch darker than the car plates: matte, no night "sticker glow".
  plateGreen: 0x28995a, plateBlue: 0x1b468c, plateFrame: 0xcfd3d6, plateInk: 0xd9dcdf,
  // Shared e-bike identifiers: neutral warm white / light grey / graphite, no brand colours.
  sharedGuard: 0xece6d8, sharedSign: 0xe2e4e1, sharedLock: 0x3a3f44, sharedLight: 0xdfe6e8,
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
  seal(joint: number) { while (this.owner.length < this.parts.length) this.owner.push(joint) }
}

/** Flat quad facing +z (dir 1) or −z (dir −1). */
function face(k: PartKit, w: number, h: number, x: number, y: number, z: number, dir: number, color: number, cls: VehicleMatClass) {
  const g = new T.PlaneGeometry(w, h)
  if (dir < 0) g.rotateY(Math.PI)
  k.add(g, color, cls, x, y, z)
}

/**
 * Rear plate tilted by `tilt` about X, facing backwards: black metal backing, raised frame, slightly dimmed
 * background (matte TRIM, so it never reads as a self-lit sticker at night) and two rows of stroke glyphs.
 */
function bikePlate(k: PartKit, bg: number, w: number, h: number, y: number, z: number, tilt: number, top: string, bottom: string) {
  const part = (g: T.BufferGeometry, d: number, color: number, cls: VehicleMatClass) => k.add(g.translate(0, 0, d).rotateX(tilt), color, cls, 0, y, z)
  part(new T.BoxGeometry(w + .02, h + .02, .006), -.004, C.black, M.METAL)
  part(new T.BoxGeometry(w, h, .004), 0, C.plateFrame, M.TRIM)
  part(new T.PlaneGeometry(w - .014, h - .014), .0035, bg, M.TRIM)
  const rows: [string, number, number, number][] = [[top, h * .2, h * .25, w * .15], [bottom, h * .34, -h * .14, w * .16]]
  for (const [text, gh, gy, pitch] of rows) {
    for (const s of plateStrokes(text, w * .11, gh, pitch)) part(new T.PlaneGeometry(s.w, s.h).translate(s.x, gy + s.y, 0), .0055, C.plateInk, M.TRIM)
  }
}

/** Spoked or alloy bike wheel centred on its hub, axle along X, visible from both sides. */
function bikeWheel(k: JointKit, style: TwoWheelStyle, rear: boolean, z: number) {
  if (style === 'ebike') {
    // One closed 20-segment section: chamfered rim faces + inner rim band (alloy) and the slim tyre (rubber).
    // Being a closed solid, the far half of the tyre and rim stays visible through the spokes from any angle.
    const rim = [C.rim, M.METAL] as const, tyre = [C.tire, M.RUBBER] as const
    k.push(latheSolid([[.162, -.016], [.184, -.033], [R, 0], [.184, .033], [.162, .016]], [rim, tyre, tyre, rim, rim], 20, 70).translate(0, AY, z))
    const hubR = rear ? .085 : .035
    for (let i = 0; i < 6; i++) {
      const a = i * Math.PI / 3 + (rear ? .2 : 0), side = i % 2 ? 1 : -1
      k.tube(.0045, [side * .016, AY + Math.sin(a) * hubR * .8, z + Math.cos(a) * hubR * .8], [side * .006, AY + Math.sin(a) * .164, z + Math.cos(a) * .164], C.spoke, M.METAL, 3, true)
    }
    if (rear) k.cyl(.085, .085, .075, 8, 0, AY, z, C.hub, M.METAL, 'x')
    else k.cyl(.035, .035, .07, 6, 0, AY, z, C.hub, M.METAL, 'x')
    return
  }
  const hw = .058
  k.add(latheX([[R * .68, -hw], [R * .95, -hw], [R, 0], [R * .95, hw], [R * .68, hw]], 18, 55), C.tire, M.RUBBER, 0, AY, z)
  for (const s of [-1, 1]) {
    k.add(latheX(s > 0 ? [[R * .68, hw], [R * .60, hw + .002]] : [[R * .60, -hw - .002], [R * .68, -hw]], 18, 70), C.alloy, M.METAL, 0, AY, z)
    // Dark wheel barrel face behind the spokes (its side is hidden inside the tyre).
    k.add(new T.CircleGeometry(R * .60, 10).rotateY(s * Math.PI / 2), C.alloyDark, M.TRIM, s * (hw - .01), AY, z)
  }
  for (let i = 0; i < 5; i++) {
    k.add(new T.BoxGeometry(2 * hw - .008, R * .44, .028).translate(0, R * .36, 0).rotateX(i * Math.PI * 2 / 5 + (rear ? .4 : 0)), C.alloy, M.METAL, 0, AY, z)
  }
  k.cyl(R * .16, R * .16, 2 * hw + .004, 6, 0, AY, z, C.chrome, M.METAL, 'x')
  if (!rear) k.add(latheX([[.072, -hw - .008], [.122, -hw - .008]], 12, 70), C.chrome, M.METAL, 0, AY, z)
}

/** Open wire basket: rims, corner posts and a sparse grid of thin bars, lowered below the round lamp. */
function basket(k: JointKit, shared: boolean) {
  const x0 = .152, zf = -.785, zb = -.535, yb = .785, yt = 1.0, ym = (yb + yt) / 2
  const rim = (a: V3, b: V3) => k.tube(.007, a, b, C.wire, M.TRIM, 3, true)
  const bar = (a: V3, b: V3) => k.tube(.0045, a, b, C.wire, M.TRIM, 3, true)
  for (const z of [zf, zb]) rim([-x0, yt, z], [x0, yt, z])
  for (const s of [-1, 1]) rim([s * x0, yt, zf], [s * x0, yt, zb])
  for (const z of [zf, zb]) bar([-x0, yb, z], [x0, yb, z])
  for (const s of [-1, 1]) bar([s * x0, yb, zf], [s * x0, yb, zb])
  bar([0, yb, zf], [0, yb, zb])
  for (const s of [-1, 1]) for (const z of [zf, zb]) rim([s * x0, yb, z], [s * x0, yt, z])
  for (const x of [-.076, 0, .076]) bar([x, yb, zf], [x, yt, zf])
  bar([-x0, ym, zf], [x0, ym, zf])
  for (const s of [-1, 1]) bar([s * x0, ym, zf], [s * x0, ym, zb])
  bar([-x0, ym, zb], [x0, ym, zb])
  // Slim flat strap from the head tube to the basket back wall (no bulky block).
  k.box(.05, .014, .06, 0, .915, -.507, C.black, M.TRIM)
  if (shared) {
    // Shared bikes: light-grey notice plate on the basket front with an original mark: a small graphite
    // square frame and two short bars (no lettering, no brand colour).
    const zs = zf - .0115
    k.box(.16, .08, .006, 0, .90, zf - .008, C.sharedSign, M.TRIM)
    face(k, .026, .026, .048, .90, zs, -1, C.sharedLock, M.TRIM)
    face(k, .014, .014, .048, .90, zs - .0006, -1, C.sharedSign, M.TRIM)
    face(k, .075, .008, -.022, .912, zs, -1, C.sharedLock, M.TRIM)
    face(k, .052, .008, -.034, .889, zs, -1, C.sharedLock, M.TRIM)
  }
}

function ebikeSteering(k: JointKit, shared: boolean) {
  // Thin hydraulic fork: silver stanchions into black sliders, crown, head tube, stem.
  for (const s of [-1, 1]) {
    k.tube(.021, [s * .055, AY, FZ], [s * .055, .46, -.597], C.black, M.TRIM, 5, true)
    k.tube(.017, [s * .055, .44, -.604], [s * .05, .80, -.505], C.chrome, M.METAL, 5, true)
  }
  k.box(.15, .04, .06, 0, .80, -.505, C.black, M.TRIM, -.26)
  k.tube(.026, [0, .78, -.512], [0, 1.02, -.45], 0xffffff, M.PAINT, 6)
  k.tube(.022, [0, 1.02, -.45], [0, 1.10, -.385], C.black, M.TRIM, 6, true)
  // Small painted guard on the front of the head tube.
  k.box(.13, .20, .016, 0, .86, -.52, 0xffffff, M.PAINT, -.26)
  // Bare swept handlebar, rubber grips centred on the rider's hands, levers.
  k.tube(.012, [-.13, 1.10, -.38], [.13, 1.10, -.38], C.chrome, M.METAL, 6, true)
  for (const s of [-1, 1]) {
    k.tube(.012, [s * .13, 1.10, -.38], [s * .205, 1.126, -.272], C.chrome, M.METAL, 6, true)
    k.tube(.017, [s * .205, 1.128, -.271], [s * .322, 1.128, -.255], C.black, M.TRIM, 6)
    k.box(.12, .012, .02, s * .25, 1.142, -.30, C.trim, M.TRIM, 0, s * .15, 0)
    // Thin-stalk round mirrors: graphite shell, mirror glass facing the rider.
    k.tube(.006, [s * .17, 1.105, -.36], [s * .23, 1.36, -.37], C.chrome, M.METAL, 4, true)
    k.cyl(.042, .042, .012, 6, s * .235, 1.39, -.37, C.wire, M.TRIM, 'z', true)
    k.add(new T.CircleGeometry(.042, 6).rotateY(Math.PI), C.wire, M.TRIM, s * .235, 1.39, -.376)
    k.add(new T.CircleGeometry(.038, 6), C.mirror, M.GLASS, s * .235, 1.39, -.3635)
    k.box(.04, .03, .02, s * .16, 1.06, -.47, C.amber, M.LAMP)
  }
  // Retro round headlamp: chrome bezel, polished ring, warm-white glass, bright core.
  // Bezel shell is open at the front (the ring + glass close it) and capped at the back.
  k.cyl(.066, .084, .075, 10, 0, cowlLamp.y, cowlLamp.z + .0125, C.chrome, M.METAL, 'z', true)
  k.add(new T.CircleGeometry(.066, 8), C.chrome, M.METAL, 0, cowlLamp.y, cowlLamp.z + .05)
  k.add(new T.CircleGeometry(.065, 10).rotateY(Math.PI), C.head, M.LAMP, 0, cowlLamp.y, cowlLamp.z - .022)
  k.add(new T.RingGeometry(.063, .0845, 10, 1).rotateY(Math.PI), C.chrome, M.METAL, 0, cowlLamp.y, cowlLamp.z - .025)
  k.add(new T.CircleGeometry(.026, 6).rotateY(Math.PI), C.led, M.LAMP, 0, cowlLamp.y, cowlLamp.z - .0245)
  k.box(.03, .08, .03, 0, 1.05, -.44, C.black, M.TRIM)
  // Small LCD facing the rider
  k.box(.10, .05, .02, 0, 1.13, -.40, C.black, M.TRIM, -.5)
  k.add(new T.PlaneGeometry(.085, .035).translate(0, 0, .011).rotateX(-.5), C.glass, M.GLASS, 0, 1.13, -.40)
  // Rounded front fender on the fork
  k.add(fenderArc(.262, .085, .012, .30, 2.05, 5), 0xffffff, M.PAINT, 0, AY, FZ)
  basket(k, shared)
}

function ebikeBody(k: JointKit, shared: boolean) {
  // Exposed steel tube frame (body colour)
  k.path(.024, [[0, .80, -.50], [0, .50, -.42], [0, .24, -.30], [0, .23, -.06]], 0xffffff, M.PAINT, 4)
  for (const s of [-1, 1]) {
    k.tube(.016, [s * .07, .225, -.32], [s * .07, .225, .10], 0xffffff, M.PAINT, 4, true)
    k.tube(.016, [s * .07, .235, .08], [s * .08, .70, .36], 0xffffff, M.PAINT, 4, true)
    k.tube(.014, [s * .08, .70, .36], [s * .08, .72, .81], 0xffffff, M.PAINT, 4, true)
    k.tube(.016, [s * .065, .235, .10], [s * .065, AY, RZ], 0xffffff, M.PAINT, 4, true)
    // Twin rear shocks: chrome rod standing on the chain stay into a black body bolted under the rack rail.
    k.tube(.011, [s * .07, .252, .585], [s * .08, .47, .52], C.chrome, M.METAL, 4, true)
    k.tube(.019, [s * .08, .46, .523], [s * .085, .705, .45], C.black, M.TRIM, 6, true)
    k.box(.04, .03, .02, s * .09, .67, .82, C.amber, M.LAMP)
  }
  // Low flat footboard (rubber-mat top at y = 0.236 matching rider shoe soles, clearance 0.20 m >= 0.15 m).
  k.box(.29, .034, .34, 0, .218, -.17, 0xffffff, M.PAINT)
  k.add(new T.PlaneGeometry(.27, .30).rotateX(-Math.PI / 2), C.trim, M.TRIM, 0, .236, -.17)
  // Upright battery pack under the seat
  k.box(.15, .30, .20, 0, .50, .22, 0xffffff, M.PAINT)
  k.box(.152, .04, .202, 0, .60, .22, C.black, M.TRIM)
  // Short single seat
  k.add(chamferBox(.24, .075, .38, .025), C.leather, M.TRIM, 0, TWO_WHEEL_SEAT_TOP - .0375, .24)
  k.box(.18, .05, .30, 0, .69, .24, C.black, M.TRIM)
  // Rear fender, short compact rack, tail lamp tucked under its end, small green plate on a black backing.
  k.add(fenderArc(.262, .085, .012, 1.35, 2.75, 4), 0xffffff, M.PAINT, 0, AY, RZ)
  k.box(.16, .012, .22, 0, .728, .70, C.black, M.TRIM)
  k.box(.11, .084, .04, 0, .682, .80, C.black, M.TRIM)
  k.box(.09, .04, .03, 0, .67, .817, C.tail, M.LAMP)
  k.box(.03, .10, .02, 0, .60, .815, C.black, M.TRIM)
  bikePlate(k, C.plateGreen, .15, .10, .55, .829, -.2, '桂C', '3171')
  // Slim rounded chain case on the right: an elliptic tapered shell from the chainring back to just in
  // front of the rear motor hub (it never covers the hub). Crank arms on one line through the bottom
  // bracket (left arm points forward-down, well clear of the side stand at z = 0.14), flat pedals.
  const bb: V3 = [0, .27, .08]
  k.cyl(.014, .014, .26, 6, 0, bb[1], bb[2], C.hub, M.METAL, 'x', true)
  k.add(new T.CylinderGeometry(.042, .055, .51, 8).rotateX(Math.PI / 2).rotateX(.068).scale(.28, 1, 1), 0xffffff, M.PAINT, .098, .2525, .275)
  k.box(.014, .022, .15, .122, .305, .14, C.alloyDark, M.METAL, -.528)
  k.box(.014, .022, .15, -.095, .235, .02, C.alloyDark, M.METAL, -.528)
  k.box(.09, .022, .06, .175, .34, .20, C.black, M.TRIM)
  k.box(.09, .022, .06, -.15, .20, -.04, C.black, M.TRIM)
  if (shared) {
    // Shared bikes: warm-white guard over the lower down tube, graphite smart-lock module on the rack.
    k.box(.065, .24, .05, 0, .415, -.36, C.sharedGuard, M.TRIM, -.615)
    k.box(.14, .07, .09, 0, .77, .70, C.sharedLock, M.TRIM)
    face(k, .06, .018, 0, .785, .7455, 1, C.sharedLight, M.LAMP)
  }
}

/** Front shield: lofted outer skin (paint) and matte-black inner knee guard meeting at the edges. */
function shield(k: JointKit) {
  const rows = SHIELD_ROWS
  const inner = (row: typeof rows[number], u: number): V3 => {const o = shieldOuter(row, u); return [o[0] * .96, o[1], o[2] + row[3] * (1 - u * u)]}
  const us = SHIELD_US, paint = new TriSoup(), black = new TriSoup()
  for (let r = 0; r < rows.length - 1; r++) for (let i = 0; i < us.length - 1; i++) {
    const um = (us[i] + us[i + 1]) / 2
    paint.quad(shieldOuter(rows[r], us[i]), shieldOuter(rows[r], us[i + 1]), shieldOuter(rows[r + 1], us[i + 1]), shieldOuter(rows[r + 1], us[i]), [um * .6, .1, -1], 0xffffff, M.PAINT)
    black.quad(inner(rows[r], us[i]), inner(rows[r], us[i + 1]), inner(rows[r + 1], us[i + 1]), inner(rows[r + 1], us[i]), [um * .3, 0, 1], C.trim, M.TRIM)
  }
  const top = rows[rows.length - 1], bottom = rows[0]
  for (let i = 0; i < us.length - 1; i++) {
    paint.quad(shieldOuter(top, us[i]), shieldOuter(top, us[i + 1]), inner(top, us[i + 1]), inner(top, us[i]), [0, 1, 0], 0xffffff, M.PAINT)
    black.quad(shieldOuter(bottom, us[i]), shieldOuter(bottom, us[i + 1]), inner(bottom, us[i + 1]), inner(bottom, us[i]), [0, -1, 0], C.trim, M.TRIM)
  }
  k.push(paint.build(48))
  k.push(black.build(48))
  // Headlamp recessed into the shield's lower-middle curve: smoked housing band, twin flat LED lenses,
  // DRL brow; amber turn lamps in the upper outer corners. Every patch lies on the faceted skin.
  const L = SHIELD_LAMP
  k.add(shieldPatch(L.housing.y0, L.housing.y1, -L.housing.u, L.housing.u, .004), C.smoke, M.TRIM)
  for (const g of shieldPair(L.lens.y0, L.lens.y1, L.lens.u0, L.lens.u1, .007)) k.add(g, C.led, M.LAMP)
  for (const g of shieldPair(L.brow.y0, L.brow.y1, L.brow.u0, L.brow.u1, .007)) k.add(g, C.led, M.LAMP)
  for (const g of shieldPair(L.turn.y0, L.turn.y1, L.turn.u0, L.turn.u1, .003)) k.add(g, C.amber, M.LAMP)
}

/** Closed loft along z (painted sides, black underside) from rings of (z, yBot, yTop, half width). */
function loft(k: JointKit, secs: readonly (readonly [number, number, number, number])[], side: (b: number, t: number, w: number) => [number, number][], color: number, cls: VehicleMatClass, bottomColor: number, bottomCls: VehicleMatClass, crease: number) {
  const rings = secs.map(([z, b, t, w]) => {
    const s = side(b, t, w)
    return [...s.map(([x, y]) => [x, y, z] as V3), ...s.slice().reverse().map(([x, y]) => [-x, y, z] as V3)]
  })
  const m = rings[0].length, main = new TriSoup(), under = new TriSoup()
  for (let i = 0; i < rings.length - 1; i++) {
    const yc = (secs[i][1] + secs[i][2]) / 2
    for (let q = 0; q < m; q++) {
      const a = rings[i][q], b = rings[i][(q + 1) % m], c = rings[i + 1][(q + 1) % m], d = rings[i + 1][q]
      const bottom = q === m - 1
      const out: V3 = bottom ? [0, -1, 0] : q === m / 2 - 1 ? [0, 1, 0] : [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2 - yc, 0]
      ;(bottom ? under : main).quad(a, b, c, d, out, bottom ? bottomColor : color, bottom ? bottomCls : cls)
    }
  }
  for (const [ri, dir] of [[0, -1], [rings.length - 1, 1]] as const) {
    const r = rings[ri], s = secs[ri], centre: V3 = [0, (s[1] + s[2]) / 2, s[0]]
    for (let q = 0; q < m; q++) {
      const a = r[q], b = r[(q + 1) % m], cross = (a[0] - centre[0]) * (b[1] - centre[1]) - (a[1] - centre[1]) * (b[0] - centre[0])
      if (cross * dir >= 0) main.tri(centre, a, b, color, cls)
      else main.tri(centre, b, a, color, cls)
    }
  }
  k.push(main.build(crease))
  k.push(under.build(crease))
}

/** Seat bucket and fat tail: its front wall leans back from the footboard into the seat line. */
function tailShell(k: JointKit) {
  loft(k, [
    // z, yBot, yTop, half width
    [-.06, .23, .58, .17], [.06, .228, .66, .20], [.24, .28, .71, .23], [.46, .40, .72, .245], [.66, .48, .725, .235], [.84, .52, .72, .20], [.96, .56, .69, .14],
  ], (b, t, w) => [[w * .75, b], [w, b + (t - b) * .28], [w, b + (t - b) * .6], [w * .96, t - (t - b) * .15], [w * .62, t]], 0xffffff, M.PAINT, C.black, M.TRIM, 40)
}

/** One-piece two-up seat lofted along the bucket rim; its underside tucks just inside the bucket top. */
function seat(k: JointKit) {
  loft(k, [
    [-.05, .575, .70, .13], [.08, .645, .78, .17], [.26, .69, .79, .19], [.46, .705, .795, .20], [.64, .713, .802, .19], [.80, .708, .79, .155],
  ], (b, t, w) => [[w * .86, b], [w, b + (t - b) * .5], [w * .86, t - .018], [w * .45, t]], C.leather, M.TRIM, C.leather, M.TRIM, 50)
}

function emotoSteering(k: JointKit) {
  // Thick fork with dust boots
  for (const s of [-1, 1]) {
    k.tube(.03, [s * .075, AY, FZ], [s * .075, .42, -.60], C.alloyDark, M.TRIM, 6, true)
    k.tube(.034, [s * .075, .40, -.606], [s * .075, .52, -.573], C.black, M.TRIM, 6, true)
    k.tube(.026, [s * .075, .50, -.578], [s * .07, .80, -.50], C.chrome, M.METAL, 6, true)
  }
  // Graphite caliper hugging the left disc edge.
  k.box(.04, .09, .05, -.075, .30, -.73, C.caliper, M.METAL, .8)
  // Handlebar cowl (no lamps: the headlamp lives in the shield). There is no separate neck tube: the shield's
  // top row rises into the cowl's underside and closes the gap between them (scooter-shield.ts).
  k.add(frustumBox(.40, .22, .30, .16, .10), 0xffffff, M.PAINT, 0, 1.065, -.37)
  for (const s of [-1, 1]) {
    k.tube(.012, [s * .16, 1.115, -.30], [s * .21, 1.128, -.271], C.chrome, M.METAL, 6, true)
    k.tube(.018, [s * .205, 1.128, -.271], [s * .322, 1.128, -.255], C.black, M.TRIM, 6)
    k.box(.12, .012, .02, s * .25, 1.142, -.30, C.trim, M.TRIM, 0, s * .15, 0)
    // Wide sport mirrors: rounded oval shell, mirror glass facing the rider.
    k.tube(.008, [s * .15, 1.16, -.38], [s * .26, 1.33, -.40], C.black, M.TRIM, 4, true)
    const oval = (g: T.BufferGeometry) => g.scale(1.9, .8, 1).rotateY(s * .2)
    k.add(oval(new T.CylinderGeometry(.04, .04, .025, 6, 1, true).rotateX(Math.PI / 2)), C.black, M.TRIM, s * .28, 1.35, -.40)
    k.add(oval(new T.CircleGeometry(.04, 6).rotateY(Math.PI).translate(0, 0, -.0125)), C.black, M.TRIM, s * .28, 1.35, -.40)
    k.add(oval(new T.CircleGeometry(.036, 6).translate(0, 0, .0135)), C.mirror, M.GLASS, s * .28, 1.35, -.40)
  }
  // Slim floating dash with a lit screen
  k.box(.03, .06, .02, 0, 1.18, -.36, C.black, M.TRIM)
  k.box(.22, .085, .012, 0, 1.225, -.36, C.black, M.TRIM, -.55)
  k.add(new T.PlaneGeometry(.19, .062).translate(0, 0, .0065).rotateX(-.55), C.glass, M.GLASS, 0, 1.225, -.36)
  k.add(new T.PlaneGeometry(.15, .008).translate(0, .022, .0075).rotateX(-.55), C.led, M.LAMP, 0, 1.225, -.36)
  // Wide front fender hugging the tyre
  k.add(fenderArc(.255, .135, .018, .25, 1.6, 6), 0xffffff, M.PAINT, 0, AY, FZ)
}

function emotoBody(k: JointKit, grabRail: boolean) {
  shield(k)
  // Low wide flat footboard: rubber-mat top at y = 0.236 so the rider's shoes stand on it, front edge tucked
  // inside the leg shield; under it a slim under-guard with chamfered sides tapering in to its 0.16 m edge.
  k.add(chamferBox(.40, .05, .46, .02), 0xffffff, M.PAINT, 0, .211, -.115)
  k.add(new T.PlaneGeometry(.36, .42).rotateX(-Math.PI / 2), C.trim, M.TRIM, 0, .2365, -.115)
  k.add(frustumBox(.26, .36, .38, .42, .031), C.trim, M.TRIM, 0, .16, -.115)
  tailShell(k)
  seat(k)
  if (grabRail) {
    // Silver U grab rail
    const rail: V3[] = [[-.17, .77, .60], [-.17, .80, .90], [.17, .80, .90], [.17, .77, .60]]
    for (let i = 0; i < rail.length - 1; i++) k.tube(.014, rail[i], rail[i + 1], C.chrome, M.METAL, 5, true)
  }
  for (const s of [-1, 1]) {
    k.box(.10, .02, .05, s * .215, .375, .34, C.alloy, M.METAL)
    // Rear shocks standing on the swing-arm tops (no rod through the arm).
    k.tube(.02, [s * .09, .293, .58], [s * .10, .56, .42], C.chrome, M.METAL, 6, true)
  }
  // Tail lamps flush in the tail cap: smoked surround, ruby LED band, amber turn lamps.
  face(k, .19, .05, 0, .645, .9615, 1, C.smoke, M.TRIM)
  face(k, .17, .026, 0, .648, .9635, 1, C.tail, M.LAMP)
  for (const s of [-1, 1]) face(k, .04, .02, s * .06, .595, .9625, 1, C.amber, M.LAMP)
  // Thick rear hugger + big motorcycle plate
  k.add(fenderArc(.27, .13, .02, 1.7, 2.6, 4), C.black, M.TRIM, 0, AY, RZ)
  k.box(.06, .10, .03, 0, .52, .88, C.black, M.TRIM)
  bikePlate(k, C.plateBlue, .22, .14, .46, .903, .25, '桂C', '18371')
  // Swing arm: tapered alloy motor arm on the left (top rounded off toward the axle), slim arm on the right.
  k.add(frustumBox(.048, .48, .036, .40, .07, .02), C.alloy, M.METAL, -.09, .215, .38)
  k.box(.026, .056, .48, .09, .257, .38, C.black, M.TRIM)
}

function farModel(style: TwoWheelStyle, grabRail: boolean): JointKit {
  const k = new JointKit(), w = style === 'ebike' ? .07 : .116
  for (const z of [FZ, RZ]) k.cyl(R, R, w, 10, 0, AY, z, C.tire, M.RUBBER, 'x')
  for (const s of [-1, 1]) k.tube(style === 'ebike' ? .018 : .03, [s * .06, AY, FZ], [s * .05, .80, -.50], style === 'ebike' ? C.chrome : C.black, M.METAL, 4, true)
  k.box(.56, .025, .025, 0, 1.128, -.27, C.black, M.TRIM)
  if (style === 'ebike') {
    k.tube(.026, [0, .80, -.50], [0, .30, -.08], 0xffffff, M.PAINT, 4, true)
    k.tube(.022, [0, .29, .08], [0, .70, .36], 0xffffff, M.PAINT, 4, true)
    k.box(.29, .04, .34, 0, .335, -.17, 0xffffff, M.PAINT)
    k.box(.15, .30, .20, 0, .50, .22, 0xffffff, M.PAINT)
    k.box(.24, .075, .38, 0, TWO_WHEEL_SEAT_TOP - .0375, .24, C.leather, M.TRIM)
    k.box(.16, .03, .24, 0, .725, .70, C.black, M.TRIM)
    k.box(.30, .21, .24, 0, .89, -.66, C.wire, M.TRIM)
    k.box(.14, .12, .06, 0, cowlLamp.y, cowlLamp.z, C.head, M.LAMP)
    k.box(.09, .03, .30, 0, .49, FZ, 0xffffff, M.PAINT)
    k.box(.09, .03, .30, 0, .49, RZ + .08, 0xffffff, M.PAINT)
    k.box(.09, .04, .03, 0, .67, .817, C.tail, M.LAMP)
  } else {
    k.add(frustumBox(.30, .14, .44, .14, .74, -.06), 0xffffff, M.PAINT, 0, .30, -.53)
    k.box(.40, .05, .46, 0, .211, -.115, 0xffffff, M.PAINT)
    k.box(.46, .30, .90, 0, .58, .51, 0xffffff, M.PAINT)
    k.box(.32, .08, .80, 0, TWO_WHEEL_SEAT_TOP - .04, .37, C.leather, M.TRIM)
    k.box(.40, .10, .20, 0, 1.115, -.37, 0xffffff, M.PAINT)
    if (grabRail) k.box(.34, .03, .30, 0, .80, .75, C.chrome, M.METAL)
    k.box(.24, .06, .03, 0, .705, -.645, C.led, M.LAMP)
    k.box(.20, .03, .03, 0, .65, .97, C.tail, M.LAMP)
    k.box(.14, .03, .30, 0, .50, FZ, 0xffffff, M.PAINT)
    k.box(.13, .03, .24, 0, .48, RZ + .12, C.black, M.TRIM)
    k.box(.22, .14, .01, 0, .46, .90, C.plateBlue, M.TRIM)
  }
  k.seal(3)
  return k
}

function nearModel(style: TwoWheelStyle, shared: boolean, grabRail: boolean): JointKit {
  const k = new JointKit()
  bikeWheel(k, style, false, FZ); k.seal(0)
  bikeWheel(k, style, true, RZ); k.seal(1)
  if (style === 'ebike') ebikeSteering(k, shared); else emotoSteering(k)
  k.seal(2)
  if (style === 'ebike') ebikeBody(k, shared); else emotoBody(k, grabRail)
  k.seal(3)
  return k
}

const isPaint = (g: T.BufferGeometry) => Math.round((g.attributes.aMat as T.BufferAttribute).getX(0)) === M.PAINT

function emptyPart() {
  const g = new T.BufferGeometry()
  for (const [name, size] of [['position', 3], ['normal', 3], ['color', 3], ['aMat', 1]] as const) g.setAttribute(name, new T.BufferAttribute(new Float32Array(0), size))
  return g
}

/**
 * Two-wheeler geometry in vehicle space (nose −Z, tyres on y = 0, wheels at z = −0.660 / +0.620, radius 0.228),
 * attributes position / normal / color / aMat. Near: ebike ~1580 tris (shared ~1630), emoto ~1640 tris;
 * far: < 300 tris.
 */
export function buildTwoWheelGeometry(style: TwoWheelStyle, options: TwoWheelBuildOptions): T.BufferGeometry {
  const shared = style === 'ebike' && !!options.shared, grabRail = options.grabRail ?? true
  const k = options.far ? farModel(style, grabRail) : nearModel(style, shared, grabRail)
  const keep: T.BufferGeometry[] = []
  k.parts.forEach((g, i) => {
    const ok = (options.far || options.joint === undefined || k.owner[i] === options.joint) && (options.painted === undefined || options.painted === isPaint(g))
    if (ok) keep.push(g); else g.dispose()
  })
  k.parts = []
  if (options.paint !== 0xffffff) {
    const tint = new T.Color(options.paint)
    for (const g of keep) if (isPaint(g)) {
      const c = g.attributes.color as T.BufferAttribute
      for (let i = 0; i < c.count; i++) c.setXYZ(i, c.getX(i) * tint.r, c.getY(i) * tint.g, c.getZ(i) * tint.b)
    }
  }
  if (!keep.length) return emptyPart()
  const merged = mergeGeometries(keep, false)
  for (const g of keep) g.dispose()
  if (!merged) throw new Error('two-wheeler merge failed')
  merged.computeBoundingBox(); merged.computeBoundingSphere()
  return merged
}

/** Body style a parked / personal e-bike shows: shared bikes are always the national-standard e-bike. */
export function ebikeBodyStyleFor(paint: number, shared = false, modelId?: string): TwoWheelStyle {
  if (shared) return 'ebike'
  if (modelId) return modelId === 'lijiang_light' ? 'ebike' : 'emoto'
  return (((paint % 4) + 4) % 4) >= 2 ? 'emoto' : 'ebike'
}

/** Material class helper for ebike-mounts accessories merged into static or traffic meshes. */
export function accessoryClass(joint: 'front' | 'body' | 'glow', color: number, lampColors: readonly number[]): VehicleMatClass {
  if (joint === 'glow' || color === 0xfff3d4 || lampColors.includes(color)) return M.LAMP
  if (color === 0xc2e0ec || color === 0x16202a) return M.GLASS
  if (color === 0xb6bec4 || color === 0xe3b23c) return M.METAL
  return M.TRIM
}
