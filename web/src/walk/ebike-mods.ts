import type {BurnoutSmokeColor} from './burnout-smoke'
import * as T from 'three'
import {SHIELD_PROFILES, shieldPlace} from './scooter-shield'
import {TWO_WHEEL_CATALOG, type TwoWheelModelId, type TwoWheelStyle} from './two-wheel-catalog'
import {EBIKE_AXLES} from './two-wheel-ground'

// 桂火改装的性能 / 外观改装件几何（docs/emoto-mod.md）。车身坐标（车头朝 −Z），由 ebike-mounts.ts 的 accessories 末尾调用：
// - 锻造轮毂：贴轮侧的五孔轮面 + 外圈唇边，挂在车轮关节上随轮转（孔位转起来能看出车速）；国标车是彩色轮圈。
// - 街胎：胎侧四段亮色胎字条（随轮转）；直线胎：后轮加宽加厚的光头胎。
// - 红卡钳：前叉卡钳外罩（转向关节）+ 前浮动碟（随轮转），后轮右侧补一副碟和卡钳。
// - 牛角把：两侧把端向外上方挑起的弯角，金色角尖。
// - 恶魔眼：灯腔里的红色鱼眼，走不受光照的 'lit' 关节，夜里白天都是一点红。
// 车身贴膜（亮 / 哑 / 电镀 / 变色龙）和灯带呼吸 / 流水不出几何，由 vehicle-model.ts 改材质。

export type EbikeRim = 'stock' | 'gold' | 'red' | 'chrome'
export type EbikeTire = 'stock' | 'sport' | 'drag'
export type EbikeWrap = 'gloss' | 'matte' | 'chrome' | 'chameleon'
export type EbikeGlowMode = 'steady' | 'breath' | 'flow'

/** Aftermarket parts sold at the Lequn Road mod garage (fields mirror PersistedEbikeVisual). */
export interface EbikeModLook {
  rim?: EbikeRim
  tire?: EbikeTire
  brake?: 'stock' | 'caliper'
  wrap?: EbikeWrap
  demonEye?: boolean
  glowMode?: EbikeGlowMode
  bars?: 'stock' | 'bull'
  /** Burnout smoke colour (burnout-smoke.ts); no geometry. */
  smoke?: BurnoutSmokeColor
}

/**
 * Joints: 'front' steers with the bars, 'body' rides the chassis, 'glow' is the unlit ground glow, 'lit' is unlit but
 * body-fixed (lamp internals), 'fwheel' / 'rwheel' spin with the wheels (geometry is still in vehicle space).
 */
export type ModJoint = 'front' | 'body' | 'glow' | 'lit' | 'fwheel' | 'rwheel'
export type ModEmit = (joint: ModJoint, geometry: T.BufferGeometry, color: number, alpha: number) => void

export const RIM_COLORS: Readonly<Record<Exclude<EbikeRim, 'stock'>, number>> = {
  gold: 0xd8a63a,
  red: 0xc8202c,
  chrome: 0xe2e7ec,
}
export const DEMON_EYE_COLOR = 0xff1f33
const TIRE_BLACK = 0x1b1c1f
const SPORT_STRIPE = 0xf0c53a
const CALIPER_RED = 0xd3232c
const ROTOR = 0xc5cbd0
const HORN = 0x24262a
const HORN_TIP = 0xd8a63a

/** Tyre half width per scooter body (same numbers as the wheel specs in two-wheel-models.ts; e-bikes: 0.033). */
const WHEEL_HW: Partial<Record<TwoWheelModelId, number>> = {
  emoto_guiwang: 0.06,
  emoto_pebble: 0.056,
  emoto_xunying: 0.06,
  emoto_guihuo: 0.056,
  emoto_cargo: 0.062,
  emoto_cruiser: 0.062,
}

const R = EBIKE_AXLES.radius
const AY = R
const FZ = -EBIKE_AXLES.front
const RZ = EBIKE_AXLES.rear

/** Flat annulus r0..r1 with `holes` round holes on the mid radius, facing +X (s = 1) or −X (s = −1). */
function holedDisc(r0: number, r1: number, holes: number, holeR: number, s: number, phase = 0) {
  const shape = new T.Shape().absarc(0, 0, r1, 0, Math.PI * 2, false)
  if (r0 > 0) shape.holes.push(new T.Path().absarc(0, 0, r0, 0, Math.PI * 2, true))
  const mid = (r0 + r1) / 2
  for (let i = 0; i < holes; i++) {
    const a = phase + (i * Math.PI * 2) / holes
    shape.holes.push(new T.Path().absarc(Math.cos(a) * mid, Math.sin(a) * mid, holeR, 0, Math.PI * 2, true))
  }
  return new T.ShapeGeometry(shape, 10).rotateY((s * Math.PI) / 2)
}

/** Tube through points. */
function bend(r: number, pts: readonly [number, number, number][], segs = 10) {
  const curve = new T.CatmullRomCurve3(pts.map(p => new T.Vector3(...p)))
  return new T.TubeGeometry(curve, segs, r, 6, false)
}

export function modParts(cfg: EbikeModLook, emit: ModEmit, style: TwoWheelStyle, modelId?: TwoWheelModelId) {
  const entry = TWO_WHEEL_CATALOG[modelId ?? (style === 'emoto' ? 'emoto_commuter' : 'ebike_std')]
  const emoto = entry.base === 'emoto'
  const hw = emoto ? (WHEEL_HW[entry.id] ?? 0.058) : 0.033
  const wheels: [ModJoint, number, boolean][] = [
    ['fwheel', FZ, false],
    ['rwheel', RZ, true],
  ]

  if (cfg.rim && cfg.rim !== 'stock') {
    const color = RIM_COLORS[cfg.rim]
    for (const [joint, z, rear] of wheels) {
      for (const s of [-1, 1]) {
        if (emoto) {
          // Five-hole forged face outside the stock spokes, round the hub-motor cover on the rear.
          const r0 = rear ? 0.095 : 0.046
          const r1 = R * 0.655
          const face = holedDisc(r0, r1, 5, (r1 - r0) * (rear ? 0.26 : 0.3), s, rear ? 0.3 : 0)
          emit(joint, face.translate(s * (hw + 0.009), AY, z), color, 1)
          emit(
            joint,
            new T.TorusGeometry(r1, 0.0055, 5, 30).rotateY(Math.PI / 2).translate(s * (hw + 0.01), AY, z),
            color,
            1,
          )
        } else {
          emit(
            joint,
            new T.TorusGeometry(0.1735, 0.0125, 5, 30)
              .rotateY(Math.PI / 2)
              .scale(2.7, 1, 1)
              .translate(0, AY, z),
            color,
            1,
          )
          break
        }
      }
    }
  }

  if (cfg.tire === 'sport') {
    // Four bright sidewall bars per side: spin with the tyre, read as tyre lettering in motion.
    const ro = emoto ? 0.197 : 0.209
    for (const [joint, z] of wheels) {
      for (const s of [-1, 1]) {
        for (let i = 0; i < 4; i++) {
          const arc = new T.RingGeometry(ro - 0.008, ro, 6, 1, (i * Math.PI) / 2 + 0.3, 0.75).rotateY((s * Math.PI) / 2)
          emit(joint, arc.translate(s * ((emoto ? hw : 0.033) + 0.0025), AY, z), SPORT_STRIPE, 1)
        }
      }
    }
  } else if (cfg.tire === 'drag') {
    // Fat rear slick: wider and a touch taller than stock, with one thin stripe round each wall.
    const rIn = emoto ? 0.148 : 0.17
    const tube = (R + 0.002 - rIn) / 2
    const half = (emoto ? hw : 0.033) + 0.014
    emit(
      'rwheel',
      new T.TorusGeometry(rIn + tube, tube, 8, 32)
        .rotateY(Math.PI / 2)
        .scale(half / tube, 1, 1)
        .translate(0, AY, RZ),
      TIRE_BLACK,
      1,
    )
    for (const s of [-1, 1]) {
      const ring = new T.RingGeometry(rIn + tube - 0.004, rIn + tube + 0.002, 28, 1).rotateY((s * Math.PI) / 2)
      emit('rwheel', ring.translate(s * (half + 0.001), AY, RZ), SPORT_STRIPE, 1)
    }
  }

  if (cfg.brake === 'caliper') {
    // Front: floating rotor (spins) + big red caliper over the stock one (steers). Rear: right-side disc and caliper.
    const fx = emoto ? hw + 0.006 : 0.046
    const fr = emoto ? 0.118 : 0.074
    emit('fwheel', holedDisc(fr * 0.6, fr, 8, fr * 0.06, -1).translate(-fx, AY, FZ), ROTOR, 1)
    const a = -0.35
    const ca = (fr - 0.008) * Math.sin(a),
      cb = (fr - 0.008) * Math.cos(a)
    const cal = new T.BoxGeometry(0.032, emoto ? 0.046 : 0.034, emoto ? 0.09 : 0.06).rotateX(Math.PI / 2 - a)
    emit('front', cal.translate(-(fx + 0.012), AY + ca, FZ + cb), CALIPER_RED, 1)
    if (emoto) {
      const rx = hw + 0.012
      emit('rwheel', holedDisc(0.094, 0.124, 6, 0.006, 1, 0.2).translate(rx, AY, RZ), ROTOR, 1)
      const b = 2.3
      const rear = new T.BoxGeometry(0.03, 0.042, 0.08).rotateX(Math.PI / 2 - b)
      emit('body', rear.translate(rx + 0.012, AY + 0.112 * Math.sin(b), RZ + 0.112 * Math.cos(b)), CALIPER_RED, 1)
    }
  }

  if (cfg.bars === 'bull') {
    // Bull-horn bar ends: swept out and up from both grips, gold tips; clear of the cowl and the mirrors.
    for (const s of [-1, 1]) {
      const pts: [number, number, number][] = [
        [s * 0.314, 1.128, -0.256],
        [s * 0.358, 1.15, -0.25],
        [s * 0.392, 1.214, -0.232],
        [s * 0.398, 1.29, -0.206],
        [s * 0.384, 1.342, -0.184],
      ]
      emit('front', bend(0.0135, pts, 14), HORN, 1)
      const tip = new T.ConeGeometry(0.0135, 0.064, 7)
        .rotateZ(s * 0.28)
        .rotateX(-0.36)
        .translate(s * 0.375, 1.37, -0.172)
      emit('front', tip, HORN_TIP, 1)
      emit(
        'front',
        new T.CylinderGeometry(0.016, 0.016, 0.024, 8).rotateZ(Math.PI / 2).translate(s * 0.318, 1.128, -0.256),
        HORN_TIP,
        1,
      )
    }
  }

  if (cfg.demonEye) {
    const p = SHIELD_PROFILES[entry.shield ?? 'wide']
    if (emoto && p.halo) {
      const h = p.halo
      const eye = new T.CircleGeometry(h.r * 0.42, 20).scale(h.sx, 1, 1)
      emit('lit', shieldPlace(eye, h.y, 0, h.proud + 0.008, p), DEMON_EYE_COLOR, 1)
    } else if (emoto) {
      // One red fisheye per side, centred in the recessed lens band.
      const L = p.lamp.lens
      const y = (L.y0 + L.y1) / 2
      const r = Math.min(0.024, Math.max(0.012, (L.y1 - L.y0) * 0.42))
      for (const s of [-1, 1]) {
        emit('lit', shieldPlace(new T.CircleGeometry(r, 16), y, (s * (L.u0 + L.u1)) / 2, 0.013, p), DEMON_EYE_COLOR, 1)
      }
    } else {
      emit('front', new T.CircleGeometry(0.03, 18).rotateY(Math.PI).translate(0, 1.106, -0.484), DEMON_EYE_COLOR, 1)
    }
  }
}
