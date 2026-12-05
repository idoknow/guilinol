/**
 * 惊声尖叫分座座位（V1 乘坐流程 `ctx.slot` → 圆盘上的具体座）：片区 lands/dream/rides.ts 用它替换原 0 号单座 boneSeat。
 *
 * - 座环：圆盘 24 座朝外（rides.ts screamSwing 的 NS，改那边要同步这里），座心半径 DR − 0.35；桌面档 i % 3 === 2 坐假人，其余 16 座空着。
 *   座表：先空座、后假人座，各自按「停稳时离上座台阶最近」排序——同批的人从台阶口往两边坐开，人多了才绕到背面。
 *   每个 slot 上座那一刻冻结座号（停稳时圆盘角固定），之后跟着圆盘转；连坐几轮不换座。
 * - 眼位 = 原 0 号第一视角座同式（座面上 0.84 m、靠背前 0.04 m），位置跟摆臂矩阵（rest · Rz(摆) · Ry(自转)）走，贴座不悬空。
 * - 防晕：视线水平朝向只跟自转（朝外看，匀速 5 → 11 rpm，解析无抖），摆动只给压缩后的俯仰（× 0.4，限 ±0.42 rad）；
 *   不跟 ±110° 摆的翻滚 / 倒立，也不会在顶点把朝向翻到身后。相机本身再做 0.25 s 指数平滑、无横滚。
 * - 上座（stage = seating）：上座点在前台入口台阶脚；直线插值会穿台面与圆盘。自带走位：
 *   上座点 → 台阶脚 → 台阶顶 → 沿前台走到离本座最近处 → （近半圈）直接跨进座 /（远半圈）踏上盘面沿 2.65 m 内圈走到本座 → 坐下。
 */
import * as THREE from 'three'
import { SCREAM_SWING_CYCLE, screamSwingSpin } from '../../life/ride-phase.ts'
import type { SeatCtx, SeatFn } from '../../life/seats.ts'

/** 摆锤几何（spec SCREAM_RIG + rides.ts screamSwing 同名常量的镜像）。 */
export const SCREAM_NS = 24
const PIVOT_Y = 16.0
const ARM_L = 14.5
const DISC_R = 3.6
const SEAT_R = DISC_R - 0.35
const EYE_R = SEAT_R + 0.04
const EYE_Y = -ARM_L + 0.46 + 0.84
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
const PITCH_MAX = 0.42
const DIP = 0.12
/** 停摆窗：c ∈ [53, 60) ∪ [0, 9)（ride-phase：c ≥ 53 转速归零，c < 9 未起摆）。 */
const STOP_FROM = 53
const GO_AT = 9

/** 桌面档该座有没有假人（与 rides.ts screamSwing 同式）。 */
export const screamHasDummy = (i: number, desk: boolean): boolean => desk && i % 3 === 2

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

/** 座表：spin = 停稳时圆盘角，entry = 上座台阶口方位（rest 局部 atan2(u, v)）。空座在前、假人座在后，各按离台阶口角距排序。 */
export function screamSeatList(spin: number, entry: number, desk: boolean): number[] {
  const all = Array.from({ length: SCREAM_NS }, (_, i) => i)
  const d = (i: number) => Math.abs(wrapPi(seatAngle(i) + spin - entry))
  const empty = all.filter(i => !screamHasDummy(i, desk)).sort((a, b) => d(a) - d(b) || a - b)
  const busy = all.filter(i => screamHasDummy(i, desk)).sort((a, b) => d(a) - d(b) || a - b)
  return [...empty, ...busy]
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

/** 防晕视线（rest 局部）：水平朝向 = 座位自转后的朝外方向，俯仰 = 摆角在该方向上的分量 × 0.4（限幅）。 */
export function screamLook(i: number, spin: number, swing: number, out: THREE.Vector3): THREE.Vector3 {
  const h = seatAngle(i) + spin
  const hx = Math.sin(h)
  const hz = Math.cos(h)
  const raw = Math.asin(Math.max(-1, Math.min(1, Math.sin(swing) * hx)))
  const p = Math.max(-PITCH_MAX, Math.min(PITCH_MAX, raw * PITCH_K)) - DIP
  return out.set(hx * Math.cos(p), Math.sin(p), hz * Math.cos(p))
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
    const list = screamSeatList(screamStopSpin(t), entry, desk)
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
