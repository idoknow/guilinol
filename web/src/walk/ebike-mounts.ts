import * as T from 'three'
import {SHIELD_PROFILES, shieldPair, shieldPatch, shieldPlace, shieldPoint} from './scooter-shield'
import {TWO_WHEEL_CATALOG, type TwoWheelModelId, type TwoWheelStyle} from './two-wheel-catalog'
import type {StaticBikeVisualOptions} from './vehicle-model'
import {type ModEmit, type ModJoint, modParts} from './ebike-mods'
import {chamferBox, type V3} from './vehicle-parts'

// IDOK-1042 两轮车改装件挂点（车身坐标，车头朝 −Z），按车型分流，挂点数据来自 two-wheel-catalog.ts 的 fit：
// - 国标车 `ebike`：强光灯是复古圆灯两侧的小射灯，天使眼贴圆灯镀铬圈，风挡低装、紧贴圆灯前上方；
//   尾箱 / 外卖箱压在后货架上并后移，尾翼锚定在货架尾端。
// - 踏板电摩 `emoto`（10 款）：强光灯是前护板下部的一对射灯（按车型护板轮廓取点）；天使眼在内嵌灯带车型上是
//   贴灯腔外缘的发光灯框，在圆灯 / 椭圆灯 / 光环灯车型上是贴灯前沿的光圈（都在车身关节，不随车把转）；
//   风挡下缘抬高前移、离开把头壳和仪表，自带风挡的车型（外卖、巡航）不再加装；尾箱按车型落在坐垫后端或货架上，
//   自带外卖箱 / 一体尾箱的车型不再加装；装了尾箱或尾翼时由调用方隐藏原厂扶手（buildTwoWheelGeometry 的 grabRail）。
// - 金色避震下端落在平叉 / 后下叉上表面的固定座上（所有电摩共用同一减震线）；底盘灯条贴踏板外侧下沿。
// 风挡几何是 12 × 6 网格的复合曲面实体：前后两层沿局部法线各外推 2 mm（总厚 4 mm）、四边封口、法线平滑，
// 不会出现零厚度双面的深度闪烁；发射时 alpha < 1，调用方按半透明玻璃单独渲染。
// 螺旋弹簧（springGeometry）、贴倒角的八边形箱腰带（belt）和风挡曲面（screen）也供 two-wheel-models.ts 车身复用。

export const cowlLamp = {y: 1.106, z: -0.448}
export const steeringZ = -0.43

type Mount = ModJoint
type Emit = ModEmit
/** Windscreen: bottom centre (yb, zb), lean from vertical, horizontal wrap radius, curl (rad) over the height. */
export type Screen = {w: number; h: number; yb: number; zb: number; lean: number; radius: number; curl: number}

const yAxis = new T.Vector3(0, 1, 0)
const along = new T.Vector3()
const turn = new T.Quaternion()

/** Cylinder from a to b (radius r). */
function rod(r: number, a: V3, b: V3, segs = 6) {
  const d = along.set(b[0] - a[0], b[1] - a[1], b[2] - a[2])
  const g = new T.CylinderGeometry(r, r, d.length(), segs, 1)
  g.applyQuaternion(turn.setFromUnitVectors(yAxis, d.normalize()))
  return g.translate((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2)
}

/** Point on the compound-curved screen: wraps round the bars, bends back toward the top, lower edge smiles. */
export function screenPoint(s: Screen, x: number, v: number): V3 {
  const sag = s.radius - Math.sqrt(s.radius * s.radius - x * x)
  const k = s.curl / s.h
  const a = s.lean + k * v
  const dy = k > 1e-6 ? (Math.sin(a) - Math.sin(s.lean)) / k : v * Math.cos(s.lean)
  const dz = k > 1e-6 ? (Math.cos(s.lean) - Math.cos(a)) / k : v * Math.sin(s.lean)
  return [x, s.yb + 0.35 * x * x + dy, s.zb + sag + dz]
}

/** Built-in windscreens for models that ship with one (rendered transparently in walk/ride, opaque fallback in traffic). */
export const STOCK_SCREENS: Partial<Record<TwoWheelModelId, Screen>> = {
  emoto_delivery: {w: 0.32, h: 0.2, yb: 1.168, zb: -0.505, lean: 0.32, radius: 0.5, curl: 0.2},
  emoto_cruiser: {w: 0.42, h: 0.258, yb: 1.17, zb: -0.51, lean: 0.36, radius: 0.56, curl: 0.22},
}

/** Returns the curved solid windscreen mesh for a model that ships with one, or null. */
export function stockWindscreen(modelId?: TwoWheelModelId): T.BufferGeometry | null {
  const s = modelId ? STOCK_SCREENS[modelId] : undefined
  return s ? screen(s) : null
}

/**
 * Solid curved windscreen 4 mm thick (the upper edge narrows into a visor): a 12 × 6 grid on the mid surface, the
 * front and back skins pushed ±2 mm along the local surface normal (never coplanar, no depth fighting) and all
 * four rims closed. Each skin shares its grid nodes, so its normals are smooth; the rims are flat strips.
 */
export function screen(s: Screen) {
  const [NX, NY, half] = [12, 6, 0.002]
  const P = (x: number, v: number) => new T.Vector3(...screenPoint(s, x * (1 - (0.14 * v) / s.h), v))
  const pos: number[] = []
  const idx: number[] = []
  const skin: [T.Vector3, T.Vector3][] = []
  for (let j = 0; j <= NY; j++)
    for (let i = 0; i <= NX; i++) {
      const [x, v, e] = [-s.w / 2 + (s.w * i) / NX, (s.h * j) / NY, 1e-4]
      const tx = P(x + e, v).sub(P(x - e, v))
      const n = P(x, v + e)
        .sub(P(x, v - e))
        .cross(tx)
        .normalize()
      const p = P(x, v)
      skin.push([p.clone().addScaledVector(n, half), p.addScaledVector(n, -half)])
    }
  for (const side of [0, 1]) for (const q of skin) pos.push(...q[side].toArray())
  const at = (i: number, j: number) => j * (NX + 1) + i
  const back = skin.length
  for (let j = 0; j < NY; j++)
    for (let i = 0; i < NX; i++) {
      const [a, b, c, d] = [at(i, j), at(i + 1, j), at(i + 1, j + 1), at(i, j + 1)]
      idx.push(a, c, b, a, d, c, back + a, back + b, back + c, back + a, back + c, back + d)
    }
  // Rims: walk the outline counter-clockwise (bottom, right, top, left); every strip faces outward.
  const loop: number[] = []
  for (let i = 0; i < NX; i++) loop.push(at(i, 0))
  for (let j = 0; j < NY; j++) loop.push(at(NX, j))
  for (let i = NX; i > 0; i--) loop.push(at(i, NY))
  for (let j = NY; j > 0; j--) loop.push(at(0, j))
  loop.forEach((p, k) => {
    const q = loop[(k + 1) % loop.length]
    const o = pos.length / 3
    pos.push(...skin[p][0].toArray(), ...skin[q][0].toArray(), ...skin[q][1].toArray(), ...skin[p][1].toArray())
    idx.push(o, o + 1, o + 2, o, o + 2, o + 3)
  })
  const g = new T.BufferGeometry()
  g.setAttribute('position', new T.Float32BufferAttribute(pos, 3))
  g.setIndex(idx)
  g.computeVertexNormals()
  const flat = g.toNonIndexed()
  g.dispose()
  return flat
}

/**
 * Helical coil spring round the a→b axis between fractions t0..t1: `turns` full turns of radius r, wire radius
 * `w`, `per` straight runs per turn (reads as a real coil from every side at a fraction of a torus stack).
 */
export function springGeometry(a: V3, b: V3, t0: number, t1: number, r: number, w: number, turns: number, per = 6) {
  const d = new T.Vector3(b[0] - a[0], b[1] - a[1], b[2] - a[2])
  const len = d.length()
  const pts: T.Vector3[] = []
  for (let i = 0; i <= turns * 12; i++) {
    const t = i / (turns * 12)
    const ang = t * turns * 2 * Math.PI
    pts.push(new T.Vector3(Math.cos(ang) * r, (t0 + (t1 - t0) * t) * len, Math.sin(ang) * r))
  }
  const coil = new T.TubeGeometry(new T.CatmullRomCurve3(pts), Math.round(turns * per), w, 3, false)
  coil.applyQuaternion(turn.setFromUnitVectors(yAxis, d.normalize()))
  return coil.translate(a[0], a[1], a[2])
}

/**
 * Octagonal belt hugging a chamferBox(w, ·, d, c) round its sides, `e` metres proud: lid seams and trim bands
 * follow the box's chamfered vertical corners instead of poking out past them as square strips.
 */
export function belt(w: number, d: number, c: number, h: number, e = 0.003) {
  const x = w / 2 + e
  const z = d / 2 + e
  const k = c - 0.4 * e
  const ring = [x, k - z, x, z - k, x - k, z, k - x, z, -x, z - k, -x, k - z, k - x, -z, x - k, -z]
  const pts: T.Vector2[] = []
  for (let i = 0; i < ring.length; i += 2) pts.push(new T.Vector2(ring[i], ring[i + 1]))
  const g = new T.ExtrudeGeometry(new T.Shape(pts), {depth: h, bevelEnabled: false})
  return g.rotateX(Math.PI / 2).translate(0, h / 2, 0)
}

/** Coil-over shock along a→b: gold body on the upper half, helical spring on the lower part, mounting eyes. */
function coilShock(emit: Emit, a: V3, b: V3, body: number, spring: number, gold: number, dark: number) {
  const d: V3 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]]
  const at = (t: number): V3 => [a[0] + d[0] * t, a[1] + d[1] * t, a[2] + d[2] * t]
  emit('body', rod(body, at(0.46), at(0.97), 8), gold, 1)
  emit('body', springGeometry(a, b, 0.08, 0.62, spring, 0.0045, 6), gold, 1)
  for (const t of [0.02, 0.99]) {
    emit('body', new T.CylinderGeometry(0.014, 0.014, 0.032, 6).rotateZ(Math.PI / 2).translate(...at(t)), dark, 1)
  }
}

export function accessories(
  cfg: StaticBikeVisualOptions,
  paint: number,
  emit: Emit,
  style: TwoWheelStyle = cfg.bodyStyle ?? 'ebike',
  modelId?: TwoWheelModelId,
) {
  const entry = TWO_WHEEL_CATALOG[modelId ?? (style === 'emoto' ? 'emoto_commuter' : 'ebike_std')]
  const emoto = entry.base === 'emoto'
  const fit = entry.fit
  const p = SHIELD_PROFILES[entry.shield ?? 'wide']
  const box = (joint: Mount, color: number, size: V3, at: V3, tilt = 0) =>
    emit(joint, new T.BoxGeometry(...size).rotateX(tilt).translate(...at), color, 1)
  const dark = 0x2b2e32
  const metal = 0xb6bec4
  const lens = 0xfff3d4
  const hasTopbox = !!cfg.topbox && cfg.topbox !== 'none' && (!emoto || fit.box !== null)

  if (cfg.headlightTier) {
    const big = cfg.headlightTier === 2
    const w = big ? 0.08 : 0.065
    const h = big ? 0.055 : 0.045
    const glass = () => new T.PlaneGeometry(w * 0.78, h * 0.7).rotateY(Math.PI)
    for (const side of [-1, 1]) {
      if (emoto) {
        // A pair of spot pods set into the lower shield, below the headlamp (body-fixed).
        const c = shieldPoint(fit.spot[0], side * fit.spot[1], 0.025, p)
        box('body', dark, [w, h, 0.04], c)
        emit('body', glass().translate(c[0], c[1], c[2] - 0.0215), lens, 1)
      } else {
        // Spot pods clamped to both sides of the round lamp bezel.
        const c: V3 = [side * (0.09 + w / 2), cowlLamp.y + 0.024, cowlLamp.z - 0.005]
        box('front', dark, [w, h, 0.05], c)
        box('front', dark, [0.014, 0.02, 0.02], [side * 0.088, c[1], c[2]])
        emit('front', glass().translate(c[0], c[1], c[2] - 0.0265), lens, 1)
      }
    }
  }
  if (cfg.angelEye) {
    const glow = cfg.angelEyeColor ?? 0x6ce8ff
    const halo = p.halo
    if (emoto && halo) {
      // Halo ring just in front of the round / oval / ring lamp, turned to the shield normal.
      const ring = new T.TorusGeometry(halo.r + 0.016, 0.006, 6, 24).scale(halo.sx, 1, 1)
      emit('body', shieldPlace(ring, halo.y, 0, halo.proud + 0.004, p), glow, 1)
    } else if (emoto) {
      // Sport light frame hugging the recessed shield lamp: brow, underline and two short ends.
      const H = p.lamp.housing
      const u = H.u + 0.04
      emit('body', shieldPatch(H.y1 + 0.002, H.y1 + 0.013, -u, u, 0.009, p), glow, 1)
      emit('body', shieldPatch(H.y0 - 0.011, H.y0 - 0.002, -u, u, 0.009, p), glow, 1)
      for (const g of shieldPair(H.y0 - 0.011, H.y1 + 0.013, H.u + 0.006, u, 0.009, p)) emit('body', g, glow, 1)
    } else {
      // Halo ring sitting on the round lamp's chrome bezel ring.
      emit('front', new T.TorusGeometry(0.071, 0.006, 6, 24).translate(0, cowlLamp.y, cowlLamp.z - 0.031), glow, 1)
    }
  }
  const stockScr = emoto && fit.screen ? STOCK_SCREENS[entry.id] : undefined
  if (stockScr) emit('front', screen(stockScr), 0xd4eef8, 0.34)
  if (cfg.windshield && cfg.windshield !== 'none' && !(emoto && fit.screen)) {
    const clear = cfg.windshield === 'clear'
    const h = clear ? 0.34 : 0.25
    // ebike: low, just in front of and above the round lamp (clear of its bezel, halo ring and spot pods);
    // emoto: lower edge lifted and moved forward off the cowl, well clear of the floating dash.
    const s: Screen = emoto
      ? {w: 0.38, h, yb: 1.195, zb: -0.49, lean: 0.27, radius: 0.58, curl: 0.35}
      : {w: 0.32, h, yb: 1.135, zb: -0.505, lean: 0.3, radius: 0.58, curl: 0.35}
    emit('front', screen(s), clear ? 0xc2e0ec : 0x16202a, clear ? 0.36 : 0.62)
    for (const side of [-1, 1]) {
      const top = screenPoint(s, side * (s.w / 2 - 0.035) * (1 - 0.14 * 0.32), h * 0.32)
      const foot: V3 = emoto ? [side * 0.12, 1.166, -0.4] : [side * 0.11, 1.104, -0.385]
      emit('front', rod(0.006, foot, [top[0], top[1], top[2] + 0.008], 5), dark, 1)
    }
  }
  if (hasTopbox) {
    const delivery = cfg.topbox === 'delivery'
    const w = delivery ? 0.42 : emoto ? 0.36 : 0.3
    const h = delivery ? 0.39 : emoto ? 0.26 : 0.23
    const d = delivery ? 0.36 : emoto ? 0.32 : 0.28
    // ebike: on the rear rack, clear of the seat and tail lamp; emoto: per-body seat tail / rack position.
    const [yb, zc] = emoto && fit.box ? fit.box : [0.745, delivery ? 0.77 : 0.76]
    box('body', dark, [w * 0.8, 0.014, d * 0.8], [0, yb - 0.007, zc])
    if (emoto) for (const side of [-1, 1]) box('body', dark, [0.025, 0.11, 0.06], [side * 0.1, yb - 0.065, zc + 0.02])
    emit('body', chamferBox(w, h, d, 0.025).translate(0, yb + h / 2, zc), delivery ? 0xd99b2a : dark, 1)
    // Lid seam and lid band follow the chamfered corners (never square strips poking out past them).
    emit('body', belt(w, d, 0.025, 0.008).translate(0, yb + h * 0.72, zc), 0x15171a, 1)
    emit('body', belt(w, d, 0.025, 0.016, 0.004).translate(0, yb + h - 0.036, zc), delivery ? dark : paint, 1)
    box('body', metal, [0.05, 0.03, 0.012], [0, yb + h * 0.6, zc + d / 2 + 0.006])
    box('body', 0xc83a22, [w * 0.55, 0.022, 0.004], [0, yb + h * 0.38, zc + d / 2 + 0.002])
  }
  if (cfg.tailWing && !hasTopbox) {
    // Small wing on two struts with end plates, on the rack end (ebike) or the body's tail / box top (emoto).
    const [y, z] = emoto ? fit.wing : [0.815, 0.87]
    const span = emoto ? 0.46 : 0.4
    emit('body', chamferBox(span, 0.022, 0.11, 0.008).rotateX(-0.15).translate(0, y, z), paint, 1)
    for (const side of [-1, 1]) {
      const strut: V3 = [side * (emoto ? 0.08 : 0.07), y - (emoto ? 0.05 : 0.042), z - 0.03]
      box('body', paint, [0.02, emoto ? 0.1 : 0.08, 0.035], strut, -0.3)
      box('body', dark, [0.008, 0.07, 0.12], [(side * span) / 2, y - 0.01, z])
    }
  }
  if (cfg.goldShock) {
    // Coil-overs on the stock shock lines (they enclose the stock shocks, no coplanar faces). The lower eye sits
    // on a small mounting seat on top of the swing arm (emoto) / chain stay (ebike), never through it.
    for (const side of [-1, 1]) {
      if (emoto) {
        box('body', dark, [0.036, 0.011, 0.05], [side * 0.09, 0.2905, 0.58])
        coilShock(emit, [side * 0.09, 0.303, 0.58], [side * 0.1, 0.56, 0.42], 0.024, 0.034, 0xe3b23c, dark)
      } else {
        box('body', dark, [0.028, 0.016, 0.04], [side * 0.068, 0.254, 0.585])
        coilShock(emit, [side * 0.07, 0.262, 0.585], [side * 0.085, 0.705, 0.45], 0.022, 0.03, 0xe3b23c, dark)
      }
    }
  }
  if (cfg.exhaust) {
    // Header bend from under the floor, black heat shield, hanger bracket to the swing arm / chain stay.
    const x = emoto ? 0.19 : 0.175
    const y = emoto ? 0.285 : 0.3
    const z0 = emoto ? 0.36 : 0.34
    const len = 0.38
    const bend: V3 = [x - 0.02, y - 0.065, z0 - 0.1]
    const hanger: V3 = [emoto ? 0.095 : 0.075, emoto ? 0.27 : 0.24, z0 + len * 0.45]
    emit('body', rod(0.016, emoto ? [0.1, 0.2, 0.12] : [0.12, 0.22, 0.14], bend), metal, 1)
    emit('body', rod(0.016, bend, [x, y - 0.01, z0 + 0.01]), metal, 1)
    const can = (r0: number, r1: number, l: number) => new T.CylinderGeometry(r0, r1, l, 10).rotateX(Math.PI / 2 - 0.08)
    emit('body', can(0.042, 0.036, len).translate(x, y, z0 + len / 2), metal, 1)
    emit('body', can(0.039, 0.042, 0.04).translate(x, y + 0.016, z0 + len + 0.01), dark, 1)
    box('body', dark, [0.05, 0.012, 0.24], [x + 0.012, y + 0.044, z0 + len * 0.5], -0.08)
    emit('body', rod(0.011, hanger, [x - 0.014, y + 0.016, hanger[2]]), dark, 1)
  }
  if (cfg.underglow) {
    // Light strips along the footboard's lower outer edge, peeking out a few millimetres past the board side so
    // the glow reads from front and rear 45° views.
    const color = cfg.underglowColor ?? 0x20d6c1
    for (const side of [-1, 1]) {
      if (emoto) box('glow', color, [0.012, 0.014, 0.4], [side * fit.boardHalf, 0.182, -0.115])
      else box('glow', color, [0.012, 0.012, 0.24], [side * 0.135, 0.202, -0.22])
    }
  }
  modParts(cfg, emit, style, modelId)
}
