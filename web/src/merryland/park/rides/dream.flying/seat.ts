/**
 * 高空飞翔分座座位（V1 乘坐流程 `ctx.slot` → 具体飞椅座）：片区 lands/dream/rides.ts 用它替换原单座 localSeat。
 *
 * - 16 只双人飞椅挂在太阳冠转盘上（rides.ts flyingTower 的 swingM：转盘角 flyingAngle + 第 i 臂 + 挂点 5.9 m + 离心外摆 flyingTilt）。
 *   挂点局部系：+x 径向朝外、−z 前进方向；座在挂点下 CH 处，外侧座 x = +0.33、内侧座 x = −0.33（V2-A 起不摆假人，座上是坐进来的人流游客）。
 *   座表：先 16 个外侧空座（从离上座点最近的那只飞椅起，左右交替往两边排），capacity 32 时第 17 人起坐内侧。
 * - 眼位 = 原第一视角座同式（座面上 0.78 m、靠背前），视线朝前进方向略俯；乘坐 / 停稳时完全跟随转盘升降 + 旋转 + 外摆矩阵，
 *   矩阵是相位时钟的解析函数（无数值抖动），第一人称偏航就是转盘角速度本身（峰值 9 rpm），不再额外平滑。
 * - 上座（stage = seating）：上座点在站台西沿、内侧座以内；直线插值会穿过别的飞椅。自带走位：
 *   上座点 → 退到底座鼓与内侧座之间 4.75 m 环形走道 → 沿环走到本座前方 → 走到座前 0.8 m → 坐下。每个 slot 各走各的。
 */
import * as THREE from 'three'
import type {SeatCtx, SeatFn} from '../../life/seats.ts'
import type {UnseatPt} from '../../play/ride-flow.ts'
import flow from './flow.ts'

/** 飞椅几何（rides.ts flyingTower 同名常量的镜像，改那边要同步这里）。 */
export const FLY_N = 16
export const FLY_CH = 6.8
/** 站台台面高（环形站台 0.4 m）。 */
export const FLY_DECK = 0.4
const SEAT_X = 0.33
const EYE_DY = 0.84
const EYE_DZ = -0.04
const LOOK: readonly [number, number, number] = [0, -0.14, -1]
/** 环形走道半径：底座鼓 4.2 m 与内侧座 5.3 m 之间。 */
export const FLY_AISLE_R = 4.75
const FRONT_M = 0.8
const STAND_EYE_M = 1.6
const WALK_MPS = 2.6
const MIN_DUR_S = 0.9
const MAX_DUR_S = 5
const ARC_STEP = 0.2
/**
 * 离座环形走道半径：比上座走道 FLY_AISLE_R 往里收 0.3 m（底座鼓 4.2 + 半身 0.2 之外）——
 * 出口闸南侧那段迷宫隔栏东端正压在 r 4.75 上，走 4.75 会擦过去。
 */
export const FLY_UNSEAT_R = 4.45
/**
 * 站台盒西沿往里 1.3 m（世界 x，flow.ts stationBox 无旋转）：座前点在这条线以西 = 落在上客道 / 上客闸栏（伸进台内到 x 110.67）/
 * 出口栏一带，不绕座前、直接径向回离座走道。
 */
const WEST_IN_X = (flow.stationBox?.x ?? 116.5) - (flow.stationBox?.hw ?? 6.6) + 1.3
/** 停在出口闸口的飞椅（眼位离出口通道起点 ≤ 这么远）：起身直接走进出口（再绕走道会贴着出口闸机箱走）。 */
const NEAR_EXIT_M = 1.5
/** 出口通道起点（世界 xz）：镜像 dress/enclosure 规划出的 exitPath[0]；单测 checkUnseat 互锁，围合改了单测会红。 */
export const FLY_UNSEAT_EXIT: readonly [number, number] = [110.0104, -45.0569]

export interface FlySeatRef {
  /** 飞椅下标 0..15（rides.ts swingM 的 i）。 */
  readonly i: number
  /** 1 = 外侧座，−1 = 内侧座。 */
  readonly side: 1 | -1
}

/** 第 k 个就近偏移：0, +1, −1, +2, −2, …, +8。 */
export const flyOffset = (k: number): number => (k === 0 ? 0 : k % 2 ? (k + 1) / 2 : -k / 2)

/** slot → 座：base = 离上座点最近的飞椅。前 16 人外侧座，再往后内侧。 */
export function flySeatFor(base: number, slot: number): FlySeatRef {
  const s = ((slot % (FLY_N * 2)) + FLY_N * 2) % (FLY_N * 2)
  const k = s % FLY_N
  const i = (((base + flyOffset(k)) % FLY_N) + FLY_N) % FLY_N
  return {i, side: s < FLY_N ? 1 : -1}
}

/** 挂点局部系下的眼位与视线。 */
export function flySeatLocal(r: FlySeatRef): {eye: [number, number, number]; look: [number, number, number]} {
  return {eye: [r.side * SEAT_X, -FLY_CH + EYE_DY, EYE_DZ], look: [LOOK[0], LOOK[1], LOOK[2]]}
}

/**
 * 玩家第一视角视线外偏（rad，V2-CAMFIX 第二段 B，只给镜头；NPC 读座 ctx.npc 照旧正前方）：外侧座视线从前进方向向径向外转 FLY_CAM_OUT。
 * 前一只飞椅在弦上、比切线偏向塔心半个间隔（11.25°），正前看时它的红靠背占第一视角约 1/3；外转 0.6 rad 后它落到左缘外，
 * 画面是园景与外摆天际线。内侧座不转（外转会看进同椅外侧邻座）。
 */
export const FLY_CAM_OUT = 0.6
const CAM_LOOK: readonly [number, number, number] = [Math.sin(FLY_CAM_OUT), LOOK[1], -Math.cos(FLY_CAM_OUT)]
/**
 * 环绕首选吊臂方位（V2-CAMFIX 第二段 B）：座位前方向径向外转 FLY_ORBIT_OUT（挂点局部），镜头在飞椅前外侧看人脸、背后是塔，
 * 不再吊在座后被本椅红靠背挡（原无首选角 = 世界系定向，转盘一转吊臂就转到座后 / 前后椅之间）。
 */
export const FLY_ORBIT_OUT = 1.0

/** 镜头视线（挂点局部）：外侧座外偏 FLY_CAM_OUT，内侧座同座位视线。 */
export function flyCamLook(r: FlySeatRef): readonly [number, number, number] {
  return r.side > 0 ? CAM_LOOK : LOOK
}

/** 挂点矩阵（塔局部系）：rides.ts 的 swingM(t, i, out, tmp)。 */
export type SwingMatrix = (t: number, i: number, out: THREE.Matrix4, tmp: THREE.Matrix4) => void

const wrapPi = (a: number) => Math.atan2(Math.sin(a), Math.cos(a))

/**
 * 上座走位折线（塔局部系 xz，y = 站姿眼高）：上座点 → 走道 → 沿环 → 座前 → （调用方再接座位眼位）。
 * front = 座前点（塔局部 xz）。
 */
export function flyBoardLocal(lx: number, lz: number, front: readonly [number, number]): [number, number, number][] {
  const sy = FLY_DECK + STAND_EYE_M
  const out: [number, number, number][] = [[lx, sy, lz]]
  const a0 = Math.atan2(lz, lx)
  const a1 = Math.atan2(front[1], front[0])
  const R = FLY_AISLE_R
  out.push([Math.cos(a0) * R, sy, Math.sin(a0) * R])
  const da = wrapPi(a1 - a0)
  const n = Math.max(1, Math.ceil(Math.abs(da) / ARC_STEP))
  for (let j = 1; j <= n; j++) {
    const a = a0 + (da * j) / n
    out.push([Math.cos(a) * R, sy, Math.sin(a) * R])
  }
  out.push([front[0], sy, front[1]])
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

export interface FlyBoundView {
  readonly P: THREE.Matrix4
  readonly inv: THREE.Matrix4
  readonly swing: SwingMatrix
  readonly refs: ReadonlyMap<number, FlySeatRef>
  readonly nearest: (t: number) => number
  readonly lastT: number
}

interface FlyBound extends FlyBoundView {
  lastT: number
}
/** 最近一次片区登记（片区每档只登记一次）。 */
let bound: FlyBound | null = null

/** 只读读取最近一次高空飞翔塔身与飞椅矩阵绑定（供本目录 fx / state / index 精确贴合增强层）。 */
export function getFlyBound(): FlyBoundView | null {
  return bound
}

/**
 * 片区登记用。place = 塔 place 矩阵（p.k.m，塔局部 → 园区 root 局部）；swing = 挂点矩阵；load = 上座点世界 xz（null = 不走位，直接贴座）。
 */
export function flyingSeat(place: THREE.Matrix4, swing: SwingMatrix, load: readonly [number, number] | null): SeatFn {
  const P = place.clone()
  const inv = P.clone().invert()
  const m = new THREE.Matrix4()
  const tmp = new THREE.Matrix4()
  const live = new THREE.Vector3()
  const liveF = new THREE.Vector3()
  const a = new THREE.Vector3()
  const b = new THREE.Vector3()
  const walks = new Map<number, Walk>()
  const refs = new Map<number, FlySeatRef>()
  const lastStage = new Map<number, SeatCtx['stage']>()
  const lastT = new Map<number, number>()
  const loadL = load ? new THREE.Vector3(load[0], 0, load[1]).applyMatrix4(inv) : null

  /** 此刻离上座点最近的飞椅（转盘停着时每趟上客窗内不变）。 */
  const nearest = (t: number): number => {
    if (!loadL) return 0
    let best = 0
    let bd = Infinity
    for (let i = 0; i < FLY_N; i++) {
      swing(t, i, m, tmp)
      const d = Math.hypot(m.elements[12] - loadL.x, m.elements[14] - loadL.z)
      if (d < bd) {
        bd = d
        best = i
      }
    }
    return best
  }
  const at = (r: FlySeatRef, t: number, out: THREE.Vector3, f: THREE.Vector3, cam = false) => {
    const s = flySeatLocal(r)
    swing(t, r.i, m, tmp)
    m.premultiply(P)
    out.set(s.eye[0], s.eye[1], s.eye[2]).applyMatrix4(m)
    const l = cam ? flyCamLook(r) : s.look
    f.set(l[0], l[1], l[2]).transformDirection(m)
  }
  const pointAt = (w: Walk, s: number, out: THREE.Vector3) => {
    const p = w.path
    if (s <= 0) return out.copy(p[0])
    for (let i = 1; i < p.length; i++) {
      if (s <= w.cum[i])
        return out.lerpVectors(p[i - 1], p[i], (s - w.cum[i - 1]) / Math.max(1e-6, w.cum[i] - w.cum[i - 1]))
    }
    return out.copy(p[p.length - 1])
  }
  const build = (t: number, r: FlySeatRef): Walk | null => {
    if (!loadL) return null
    // 座前点：挂点局部 (±0.33, ·, −0.8) → 塔局部
    swing(t, r.i, m, tmp)
    const f = new THREE.Vector3(r.side * SEAT_X, -FLY_CH, -FRONT_M).applyMatrix4(m)
    const path = flyBoardLocal(loadL.x, loadL.z, [f.x, f.z]).map(([x, y, z]) =>
      new THREE.Vector3(x, y, z).applyMatrix4(P),
    )
    path.push(live.clone())
    const cum = [0]
    for (let i = 1; i < path.length; i++) cum.push(cum[i - 1] + path[i].distanceTo(path[i - 1]))
    const len = cum[cum.length - 1]
    const dur = THREE.MathUtils.clamp(len / WALK_MPS, MIN_DUR_S, MAX_DUR_S)
    return {path, cum, len, t0: t, dur, lastT: t}
  }

  const state: FlyBound = {P, inv, swing, refs, nearest, lastT: NaN}
  bound = state
  return (t, seat, fwd, ctx) => {
    state.lastT = t
    const stage = ctx?.stage ?? 'ride'
    const slot = ctx?.slot ?? 0
    // 新一趟（进 seating，或这个 slot 久未出现）重新就近分座
    const fresh = (stage === 'seating' && lastStage.get(slot) !== 'seating') || t - (lastT.get(slot) ?? -Infinity) > 1.5
    let ref = refs.get(slot)
    if (!ref || fresh) {
      ref = flySeatFor(nearest(t), slot)
      refs.set(slot, ref)
    }
    lastT.set(slot, t)
    // 玩家（非 NPC 读座）视线走镜头口径 flyCamLook；眼位不变
    at(ref, t, live, liveF, !ctx?.npc)
    let w = walks.get(slot) ?? null
    if (stage === 'seating' && (fresh || !w)) {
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
    if (h > 1e-4)
      fwd
        .set(a.x / h, -0.08, a.z / h)
        .multiplyScalar(k)
        .addScaledVector(liveF, 1 - k)
    else fwd.copy(liveF)
    return true
  }
}

/**
 * 离座走线（V2 上下客框架，世界 xz + 脚离地高）：停稳飞椅眼位 → 座前点 → 4.45 m 离座走道 → 短弧到出口方位 → 出口通道起点（台面上）。
 * 未绑定或停稳时刻无效时返回 null，交框架按旧行为直线过渡。
 * t = 宿主此刻乘坐时钟（停站时刻），座位按它现算；缺省 = 渲染侧最近一次读座时刻 lastT（兼容旧调用 / 单测）。
 */
export function flyingUnseatPath(slot: number, t?: number): readonly UnseatPt[] | null {
  if (!bound) return null
  const tt = t ?? bound.lastT
  if (!Number.isFinite(slot) || !Number.isFinite(tt)) return null
  const {P, inv, swing, refs, nearest} = bound
  const ref = refs.get(slot) ?? flySeatFor(nearest(tt), slot)
  const sm = new THREE.Matrix4()
  const tmp = new THREE.Matrix4()
  swing(tt, ref.i, sm, tmp)
  const s = flySeatLocal(ref)
  const wm = sm.clone().premultiply(P)
  const p0 = new THREE.Vector3(s.eye[0], s.eye[1], s.eye[2]).applyMatrix4(wm)
  // 座前点：挂点局部 (±0.33, −CH, −0.8) → 塔局部（同 build()）
  const front = new THREE.Vector3(ref.side * SEAT_X, -FLY_CH, -FRONT_M).applyMatrix4(sm)
  const exitL = new THREE.Vector3(FLY_UNSEAT_EXIT[0], 0, FLY_UNSEAT_EXIT[1]).applyMatrix4(inv)

  const out: UnseatPt[] = []
  const v = new THREE.Vector3()
  const push = (x: number, z: number, h: number) => {
    const prev = out[out.length - 1]
    if (prev && Math.hypot(x - prev[0], z - prev[1]) < 1e-3) return
    out.push([x, z, Math.max(0, h)])
  }
  const pushLocal = (lx: number, lz: number, h: number) => {
    v.set(lx, 0, lz).applyMatrix4(P)
    push(v.x, v.z, h)
  }

  push(p0.x, p0.z, FLY_DECK)
  if (Math.hypot(p0.x - FLY_UNSEAT_EXIT[0], p0.z - FLY_UNSEAT_EXIT[1]) <= NEAR_EXIT_M) {
    push(FLY_UNSEAT_EXIT[0], FLY_UNSEAT_EXIT[1], FLY_DECK)
    return out
  }
  // 座前点落在西沿带（停在西沿的飞椅悬在上客道 / 闸栏 / 出口栏上方）：不绕座前，直接径向回离座走道
  v.set(front.x, 0, front.z).applyMatrix4(P)
  let aF: number
  if (v.x >= WEST_IN_X) {
    pushLocal(front.x, front.z, FLY_DECK)
    aF = Math.atan2(front.z, front.x)
  } else {
    const e = new THREE.Vector3(s.eye[0], s.eye[1], s.eye[2]).applyMatrix4(sm)
    aF = Math.atan2(e.z, e.x)
  }
  const aE = Math.atan2(exitL.z, exitL.x)
  const R = FLY_UNSEAT_R
  pushLocal(Math.cos(aF) * R, Math.sin(aF) * R, FLY_DECK)
  const da = wrapPi(aE - aF)
  const n = Math.max(1, Math.ceil(Math.abs(da) / ARC_STEP))
  for (let j = 1; j <= n; j++) {
    const a = aF + (da * j) / n
    pushLocal(Math.cos(a) * R, Math.sin(a) * R, FLY_DECK)
  }
  push(FLY_UNSEAT_EXIT[0], FLY_UNSEAT_EXIT[1], FLY_DECK)
  return out
}

const oM = new THREE.Matrix4()
const oTmp = new THREE.Matrix4()
const oD = new THREE.Vector3()
const ORBIT_SIN = Math.sin(FLY_ORBIT_OUT)
const ORBIT_COS = Math.cos(FLY_ORBIT_OUT)

/**
 * 环绕首选吊臂角（世界系 yaw，同 player.yaw：相机在眼位 (sin, ·, cos) 方向）：玩家座（refs 里 slot 的座）的前外侧 FLY_ORBIT_OUT。
 * 时刻取渲染侧最近一次读座 lastT（座位矩阵与镜头同帧）；未登记 / 该 slot 没读过座 / 时刻无效 → null（无首选角，同改前）。零分配。
 */
export function flyOrbitYaw(slot: number, _t = 0): number | null {
  const st = bound
  if (!st || !Number.isFinite(st.lastT)) return null
  const r = st.refs.get(slot)
  if (!r) return null
  st.swing(st.lastT, r.i, oM, oTmp)
  oM.premultiply(st.P)
  oD.set(ORBIT_SIN, 0, -ORBIT_COS).transformDirection(oM)
  const h = Math.hypot(oD.x, oD.z)
  return h > 1e-6 ? Math.atan2(oD.x, oD.z) : null
}
