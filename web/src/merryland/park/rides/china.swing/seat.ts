/**
 * 疯狂秋千分座座位（V1 乘坐流程 `ctx.slot` → 具体吊椅）：片区 lands/china/rides.ts 的 swing() 登记它，替换原「只坐 0 号椅」。
 *
 * - 座表：先外圈（桌面 32 / 移动 16 把），从此刻离上座点最近的那把起左右交替往两边排；再内圈 16 把（桌面）；超出座数回绕（V2 联机让座）。
 * - 眼位 / 视线 = kin.ts 的 SWING_EYE 与吊椅矩阵（伞冠升降 + 倾斜 + 逐椅外张 + 后拖），相位时钟的解析函数，无数值抖动，
 *   第一人称偏航就是伞冠角速度本身（满速 8.1 rpm），不再额外平滑。
 * - 上座走位（seating 起 dur 秒，跨进 ride 阶段也走完）：上座点 → 栅栏闸口外 / 内 → 进口踏步 → 台面外环走道（r 6.8，在外圈吊椅外）
 *   → 沿环走到本椅方位 → 椅前 0.75 m → 坐进座位。非大设施框架不等停稳就开座：伞冠在转时最后一段直接追上活动座位（遗留，见 PLAN.md）。
 */
import * as THREE from 'three'
import type { SeatCtx, SeatFn } from '../../life/seats.ts'
import type { UnseatPt } from '../../play/ride-flow.ts'
import { SWING_RIG } from '../../lands/china/spec.ts'
import { SWING_EYE, chairMatrix, newSwingFrame, swingFrame, type SwingLayout } from './kin.ts'

type XZ = readonly [number, number]

/** 台面外环走道半径（外圈吊椅 5.6 m 外、台沿 7.9 m 内）。 */
export const SWING_AISLE_R = 6.8
/** 镜像 dress/enclosure 规划出的 exitPath[0]；单测 checkUnseat 互锁，围合改了单测会红。 */
export const SWING_UNSEAT_EXIT: readonly [number, number] = [177.5135, 125.7441]
const STAND_EYE_M = 1.6
const FRONT_M = 0.75
const WALK_MPS = 2.6
const MIN_DUR_S = 0.9
const MAX_DUR_S = 7
const ARC_STEP = 0.2
const LOOK: readonly [number, number, number] = [0, -0.12, -1]

export interface SwingSeatRef {
  /** 吊椅下标（kin.ts chairAngle 的 i；< nOut 为外圈）。 */
  readonly i: number
}

/** 第 k 个就近偏移：0, +1, −1, +2, −2, … */
export const seatOffset = (k: number): number => (k === 0 ? 0 : k % 2 ? (k + 1) / 2 : -k / 2)

/** slot → 吊椅：前 nOut 人坐外圈（base = 最近的外圈椅），再往后内圈（baseIn = 最近的内圈椅），超出回绕。 */
export function swingSeatFor(lay: SwingLayout, base: number, baseIn: number, slot: number): SwingSeatRef {
  const n = lay.nOut + lay.nIn
  const s = ((slot % n) + n) % n
  if (s < lay.nOut) return { i: (((base + seatOffset(s)) % lay.nOut) + lay.nOut) % lay.nOut }
  const k = s - lay.nOut
  return { i: lay.nOut + ((((baseIn - lay.nOut + seatOffset(k)) % lay.nIn) + lay.nIn) % lay.nIn) }
}

export interface SwingSeatOpts {
  /** 设施局部原点在园区 root 局部系的位置（place 的 x / y / z；place 不旋转）。 */
  readonly origin: { readonly x: number; readonly y: number; readonly z: number }
  readonly lay: SwingLayout
  /** 上座点（世界 xz）；null = 不走位，直接贴座。 */
  readonly load: XZ | null
  /** 栅栏闸口方位 / 进口踏步方位（局部 atan2(x, z)）。 */
  readonly aGate: number
  readonly aIn: number
  /** 安全栅半径 / 站台半径 / 台面高。 */
  readonly fr: number
  readonly pr: number
  readonly plat: number
}

interface Walk {
  /** 设施局部系：静态走位点（最后一点 = 环上本椅方位），之后接活动的椅前点与座位。 */
  readonly path: THREE.Vector3[]
  readonly cum: number[]
  readonly len: number
  readonly t0: number
  readonly dur: number
}

const smooth = (u: number) => u * u * (3 - 2 * u)
const wrapPi = (a: number) => Math.atan2(Math.sin(a), Math.cos(a))
/** 方位角（局部 atan2(x, z)）+ 半径 → 局部点。 */
const polar = (a: number, r: number, y: number) => new THREE.Vector3(Math.sin(a) * r, y, Math.cos(a) * r)

interface SwingBound {
  readonly origin: { readonly x: number; readonly y: number; readonly z: number }
  readonly lay: SwingLayout
  readonly pr: number
  readonly plat: number
  readonly loadL: XZ | null
  readonly refs: Map<number, SwingSeatRef>
  lastT: number
}
/** 片区每档只登记一次；多次调用以最后一次生效。 */
let bound: SwingBound | null = null

export function swingSeat(o: SwingSeatOpts): SeatFn {
  const { origin, lay } = o
  const fr = newSwingFrame()
  const m = new THREE.Matrix4()
  const live = new THREE.Vector3()
  const liveF = new THREE.Vector3()
  const front = new THREE.Vector3()
  const a = new THREE.Vector3()
  const b = new THREE.Vector3()
  const walks = new Map<number, Walk>()
  const refs = new Map<number, SwingSeatRef>()
  const lastStage = new Map<number, SeatCtx['stage']>()
  const lastT = new Map<number, number>()
  const loadL = o.load ? new THREE.Vector3(o.load[0] - origin.x, 0, o.load[1] - origin.z) : null
  const nChairs = lay.nOut + lay.nIn

  const chair = (t: number, i: number) => chairMatrix(swingFrame(t, fr), i, lay, m)
  /** 此刻离上座点最近的外圈 / 内圈椅。 */
  const nearest = (t: number, from: number, to: number): number => {
    if (!loadL) return from
    let best = from
    let bd = Infinity
    for (let i = from; i < to; i++) {
      chair(t, i)
      const d = Math.hypot(m.elements[12] - loadL.x, m.elements[14] - loadL.z)
      if (d < bd) {
        bd = d
        best = i
      }
    }
    return best
  }
  /** 座位眼位 / 视线（设施局部系）与椅前点。 */
  const at = (r: SwingSeatRef, t: number) => {
    chair(t, r.i)
    live.set(SWING_EYE[0], SWING_EYE[1], SWING_EYE[2]).applyMatrix4(m)
    liveF.set(LOOK[0], LOOK[1], LOOK[2]).transformDirection(m)
    front.set(0, -SWING_RIG.chainL, -FRONT_M).applyMatrix4(m)
    front.y = Math.max(front.y, o.plat) + STAND_EYE_M
  }
  const build = (t: number): Walk | null => {
    if (!loadL) return null
    const gy = STAND_EYE_M
    const py = o.plat + STAND_EYE_M
    const aF = Math.atan2(front.x, front.z)
    const path = [
      new THREE.Vector3(loadL.x, gy, loadL.z),
      polar(o.aGate, o.fr + 0.6, gy),
      polar(o.aGate, o.fr - 0.6, gy),
      polar(o.aIn, o.pr + 0.5, gy),
      polar(o.aIn, o.pr - 0.4, py),
    ]
    const a0 = o.aIn
    const da = wrapPi(aF - a0)
    const n = Math.max(1, Math.ceil(Math.abs(da) / ARC_STEP))
    for (let j = 0; j <= n; j++) path.push(polar(a0 + (da * j) / n, SWING_AISLE_R, py))
    const cum = [0]
    for (let i = 1; i < path.length; i++) cum.push(cum[i - 1] + path[i].distanceTo(path[i - 1]))
    // 环 → 椅前 → 座位两段按此刻长度估
    const tail = path[path.length - 1].distanceTo(front) + front.distanceTo(live)
    const len = cum[cum.length - 1] + tail
    const dur = THREE.MathUtils.clamp(len / WALK_MPS, MIN_DUR_S, MAX_DUR_S)
    return { path, cum, len, t0: t, dur }
  }
  /** 走位弧长 s 处的点（静态折线 → 活动椅前点 → 活动座位）。 */
  const pointAt = (w: Walk, s: number, out: THREE.Vector3) => {
    const p = w.path
    const L0 = w.cum[w.cum.length - 1]
    if (s <= L0) {
      if (s <= 0) return out.copy(p[0])
      for (let i = 1; i < p.length; i++) if (s <= w.cum[i]) return out.lerpVectors(p[i - 1], p[i], (s - w.cum[i - 1]) / Math.max(1e-6, w.cum[i] - w.cum[i - 1]))
      return out.copy(p[p.length - 1])
    }
    const last = p[p.length - 1]
    const l1 = last.distanceTo(front)
    const l2 = front.distanceTo(live)
    const r = Math.min(1, (s - L0) / Math.max(1e-6, w.len - L0)) * (l1 + l2)
    if (r <= l1) return out.lerpVectors(last, front, r / Math.max(1e-6, l1))
    return out.lerpVectors(front, live, Math.min(1, (r - l1) / Math.max(1e-6, l2)))
  }
  const toRoot = (v: THREE.Vector3) => v.set(v.x + origin.x, v.y + origin.y, v.z + origin.z)

  const state: SwingBound = {
    origin: { x: origin.x, y: origin.y, z: origin.z },
    lay: { nOut: lay.nOut, nIn: lay.nIn },
    pr: o.pr,
    plat: o.plat,
    loadL: loadL ? [loadL.x, loadL.z] : null,
    refs,
    lastT: Number.NaN,
  }
  bound = state

  return (t, seat, fwd, ctx) => {
    if (nChairs <= 0) return false
    state.lastT = t
    const stage = ctx?.stage ?? 'ride'
    const slot = ctx?.slot ?? 0
    // 新一趟（进 seating，或这个 slot 久未出现）重新就近分座
    const fresh = (stage === 'seating' && lastStage.get(slot) !== 'seating') || t - (lastT.get(slot) ?? -Infinity) > 1.5
    let ref = refs.get(slot)
    if (!ref || fresh) {
      ref = swingSeatFor(lay, nearest(t, 0, lay.nOut), nearest(t, lay.nOut, nChairs), slot)
      refs.set(slot, ref)
    }
    lastT.set(slot, t)
    lastStage.set(slot, stage)
    at(ref, t)
    let w = walks.get(slot) ?? null
    if (stage === 'seating' && fresh) {
      w = build(t)
      if (w) walks.set(slot, w)
      else walks.delete(slot)
    }
    // 非大设施：seating 只过渡 0.8 s 就进 ride，走位按自己的时长跨进 ride 走完；停稳（landed）不再走
    const tau = w ? (t - w.t0) / w.dur : 1
    if (!w || tau >= 1 || stage === 'landed') {
      walks.delete(slot)
      toRoot(seat.copy(live))
      fwd.copy(liveF)
      return true
    }
    const u = 0.5 * Math.max(0, tau) + 0.5 * smooth(Math.max(0, tau))
    const s = u * w.len
    pointAt(w, s, seat)
    // 视线：顺着走位方向，最后 1.2 m 转向座位朝向
    pointAt(w, Math.min(w.len, s + 1.2), a)
    a.sub(b.copy(seat))
    const h = Math.hypot(a.x, a.z)
    const k = THREE.MathUtils.clamp((w.len - s) / 1.2, 0, 1)
    if (h > 1e-4) fwd.set(a.x / h, -0.08, a.z / h).multiplyScalar(k).addScaledVector(liveF, 1 - k)
    if (h <= 1e-4 || fwd.lengthSq() < 1e-6) fwd.copy(liveF)
    fwd.normalize()
    toRoot(seat)
    return true
  }
}

function nearestChair(
  fr: ReturnType<typeof newSwingFrame>,
  lay: SwingLayout,
  loadL: XZ | null,
  from: number,
  to: number,
  mat: THREE.Matrix4,
): number {
  if (!loadL) return from
  let best = from
  let bd = Infinity
  for (let i = from; i < to; i++) {
    chairMatrix(fr, i, lay, mat)
    const d = Math.hypot(mat.elements[12] - loadL[0], mat.elements[14] - loadL[1])
    if (d < bd) {
      bd = d
      best = i
    }
  }
  return best
}

/**
 * 离座走线：停稳座位 → 椅前 → 外环走道弧绕至出口方位 → 出口两级踏步 → 出口栅口。
 * t = 宿主此刻乘坐时钟（停站时刻），座位按它现算；缺省 = 渲染侧最近一次读座时刻 lastT（兼容旧调用 / 单测）。
 */
export function swingUnseatPath(slot: number, t?: number): readonly UnseatPt[] | null {
  const b = bound
  if (!b) return null
  const tt = t ?? b.lastT
  if (!Number.isFinite(slot) || !Number.isFinite(tt)) return null
  const { origin, lay, pr } = b
  const nChairs = lay.nOut + lay.nIn
  if (nChairs <= 0) return null
  const fr = swingFrame(tt, newSwingFrame())
  const mat = new THREE.Matrix4()
  const ref = b.refs.get(slot) ?? swingSeatFor(
    lay,
    nearestChair(fr, lay, b.loadL, 0, lay.nOut, mat),
    nearestChair(fr, lay, b.loadL, lay.nOut, nChairs, mat),
    slot,
  )
  chairMatrix(fr, ref.i, lay, mat)
  const eye = new THREE.Vector3(SWING_EYE[0], SWING_EYE[1], SWING_EYE[2]).applyMatrix4(mat)
  const front = new THREE.Vector3(0, -SWING_RIG.chainL, -FRONT_M).applyMatrix4(mat)
  const hPlat = Math.max(0, b.plat)
  const pts: [number, number, number][] = []
  const push = (x: number, z: number, h: number) => {
    const hh = Math.max(0, h)
    const prev = pts[pts.length - 1]
    if (prev && Math.hypot(x - prev[0], z - prev[1]) < 1e-3) return
    pts.push([x, z, hh])
  }
  push(eye.x + origin.x, eye.z + origin.z, hPlat)
  push(front.x + origin.x, front.z + origin.z, hPlat)
  const aF = Math.atan2(front.x, front.z)
  const aE = Math.atan2(SWING_UNSEAT_EXIT[0] - origin.x, SWING_UNSEAT_EXIT[1] - origin.z)
  const da = wrapPi(aE - aF)
  const n = Math.max(1, Math.ceil(Math.abs(da) / ARC_STEP))
  for (let j = 0; j <= n; j++) {
    const a = aF + (da * j) / n
    push(Math.sin(a) * SWING_AISLE_R + origin.x, Math.cos(a) * SWING_AISLE_R + origin.z, hPlat)
  }
  push(Math.sin(aE) * (pr - 0.4) + origin.x, Math.cos(aE) * (pr - 0.4) + origin.z, hPlat)
  push(Math.sin(aE) * (pr + 0.5) + origin.x, Math.cos(aE) * (pr + 0.5) + origin.z, 0)
  const prev = pts[pts.length - 1]
  if (prev && Math.hypot(SWING_UNSEAT_EXIT[0] - prev[0], SWING_UNSEAT_EXIT[1] - prev[1]) < 1e-3) {
    prev[0] = SWING_UNSEAT_EXIT[0]
    prev[1] = SWING_UNSEAT_EXIT[1]
    prev[2] = 0
  } else pts.push([SWING_UNSEAT_EXIT[0], SWING_UNSEAT_EXIT[1], 0])
  return pts
}
