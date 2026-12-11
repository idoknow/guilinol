/**
 * NPC 路遇对话 · 选句（纯逻辑，无 DOM / three，node 单测直接调）。
 *
 * - 语料（lines/*.ts）启动时拍平成一张表，每类一个下标区间；类别名形如 `cut.elder`、`fac.china.carousel.near`、`time.dusk`。
 * - 同一句 REPEAT_S 秒内不重说；一类说完了返回 -1，由调用方换一类。
 * - 说话人身份：复刻 life/looks.ts buildLooks 的外观哈希（look → 年龄段 / 性别 / 身高），不改 looks.ts（life/looks.test.mjs 逐 look 对齐）。
 * - 时段：北京时间分钟（park-clock），烟花高潮由调用方按 fireworks-schedule 判好传进来。
 */
import {FAC} from './lines/places.ts'
import {TIME, WEATHER, ZONE} from './lines/clock.ts'
import {BUMP, CHAT, CROWD, CUT} from './lines/social.ts'
import type {TimeKey, WeatherKey, Who} from './lines/types.ts'

/** 同一句至少隔多久才能再说（秒）。 */
export const REPEAT_S = 300

export interface TalkPool {
  readonly text: readonly string[]
  /** 类别名 → 类别号；没有这类返回 -1。 */
  cat(name: string): number
  /** 这类有几句。 */
  size(cat: number): number
  /**
   * 取一句，返回句子下标（-1 = 这类 REPEAT_S 内都说过了 / 没有这类）。
   * u：随机数源；avoid：含这个子串的句子跳过（大人按性别滤「爸爸 / 妈妈」）。
   */
  pick(cat: number, now: number, u: () => number, avoid?: string | null): number
}

export function createPool(): TalkPool {
  const text: string[] = []
  const start: number[] = []
  const end: number[] = []
  const ids = new Map<string, number>()
  const add = (name: string, lines: readonly string[]) => {
    ids.set(name, start.length)
    start.push(text.length)
    for (const s of lines) text.push(s)
    end.push(text.length)
  }
  for (const [k, v] of Object.entries(CUT)) add(`cut.${k}`, v)
  for (const [k, v] of Object.entries(BUMP)) add(`bump.${k}`, v)
  add('chat', CHAT)
  for (const [k, v] of Object.entries(CROWD)) add(`crowd.${k}`, v)
  for (const [k, v] of Object.entries(FAC)) {
    add(`fac.${k}.near`, v.near)
    add(`fac.${k}.far`, v.far)
  }
  for (const [k, v] of Object.entries(TIME)) add(`time.${k}`, v)
  for (const [k, v] of Object.entries(WEATHER)) add(`weather.${k}`, v)
  for (const [k, v] of Object.entries(ZONE)) add(`zone.${k}`, v)
  const last = new Float64Array(text.length).fill(-1e9)
  const ok = (i: number, avoid: string | null | undefined) => !avoid || !text[i].includes(avoid)
  return {
    text,
    cat: name => ids.get(name) ?? -1,
    size: c => (c >= 0 && c < start.length ? end[c] - start[c] : 0),
    pick(c, now, u, avoid) {
      if (c < 0 || c >= start.length) return -1
      const a = start[c]
      const n = end[c] - a
      if (n <= 0) return -1
      for (let k = 0; k < 10; k++) {
        const i = a + Math.min(n - 1, Math.floor(u() * n))
        if (now - last[i] >= REPEAT_S && ok(i, avoid)) {
          last[i] = now
          return i
        }
      }
      // 随机撞上的都说过了：退回这类里最久没说、且已过冷却的那句。
      let best = -1
      for (let i = a; i < a + n; i++)
        if (now - last[i] >= REPEAT_S && ok(i, avoid) && (best < 0 || last[i] < last[best])) best = i
      if (best >= 0) last[best] = now
      return best
    },
  }
}

// ── 说话人身份（复刻 life/looks.ts buildLooks；改那边的 AGES 权重 / 身高要同步这里，单测钉住分布） ──

/** AGES 下标：0 学生 / 1 青年 / 2 中年 / 3 老人 / 4 儿童。 */
export const AGE_KEYS = ['student', 'young', 'middle', 'elder', 'kid'] as const
const AGE_W = [2, 4, 3, 2, 1.6] as const
const AGE_H: readonly (readonly [number, number])[] = [
  [0.86, 0.93],
  [0.98, 1.04],
  [0.96, 1.01],
  [0.92, 0.97],
  [0.6, 0.67],
]

/** look（0..255）→ 年龄段下标。 */
export const LOOK_AGE = new Uint8Array(256)
/** look → 1 = 女。 */
export const LOOK_FEMALE = new Uint8Array(256)
/** look → 身高系数（同 crowd 的 looks.scale）。 */
export const LOOK_SCALE = new Float32Array(256)

{
  let total = 0
  for (const w of AGE_W) total += w
  for (let look = 0; look < 256; look++) {
    let h = Math.imul(look + 0x51, 0x9e3779b1) >>> 0
    h ^= h >>> 15
    h = Math.imul(h, 0x85ebca6b) >>> 0
    h ^= h >>> 13
    let u = (((h >>> 0) % 997) / 997) * total
    let ai = AGE_W.length - 1
    for (let i = 0; i < AGE_W.length; i++) {
      u -= AGE_W[i]
      if (u < 0) {
        ai = i
        break
      }
    }
    const female = (h >>> 22) & 1
    const [lo, hi] = AGE_H[ai]
    LOOK_AGE[look] = ai
    LOOK_FEMALE[look] = female
    LOOK_SCALE[look] = (lo + (((h >>> 23) % 7) / 7) * (hi - lo)) * (female ? 0.96 : 1)
  }
}

export const isKid = (look: number) => LOOK_AGE[look & 255] === 4

/** 两个结伴的人 → 情侣 / 一家人 / 都不是。情侣：青年或学生一男一女；一家人：大人带小孩。 */
export function pairKind(lookA: number, lookB: number): 'couple' | 'family' | null {
  const a = LOOK_AGE[lookA & 255]
  const b = LOOK_AGE[lookB & 255]
  if ((a === 4) !== (b === 4)) return 'family'
  const youngish = (x: number) => x === 0 || x === 1
  if (youngish(a) && youngish(b) && LOOK_FEMALE[lookA & 255] !== LOOK_FEMALE[lookB & 255]) return 'couple'
  return null
}

/** 说话人 → 插队 / 碰撞分组（结伴优先）。 */
export function whoOf(look: number, pair: 'couple' | 'family' | null): Who {
  if (pair === 'family' && !isKid(look)) return 'family'
  if (pair === 'couple') return 'couple'
  return AGE_KEYS[LOOK_AGE[look & 255]]
}

/**
 * 大人说话按性别避开对不上的称呼（妈妈不说「爸爸把你扛肩上」）。小孩喊爸妈随意，不滤。
 * 返回要避开的子串；null = 不滤。
 */
export function avoidFor(look: number): string | null {
  if (isKid(look)) return null
  return LOOK_FEMALE[look & 255] ? '爸爸' : '妈妈'
}

// ── 时段 ──

/** 北京时间分钟 → 时段语料键；不在开园时间返回 null。climax：烟花高潮中。early：20:30 第一波高潮前（可用 fwEarly）。 */
export function timeKey(minute: number, climax: boolean): TimeKey | null {
  if (minute < 600) return null
  if (minute < 690) return 'morning'
  if (minute < 840) return 'noon'
  if (minute < 1020) return 'afternoon'
  if (minute < 1140) return 'dusk'
  if (minute < 1200) return 'evening'
  if (minute < 1320) return climax ? 'climax' : 'fireworks'
  if (minute < 1350) return 'clearing'
  return null
}

/** 20:30 第一波高潮前的烟花时段：fwEarly 那几句（「九点半还有最后一轮」）才成立。 */
export const fwEarly = (minute: number) => minute >= 1200 && minute < 1230

/** 北京时间分钟 → 天气语料键（园里没有雨雪，按时段说太阳 / 风）。 */
export function weatherKey(minute: number): WeatherKey | null {
  if (minute < 600 || minute >= 1350) return null
  if (minute < 690) return 'morning'
  if (minute < 840) return 'noon'
  if (minute < 1020) return 'afternoon'
  if (minute < 1140) return 'dusk'
  return 'night'
}

/** 「晚上要看烟花」这种 far 句只在烟花开场前说。 */
export const beforeFireworks = (minute: number) => minute < 1200

// ── 闲聊挑类 ──

/** 按权重抽一个槽位（权重 ≤ 0 跳过）；全 0 返回 -1。u ∈ [0, 1)。 */
export function pickSlot(w: ArrayLike<number>, n: number, u: number): number {
  let total = 0
  for (let i = 0; i < n; i++) if (w[i] > 0) total += w[i]
  if (total <= 0) return -1
  let x = u * total
  let lastOk = -1
  for (let i = 0; i < n; i++) {
    if (!(w[i] > 0)) continue
    lastOk = i
    x -= w[i]
    if (x < 0) return i
  }
  return lastOk
}

/** 气泡停留（秒）：2.6 s + 每字 0.12 s，封顶 4.5 s。 */
export const holdFor = (text: string) => Math.min(4.5, 2.6 + 0.12 * text.length)
