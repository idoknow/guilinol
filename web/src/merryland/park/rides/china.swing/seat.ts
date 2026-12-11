/**
 * 疯狂秋千分座座位（V1 乘坐流程 `ctx.slot` → 具体吊椅）：片区 lands/china/rides.ts 的 swing() 登记它，替换原「只坐 0 号椅」。
 *
 * - 座表：先外圈再内圈，圈内按该窗停稳姿态真实上座走线从短到长排（等长按吊椅下标升序）；玩家与 NPC 同表；超出座数回绕（V2 联机让座）。
 * - 眼位 / 视线 = kin.ts 的 SWING_EYE 与吊椅矩阵（伞冠升降 + 倾斜 + 逐椅外张 + 后拖），相位时钟的解析函数，无数值抖动，
 *   第一人称偏航就是伞冠角速度本身（满速 8.1 rpm），不再额外平滑。
 * - 上座走位（seating 起 dur 秒，跨进 ride 阶段也走完）：上座点 → 栅栏闸口外 / 内 → 进口踏步 → 台面外环走道（r 6.8，在外圈吊椅外）
 *   → 沿环走到本椅方位 → 椅前 0.75 m → 坐进座位。非大设施框架不等停稳就开座：伞冠在转时最后一段直接追上活动座位（遗留，见 PLAN.md）。
 * - NPC（ctx.npc）：按 (slot, 停站窗) 纯函数分座、不碰玩家状态；npcWalk 给 NPC 上下座走线（框架按 ride-flow NPC_WALK_* 步速走，限时按 left 提速，来不及就等下一窗）。
 */
import * as THREE from 'three'
import type { SeatCtx, SeatFn } from '../../life/seats.ts'
import type { NpcWalk, UnseatPt } from '../../play/ride-flow.ts'
import { SWING_CYCLE_S, SWING_RIG } from '../../lands/china/spec.ts'
import { SWING_EYE, chairAngle, chairMatrix, newSwingFrame, swingFrame } from './kin.ts'
import type { SwingLayout } from './kin.ts'

type XZ = readonly [number, number]

/** 台面外环走道半径（外圈吊椅 5.6 m 外、台沿 7.9 m 内）。 */
export const SWING_AISLE_R = 6.8
/** 镜像 dress/enclosure 规划出的 exitPath[0]；单测 checkUnseat 互锁，围合改了单测会红。 */
export const SWING_UNSEAT_EXIT: readonly [number, number] = [177.5135, 125.7441]
/** 停站窗在周期内的起止相位（秒，与 ride-phase rideMoving('swing') 对齐，单测互锁）：降冠落地后 2 s 到周期末 + 下一周期头 10 s = 12 s。 */
export const SWING_LOAD_OPEN = SWING_CYCLE_S - 2
export const SWING_LOAD_CLOSE = 10
/** 停稳 7 s 后的窗内采样相位：外张回摆已衰减到毫米级，用于 NPC 静态分座与走线。 */
export const SWING_NPC_REST_S = 5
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

/** slot → 吊椅下标（零分配）：前 nOut 人坐外圈（base = 最近的外圈椅），再往后内圈（baseIn = 最近的内圈椅），超出回绕。 */
export function swingChairIndex(lay: SwingLayout, base: number, baseIn: number, slot: number): number {
  const n = lay.nOut + lay.nIn
  if (n <= 0 || !Number.isFinite(slot)) return Number.NaN
  const s = ((Math.floor(slot) % n) + n) % n
  if (s < lay.nOut) return (((base + seatOffset(s)) % lay.nOut) + lay.nOut) % lay.nOut
  const k = s - lay.nOut
  return lay.nOut + ((((baseIn - lay.nOut + seatOffset(k)) % lay.nIn) + lay.nIn) % lay.nIn)
}

/** slot → 吊椅：前 nOut 人坐外圈（base = 最近的外圈椅），再往后内圈（baseIn = 最近的内圈椅），超出回绕。 */
export function swingSeatFor(lay: SwingLayout, base: number, baseIn: number, slot: number): SwingSeatRef {
  return { i: swingChairIndex(lay, base, baseIn, slot) }
}

/**
 * t 时刻对应本趟的上座停站窗编号（W_n = [C·n − 2, C·n + 10]，C = SWING_CYCLE_S）。
 * seating 在窗内取当前窗；ride / landed 按「上一次关窗」回溯（t − 10 取整）：
 * 乘坐跨到下一窗开窗（tau ≥ SWING_LOAD_OPEN）那一两帧、或落站后在新窗里，仍落回上座那一窗，不换椅。
 */
export function swingBoardWindow(t: number, stage: 'seating' | 'ride' | 'landed'): number {
  if (stage === 'seating') return Math.floor((t + (SWING_CYCLE_S - SWING_LOAD_OPEN)) / SWING_CYCLE_S)
  return Math.floor((t - SWING_LOAD_CLOSE) / SWING_CYCLE_S)
}

/** t 时刻距本停站窗关窗起转的剩余秒数；运转中返回 0。 */
export function swingLoadLeft(t: number): number {
  if (!Number.isFinite(t)) return 0
  const tau = ((t % SWING_CYCLE_S) + SWING_CYCLE_S) % SWING_CYCLE_S
  if (tau >= SWING_LOAD_OPEN) return SWING_CYCLE_S - tau + SWING_LOAD_CLOSE
  if (tau <= SWING_LOAD_CLOSE) return SWING_LOAD_CLOSE - tau
  return 0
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

interface SwingPathCache {
  n: number
  path: readonly UnseatPt[]
}

interface SwingBound {
  readonly origin: { readonly x: number; readonly y: number; readonly z: number }
  readonly lay: SwingLayout
  readonly aGate: number
  readonly aIn: number
  readonly fr: number
  readonly pr: number
  readonly plat: number
  readonly load: XZ | null
  readonly refs: Map<number, SwingSeatRef>
  readonly npcChair: (slot: number, t: number, stage: 'seating' | 'ride' | 'landed') => number
  readonly boardCache: (SwingPathCache | undefined)[]
  readonly unseatCache: (SwingPathCache | undefined)[]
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
  /** 座位眼位 / 视线（设施局部系）与椅前点。 */
  const at = (i: number, t: number) => {
    chair(t, i)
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

  // NPC / 玩家共用纯函数分座：独立 frame / matrix，不碰玩家 fr / m 与任何玩家状态
  const npcBaseFr = newSwingFrame()
  const npcBaseM = new THREE.Matrix4()
  const cap = Math.max(0, nChairs)
  const rankLens = new Float64Array(cap)
  // 2 槽窗缓存：停站期内可能同时有上座（n）与刚落站（n − 1），避免每帧来回重算
  const c0Rank = new Int16Array(cap)
  const c1Rank = new Int16Array(cap)
  let c0N = Number.NaN
  let c1N = Number.NaN
  let cFlip = false
  const fillRank = (n: number, out: Int16Array): void => {
    if (!state.load) {
      for (let i = 0; i < nChairs; i++) out[i] = i
      return
    }
    swingFrame(n * SWING_CYCLE_S + SWING_NPC_REST_S, npcBaseFr)
    for (let i = 0; i < nChairs; i++) {
      chairMatrix(npcBaseFr, i, lay, npcBaseM)
      rankLens[i] = boardPathLen(state, state.load, npcBaseM)
    }
    sortRange(out, rankLens, 0, lay.nOut)
    sortRange(out, rankLens, lay.nOut, nChairs)
  }
  const npcChair = (slot: number, t: number, stage: 'seating' | 'ride' | 'landed'): number => {
    if (nChairs <= 0 || !Number.isFinite(slot) || !Number.isFinite(t)) return Number.NaN
    const s = ((Math.floor(slot) % nChairs) + nChairs) % nChairs
    const n = swingBoardWindow(t, stage)
    if (n === c0N) return c0Rank[s]
    if (n === c1N) return c1Rank[s]
    const dst = cFlip ? c1Rank : c0Rank
    fillRank(n, dst)
    if (cFlip) c1N = n
    else c0N = n
    cFlip = !cFlip
    return dst[s]
  }

  const state: SwingBound = {
    origin: { x: origin.x, y: origin.y, z: origin.z },
    lay: { nOut: lay.nOut, nIn: lay.nIn },
    aGate: o.aGate,
    aIn: o.aIn,
    fr: o.fr,
    pr: o.pr,
    plat: o.plat,
    load: o.load ? [o.load[0], o.load[1]] : null,
    refs,
    npcChair,
    boardCache: new Array<SwingPathCache | undefined>(cap),
    unseatCache: new Array<SwingPathCache | undefined>(cap),
    lastT: Number.NaN,
  }
  bound = state

  return (t, seat, fwd, ctx) => {
    if (nChairs <= 0) return false
    const stage = ctx?.stage ?? 'ride'
    const slot = ctx?.slot ?? 0
    if (!Number.isFinite(t) || !Number.isFinite(slot)) return false
    if (ctx?.npc) {
      const npcStage = stage === 'landed' ? 'landed' : stage === 'seating' ? 'seating' : 'ride'
      const i = npcChair(slot, t, npcStage)
      if (!Number.isFinite(i)) return false
      at(i, t)
      toRoot(seat.copy(live))
      fwd.copy(liveF)
      return true
    }
    state.lastT = t
    // 新一趟（进 seating，或这个 slot 久未出现 / 时钟回拨）按本窗座表重新分座，与 NPC 同一套映射防撞椅
    const dt = t - (lastT.get(slot) ?? -Infinity)
    const fresh = (stage === 'seating' && lastStage.get(slot) !== 'seating') || dt > 1.5 || dt < 0
    let ref = refs.get(slot)
    if (!ref || fresh) {
      // 玩家 seating 0.8 s 就切 ride，秋千还停在窗内：重分座一律取当前窗（运转期两种取法同窗），只有 landed 回溯上座那一窗
      const i = npcChair(slot, t, stage === 'landed' ? 'landed' : 'seating')
      if (!Number.isFinite(i)) return false
      ref = { i }
      refs.set(slot, ref)
    }
    lastT.set(slot, t)
    lastStage.set(slot, stage)
    at(ref.i, t)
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

const rankEye = new THREE.Vector3()
const rankFront = new THREE.Vector3()
// 模块级标量暂存，避免 boardPathLen 每次调用新建去重闭包
let rlLen = 0
let rlLast = 0
let rlPx = 0
let rlPz = 0
let rlPpx = 0
let rlPpz = 0
let rlHas2 = false

function rlAdd(x: number, z: number): void {
  const d = Math.hypot(x - rlPx, z - rlPz)
  if (d < 1e-3) return
  rlPpx = rlPx
  rlPpz = rlPz
  rlHas2 = true
  rlPx = x
  rlPz = z
  rlLen += d
  rlLast = d
}

/** 与 buildBoardPath 逐点一致的上座走线水平长度（零分配，供每窗排座）。 */
function boardPathLen(b: SwingBound, load: XZ, mat: THREE.Matrix4): number {
  const { origin, aGate, aIn, fr, pr } = b
  rankEye.set(SWING_EYE[0], SWING_EYE[1], SWING_EYE[2]).applyMatrix4(mat)
  rankFront.set(0, -SWING_RIG.chainL, -FRONT_M).applyMatrix4(mat)
  rlLen = 0
  rlLast = 0
  rlPx = load[0]
  rlPz = load[1]
  rlPpx = rlPx
  rlPpz = rlPz
  rlHas2 = false
  rlAdd(Math.sin(aGate) * (fr + 0.6) + origin.x, Math.cos(aGate) * (fr + 0.6) + origin.z)
  rlAdd(Math.sin(aGate) * (fr - 0.6) + origin.x, Math.cos(aGate) * (fr - 0.6) + origin.z)
  rlAdd(Math.sin(aIn) * (pr + 0.5) + origin.x, Math.cos(aIn) * (pr + 0.5) + origin.z)
  rlAdd(Math.sin(aIn) * (pr - 0.4) + origin.x, Math.cos(aIn) * (pr - 0.4) + origin.z)
  const aF = Math.atan2(rankFront.x, rankFront.z)
  const da = wrapPi(aF - aIn)
  const n = Math.max(1, Math.ceil(Math.abs(da) / ARC_STEP))
  for (let j = 0; j <= n; j++) {
    const a = aIn + (da * j) / n
    rlAdd(Math.sin(a) * SWING_AISLE_R + origin.x, Math.cos(a) * SWING_AISLE_R + origin.z)
  }
  rlAdd(rankFront.x + origin.x, rankFront.z + origin.z)
  const ex = rankEye.x + origin.x
  const ez = rankEye.z + origin.z
  const de = Math.hypot(ex - rlPx, ez - rlPz)
  if (de < 1e-3) {
    if (rlHas2) rlLen = rlLen - rlLast + Math.hypot(ex - rlPpx, ez - rlPpz)
  } else rlLen += de
  return rlLen
}

/** 按 lens[chair] 升序插入排序 rank[from..to)，等长时吊椅下标小者在前（确定性、零分配）。 */
function sortRange(rank: Int16Array, lens: Float64Array, from: number, to: number): void {
  for (let p = from; p < to; p++) rank[p] = p
  for (let p = from + 1; p < to; p++) {
    const id = rank[p]
    const len = lens[id]
    let q = p - 1
    while (q >= from) {
      const prevId = rank[q]
      const prevLen = lens[prevId]
      if (prevLen < len || (prevLen === len && prevId < id)) break
      rank[q + 1] = prevId
      q--
    }
    rank[q + 1] = id
  }
}

const pathFr = newSwingFrame()
const pathMat = new THREE.Matrix4()
const pathEye = new THREE.Vector3()
const pathFront = new THREE.Vector3()

/** 给定停稳时刻的吊椅矩阵 → 离座走线（眼位 → 椅前 → 外环弧 → 出口两级踏步 → 出口栅口）。 */
function buildUnseatPath(b: SwingBound, mat: THREE.Matrix4): readonly UnseatPt[] {
  const { origin, pr } = b
  pathEye.set(SWING_EYE[0], SWING_EYE[1], SWING_EYE[2]).applyMatrix4(mat)
  pathFront.set(0, -SWING_RIG.chainL, -FRONT_M).applyMatrix4(mat)
  const hPlat = Math.max(0, b.plat)
  const pts: [number, number, number][] = []
  const push = (x: number, z: number, h: number) => {
    const hh = Math.max(0, h)
    const prev = pts[pts.length - 1]
    if (prev && Math.hypot(x - prev[0], z - prev[1]) < 1e-3) return
    pts.push([x, z, hh])
  }
  push(pathEye.x + origin.x, pathEye.z + origin.z, hPlat)
  push(pathFront.x + origin.x, pathFront.z + origin.z, hPlat)
  const aF = Math.atan2(pathFront.x, pathFront.z)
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

/** 给定停稳时刻的吊椅矩阵 → 上座走线（上座点 → 闸口外 / 内 → 进口踏步 → 外环弧 → 椅前 → 眼位）。 */
function buildBoardPath(b: SwingBound, load: XZ, mat: THREE.Matrix4): readonly UnseatPt[] {
  const { origin, aGate, aIn, fr, pr } = b
  pathEye.set(SWING_EYE[0], SWING_EYE[1], SWING_EYE[2]).applyMatrix4(mat)
  pathFront.set(0, -SWING_RIG.chainL, -FRONT_M).applyMatrix4(mat)
  const hPlat = Math.max(0, b.plat)
  const pts: [number, number, number][] = []
  const push = (x: number, z: number, h: number) => {
    const hh = Math.max(0, h)
    const prev = pts[pts.length - 1]
    if (prev && Math.hypot(x - prev[0], z - prev[1]) < 1e-3) return
    pts.push([x, z, hh])
  }
  push(load[0], load[1], 0)
  push(Math.sin(aGate) * (fr + 0.6) + origin.x, Math.cos(aGate) * (fr + 0.6) + origin.z, 0)
  push(Math.sin(aGate) * (fr - 0.6) + origin.x, Math.cos(aGate) * (fr - 0.6) + origin.z, 0)
  push(Math.sin(aIn) * (pr + 0.5) + origin.x, Math.cos(aIn) * (pr + 0.5) + origin.z, 0)
  push(Math.sin(aIn) * (pr - 0.4) + origin.x, Math.cos(aIn) * (pr - 0.4) + origin.z, hPlat)
  const aF = Math.atan2(pathFront.x, pathFront.z)
  const da = wrapPi(aF - aIn)
  const n = Math.max(1, Math.ceil(Math.abs(da) / ARC_STEP))
  for (let j = 0; j <= n; j++) {
    const a = aIn + (da * j) / n
    push(Math.sin(a) * SWING_AISLE_R + origin.x, Math.cos(a) * SWING_AISLE_R + origin.z, hPlat)
  }
  push(pathFront.x + origin.x, pathFront.z + origin.z, hPlat)
  const ex = pathEye.x + origin.x
  const ez = pathEye.z + origin.z
  const prev = pts[pts.length - 1]
  if (prev && Math.hypot(ex - prev[0], ez - prev[1]) < 1e-3) {
    prev[0] = ex
    prev[1] = ez
    prev[2] = hPlat
  } else pts.push([ex, ez, hPlat])
  return pts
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
  const { lay } = b
  const nChairs = lay.nOut + lay.nIn
  if (nChairs <= 0) return null
  const ref = b.refs.get(slot) ?? { i: b.npcChair(slot, tt, 'landed') }
  if (!Number.isFinite(ref.i)) return null
  swingFrame(tt, pathFr)
  chairMatrix(pathFr, ref.i, lay, pathMat)
  return buildUnseatPath(b, pathMat)
}

/** V2-A 线 NPC 上下座走线：按 (吊椅下标, 停站窗) 缓存同一数组引用，供 sim 与渲染端复算同位。 */
export const swingNpcWalk: NpcWalk = {
  board(slot, t) {
    const b = bound
    if (!b || !b.load || !Number.isFinite(slot) || !Number.isFinite(t)) return null
    const nChairs = b.lay.nOut + b.lay.nIn
    if (nChairs <= 0) return null
    const n = swingBoardWindow(t, 'seating')
    const i = b.npcChair(slot, t, 'seating')
    if (!Number.isFinite(i)) return null
    const canCache = Number.isInteger(i) && i >= 0 && i < nChairs
    const hit = canCache ? b.boardCache[i] : undefined
    if (hit && hit.n === n) return hit.path
    swingFrame(n * SWING_CYCLE_S + SWING_NPC_REST_S, pathFr)
    chairMatrix(pathFr, i, b.lay, pathMat)
    const path = buildBoardPath(b, b.load, pathMat)
    if (canCache) {
      if (hit) {
        hit.n = n
        hit.path = path
      } else b.boardCache[i] = { n, path }
    }
    return path
  },
  unseat(slot, t) {
    const b = bound
    if (!b || !Number.isFinite(slot) || !Number.isFinite(t)) return null
    const nChairs = b.lay.nOut + b.lay.nIn
    if (nChairs <= 0) return null
    const i = b.npcChair(slot, t, 'landed')
    if (!Number.isFinite(i)) return null
    const n2 = swingBoardWindow(t, 'seating')
    const canCache = Number.isInteger(i) && i >= 0 && i < nChairs
    const hit = canCache ? b.unseatCache[i] : undefined
    if (hit && hit.n === n2) return hit.path
    swingFrame(n2 * SWING_CYCLE_S + SWING_NPC_REST_S, pathFr)
    chairMatrix(pathFr, i, b.lay, pathMat)
    const path = buildUnseatPath(b, pathMat)
    if (canCache) {
      if (hit) {
        hit.n = n2
        hit.path = path
      } else b.unseatCache[i] = { n: n2, path }
    }
    return path
  },
  left: swingLoadLeft,
}

const orbitFr = newSwingFrame()

/** 查询 slot 在 t 时刻对应的吊椅下标（未绑定或无效返回 -1）。 */
export function swingChairOfSlot(slot: number, t: number, stage: 'seating' | 'ride' | 'landed' = 'ride'): number {
  const b = bound
  if (!b || !Number.isFinite(slot) || !Number.isFinite(t)) return -1
  const ref = b.refs.get(slot)
  if (ref && Number.isFinite(ref.i)) return ref.i
  const i = b.npcChair(slot, t, stage)
  return Number.isFinite(i) ? i : -1
}

/**
 * 电影级环绕视角首选吊臂角：对标 dream.flying `flyOrbitYaw`，落在本椅前外侧（+2.14 rad ≈ π − 1.0）。
 * 几何口径：局部 +X 朝中心外侧、−Z 朝前进方向；前外侧吊臂（配合 index.ts orbitM 7.4）
 * 垂直脱离全部 48 把吊椅与伞冠裙檐，正侧方回望玩家鎏金凤凰座、椅后长凤尾流光与完整青花孔雀华盖。
 */
export function swingOrbitYaw(slot: number, t: number): number | null {
  const b = bound
  if (!b || !Number.isFinite(t)) return null
  const i = swingChairOfSlot(slot, t, 'ride')
  if (i < 0) return null
  swingFrame(t, orbitFr)
  const { a } = chairAngle(orbitFr, i, b.lay)
  return wrapPi(a + 2.14)
}
