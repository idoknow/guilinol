/**
 * 摆摊客流与结算的纯逻辑（docs/stall.md「客流」「结算」）：不引运行时，node 单测直接跑。
 *
 * 客流分 = 人流热度 × 城市潮汐 × 摊种整点倍率 × 傍晚晚上加成 × 雨天 × 热点区偏好 × 基础倍率 × 口碑 × 气味招客，
 * 来客间隔按分数反比、再按指数分布摇；数值是 B 路拍板定的（老板 12-11 过目）。
 */
import type {StallAura, StallDemand, StallServe, StallServeOutcome} from '../contract'

/** 17–22 点客流加成（老板拍板）。 */
export const EVENING = {from: 17, to: 22, mul: 1.35} as const
/** 分数 1 时平均多少秒来一位客。 */
export const BASE_GAP_S = 32
export const GAP_MIN_S = 6
export const GAP_MAX_S = 150
/** 同时站在摊前的顾客上限（= 同时排队的订单上限）。 */
export const MAX_ORDERS = 4
/** 钱箱自动结算间隔（老板拍板 3 分钟）。 */
export const BOX_EVERY_MS = 180_000
/** 服务端 `mission_errand:stall_*` 规则：单笔 ≤ 800，同源两笔间隔 ≥ 30 s，每天 ≤ 6000。 */
export const SETTLE = {maxPerTx: 800, minGapMs: 30_000, maxPerDay: 6_000} as const
/** 没摆过的摊种开张口碑。 */
export const REP_START = 0.5

/** 默认夜市曲线（24 个整点）：早上冷清，中午一波，傍晚到夜里最旺。 */
export const NIGHT_MARKET: readonly number[] = [
  0.35, 0.2, 0.12, 0.08, 0.06, 0.1, 0.25, 0.45, 0.55, 0.6, 0.7, 0.85, 1.0, 0.9, 0.8, 0.85, 1.0, 1.2, 1.35, 1.45, 1.45,
  1.35, 1.0, 0.6,
]

/** 24 点曲线按小时线性插值。 */
export function hourlyAt(curve: readonly number[], hour: number): number {
  if (curve.length !== 24) return 1
  const h = (((hour % 24) + 24) % 24) as number
  const i = Math.floor(h)
  const t = h - i
  const a = curve[i] ?? 1
  const b = curve[(i + 1) % 24] ?? 1
  return a + (b - a) * t
}

export interface FlowInput {
  /** `sampleSpatialHeat(x, z).pedBoost`（0.55–2.6）。 */
  heat: number
  /** `sampleCityTide(hour, weather, kind).pedFactor`（0.15–1.8，已含天气）。 */
  tide: number
  hour: number
  rain: boolean
  /** 0–1。 */
  rep: number
  /** 最近的热点区 id（`GUILIN_FLOW_ZONES`），没有填 null。 */
  zoneId: string | null
  demand?: StallDemand
  aura?: StallAura
  /** 此刻的味浓度 0–1（工作台 `aura()`）：招人和劝退都按它缩放。不填按 1（摊种的 aura 原样生效）。 */
  auraLevel?: number
}

const fin = (v: number, d: number) => (Number.isFinite(v) ? v : d)

/** 客流分：1 = 平常日子平常地段，傍晚热闹街口能到 5 以上。 */
export function flowScore(f: FlowInput): number {
  const d = f.demand ?? {}
  const hourly = hourlyAt(d.hourly ?? NIGHT_MARKET, f.hour)
  const h = (((f.hour % 24) + 24) % 24) as number
  const eve = h >= EVENING.from && h < EVENING.to ? EVENING.mul : 1
  const rain = f.rain ? fin(d.rain ?? 1, 1) : 1
  const zone = f.zoneId && d.zones ? fin(d.zones[f.zoneId] ?? 1, 1) : 1
  const rep = 0.6 + 0.8 * Math.min(1, Math.max(0, fin(f.rep, REP_START)))
  const level = Math.min(1, Math.max(0, fin(f.auraLevel ?? 1, 1)))
  const aura = f.aura ? 1 + level * (Math.max(0, f.aura.lure) - 0.5 * Math.max(0, f.aura.repel)) : 1
  const s =
    Math.max(0, fin(f.heat, 1)) *
    Math.max(0, fin(f.tide, 1)) *
    hourly *
    eve *
    rain *
    zone *
    Math.max(0, fin(d.base ?? 1, 1)) *
    rep *
    Math.max(0.2, aura)
  return Math.max(0, s)
}

/** 平均来客间隔（秒）。 */
export function meanGap(score: number): number {
  if (!(score > 0)) return GAP_MAX_S
  return Math.min(GAP_MAX_S, Math.max(GAP_MIN_S, BASE_GAP_S / score))
}

/** 下一位客人多少秒后到：指数分布，掐头去尾免得扎堆或干等。`u` 是 [0,1) 的可复现随机数。 */
export function nextGap(score: number, u: number): number {
  const m = meanGap(score)
  const k = -Math.log(1 - Math.min(0.999, Math.max(0, u)))
  return m * Math.min(2.5, Math.max(0.35, k))
}

/** 顾客愿意等多久（秒，从点单起算）。 */
export function patienceFor(makeSeconds: number, demandPatience = 1): number {
  const make = Math.max(1, fin(makeSeconds, 10))
  return (make * 4.4 + 24) * Math.max(0.3, fin(demandPatience, 1))
}

/** 耐心见底后再催多久才走（秒）：容错时间，这段时间交付照样收钱，只是星少。 */
export const PATIENCE_GRACE_S = 10

/** 交付：实收、小费、星级。`waited` 是等了多久占耐心的比例（0–1）。 */
export function serveOutcome(price: number, serve: StallServe, waited: number): StallServeOutcome {
  const q = Math.min(1, Math.max(0, fin(serve.quality, 0)))
  const charge = serve.charge == null ? price : serve.charge
  const paid = Math.max(0, Math.round(fin(charge, price)))
  const tip = q >= 0.9 ? Math.max(1, Math.round(price * 0.15)) : 0
  let stars = Math.round(1 + q * 4)
  if (waited > 0.8) stars -= 1
  return {paid, tip, stars: Math.min(5, Math.max(1, stars))}
}

/** 口碑：每单按星级挪一点，等不及走掉的扣得多。 */
const clamp01 = (v: number) => Math.min(1, Math.max(0, fin(v, 0)))

/** 过路人闻到味的距离（米）：味越浓飘得越远，浓度 0 时 0.35 倍半径，满浓度 0.7 倍。 */
export function auraReach(aura: StallAura, level: number): number {
  return Math.max(0, fin(aura.radius, 0)) * (0.35 + 0.35 * clamp01(level))
}

/** 过路人闻到味后掉头嫌弃、被吸引的概率（各不超过 0.6）：味越浓两头的人都越多。 */
export function auraOdds(aura: StallAura, level: number): {repel: number; lure: number} {
  const k = 0.6 + 1.2 * clamp01(level)
  return {
    repel: Math.min(0.6, Math.max(0, fin(aura.repel, 0)) * k),
    lure: Math.min(0.6, Math.max(0, fin(aura.lure, 0)) * k),
  }
}

/** 过路人平均间隔（秒）：分数 1 时 14 s，越旺越密，4–20 s。 */
export function passGap(score: number): number {
  return Math.min(20, Math.max(4, 14 / Math.sqrt(Math.max(0.2, fin(score, 1)))))
}

export function repAfter(rep: number, stars: number | 'walkout'): number {
  const r = Math.min(1, Math.max(0, fin(rep, REP_START)))
  const d = stars === 'walkout' ? -0.03 : (Math.min(5, Math.max(1, stars)) - 3) * 0.012
  return Math.min(1, Math.max(0.05, r + d))
}

/** 北京时间日序号（服务端按北京时间算每日上限）。 */
export function beijingDay(now: number): number {
  return Math.floor((now + 8 * 3_600_000) / 86_400_000)
}

export interface BoxState {
  pending: number
  paidAt: number
  paidDay: number
  paidToday: number
}

/**
 * 钱箱这一刻能结多少：没到间隔、没钱返回 0；单笔不超 800；当天快到 6000 封顶时只结剩下的额度
 * （`capped` = 今天已封顶，超出的钱留不住，调用方提示）。
 */
export function settleAmount(box: BoxState, now: number): {amount: number; capped: boolean} {
  if (box.pending <= 0) return {amount: 0, capped: false}
  if (now - box.paidAt < SETTLE.minGapMs && box.paidAt <= now) return {amount: 0, capped: false}
  const today = box.paidDay === beijingDay(now) ? box.paidToday : 0
  const room = Math.max(0, SETTLE.maxPerDay - today)
  const amount = Math.min(box.pending, SETTLE.maxPerTx, room)
  return {amount, capped: room < box.pending && room <= SETTLE.maxPerTx}
}
