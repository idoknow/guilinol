// @frame survey
/**
 * 欢乐中国城 片区卡（L0 纯数据，R3 定稿 · R4 各区照抄本文件结构）。
 *
 * 坐标全部取 contract / survey 实测字面量，一律经 P() / Pline() 映入规划系（R1b-3）；招牌只录原文（红线 1）。实拍：.research-idok644/refs/02_chinatown/*、
 * 00_maps_aerial/official_park_map_1720x981.jpg、09_atmosphere_night_details/*。
 *
 * 版式（CHINA_LAYOUT）：四组主题排队栏（lands/queues.ts 同源派生画法 / 碰撞 / 排队折线）、雅趣精舍街跨街灯笼串、
 * 民俗广场宫灯柱环 + 灯笼串 + 伞阵 + 小吃亭、城门前石狮 / 宫灯柱 / 长花池。build.ts 只负责画，单测与人群读同一份数据。
 *
 * 乘坐件时钟（疯狂秋千 / 极限旋转）也在这里：纯函数，build 的动画与 park.ts 的尖叫触发共用，画面与声音同拍。
 */
import { MLD_CHINA_SHOPS, MLD_PARK, MLD_SHOTS_ALL, MLD_SITES, localToWorld, wallBox, type MldObstacle, type MldSite } from '../../../contract.ts'
import { MLD_LAND_PALETTE } from '../../style/palette.ts'
import type { XZ } from '../../survey.ts'
import { P, Pline } from '../../plan.ts'
import { fillRoadBeats } from '../beats.ts'
import { rideHeightK } from '../../life/ride-phase.ts'
import { coasterLowDist } from '../pacific/coaster-course.ts'
import { queueAt, queueRailObstacles, queueSnake, unitOf, type QueueGroup } from '../queues.ts'
import type { AttractionSpec, BeatSpec, LandSpec, SignSpec } from '../../core/types.ts'

const CG = MLD_PARK.chinaGate
const REF = '.research-idok644/refs/02_chinatown/'
const NIGHT = '.research-idok644/refs/09_atmosphere_night_details/'
const PI = Math.PI
const TAU = PI * 2

/** 城门局部 → 世界（局部 +z = 城门正面 = 世界 −x）。 */
const gw = (lx: number, lz: number): XZ => {
  const p = localToWorld(CG.x, CG.z, CG.yaw, lx, lz)
  return [p.x, p.z]
}

// ── survey 园路（经 Pline 与 PLAN.internalRoads 逐点同源） ─────────────────────────────

/** 主路 #154：城门 → 雅趣精舍街 → 极限旋转。 */
const R154: readonly XZ[] = Pline([[112.7, 176.2], [146.3, 175.8], [170.6, 179.3], [203.5, 171.7], [217.7, 152.9], [232.8, 130.2]])
/** 雅趣精舍街段（#154 第 2–4 点）。 */
const STREET: readonly XZ[] = R154.slice(1, 4)

function nearestOn(line: readonly XZ[], p: XZ): XZ {
  let best: XZ = line[0]
  let bd = Infinity
  for (let i = 1; i < line.length; i++) {
    const [ax, az] = line[i - 1]
    const [bx, bz] = line[i]
    const dx = bx - ax
    const dz = bz - az
    const t = Math.max(0, Math.min(1, ((p[0] - ax) * dx + (p[1] - az) * dz) / (dx * dx + dz * dz)))
    const q: XZ = [ax + dx * t, az + dz * t]
    const d = Math.hypot(p[0] - q[0], p[1] - q[1])
    if (d < bd) {
      bd = d
      best = q
    }
  }
  return best
}

const r1 = (v: number) => Math.round(v * 100) / 100

// ── 主题排队栏（四组，全部贴园路 / 设施入口支路，排队折线每点离园路 ≤ 4 m） ────────────────────

// 入口闸在 Ø20 平台围栏外（r 10 + 1.6）
const CAROUSEL_IN: XZ = [MLD_SITES.carousel.x, MLD_SITES.carousel.z + 11.6]

export type ChinaQueueId = 'carousel' | 'swing' | 'spin' | 'shenma'

export const CHINA_QUEUES: Readonly<Record<ChinaQueueId, QueueGroup>> = {
  /** 旋转木马：入口支路（#150 → 八角亭）东侧两道，回折口在北端。 */
  carousel: { origin: P(211.1, 100.2), u: unitOf(P(211.1, 100.2), CAROUSEL_IN), side: -1, rails: [1.75, 2.65, 3.55], s0: 2.6, s1: 10.8, gapAt: 's0', gapM: 1.2 },
  /** 疯狂秋千：#150 南侧（朝秋千）两道，沿 #150 弦贴路排布，回折口在东端。 */
  swing: { origin: P(175.5, 98.47), u: unitOf(P(175.5, 98.47), P(194.8, 96.1)), side: -1, rails: [2.5, 3.35, 4.2], s0: 2.4, s1: 9.4, gapAt: 's1', gapM: 1.2 },
  /** 极限旋转：#154 末段东侧（朝 U 轨）两道，回折口在南端（入口支路端头之前 0.7 m 收住）。 */
  spin: { origin: P(217.7, 152.9), u: unitOf(P(217.7, 152.9), P(232.8, 130.2)), side: -1, rails: [2.7, 3.475, 4.25], s0: 6.0, s1: 14.6, gapAt: 's0', gapM: 1.2 },
  /** 神马影院：入口支路东侧两道，回折口在路口端。 */
  shenma: { origin: P(152, 176.6), u: unitOf(P(152, 176.6), P(152, 186.6)), side: 1, rails: [1.6, 2.5, 3.4], s0: 4.0, s1: 12.6, gapAt: 's0', gapM: 1.2 },
}

/** 排队折线（队头 → 回折 → 队尾），sHead / sTurn / sTail 沿栏组弧长。 */
const QUEUE_SNAKE: Readonly<Record<ChinaQueueId, readonly [number, number, number]>> = {
  carousel: [10.4, 3.0, 9.5],
  swing: [2.9, 8.8, 3.0],
  spin: [14.2, 6.6, 14.0],
  shenma: [12.2, 4.6, 11.8],
}

export const chinaQueueLine = (id: ChinaQueueId): XZ[] => queueSnake(CHINA_QUEUES[id], ...QUEUE_SNAKE[id])

// ── 乘坐件时钟（纯函数，画面 / 第一视角座位 / 尖叫同拍） ─────────────────────────────────────
// IDOK-644 rides-v2 第四章物理复核值：木马 3.2 rpm、秋千峰值 8.1 rpm + 伞冠 12° 进动、极限旋转摆周期 10.6 s / 车盘 10.5 rpm 换向。
// 实机一轮 210–240 s；玩家单次乘坐 ≤ 40 s（秋千除外：四幕 92 s），上下客段压短，转速 / 摆角 / 缓动照实。

export const CAROUSEL_CYCLE_S = 90
export const SWING_CYCLE_S = 104
export const SPIN_CYCLE_S = 90
/** 旋转木马：转速 / 马匹起伏幅（m）/ 曲柄每转起伏次数（0.35 Hz ÷ 3.2 rpm）。 */
export const CAROUSEL_RIG = { rpm: 3.2, bobA: 0.175, bobPerRev: 6.5625 } as const
/** 疯狂秋千：静止吊点高 / 升降行程 / 外圈 · 内圈吊点半径 / 吊链长 / 外圈 · 内圈座数 / 伞冠倾角（浪摆）/ 高潮倾角 / 进动转速。 */
export const SWING_RIG = { hubY: 6.25, lift: 2.4, outerR: 5.6, innerR: 4.3, chainL: 4.9, outer: 32, inner: 16, tilt: 0.21, tiltX: 0.26, precessRpm: 3.5 } as const
/** 极限旋转：U 轨圆弧半径 / 半张角 / 轨底管心高 / 车盘中心离轨（向轨心）/ 车盘半径 / 座位圈半径 / 座数 / 最大摆角。 */
export const SPIN_RIG = { R: 19.5, arc: 1.12, bottomY: 1.0, hOff: 1.35, discR: 3.7, seatR: 3.15, seats: 24, maxPhi: 1.012 } as const

const mod = (t: number, m: number) => t - Math.floor(t / m) * m
const RPM = TAU / 60

/** 分段角速度 [时长, 起, 止, 余弦缓动?]；返回 [段内积分角, 此刻角速度]。线性段 = 角度 easeIn/OutQuad（匀加减速）。 */
type OmegaSeg = readonly [number, number, number, 0 | 1]
function integrate(segs: readonly OmegaSeg[], tau: number): [number, number] {
  let a = 0
  let w = 0
  for (const [d, w0, w1, c] of segs) {
    const x = Math.min(1, Math.max(0, tau / d))
    const dw = w1 - w0
    a += d * (w0 * x + dw * (c ? (x - Math.sin(PI * x) / PI) / 2 : (x * x) / 2))
    w = w0 + dw * (c ? (1 - Math.cos(PI * x)) / 2 : x)
    if (tau < d) return [a, w]
    tau -= d
  }
  return [a, w]
}
const cycleSum = (segs: readonly OmegaSeg[]) => integrate(segs, Infinity)[0]

const CAROUSEL_W = CAROUSEL_RIG.rpm * RPM
/** 90 s：12 s 上下客 → 18 s 起转（172.8°）→ 44 s 匀速 3.2 rpm → 16 s 停（153.6°）。 */
const CAROUSEL_SEGS: readonly OmegaSeg[] = [[12, 0, 0, 0], [18, 0, CAROUSEL_W, 0], [44, CAROUSEL_W, CAROUSEL_W, 0], [16, CAROUSEL_W, 0, 0]]
const CAROUSEL_PER = cycleSum(CAROUSEL_SEGS)

export interface CarouselState {
  /** 转盘转角（rad，已取模；俯视逆时针 = +y 右手）。 */
  readonly angle: number
  /** 归一化转速 0–1。 */
  readonly speed: number
  /** 曲柄相位（rad，未取模）：第 i 匹马起伏 = bobA · sin(crank + (i 奇 ? π : 0))。 */
  readonly crank: number
}

export function carouselState(t: number): CarouselState {
  const n = Math.floor(t / CAROUSEL_CYCLE_S)
  const [a, w] = integrate(CAROUSEL_SEGS, t - n * CAROUSEL_CYCLE_S)
  const total = n * CAROUSEL_PER + a
  return { angle: mod(total, TAU), speed: w / CAROUSEL_W, crank: total * CAROUSEL_RIG.bobPerRev }
}

const SWING_W1 = 6.5 * RPM
const SWING_WP = 8.1 * RPM
/** 倒转巡航 / 高潮峰值角速度。 */
const SWING_WR = 7.5 * RPM
const SWING_WX = 9.2 * RPM
/**
 * 104 s 四幕（乘坐 92 s = 升冠起到降冠落；停稳窗 [102, 104) ∪ [0, 10] = 12 s）：
 * 10 s 上客 → 10–14 升冠 → 起势 14–32（0→6.5 rpm 6 s · 巡航 8 s · →8.1 rpm 4 s 起倾）
 * → 浪摆 32–50（8.1 rpm · 12° 进动）→ 倒转 50–74（5 s 余弦刹停 · 2 s 悬停回摆 · 5 s 反转到 −7.5 rpm · 6 s 巡航 · 5 s 刹停 · 1 s）
 * → 高潮 74–88（5 s 冲到 9.2 rpm · 15° 进动）→ 收势 88–96 减速 → 停转后阻尼回摆（96–102，与 98–102 降冠叠）。
 * 正转约 6.8 圈 + 倒转约 1.4 圈。幕表（玩法 / HUD 用）见 rides/china.swing/gameplay.ts SWING_PLAY_ACTS，改这里同步那边。
 */
const SWING_SEGS: readonly OmegaSeg[] = [
  [14, 0, 0, 0], [6, 0, SWING_W1, 0], [8, SWING_W1, SWING_W1, 0], [4, SWING_W1, SWING_WP, 0], [18, SWING_WP, SWING_WP, 0],
  [5, SWING_WP, 0, 1], [2, 0, 0, 0], [5, 0, -SWING_WR, 1], [6, -SWING_WR, -SWING_WR, 0], [5, -SWING_WR, 0, 1], [1, 0, 0, 0],
  [5, 0, SWING_WX, 1], [9, SWING_WX, SWING_WX, 0], [8, SWING_WX, 0, 0], [8, 0, 0, 0],
]
const SWING_PER = cycleSum(SWING_SEGS)
/** 停转时刻（段内秒）：各接一段 e^(−0.8s)·sin(4s) 阻尼回摆。 */
const SWING_STOPS: readonly number[] = [55, 73, 96]

export interface SwingState {
  /** 伞盖转角（rad，已取模）。 */
  readonly angle: number
  /** 归一化转速 ≥ 0（1 = 8.1 rpm；高潮 ≈ 1.14）。方向看 dir。 */
  readonly speed: number
  /** 转向：+1 正转（俯视逆时针），−1 倒转。 */
  readonly dir: 1 | -1
  /** 吊链外张角（rad，离心平衡 tan f = ω²(R + L sin f)/g，每次停后 e^(−0.8t)sin(4t) 回摆）。 */
  readonly flare: number
  /** 升降 0–1（× SWING_RIG.lift）。 */
  readonly lift: number
  /** 伞冠倾角（rad）与倾向方位（rad，逆转向进动）。 */
  readonly tilt: number
  readonly tiltDir: number
}

const easeSine = (x: number) => (1 - Math.cos(PI * Math.min(1, Math.max(0, x)))) / 2

export function swingState(t: number): SwingState {
  const n = Math.floor(t / SWING_CYCLE_S)
  const tau = t - n * SWING_CYCLE_S
  const [a, w] = integrate(SWING_SEGS, tau)
  const { outerR, chainL } = SWING_RIG
  let flare = 0
  for (let i = 0; i < 4; i++) flare = Math.atan((w * w * (outerR + chainL * Math.sin(flare))) / 9.81)
  for (const s0 of SWING_STOPS) if (tau > s0 && tau < s0 + 6) flare += 0.12 * Math.exp(-0.8 * (tau - s0)) * Math.sin(4 * (tau - s0))
  const lift = tau < 14 ? easeSine((tau - 10) / 4) : tau < 98 ? 1 : easeSine((102 - tau) / 4)
  const tilt =
    tau < 62 ? SWING_RIG.tilt * (tau < 40 ? easeSine((tau - 28) / 4) : easeSine((52 - tau) / 4)) : SWING_RIG.tiltX * (tau < 84 ? easeSine((tau - 76) / 4) : easeSine((92 - tau) / 4))
  return { angle: mod(n * SWING_PER + a, TAU), speed: Math.abs(w) / SWING_WP, dir: w < 0 ? -1 : 1, flare, lift, tilt, tiltDir: mod(-SWING_RIG.precessRpm * RPM * tau, TAU) }
}

const SPIN_W = 10.5 * RPM
const SPIN_PEND = TAU / 10.6
/** 车盘自转：8 s 上客 → 5 s 起转 → 17 s 顺转 → 4 s 换向 → 29.6 s 逆转 → 14 s 刹停 → 12.4 s（余弦缓动 = easeInOutSine）。 */
const SPIN_SEGS: readonly OmegaSeg[] = [[8, 0, 0, 0], [5, 0, SPIN_W, 1], [17, SPIN_W, SPIN_W, 0], [4, SPIN_W, -SPIN_W, 1], [29.6, -SPIN_W, -SPIN_W, 0], [14, -SPIN_W, 0, 1], [12.4, 0, 0, 0]]
const SPIN_PER = cycleSum(SPIN_SEGS)
const DEG = PI / 180

/** 摆幅（rad）：起摆 2 个周期 0→18→42°，再 2 个周期 → 58°，满摆 2 个周期，e^(−0.22t) 刹摆。s = 起摆后秒数。 */
function spinAmp(s: number): number {
  if (s <= 0) return 0
  if (s < 10.6) return (18 * DEG * s) / 10.6
  if (s < 21.2) return (18 + (24 * (s - 10.6)) / 10.6) * DEG
  if (s < 42.4) return (42 + (16 * (s - 21.2)) / 21.2) * DEG
  if (s < 63.6) return 58 * DEG
  if (s < 78) return 58 * DEG * Math.exp(-0.22 * (s - 63.6))
  if (s < 80) return 58 * DEG * Math.exp(-0.22 * 14.4) * ((80 - s) / 2)
  return 0
}

export interface SpinState {
  /** 车沿 U 轨的摆角（rad，0 = 最低点）。 */
  readonly phi: number
  /** 车盘自转角（rad，已取模）。 */
  readonly psi: number
  /** 归一化摆幅 0–1（1 = 58°）。 */
  readonly amp: number
}

export function spinState(t: number): SpinState {
  const n = Math.floor(t / SPIN_CYCLE_S)
  const tau = t - n * SPIN_CYCLE_S
  const s = tau - 8
  const A = spinAmp(s)
  const [a] = integrate(SPIN_SEGS, tau)
  return { phi: A * Math.sin(SPIN_PEND * Math.max(0, s)), psi: mod(n * SPIN_PER + a, TAU), amp: A / SPIN_RIG.maxPhi }
}

/**
 * atmos 统计用（R1b-5）：中国城动态 rig（park.ts 里 `userData.mldRide` 的 Group，名 `mld-china-*`）此刻是否在动。
 * 木马 / 秋千看相位；极限旋转已进大设施骨（rideMoving 常转）。
 */
export function chinaRideMoving(rigName: string, t: number): boolean {
  if (rigName === 'mld-china-spin') return spinState(t).amp > 0.05
  if (rigName === 'mld-china-swing') return swingState(t).speed > 0.05
  if (rigName === 'mld-china-carousel') return carouselState(t).speed > 0.02
  return true
}

export const SWING_SCREAM_ID = 'china.swing-scream'
export const SPIN_SCREAM_ID = 'china.spin-scream'

/** (t0, t1] 区间内应触发的尖叫：秋千近满速时每 3.5 s 一声；极限旋转摆幅 ≥ 0.75 时每到摆端一声。 */
export function rideCues(t0: number, t1: number, out: string[] = []): string[] {
  out.length = 0
  if (!(t1 > t0)) return out
  if (Math.floor(t1 / 3.5) !== Math.floor(t0 / 3.5) && swingState(t1).speed >= 0.9) out.push(SWING_SCREAM_ID)
  const peak = (t: number) => Math.floor((mod(t, SPIN_CYCLE_S) - 8 - 2.65) / 5.3)
  if (peak(t1) !== peak(t0) && spinState(t1).amp >= 0.75) out.push(SPIN_SCREAM_ID)
  return out
}

// ── 灯笼串 / 宫灯柱 / 伞阵 / 小吃亭 / 城门前摆件 ──────────────────────────────────────

export interface LanternRun {
  readonly a: readonly [number, number, number]
  readonly c: readonly [number, number, number]
  readonly n: number
  readonly sag: number
}

/** 精舍正面檐下挂点（世界 xz，朝向与 build.ts 精舍一致：正面朝中国城主轴）。 */
export function shopYaw(s: MldSite): number {
  const rot = s.rot ?? 0
  // 按店在精舍街线哪一侧定朝向（不用城门 z：新总图下街东段南弯，北排末间会落到城门 z 以南而被翻成背街）。
  const streetZ = nearestOn(R154.slice(0, 4), [s.x, s.z])[1]
  return (s.z > streetZ) === (Math.cos(rot) > 0) ? rot + PI : rot
}

const POLE_OFF_M = 4.6
const POLE_H = 4.6
const EAVE_HOOK_Y = 3.5

// ── R1b-5b 精舍街北排补铺面（样板 t30 左半画不再是空地 + 远楼） ───────────────────────────

/** 补铺面（规划系 xz；局部 +z = 正面朝街，局部 +x = 顺街向东）。 */
export interface StreetFront {
  readonly x: number
  readonly z: number
  readonly yaw: number
  readonly hw: number
  readonly hd: number
  readonly wallH: number
}

/** 北排门脸退街心（m）：与既有北排两间精舍门脸（≈ 7.07 m）齐；铺装半宽 9.2、灯笼柱 4.6、节庆摊 3.3 都在门前。 */
const FRONT_OFF_M = 7.1
const NORTH_HD = 2.5
/** STREET 第 0 段（神马影院路口 → 折点）北侧三间：弧长 [s0, s1] + 墙高（高低错落，屋檐不共面）；折点内角偏 12 m 处让 2.3 m。 */
const NORTH_RUN: readonly (readonly [number, number, number])[] = [[2.0, 8.4, 3.0], [8.9, 15.3, 3.4], [15.8, 22.0, 3.1]]

function streetFronts(): { shops: StreetFront[]; stall: StreetFront | null } {
  const [ax, az] = STREET[0]
  const [bx, bz] = STREET[1]
  const L = Math.hypot(bx - ax, bz - az)
  const ux = (bx - ax) / L
  const uz = (bz - az) / L
  // 左法线 (uz, −ux) = 北；正面朝街 = (−uz, ux)
  const yaw = Math.atan2(-uz, ux)
  const off = FRONT_OFF_M + NORTH_HD
  const shops = NORTH_RUN.map(([s0, s1, wallH]) => {
    const s = (s0 + s1) / 2
    return { x: ax + ux * s + uz * off, z: az + uz * s - ux * off, yaw, hw: (s1 - s0) / 2, hd: NORTH_HD, wallH }
  })
  // 折点内角瓦顶小卖摊：第 3 间东门角 ↔ 既有北排第 1 间（MLD_CHINA_SHOPS[4]）近侧门角之间居中，退 0.3 m
  const s1 = NORTH_RUN[NORTH_RUN.length - 1][1]
  const a: XZ = [ax + ux * s1 + uz * FRONT_OFF_M, az + uz * s1 - ux * FRONT_OFF_M]
  const s4 = MLD_CHINA_SHOPS[4]
  const y4 = shopYaw(s4)
  const cs = [-1, 1].map(e => localToWorld(s4.x, s4.z, y4, e * (s4.hw ?? 4), s4.hd ?? 3))
  const c = Math.hypot(cs[0].x - a[0], cs[0].z - a[1]) < Math.hypot(cs[1].x - a[0], cs[1].z - a[1]) ? cs[0] : cs[1]
  const gl = Math.hypot(c.x - a[0], c.z - a[1])
  if (gl < 5) return { shops, stall: null }
  const gx = (c.x - a[0]) / gl
  const gz = (c.z - a[1]) / gl
  const hw = Math.min(2.6, gl / 2 - 1.2)
  const hd = 1.4
  const back = hd + 0.3
  return {
    shops,
    stall: { x: (a[0] + c.x) / 2 + gz * back, z: (a[1] + c.z) / 2 - gx * back, yaw: Math.atan2(-gz, gx), hw, hd, wallH: 2.6 },
  }
}

const STREET_FRONTS = streetFronts()

/** 檐下挂点 → 街对面立柱（离街心 POLE_OFF_M）一串灯笼。 */
function eaveRun(hook: XZ, runs: LanternRun[], poles: XZ[]): void {
  const q = nearestOn(STREET, hook)
  const dx = q[0] - hook[0]
  const dz = q[1] - hook[1]
  const L = Math.hypot(dx, dz)
  const pole: XZ = [r1(q[0] + (dx / L) * POLE_OFF_M), r1(q[1] + (dz / L) * POLE_OFF_M)]
  poles.push(pole)
  runs.push({ a: [r1(hook[0]), EAVE_HOOK_Y, r1(hook[1])], c: [pole[0], POLE_H - 0.2, pole[1]], n: 7, sag: 0.6 })
}

function streetLanterns(): { runs: LanternRun[]; poles: XZ[] } {
  const runs: LanternRun[] = []
  const poles: XZ[] = []
  // 西端：一对立柱跨街（神马影院支路口东侧）
  {
    const q = nearestOn(STREET, P(158, 177.5))
    const [ax, az] = STREET[0]
    const [bx, bz] = STREET[1]
    const L = Math.hypot(bx - ax, bz - az)
    const nx = -(bz - az) / L
    const nz = (bx - ax) / L
    const p0: XZ = [r1(q[0] + nx * POLE_OFF_M), r1(q[1] + nz * POLE_OFF_M)]
    const p1: XZ = [r1(q[0] - nx * POLE_OFF_M), r1(q[1] - nz * POLE_OFF_M)]
    poles.push(p0, p1)
    runs.push({ a: [p0[0], POLE_H - 0.2, p0[1]], c: [p1[0], POLE_H - 0.2, p1[1]], n: 7, sag: 0.65 })
  }
  // 北侧四间精舍：檐下挂点 → 街南立柱
  for (const s of MLD_CHINA_SHOPS) {
    if (s.z < CG.z) continue
    const ry = shopYaw(s)
    const hd = s.hd ?? 3
    eaveRun([s.x + Math.sin(ry) * (hd + 0.35), s.z + Math.cos(ry) * (hd + 0.35)], runs, poles)
  }
  // （R1b-5b 北排补铺面不另拉跨街串：第 2 间门前有神马路口那对立柱、第 3 间门前落着南排第 1 间那串的北立柱，再拉会两串并行贴脸）
  return { runs, poles }
}

const STREET_LANTERNS = streetLanterns()

const FOLK = MLD_SITES.folkPlaza

/** 园路 #150 实测点（疯狂秋千队列口 → 民俗广场南缘 → 机位 9 落点）。 */
const FOLK_FORECOURT: readonly XZ[] = Pline([
  [168.9, 97.5], [177.8, 98.8], [187.3, 97.4], [194.8, 96.1], [202.2, 96.1], [211.1, 100.2], [218.3, 104.3], [221.3, 107.9], [226.4, 119.9],
])

/**
 * 民俗广场整片铺装范围（R3b：土黄褐灰仿古石板 + 深灰条石网格，style/ground.ts 着色器铺，0 三角形，随地形起伏不埋）：
 * 广场圆（外扩 1.5 m 盖住宫灯柱环外沿）+ 秋千场地圆 + 沿 #150 的前庭带（半宽 6.5 m，园路并入广场不再单独成带）。
 */
export const FOLK_PAVE: {
  readonly circles: readonly { readonly x: number; readonly z: number; readonly r: number }[]
  readonly lines: readonly { readonly line: readonly XZ[]; readonly half: number }[]
} = {
  circles: [
    { x: FOLK.x, z: FOLK.z, r: FOLK.r + 1.5 },
    { x: MLD_SITES.swing.x, z: MLD_SITES.swing.z, r: MLD_SITES.swing.r + 3 },
  ],
  lines: [{ line: FOLK_FORECOURT, half: 6.5 }],
}

/**
 * R1b-5 宿主问题 2/3：城门前大石板广场 + 精舍街整幅石面（地面着色器铺，0 三角形、0 DC；岸线由 rasterGround 统一内缩）。
 * - forecourt：城门外（西）石板广场，folk-plaza 仿古石板网格（实拍 vr720_05 门前大片石板）。
 * - street：#154 城门 → 精舍街东口，半宽 9.2 m 铺到两侧店面前沿（南排门脸距街心 ≈ 5.5、北排 7.1 / 8.6 m；原 ±4.6 外露 1.5–4 m 草条；
 *   城门内无店段也不再露草。sample-r1b5.test 校验每间精舍门脸都落在铺面内）。
 */
export const CHINA_PAVE: {
  readonly forecourt: readonly { readonly x: number; readonly z: number; readonly r: number }[]
  readonly street: readonly { readonly line: readonly XZ[]; readonly half: number }[]
} = {
  forecourt: [
    { x: P(116, 176)[0], z: P(116, 176)[1], r: 13 },
    { x: P(125, 176)[0], z: P(125, 176)[1], r: 9 },
  ],
  street: [{ line: R154.slice(0, 4), half: 9.2 }],
}

/** 民俗广场宫灯柱环（r 19，西北角让开 #150，故 7 根）。 */
const PLAZA_POSTS: readonly XZ[] = [0, 1, 2, 3, 4, 5, 6].map(i => {
  const a = ((i + 0.5) / 8) * TAU
  return [r1(FOLK.x + Math.sin(a) * 19), r1(FOLK.z + Math.cos(a) * 19)] as XZ
})

function plazaRuns(): LanternRun[] {
  const out: LanternRun[] = []
  for (let i = 1; i < PLAZA_POSTS.length; i++) {
    const a = PLAZA_POSTS[i - 1]
    const c = PLAZA_POSTS[i]
    out.push({ a: [a[0], POLE_H - 0.2, a[1]], c: [c[0], POLE_H - 0.2, c[1]], n: 8, sag: 0.8 })
  }
  return out
}

export interface ChinaProp {
  readonly kind: 'parasol' | 'kiosk' | 'lion' | 'gate-lantern' | 'long-bed'
  readonly at: XZ
  readonly yaw: number
  readonly tone?: number
}

const HALF = PI / 2

export const CHINA_LAYOUT = {
  queues: CHINA_QUEUES,
  street: STREET_LANTERNS,
  /** R1b-5b 精舍街北排补铺面（三间小精舍 + 折角瓦顶小卖摊）。 */
  streetFronts: STREET_FRONTS,
  plazaPosts: PLAZA_POSTS,
  plazaRuns: plazaRuns(),
  /**
   * R1b-5 D 层：第 2 只吉祥物（同款）在城门西侧石板广场来回巡游（样板 t25 机位入画）。
   * 走石狮 / 宫灯柱西侧 ≥ 4 m，不进城门洞、不踩长花池。
   */
  mascotLoop: [P(121.0, 176.0), P(118.0, 173.2), P(114.2, 174.6), P(113.4, 178.8), P(117.2, 180.6)] as readonly XZ[],
  props: [
    // 民俗广场伞阵（东北扇面让给入口与东出口）+ 两个小吃亭（纯色图标，面朝广场中心）
    { kind: 'parasol', at: P(225.7, 70.1), yaw: 0, tone: 0 },
    { kind: 'parasol', at: P(218.4, 65.7), yaw: 0, tone: 1 },
    { kind: 'parasol', at: P(208.9, 62.7), yaw: 0, tone: 2 },
    { kind: 'parasol', at: P(199.7, 69.7), yaw: 0, tone: 0 },
    { kind: 'parasol', at: P(200.4, 79.6), yaw: 0, tone: 1 },
    { kind: 'parasol', at: P(202.8, 87.8), yaw: 0, tone: 3 },
    // R3b 前庭带（#150 南侧铺装上，离路心 ≈ 5.9 m）：机位 9 中景的伞
    { kind: 'parasol', at: P(174.5, 109.5), yaw: 0, tone: 2 },
    { kind: 'parasol', at: P(177, 113.5), yaw: 0, tone: 0 },
    // 小吃亭在宫灯柱环内（r 16，灯笼串弦 ≥ 17.5 m，亭顶不碰灯）
    { kind: 'kiosk', at: P(222.87, 65.93), yaw: -0.521, tone: 0 },
    { kind: 'kiosk', at: P(199.45, 75.66), yaw: 1.309, tone: 1 },
    // 城门前：一对石狮（面朝西迎客）、一对宫灯柱、两条长花池（敌台脚下）
    { kind: 'lion', at: P(128.4, 172.5), yaw: -HALF },
    { kind: 'lion', at: P(128.4, 179.5), yaw: -HALF },
    { kind: 'gate-lantern', at: P(126.2, 171.0), yaw: -HALF },
    { kind: 'gate-lantern', at: P(126.2, 181.0), yaw: -HALF },
    // 长花池整段落平地（原 166 / 186 压在城门前坡道台两侧斜坡上，一头悬空一头埋）：
    // 北池在坡脚与水岸之间 2 m 宽的平台上沿岸横放，南池外移 2.5 让开坡道
    { kind: 'long-bed', at: P(121.6, 164.8), yaw: 0 },
    { kind: 'long-bed', at: P(124.0, 188.5), yaw: HALF },
  ] as readonly ChinaProp[],
} as const

/** 机位视线走廊（机位 → 落点前方 14 m，近宽 3.5 m、每米外扩 0.3 m）：手种树不进。 */
export function inShotCorridor(x: number, z: number): boolean {
  for (const s of MLD_SHOTS_ALL) {
    const back = s.boom * Math.cos(s.pitch)
    const fx = -Math.sin(s.yaw)
    const fz = -Math.cos(s.yaw)
    const vx = x - (s.x - fx * back)
    const vz = z - (s.z - fz * back)
    const along = vx * fx + vz * fz
    if (along < -3 || along > back + 14) continue
    if (Math.abs(vx * fz - vz * fx) < 3.5 + Math.max(0, along) * 0.3) return true
  }
  return false
}

/**
 * 民俗广场树位（R3b 手种，纯数据：china/build.ts 照此种树池，压到排队迷宫的那棵不种 —— dress/queue-maze mazeYield）：
 * 广场外沿 5 株（让开南侧园路 / 木马队列口与东出口）+ #150 前庭带南侧行道树（10 m 一株）；
 * 让开秋千甩幅（≤ 9 m）、排队区、伞位、机位视线。
 */
/** 民俗广场树池外圈半径（让迷宫按它算）。 */
export const FOLK_TREE_PIT_R = 0.85

export function folkTreeSpots(): { readonly x: number; readonly z: number; readonly s: number; readonly rot: number }[] {
  const s = MLD_SITES.folkPlaza
  const sw = MLD_SITES.swing
  const ring = [45, 135, 180, 225, 270].map((deg): XZ => [s.x + Math.sin((deg / 180) * PI) * 21.8, s.z + Math.cos((deg / 180) * PI) * 21.8])
  const lane: XZ[] = []
  for (const l of FOLK_PAVE.lines) {
    const off = l.half - 0.8
    let acc = 4
    for (let i = 0; i + 1 < l.line.length; i++) {
      const [ax, az] = l.line[i]
      const [cx, cz] = l.line[i + 1]
      const len = Math.hypot(cx - ax, cz - az)
      const tx = (cx - ax) / len
      const tz = (cz - az) / len
      // 左法向 (−tz, tx)：#150 此段自西向东，指向南侧（背离广场）
      for (; acc < len; acc += 10) lane.push([ax + tx * acc - tz * off, az + tz * acc + tx * off])
      acc -= len
    }
  }
  const queues = (Object.keys(CHINA_QUEUES) as ChinaQueueId[]).map(id => {
    const g = CHINA_QUEUES[id]
    const [x, z] = queueAt(g, (g.s0 + g.s1) / 2, (g.rails[0] + g.rails[g.rails.length - 1]) / 2)
    return { x, z, r: (g.s1 - g.s0) / 2 + 3 }
  })
  const parasols = CHINA_LAYOUT.props.filter(p => p.kind === 'parasol').map(p => p.at)
  const ok = ([x, z]: XZ): boolean =>
    Math.hypot(x - sw.x, z - sw.z) >= 12.5 &&
    !queues.some(q => Math.hypot(x - q.x, z - q.z) < q.r) &&
    !parasols.some(([px, pz]) => Math.hypot(x - px, z - pz) < 4) &&
    !inShotCorridor(x, z) &&
    // 破浪过山车出站低段贴着 #150 南侧走：树冠压轨就不种（列车 / 车头第一视角会穿树）
    coasterLowDist(x, z, 9) >= 4
  const keep = [...ring.filter(ok), ...lane.filter(p => Math.hypot(p[0] - s.x, p[1] - s.z) > s.r + 3 && ok(p))]
  return keep.map(([x, z], n) => ({ x, z, s: 1.0 + ((n * 7) % 5) * 0.05, rot: n * 1.37 }))
}

const PROP_RADIUS: Readonly<Record<ChinaProp['kind'], number>> = {
  parasol: 1.1, kiosk: 1.7, lion: 0.85, 'gate-lantern': 0.22, 'long-bed': 0,
}

function layoutObstacles(): MldObstacle[] {
  const out: MldObstacle[] = []
  for (const id of Object.keys(CHINA_QUEUES) as ChinaQueueId[]) out.push(...queueRailObstacles(CHINA_QUEUES[id], `china-queue-${id}`))
  for (const p of [...STREET_LANTERNS.poles, ...PLAZA_POSTS]) out.push({ kind: 'circle', x: p[0], z: p[1], r: 0.2, label: 'china-lantern-pole' })
  // 北排补铺面占地（局部 x 轴 = (cos, −sin)）
  const { shops, stall } = STREET_FRONTS
  for (const f of stall ? [...shops, stall] : shops) {
    const c = Math.cos(f.yaw)
    const s = Math.sin(f.yaw)
    out.push(wallBox([f.x - f.hw * c, f.z + f.hw * s], [f.x + f.hw * c, f.z - f.hw * s], f.hd, 'china-street-front'))
  }
  for (const p of CHINA_LAYOUT.props) {
    if (p.kind === 'long-bed') {
      // 长花池沿局部 x（5 m），局部 x 轴 = (cos, −sin)
      const c = Math.cos(p.yaw)
      const s = Math.sin(p.yaw)
      out.push(wallBox([p.at[0] - 2.5 * c, p.at[1] + 2.5 * s], [p.at[0] + 2.5 * c, p.at[1] - 2.5 * s], 0.75, 'china-long-bed'))
      continue
    }
    out.push({ kind: 'circle', x: p.at[0], z: p.at[1], r: PROP_RADIUS[p.kind], label: `china-${p.kind}` })
  }
  return out
}

// ── 招牌（原文） ───────────────────────────────────────────────────────────────────

const SIGNS: readonly SignSpec[] = [
  { key: 'china.gate', lines: [{ text: '歡樂中國城', script: 'tc' }], px: [512, 128], style: 'gold-frame-plaque', lit: true, ref: `${REF}vr720_05_chinatown_main_gate.jpg` },
  { key: 'china.shenma', lines: [{ text: '神马影院', script: 'sc' }], px: [128, 384], style: 'vertical-plaque', lit: true, ref: `${REF}official_chinatown_01.jpg` },
  { key: 'china.carousel', lines: [{ text: '旋转木马', script: 'sc' }], px: [256, 64], style: 'custom', lit: true, ref: `${REF}chinatown_carousel_baidu_04.jpg` },
  { key: 'china.swing', lines: [{ text: '疯狂秋千', script: 'sc' }], px: [256, 64], style: 'custom', lit: true, ref: `${REF}chinatown_rides_baidu_01.jpg` },
  { key: 'china.spin', lines: [{ text: '极限旋转', script: 'sc' }], px: [256, 64], style: 'custom', lit: true, ref: `${REF}chinatown_rides_baidu_02.jpg` },
  { key: 'china.shop', lines: [{ text: '雅趣精舍', script: 'sc' }], px: [256, 64], style: 'wood-board', lit: true, ref: `${REF}vr720_20_chinatown_yaqu_courtyard.jpg` },
  { key: 'china.folk', lines: [{ text: '民俗广场', script: 'sc' }], px: [256, 64], style: 'wood-board', lit: false, ref: `${REF}vr720_06_folk_plaza_buildings.jpg` },
]

// ── 设施（排队 → 人群模拟） ───────────────────────────────────────────────────────────

function attraction(id: ChinaQueueId, name: string, kind: AttractionSpec['kind'], site: string, exit: XZ, capacity: number, cycleS: number, thrill: AttractionSpec['thrill']): AttractionSpec {
  const queue = chinaQueueLine(id)
  return { id: `china.${id}`, name, land: 'china', kind, site, entrance: queue[0], exit, queue, capacity, cycleS, thrill }
}

const ATTRACTIONS: readonly AttractionSpec[] = [
  { ...attraction('carousel', '旋转木马', 'ride', 'carousel', P(220.5, 86.2), 40, CAROUSEL_CYCLE_S, 0), entrance: [177.5, 112] },
  { ...attraction('swing', '疯狂秋千', 'ride', 'swing', P(207.3, 100.1), 48, SWING_CYCLE_S, 2), entrance: [161.5, 126.875] },
  { ...attraction('spin', '极限旋转', 'ride', 'extremeSpin', P(221.1, 156.3), 24, SPIN_CYCLE_S, 3), entrance: [228, 155] },
  { ...attraction('shenma', '神马影院', 'show', 'shenma', P(145.4, 187.3), 48, 120, 1), entrance: [136, 194.5] },
]

// ── 体验节拍（ARCHITECTURE B2：B7–B10 在本区） ───────────────────────────────────────

const NAMED_BEATS: readonly BeatSpec[] = [
  { id: 'china.B7', at: P(126, 176), kind: 'photo', note: '三拱城门 · 歡樂中國城匾 · 石狮宫灯' },
  { id: 'china.B8a', at: P(166, 179), kind: 'buy', note: '雅趣精舍街 · 跨街灯笼串' },
  { id: 'china.B8b', at: P(152, 186), kind: 'play', note: '神马影院三层楼阁 · 排队栏' },
  { id: 'china.B8c', at: P(190, 176), kind: 'look', note: '精舍檐角 · 望极限旋转 U 轨' },
  { id: 'china.B9', at: P(229, 142), kind: 'play', note: '极限旋转 · 尖叫' },
  { id: 'china.B10', at: P(214.9, 92), kind: 'play', note: '民俗广场 · 八角旋转木马' },
  { id: 'china.B10b', at: P(181, 101.3), kind: 'play', note: '疯狂秋千 · 青花瓷柱' },
]

const mapRing = (ring: readonly XZ[]): XZ[] => ring.map(([x, z]) => P(x, z))

const PAL = MLD_LAND_PALETTE.china

export const CHINA_SPEC: LandSpec = {
  id: 'china',
  family: 'chinese',
  palette: PAL,
  // R1b-5：height = 规划锚点 chinaGate.k（1.3），只接城门（build.ts GATE_H：三拱 + 敌台 + 三层城楼竖向拉高）；精舍街铺面保持人尺度
  exaggeration: { height: rideHeightK('chinaGate'), roofOverhang: 1.35, eaveCurl: 1.6, sign: 1.25, trim: 1.15, prop: 1.2 },
  bounds: mapRing([[118, 62], [238, 62], [238, 85], [310, 85], [310, 222], [134, 222], [134, 162], [40, 162], [40, 222], [-45, 222], [-45, 95], [118, 95]]),
  clusters: [
    { id: 'gate', center: P(142, 190), radius: 27, reflect: true, cast: true, landmarks: ['chinaGate', 'shenma', 'chinaWall'] },
    { id: 'street', center: P(196, 172), radius: 36, reflect: false, cast: true, landmarks: ['chinaShops', 'extremeSpin', 'cityWall'] },
    { id: 'plaza', center: P(205, 92), radius: 32, reflect: false, cast: true, landmarks: ['carousel', 'folkPlaza', 'swing'] },
  ],
  landmarks: [
    {
      id: 'chinaGate', name: '歡樂中國城', tier: 1,
      site: { x: CG.x, z: CG.z, hw: MLD_PARK.chinaTowerHalf[1], hd: 4.5, rot: CG.yaw }, heightM: 24.6,
      signs: ['china.gate'],
      refs: [`${REF}vr720_05_chinatown_main_gate.jpg`, `${REF}chinatown_gate_baidu_02.jpg`, `${REF}mld_gate_detail_05.jpg`],
    },
    {
      id: 'shenma', name: '神马影院', tier: 2, site: MLD_SITES.shenma, heightM: 17.5,
      signs: ['china.shenma'], refs: [`${REF}official_chinatown_01.jpg`, `${REF}mld_chinatown_detail_08.jpg`],
    },
    {
      id: 'carousel', name: '旋转木马', tier: 2, site: MLD_SITES.carousel, heightM: 11.6,
      signs: ['china.carousel', 'china.folk'], refs: [`${REF}chinatown_carousel_baidu_04.jpg`, `${REF}vr720_06_folk_plaza_buildings.jpg`],
    },
    {
      id: 'swing', name: '疯狂秋千', tier: 3, site: MLD_SITES.swing, heightM: 14,
      signs: ['china.swing'], refs: [`${REF}chinatown_rides_baidu_01.jpg`],
    },
    {
      id: 'extremeSpin', name: '极限旋转', tier: 3, site: MLD_SITES.extremeSpin, heightM: 15,
      signs: ['china.spin'], refs: [`${REF}chinatown_rides_baidu_02.jpg`, `${REF}chinatown_rides_baidu_08.jpg`],
    },
    {
      id: 'chinaShops', name: '雅趣精舍', tier: 3, site: MLD_CHINA_SHOPS[1], heightM: 7,
      signs: ['china.shop'], refs: [`${REF}vr720_20_chinatown_yaqu_courtyard.jpg`, `${REF}mld_street_detail_01.jpg`],
    },
  ],
  signs: SIGNS,
  paving: [
    { pattern: 'flagstone-grid', colors: PAL.ground, scaleM: 0.9, area: { circle: [FOLK.x, FOLK.z], r: FOLK.r - 1 }, priority: 3 },
    { pattern: 'bluestone', colors: PAL.ground, scaleM: 0.6, area: { circle: P(125, 176), r: 9 }, priority: 3 },
    // R1b-5：精舍街铺装放宽到灯笼杆线（摊位在 ±3.3 m 也落在石面上）
    { pattern: 'crazy-paving', colors: PAL.ground, scaleM: 0.62, area: { line: STREET, half: 4.6 }, priority: 2 },
    // R1b-5：城门西侧大石板广场（样板 t25 机位脚下；吉祥物 #2 巡游、气球小贩、彩旗串都在这片上）
    { pattern: 'flagstone-grid', colors: PAL.ground, scaleM: 0.9, area: { circle: P(116, 176), r: 12 }, priority: 2 },
  ],
  flora: [
    { kind: 'bamboo', perHa: 0, where: { ring: mapRing([[132, 192], [140, 192], [137.5, 214], [131, 214]]) }, spacingM: 3, scale: [0.9, 1.2] },
    { kind: 'willow', perHa: 6, where: 'roadside', spacingM: 14, scale: [0.9, 1.15] },
    { kind: 'camellia', perHa: 18, where: 'roadside', spacingM: 8, scale: [0.9, 1.1], palette: [0xd8452f, 0xe86a8a] },
  ],
  dressing: [
    { kind: 'lamp', variant: 'palace' },
    { kind: 'flag', variant: 'banner' },
    { kind: 'flowerbed', variant: 'planter' },
    { kind: 'bench', variant: 'stone' },
    { kind: 'bin', variant: 'china' },
    { kind: 'lantern-string' },
  ],
  attractions: ATTRACTIONS,
  sounds: [
    { id: SPIN_SCREAM_ID, kind: 'scream', at: [MLD_SITES.extremeSpin.x, MLD_SITES.extremeSpin.z], y: 10, radiusM: 70, gain: 0.42, attraction: 'china.spin' },
    { id: 'china.spin-machine', kind: 'machine', at: [MLD_SITES.extremeSpin.x, MLD_SITES.extremeSpin.z], y: 2, radiusM: 30, gain: 0.18 },
    { id: SWING_SCREAM_ID, kind: 'scream', at: [MLD_SITES.swing.x, MLD_SITES.swing.z], y: 7, radiusM: 60, gain: 0.36, attraction: 'china.swing' },
    { id: 'china.carousel', kind: 'music-box', at: [MLD_SITES.carousel.x, MLD_SITES.carousel.z], y: 2, radiusM: 30, gain: 0.24 },
    { id: 'china.gong', kind: 'gong', at: gw(0, 4.5), y: 8, radiusM: 48, gain: 0.28, everyS: [40, 75] },
    { id: 'china.chime', kind: 'chime', at: P(184, 178), y: 4, radiusM: 22, gain: 0.18, everyS: [10, 22] },
    { id: 'china.birds', kind: 'bird', at: P(205, 125), y: 6, radiusM: 32, gain: 0.16, everyS: [6, 15] },
    { id: 'china.insects', kind: 'insects', at: P(205, 70), y: 0.5, radiusM: 30, gain: 0.12, nightOnly: true },
  ],
  bgm: { mood: 'pentatonic', bpm: 94, gain: 0.3, nightMood: 'guqin' },
  lights: [
    // 城楼下檐暖光带 + 匾额背光 + 城门宫灯
    { kind: 'neon', at: [CG.x, CG.z], y: 11.1, color: PAL.nightWarm, sizeM: 0.3, line: [gw(-7.6, 3.3), gw(7.6, 3.3)] },
    { kind: 'flood', at: gw(0, 4.3), y: 6.15, color: 0xfff0d0, sizeM: 6.5 },
    { kind: 'lantern', at: gw(-5, 6), y: 3.8, color: 0xff6a3a, sizeM: 1.4, flicker: 0.15 },
    { kind: 'lantern', at: gw(5, 6), y: 3.8, color: 0xff6a3a, sizeM: 1.4, flicker: 0.15 },
    // 神马影院：竖匾背光 + 三层檐下暖光
    { kind: 'flood', at: [MLD_SITES.shenma.x, MLD_SITES.shenma.z - 11.2], y: 9.6, color: 0xfff0d0, sizeM: 3.4 },
    { kind: 'neon', at: [MLD_SITES.shenma.x, MLD_SITES.shenma.z], y: 5.6, color: PAL.nightWarm, sizeM: 0.3 },
    // 雅趣精舍街跨街灯笼串（跑灯）+ 橱窗
    ...STREET_LANTERNS.runs.map(r => ({ kind: 'lantern-string' as const, at: [r.a[0], r.a[2]] as XZ, y: r.a[1], color: 0xff5a30, sizeM: 0.4, line: [[r.a[0], r.a[2]], [r.c[0], r.c[2]]] as XZ[] })),
    ...MLD_CHINA_SHOPS.map(s => ({ kind: 'window' as const, at: [s.x, s.z] as XZ, y: 2.1, color: PAL.nightWarm, sizeM: 2.4 })),
    // 民俗广场：宫灯柱环灯笼串 + 木马八角檐跑马灯
    { kind: 'lantern-string', at: PLAZA_POSTS[0], y: POLE_H - 0.2, color: 0xff5a30, sizeM: 0.4, line: PLAZA_POSTS },
    { kind: 'chase', at: [MLD_SITES.carousel.x, MLD_SITES.carousel.z], y: 5.85, color: 0xffe08a, sizeM: 9.2 },
    { kind: 'chase', at: [MLD_SITES.swing.x, MLD_SITES.swing.z], y: 9.2, color: 0xffe08a, sizeM: 6.3 },
  ],
  stamps: [
    { id: 'china.gate', land: 'china', name: '歡樂中國城', at: P(126, 176), radiusM: 7, landmark: 'chinaGate' },
    { id: 'china.carousel', land: 'china', name: '旋转木马', at: P(214.9, 92), radiusM: 6, landmark: 'carousel' },
    { id: 'china.shenma', land: 'china', name: '神马影院', at: P(152, 186), radiusM: 6, landmark: 'shenma' },
  ],
  vistas: [
    { from: P(112.7, 176.2), landmark: 'chinaGate', halfAngleDeg: 10, lengthM: 24 },
    { from: P(166, 179), landmark: 'shenma', halfAngleDeg: 9, lengthM: 24 },
    { from: P(226.4, 116), landmark: 'carousel', halfAngleDeg: 10, lengthM: 40 },
  ],
  beats: fillRoadBeats('china', NAMED_BEATS, '宫灯柱 · 红幡 · 石花台'),
  obstacles: layoutObstacles(),
  crowd: {
    perHa: 140,
    linger: mapRing([[126, 176], [172, 178.9], [196, 175.5], [208, 74], [221, 73], [205, 85], [224, 140], [186, 99.5]]),
    draw: 1.4,
  },
}
