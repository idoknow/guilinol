/**
 * 惊涛骇浪座位（12-10 重做）：6 舱 × 4 座按 slot 分座，玩家 / NPC 同一套纯函数。
 *
 * - 停站窗 k：k·60 + 52 起停稳上客（到下一班 3 s 关闸）；这一窗上车的人坐的就是 k 窗停稳时的那圈座舱。
 * - 首舱 = k 窗停稳时方位离上客闸（34°）最近那舱；slot 0–3 坐首舱中间两座再两边，之后左右邻舱交替（[0, +1, −1, +2, −2, 3]）。
 * - 上座走位：上客点（台面上，闸内）→ 台沿走道（r 5.0）沿圈走到本座正对 → 跨过踏杆进座；离座反走回 0° 下客点。
 *   座舱停稳时踏杆贴着台面（离台面 4 cm），座舱之间留 2 m 空，走道不穿任何件。
 * - 座位 = 眼位（座位系 S 里骨盆上 0.8 m、略前），视线 = 骑手正前（随座舱外摆 / 前后摇），俯仰留 70 %、0.16 s 平滑防晕。
 * - NPC（ctx.npc）直接给活座位；上下座走线由 stormNpcWalk 给框架。
 */
import * as THREE from 'three'
import {MLD_SITES} from '../../../contract.ts'
import type {SeatCtx, SeatFn} from '../../life/seats.ts'
import type {NpcWalk, UnseatPt} from '../../play/ride-flow.ts'
import {groundHeight} from '../../terrain.ts'
import {STORM_ARMS, STORM_BOARD_CLOSE, STORM_CYCLE, STORM_STOP, stormSpin, stormTau} from './clock.ts'
import flow from './flow.ts'
import {
  STORM_BODY,
  STORM_DECK_Y,
  STORM_SEATS,
  stormArmAz,
  stormPose,
  stormSeatMat,
  type StormGeo,
  type StormPose,
} from './rig.ts'

const TAU = Math.PI * 2
const DEG = Math.PI / 180
/** 上客闸 / 出口闸方位（rad，同片区围栏缺口）。 */
export const STORM_LOAD_AZ = 34 * DEG
export const STORM_EXIT_AZ = 0
/** 台沿走道半径（m）：座舱踏杆外沿 4.74、围栏 5.25 之间。 */
export const STORM_WALK_R = 5.0
/** 首舱起的舱序偏移、舱内座序。 */
const ARM_OFF = [0, 1, -1, 2, -2, 3] as const
const CHAIR_ORDER = [1, 2, 0, 3] as const
const CAP = STORM_ARMS * STORM_SEATS

const EYE_M = 1.6
const WALK_MPS = 2.4
const FAST_MPS = 4.0
const MIN_DUR_S = 1.0
const MAX_DUR_S = 6.5
const LOOK_M = 1.4
/** 防晕：俯仰保留比例、方向平滑时间常数（s）。 */
export const PITCH_KEEP = 0.7
export const FWD_TAU_S = 0.16

const mod = (a: number, n: number) => ((a % n) + n) % n
const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a))
const smooth = (x: number) => x * x * (3 - 2 * x)

let geoCache: StormGeo | null = null
/** 设施原点（台底中心，园区局部系）：同片区 place(stormWaves)。 */
export function stormGeo(): StormGeo {
  if (!geoCache) {
    const s = MLD_SITES.stormWaves
    geoCache = {x: s.x, y: groundHeight(s.x, s.z), z: s.z}
  }
  return geoCache
}

let poseCache: StormPose | null = null
/** 设施会动件姿态（园区局部系，单例）。 */
export function stormPoseFn(): StormPose {
  if (!poseCache) poseCache = stormPose(stormGeo())
  return poseCache
}

/**
 * 停站窗编号：上座 = 正在停的这一窗；乘坐 = 上车那一窗（tau 3 → 52，多容 5 s）；落地 / 下客 = 上车那一窗（下客在 k + 1 窗停稳时）。
 */
export function stormBoardWindow(t: number, stage: SeatCtx['stage'] | 'unseating'): number {
  const k = Math.floor((t - STORM_STOP) / STORM_CYCLE)
  if (stage === 'seating') return k
  if (stage === 'landed' || stage === 'unseating') return k - 1
  // 乘坐只在转起来后（tau ≥ 3）才进；多容 5 s 防刹停那一帧还没切 landed 就跳到下一窗
  return Math.floor((t - STORM_STOP - 5) / STORM_CYCLE)
}

/** k 窗停稳时刻 / 主盘转角。 */
export const stormRestT = (k: number) => k * STORM_CYCLE + STORM_STOP
export const stormRestSpin = (k: number) => stormSpin(stormRestT(k))

/** 主盘转角 spin 时离上客闸最近的臂。 */
export function stormFirstArm(spin: number): number {
  return mod(Math.round((STORM_LOAD_AZ - stormArmAz(spin, 0)) / (TAU / STORM_ARMS)), STORM_ARMS)
}

export interface StormSeatId {
  readonly arm: number
  readonly chair: number
}

/** k 窗第 slot 个上座的人坐哪舱哪座（超出 24 回绕）。 */
export function stormSlotSeat(k: number, slot: number): StormSeatId {
  const s = mod(Number.isFinite(slot) ? Math.floor(slot) : 0, CAP)
  const first = stormFirstArm(stormRestSpin(k))
  return {arm: mod(first + ARM_OFF[Math.floor(s / STORM_SEATS)], STORM_ARMS), chair: CHAIR_ORDER[s % STORM_SEATS]}
}

const _m = new THREE.Matrix4()
const _t = new THREE.Matrix4()
const _v = new THREE.Vector3()

/** t 时刻座位眼位（园区局部系）与视线（单位向量，可选）。 */
export function stormEyeAt(id: StormSeatId, t: number, eye: THREE.Vector3, fwd?: THREE.Vector3): void {
  stormSeatMat(stormPoseFn(), t, id.arm, id.chair, _m, _t)
  eye.set(0, STORM_BODY.eye.y, STORM_BODY.eye.z).applyMatrix4(_m)
  if (fwd) fwd.setFromMatrixColumn(_m, 2).normalize()
}

/** 点（园区局部 xz）离设施中心的方位角 / 半径。 */
function polar(x: number, z: number): [number, number] {
  const g = stormGeo()
  return [Math.atan2(x - g.x, z - g.z), Math.hypot(x - g.x, z - g.z)]
}
function atPolar(az: number, r: number, h: number): UnseatPt {
  const g = stormGeo()
  return [g.x + Math.sin(az) * r, g.z + Math.cos(az) * r, h] as const
}

/** 沿台沿走道从 az0 走到 az1（最短方向，每 ≤ 15° 一点，不含起点）。 */
function arc(az0: number, az1: number, h: number): UnseatPt[] {
  const d = wrap(az1 - az0)
  const n = Math.max(1, Math.ceil(Math.abs(d) / (15 * DEG)))
  const pts: UnseatPt[] = []
  for (let i = 1; i <= n; i++) pts.push(atPolar(az0 + (d * i) / n, STORM_WALK_R, h))
  return pts
}

/** 上座走线（园区局部 [x, z, h]）：上客点 → 走道 → 本座正对 → 座位眼位水平位置。 */
export function stormBoardPath(id: StormSeatId, k: number): UnseatPt[] {
  const load = flow.load ?? [0, 0]
  stormEyeAt(id, stormRestT(k), _v)
  const [az0] = polar(load[0], load[1])
  const [az1] = polar(_v.x, _v.z)
  return [
    [load[0], load[1], STORM_DECK_Y],
    atPolar(az0, STORM_WALK_R, STORM_DECK_Y),
    ...arc(az0, az1, STORM_DECK_Y),
    [_v.x, _v.z, STORM_DECK_Y],
  ]
}

/** 离座走线：座位（下客时停稳位置）→ 走道 → 沿圈到 0° → 下客点。 */
export function stormUnseatLine(id: StormSeatId, k: number): UnseatPt[] {
  const un = flow.unload ?? [0, 0]
  stormEyeAt(id, stormRestT(k + 1), _v)
  const [az0] = polar(_v.x, _v.z)
  return [
    [_v.x, _v.z, STORM_DECK_Y],
    atPolar(az0, STORM_WALK_R, STORM_DECK_Y),
    ...arc(az0, STORM_EXIT_AZ, STORM_DECK_Y),
    [un[0], un[1], STORM_DECK_Y],
  ]
}

/** flow.unseatPath：玩家 / NPC 离座同一条。 */
export function stormUnseatPath(slot: number, t = 0): readonly UnseatPt[] | null {
  const tt = Number.isFinite(t) ? t : 0
  const k = stormBoardWindow(tt, 'landed')
  return stormUnseatLine(stormSlotSeat(k, slot), k)
}

const boardCache = new Map<number, {k: number; path: readonly UnseatPt[]}>()
const unseatCache = new Map<number, {k: number; path: readonly UnseatPt[]}>()

/** NPC 上下座走线（同 (slot, 窗) 返回同一数组）；left = 离关闸还有几秒（开动中 0）。 */
export const stormNpcWalk: NpcWalk = {
  board(slot, t) {
    if (!Number.isFinite(slot) || !Number.isFinite(t)) return null
    const k = stormBoardWindow(t, 'seating')
    const hit = boardCache.get(slot)
    if (hit && hit.k === k) return hit.path
    const path = stormBoardPath(stormSlotSeat(k, slot), k)
    boardCache.set(slot, {k, path})
    return path
  },
  unseat(slot, t) {
    if (!Number.isFinite(slot) || !Number.isFinite(t)) return null
    const k = stormBoardWindow(t, 'landed')
    const hit = unseatCache.get(slot)
    if (hit && hit.k === k) return hit.path
    const path = stormUnseatLine(stormSlotSeat(k, slot), k)
    unseatCache.set(slot, {k, path})
    return path
  },
  left(t) {
    if (!Number.isFinite(t)) return 0
    const tau = stormTau(t)
    if (tau < STORM_BOARD_CLOSE) return STORM_BOARD_CLOSE - tau
    return tau >= STORM_STOP ? STORM_CYCLE - tau + STORM_BOARD_CLOSE : 0
  },
}

interface Walk {
  path: THREE.Vector3[]
  cum: number[]
  len: number
  t0: number
  dur: number
  lastT: number
  end0: THREE.Vector3
}

/** 片区登记用（lands/pirate/rides.ts registerSeat）。 */
export function stormSeat(): SeatFn {
  const live = new THREE.Vector3()
  const liveF = new THREE.Vector3()
  const a = new THREE.Vector3()
  const b = new THREE.Vector3()
  const walks = new Map<number, Walk>()
  const looks = new Map<number, {v: THREE.Vector3; t: number}>()
  const seats = new Map<number, StormSeatId>()
  const lastStage = new Map<number, SeatCtx['stage']>()

  const pointAt = (w: Walk, s: number, out: THREE.Vector3) => {
    const p = w.path
    if (s <= 0) return out.copy(p[0])
    for (let i = 1; i < p.length; i++) {
      if (s <= w.cum[i])
        return out.lerpVectors(p[i - 1], p[i], (s - w.cum[i - 1]) / Math.max(1e-6, w.cum[i] - w.cum[i - 1]))
    }
    return out.copy(p[p.length - 1])
  }
  const build = (t: number, id: StormSeatId, k: number): Walk => {
    const g = stormGeo()
    const end0 = new THREE.Vector3()
    stormEyeAt(id, t, end0)
    const path = stormBoardPath(id, k).map(p => new THREE.Vector3(p[0], g.y + (p[2] ?? 0) + EYE_M, p[1]))
    path[path.length - 1].copy(end0)
    const cum = [0]
    for (let i = 1; i < path.length; i++) cum.push(cum[i - 1] + path[i].distanceTo(path[i - 1]))
    const len = cum[cum.length - 1]
    const dur = Math.min(MAX_DUR_S, Math.max(MIN_DUR_S, len / FAST_MPS, len / WALK_MPS))
    return {path, cum, len, t0: t, dur, lastT: t, end0}
  }
  /** 防晕视线：俯仰留 70 %，0.16 s 指数平滑。 */
  const comfort = (slot: number, t: number, raw: THREE.Vector3, out: THREE.Vector3) => {
    a.set(raw.x, raw.y * PITCH_KEEP, raw.z)
    if (Math.hypot(raw.x, raw.z) < 1e-4) a.set(0, raw.y, 1)
    a.normalize()
    const l = looks.get(slot)
    if (!l || t - l.t > 0.5 || t < l.t) {
      looks.set(slot, {v: a.clone(), t})
      return out.copy(a)
    }
    l.v.lerp(a, 1 - Math.exp(-(t - l.t) / FWD_TAU_S)).normalize()
    l.t = t
    return out.copy(l.v)
  }

  return (t, seat, fwd, ctx) => {
    const stage = ctx?.stage ?? 'ride'
    const slot = ctx?.slot ?? 0
    if (ctx?.npc) {
      stormEyeAt(stormSlotSeat(stormBoardWindow(t, stage), slot), t, seat, fwd)
      return true
    }
    const k = stormBoardWindow(t, stage)
    let id = seats.get(slot)
    if (!id || (stage === 'seating' && lastStage.get(slot) !== 'seating')) {
      id = stormSlotSeat(k, slot)
      seats.set(slot, id)
    }
    stormEyeAt(id, t, live, liveF)
    let w = walks.get(slot) ?? null
    // 落地或断档（1.5 s 没读）就收；走完的走位留着（标记本趟已上座，不再从上客点重走）
    if (w && (stage === 'landed' || t - w.lastT > 1.5 || t < w.t0)) {
      walks.delete(slot)
      w = null
    }
    if (stage === 'seating' && (lastStage.get(slot) !== 'seating' || !w)) {
      w = build(t, id, k)
      walks.set(slot, w)
    }
    lastStage.set(slot, stage)
    if (w) w.lastT = t
    const tau = w ? (t - w.t0) / w.dur : 1
    if (!w || tau >= 1) {
      seat.copy(live)
      comfort(slot, t, liveF, fwd)
      return true
    }
    const u = 0.5 * Math.max(0, tau) + 0.5 * smooth(Math.max(0, tau))
    const s = u * w.len
    pointAt(w, s, seat)
    seat.addScaledVector(b.subVectors(live, w.end0), u)
    pointAt(w, Math.min(w.len, s + LOOK_M), a)
    a.sub(pointAt(w, s, b))
    const h = Math.hypot(a.x, a.z)
    const dir = h > 1e-4 ? b.set(a.x / h, -0.08, a.z / h) : b.copy(liveF)
    const kk = THREE.MathUtils.clamp((w.len - s) / LOOK_M, 0, 1)
    fwd.copy(liveF).multiplyScalar(1 - kk).addScaledVector(dir, kk).normalize()
    looks.delete(slot)
    return true
  }
}

/** 环绕镜头兜底吊臂角（没坐上时）：从上客闸方向看设备。 */
export function stormOrbitYaw(_slot: number, t: number): number | null {
  if (!Number.isFinite(t)) return null
  return STORM_LOAD_AZ
}
