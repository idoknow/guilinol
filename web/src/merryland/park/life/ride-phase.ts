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
 * 45 s 一轮。2 s 锁杠 → 6 s 起摆到 35° → 6 s 加到 70° → 16 s 满幅 → 9 s 收摆 → 6 s 停稳上下客。
 * 摆相位按 10 ms 表积分（周期随摆幅变，跨轮连续）；amp = 满幅（rad），period = 小角周期。
 */
export const PIRATE_CYCLE = { cycle: 45, period: 6.81, amp: (70 * Math.PI) / 180 } as const
function pirateEnv(c: number): number {
  if (c < 2) return 0
  if (c < 8) return 0.5 * smooth((c - 2) / 6)
  if (c < 14) return 0.5 + 0.5 * smooth((c - 8) / 6)
  if (c < 30) return 1
  if (c < 39) return 1 - smooth((c - 30) / 9)
  return 0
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

/**
 * 高空飞翔（Star Flyer 塔式飞椅，报告第四章：挂点 r0 5.9 m、链 6.8 m、峰值 9 rpm ≈ 42° 外甩）：48 s 一轮。
 * 8 s 上客（底、静止）→ 6 s 起转到 6.5 rpm 并离地 → 10 s 升到塔顶、加到 9 rpm → 10 s 顶段波浪升降（95 / 62 / 100 / 83 %）
 * → 8 s 边降边减到 4.5 rpm → 2 s 停转 → 4 s 下客。转速分段线性（角度解析积分、跨轮连续），升降分段 smooth。
 */
const FLY_CYCLE = 48
/** 与轰天雷 / 海盗船 / 蹦极 / 过山车错开（sample-r1b5：任意时刻 ≥ 2 座大设施在转）。 */
const FLY_OFF = 12
const FLY_RPM: readonly (readonly [number, number])[] = [[0, 0], [8, 0], [14, 6.5], [22, 9], [36, 9], [40, 4.5], [42, 0], [48, 0]]
const FLY_LIFT: readonly (readonly [number, number])[] = [[0, 0], [8, 0], [14, 0.06], [24, 0.95], [27, 0.62], [30.5, 1], [34, 0.83], [42, 0], [48, 0]]
const RPM2W = TAU / 60
const FLY_ACC: number[] = [0]
for (let i = 1; i < FLY_RPM.length; i++) FLY_ACC.push(FLY_ACC[i - 1] + ((FLY_RPM[i - 1][1] + FLY_RPM[i][1]) / 2) * RPM2W * (FLY_RPM[i][0] - FLY_RPM[i - 1][0]))
const FLY_TURN = FLY_ACC[FLY_ACC.length - 1]
function flyRpm(c: number): number {
  for (let i = 1; i < FLY_RPM.length; i++) {
    const [c1, r1] = FLY_RPM[i]
    if (c < c1) {
      const [c0, r0] = FLY_RPM[i - 1]
      return r0 + ((r1 - r0) * (c - c0)) / (c1 - c0)
    }
  }
  return 0
}
function flyPhi(c: number): number {
  for (let i = 1; i < FLY_RPM.length; i++) {
    const [c1, r1] = FLY_RPM[i]
    if (c < c1) {
      const [c0, r0] = FLY_RPM[i - 1]
      const u = c - c0
      return FLY_ACC[i - 1] + (r0 * u + ((r1 - r0) * u * u) / (2 * (c1 - c0))) * RPM2W
    }
  }
  return FLY_TURN
}
export function flyingAngle(t: number): number {
  const s = t - FLY_OFF
  const n = Math.floor(s / FLY_CYCLE)
  return mod(FLY_TURN * n + flyPhi(s - n * FLY_CYCLE), TAU)
}
/** 吊臂座架沿塔身上升比例（0 = 站台，1 = 塔顶运行位）。 */
export function flyingLift(t: number): number {
  const c = mod(t - FLY_OFF, FLY_CYCLE)
  for (let i = 1; i < FLY_LIFT.length; i++) {
    const [c1, h1] = FLY_LIFT[i]
    if (c < c1) {
      const [c0, h0] = FLY_LIFT[i - 1]
      return h0 + (h1 - h0) * smooth((c - c0) / (c1 - c0))
    }
  }
  return 0
}
/** 飞椅外甩角（rad）：圆锥摆稳态 g·tanθ = ω²(r0 + L·sinθ)，r0 5.9 / L 6.8，再扣 4 % 高空风阻（9 rpm → ≈ 42°）。 */
export function flyingTilt(t: number): number {
  const w = flyRpm(mod(t - FLY_OFF, FLY_CYCLE)) * RPM2W
  if (w < 1e-4) return 0
  let th = 0.3
  for (let i = 0; i < 8; i++) th = Math.atan((w * w * (5.9 + 6.8 * Math.sin(th))) / 9.8)
  return th * 0.96
}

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
 * 轰天雷（Power Tower 式弹射塔，报告第四章修正）：30 s 一轮。弹射：0.72 s 匀加速到 35 % 行程
 * + 1.78 s easeOutQuad 重力减速冲顶 → 0.6 s 顶端失重悬停 → 坠落：1.38 s 自由落体（easeInQuad）到 61 % + 0.77 s 气垫缓冲
 * （easeOutQuad）刹停在 39.6 % → 5 段衰减回弹（8 s）→ 1.25 s 停稳 → 5 s 缓降回站 → 10.5 s 下客 / 上客 / 增压。返回 0（站台）… 1（塔顶）。
 */
const HTL_CYCLE = 30
/** 弹射起点（上客 / 增压段放在周期尾 HTL_END … 30 s，与其他大设施窗口错开）。 */
const HTL_SHOT = 0
const HTL_DROP = HTL_SHOT + 0.72 + 1.78 + 0.6
const HTL_BRAKE = 0.396
const HTL_BOUNCE: readonly (readonly [number, number])[] = [[2, 0.22], [1.8, 0.14], [1.6, 0.085], [1.4, 0.05], [1.2, 0.025]]
const HTL_END = HTL_DROP + 1.38 + 0.77 + 8 + 1.25 + 5
export function htlLift(t: number): number {
  const c = mod(t, HTL_CYCLE)
  if (c < HTL_SHOT) return 0
  let u = c - HTL_SHOT
  if (u < 0.72) return 0.35 * (u / 0.72) ** 2
  u -= 0.72
  if (u < 1.78) return 0.35 + 0.65 * (1 - (1 - u / 1.78) ** 2)
  if (c < HTL_DROP) return 1
  u = c - HTL_DROP
  if (u < 1.38) return 1 - 0.3875 * (u / 1.38) ** 2
  u -= 1.38
  if (u < 0.77) return 0.6125 - (0.6125 - HTL_BRAKE) * (1 - (1 - u / 0.77) ** 2)
  u -= 0.77
  for (const [d, h] of HTL_BOUNCE) {
    if (u < d) return HTL_BRAKE + h * Math.sin((Math.PI * u) / d)
    u -= d
  }
  if (u < 1.25) return HTL_BRAKE
  u -= 1.25
  if (u < 5) return HTL_BRAKE * (1 - smooth(u / 5))
  return 0
}

/**
 * 破浪过山车（IDOK-644 第四章修正）：48 s 一轮。8 s 停站上下客 → 出站 + 链条提升（≈ 3.5 m/s）→ 23 s 过坡顶
 * → 能量守恒惯性滑行（首降 / 驼峰 / 回头弯）→ 44 s 进站刹车 → 48 s 停稳。几何与速度表在 lands/pacific（轨道弧长），这里只给时刻。
 */
export const COASTER_CYCLE = 48
export const COASTER_DWELL = 8
export const COASTER_CREST_AT = 23
export const COASTER_BRAKE_AT = 44
/** 尖叫：越过坡顶首降、驼峰失重。 */
const COASTER_SCREAM_AT = [23.4, 30.5] as const

/**
 * 惊声尖叫（Giant Frisbee 大摆锤，报告第四章：臂 14.5 m 小角周期 7.64 s，±110° 按椭圆积分 T0 / AGM(1, cos θ0/2) ≈ 9.9 s、
 * 计配重复摆惯量 ≈ 10.1 s；座环 5 → 11 rpm）：60 s 一轮。6 s 上客 → 3 s 降地板 → 20 s 逐摆加幅（周期随摆幅 7.6 → 9.2 s）
 * → 14 s 满幅 ±110° → 10 s 收摆 → 3 s 升地板 → 4 s 下客。摆相位 / 盘转角按 10 ms 表积分（周期随摆幅变，跨轮连续）。
 * 尖叫 = 满幅段每个正向顶点。period = 小角周期，amp = 满幅（rad）。
 */
export const SCREAM_SWING_CYCLE = { cycle: 60, period: 7.64, amp: (110 * Math.PI) / 180 } as const
const SCREAM_GO = 9
function screamEnv(c: number): number {
  if (c < SCREAM_GO) return 0
  if (c < 29) return smooth((c - SCREAM_GO) / 20)
  if (c < 43) return 1
  return 1 - smooth((c - 43) / 10)
}
function screamRpm(c: number): number {
  if (c < SCREAM_GO) return 0
  if (c < 29) return 5 * smooth((c - SCREAM_GO) / 3) + 6 * smooth((c - SCREAM_GO) / 20)
  if (c < 43) return 11
  return 11 * (1 - smooth((c - 43) / 10))
}
const SCREAM_DT = 0.01
const SCREAM_N = Math.round(SCREAM_SWING_CYCLE.cycle / SCREAM_DT)
const SCREAM_PH = new Float64Array(SCREAM_N + 1)
const SCREAM_SP = new Float64Array(SCREAM_N + 1)
for (let i = 1; i <= SCREAM_N; i++) {
  const c = (i - 0.5) * SCREAM_DT
  const a = SCREAM_SWING_CYCLE.amp * screamEnv(c)
  const T = (SCREAM_SWING_CYCLE.period / agm(1, Math.cos(a / 2))) * (1 + (0.02 * a) / SCREAM_SWING_CYCLE.amp)
  SCREAM_PH[i] = SCREAM_PH[i - 1] + (c >= SCREAM_GO ? (TAU / T) * SCREAM_DT : 0)
  SCREAM_SP[i] = SCREAM_SP[i - 1] + screamRpm(c) * RPM2W * SCREAM_DT
}
function screamTab(tab: Float64Array, c: number): number {
  const f = Math.min(SCREAM_N, Math.max(0, c / SCREAM_DT))
  const i = Math.min(SCREAM_N - 1, Math.floor(f))
  return tab[i] + (tab[i + 1] - tab[i]) * (f - i)
}
export function screamSwingAngle(t: number): number {
  const c = mod(t, SCREAM_SWING_CYCLE.cycle)
  return SCREAM_SWING_CYCLE.amp * screamEnv(c) * Math.sin(screamTab(SCREAM_PH, c))
}
/** 座环自转角（摆动期 5 → 11 rpm，停摆时保持，跨轮连续）。 */
export function screamSwingSpin(t: number): number {
  const n = Math.floor(t / SCREAM_SWING_CYCLE.cycle)
  return mod(SCREAM_SP[SCREAM_N] * n + screamTab(SCREAM_SP, mod(t, SCREAM_SWING_CYCLE.cycle)), TAU)
}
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

/** (t0, t1] 内惊声尖叫满幅正向顶点（与 bigRideCues 的海盗船同口径）。 */
export function screamSwingCrossed(t0: number, t1: number): boolean {
  if (!(t1 > t0) || t1 - t0 > 1) return false
  const p0 = mod(t0, SCREAM_SWING_CYCLE.cycle)
  const p1 = mod(t1, SCREAM_SWING_CYCLE.cycle)
  if (!(p1 > p0)) return false
  const f0 = screamTab(SCREAM_PH, p0)
  const f1 = screamTab(SCREAM_PH, p1)
  return Math.cos(f0) > 0 && Math.cos(f1) <= 0 && Math.sin(f1) > 0 && screamEnv(p1) >= 0.8
}

/** 中国城旋转木马 / 疯狂秋千周期（live binding，不在顶层求值）；停稳窗 / 乘坐时长跟 spec.ts 分段表走。 */
export { CAROUSEL_CYCLE_S as CAROUSEL_CYCLE, SWING_CYCLE_S as SWING_CYCLE }

/** 此刻是否在运转（atmos.ridesMovingInView 口径：上下客 / 停站不算）。 */
export function rideMoving(id: BigRideId, t: number): boolean {
  switch (id) {
    case 'pirateShip':
      return pirateEnv(mod(t, PIRATE_CYCLE.cycle)) > 0.05
    case 'flyingTower': {
      const c = mod(t - FLY_OFF, FLY_CYCLE)
      return c >= 8 && c < 44
    }
    case 'bungee': {
      const c = mod(t, BUNGEE_CYCLE)
      return c >= BUNGEE_JUMP && c < 28
    }
    case 'hongtianlei': {
      const c = mod(t, HTL_CYCLE)
      return c >= HTL_SHOT && c < HTL_END
    }
    case 'coaster':
      return mod(t, COASTER_CYCLE) >= COASTER_DWELL
    case 'extremeSpin':
      return true
    case 'screamSwing':
      return screamEnv(mod(t, SCREAM_SWING_CYCLE.cycle)) > 0.05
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
  if (crossed(t0, t1, HTL_CYCLE, HTL_DROP + 0.05)) out.push(BIG_RIDE_SCREAM.hongtianlei)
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
