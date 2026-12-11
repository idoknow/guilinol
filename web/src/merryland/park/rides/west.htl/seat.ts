/**
 * 轰天雷分座座位（V1 乘坐流程 `ctx.slot` → 具体座）：片区 lands/west/rides.ts 用它替换原单座 boneSeat。
 *
 * - 座架 = U 形紫框：前 4 座朝 +z、左右各 6 座朝外（rides.ts hongtianlei 同名常量的镜像，改那边要同步这里）。
 *   V2-A 起不摆假人：两档 16 座全给（= capacity），座上是坐进来的人流游客。
 *   眼位 = 座面 + 0.82、靠背前 0.02 m（与原登记座同高），视线朝座位朝向略俯。
 * - V2 台阶互换（修旧版左前下台横穿上客引道）：左前台阶上客、正前台阶下客。
 * - 上座（stage = seating）：上座点在左前台阶内侧台面；直线插值会穿座架角柱和前排护杠。自带走位：
 *   上座点 → 台面前沿（让开 U 框角柱）→ 侧座沿座架外侧 3.15 m 走到本座正前 → 坐下。每个 slot 各走各的。
 * - 乘坐 / 停稳：座位随座架升降（rideBone 同一 lift 矩阵 × 眼位），弹射 / 失重时贴座不悬空。
 */
import * as THREE from 'three'
import type { SeatCtx, SeatFn } from '../../life/seats.ts'
import type { UnseatPt } from '../../play/ride-flow.ts'

/** 座架参数（rides.ts 同名常量的镜像）。 */
export const HTL_DECK = 0.6
const IN = 1.95
const SEAT_Y = HTL_DECK + 0.47
const SEAT_D = IN + 0.42
export const HTL_XS = [-1.3, -0.43, 0.43, 1.3] as const
export const HTL_ZS = [-1.55, -0.93, -0.31, 0.31, 0.93, 1.55] as const
const EYE_UP = 0.82
const STAND_EYE_M = 1.6
const WALK_MPS = 2.4
const MIN_DUR_S = 0.9
const MAX_DUR_S = 4.5
/** 侧座外侧走道（离塔心）与前沿走道 z。 */
const AISLE = 3.15
const FRONT_Z = 3.05
/** 正前出站台阶左半离座节点（塔局部 xz）：台内 → 台沿 → 台阶脚地面（z 4.79→5.45 线性降高，z 4.8–5.1 段 ≥ 0.3 不陷踏步）。 */
const FRONT_STAIR_X = -0.9
const FRONT_STAIR_TOP: readonly [number, number] = [FRONT_STAIR_X, 4.5]
const FRONT_STAIR_EDGE: readonly [number, number] = [FRONT_STAIR_X, 4.79]
const FRONT_STAIR_FOOT: readonly [number, number] = [FRONT_STAIR_X, 5.45]
/** 出口通道起点（世界 xz）：镜像 dress/enclosure 规划出的 exitPath[0]；单测 checkUnseat 互锁，围合改了单测会红。 */
export const HTL_UNSEAT_EXIT: readonly [number, number] = [214.2782, -26.5581]

export interface HtlSeatRef {
  /** 0 = 前排（朝 +z），−1 = 左侧（朝 −x），1 = 右侧（朝 +x）。 */
  readonly side: -1 | 0 | 1
  /** 前排 = HTL_XS 下标，侧排 = HTL_ZS 下标。 */
  readonly i: number
}

/** rides.ts 的绘制序号 n（前 4 → 左 6 → 右 6）。 */
export const htlSeatIndex = (r: HtlSeatRef): number => (r.side === 0 ? r.i : r.side < 0 ? 4 + r.i : 10 + r.i)

/** 座表（16 座 = capacity，两档同）：首座（前排左二，原第一视角座）第一，其次前排、左、右。 */
export function htlSeatList(): HtlSeatRef[] {
  const all: HtlSeatRef[] = []
  for (const i of [1, 2, 0, 3]) all.push({ side: 0, i })
  for (const side of [-1, 1] as const) for (let i = 0; i < 6; i++) all.push({ side, i })
  return all
}

/** slot 超出座数：取模复用（capacity 16 = 座数，正常不会发生）。 */
/** 座位号先取整再回绕（整数座位号与原式逐位一致；非整数不再取到 undefined）。 */
export const htlSeatFor = (list: readonly HtlSeatRef[], slot: number): HtlSeatRef => list[((Math.floor(slot) % list.length) + list.length) % list.length]

/**
 * 座位眼位 + 视线（塔局部系，座架未升起时）。
 * 移动端长椅的黄护杠在座前 0.17–0.35 m、座上 0.54–0.70 m，原眼位看出去下半屏全是护杠：眼位前探 0.35 m、抬 0.06 m 越过护杠。
 */
export function htlSeatLocal(r: HtlSeatRef, desk = true): { eye: [number, number, number]; look: [number, number, number] } {
  const y = SEAT_Y + EYE_UP + (desk ? 0 : 0.06)
  const d = SEAT_D - 0.02 + (desk ? 0 : 0.35)
  if (r.side === 0) return { eye: [HTL_XS[r.i], y, d], look: [0, -0.12, 1] }
  const e = r.side
  return { eye: [e * d, y, -e * HTL_ZS[r.i]], look: [e, -0.12, 0] }
}

/** 上座走位折线（塔局部系，站姿眼位）：上座点 → 前沿 → （侧座）外侧走道 → 本座正前。 */
export function htlBoardLocal(lx: number, lz: number, r: HtlSeatRef): [number, number, number][] {
  const sy = HTL_DECK + STAND_EYE_M
  const out: [number, number, number][] = [[lx, sy, lz]]
  if (r.side === 0) {
    const x = HTL_XS[r.i]
    out.push([x, sy, FRONT_Z])
    out.push([x, sy, SEAT_D + 0.45])
  } else {
    const e = r.side
    const z = -e * HTL_ZS[r.i]
    out.push([e * AISLE, sy, FRONT_Z])
    out.push([e * AISLE, sy, z])
    out.push([e * (SEAT_D + 0.45), sy, z])
  }
  return out
}

interface Walk {
  readonly path: THREE.Vector3[]
  readonly cum: number[]
  readonly len: number
  readonly t0: number
  readonly dur: number
  lastT: number
}

const smooth = (u: number) => u * u * (3 - 2 * u)

interface HtlBound {
  readonly rest: THREE.Matrix4
  readonly lift: (t: number, out: THREE.Matrix4) => void
  readonly desk: boolean
  readonly list: readonly HtlSeatRef[]
  lastT: number
}
/** 最近一次片区登记（片区每档只登记一次）。 */
let bound: HtlBound | null = null

/**
 * 片区登记用。rest = 塔 place 矩阵（rideStatic 骨原点），lift = 座架升降 pose；load = 上座点世界 xz（null = 不走位，直接贴座）。
 */
export function htlSeat(
  rest: THREE.Matrix4,
  lift: (t: number, out: THREE.Matrix4) => void,
  desk: boolean,
  load: readonly [number, number] | null,
): SeatFn {
  const list = htlSeatList()
  const r0 = rest.clone()
  const inv = r0.clone().invert()
  const m = new THREE.Matrix4()
  const live = new THREE.Vector3()
  const liveF = new THREE.Vector3()
  const a = new THREE.Vector3()
  const b = new THREE.Vector3()
  const walks = new Map<number, Walk>()
  const lastStage = new Map<number, SeatCtx['stage']>()

  const at = (ref: HtlSeatRef, t: number, out: THREE.Vector3, f: THREE.Vector3) => {
    const s = htlSeatLocal(ref, desk)
    m.identity()
    lift(t, m)
    m.premultiply(r0)
    out.set(s.eye[0], s.eye[1], s.eye[2]).applyMatrix4(m)
    f.set(s.look[0], s.look[1], s.look[2]).transformDirection(m)
  }
  const pointAt = (w: Walk, s: number, out: THREE.Vector3) => {
    const p = w.path
    if (s <= 0) return out.copy(p[0])
    for (let i = 1; i < p.length; i++) {
      if (s <= w.cum[i]) return out.lerpVectors(p[i - 1], p[i], (s - w.cum[i - 1]) / Math.max(1e-6, w.cum[i] - w.cum[i - 1]))
    }
    return out.copy(p[p.length - 1])
  }
  const build = (t: number, ref: HtlSeatRef): Walk | null => {
    if (!load) return null
    const lp = new THREE.Vector3(load[0], 0, load[1]).applyMatrix4(inv)
    const path = htlBoardLocal(lp.x, lp.z, ref).map(([x, y, z]) => new THREE.Vector3(x, y, z).applyMatrix4(r0))
    path.push(live.clone())
    const cum = [0]
    for (let i = 1; i < path.length; i++) cum.push(cum[i - 1] + path[i].distanceTo(path[i - 1]))
    const len = cum[cum.length - 1]
    const dur = THREE.MathUtils.clamp(len / WALK_MPS, MIN_DUR_S, MAX_DUR_S)
    return { path, cum, len, t0: t, dur, lastT: t }
  }

  const state: HtlBound = { rest: r0, lift, desk, list, lastT: NaN }
  bound = state
  return (t, seat, fwd, ctx) => {
    state.lastT = t
    const stage = ctx?.stage ?? 'ride'
    const slot = ctx?.slot ?? 0
    const ref = htlSeatFor(list, slot)
    at(ref, t, live, liveF)
    let w = walks.get(slot) ?? null
    if (stage === 'seating' && (lastStage.get(slot) !== 'seating' || !w || t - w.lastT > 1.5)) {
      w = build(t, ref)
      if (w) walks.set(slot, w)
      else walks.delete(slot)
    }
    lastStage.set(slot, stage)
    if (w) w.lastT = t
    const tau = w ? (t - w.t0) / w.dur : 1
    if (!w || tau >= 1 || stage !== 'seating') {
      if (stage !== 'seating') walks.delete(slot)
      seat.copy(live)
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
    else fwd.copy(liveF)
    return true
  }
}

/**
 * 离座走线（V2 上下客框架，世界 xz + 脚离地高）：左前台阶上客、正前台阶下客（旧版左前下台横穿上客引道）。
 * 停稳座位眼位 → 绕开 U 框角柱与左前上客点 → 正前台阶左半下台 → 出口通道起点。
 * 未绑定或停稳时刻无效时返回 null，交框架按旧行为直线过渡。
 * t = 宿主此刻乘坐时钟（停站时刻），座位按它现算；缺省 = 渲染侧最近一次读座时刻 lastT（兼容旧调用 / 单测）。
 */
export function htlUnseatPath(slot: number, t?: number): readonly UnseatPt[] | null {
  if (!bound) return null
  const tt = t ?? bound.lastT
  if (!Number.isFinite(slot) || !Number.isFinite(tt)) return null
  const { rest, lift, desk, list } = bound
  const ref = htlSeatFor(list, slot)
  const s = htlSeatLocal(ref, desk)
  const m = new THREE.Matrix4()
  lift(tt, m)
  m.premultiply(rest)
  const p0 = new THREE.Vector3(s.eye[0], s.eye[1], s.eye[2]).applyMatrix4(m)

  const out: UnseatPt[] = []
  const v = new THREE.Vector3()
  const push = (x: number, z: number, h: number) => {
    const prev = out[out.length - 1]
    if (prev && Math.hypot(x - prev[0], z - prev[1]) < 1e-3) return
    out.push([x, z, Math.max(0, h)])
  }
  const pushLocal = (lx: number, lz: number, h: number) => {
    v.set(lx, 0, lz).applyMatrix4(rest)
    push(v.x, v.z, h)
  }

  push(p0.x, p0.z, HTL_DECK)
  if (ref.side === 0) {
    const x = HTL_XS[ref.i]
    pushLocal(x, SEAT_D + 0.45, HTL_DECK)
    pushLocal(x, FRONT_Z, HTL_DECK)
  } else if (ref.side < 0) {
    const z = -ref.side * HTL_ZS[ref.i]
    pushLocal(-(SEAT_D + 0.45), z, HTL_DECK)
    pushLocal(-AISLE, z, HTL_DECK)
    // 左前口现为上客点 (-2.9, 2.9)，与左前角柱间距仅 0.75 m；改经塔后走道绕到右侧再到正前台阶，离上客线 ≥ 1.35 m
    pushLocal(-AISLE, -2.5, HTL_DECK)
    pushLocal(-2.5, -AISLE, HTL_DECK)
    pushLocal(2.5, -AISLE, HTL_DECK)
    pushLocal(AISLE, -2.5, HTL_DECK)
    pushLocal(AISLE, 2.2, HTL_DECK)
    pushLocal(2.6, 2.85, HTL_DECK)
  } else {
    const z = -ref.side * HTL_ZS[ref.i]
    pushLocal(SEAT_D + 0.45, z, HTL_DECK)
    pushLocal(AISLE, z, HTL_DECK)
    pushLocal(AISLE, 2.2, HTL_DECK)
    // 绕开 U 框右前角柱
    pushLocal(2.6, 2.85, HTL_DECK)
  }
  pushLocal(FRONT_STAIR_TOP[0], FRONT_STAIR_TOP[1], HTL_DECK)
  pushLocal(FRONT_STAIR_EDGE[0], FRONT_STAIR_EDGE[1], HTL_DECK)
  pushLocal(FRONT_STAIR_FOOT[0], FRONT_STAIR_FOOT[1], 0)
  push(HTL_UNSEAT_EXIT[0], HTL_UNSEAT_EXIT[1], 0)
  return out
}
