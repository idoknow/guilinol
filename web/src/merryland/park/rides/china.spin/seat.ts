/**
 * 极限旋转分座座位（V1 乘坐流程 `ctx.slot` → 车盘上第几座）：片区 lands/china/rides.ts 用它替换原单座 registerSeat。
 *
 * - 座表：车盘 24 座（移动 12 座，与 rides.ts 画的同式）朝盘外；每趟按本周期停稳时车盘转角找「离路侧站台最近」那座为首座，
 *   之后左右交替（同批 NPC / 玩家各占一座，超出 capacity 回绕）。
 * - 上座（stage = seating，非大设施框架 0.8 s 就切 ride，走位跨进 ride 段继续走完）：上座点在路侧站台外，直线插值会穿 2.55 m 高台。自带走位：
 *   上座点 → 场内围栏进口 → 上客梯脚 → 梯顶 → 沿台面走到本座正对处 → 台沿 → 座位（终点跟活座位）。
 * - 乘坐 / 停稳：座位 = rideBone 同一姿态矩阵（Rz 摆角 · 下移 · Ry 自转）× 眼位，摆荡自转时贴座不悬空。
 * - 防晕：视线跟摆也跟自转（座椅朝外、高靠背在身后）；俯仰只留 62 %，方向 0.16 s 指数平滑去掉换向瞬间的急转。
 * - 每个 slot 自带走位 / 平滑状态（同批多人各走各的）。
 * - NPC（ctx.npc）：按 (slot, 停站窗) 纯函数分座、直接给活座位，不碰玩家的走位 / 平滑状态；上下座走线由 spinNpcWalk 给框架
 *   （之前 NPC 读到玩家那套走位又默认坐姿，会坐着飘过进口通道和上客梯）。
 */
import * as THREE from 'three'
import {MLD_SITES} from '../../../contract.ts'
import type {SeatCtx, SeatFn} from '../../life/seats.ts'
import type {NpcWalk, UnseatPt} from '../../play/ride-flow.ts'
import {SPIN_CYCLE_S, SPIN_RIG, spinState} from '../../lands/china/spec.ts'
import {SPIN_START, SPIN_STOP, spinTau} from './gameplay.ts'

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
/** 座椅基准高（车盘局部 y，车盘面 0.3）：座面顶 = +0.22，压杠 = +0.62；lands/china/rides.ts 画座椅同用这个数。 */
export const SPIN_SEAT_Y = 0.55
/** 座面上眼高（座心 y = seatY）：座面顶 0.22 + 坐姿眼高 0.75，压杠（+0.62）在视线下方 60° 外。 */
export const SPIN_SIT_EYE = 0.97
/** 眼位径向前移（头在骨盆略前）：邻座头肩落在相机平面之后，宽屏视野也扫不到。 */
export const SPIN_SIT_R_OFF = 0.12
const SIT_EYE = SPIN_SIT_EYE
const SIT_R_OFF = SPIN_SIT_R_OFF
const WALK_MPS = 2.4
const FAST_MPS = 4.2
const MIN_DUR_S = 1.2
const MAX_DUR_S = 7
const LOOK_M = 1.6
/** 防晕兼顾刺激：保留 62% 摆荡俯仰（满摆 58° 时约 ±36° 震撼倾斜），0.16 s 丝滑阻尼。 */
export const PITCH_KEEP = 0.62
export const FWD_TAU_S = 0.16

/** 设施 place 局部坐标转世界坐标（不含 y 偏移，用于下客折线与环绕导演镜头）。 */
const SITE = MLD_SITES.extremeSpin
const SITE_COS = Math.cos(SITE.rot)
const SITE_SIN = Math.sin(SITE.rot)
const UNSEAT_DECK = SPIN_RIG.bottomY + SPIN_RIG.hOff + 0.2
const UNSEAT_PZ0 = SPIN_RIG.discR + 0.25
const UNSEAT_PZ = (UNSEAT_PZ0 + (SITE.hd - 0.25)) / 2
const UNSEAT_PW = 9.2
const UNSEAT_RUN = 2.72
const UNSEAT_FZ = SITE.hd - 0.1
const UNSEAT_GOUT = -10.0487

const localToWorldXZ = (lx: number, lz: number): readonly [number, number] => [
  SITE.x + lx * SITE_COS + lz * SITE_SIN,
  SITE.z - lx * SITE_SIN + lz * SITE_COS,
]

/** 座 i 的盘局部眼位与视线（朝盘外略微抬眸，抵消 ride-camera FIRST_DIP 俯压，展露开阔地平线与天空）。 */
export function spinSeatLocal(ring: SpinRing, i: number, eye: THREE.Vector3, look?: THREE.Vector3): void {
  const a = (i / ring.n) * Math.PI * 2
  const sx = Math.sin(a)
  const sz = Math.cos(a)
  const er = Math.min(SPIN_RIG.discR - 0.3, ring.seatR + SIT_R_OFF)
  eye.set(sx * er, ring.seatY + SIT_EYE, sz * er)
  look?.set(sx, 0.08, sz).normalize()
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
  return pts.filter(
    (p, k) => k === 0 || Math.hypot(p[0] - pts[k - 1][0], p[1] - pts[k - 1][1], p[2] - pts[k - 1][2]) > 1e-3,
  )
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
 * 停站窗编号 k（车盘停在 k·周期 前 2 s ～ 后 4 s）：上座 / 乘坐段 = 本趟上客那一窗，停稳下客 = 本趟上客那一窗（下客发生在 k + 1 窗）。
 */
export function spinBoardWindow(t: number, stage: SeatCtx['stage']): number {
  const k = t / SPIN_CYCLE_S
  if (stage === 'seating') return Math.round(k)
  if (stage === 'landed') return Math.round(k) - 1
  return Math.floor(k + (SPIN_CYCLE_S - SPIN_STOP) / 2 / SPIN_CYCLE_S)
}

/** 第 k 窗停稳时的车盘转角。 */
const restPsiOf = (k: number) => spinState(k * SPIN_CYCLE_S).psi

/** k 窗上客的 slot 号坐第几座（玩家 / NPC 同式：首座 = 离路侧站台最近那座，之后左右交替）。 */
export function spinSlotSeat(n: number, k: number, slot: number): number {
  return spinSeatFor(n, spinFirstSeat(n, restPsiOf(k)), Number.isFinite(slot) ? slot : 0)
}

/** 片区登记时绑定（spinSeat 写）：座数（移动 12）/ 站台 / 上座点 / place ⇄ 园区矩阵；NPC 走线与下客走线按它算。 */
interface SpinBound {
  readonly n: number
  readonly deck: SpinDeck
  readonly load: XZ | null
  readonly plat: THREE.Matrix4
  readonly inv: THREE.Matrix4
  readonly boardCache: Map<number, {k: number; path: readonly UnseatPt[]}>
  readonly unseatCache: Map<number, {k: number; path: readonly UnseatPt[]}>
}
let bound: SpinBound | null = null

/** 座 i 在第 k 窗停稳时的 place 局部 xz（眼位水平位置）。 */
function seatXZ(n: number, i: number, k: number): [number, number] {
  const a = (i / n) * Math.PI * 2 + restPsiOf(k)
  const er = Math.min(SPIN_RIG.discR - 0.3, SPIN_RIG.seatR + SIT_R_OFF)
  return [Math.sin(a) * er, Math.cos(a) * er]
}

/** place 局部 (x, h, z) → 园区 [x, z, h]。 */
const _pv = new THREE.Vector3()
function toPark(b: SpinBound, x: number, h: number, z: number): UnseatPt {
  _pv.set(x, 0, z).applyMatrix4(b.plat)
  return [_pv.x, _pv.z, h] as const
}

/**
 * V2-A NPC 上下座走线（flow.npcWalk）：上座 = 上座点 → 进口 → 上客梯 → 台面 → 本座；离座 = 本座 → 台面 → 下客梯 → 出口栅口。
 * 同 (座号, 停站窗) 返回同一数组引用；left = 离车盘起摆（τ = SPIN_START，盘从 τ 88 停到 τ 8 共 10 s）还剩几秒，开动中 0：
 * 玩家 τ 4 关闸后同批 NPC 还能走完台面坐好，远座 / 来不及的框架让它等下一窗。
 */
export const spinNpcWalk: NpcWalk = {
  board(slot, t) {
    const b = bound
    if (!b?.load || !Number.isFinite(slot) || !Number.isFinite(t)) return null
    const k = spinBoardWindow(t, 'seating')
    const i = spinSlotSeat(b.n, k, slot)
    const hit = b.boardCache.get(i)
    if (hit && hit.k === k) return hit.path
    const [sx, sz] = seatXZ(b.n, i, k)
    _pv.set(b.load[0], 0, b.load[1]).applyMatrix4(b.inv)
    const path = spinBoardLocal(b.deck, _pv.x, _pv.z, sx).map(([x, h, z]) => toPark(b, x, h, z))
    path.push(toPark(b, sx, b.deck.deck, sz))
    b.boardCache.set(i, {k, path})
    return path
  },
  unseat(slot, t) {
    const b = bound
    if (!b || !Number.isFinite(slot) || !Number.isFinite(t)) return null
    const k = spinBoardWindow(t, 'landed')
    const i = spinSlotSeat(b.n, k, slot)
    const hit = b.unseatCache.get(i)
    if (hit && hit.k === k) return hit.path
    const [sx, sz] = seatXZ(b.n, i, k + 1)
    const path = [toPark(b, sx, b.deck.deck, sz), ...spinUnseatLocal(sx).map(([x, h, z]) => toPark(b, x, h, z))]
    b.unseatCache.set(i, {k, path})
    return path
  },
  left(t) {
    if (!Number.isFinite(t)) return 0
    const tau = spinTau(t)
    if (tau < SPIN_START) return SPIN_START - tau
    return tau >= SPIN_STOP ? SPIN_CYCLE_S - tau + SPIN_START : 0
  },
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
  bound = {n: ring.n, deck, load, plat: plat.clone(), inv: inv.clone(), boardCache: new Map(), unseatCache: new Map()}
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
      if (s <= w.cum[i])
        return out.lerpVectors(p[i - 1], p[i], (s - w.cum[i - 1]) / Math.max(1e-6, w.cum[i] - w.cum[i - 1]))
    }
    return out.copy(p[p.length - 1])
  }
  const build = (t: number, i: number): Walk | null => {
    if (!load) return null
    const end0 = new THREE.Vector3()
    at(i, t, end0)
    const lp = new THREE.Vector3(load[0], 0, load[1]).applyMatrix4(inv)
    const se = end0.clone().applyMatrix4(inv)
    const path = spinBoardLocal(deck, lp.x, lp.z, se.x).map(([x, y, z]) =>
      new THREE.Vector3(x, y + EYE_M, z).applyMatrix4(plat),
    )
    path.push(end0.clone())
    const cum = [0]
    for (let k = 1; k < path.length; k++) cum.push(cum[k - 1] + path[k].distanceTo(path[k - 1]))
    const len = cum[cum.length - 1]
    const dur = Math.min(MAX_DUR_S, Math.max(MIN_DUR_S, len / FAST_MPS, len / WALK_MPS))
    return {path, cum, len, t0: t, dur, lastT: t, end0}
  }
  /**
   * 防晕视线：俯仰保留 PITCH_KEEP（62%，满摆 58° 时地平线晃 ±36°），摆端略抬眼；0.16 s 指数平滑滤掉换向瞬间急甩。
   * （大摆锤没有贯穿摆面的轨道梁，不再需要旧 U 轨版的避梁偏转。）
   */
  const comfort = (slot: number, t: number, raw: THREE.Vector3, out: THREE.Vector3) => {
    const h = Math.hypot(raw.x, raw.z)
    const ss = spinState(t)
    const apexLift = ss.amp * Math.abs(Math.sin(ss.phi)) * 0.08
    a.set(raw.x, raw.y * PITCH_KEEP + apexLift, raw.z)
    if (h < 1e-4) a.set(0, raw.y, 1)
    a.normalize()
    const l = looks.get(slot)
    if (!l || t - l.t > 0.5 || t < l.t) {
      looks.set(slot, {v: a.clone(), t})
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
    // NPC：纯函数分座、给活座位（坐姿）；上下座走线归框架按 spinNpcWalk 走，不碰下面玩家的走位 / 平滑状态
    if (ctx?.npc) {
      at(spinSlotSeat(ring.n, spinBoardWindow(t, stage), slot), t, seat, fwd)
      return true
    }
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
    const dir =
      h > 1e-4 ? b.set(a.x / h, THREE.MathUtils.clamp(a.y / h, -0.3, 0.45) * 0.5 - 0.08, a.z / h) : b.copy(liveF)
    const k = THREE.MathUtils.clamp((w.len - s) / LOOK_M, 0, 1)
    fwd
      .copy(liveF)
      .normalize()
      .multiplyScalar(1 - k)
      .addScaledVector(dir, k)
    looks.delete(slot)
    return true
  }
}

/** 离座走线（台面局部系 [lx, h, lz]）：台沿 → 台面中线 → −x 下客梯顶 → 梯脚 → 场内出口栅口。 */
export function spinUnseatLocal(seatX: number): readonly [number, number, number][] {
  const x = Math.min(UNSEAT_PW / 2 - 0.6, Math.max(-UNSEAT_PW / 2 + 0.6, seatX))
  const foot = -(UNSEAT_PW / 2 + UNSEAT_RUN + 0.35)
  const pts: [number, number, number][] = [
    [x, UNSEAT_DECK, -(UNSEAT_PZ0 + 0.3)],
    [x, UNSEAT_DECK, -UNSEAT_PZ],
    [-UNSEAT_PW / 2 + 0.3, UNSEAT_DECK, -UNSEAT_PZ],
    [foot, 0, -UNSEAT_PZ],
    [UNSEAT_GOUT, 0, -UNSEAT_FZ + 0.45],
    [UNSEAT_GOUT, 0, -UNSEAT_FZ - 0.5],
  ]
  return pts.filter(
    (p, k) => k === 0 || Math.hypot(p[0] - pts[k - 1][0], p[1] - pts[k - 1][1], p[2] - pts[k - 1][2]) > 1e-3,
  )
}

/** V2 离座走线（flow.unseatPath 挂接）：按当前停站槽位走下客楼梯与出口栅口，告别穿站台 / 穿栏。 */
export function spinUnseatPath(slot: number, t = 0): readonly UnseatPt[] | null {
  const safeT = Number.isFinite(t) ? t : 0
  // 座号按本趟上客窗定（与上座同式），位置按下客时停稳转角；座数按片区登记（移动 12 座）
  const n = bound?.n ?? SPIN_RIG.seats
  const k = spinBoardWindow(safeT, 'landed')
  const idx = spinSlotSeat(n, k, slot)
  const a = (idx / n) * Math.PI * 2 + restPsiOf(k + 1)
  const seatX = Math.sin(a) * SPIN_RIG.seatR
  return spinUnseatLocal(seatX).map(([lx, h, lz]) => {
    const [wx, wz] = localToWorldXZ(lx, lz)
    return [wx, wz, h] as const
  })
}

/**
 * 环绕镜头首选吊臂角（ride-camera.ts orbitYaw）：站在路侧（局部 −z）看摆面，随摆角 phi 反向偏 ≤ 22°，
 * 车盘、黄梯臂和对面那榀 A 字架同框。
 */
export function spinOrbitYaw(_slot: number, t: number): number | null {
  if (!Number.isFinite(t)) return null
  const ss = spinState(t)
  // 局部 −z 世界方向为 (−sin rot, −cos rot) = (sin(rot + π), cos(rot + π))
  return SITE.rot + Math.PI - 0.38 * Math.sin(ss.phi)
}
