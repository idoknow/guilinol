// @frame plan
/**
 * R1b-5 大设施相位（纯函数，t = atmo.uTime 秒）+ 尖叫事件 + 尖叫声源 + 高度夸张系数。
 * 从 rides.ts 拆出：不依赖 three / kit，可在 node --experimental-strip-types 单测里直接跑（sample-r1b5.test.mjs）。
 * 动画（rides.ts 的骨）与尖叫（registry.landCues → ambience.trigger）同一时钟，宿主可复现。
 */
import { MLD_SITES } from '../../contract.ts'
import { PLAN_ENABLED } from '../plan.ts'
import { PLAN_PROFILE } from '../plan/anchors.ts'
import type { SoundSourceSpec } from '../core/types.ts'
// 与 china/spec.ts 构成 ESM 环（spec.ts import rideHeightK）：只在函数体内用对方，不在模块顶层调用或读其 const。
import { CAROUSEL_CYCLE_S, SWING_CYCLE_S, carouselState, swingState } from '../lands/china/spec.ts'
import { flyMoving } from '../rides/dream.flying/timing.ts'
import { screamMoving } from '../rides/dream.scream/timing.ts'
import { htlDropCrossed, htlLiftAt, htlMoving } from '../rides/west.htl/timing.ts'

/** R1b-6a：screamSwing（梦幻世界「惊声尖叫」大摆锤）并入运转层骨（同 1 DC、同一时钟），不再是静置摆臂。 */
export type BigRideId = 'flyingTower' | 'bungee' | 'pirateShip' | 'hongtianlei' | 'coaster' | 'extremeSpin' | 'screamSwing' | 'waterWorld' | 'magicalJourney' | 'carousel' | 'swing'

/** L1 大设施高度夸张系数：规划启用时取锚点 k（SCALE-PLAN §2），否则 1（测绘原尺寸）。 */
export function rideHeightK(anchorId: string): number {
  if (!PLAN_ENABLED) return 1
  for (const a of PLAN_PROFILE.anchors) if (a.id === anchorId) return a.k ?? 1
  return 1
}

// ── 相位 ──────────────────────────────────────────────────────────────────

const TAU = Math.PI * 2
const mod = (a: number, n: number): number => ((a % n) + n) % n
const smooth = (x: number): number => {
  const u = Math.min(1, Math.max(0, x))
  return u * u * (3 - 2 * u)
}
function agm(a: number, b: number): number {
  for (let i = 0; i < 8; i++) [a, b] = [(a + b) / 2, Math.sqrt(a * b)]
  return a
}

/**
 * 海盗船（IDOK-644 第四章修正：等效摆长 11.5 m → 小角周期 6.81 s，满幅 70° 时按椭圆积分 T0 / AGM(1, cos θ0/2) ≈ 7.5 s）：
 * 45 s 一轮。2 s 锁杠 → 5 s 起摆到 38° → 4 s 加到 70° → 22 s 满幅 → 6 s 收摆 → 6 s 停稳上下客（12-10 海盗船重做：满幅 16 → 22 s，停站边界 2 / 39 不变）。
 * 摆相位按 10 ms 表积分（周期随摆幅变，跨轮连续）；amp = 满幅（rad），period = 小角周期。
 */
export const PIRATE_CYCLE = { cycle: 45, period: 6.81, amp: (70 * Math.PI) / 180 } as const
function pirateEnv(c: number): number {
  if (c < 2) return 0
  if (c < 7) return 0.55 * smooth((c - 2) / 5)
  if (c < 11) return 0.55 + 0.45 * smooth((c - 7) / 4)
  if (c < 33) return 1
  if (c < 39) return 1 - smooth((c - 33) / 6)
  return 0
}
/**
 * 「运转中」判定窗沿用 12-10 改包络前的阈值时刻（旧包络 0.5·S((c−2)/6) 与 1 − S((c−30)/9) 过 0.05 的同一组 c），
 * 排队放行 / 氛围 / 黄金样本口径不随满幅加长而漂（窗内外新包络摆幅 < 9°）。
 */
function pirateMoving(c: number): boolean {
  if (c < 8) return 0.5 * smooth((c - 2) / 6) > 0.05
  if (c < 30) return true
  return c < 39 && 1 - smooth((c - 30) / 9) > 0.05
}
const PIRATE_DT = 0.01
const PIRATE_N = Math.round(PIRATE_CYCLE.cycle / PIRATE_DT)
const PIRATE_PH = new Float64Array(PIRATE_N + 1)
for (let i = 1; i <= PIRATE_N; i++) {
  const c = (i - 0.5) * PIRATE_DT
  const a = PIRATE_CYCLE.amp * pirateEnv(c)
  PIRATE_PH[i] = PIRATE_PH[i - 1] + (c >= 2 ? (TAU / (PIRATE_CYCLE.period / agm(1, Math.cos(a / 2)))) * PIRATE_DT : 0)
}
function piratePhase(c: number): number {
  const f = Math.min(PIRATE_N, Math.max(0, c / PIRATE_DT))
  const i = Math.min(PIRATE_N - 1, Math.floor(f))
  return PIRATE_PH[i] + (PIRATE_PH[i + 1] - PIRATE_PH[i]) * (f - i)
}
export function pirateAngle(t: number): number {
  const c = mod(t, PIRATE_CYCLE.cycle)
  return PIRATE_CYCLE.amp * pirateEnv(c) * Math.sin(piratePhase(c))
}

/** 高空飞翔：曲线在 rides/dream.flying/timing.ts（96 s 一轮，共用文件只留转接）。 */
export { flyingAngle, flyingLift, flyingTilt } from '../rides/dream.flying/timing.ts'

/**
 * 蹦极（IDOK-644 第四章修正）：30 s 一轮，真实米（不乘塔高 k）。3 s 台口站立 → 自由落体 18 m（1.92 s）→ 绳拉伸阻尼回弹
 * （绕 34 m 平衡位振荡，首个最低点 ≈ 46 m = 尖叫）→ 12.5 s 起放绳把人落到救生艇 → 15.5 s 解扣，16.5 s 起空绳收回（24 s 到顶）。
 * 救生艇 16.5 → 21.5 s 把人送回塔脚码头，升降笼 22.5 → 28 s 载人上塔，28 → 30 s 走到台口。返回挂点下方深度（m）；boat = 艇上深度。
 */
export const BUNGEE_CYCLE = 30
export const BUNGEE_JUMP = 3
const BUNGEE_FREE = 18
const BUNGEE_E = 34
const BUNGEE_TF = Math.sqrt((2 * BUNGEE_FREE) / 9.8)
const BUNGEE_V = 9.8 * BUNGEE_TF
const BUNGEE_A = 0.3
const BUNGEE_W = 1.6
const BUNGEE_B = (BUNGEE_V - (BUNGEE_E - BUNGEE_FREE) * BUNGEE_A) / BUNGEE_W
function bungeeOsc(u: number): number {
  return BUNGEE_E + Math.exp(-BUNGEE_A * u) * (-(BUNGEE_E - BUNGEE_FREE) * Math.cos(BUNGEE_W * u) + BUNGEE_B * Math.sin(BUNGEE_W * u))
}
/** 放绳 / 解扣 / 收绳时刻（周期内秒）。 */
export const BUNGEE_LOWER = 12.5
export const BUNGEE_UNHOOK = 15.5
export const BUNGEE_REEL = [16.5, 24] as const
const BUNGEE_LOWER_FROM = bungeeOsc(BUNGEE_LOWER - BUNGEE_JUMP - BUNGEE_TF)
/** 首次回弹最低点（尖叫）：振荡导数过零。 */
const BUNGEE_BOTTOM_U = (Math.PI - Math.atan(((BUNGEE_E - BUNGEE_FREE) * BUNGEE_A + BUNGEE_B * BUNGEE_W) / ((BUNGEE_E - BUNGEE_FREE) * BUNGEE_W - BUNGEE_A * BUNGEE_B))) / BUNGEE_W
/** 蹦极尖叫在周期内的时刻（单测用）。 */
export const BUNGEE_SCREAM_AT = BUNGEE_JUMP + BUNGEE_TF + BUNGEE_BOTTOM_U
/** 绳端（跳客脚踝）在挂点下方的深度；解扣后是空绳端。 */
export function bungeeDepth(t: number, boat = 52): number {
  const c = mod(t, BUNGEE_CYCLE)
  if (c < BUNGEE_JUMP) return 0
  if (c < BUNGEE_JUMP + BUNGEE_TF) {
    const u = c - BUNGEE_JUMP
    return 4.9 * u * u
  }
  if (c < BUNGEE_LOWER) return bungeeOsc(c - BUNGEE_JUMP - BUNGEE_TF)
  if (c < BUNGEE_UNHOOK) return BUNGEE_LOWER_FROM + (boat - BUNGEE_LOWER_FROM) * smooth((c - BUNGEE_LOWER) / (BUNGEE_UNHOOK - BUNGEE_LOWER))
  if (c < BUNGEE_REEL[0]) return boat
  if (c < BUNGEE_REEL[1]) return boat * (1 - smooth((c - BUNGEE_REEL[0]) / (BUNGEE_REEL[1] - BUNGEE_REEL[0])))
  return 0
}

/**
 * 轰天雷（V4，曲线在 rides/west.htl/timing.ts）：44 s 一轮。11 s 慢升到 36 m → 塔顶随机悬停 2.6–5.2 s → 1.1 g 推落 →
 * 气垫刹车 → 气炮把座架弹回半空 + 两次小弹 → 缓降回站；运转 ≈ 30 s，站台上下客 ≥ 14 s。返回 0（站台）… 1（塔顶）。
 */
export function htlLift(t: number): number {
  return htlLiftAt(t)
}

/**
 * 破浪过山车（12-10 加圈提速）：71 s 一轮，跑 3 圈。14 s 停站上下客（第 8 s 起停止上座，留 ≥ 6 s 走上车坐好）
 * → 出站 + 链条提升 4.6 m/s → 29.75 s 首次越顶 → 首降破浪 / 零重力翻滚 / 湖心破浪入垂直回环 → 穿站弹射上坡（第 2、3 圈）
 * → 68 s 末圈进站刹车 → 71 s 停稳。几何与速度表在 lands/pacific/coaster-timing.ts（展开里程积分，归一到本周期），这里只给时刻；
 * 各圈事件时刻见 rides/pacific.coaster/timeline.ts（单测与几何互锁）。
 */
export const COASTER_CYCLE = 71
export const COASTER_DWELL = 14
/** 停站最后几秒不再上座（rideMoving 提前报「在转」，流程 canSeat 关闸）。 */
export const COASTER_BOARD_CLOSE = 6
export const COASTER_CREST_AT = 29.75
export const COASTER_BRAKE_AT = 68
/** 尖叫：每圈首降、回环顶（timeline.ts 同值）。 */
const COASTER_SCREAM_AT = [30.4, 35.95, 45.4, 50.5, 59.8, 64.8] as const

/** 惊声尖叫：曲线在 rides/dream.scream/timing.ts（12-10 起 114 s 一轮、摆动约 78 s、停站 36 s，共用文件只留转接）。 */
export { SCREAM_SWING_CYCLE, screamSwingAngle, screamSwingCrossed, screamSwingSpin } from '../rides/dream.scream/timing.ts'
/**
 * 梦幻水世界倾倒水桶（翻斗）：30 s 一轮。0–24 s 蓄水（桶口随水重慢慢前倾到 8°）→ 1.2 s 加速翻到 115° 倒空 →
 * 停 1 s → 3 s easeOutBack 回正（过冲 ≈ 6° 再回 0）。返回绕桶轴转角（rad，正 = 朝桶口方向倾）。
 */
export const WATER_BUCKET = { cycle: 30, fill: 24, tip: 1.2, hold: 1, back: 3, maxDeg: 115 } as const
export function waterBucketTip(t: number): number {
  const W = WATER_BUCKET
  const c = mod(t, W.cycle)
  const top = (W.maxDeg * Math.PI) / 180
  const lean = (8 * Math.PI) / 180
  if (c < W.fill) return lean * (c / W.fill) ** 2
  let u = c - W.fill
  if (u < W.tip) return lean + (top - lean) * (u / W.tip) ** 2
  u -= W.tip
  if (u < W.hold) return top
  u -= W.hold
  if (u < W.back) {
    const x = u / W.back - 1
    const k = 1.70158
    return top * (1 - (1 + (k + 1) * x * x * x + k * x * x))
  }
  return 0
}

/**
 * 梦幻旅程室内矿车（单车，室内轨道一圈）：60 s 一轮。0–8 s 站台上下客 + 锁杠 → 52 s 走完一圈：
 * 出站 / 回站各 3 s 缓动，途中 4 个场景（矿洞 / 峡谷星穹 / 迎面火车头 / 金矿，按 west/legacy journeyTrack 96 m 轨程比例）前减速到 0.45 倍（各 ≈ 3 s）。返回 0…1 轨程比例（跨轮回到 0 = 站台）。
 */
export const JOURNEY_CYCLE = { cycle: 60, dwell: 8, scenes: [0.14, 0.34, 0.64, 0.82] as readonly number[] } as const
const JOURNEY_N = 600
const JOURNEY_U = new Float64Array(JOURNEY_N + 1)
{
  const J = JOURNEY_CYCLE
  const run = J.cycle - J.dwell
  const v = (u: number, c: number) => {
    let f = Math.min(1, smooth(c / 3), smooth((run - c) / 3) + 0.08)
    for (const s0 of J.scenes) f *= 1 - 0.55 * Math.exp(-(((u - s0) / 0.035) ** 2))
    return f
  }
  // 先按单位速度积分，再整体缩放到 run 秒走完 1
  const dt = run / JOURNEY_N
  let u = 0
  const raw: number[] = [0]
  for (let i = 1; i <= JOURNEY_N; i++) {
    u += v(Math.min(1, u), (i - 0.5) * dt) * dt
    raw.push(u)
  }
  for (let i = 0; i <= JOURNEY_N; i++) JOURNEY_U[i] = raw[i] / u
}
export function journeyCart(t: number): number {
  const J = JOURNEY_CYCLE
  const c = mod(t, J.cycle) - J.dwell
  if (c <= 0) return 0
  const f = Math.min(JOURNEY_N, (c / (J.cycle - J.dwell)) * JOURNEY_N)
  const i = Math.min(JOURNEY_N - 1, Math.floor(f))
  return Math.min(1, JOURNEY_U[i] + (JOURNEY_U[i + 1] - JOURNEY_U[i]) * (f - i))
}

/** 中国城旋转木马 / 疯狂秋千周期（live binding，不在顶层求值）；停稳窗 / 乘坐时长跟 spec.ts 分段表走。 */
export { CAROUSEL_CYCLE_S as CAROUSEL_CYCLE, SWING_CYCLE_S as SWING_CYCLE }

/** 此刻是否在运转（atmos.ridesMovingInView 口径：上下客 / 停站不算）。 */
export function rideMoving(id: BigRideId, t: number): boolean {
  switch (id) {
    case 'pirateShip':
      return pirateMoving(mod(t, PIRATE_CYCLE.cycle))
    case 'flyingTower':
      return flyMoving(t)
    case 'bungee': {
      const c = mod(t, BUNGEE_CYCLE)
      return c >= BUNGEE_JUMP && c < 28
    }
    case 'hongtianlei':
      return htlMoving(t)
    case 'coaster':
      return mod(t, COASTER_CYCLE) >= COASTER_DWELL - COASTER_BOARD_CLOSE
    case 'extremeSpin':
      return true
    case 'screamSwing':
      return screamMoving(t)
    case 'waterWorld': {
      const c = mod(t, WATER_BUCKET.cycle)
      return c >= WATER_BUCKET.fill && c < WATER_BUCKET.fill + WATER_BUCKET.tip + WATER_BUCKET.hold + WATER_BUCKET.back
    }
    case 'magicalJourney':
      return mod(t, JOURNEY_CYCLE.cycle) >= JOURNEY_CYCLE.dwell
    case 'carousel':
      return carouselState(t).speed > 0
    case 'swing': {
      const s = swingState(t)
      return s.speed > 0 || s.lift > 0
    }
  }
}

// ── 尖叫（挂相位事件） ──────────────────────────────────────────────────

export const BIG_RIDE_SCREAM: Readonly<Record<'pirateShip' | 'bungee' | 'hongtianlei' | 'coaster', string>> = {
  pirateShip: 'ride.pirate-scream',
  bungee: 'ride.bungee-scream',
  hongtianlei: 'ride.htl-scream',
  coaster: 'ride.coaster-scream',
}

/** (t0, t1] 跨过周期内时刻 at 吗。 */
function crossed(t0: number, t1: number, cycle: number, at: number): boolean {
  return Math.floor((t1 - at) / cycle) !== Math.floor((t0 - at) / cycle)
}

/** (t0, t1] 内大设施相位事件：海盗船满幅正向顶点、蹦极首次回弹最低点、轰天雷坠落起点、过山车越过坡顶。 */
export function bigRideCues(t0: number, t1: number, out: string[] = []): string[] {
  out.length = 0
  if (!(t1 > t0) || t1 - t0 > 1) return out
  const p0 = mod(t0, PIRATE_CYCLE.cycle)
  const p1 = mod(t1, PIRATE_CYCLE.cycle)
  if (p1 > p0) {
    const f0 = piratePhase(p0)
    const f1 = piratePhase(p1)
    if (Math.cos(f0) > 0 && Math.cos(f1) <= 0 && Math.sin(f1) > 0 && pirateEnv(p1) >= 0.8) out.push(BIG_RIDE_SCREAM.pirateShip)
  }
  if (crossed(t0, t1, BUNGEE_CYCLE, BUNGEE_SCREAM_AT)) out.push(BIG_RIDE_SCREAM.bungee)
  if (!Number.isNaN(htlDropCrossed(t0, t1, 0.05))) out.push(BIG_RIDE_SCREAM.hongtianlei)
  for (const at of COASTER_SCREAM_AT) if (crossed(t0, t1, COASTER_CYCLE, at)) out.push(BIG_RIDE_SCREAM.coaster)
  return out
}

/**
 * 大设施尖叫声源（远传：湖面开阔，SCALE-PLAN §3 要求湖岸路 250–300 m 外听得到海盗船顶点）。
 * attraction 置位 = 只在 trigger()（相位事件）时响，不走 ambience 的自动轮播。
 */
export function bigRideSounds(): SoundSourceSpec[] {
  const s = MLD_SITES
  return [
    { id: BIG_RIDE_SCREAM.pirateShip, kind: 'scream', at: [s.pirateShip.x, s.pirateShip.z], y: 18, radiusM: 320, gain: 0.3, attraction: 'ride.pirateShip' },
    { id: BIG_RIDE_SCREAM.bungee, kind: 'scream', at: [s.bungee.x, s.bungee.z], y: 40, radiusM: 260, gain: 0.26, attraction: 'ride.bungee' },
    { id: BIG_RIDE_SCREAM.hongtianlei, kind: 'scream', at: [s.hongtianlei.x, s.hongtianlei.z], y: 30, radiusM: 300, gain: 0.3, attraction: 'ride.hongtianlei' },
    { id: BIG_RIDE_SCREAM.coaster, kind: 'scream', at: [s.coasterStation.x - 14, s.coasterStation.z - 38], y: 28, radiusM: 260, gain: 0.28, attraction: 'ride.coaster' },
  ]
}
