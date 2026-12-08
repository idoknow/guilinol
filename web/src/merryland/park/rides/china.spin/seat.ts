/**
 * 极限旋转分座座位（V1 乘坐流程 `ctx.slot` → 车盘上第几座）：片区 lands/china/rides.ts 用它替换原单座 registerSeat。
 *
 * - 座表：车盘 24 座（移动 12 座，与 rides.ts 画的同式）朝盘外；每趟按本周期停稳时车盘转角找「离路侧站台最近」那座为首座，
 *   之后左右交替（同批 NPC / 玩家各占一座，超出 capacity 回绕）。
 * - 上座（stage = seating，非大设施框架 0.8 s 就切 ride，走位跨进 ride 段继续走完）：上座点在路侧站台外，直线插值会穿 2.55 m 高台。自带走位：
 *   上座点 → 场内围栏进口 → 上客梯脚 → 梯顶 → 沿台面走到本座正对处 → 台沿 → 座位（终点跟活座位）。
 * - 乘坐 / 停稳：座位 = rideBone 同一姿态矩阵（Rz 摆角 · 下移 · Ry 自转）× 眼位，摆荡自转时贴座不悬空。
 * - 防晕：视线跟摆也跟自转（座椅朝外、高靠背在身后，只跟摆不跟自转时一半时间视线会穿进自己靠背）；
 *   取舍：视线俯仰只留 50 %（满摆 58° 时地平线只晃 ±29°），方向再做 0.18 s 指数平滑去掉换向瞬间的急转。
 * - 每个 slot 自带走位 / 平滑状态（同批多人各走各的）。
 */
import * as THREE from 'three'
import type { SeatCtx, SeatFn } from '../../life/seats.ts'
import { SPIN_CYCLE_S, spinState } from '../../lands/china/spec.ts'

export type XZ = readonly [number, number]

/** 站台几何（rides.ts extremeSpin 同名量的镜像，台面局部系 = 设施 place 系，y = 离地）。 */
export interface SpinDeck {
  /** 台面高。 */
  readonly deck: number
  /** 站台内沿 / 中线 z（路侧为 −z）。 */
  readonly pz0: number
  readonly pz: number
  /** 站台长（沿 x）。 */
  readonly pw: number
  /** 上客梯水平长。 */
  readonly run: number
  /** 场内围栏进口 x、围栏线 z（−fz）。 */
  readonly gin: number
  readonly fz: number
}

/** 车盘座位（盘局部系，原点 = 盘心）：座数 / 座圈半径 / 座面高。 */
export interface SpinRing {
  readonly n: number
  readonly seatR: number
  readonly seatY: number
}

/** 站立眼高（flow-session STAND_EYE_M）。 */
const EYE_M = 1.6
/** 座面上眼高：比坐姿眼高（0.75）再抬 0.18 m，越过前挡护垫看出去。 */
const SIT_EYE = 0.22 + 0.75 + 0.18
const WALK_MPS = 2.4
const FAST_MPS = 4.2
const MIN_DUR_S = 1.2
const MAX_DUR_S = 7
const LOOK_M = 1.6
/** 防晕：视线俯仰保留比例 / 方向平滑时间常数（秒）。 */
export const PITCH_KEEP = 0.5
export const FWD_TAU_S = 0.18

/** 座 i 的盘局部眼位与视线（朝盘外略俯）。 */
export function spinSeatLocal(ring: SpinRing, i: number, eye: THREE.Vector3, look?: THREE.Vector3): void {
  const a = (i / ring.n) * Math.PI * 2
  const sx = Math.sin(a)
  const sz = Math.cos(a)
  eye.set(sx * (ring.seatR - 0.08), ring.seatY + SIT_EYE, sz * (ring.seatR - 0.08))
  look?.set(sx, -0.04, sz).normalize()
}

/** 离 t 最近的停稳段（周期首 8 s 上客 / 周期尾刹停）车盘转角：定首座用。 */
export function spinRestPsi(t: number): number {
  const n = t % SPIN_CYCLE_S < SPIN_CYCLE_S / 2 ? Math.floor(t / SPIN_CYCLE_S) : Math.ceil(t / SPIN_CYCLE_S)
  return spinState(n * SPIN_CYCLE_S).psi
}

/** 首座：车盘转角 psi 下离路侧（−z）站台最近的座号。 */
export function spinFirstSeat(n: number, psi: number): number {
  const a = Math.PI - psi
  const i = Math.round((a / (Math.PI * 2)) * n)
  return ((i % n) + n) % n
}

/** 第 slot 个上座的座号：首座起左右交替，超出回绕。 */
export function spinSeatFor(n: number, first: number, slot: number): number {
  const k = ((Math.floor(slot) % n) + n) % n
  const off = k === 0 ? 0 : (k % 2 ? 1 : -1) * Math.ceil(k / 2)
  return (((first + off) % n) + n) % n
}

/** 上座走位折线（台面局部系，y = 脚下高度）：上座点局部 (lx, lz) → … → 本座正对的台沿。 */
export function spinBoardLocal(d: SpinDeck, lx: number, lz: number, seatX: number): [number, number, number][] {
  const foot = d.pw / 2 + d.run + 0.35
  const x = Math.min(d.pw / 2 - 0.6, Math.max(-d.pw / 2 + 0.6, seatX))
  const pts: [number, number, number][] = [
    [lx, 0, lz],
    [d.gin, 0, -d.fz - 0.45],
    [d.gin, 0, -d.fz + 0.45],
    [foot, 0, -d.pz],
    [d.pw / 2 - 0.3, d.deck, -d.pz],
    [x, d.deck, -d.pz],
    [x, d.deck, -(d.pz0 + 0.3)],
  ]
  return pts.filter((p, k) => k === 0 || Math.hypot(p[0] - pts[k - 1][0], p[1] - pts[k - 1][1], p[2] - pts[k - 1][2]) > 1e-3)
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

interface Look {
  v: THREE.Vector3
  t: number
}

/**
 * 片区登记用。pose(t, out) = 车盘姿态（rest × Rz · T · Ry，世界系）；plat = 设施 place 局部 → 世界（地面）；
 * firstPsi(t) = 本周期停稳时车盘转角（定首座）；load = 上座点世界 xz（null = 不走台阶，直接贴座）。
 */
export function spinSeat(
  pose: (t: number, out: THREE.Matrix4) => void,
  plat: THREE.Matrix4,
  deck: SpinDeck,
  ring: SpinRing,
  firstPsi: (t: number) => number,
  load: XZ | null,
): SeatFn {
  const m = new THREE.Matrix4()
  const inv = plat.clone().invert()
  const live = new THREE.Vector3()
  const liveF = new THREE.Vector3()
  const a = new THREE.Vector3()
  const b = new THREE.Vector3()
  const walks = new Map<number, Walk>()
  const looks = new Map<number, Look>()
  const seats = new Map<number, number>()
  const lastStage = new Map<number, SeatCtx['stage']>()

  const at = (i: number, t: number, out: THREE.Vector3, f?: THREE.Vector3) => {
    pose(t, m)
    spinSeatLocal(ring, i, out, f)
    out.applyMatrix4(m)
    if (f) f.transformDirection(m)
  }
  const pointAt = (w: Walk, s: number, out: THREE.Vector3) => {
    const p = w.path
    if (s <= 0) return out.copy(p[0])
    for (let i = 1; i < p.length; i++) {
      if (s <= w.cum[i]) return out.lerpVectors(p[i - 1], p[i], (s - w.cum[i - 1]) / Math.max(1e-6, w.cum[i] - w.cum[i - 1]))
    }
    return out.copy(p[p.length - 1])
  }
  const build = (t: number, i: number): Walk | null => {
    if (!load) return null
    const end0 = new THREE.Vector3()
    at(i, t, end0)
    const lp = new THREE.Vector3(load[0], 0, load[1]).applyMatrix4(inv)
    const se = end0.clone().applyMatrix4(inv)
    const path = spinBoardLocal(deck, lp.x, lp.z, se.x).map(([x, y, z]) => new THREE.Vector3(x, y + EYE_M, z).applyMatrix4(plat))
    path.push(end0.clone())
    const cum = [0]
    for (let k = 1; k < path.length; k++) cum.push(cum[k - 1] + path[k].distanceTo(path[k - 1]))
    const len = cum[cum.length - 1]
    const dur = Math.min(MAX_DUR_S, Math.max(MIN_DUR_S, len / FAST_MPS, len / WALK_MPS))
    return { path, cum, len, t0: t, dur, lastT: t, end0 }
  }
  /** 防晕视线：俯仰压到 PITCH_KEEP，再指数平滑。 */
  const comfort = (slot: number, t: number, raw: THREE.Vector3, out: THREE.Vector3) => {
    const h = Math.hypot(raw.x, raw.z)
    a.set(raw.x, raw.y * PITCH_KEEP, raw.z)
    if (h < 1e-4) a.set(0, raw.y, 1)
    a.normalize()
    const l = looks.get(slot)
    if (!l || t - l.t > 0.5 || t < l.t) {
      looks.set(slot, { v: a.clone(), t })
      return out.copy(a)
    }
    const k = 1 - Math.exp(-(t - l.t) / FWD_TAU_S)
    l.v.lerp(a, k).normalize()
    l.t = t
    return out.copy(l.v)
  }

  return (t, seat, fwd, ctx) => {
    const stage = ctx?.stage ?? 'ride'
    const slot = ctx?.slot ?? 0
    let i = seats.get(slot)
    if (i === undefined || (stage === 'seating' && lastStage.get(slot) !== 'seating')) {
      i = spinSeatFor(ring.n, spinFirstSeat(ring.n, firstPsi(t)), slot)
      seats.set(slot, i)
    }
    at(i, t, live, liveF)
    let w = walks.get(slot) ?? null
    if (stage === 'seating' && (lastStage.get(slot) !== 'seating' || !w || t - w.lastT > 1.5)) {
      w = build(t, i)
      if (w) walks.set(slot, w)
      else walks.delete(slot)
    }
    lastStage.set(slot, stage)
    // 非大设施：框架 0.8 s 混合完就进 ride，走位接着在 ride 段走完（不然从梯上一步跳进座位）
    if (w && (stage === 'landed' || t - w.lastT > 1.5)) w = null
    if (w) w.lastT = t
    const tau = w ? (t - w.t0) / w.dur : 1
    if (!w || tau >= 1) {
      walks.delete(slot)
      seat.copy(live)
      comfort(slot, t, liveF, fwd)
      return true
    }
    const tc = Math.max(0, tau)
    const u = 0.5 * tc + 0.5 * smooth(tc)
    const s = u * w.len
    pointAt(w, s, seat)
    // 终点跟活座位（停稳时车盘不动，差值 ≈ 0）
    seat.addScaledVector(b.subVectors(live, w.end0), u)
    pointAt(w, Math.min(w.len, s + LOOK_M), a)
    a.sub(pointAt(w, s, b))
    const h = Math.hypot(a.x, a.z)
    const dir = h > 1e-4 ? b.set(a.x / h, THREE.MathUtils.clamp(a.y / h, -0.3, 0.45) * 0.5 - 0.08, a.z / h) : b.copy(liveF)
    const k = THREE.MathUtils.clamp((w.len - s) / LOOK_M, 0, 1)
    fwd.copy(liveF).normalize().multiplyScalar(1 - k).addScaledVector(dir, k)
    looks.delete(slot)
    return true
  }
}
