/**
 * 灵湖烟花排程（纯函数，无 three 依赖，单测直接调）：按北京时间 0.2 s 时间槽确定性生成，所有玩家同一时刻同一场烟花。
 * 平时约 1.6 发/秒 + 每 18 s 三连齐射；20:30 / 21:00 / 21:30 起各 5 分钟高潮约 5.2 发/秒 + 每 7 s 五连齐射 + 湖面扇形喷花。
 */
import {WATER_Y} from '../terrain.ts'
import {PARK_CLEARING_MIN, PARK_FIREWORKS_MIN} from './park-clock.ts'

export const SLOT_S = 0.2
/** 高潮起点（北京时间分钟）：20:30 / 21:00 / 21:30，各持续 5 分钟。 */
export const CLIMAX_STARTS = [1230, 1260, 1290] as const
export const CLIMAX_MIN = 5
const RAMP_IN_MIN = 10 / 60
const RAMP_OUT_MIN = 20 / 60

/** 壳型：0 牡丹 / 1 变色菊 / 2 金垂柳 / 3 环 / 4 爱心 / 5 棕榈 / 6 闪烁 / 7 双层 / 8 湖面扇形喷花（与顶点着色器同号）。 */
export const ShellType = {
  Peony: 0,
  Chrys: 1,
  Willow: 2,
  Ring: 3,
  Heart: 4,
  Palm: 5,
  Strobe: 6,
  Double: 7,
  Fan: 8,
} as const
export type ShellType = (typeof ShellType)[keyof typeof ShellType]

export interface ShellSpec {
  /** 发射时刻（北京时间当日秒）。 */
  readonly ts: number
  readonly type: ShellType
  /** 爆点（扇形喷花为湖面喷口）。 */
  readonly x: number
  readonly y: number
  readonly z: number
  readonly radius: number
  /** 升空秒数（扇形 0）。 */
  readonly rise: number
  readonly life: number
  readonly c1: number
  readonly c2: number
  readonly seed: number
  /** 尺寸 / 亮度倍率。 */
  readonly gain: number
}

/** 北京时间分钟 → 高潮强度 0..1（只看三段高潮窗口；是否在烟花时段由调用方判断）。 */
export function climaxAt(minute: number): number {
  let best = 0
  for (const s of CLIMAX_STARTS) {
    const e = s + CLIMAX_MIN
    if (minute < s || minute >= e + RAMP_OUT_MIN) continue
    const kIn = Math.min(1, (minute - s) / RAMP_IN_MIN)
    const kOut = minute < e ? 1 : 1 - (minute - e) / RAMP_OUT_MIN
    best = Math.max(best, Math.min(kIn, kOut))
  }
  return best
}

/** 烟花时段（北京时间分钟）。 */
export const inFireworksWindow = (minute: number) => minute >= PARK_FIREWORKS_MIN && minute < PARK_CLEARING_MIN

function hash(n: number, k: number): number {
  let h = (Math.imul(n | 0, 374761393) + Math.imul(k | 0, 668265263)) | 0
  h = Math.imul(h ^ (h >>> 13), 1274126177)
  h ^= h >>> 16
  return (h >>> 0) / 4294967296
}

/** 发射台（灵湖水面上空，亲水观景位 WATERFRONT_VANTAGE 正前方展开）。 */
const PADS: readonly (readonly [number, number])[] = [
  [102, 74],
  [76, 98],
  [124, 54],
  [88, 10],
  [118, -26],
  [144, 88],
  [118, 118],
  [60, 40],
  [150, 20],
]
/** 湖面扇形喷花喷口（近岸低空层）。 */
const FAN_PADS: readonly (readonly [number, number])[] = [
  [92, 96],
  [116, 90],
  [140, 96],
  [104, 70],
  [130, 70],
]

const PAL = {
  red: 0xff3a24,
  orange: 0xff8a1e,
  gold: 0xffc04a,
  white: 0xfff1d6,
  green: 0x3dff6e,
  teal: 0x2ee6b0,
  blue: 0x3f8cff,
  violet: 0xa45cff,
  pink: 0xff4fa0,
  silver: 0xcfe2ff,
} as const
const PAIRS: readonly (readonly [number, number])[] = [
  [PAL.red, PAL.gold],
  [PAL.green, PAL.white],
  [PAL.blue, PAL.silver],
  [PAL.pink, PAL.gold],
  [PAL.gold, PAL.red],
  [PAL.violet, PAL.teal],
  [PAL.teal, PAL.gold],
  [PAL.white, PAL.blue],
  [PAL.orange, PAL.green],
  [PAL.red, PAL.white],
  [PAL.green, PAL.pink],
  [PAL.blue, PAL.gold],
]
const TYPE_W_NORMAL = [3, 2, 1.5, 1, 0.6, 0.8, 1, 1] as const
const TYPE_W_CLIMAX = [2, 2, 2, 1, 0.8, 1.2, 1.6, 2] as const
const LIFE = [2.4, 3.0, 4.2, 2.4, 2.6, 3.2, 3.0, 2.8, 1.8] as const
const RADIUS = [
  [16, 24],
  [18, 26],
  [20, 30],
  [16, 22],
  [14, 18],
  [18, 24],
  [16, 22],
  [20, 28],
  [14, 20],
] as const

function pickType(u: number, climax: number): ShellType {
  let sum = 0
  for (let i = 0; i < 8; i++) sum += TYPE_W_NORMAL[i] + (TYPE_W_CLIMAX[i] - TYPE_W_NORMAL[i]) * climax
  let acc = 0
  for (let i = 0; i < 8; i++) {
    acc += (TYPE_W_NORMAL[i] + (TYPE_W_CLIMAX[i] - TYPE_W_NORMAL[i]) * climax) / sum
    if (u < acc) return i as ShellType
  }
  return ShellType.Peony
}

const FAN_COLORS: readonly (readonly [number, number])[] = [
  [PAL.gold, PAL.orange],
  [PAL.red, PAL.gold],
  [PAL.green, PAL.gold],
  [PAL.blue, PAL.silver],
  [PAL.pink, PAL.gold],
]
function makeShell(slot: number, k: number, climax: number, forceType?: ShellType, padIdx?: number): ShellSpec {
  const r = (j: number) => hash(slot, k * 16 + j)
  const type = forceType ?? pickType(r(0), climax)
  const fan = type === ShellType.Fan
  const pads = fan ? FAN_PADS : PADS
  const pad = pads[(padIdx ?? Math.floor(r(1) * pads.length)) % pads.length]
  const big = 1 + climax * 0.18
  const [r0, r1] = RADIUS[type]
  const radius = (r0 + (r1 - r0) * r(2)) * big
  const y = fan ? WATER_Y + 0.6 : 34 + r(3) * 22 + climax * 8
  let [c1, c2] = PAIRS[Math.floor(r(4) * PAIRS.length)]
  if (type === ShellType.Willow || type === ShellType.Palm) {
    const u = r(5)
    if (u < 0.45) [c1, c2] = [PAL.gold, PAL.orange]
    else if (u < 0.7) [c1, c2] = [PAL.white, PAL.gold]
    else c2 = PAL.gold
  } else if (type === ShellType.Heart) [c1, c2] = r(5) < 0.6 ? [PAL.pink, PAL.red] : [PAL.red, PAL.gold]
  else if (fan) [c1, c2] = FAN_COLORS[Math.floor(r(5) * FAN_COLORS.length)]
  return {
    ts: slot * SLOT_S + r(6) * SLOT_S * 0.9,
    type,
    x: pad[0] + (r(7) - 0.5) * 12,
    y,
    z: pad[1] + (r(8) - 0.5) * 12,
    radius,
    rise: fan ? 0 : 1.0 + (y - WATER_Y) / 90 + r(9) * 0.25,
    life: LIFE[type] * (0.9 + r(10) * 0.2),
    c1,
    c2,
    seed: r(11),
    gain: (fan ? 0.6 : 1) * (1 + climax * 0.12),
  }
}

/** 某时间槽发射的烟花（确定性；climax 0..1）。 */
export function shellsForSlot(slot: number, climax: number, out: ShellSpec[]): ShellSpec[] {
  out.length = 0
  const rate = 1.6 + 3.6 * climax
  const p = rate * SLOT_S
  if (hash(slot, 1) < p) out.push(makeShell(slot, 1, climax))
  if (hash(slot, 2) < p - 1) out.push(makeShell(slot, 2, climax))
  // 齐射：平时每 18 s 三连，高潮每 7 s 五连（同型同色排开）
  const salvoEvery = climax > 0.5 ? 35 : 90
  if (slot % salvoEvery === 0) {
    const n = climax > 0.5 ? 5 : 3
    const t = pickType(hash(slot, 3), climax)
    const base = Math.floor(hash(slot, 4) * PADS.length)
    for (let i = 0; i < n; i++) out.push(makeShell(slot, 3, climax, t, base + i * 2))
  }
  // 湖面扇形喷花低空层：高潮约 1.2 发/秒，平时偶尔
  if (hash(slot, 5) < (climax > 0 ? 0.24 * climax : 0) + 0.02) out.push(makeShell(slot, 5, climax, ShellType.Fan))
  return out
}
