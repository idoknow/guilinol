/**
 * 惊声尖叫分座座位（V1 乘坐流程 `ctx.slot` → 圆盘上的具体座）：片区 lands/dream/rides.ts 用它替换原 0 号单座 boneSeat。
 *
 * - 座环：圆盘 24 座朝外（rides.ts screamSwing 的 NS，改那边要同步这里），座心半径 DR − 0.35；24 座 = capacity（V2-A 起不摆假人，座上是坐进来的人流游客）。
 *   座表：按「停稳时离上座台阶最近」排序——同批的人从台阶口往两边坐开，人多了才绕到背面。
 *   每个 slot 上座那一刻冻结座号（停稳时圆盘角固定），之后跟着圆盘转；连坐几轮不换座。
 * - 眼位：座环外沿内 0.21 m（EYE_R = 座心 + 0.14 = 3.39 m，避开过肩黄护杠与邻座）、座面上 0.88 m，
 *   位置跟摆臂矩阵（rest · Rz(摆) · Ry(自转)）走，贴座不悬空。
 * - 防晕：视线水平朝向只跟自转（朝外看，匀速 5 → 11 rpm，解析无抖），摆动只给俯仰：静止平视微低 0.02 rad，
 *   增益随摆幅 0.4 → 1.0 展开、限 ±0.44 rad（合成 |俯仰| ≤ 0.46，仰看峰林天空 / 俯冲感受悬空）；
 *   不跟 ±110° 摆的翻滚 / 倒立，也不会在顶点把朝向翻到身后。相机本身再做 0.25 s 指数平滑、无横滚。
 * - 上座（stage = seating）：上座点在前台入口台阶脚；直线插值会穿台面与圆盘。自带走位：
 *   上座点 → 台阶脚 → 台阶顶 → 沿前台走到离本座最近处 → （近半圈）直接跨进座 /（远半圈）踏上盘面沿 2.65 m 内圈走到本座 → 坐下。
 * - 下客走位 screamUnseatPath（PLAN.md 遗留 1）：座位脚点 → （远半圈）2.65 m 内圈短弧绕过中柱到前台西侧
 *   → 前台步行线 → 西端出口台阶顶 → 台阶脚（= flow.unload），不再直线穿盘面中柱；screamUnseatLocal 是纯函数局部版。
 * - 环绕机位 screamOrbitYaw：斜前 36° 大景角（框整台摆动面 + 背后城堡远山，避开 A 字架正侧梁盲区）。
 */
import * as THREE from 'three'
import { MLD_SITES } from '../../../contract.ts'
import { SCREAM_GO, SCREAM_STOP, SCREAM_SWING_CYCLE, screamSwingSpin } from './timing.ts'
import type { SeatCtx, SeatFn } from '../../life/seats.ts'
import { groundHeight } from '../../terrain.ts'
import flow from './flow.ts'

/** 摆锤几何（spec SCREAM_RIG + rides.ts screamSwing 同名常量的镜像）。 */
export const SCREAM_NS = 24
const PIVOT_Y = 16.0
const ARM_L = 14.5
const DISC_R = 3.6
const SEAT_R = DISC_R - 0.35
const EYE_R = SEAT_R + 0.14
const EYE_Y = -ARM_L + 0.46 + 0.88
/** 盘面顶（摆臂局部）。 */
const DISC_TOP = -ARM_L + 0.4
/** 前台（rest 局部：u 横向，v 朝园路；rest 原点 = 枢轴，place 的 Z0 = −3 已扣掉）。 */
const DECK_Y = 0.9
const STAIR_U = 2.6
const STAIR_FOOT_V = 7.75
const STAIR_TOP_V = 6.5
const DECK_WALK_V = 5.2
const DECK_U_MAX = 4.3
const RING_R = 2.65
const STAND_EYE_M = 1.6
const WALK_MPS = 2.6
const FAST_MPS = 4.5
const MIN_DUR_S = 0.9
const LOOK_M = 1.6
const NEAR_RAD = 0.55
const PITCH_K = 0.4
/** 俯仰增益随摆幅展开的增量（满幅时 PITCH_K + PITCH_AMP_K = 1.0）。 */
const PITCH_AMP_K = 0.6
const PITCH_MAX = 0.44
const DIP = 0.02
/** 视线离身体朝前最多偏多少（rad）：12-10 实测满幅时视线锁水平 → 相对身体偏 80°+，镜头看进自己腿、手臂和压杠。 */
const REL_MAX = 0.6
/** 俯仰硬上限（rad）：不过天顶，lookAt 不翻、航向不甩。 */
const PITCH_CAP = 1.3
/** 西端出口台阶（rest 局部 u）；内圈下客弧的出口侧切入点。 */
const EXIT_U = -3.8
const EXIT_RING_U = -1.2
/** 盘面顶离地脚高（枢轴 16 m + 盘面顶局部 −14.1 m）。 */
const DISC_FOOT_H = PIVOT_Y + DISC_TOP
/** 环绕机位偏离前台正前的角度（斜前 36°，避开 A 字架正侧梁盲区）。 */
const ORBIT_OFF = (36 * Math.PI) / 180
/** 停摆窗：c ∈ [90, 114) ∪ [0, 12)（timing.ts：c ≥ 90 停稳，c < 12 未起摆）。 */
const STOP_FROM = SCREAM_STOP
const GO_AT = SCREAM_GO

const wrapPi = (a: number) => Math.atan2(Math.sin(a), Math.cos(a))
const seatAngle = (i: number) => (i / SCREAM_NS) * Math.PI * 2

/** 停稳剩余秒（摆动中 = 0）。 */
export function screamStopLeft(t: number): number {
  const C = SCREAM_SWING_CYCLE.cycle
  const c = ((t % C) + C) % C
  if (c >= STOP_FROM) return C - c + GO_AT
  return c < GO_AT ? GO_AT - c : 0
}

/** 本轮停稳时的圆盘角：停稳窗内 = 当前角（不变）；摆动中 = 本轮起摆前那段停稳角（同批上座时的角）。 */
export function screamStopSpin(t: number): number {
  const C = SCREAM_SWING_CYCLE.cycle
  const n = Math.floor(t / C)
  const c = t - n * C
  return c >= GO_AT && c < STOP_FROM ? screamSwingSpin(n * C + 1) : screamSwingSpin(t)
}

/** 座表：spin = 停稳时圆盘角，entry = 上座台阶口方位（rest 局部 atan2(u, v)）。24 座按离台阶口角距排序。 */
export function screamSeatList(spin: number, entry: number): number[] {
  const d = (i: number) => Math.abs(wrapPi(seatAngle(i) + spin - entry))
  return Array.from({ length: SCREAM_NS }, (_, i) => i).sort((a, b) => d(a) - d(b) || a - b)
}

/** 座位眼位与视线（摆臂局部，自转前）。 */
export function screamSeatLocal(i: number): { eye: [number, number, number]; look: [number, number, number] } {
  const a = seatAngle(i)
  return { eye: [Math.sin(a) * EYE_R, EYE_Y, Math.cos(a) * EYE_R], look: [Math.sin(a), -DIP, Math.cos(a)] }
}

/** 上座走位折线（rest 局部，y = 眼高）：上座点 (lx, lz) → 台阶 → 前台 → 盘面内圈 → 座前。phi = 本座停稳方位。 */
export function screamBoardLocal(lx: number, lz: number, phi: number): [number, number, number][] {
  const ground = -PIVOT_Y + STAND_EYE_M
  const deck = -PIVOT_Y + DECK_Y + STAND_EYE_M
  const disc = DISC_TOP + STAND_EYE_M
  const su = Math.sin(phi) * EYE_R
  const pts: [number, number, number][] = [
    [lx, ground, lz],
    [STAIR_U, ground, STAIR_FOOT_V],
    [STAIR_U, deck, STAIR_TOP_V],
  ]
  if (Math.abs(wrapPi(phi)) < NEAR_RAD) {
    pts.push([Math.max(-DECK_U_MAX, Math.min(DECK_U_MAX, su)), deck, DECK_WALK_V])
  } else {
    const u0 = Math.max(-DECK_U_MAX, Math.min(DECK_U_MAX, Math.sign(phi) * 1.2))
    pts.push([u0, deck, DECK_WALK_V])
    const a0 = Math.atan2(u0, RING_R)
    pts.push([Math.sin(a0) * RING_R, disc, Math.cos(a0) * RING_R])
    const da = wrapPi(phi - a0)
    const n = Math.max(1, Math.ceil(Math.abs(da) / 0.2))
    for (let j = 1; j <= n; j++) {
      const a = a0 + (da * j) / n
      pts.push([Math.sin(a) * RING_R, disc, Math.cos(a) * RING_R])
    }
  }
  return pts.filter((p, k) => k === 0 || Math.hypot(p[0] - pts[k - 1][0], p[1] - pts[k - 1][1], p[2] - pts[k - 1][2]) > 1e-3)
}

/** 第一视角视线（rest 局部）：水平朝向 = 座位自转后的朝外方向（不甩航向、无横滚）；俯仰先按防晕算法
 * （摆角在该方向上的分量 × 随摆幅展开的增益 0.4 → 1.0，限 ±0.44 rad 再减 0.02），再夹进身体朝前仰角 ± REL_MAX，
 * 总俯仰 ≤ PITCH_CAP。小摆幅时看地平线，满幅时跟着身体仰向天 / 俯向地，不会看进自己腿和压杠。 */
export function screamLook(i: number, spin: number, swing: number, out: THREE.Vector3): THREE.Vector3 {
  const h = seatAngle(i) + spin
  const hx = Math.sin(h)
  const hz = Math.cos(h)
  const raw = Math.asin(Math.max(-1, Math.min(1, Math.sin(swing) * hx)))
  const amp = Math.min(1, Math.abs(swing) / SCREAM_SWING_CYCLE.amp)
  const gain = PITCH_K + PITCH_AMP_K * amp
  let p = Math.max(-PITCH_MAX, Math.min(PITCH_MAX, raw * gain)) - DIP
  // 身体朝前 B = Rz(swing)·(hx, 0, hz) 在「航向—竖直」平面里的仰角 e（满幅可过 90°，即仰过头顶）；视线不离 e 超过 REL_MAX
  const e = Math.atan2(hx * Math.sin(swing), hx * hx * Math.cos(swing) + hz * hz)
  p = Math.max(e - REL_MAX, Math.min(e + REL_MAX, p))
  p = Math.max(-PITCH_CAP, Math.min(PITCH_CAP, p))
  return out.set(hx * Math.cos(p), Math.sin(p), hz * Math.cos(p))
}

/**
 * 下客走位纯函数（rest 局部，返回 [u, v, 离地脚高 m]）：座位眼位下方脚点（盘面 1.9 m）→
 * 近半圈直接跨到前台步行线 / 远半圈沿 2.65 m 内圈短弧绕过中柱到前台西侧 → 前台步行线（v 5.2，0.9 m）→
 * 西端出口台阶顶 (−3.8, 6.5, 0.9 m) → 台阶脚 (−3.8, 7.75, 0 m)。phi = 本座停稳方位（seatAngle + 停稳圆盘角）。
 * 全程离中柱 r ≥ 2.4 m、逐段连续（单段 < 6 m）。
 */
export function screamUnseatLocal(phi: number): [number, number, number][] {
  const su = Math.sin(phi) * EYE_R
  const pts: [number, number, number][] = [[su, Math.cos(phi) * EYE_R, DISC_FOOT_H]]
  const push = (u: number, v: number, h: number) => {
    const p = pts[pts.length - 1]
    if (Math.hypot(u - p[0], v - p[1], h - p[2]) > 1e-3) pts.push([u, v, h])
  }
  if (Math.abs(wrapPi(phi)) < NEAR_RAD) {
    push(Math.max(-DECK_U_MAX, Math.min(DECK_U_MAX, su)), DECK_WALK_V, DECK_Y)
  } else {
    push(Math.sin(phi) * RING_R, Math.cos(phi) * RING_R, DISC_FOOT_H)
    const a0 = Math.atan2(EXIT_RING_U, RING_R)
    const da = wrapPi(a0 - phi)
    const n = Math.max(1, Math.ceil(Math.abs(da) / 0.2))
    for (let j = 1; j <= n; j++) {
      const a = phi + (da * j) / n
      push(Math.sin(a) * RING_R, Math.cos(a) * RING_R, DISC_FOOT_H)
    }
    push(EXIT_RING_U, DECK_WALK_V, DECK_Y)
  }
  push(EXIT_U, DECK_WALK_V, DECK_Y)
  push(EXIT_U, STAIR_TOP_V, DECK_Y)
  push(EXIT_U, STAIR_FOOT_V, 0)
  return pts
}

interface ScreamBound {
  rest: THREE.Matrix4
  seats: Map<number, number>
  entry: number
  lastT: number
}
/** 片区登记时绑定（多次调用以最后一次生效，同 china.swing）；未绑定时按站点常量自建 rest。 */
let bound: ScreamBound | null = null
let fallbackRest: THREE.Matrix4 | null = null

function unseatRest(): THREE.Matrix4 {
  if (bound) return bound.rest
  if (!fallbackRest) {
    const s = MLD_SITES.screamSwing
    const m = new THREE.Matrix4().makeRotationY(flow.stationBox?.rot ?? 0)
    m.setPosition(s.x, groundHeight(s.x, s.z) + PIVOT_Y, s.z)
    fallbackRest = m.multiply(new THREE.Matrix4().makeTranslation(0, 0, -3))
  }
  return fallbackRest
}

function unseatEntry(r: THREE.Matrix4): number {
  if (bound) return bound.entry
  if (!flow.load) return 0
  const lp = new THREE.Vector3(flow.load[0], 0, flow.load[1]).applyMatrix4(r.clone().invert())
  return Math.atan2(lp.x, lp.z)
}

/** 枢轴世界矩阵（root 局部 = 园区局部；片区登记过就用登记的，没登记按站点常量自建）。骑手 rider.ts 用。 */
export function screamRest(): THREE.Matrix4 {
  return unseatRest()
}

/** slot 本趟座号（同 screamSeat 进 seating 时的 pick：停站窗里圆盘不转，同窗内任何时刻算出来都一样）。 */
export function screamSeatFor(slot: number, t: number): number {
  const list = screamSeatList(screamStopSpin(t), unseatEntry(unseatRest()))
  const s = Number.isFinite(slot) ? Math.floor(slot) : 0
  return list[((s % list.length) + list.length) % list.length]
}

/**
 * 下客走线（世界 [x, z, 离地脚高 m]）：停稳座位脚点 → 内圈弧绕中柱 → 前台 → 西端出口台阶脚（= flow.unload）。
 * t = 此刻乘坐时钟（停站时刻）；缺省 = 最近一次读座时刻。座号优先取上座时冻结的座，没有就按停稳座表回绕。
 */
export function screamUnseatPath(slot: number, t?: number): readonly [number, number, number][] {
  let tt = t ?? bound?.lastT ?? 0
  if (!Number.isFinite(tt)) tt = 0
  const r = unseatRest()
  const spin = screamStopSpin(tt)
  const list = screamSeatList(spin, unseatEntry(r))
  const s = Number.isFinite(slot) ? Math.floor(slot) : 0
  const i = bound?.seats.get(slot) ?? list[((s % list.length) + list.length) % list.length]
  const p = new THREE.Vector3()
  return screamUnseatLocal(seatAngle(i) + spin).map(([u, v, h]) => {
    p.set(u, 0, v).applyMatrix4(r)
    return [p.x, p.z, h] as [number, number, number]
  })
}

/** 环绕首选吊臂角（同 player.yaw）：前台正前偏东 36° 斜前大景，框整台 30 m 摆动面 + 背后梦幻城堡与远山；整台几何固定，与 slot / t 无关。 */
export function screamOrbitYaw(slot: number, t: number): number {
  return wrapPi((flow.stationBox?.rot ?? 0) + ORBIT_OFF)
}

const smooth = (x: number) => x * x * (3 - 2 * x)

interface Walk {
  path: THREE.Vector3[]
  cum: number[]
  len: number
  t0: number
  dur: number
  lastT: number
  end0: THREE.Vector3
}

/**
 * 片区登记用。rest = 枢轴世界矩阵（root 局部系）；pose = 摆臂姿态（Rz(摆) · Ry(自转)）；swing / spin = 相位函数；
 * load = 上座点世界 xz（flow 配置；null = 不走台阶，直接贴座）。
 */
export function screamSeat(
  rest: THREE.Matrix4,
  pose: (t: number, out: THREE.Matrix4) => void,
  swing: (t: number) => number,
  desk: boolean,
  load: readonly [number, number] | null,
): SeatFn {
  const r = rest.clone()
  const inv = r.clone().invert()
  const rot = new THREE.Matrix4().extractRotation(r)
  const m = new THREE.Matrix4()
  const live = new THREE.Vector3()
  const liveF = new THREE.Vector3()
  const a = new THREE.Vector3()
  const b = new THREE.Vector3()
  const lp = load ? new THREE.Vector3(load[0], 0, load[1]).applyMatrix4(inv) : null
  const entry = lp ? Math.atan2(lp.x, lp.z) : 0
  const seats = new Map<number, number>()
  const walks = new Map<number, Walk>()
  const lastStage = new Map<number, SeatCtx['stage']>()
  const state: ScreamBound = { rest: r, seats, entry, lastT: Number.NaN }
  bound = state

  const at = (i: number, t: number, out: THREE.Vector3, f?: THREE.Vector3) => {
    const s = screamSeatLocal(i)
    m.identity()
    pose(t, m)
    m.premultiply(r)
    out.set(s.eye[0], s.eye[1], s.eye[2]).applyMatrix4(m)
    if (f) screamLook(i, screamSwingSpin(t), swing(t), f).transformDirection(rot)
  }
  const pointAt = (w: Walk, s: number, out: THREE.Vector3) => {
    const p = w.path
    if (s <= 0) return out.copy(p[0])
    for (let k = 1; k < p.length; k++) {
      if (s <= w.cum[k]) return out.lerpVectors(p[k - 1], p[k], (s - w.cum[k - 1]) / Math.max(1e-6, w.cum[k] - w.cum[k - 1]))
    }
    return out.copy(p[p.length - 1])
  }
  const pick = (slot: number, t: number) => {
    const list = screamSeatList(screamStopSpin(t), entry)
    return list[((Math.floor(slot) % list.length) + list.length) % list.length]
  }
  const build = (t: number, i: number): Walk | null => {
    if (!lp) return null
    const end0 = new THREE.Vector3()
    at(i, t, end0)
    const phi = seatAngle(i) + screamSwingSpin(t)
    const path = screamBoardLocal(lp.x, lp.z, phi).map(([x, y, z]) => new THREE.Vector3(x, y, z).applyMatrix4(r))
    path.push(end0.clone())
    const cum = [0]
    for (let k = 1; k < path.length; k++) cum.push(cum[k - 1] + path[k].distanceTo(path[k - 1]))
    const len = cum[cum.length - 1]
    const dur = Math.max(MIN_DUR_S, len / FAST_MPS, Math.min(len / WALK_MPS, screamStopLeft(t) - 0.5))
    return { path, cum, len, t0: t, dur, lastT: t, end0 }
  }

  return (t, seat, fwd, ctx) => {
    state.lastT = t
    const stage = ctx?.stage ?? 'ride'
    const slot = ctx?.slot ?? 0
    const enter = stage === 'seating' && lastStage.get(slot) !== 'seating'
    let i = seats.get(slot)
    if (i === undefined || enter) {
      i = pick(slot, t)
      seats.set(slot, i)
    }
    at(i, t, live, liveF)
    let w = walks.get(slot) ?? null
    if (stage === 'seating' && (enter || !w || t - w.lastT > 1.5)) {
      w = build(t, i)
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
    const tc = Math.max(0, tau)
    const u = 0.5 * tc + 0.5 * smooth(tc)
    const s = u * w.len
    pointAt(w, s, seat)
    seat.addScaledVector(b.subVectors(live, w.end0), u)
    pointAt(w, Math.min(w.len, s + LOOK_M), a)
    a.sub(pointAt(w, s, b))
    const h = Math.hypot(a.x, a.z)
    const dir = h > 1e-4 ? b.set(a.x / h, THREE.MathUtils.clamp(a.y / h, -0.3, 0.45) * 0.5 - 0.08, a.z / h) : b.copy(liveF)
    const k = THREE.MathUtils.clamp((w.len - s) / LOOK_M, 0, 1)
    fwd.copy(liveF).normalize().multiplyScalar(1 - k).addScaledVector(dir, k)
    return true
  }
}
