/**
 * IDOK-644 V1 乘坐全流程状态机（纯逻辑，无 three 依赖；玩家与 NPC 共用）。
 *
 * 牌坊 → 迷宫排队 → 上客闸 → 上座点（F 上座）→ 乘坐 → 到点（F 离座）→ 下客站台 → 出口通道 → 单向出口闸 → 园路。
 * 全程无瞬移：走路沿折线按弧长限速，上下座是限速位姿过渡；每换一个阶段发 FlowEvent（V2 挂动画 / 音效）。
 * 几何来自 dress/enclosure.ts（queue / board / exitPath / 出口闸）；座位位姿由宿主每帧给（登记座位 / 骨骼 / 解析路线）。
 */
import { rideMoving, type BigRideId } from '../life/ride-phase.ts'
import type { XZ } from '../survey.ts'

// ── 阶段与事件 ──────────────────────────────────────────────────────────

export type RideStage =
  | 'idle'
  /** 迷宫排队：沿队列折线走到自己的队位，跟队前移。 */
  | 'queue'
  /** 离队：沿原路走出牌坊。 */
  | 'leaving'
  /** 轮到：过上客闸（过路引道一并走过）到上座点。 */
  | 'gate'
  /** 站在上座点：F 上座（大设施只在停稳时能上）。 */
  | 'load'
  /** 落座过渡 + 等发车。 */
  | 'seating'
  | 'ride'
  /** 到点停稳，仍坐着：F 离座（大设施再开动就再坐一轮）。 */
  | 'landed'
  /** 离座过渡：座位 → 下客站台。 */
  | 'unseating'
  /** 出口通道：脚本走过单向出口闸到园路。 */
  | 'exit'

export type FlowEvent =
  | 'enter-queue'
  | 'leave-queue'
  | 'gate-open'
  | 'reach-load'
  | 'seat'
  | 'ride-start'
  | 'ride-end'
  | 'unseat'
  | 'platform'
  | 'exit-gate'
  | 'released'

/** V2 动画槽（V1 只发事件，不播）。 */
export type AnimSlot = 'walk' | 'stand' | 'sit-down' | 'ride-idle' | 'stand-up'

export const FLOW_ANIM: Readonly<Record<FlowEvent, AnimSlot>> = {
  'enter-queue': 'walk',
  'leave-queue': 'walk',
  'gate-open': 'walk',
  'reach-load': 'stand',
  seat: 'sit-down',
  'ride-start': 'ride-idle',
  'ride-end': 'ride-idle',
  unseat: 'stand-up',
  platform: 'walk',
  'exit-gate': 'walk',
  released: 'walk',
}

const NEXT: Readonly<Record<RideStage, Partial<Record<FlowEvent, RideStage>>>> = {
  idle: { 'enter-queue': 'queue' },
  queue: { 'leave-queue': 'leaving', 'gate-open': 'gate' },
  leaving: { released: 'idle' },
  gate: { 'reach-load': 'load' },
  load: { seat: 'seating' },
  seating: { 'ride-start': 'ride' },
  ride: { 'ride-end': 'landed' },
  landed: { unseat: 'unseating', 'ride-start': 'ride' },
  unseating: { platform: 'exit' },
  exit: { 'exit-gate': 'exit', released: 'idle' },
}

/** 转移表：非法事件返回 null（调用方不换阶段）。 */
export function advanceStage(stage: RideStage, ev: FlowEvent): RideStage | null {
  return NEXT[stage][ev] ?? null
}

// ── 常量 ────────────────────────────────────────────────────────────────

/** 本机玩家在 rider id 表里的 id（游客下标从 0 起；联机时换成玩家 id）。 */
export const PLAYER_RIDER = -1
/** 队位间距（与 sim 同口径）。 */
export const QUEUE_SPACING_M = 0.7
/** 围合项目 queue[0] = 闸杆中心：队头退到杆前这么多米等放行（杆半厚 0.08 + 人身半径），不站进杆里。 */
export const GATE_HEAD_BACK_M = 0.45
/** 脚本走路速度上限（= MLD_PLAYER.walk）。 */
export const FLOW_WALK_MPS = 1.65
/** 上下座位姿过渡的平均速度；时长夹在 [0.8, 5] s。 */
export const FLOW_BLEND_MPS = 3
const BLEND_MIN_S = 0.8
const BLEND_MAX_S = 5
const YAW_RATE = 5
/** 玩家站在上座点不按 F，这么久后自动上座（不堵站台）。 */
export const AUTO_SEAT_S = 10
/** 玩家到点不离座，这么久后自动离座。 */
export const AUTO_UNSEAT_S = 20
/** NPC 上下座前的停顿。 */
const NPC_PAUSE_S = 0.6
/** 自由走（free）放行后，走到离队首闸这么近才自动过闸（之前人自己走，被前面的人挡着就慢）。 */
export const GATE_TAKE_M = 1.2
/** 牌坊外这么远起步 / 收尾（离队走到这里交还操控）。 */
export const ARCH_OUT_M = 1.0
/** V2 离座 ① 起身时长上下限（秒）；离走线首点水平太远就在半路站起，余下照走速走过去（起身段水平速度峰值也不超走速）。 */
export const UNSEAT_STAND_MIN_S = 0.3
export const UNSEAT_STAND_MAX_S = 0.6
/** V2 离座：流程位姿离走线首点超过这么远（NPC 位姿在上座点）就从走线上最近处接入。 */
export const UNSEAT_SNAP_M = 2
/** V2 甲板坡：smoothstep 抬升段长 = 甲板高 × DECK_RAMP_K（峰值坡度 1.5 / K = 1:3）。 */
export const DECK_RAMP_K = 4.5
/** V2 甲板落座：先转身（≤ DECK_TURN_MAX_S）面向座位再坐下；DECK_SEAT_MAX_S 为座旁（离上座点 ≤ 0.9 m）转身 + 坐下上限，更远多出的是按走速走过去的时间。 */
export const DECK_TURN_MAX_S = 0.35
export const DECK_SEAT_MIN_S = 0.6
export const DECK_SEAT_MAX_S = 1.2
/** V2-A 线 NPC 真走上下座（npcWalk）：NPC 沿项目给的走线走；步速定值，渲染端（life/seated.ts）按 stageT 复算同一走位，不读游客个体步速。 */
export const NPC_WALK_MPS = 1.4
/**
 * 限时上座（大设施停站窗）最多提速到这里（小跑）；再快这一窗就不上，等下一窗。
 * 秋千 12 s 窗最远吊椅走线 29.5 m 开窗起需 2.69 m/s：取 2.8 保证等在上座点的人下一窗一定上得去（china.swing 单测互锁）。
 */
export const NPC_WALK_MAX_MPS = 2.8
/** 走到座前 → 坐进座位的过渡秒数。 */
export const NPC_SIT_S = 0.6
/** 离座：座位起身 → 站到走线首点的秒数。 */
export const NPC_STAND_S = 0.5
/** 限时上座留的余量（秒）。 */
export const NPC_BOARD_MARGIN_S = 0.4

/** MLD_SITES 键 → 大设施骨 id（只在停稳的装载窗里开闸 / 上下座）。 */
export const FLOW_BIG: Readonly<Record<string, BigRideId>> = {
  flyingTower: 'flyingTower',
  screamSwing: 'screamSwing',
  bungee: 'bungee',
  pirateShip: 'pirateShip',
  hongtianlei: 'hongtianlei',
  coasterStation: 'coaster',
  carousel: 'carousel',
  swing: 'swing',
}

const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v))
/** 站台台面高（m）：缺省 / 非有限 / 负值都按 0（地面站台）。 */
const deckOf = (y: number | undefined) => (y !== undefined && Number.isFinite(y) ? Math.max(0, y) : 0)
const smooth = (u: number) => {
  const x = clamp(u, 0, 1)
  return x * x * (3 - 2 * x)
}
/** 宿主朝向约定：0 = 朝 −Z，朝 (−sin, −cos) 看。 */
export const yawOf = (dx: number, dz: number): number => Math.atan2(-dx, -dz)
const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a))

/** 非大设施的乘坐时长。 */
export function rideDuration(cycleS: number): number {
  return clamp(cycleS * 0.6, 18, 40)
}

// ── 装载窗（大设施相位） ─────────────────────────────────────────────────

export interface LoadWindow {
  /** 此刻停稳（可上下座）。 */
  readonly open: boolean
  /** open：还剩多久开动；否则：还要多久停稳（秒，扫不到 = horizon）。 */
  readonly in: number
}

/** 大设施装载窗（按 ride-phase 时钟扫 0.1 s）；非大设施恒开。 */
export function loadWindow(big: BigRideId | undefined, t: number, horizon = 120): LoadWindow {
  if (!big) return { open: true, in: Infinity }
  const open = !rideMoving(big, t)
  for (let d = 0.1; d <= horizon; d += 0.1) if (!rideMoving(big, t + d) !== open) return { open, in: d }
  return { open, in: horizon }
}

/** 大设施从站台走到坐好要留的余量（落座过渡 + 1 s）。 */
const SEAT_MARGIN_S = BLEND_MIN_S + 1

/**
 * 大设施该不该放行一批（walkS = 队首走到上座点的时长）：停稳且来得及在开动前坐好，
 * 或开动中、走到站台时正好停稳。宿主按 windowStartAt「一个装载窗只放一批」。
 */
export function bigAdmitDue(big: BigRideId, t: number, walkS: number): boolean {
  const w = loadWindow(big, t)
  return w.open ? w.in >= walkS + SEAT_MARGIN_S : w.in <= walkS
}

/** 此刻放行赶的那个装载窗的开窗时刻（绝对时钟，取 0.1 s 整）。 */
export function windowStartAt(big: BigRideId, t: number, horizon = 120): number {
  const w = loadWindow(big, t, horizon)
  if (!w.open) return Math.round((t + w.in) * 10) / 10
  let d = 0
  while (d < horizon && !rideMoving(big, t - d - 0.1)) d += 0.1
  return Math.round((t - d) * 10) / 10
}

// ── 折线轨道 ────────────────────────────────────────────────────────────

export interface Track {
  readonly pts: readonly XZ[]
  /** cum[i] = pts[0..i] 弧长。 */
  readonly cum: Float64Array
  readonly len: number
}

export function makeTrack(pts: readonly XZ[]): Track {
  const cum = new Float64Array(Math.max(1, pts.length))
  for (let i = 1; i < pts.length; i++) cum[i] = cum[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1])
  return { pts, cum, len: pts.length ? cum[pts.length - 1] : 0 }
}

export interface TrackPoint {
  x: number
  z: number
  /** 切向（单位向量，沿弧长增大方向）。 */
  dx: number
  dz: number
}

export function trackAt(t: Track, s: number, out: TrackPoint = { x: 0, z: 0, dx: 0, dz: -1 }): TrackPoint {
  const n = t.pts.length
  if (n === 0) return out
  if (n === 1 || t.len < 1e-9) {
    out.x = t.pts[0][0]
    out.z = t.pts[0][1]
    return out
  }
  const ss = clamp(s, 0, t.len)
  let i = 0
  while (i < n - 2 && t.cum[i + 1] < ss) i++
  // 跳过零长段取切向
  let j = i
  while (j < n - 2 && t.cum[j + 1] - t.cum[j] < 1e-9) j++
  const a = t.pts[i]
  const b = t.pts[i + 1]
  const L = t.cum[i + 1] - t.cum[i]
  const u = L > 1e-9 ? (ss - t.cum[i]) / L : 0
  out.x = a[0] + (b[0] - a[0]) * u
  out.z = a[1] + (b[1] - a[1]) * u
  const Lj = t.cum[j + 1] - t.cum[j]
  if (Lj > 1e-9) {
    out.dx = (t.pts[j + 1][0] - t.pts[j][0]) / Lj
    out.dz = (t.pts[j + 1][1] - t.pts[j][1]) / Lj
  }
  return out
}

/** 折线上离 (x, z) 最近点的弧长与距离写进 out（零分配；每帧调用的自由排队用）。 */
export function projectInto(t: Track, x: number, z: number, out: { s: number; d: number }): { s: number; d: number } {
  out.s = 0
  out.d = t.pts.length ? Math.hypot(t.pts[0][0] - x, t.pts[0][1] - z) : Infinity
  for (let i = 0; i + 1 < t.pts.length; i++) {
    const ax = t.pts[i][0]
    const az = t.pts[i][1]
    const dx = t.pts[i + 1][0] - ax
    const dz = t.pts[i + 1][1] - az
    const L2 = dx * dx + dz * dz
    const u = L2 > 0 ? clamp(((x - ax) * dx + (z - az) * dz) / L2, 0, 1) : 0
    const d = Math.hypot(x - (ax + dx * u), z - (az + dz * u))
    if (d < out.d) {
      out.s = t.cum[i] + u * Math.sqrt(L2)
      out.d = d
    }
  }
  return out
}

/** 折线上离 (x, z) 最近点的弧长与距离。 */
export function projectOn(t: Track, x: number, z: number): { s: number; d: number } {
  let best = { s: 0, d: t.pts.length ? Math.hypot(t.pts[0][0] - x, t.pts[0][1] - z) : Infinity }
  for (let i = 0; i + 1 < t.pts.length; i++) {
    const [ax, az] = t.pts[i]
    const [bx, bz] = t.pts[i + 1]
    const dx = bx - ax
    const dz = bz - az
    const L2 = dx * dx + dz * dz
    const u = L2 > 0 ? clamp(((x - ax) * dx + (z - az) * dz) / L2, 0, 1) : 0
    const d = Math.hypot(x - (ax + dx * u), z - (az + dz * u))
    if (d < best.d) best = { s: t.cum[i] + u * Math.sqrt(L2), d }
  }
  return best
}

/** 从弧长 s 起的余下折线（首点 = s 处）。 */
export function trackTail(t: Track, s: number): XZ[] {
  const p = trackAt(t, s)
  const out: XZ[] = [[p.x, p.z]]
  for (let i = 0; i < t.pts.length; i++) if (t.cum[i] > s + 1e-6) out.push(t.pts[i])
  return out
}

/** 弧长朝目标限速推进（可正可负）。 */
export function stepToward(s: number, target: number, v: number, dt: number): number {
  const m = v * dt
  return Math.abs(target - s) <= m ? target : s + Math.sign(target - s) * m
}

// ── 每项目 rider 表（玩家 = PLAYER_RIDER，NPC = 游客下标；联机换玩家 id） ──────

export interface StationBook {
  /** 迷宫里排队（[0] = 队头）。 */
  readonly queue: number[]
  /** 已放行、在过闸 / 站台等上座。 */
  readonly gate: number[]
  readonly seated: number[]
  /** 离座过渡中。 */
  readonly platform: number[]
  /** 出口通道里。 */
  readonly exit: number[]
}

export type BookList = keyof StationBook

export function createBook(): StationBook {
  return { queue: [], gate: [], seated: [], platform: [], exit: [] }
}

/** 入队尾，返回队位（已在队返回原队位）。 */
export function bookJoin(b: StationBook, id: number): number {
  const at = b.queue.indexOf(id)
  if (at >= 0) return at
  b.queue.push(id)
  return b.queue.length - 1
}

/** 从某张表挪到另一张（to = null 即移除）。不在 from 表返回 false。 */
export function bookMove(b: StationBook, id: number, from: BookList, to: BookList | null): boolean {
  const at = b[from].indexOf(id)
  if (at < 0) return false
  b[from].splice(at, 1)
  if (to) b[to].push(id)
  return true
}

/** 放行队头 n 人进上客闸，返回放行的 id（按队序）。 */
export function bookAdmit(b: StationBook, n: number): number[] {
  const out = b.queue.splice(0, Math.max(0, Math.min(n, b.queue.length)))
  b.gate.push(...out)
  return out
}

/** 队位（不在队 = −1）。 */
export function bookSlot(b: StationBook, id: number): number {
  return b.queue.indexOf(id)
}

// ── 单个 rider 的流程驱动 ────────────────────────────────────────────────

export interface Pose {
  x: number
  y: number
  z: number
  yaw: number
}

/** V2 下座走线点：[x, z] 或 [x, z, h]（h = 脚离地面高，站在甲板 / 踏步上就填甲板高；缺省 0）。 */
export type UnseatPt = XZ | readonly [number, number, number]

/** 项目给 NPC 的上下座走线（cfg.npcWalk）。点 = [x, z] 或 [x, z, h]（园区 root 局部系 xz，h = 离地脚高 m，缺省 0）。 */
export interface NpcWalk {
  /** slot 号 NPC 在 t（乘坐时钟，上座那一刻）从上座点走到座位的走线：首点 = 上座点（flow.load），末点 = 座位眼位的水平位置（h = 座位所在台面 / 车斗底离地高）。
   *  同一 (slot, 停站窗) 必须返回同一个数组引用（模块预建 / 缓存）；null = 这位照旧（不走线）。 */
  board(slot: number, t: number): readonly UnseatPt[] | null
  /** 离座走线（t = 离座开始时刻）：首点 = 座位眼位水平位置（h = 台面高），末点 = 出口通道起点 exitPath[0]（h 0）。同样返回缓存数组。 */
  unseat(slot: number, t: number): readonly UnseatPt[] | null
  /** t 时刻离开车还剩多少秒（大设施停站窗；开动中 = 0）；缺省 = 不限时。 */
  left?(t: number): number
}

export interface WalkLine {
  readonly pts: readonly XZ[]
  /** 各点离地脚高（≥ 0）。 */
  readonly h: readonly number[]
  /** 累计弧长（cum[0] = 0）。 */
  readonly cum: readonly number[]
  readonly len: number
}

export interface WalkAt {
  x: number
  z: number
  h: number
  dx: number
  dz: number
}

/** 按项目缓存的走线数组引用缓存弧长表（含 null 结果，避免渲染每帧重复扫描）。 */
const walkCache = new WeakMap<object, WalkLine | null>()

/** 走线数组 → 弧长表（按数组引用 WeakMap 缓存，同一数组只算一次）；null / 空 / 含非有限值 = null；相邻重复点（< 1e-4 m）去掉；只剩 1 点 = len 0 的线。 */
export function walkLine(path: readonly UnseatPt[] | null | undefined): WalkLine | null {
  if (!path || typeof path !== 'object') return null
  if (walkCache.has(path)) return walkCache.get(path)!
  if (path.length === 0) {
    walkCache.set(path, null)
    return null
  }
  const pts: XZ[] = []
  const h: number[] = []
  const cum: number[] = []
  for (let i = 0; i < path.length; i++) {
    const p = path[i]
    const x = p[0]
    const z = p[1]
    const hi = p.length > 2 ? (p as readonly [number, number, number])[2] : 0
    if (!Number.isFinite(x) || !Number.isFinite(z) || !Number.isFinite(hi)) {
      walkCache.set(path, null)
      return null
    }
    const hv = Math.max(0, hi)
    const n = pts.length
    if (n === 0) {
      pts.push([x, z])
      h.push(hv)
      cum.push(0)
      continue
    }
    const prev = pts[n - 1]
    const d = Math.hypot(x - prev[0], z - prev[1])
    // 去掉水平重合点，防段长为 0 导致走向退化
    if (d < 1e-4) continue
    pts.push([x, z])
    h.push(hv)
    cum.push(cum[n - 1] + d)
  }
  const res: WalkLine = { pts, h, cum, len: cum[cum.length - 1] }
  walkCache.set(path, res)
  return res
}

/** 弧长 s（夹到 [0, len]）处的位置 / 脚高 / 单位走向（len 0 时 dx = 0, dz = -1），写进 out 并返回 out，不分配。 */
export function walkLineAt(l: WalkLine, s: number, out: WalkAt): WalkAt {
  const n = l.pts.length
  if (n === 0) {
    out.x = 0
    out.z = 0
    out.h = 0
    out.dx = 0
    out.dz = -1
    return out
  }
  if (n === 1 || l.len <= 1e-9) {
    out.x = l.pts[0][0]
    out.z = l.pts[0][1]
    out.h = l.h[0] ?? 0
    out.dx = 0
    out.dz = -1
    return out
  }
  const ss = Number.isNaN(s) ? 0 : clamp(s, 0, l.len)
  let i = 0
  while (i < n - 2 && l.cum[i + 1] < ss) i++
  const a = l.pts[i]
  const b = l.pts[i + 1]
  const L = l.cum[i + 1] - l.cum[i]
  const u = L > 1e-9 ? (ss - l.cum[i]) / L : 0
  out.x = a[0] + (b[0] - a[0]) * u
  out.z = a[1] + (b[1] - a[1]) * u
  out.h = l.h[i] + (l.h[i + 1] - l.h[i]) * u
  let j = i
  while (j < n - 2 && l.cum[j + 1] - l.cum[j] <= 1e-9) j++
  const Lj = l.cum[j + 1] - l.cum[j]
  if (Lj > 1e-9) {
    out.dx = (l.pts[j + 1][0] - l.pts[j][0]) / Lj
    out.dz = (l.pts[j + 1][1] - l.pts[j][1]) / Lj
  } else {
    out.dx = 0
    out.dz = -1
  }
  return out
}

/** NPC 上座步速：left 非有限 = NPC_WALK_MPS；否则预算 b = left − NPC_SIT_S − NPC_BOARD_MARGIN_S，
 *  len ≤ 1e-6 时 b ≥ 0 → NPC_WALK_MPS 否则 NaN；b ≤ 0 → NaN；v = max(NPC_WALK_MPS, len / b)，v > NPC_WALK_MAX_MPS → NaN（这一窗来不及）。 */
export function npcBoardMps(len: number, left: number): number {
  if (!Number.isFinite(left)) return NPC_WALK_MPS
  const b = left - NPC_SIT_S - NPC_BOARD_MARGIN_S
  if (len <= 1e-6) return b >= 0 ? NPC_WALK_MPS : NaN
  if (b <= 0) return NaN
  const v = Math.max(NPC_WALK_MPS, len / b)
  return v > NPC_WALK_MAX_MPS ? NaN : v
}

/** 各项目（attraction id）NPC 最晚坐好时刻（乘坐时钟）：ride-flow 在 NPC 开走上座那一刻写 max(旧值, now + 上座总时长)；共用载具（梦幻旅程）发车按它推迟。 */
export const npcBoardEnd: Map<string, number> = new Map()

export interface RiderGeo {
  /** 队列折线：[0] = 队头（上客闸 / 队首闸），末点 = 牌坊。 */
  readonly queue: readonly XZ[]
  /** 牌坊（+ (sin yaw, cos yaw) 朝外）。 */
  readonly arch: { readonly x: number; readonly z: number; readonly yaw: number }
  /** 队首闸 → 上座点（过路引道一并走过）。 */
  readonly board: readonly XZ[]
  /** 下客点 → 园路（中途过单向出口闸）。 */
  readonly exitPath: readonly XZ[]
  readonly exitGate: XZ
  /**
   * V2 下座走线（可选，世界 xz）：座位号 → 座脚点 → … → exitPath[0]，绕开立面 / 车体、不擦站台沿；返回 null = 这个座位照旧直线过渡。
   * 末点不是 exitPath[0] 自动补上（h = 0）。离座 = ① 起身（≤ UNSEAT_STAND_MAX_S，座姿 → 首点站姿）② 按走速沿线走完再发 platform。
   * 只在离座那一刻调一次（可分配）。t = 宿主此刻的乘坐时钟（RiderEnv.now，停稳待下时 = 停站位姿时刻），座位按它现算，
   * 不依赖渲染侧最近一次读座（NPC 项目不在画面里也对）；缺省 = 项目自记的最近一次读座时刻。
   */
  readonly unseatPath?: (slot: number, t?: number) => readonly UnseatPt[] | null
  /** V2-A NPC 真走上下座走线（只对 auto rider 生效，玩家不读）。 */
  readonly npcWalk?: NpcWalk
  /** 所属项目 id（写 npcBoardEnd 用；withFlowGeo 自动补齐）。 */
  readonly flowId?: string
  /**
   * V2 上座甲板高（可选，米，脚离地面）：过闸末段按 ≤ 1:3 坡平缓抬到甲板、站在甲板上等上座、落座先转身再坐（≤ DECK_SEAT_MAX_S），
   * 没给 unseatPath 时离座站回甲板高、出口通道开头同坡走下来。缺省 = 站台与地面齐平（旧行为）。
   */
  readonly loadY?: number
  /** ③ 排队区旋转矩形盒（迷宫盒 / 进口窄道 / 牌坊盒 / 引道带；yaw = 盒朝向）：区内任意位置按 F 就地入队。 */
  readonly queueZones?: readonly { readonly x: number; readonly z: number; readonly yaw: number; readonly hw: number; readonly hd: number }[]
  /** 站台围栏 + 引道侧栏 + 闸杆（玩家从站台跟前按 F 时判隔栏、找绕行点；不参与状态机）。 */
  readonly walls?: readonly { readonly a: XZ; readonly b: XZ }[]
  /** 队头离 queue[0] 的退让（米，可选）：queue[0] 是闸杆中心时设 GATE_HEAD_BACK_M。缺省 0 = 旧行为。 */
  readonly headBackM?: number
}

/** 入队走法（玩家在牌坊 / 排队区以外按 F）：via = 当前位置之后的绕行折线；head = true 时 via 之后直接接队首（已在站台围合里），否则接牌坊外点走全程迷宫。 */
export interface JoinApproach {
  readonly via: readonly XZ[]
  readonly head?: boolean
}

/** 项目登记的 V2 几何扩展（attraction id → RideFlowConfig 同名字段）；flow-session 建会话时按配置登记，玩家与 NPC 读同一份。 */
export interface FlowGeoExtra {
  readonly unseatPath?: RiderGeo['unseatPath']
  readonly loadY?: number
  readonly npcWalk?: NpcWalk
  /** V2 NPC 读真座位（flow-session 按项目登记；sim 的 NPC env.seat 先问它，返回 false 回退上座点）。out 写 NPC 口径位姿：x/z = 座位眼位水平位置，y = 脚离地高，yaw 按视线。零分配。 */
  readonly npcSeat?: (out: Pose, ctx: SeatCtx, t: number) => boolean
}
export const flowGeoExtra = new Map<string, FlowGeoExtra>()
const geoWrap = new WeakMap<RiderGeo, RiderGeo>()

/**
 * 给围合几何挂上项目登记的 V2 字段（unseatPath / loadY / npcWalk）：返回带惰性 getter 的同一几何（按 geo 缓存，不重复分配），
 * 先于登记建的 rider（sim 预热）用到时也读得到。geo 自带字段优先。
 */
export function withFlowGeo(geo: RiderGeo, id: string): RiderGeo {
  let w = geoWrap.get(geo)
  if (!w) {
    w = {
      queue: geo.queue,
      arch: geo.arch,
      board: geo.board,
      exitPath: geo.exitPath,
      exitGate: geo.exitGate,
      queueZones: geo.queueZones,
      headBackM: geo.headBackM,
      get unseatPath() {
        return geo.unseatPath ?? flowGeoExtra.get(id)?.unseatPath
      },
      get loadY() {
        return geo.loadY ?? flowGeoExtra.get(id)?.loadY
      },
      get npcWalk() {
        return geo.npcWalk ?? flowGeoExtra.get(id)?.npcWalk
      },
      get flowId() {
        return geo.flowId ?? id
      },
    }
    geoWrap.set(geo, w)
  }
  return w
}

/** 读座位时带的乘坐上下文：stage = 上座过渡 / 乘坐中 / 停稳待下；slot = 本批第几个座（0..capacity-1）。 */
export interface SeatCtx {
  readonly stage: 'seating' | 'ride' | 'landed'
  readonly rideT: number
  readonly slot: number
}

export interface RiderEnv {
  /** 座位位姿（世界系，y 绝对）；返回 false = 没有座位（宿主应给解析路线）。ctx 可不读。 */
  seat(out: Pose, ctx: SeatCtx): boolean
  /** 大设施此刻在转（null = 非大设施，按 rideS 计时）。 */
  readonly moving: boolean | null
  /** 地面高度（走路时 y）。 */
  ground(x: number, z: number): number
  /** 此刻乘坐时钟（同座位回调的 t；玩家 = flow-session clock，NPC = sim rideClock）；离座时传给 unseatPath 现算停站座位。 */
  readonly now?: number
}

/**
 * 小型设施（非 big）的「载具此刻在开」钩子：宿主每帧对 load / seating / ride / landed 段的 NPC 问一次 moving(座位号, t)。
 * true = 这个座位的载具在开（不上座、坐着的等它开走、到点不下）；false = 停在站台（坐着的等发车、开过一趟的下车）；
 * null = 不归钩子管（照 rideS 计时，行为同没挂钩子）。t = 宿主乘坐时钟（座位回调同一口径）。
 * 插件 mount 时 rideMovingHook.set(项目 id, fn)、dispose 时删自己那条；钩子里不许分配对象。
 */
export type RideMovingFn = (slot: number, t: number) => boolean | null
export const rideMovingHook = new Map<string, RideMovingFn>()

export interface RiderOptions {
  /** 非大设施乘坐时长（rideDuration(cycleS)）。 */
  readonly rideS: number
  /** true = NPC：到上座点 / 到点自动上下座（停顿 0.6 s）；玩家按 F（超时自动）。 */
  readonly auto?: boolean
  readonly walkMps?: number
  /**
   * 玩家自由走（flow-session，12-10 取消 F 入队）：排队段 / 上座点位姿跟玩家身体（follow），不按队位脚本走、不受 setCap；
   * 离队 = 直接回 idle；过闸 / 离座走线 / 甲板坡按 setPace 的步速走；离座走完（甲板坡下完）就在站台 released 交还控制，不走出口通道。
   * 上座点不自动上座（宿主按离上座点远近自己判）。
   */
  readonly free?: boolean
  /** 玩家 F 排队（12-10 晚，配 free）：排队段改脚本走（队位 + setCap 跟前人，步速 setPace），放行直接自动过闸（不 gateHold）；离队同 free；离座后不在站台交还，跟离场单列（setExitCap）走完出口通道才 released。 */
  readonly queueWalk?: boolean
  /** 离场单列（12-10 晚；queueWalk 自带）：离座走线没配或接不上时按走速直线起身走到出口口（能被 setExitCap 停在前人身后）；缺省 = 旧直线滑过去，逐帧同改前。 */
  readonly exitLine?: boolean
  readonly onEvent?: (ev: FlowEvent, stage: RideStage, pose: Readonly<Pose>, anim: AnimSlot) => void
}

export interface Rider {
  readonly stage: RideStage
  readonly pose: Readonly<Pose>
  /** 当前阶段已过秒数。 */
  readonly stageT: number
  /** 乘坐已过秒数（ride 阶段）。 */
  readonly rideT: number
  /** 队列 / 过闸轨道上离目标还差多少米（HUD / 卡住探针）。 */
  readonly gap: number
  /** 排队中离队首还有多少米（放行只放走得到的人）；不在排队 = 0。 */
  readonly left: number
  /** ② 排队中离队首的剩余弧长（同 left 口径）；不在排队 = Infinity（物理排序用）。 */
  readonly qArc: number
  /** ② queue 段离队首的最小剩余弧长下限（前人身后不穿模）；NaN / ≤ 0 视为无限制，+Infinity = 停在轨道起点。 */
  setCap(capLeft: number): void
  /** 入队：from = 当前位姿（牌坊外或已在迷宫里），slot = 队位；inQueueArea = true 时强制就地上轨（不连回牌坊），横偏平滑归中；approach = 牌坊外的绕行走法（缺省直线走到牌坊外点）。 */
  join(from: Readonly<Pose>, slot: number, inQueueArea?: boolean, approach?: JoinApproach): boolean
  /** 队位变了（前面有人上车 / 离队）。 */
  setSlot(slot: number): void
  leave(): boolean
  /** 放行进站；slot = 本批第几个座（传给 env.seat 的 ctx.slot）。 */
  admit(slot?: number): boolean
  /** 自由走（free）：排队段按身体位置投影到迷宫取弧长（qArc = 真实剩余弧长）、上座点跟身体；其余阶段不理。零分配。 */
  follow(x: number, y: number, z: number, yaw: number): void
  /** 自由走：过闸 / 离座走线 / 甲板坡步速（m/s，宿主每帧可改，前面有人就降）；缺省 = walkMps。 */
  setPace(mps: number): void
  /** 过闸段离队首闸（queue[0]）还剩多少米（已过队首闸 / 不在过闸 = NaN）：宿主报给 sim，队里身后的人照它保持间距。 */
  readonly headLeft: number
  /** 自由走放行后还没走到队首闸前 GATE_TAKE_M：位姿仍跟身体（follow），宿主不接管；走到了才按步速自动过闸。 */
  readonly gateHold: boolean
  /** 离场单列（12-10 晚）：离座走线 + 出口通道上离出口通道终点还剩多少米（不在离座 / 出口段 = NaN）。宿主按它排成一列（life/platform.ts）。 */
  readonly exitLeft: number
  /** 离场单列下限：exitLeft 不走到它以下（前人身后停住、不后退）；-Infinity / NaN = 无限制。 */
  setExitCap(minLeft: number): void
  /** 本批座位号。 */
  readonly slot: number
  /** 本次落座过渡时长（seating 段 stageT 满它 = 坐稳；上座那一刻定）。 */
  readonly seatS: number
  /**
   * 离座段站姿眼位高（env.ground 口径 = 脚下台面 + 站姿眼高）：起身段 = 起身点（走线首点 / 出口口）站姿，走线段 = 当前位姿；
   * 不在离座段、或没配离座走线也没台面（直线回地面，同改前）= NaN。乘坐镜头按它减站姿眼高得脚下台面（起身途中位姿还在坐姿高，不能拿位姿减）。
   */
  readonly standY: number
  canSeat(env: RiderEnv): boolean
  seat(env: RiderEnv): boolean
  canUnseat(env: RiderEnv): boolean
  unseat(env: RiderEnv): boolean
  /** 本地测试无等待快进到下一流程（queue/gate→load→seating→ride→unseating→idle），全走正式事件钩子零泄漏。 */
  fastForward(env: RiderEnv): boolean
  step(dt: number, env: RiderEnv): void
}

export function createRider(geo: RiderGeo, o: RiderOptions): Rider {
  const walk = o.walkMps ?? FLOW_WALK_MPS
  const free = o.free === true
  const qWalk = free && o.queueWalk === true
  const exitLine = qWalk || o.exitLine === true
  /** 自由走的过闸 / 离座步速（setPace）。 */
  let pace = walk
  /** 过闸轨道上队首闸的弧长（admit 时定）。 */
  let headAt = 0
  /** 自由走：放行了但人还在迷宫里，自己走到队首闸前（follow 投到过闸轨道）。 */
  let gateHold = false
  const proj = { s: 0, d: 0 }
  const pose: Pose = { x: 0, y: 0, z: 0, yaw: 0 }
  const tp: TrackPoint = { x: 0, z: 0, dx: 0, dz: -1 }
  const seatP: Pose = { x: 0, y: 0, z: 0, yaw: 0 }
  const from: Pose = { x: 0, y: 0, z: 0, yaw: 0 }
  const queueRev = [...geo.queue].reverse()
  const archOut: XZ = [geo.arch.x + Math.sin(geo.arch.yaw) * ARCH_OUT_M, geo.arch.z + Math.cos(geo.arch.yaw) * ARCH_OUT_M]
  const qOnly = makeTrack([archOut, ...queueRev])
  const exitT = makeTrack(geo.exitPath)
  const exitGateS = projectOn(exitT, geo.exitGate[0], geo.exitGate[1]).s
  /** 起身段水平最远（smoothstep 峰速 1.5 × 平均速 ≤ 走速）。 */
  const standReach = (UNSEAT_STAND_MAX_S * walk) / 1.5

  let stage: RideStage = 'idle'
  let stageT = 0
  let rideT = 0
  let track: Track = qOnly
  let s = 0
  let target = 0
  /** 队列轨道上牌坊外起点的弧长偏移（[from, …via, archOut, …] 时 = 走到牌坊外点的折线长；站台里直接接队首时可为负）。 */
  let qOff = 0
  /** 站台里按 F：轨道 = [from, …via, 队首]，队位下限退到 from（不回牌坊）。 */
  let headJoin = false
  /** ② queue 段剩余弧长下限（-Infinity = 无限制；只在 queue 段生效）。 */
  let capLeft = -Infinity
  /** ③ 就地入队时的初始横偏（车道边缘 / 拐角），每帧按走速收拢到 0。 */
  let joinOffX = 0
  let joinOffZ = 0
  let blendS = 1
  let blendU = 0
  let seatS = BLEND_MIN_S
  let gatePassed = false
  let moved = false
  let seatSlot = 0
  /** V2 甲板高（放行那一刻读 geo.loadY；0 = 地面齐平，走旧路径）。 */
  let deck = 0
  /** V2 甲板落座：转身段占比与转向（0 = 旧直线过渡）。 */
  let turnF = 0
  let faceYaw = 0
  let deckSeat = false
  /** V2 离座走线（null = 旧直线过渡）、各点脚高；upWalk = 已站起在走。 */
  let upT: Track | null = null
  let upH: number[] = []
  let upWalk = false
  /** 出口通道起点的脚高（> 0 时开头同坡走下来）。 */
  let exitH = 0
  /** 离场单列下限（setExitCap；-Infinity = 无限制）。 */
  let exitCap = -Infinity
  /** NPC 离座走线（unL）上已走的米数。 */
  let unS = 0
  /** V2-A NPC 走线：上座走线 / 步速、离座走线及复用采样点（只对 auto rider 生效）。 */
  let walkL: WalkLine | null = null
  let walkV = NPC_WALK_MPS
  let unL: WalkLine | null = null
  const wat: WalkAt = { x: 0, z: 0, h: 0, dx: 0, dz: -1 }
  const ctx: { stage: SeatCtx['stage']; rideT: number; slot: number } = { stage: 'seating', rideT: 0, slot: 0 }

  const emit = (ev: FlowEvent) => {
    const nx = advanceStage(stage, ev)
    if (!nx) return false
    stage = nx
    stageT = 0
    if (stage === 'idle') {
      walkL = null
      unL = null
      capLeft = -Infinity
      joinOffX = 0
      joinOffZ = 0
    }
    o.onEvent?.(ev, stage, pose, FLOW_ANIM[ev])
    return true
  }

  /** 队位 k 的弧长：队头在轨道末端（闸杆中心时再退 headBack 停杆前），k 人之后往牌坊方向退 k × 0.7 m（溢出的停在牌坊）。 */
  const headBack = Math.min(Math.max(0, geo.headBackM ?? 0), QUEUE_SPACING_M)
  const slotS = (k: number) =>
    clamp(qOff + qOnly.len - headBack - (Number.isFinite(k) ? k : 0) * QUEUE_SPACING_M, headJoin ? 0 : qOff + ARCH_OUT_M, track.len)

  /** 甲板坡：过闸段末尾抬到甲板、出口段开头从 exitH 走下来（smoothstep，峰值坡度 1:3；轨道比坡短就整条当坡）。 */
  function lift(): number {
    if (stage === 'gate' && deck > 0) {
      const run = Math.min(deck * DECK_RAMP_K, track.len)
      return run > 1e-9 ? deck * smooth(1 - (track.len - s) / run) : deck
    }
    if (stage === 'exit' && exitH > 0) {
      const run = Math.min(exitH * DECK_RAMP_K, track.len)
      return run > 1e-9 ? exitH * (1 - smooth(s / run)) : 0
    }
    return 0
  }

  /** 沿当前轨道走向 target（限速），朝向跟走向；queue 段受 capLeft 封顶，微退让位小碎步且保持前向朝向。 */
  function walkStep(dt: number, env: RiderEnv): void {
    const s0 = s
    let eff = target
    let v = free ? pace : walk
    if (stage === 'queue' && capLeft !== -Infinity) {
      eff = Math.min(target, Math.max(0, track.len - capLeft))
      if (eff < s) v = walk * 0.6
    } else if (stage === 'exit' && exitCap !== -Infinity) eff = Math.max(Math.min(s, target), Math.min(target, track.len - exitCap))
    s = stepToward(s, eff, v, dt)
    trackAt(track, s, tp)
    pose.x = tp.x
    pose.z = tp.z
    const g = env.ground(tp.x, tp.z)
    const h = lift()
    pose.y = h > 0 ? g + h : g
    if (joinOffX !== 0 || joinOffZ !== 0) {
      pose.x += joinOffX
      pose.z += joinOffZ
      const m = Math.hypot(joinOffX, joinOffZ)
      const k = Math.max(0, m - walk * dt) / m
      joinOffX *= k
      joinOffZ *= k
    }
    // queue 段后退（让位）不倒走：朝向保持沿轨道前向
    const dir = stage === 'queue' && s < s0 ? 1 : Math.sign(s - s0) || (stage === 'queue' ? 1 : 0)
    if (dir) turnTo(yawOf(tp.dx * dir, tp.dz * dir), dt)
  }

  function turnTo(want: number, dt: number): void {
    const d = wrap(want - pose.yaw)
    const m = YAW_RATE * dt
    pose.yaw = wrap(pose.yaw + clamp(d, -m, m))
  }

  function startBlend(): void {
    from.x = pose.x
    from.y = pose.y
    from.z = pose.z
    from.yaw = pose.yaw
    blendU = 0
  }

  /** 位姿从 from 过渡到 to（to 可在动）；返回是否到位。 */
  function blendStep(dt: number, to: Readonly<Pose>): boolean {
    blendU = Math.min(1, blendU + dt / blendS)
    const k = smooth(blendU)
    pose.x = from.x + (to.x - from.x) * k
    pose.y = from.y + (to.y - from.y) * k
    pose.z = from.z + (to.z - from.z) * k
    pose.yaw = wrap(from.yaw + wrap(to.yaw - from.yaw) * k)
    return blendU >= 1
  }

  /** 甲板落座：前 turnF 原地转向座位，余下位置过渡到座位、朝向从面向座位转到座位朝向。 */
  function deckSeatStep(dt: number, to: Readonly<Pose>): boolean {
    blendU = Math.min(1, blendU + dt / blendS)
    if (blendU < turnF) {
      pose.yaw = wrap(from.yaw + wrap(faceYaw - from.yaw) * smooth(blendU / turnF))
      return false
    }
    const k = smooth(turnF < 1 ? (blendU - turnF) / (1 - turnF) : 1)
    pose.x = from.x + (to.x - from.x) * k
    pose.y = from.y + (to.y - from.y) * k
    pose.z = from.z + (to.z - from.z) * k
    pose.yaw = wrap(faceYaw + wrap(to.yaw - faceYaw) * k)
    return blendU >= 1
  }

  const blendTime = (to: Readonly<Pose>) => clamp(Math.hypot(to.x - pose.x, to.y - pose.y, to.z - pose.z) / FLOW_BLEND_MPS, BLEND_MIN_S, BLEND_MAX_S)

  /** 走线上弧长 s 处的脚高（按段线性插值，不分配）。 */
  function upHeight(sv: number): number {
    const t = upT!
    const n = t.pts.length
    if (n < 2 || t.len < 1e-9) return upH[0] ?? 0
    const ss = clamp(sv, 0, t.len)
    let i = 0
    while (i < n - 2 && t.cum[i + 1] < ss) i++
    const L = t.cum[i + 1] - t.cum[i]
    const u = L > 1e-9 ? (ss - t.cum[i]) / L : 1
    return upH[i] + (upH[i + 1] - upH[i]) * u
  }

  /**
   * 离座走线没配或接不上（12-10 晚，离场单列；只对 exitLine rider）：座位朝 exitPath[0] 迈出 standReach 处起身，再按走速直线走到出口口（台面高同出口）；
   * 改前是一口气滑到出口口（全班同时到、挤成一团，也没法在前人身后停）。离出口口不到 standReach / 直线也接不上 = false（照旧直线过渡）。
   */
  function startStraightUnseat(env: RiderEnv): boolean {
    const [ex, ez] = geo.exitPath[0]
    const d = Math.hypot(ex - pose.x, ez - pose.z)
    if (!(d > standReach + 1e-3)) return false
    const h = deckOf(geo.loadY)
    const k = standReach / d
    return startUnseatPath(
      [
        [pose.x + (ex - pose.x) * k, pose.z + (ez - pose.z) * k, h],
        [ex, ez, h],
      ],
      env,
    )
  }

  /**
   * 离座走线：首点起身（太远就在连线上 standReach 处站起，再走过去），末点补到 exitPath[0]。
   * 位姿离首点超过 UNSEAT_SNAP_M（NPC 的流程位姿停在上座点、不在真座位上）：改从走线上离位姿最近处接入，过远或陡于 1:3 则返回 false 放弃走线。
   */
  function startUnseatPath(path: readonly UnseatPt[], env: RiderEnv): boolean {
    let pts: XZ[] = []
    upH = []
    for (const p of path) {
      const h = p.length > 2 ? (p as readonly [number, number, number])[2] : 0
      // 非有限点（NaN / ±Infinity）：放弃走线照旧直线（否则 blendS / 弧长成 NaN / Infinity，永远到不了 platform）
      if (!Number.isFinite(p[0]) || !Number.isFinite(p[1]) || !Number.isFinite(h)) return false
      pts.push([p[0], p[1]])
      upH.push(Math.max(0, h))
    }
    const e0 = geo.exitPath[0]
    const last = pts[pts.length - 1]
    if (Math.hypot(last[0] - e0[0], last[1] - e0[1]) > 1e-3) {
      pts.push([e0[0], e0[1]])
      upH.push(0)
    }
    let snapped = false
    let hPose = 0
    if (Math.hypot(pts[0][0] - pose.x, pts[0][1] - pose.z) > UNSEAT_SNAP_M) {
      upT = makeTrack(pts)
      const prj = projectOn(upT, pose.x, pose.z)
      hPose = Math.max(0, pose.y - env.ground(pose.x, pose.z))
      const h0 = upHeight(prj.s)
      // 离线过远（直线接入必穿东西）或接入陡于 1:3（浮空 / 钻台）：放弃走线，照旧直线
      if (prj.d > UNSEAT_SNAP_M || Math.abs(h0 - hPose) > Math.max(0, prj.d - standReach) / 3 + 0.02) {
        upT = null
        upH.length = 0
        return false
      }
      if (prj.s > 1e-6) {
        const tail = trackTail(upT, prj.s)
        const hs = [h0]
        for (let i = 0; i < pts.length; i++) if (upT.cum[i] > prj.s + 1e-6) hs.push(upH[i])
        pts = tail
        upH = hs
        snapped = true
      }
    }
    const dx = pts[0][0] - pose.x
    const dz = pts[0][1] - pose.z
    const d = Math.hypot(dx, dz)
    if (d > standReach) {
      const k = standReach / d
      pts.unshift([pose.x + dx * k, pose.z + dz * k])
      upH.unshift(snapped ? hPose : upH[0])
    }
    upT = makeTrack(pts)
    upWalk = false
    seatP.x = pts[0][0]
    seatP.z = pts[0][1]
    seatP.y = env.ground(seatP.x, seatP.z) + upH[0]
    trackAt(upT, 0, tp)
    seatP.yaw = upT.len > 1e-6 ? yawOf(tp.dx, tp.dz) : pose.yaw
    const dh = Math.hypot(seatP.x - pose.x, seatP.z - pose.z)
    blendS = clamp(Math.max(Math.hypot(dh, seatP.y - pose.y) / FLOW_BLEND_MPS, (1.5 * dh) / walk), UNSEAT_STAND_MIN_S, UNSEAT_STAND_MAX_S)
    exitH = upH[upH.length - 1]
    return true
  }

  function readSeat(env: RiderEnv): void {
    ctx.stage = stage === 'ride' || stage === 'landed' ? stage : 'seating'
    ctx.rideT = rideT
    ctx.slot = seatSlot
    // 座位读不到或读出非有限值：原地当座位（不把位姿 / 镜头写成 NaN，也不卡在 seating）
    if (!env.seat(seatP, ctx) || !(Number.isFinite(seatP.x) && Number.isFinite(seatP.y) && Number.isFinite(seatP.z) && Number.isFinite(seatP.yaw))) {
      seatP.x = pose.x
      seatP.y = pose.y
      seatP.z = pose.z
      seatP.yaw = pose.yaw
    }
  }

  function seatNow(env: RiderEnv): boolean {
    if (!Number.isFinite(pose.yaw)) pose.yaw = 0
    // V2-A NPC 真走上座：只对 auto 生效，来不及这一窗就留在 load 等下一窗
    const nw = o.auto ? geo.npcWalk : undefined
    if (nw && env.now !== undefined && Number.isFinite(env.now)) {
      const now = env.now
      const line = walkLine(nw.board(seatSlot, now))
      if (line) {
        const v = npcBoardMps(line.len, nw.left?.(now) ?? Infinity)
        if (!Number.isFinite(v)) return false
        walkL = line
        walkV = v
        unL = null
        seatS = line.len / v + NPC_SIT_S
        blendU = 0
        deckSeat = false
        const fid = geo.flowId
        if (fid) npcBoardEnd.set(fid, Math.max(npcBoardEnd.get(fid) ?? -Infinity, now + seatS))
        return emit('seat')
      }
    }
    walkL = null
    readSeat(env)
    startBlend()
    deckSeat = deck > 0
    if (deckSeat) {
      const dh = Math.hypot(seatP.x - pose.x, seatP.z - pose.z)
      faceYaw = dh > 0.25 ? yawOf(seatP.x - pose.x, seatP.z - pose.z) : pose.yaw
      const turnS = dh > 0.25 ? Math.min(DECK_TURN_MAX_S, Math.abs(wrap(faceYaw - pose.yaw)) / YAW_RATE) : 0
      const moveS = Math.max(Math.hypot(dh, seatP.y - pose.y) / FLOW_BLEND_MPS, (1.5 * dh) / walk)
      blendS = Math.max(DECK_SEAT_MIN_S, turnS + Math.min(BLEND_MAX_S, moveS))
      turnF = turnS / blendS
    } else blendS = blendTime(seatP)
    seatS = blendS
    return emit('seat')
  }

  function unseatNow(env: RiderEnv): boolean {
    // V2-A NPC 真走离座：先停首点起身 NPC_STAND_S，再沿走线走到 exitPath[0]
    const nw = walkL && o.auto ? geo.npcWalk : undefined
    if (nw && env.now !== undefined && Number.isFinite(env.now)) {
      const ul = walkLine(nw.unseat(seatSlot, env.now))
      if (ul) {
        unL = ul
        unS = 0
        exitCap = -Infinity
        upT = null
        upH.length = 0
        upWalk = false
        const p0 = ul.pts[0]
        pose.x = p0[0]
        pose.z = p0[1]
        pose.y = env.ground(p0[0], p0[1]) + ul.h[0]
        exitH = ul.h[ul.h.length - 1]
        return emit('unseat')
      }
    }
    unL = null
    walkL = null
    exitCap = -Infinity
    startBlend()
    const path = geo.unseatPath?.(seatSlot, env.now) ?? null
    if (!(path?.length && startUnseatPath(path, env)) && !(exitLine && startStraightUnseat(env))) {
      upT = null
      upH.length = 0
      const [ux, uz] = geo.exitPath[0]
      seatP.x = ux
      seatP.z = uz
      const g = env.ground(ux, uz)
      exitH = deckOf(geo.loadY)
      seatP.y = exitH > 0 ? g + exitH : g
      const e1 = geo.exitPath[geo.exitPath.length - 1]
      seatP.yaw = yawOf(e1[0] - ux, e1[1] - uz)
      blendS = blendTime(seatP)
    }
    return emit('unseat')
  }

  const rider: Rider = {
    get stage() {
      return stage
    },
    get pose() {
      return pose
    },
    get stageT() {
      return stageT
    },
    get rideT() {
      return rideT
    },
    get slot() {
      return seatSlot
    },
    get seatS() {
      return seatS
    },
    get standY() {
      // 没配离座走线也没台面（直线回地面，同改前）= NaN：镜头不加台面下限、不收臂
      if (stage !== 'unseating' || (!upT && !(exitH > 0))) return NaN
      return upT && upWalk ? pose.y : seatP.y
    },
    get gap() {
      if (stage === 'queue') {
        const eff = capLeft !== -Infinity ? Math.min(target, Math.max(0, track.len - capLeft)) : target
        return Math.abs(eff - s) + Math.hypot(joinOffX, joinOffZ)
      }
      return stage === 'gate' || stage === 'leaving' || stage === 'exit' ? Math.abs(target - s) : 0
    },
    get left() {
      return stage === 'queue' ? Math.max(0, track.len - s) : 0
    },
    get qArc() {
      return stage === 'queue' ? Math.max(0, track.len - s) : Infinity
    },
    get headLeft() {
      return stage === 'gate' && headAt - s > 1e-6 ? headAt - s : NaN
    },
    get gateHold() {
      return stage === 'gate' && gateHold
    },
    get exitLeft() {
      if (stage === 'exit') return exitT.len - s
      if (stage !== 'unseating') return Number.NaN
      if (unL) return exitT.len + unL.len - unS
      if (upT) return exitT.len + upT.len - (upWalk ? s : 0)
      return exitT.len + Math.hypot(pose.x - geo.exitPath[0][0], pose.z - geo.exitPath[0][1])
    },
    setExitCap(c) {
      exitCap = Number.isNaN(c) ? -Infinity : c
    },
    follow(x, y, z, yaw) {
      if (!free || qWalk || (stage !== 'queue' && stage !== 'load' && !(stage === 'gate' && gateHold))) return
      if (stage === 'gate') {
        // 放行后自己往队首走：只投到队首闸前这段，走到闸前 GATE_TAKE_M 就交给自动过闸
        s = Math.min(headAt, projectInto(track, x, z, proj).s)
        if (headAt - s <= GATE_TAKE_M) gateHold = false
      } else if (stage === 'queue') {
        projectInto(qOnly, x, z, proj)
        track = qOnly
        qOff = 0
        s = proj.s
        target = s
      }
      pose.x = x
      pose.y = y
      pose.z = z
      pose.yaw = yaw
    },
    setPace(mps) {
      if (Number.isFinite(mps) && mps >= 0) pace = mps
    },
    setCap(cap) {
      capLeft = Number.isNaN(cap) || cap <= 0 ? -Infinity : cap
    },
    join(p, slot, inQueueArea, approach) {
      if (stage !== 'idle') return false
      walkL = null
      unL = null
      capLeft = -Infinity
      joinOffX = 0
      joinOffZ = 0
      headJoin = false
      pose.x = p.x
      pose.y = p.y
      pose.z = p.z
      pose.yaw = p.yaw
      if (free && !qWalk) {
        // 自由走：就地上轨（弧长 = 身体投影），之后每帧 follow，不走队位
        track = qOnly
        qOff = 0
        s = projectInto(qOnly, p.x, p.z, proj).s
        target = s
        return emit('enter-queue')
      }
      const inside = projectOn(qOnly, p.x, p.z)
      if (inQueueArea ?? (inside.d < 0.9 && inside.s > ARCH_OUT_M * 0.5)) {
        // 已在迷宫里 / 排队区内按 F：就地上轨，绝不连回牌坊（显式传 false 时严禁隔栏上轨）
        track = qOnly
        qOff = 0
        s = inside.s
        if (inQueueArea === true && Number.isFinite(inside.d) && inside.d > 0.05) {
          trackAt(qOnly, inside.s, tp)
          joinOffX = p.x - tp.x
          joinOffZ = p.z - tp.z
        }
      } else if (approach?.head) {
        // 已在站台围合里（栏内、离队首近）：沿绕行折线直接走到队首，不回牌坊走迷宫
        headJoin = true
        track = makeTrack([[p.x, p.z], ...approach.via, qOnly.pts[qOnly.pts.length - 1]])
        qOff = track.len - qOnly.len
        s = 0
      } else {
        // 牌坊外：（沿园路绕行折线）走到牌坊外点，再走全程迷宫
        track = makeTrack([[p.x, p.z], ...(approach?.via ?? []), ...qOnly.pts])
        qOff = track.len - qOnly.len
        s = 0
      }
      target = slotS(slot)
      return emit('enter-queue')
    },
    setSlot(slot) {
      if (stage === 'queue' && (!free || qWalk)) target = slotS(slot)
    },
    leave() {
      if (stage !== 'queue') return false
      target = 0
      if (!emit('leave-queue')) return false
      // 自由走：人自己走开的，不再脚本走回牌坊
      return free ? emit('released') : true
    },
    admit(slot = 0) {
      if (stage !== 'queue') return false
      walkL = null
      unL = null
      capLeft = -Infinity
      seatSlot = Number.isFinite(slot) ? Math.max(0, Math.floor(slot)) : 0
      deck = deckOf(geo.loadY)
      const tail = trackTail(track, s)
      // 自由走 / 就地入队有横偏：从身体所在处直连下一个折点（同车道，不穿栏）
      const rest =
        free || joinOffX !== 0 || joinOffZ !== 0
          ? ([[pose.x, pose.z], ...(tail.length > 1 ? tail.slice(1) : tail)] as XZ[])
          : tail
      joinOffX = 0
      joinOffZ = 0
      headAt = 0
      for (let i = 1; i < rest.length; i++) headAt += Math.hypot(rest[i][0] - rest[i - 1][0], rest[i][1] - rest[i - 1][1])
      gateHold = free && !qWalk && headAt > GATE_TAKE_M
      track = makeTrack([...rest, ...geo.board.slice(1)])
      s = 0
      target = track.len
      return emit('gate-open')
    },
    canSeat(env) {
      return stage === 'load' && env.moving !== true
    },
    seat(env) {
      if (!rider.canSeat(env)) return false
      return seatNow(env)
    },
    canUnseat(env) {
      return stage === 'landed' && env.moving !== true
    },
    unseat(env) {
      if (!rider.canUnseat(env)) return false
      return unseatNow(env)
    },
    fastForward(env) {
      switch (stage) {
        case 'queue':
          if (!rider.admit(0)) return false
        // fall through: 直接到上客点 load
        case 'gate':
          gateHold = false
          s = track.len
          trackAt(track, s, tp)
          pose.x = tp.x
          pose.z = tp.z
          pose.y = env.ground(tp.x, tp.z) + lift()
          pose.yaw = yawOf(tp.dx, tp.dz)
          return emit('reach-load')
        case 'load':
          return seatNow(env)
        case 'seating':
          walkL = null
          readSeat(env)
          pose.x = seatP.x
          pose.y = seatP.y
          pose.z = seatP.z
          pose.yaw = seatP.yaw
          blendU = 1
          rideT = 0
          moved = env.moving === true
          return emit('ride-start')
        case 'ride':
          rideT = o.rideS
          if (!emit('ride-end')) return false
          return unseatNow(env)
        case 'landed':
          return unseatNow(env)
        case 'unseating': {
          unL = null
          walkL = null
          upT = null
          upH.length = 0
          upWalk = false
          track = exitT
          s = exitT.len
          target = exitT.len
          gatePassed = true
          trackAt(exitT, exitT.len, tp)
          pose.x = tp.x
          pose.z = tp.z
          pose.y = env.ground(tp.x, tp.z)
          pose.yaw = yawOf(tp.dx, tp.dz)
          emit('platform')
          emit('exit-gate')
          return emit('released')
        }
        case 'exit':
          s = exitT.len
          trackAt(exitT, exitT.len, tp)
          pose.x = tp.x
          pose.z = tp.z
          pose.y = env.ground(tp.x, tp.z)
          pose.yaw = yawOf(tp.dx, tp.dz)
          if (!gatePassed) {
            gatePassed = true
            emit('exit-gate')
          }
          return emit('released')
        case 'leaving':
          s = 0
          trackAt(qOnly, 0, tp)
          pose.x = tp.x
          pose.z = tp.z
          pose.y = env.ground(tp.x, tp.z)
          pose.yaw = yawOf(tp.dx, tp.dz)
          return emit('released')
        default:
          return false
      }
    },
    step(dt, env) {
      if (!(dt > 0 && Number.isFinite(dt))) return
      stageT += dt
      switch (stage) {
        case 'idle':
          return
        case 'queue':
          // 自由走：位姿由 follow 给
          if (!free || qWalk) walkStep(dt, env)
          return
        case 'leaving':
          walkStep(dt, env)
          if (s <= 1e-6) emit('released')
          return
        case 'gate':
          if (gateHold) return
          walkStep(dt, env)
          if (s >= track.len - 1e-6) emit('reach-load')
          return
        case 'load':
          if (o.auto ? stageT >= NPC_PAUSE_S : !free && stageT >= AUTO_SEAT_S) rider.seat(env)
          return
        case 'seating': {
          if (walkL) {
            // NPC 沿走线走到座前再等坐稳；不读 sim 假座位
            const sv = Math.min(walkL.len, stageT * walkV)
            walkLineAt(walkL, sv, wat)
            pose.x = wat.x
            pose.z = wat.z
            pose.y = env.ground(wat.x, wat.z) + wat.h
            if (sv < walkL.len) turnTo(yawOf(wat.dx, wat.dz), dt)
            const done = stageT >= seatS - 1e-6
            if (done && (env.moving === null || env.moving)) {
              rideT = 0
              moved = env.moving === true
              emit('ride-start')
            }
            return
          }
          readSeat(env)
          const done = deckSeat ? deckSeatStep(dt, seatP) : blendStep(dt, seatP)
          if (done && (env.moving === null || env.moving)) {
            rideT = 0
            moved = env.moving === true
            emit('ride-start')
          }
          return
        }
        case 'ride':
          if (!walkL) {
            readSeat(env)
            Object.assign(pose, seatP)
          }
          rideT += dt
          if (env.moving === true) moved = true
          if (env.moving === null ? rideT >= o.rideS : moved && env.moving === false) emit('ride-end')
          return
        case 'landed':
          if (!walkL) {
            readSeat(env)
            Object.assign(pose, seatP)
          }
          if (env.moving === true) {
            rideT = 0
            moved = true
            emit('ride-start')
            return
          }
          if (o.auto ? stageT >= NPC_PAUSE_S : stageT >= AUTO_UNSEAT_S) rider.unseat(env)
          return
        case 'unseating':
          if (unL) {
            // ① 原地起身期停首点；② 沿离座走线走到 exitPath[0]
            if (stageT < NPC_STAND_S) return
            // 离场单列：走到前人身后（exitCap 折成走线上的位置）就停，不后退
            unS = Math.max(unS, Math.min(unS + NPC_WALK_MPS * dt, unL.len - Math.max(0, exitCap - exitT.len)))
            const sv = Math.min(unL.len, unS)
            walkLineAt(unL, sv, wat)
            pose.x = wat.x
            pose.z = wat.z
            pose.y = env.ground(wat.x, wat.z) + wat.h
            if (unL.len > 1e-6) turnTo(yawOf(wat.dx, wat.dz), dt)
            if (sv < unL.len - 1e-6) return
            unL = null
            walkL = null
          } else if (upT && upWalk) {
            // ② 沿走线按走速（自由走 = 宿主给的跑速）走到 exitPath[0]
            s = Math.max(s, Math.min(stepToward(s, upT.len, free ? pace : walk, dt), upT.len - Math.max(0, exitCap - exitT.len)))
            trackAt(upT, s, tp)
            pose.x = tp.x
            pose.z = tp.z
            pose.y = env.ground(tp.x, tp.z) + upHeight(s)
            turnTo(yawOf(tp.dx, tp.dz), dt)
            if (s < upT.len - 1e-6) return
          } else if (!blendStep(dt, seatP)) return
          else if (upT) {
            // ① 起身到位，下一帧起沿线走
            upWalk = true
            s = 0
            if (upT.len > 1e-6) return
          }
          track = exitT
          s = 0
          target = exitT.len
          gatePassed = false
          emit('platform')
          // 自由走：地面站台起身走完就交还控制（自己跑出单向出口闸）；甲板站台先按步速走完下坡
          if (free && !qWalk && !(exitH > 0)) emit('released')
          return
        case 'exit':
          walkStep(dt, env)
          if (free && !qWalk && s >= Math.min(exitH * DECK_RAMP_K, track.len) - 1e-6) {
            emit('released')
            return
          }
          if (!gatePassed && s >= exitGateS) {
            gatePassed = true
            emit('exit-gate')
          }
          if (s >= track.len - 1e-6) emit('released')
          return
      }
    },
  }
  return rider
}
