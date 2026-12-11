/**
 * 「炸街」计分（docs/emoto-mod.md）：纯逻辑，不碰 three / DOM，按固定步喂骑行遥测。
 * 招式：翘头、压弯、原地弹射（烧胎）、拉满（顶速）；招式连着做攒连击，连击窗口里鸣笛能续一口气；
 * 连击断了才按倍率入账，中途翻车整串作废。围观热点里每招 ×2，改装炫酷值给整体倍率（emoto-flex.ts）。
 */

/** 一趟多长（秒）。 */
export const SHOW_SECONDS = 90
/** 开炸前倒数（秒）。 */
export const COUNTDOWN_SECONDS = 3
/** 两招之间最多隔多久还算连击（秒）。 */
export const COMBO_WINDOW = 2.6
/** 连击里鸣笛续的时间（秒），每招之后只能续一次。 */
export const HORN_EXTEND = 1.1
/** 三个围观热点各要攒多少热度（入账前的招式分 × 炫酷倍率）才算「炸开」。 */
export const HEAT_GOAL: readonly number[] = [1500, 2600, 4000]
/** 热点里每招的倍率。 */
export const HOTSPOT_MULT = 2
/** 三个热点全炸开后，剩下每秒折多少分。 */
export const TIME_BONUS_PER_SEC = 60
/** 同一串连击里重复同一招，每重复一次分值再 ×0.75（逼着换花样）。 */
export const REPEAT_DECAY = 0.75

export interface ShowTier {
  name: string
  min: number
  /** 奖励（元），服务端上限见 lib/economy.ts `mission_errand:street_show`。 */
  reward: number
}

export const SHOW_TIERS: readonly ShowTier[] = [
  {name: '有点动静', min: 3000, reward: 200},
  {name: '半条街回头', min: 7000, reward: 500},
  {name: '整条街沸腾', min: 12000, reward: 900},
  {name: '乐群路车王', min: 18000, reward: 1500},
]

/** 分数对应的档位下标，不够最低档返回 -1。 */
export function showTierIndex(score: number): number {
  let i = -1
  for (let k = 0; k < SHOW_TIERS.length; k++) if (score >= SHOW_TIERS[k].min) i = k
  return i
}

/** 连击倍率：第 1 招 ×1，每多一招 +0.25，封顶 ×3。 */
export const comboMult = (n: number): number => Math.min(3, 1 + 0.25 * Math.max(0, n - 1))

/** 一个固定步的骑行采样（来自 walk/ride.ts 的 EbikeDynamicTelemetry）。 */
export interface ShowSample {
  dt: number
  kmh: number
  maxKmh: number
  /** 前轮抬起角（rad）。 */
  wheelie: number
  /** 0..1，压弯到抓地极限的比例。 */
  leanRatio: number
  burnoutLaunches: number
  hornSeq: number
  /** 摔车 / 倒地。 */
  crashed: boolean
  /** 这一步在当前围观热点里。 */
  inHotspot: boolean
}

export type TrickId = 'wheelie' | 'lean' | 'launch' | 'topspeed' | 'horn'

export type ShowEvent =
  | {
      type: 'trick'
      trick: TrickId
      name: string
      points: number
      combo: number
      mult: number
      big: boolean
      hot: boolean
    }
  | {type: 'bank'; points: number; combo: number}
  | {type: 'bust'; lost: number; combo: number}

export interface ShowStats {
  tricks: number
  bestCombo: number
  longestWheelie: number
  launches: number
  busts: number
}

/** 正在进行的招式（HUD 实时显示用）。 */
export interface LiveTrick {
  trick: 'wheelie' | 'lean' | 'topspeed'
  seconds: number
}

const WHEELIE_ON = 0.14
const WHEELIE_OFF = 0.06
const LEAN_ON = 0.6
const LEAN_OFF = 0.45
const LEAN_MIN_KMH = 18
const TOP_RATIO = 0.92
const TOP_REARM = 0.7
const TOP_HOLD = 1.2

export interface ShowScore {
  /** 已入账的分。 */
  readonly score: number
  /** 连击里还没入账的分（入账前，未乘连击和炫酷倍率）。 */
  readonly pending: number
  readonly combo: number
  /** 连击窗口剩余（秒，0 = 没有连击）。 */
  readonly window: number
  readonly live: LiveTrick | null
  readonly stats: ShowStats
  step(s: ShowSample): ShowEvent[]
  /** 收尾：把没断的连击入账。 */
  flush(): ShowEvent[]
  /** 额外加分（时间奖励），直接入账。 */
  bonus(points: number): void
}

export function createShowScore(flexMult: number): ShowScore {
  let score = 0
  let pending = 0
  let combo = 0
  let window = 0
  let hornUsed = false
  let wheelieT = -1
  let wheelieHot = false
  let leanT = -1
  let leanPeak = 0
  let leanHot = false
  let topT = 0
  let topArmed = true
  let lastLaunches = -1
  let lastHorn = -1
  let wasCrashed = false
  const used = new Map<TrickId, number>()
  const stats: ShowStats = {tricks: 0, bestCombo: 0, longestWheelie: 0, launches: 0, busts: 0}

  function award(out: ShowEvent[], trick: TrickId, name: string, base: number, hot: boolean, big = false) {
    const rep = used.get(trick) ?? 0
    used.set(trick, rep + 1)
    const points = Math.round(base * (hot ? HOTSPOT_MULT : 1) * (trick === 'horn' ? 1 : REPEAT_DECAY ** rep))
    pending += points
    if (trick !== 'horn') {
      combo++
      stats.tricks++
      stats.bestCombo = Math.max(stats.bestCombo, combo)
      hornUsed = false
    }
    window = Math.max(window, trick === 'horn' ? window + HORN_EXTEND : COMBO_WINDOW)
    out.push({type: 'trick', trick, name, points, combo, mult: comboMult(combo), big, hot})
  }

  function bank(out: ShowEvent[]) {
    used.clear()
    if (pending <= 0 || combo <= 0) {
      pending = 0
      combo = 0
      return
    }
    const points = Math.round(pending * comboMult(combo) * flexMult)
    score += points
    out.push({type: 'bank', points, combo})
    pending = 0
    combo = 0
    window = 0
  }

  function bust(out: ShowEvent[]) {
    if (pending > 0 || wheelieT >= 0 || leanT >= 0) {
      stats.busts++
      out.push({type: 'bust', lost: Math.round(pending * comboMult(combo) * flexMult), combo})
    }
    used.clear()
    pending = 0
    combo = 0
    window = 0
    wheelieT = -1
    leanT = -1
    topT = 0
  }

  return {
    get score() {
      return score
    },
    get pending() {
      return pending
    },
    get combo() {
      return combo
    },
    get window() {
      return window
    },
    get live(): LiveTrick | null {
      if (wheelieT >= 0) return {trick: 'wheelie', seconds: wheelieT}
      if (leanT >= 0) return {trick: 'lean', seconds: leanT}
      if (topT > 0) return {trick: 'topspeed', seconds: topT}
      return null
    },
    stats,
    step(s) {
      const out: ShowEvent[] = []
      if (lastLaunches < 0) lastLaunches = s.burnoutLaunches
      if (lastHorn < 0) lastHorn = s.hornSeq
      if (s.crashed && !wasCrashed) bust(out)
      wasCrashed = s.crashed
      if (s.crashed) {
        lastLaunches = s.burnoutLaunches
        lastHorn = s.hornSeq
        return out
      }
      const moving = s.kmh > 5

      // 翘头：抬起就开始计时，落下按时长给分（时长越长涨得越快）
      if (wheelieT < 0 && s.wheelie >= WHEELIE_ON && moving) {
        wheelieT = 0
        wheelieHot = s.inHotspot
      }
      if (wheelieT >= 0) {
        wheelieT += s.dt
        wheelieHot ||= s.inHotspot
        if (s.wheelie < WHEELIE_OFF || !moving) {
          const t = wheelieT
          wheelieT = -1
          if (t >= 0.4) {
            stats.longestWheelie = Math.max(stats.longestWheelie, t)
            award(out, 'wheelie', t >= 2.5 ? '天地翘' : '翘头', 120 * t + 60 * t * t, wheelieHot, t >= 2.5)
          }
        }
      }

      // 压弯：贴着抓地极限过弯，越贴边越值钱
      if (leanT < 0 && s.leanRatio >= LEAN_ON && s.kmh >= LEAN_MIN_KMH) {
        leanT = 0
        leanPeak = s.leanRatio
        leanHot = s.inHotspot
      }
      if (leanT >= 0) {
        leanT += s.dt
        leanPeak = Math.max(leanPeak, s.leanRatio)
        leanHot ||= s.inHotspot
        if (s.leanRatio < LEAN_OFF || s.kmh < LEAN_MIN_KMH * 0.6) {
          const t = leanT
          leanT = -1
          if (t >= 0.35) {
            const edge = leanPeak >= 0.85
            award(out, 'lean', edge ? '贴地压弯' : '压弯', 180 * t + (edge ? 260 : 0), leanHot, edge)
          }
        }
      }

      // 原地弹射：烧胎蓄满松手（ride.ts 每弹一次 burnoutLaunches +1）
      if (s.burnoutLaunches > lastLaunches) {
        stats.launches += s.burnoutLaunches - lastLaunches
        award(out, 'launch', '原地弹射', 350, s.inHotspot, true)
      }
      lastLaunches = s.burnoutLaunches

      // 拉满：顶速撑住 1.2 s 给一次，掉到七成速再重新算
      if (s.maxKmh > 0) {
        if (s.kmh >= s.maxKmh * TOP_RATIO && topArmed) {
          topT += s.dt
          if (topT >= TOP_HOLD) {
            topT = 0
            topArmed = false
            award(out, 'topspeed', '拉满', 220, s.inHotspot)
          }
        } else {
          topT = 0
          if (s.kmh < s.maxKmh * TOP_REARM) topArmed = true
        }
      }

      // 鸣笛：连击里按一下续命（每招之后一次）
      if (s.hornSeq !== lastHorn) {
        if (combo > 0 && window > 0 && !hornUsed) {
          hornUsed = true
          award(out, 'horn', '鸣笛', 30, s.inHotspot)
        }
      }
      lastHorn = s.hornSeq

      // 连击窗口：有招在做时不走表
      if (combo > 0 && wheelieT < 0 && leanT < 0) {
        window = Math.max(0, window - s.dt)
        if (window === 0) bank(out)
      }
      return out
    },
    flush() {
      const out: ShowEvent[] = []
      // 时间到还翘着 / 压着：跟落地一样给分
      const t = wheelieT
      if (t >= 0.4) {
        stats.longestWheelie = Math.max(stats.longestWheelie, t)
        award(out, 'wheelie', t >= 2.5 ? '天地翘' : '翘头', 120 * t + 60 * t * t, wheelieHot, t >= 2.5)
      }
      if (leanT >= 0.35) {
        const edge = leanPeak >= 0.85
        award(out, 'lean', edge ? '贴地压弯' : '压弯', 180 * leanT + (edge ? 260 : 0), leanHot, edge)
      }
      wheelieT = -1
      leanT = -1
      bank(out)
      return out
    },
    bonus(points) {
      score += Math.max(0, Math.round(points))
    },
  }
}
