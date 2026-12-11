/**
 * 笑满天园内北京时间营业闭环（纯函数，零 THREE / DOM）。
 *
 * 真实环境：桂林大巴发车走 schedule.ts（先要求北京时间 >= 10:00 营业中，再匹配游戏上午 10:00 发车）；
 * 进园后园内时钟对齐真实北京时间 UTC+8，支持 ?mldBjTime=HH:MM 覆盖（测试 / 截图用）及本机时间调控。
 *
 *   10:00–17:00 day        自然清新日光
 *   17:00–19:00 dusk       柔和黄金晚霞
 *   19:00–20:00 evening    蓝调亮灯 + 祈愿天灯，静候烟花
 *   20:00–22:00 fireworks  灵湖烟花大秀
 *   22:00–22:30 clearing   清场倒计时 + 分阶段广播
 *   22:30–09:59 closed     未开园 / 已闭园（shouldForceExit = true）
 */

export type ParkPhase = 'day' | 'dusk' | 'evening' | 'fireworks' | 'clearing' | 'closed'

export const BJ_UTC_OFFSET_MS = 8 * 3_600_000
const DAY_MS = 86_400_000
const MIN_MS = 60_000

/** 各时段起点（北京时间分钟数）。真实营业时间：北京时间 10:00–22:30。 */
export const PARK_OPEN_MIN = 10 * 60
/** 本机试玩进园默认起点（上午 10:00）。 */
export const DEFAULT_LOCAL_TIME_MIN = 10 * 60
export const PARK_DUSK_MIN = 17 * 60
export const PARK_EVENING_MIN = 19 * 60
export const PARK_FIREWORKS_MIN = 20 * 60
export const PARK_CLEARING_MIN = 22 * 60
export const PARK_CLOSE_MIN = 22 * 60 + 30

/** 解析 ?mldBjTime=HH:MM → 当日分钟数；缺省 / 非法返回 null。 */
export function parseBjTimeOverride(search: string): number | null {
  let raw: string | null
  try {
    raw = new URLSearchParams(search.startsWith('?') ? search.slice(1) : search).get('mldBjTime')
  } catch {
    return null
  }
  if (!raw) return null
  const m = /^(\d{1,2}):(\d{2})$/.exec(raw.trim())
  if (!m) return null
  const h = Number(m[1])
  const mm = Number(m[2])
  if (h > 23 || mm > 59) return null
  return h * 60 + mm
}

/** 真实 epoch ms（或覆盖分钟数）→ 北京时间当日内毫秒 [0, 86400000)。 */
export function beijingMsOfDay(nowMs: number, overrideMinutes: number | null = null): number {
  if (overrideMinutes !== null && Number.isFinite(overrideMinutes)) {
    return (((overrideMinutes * MIN_MS) % DAY_MS) + DAY_MS) % DAY_MS
  }
  const t = Number.isFinite(nowMs) ? nowMs : 0
  return (((t + BJ_UTC_OFFSET_MS) % DAY_MS) + DAY_MS) % DAY_MS
}

export function phaseAtMs(msOfDay: number): ParkPhase {
  const min = msOfDay / MIN_MS
  if (min >= PARK_OPEN_MIN && min < PARK_DUSK_MIN) return 'day'
  if (min >= PARK_DUSK_MIN && min < PARK_EVENING_MIN) return 'dusk'
  if (min >= PARK_EVENING_MIN && min < PARK_FIREWORKS_MIN) return 'evening'
  if (min >= PARK_FIREWORKS_MIN && min < PARK_CLEARING_MIN) return 'fireworks'
  if (min >= PARK_CLEARING_MIN && min < PARK_CLOSE_MIN) return 'clearing'
  return 'closed'
}

/** 距下次北京时间 10:00 开园的现实毫秒数；营业时段（10:00–22:29:59）返回 0。 */
export function msUntilParkOpen(nowMs: number, overrideMinutes: number | null = null): number {
  const msOfDay = beijingMsOfDay(nowMs, overrideMinutes)
  if (phaseAtMs(msOfDay) !== 'closed') return 0
  const openMs = PARK_OPEN_MIN * MIN_MS
  return msOfDay < openMs ? openMs - msOfDay : DAY_MS - msOfDay + openMs
}

export interface ClearingBroadcast {
  readonly stage: number
  readonly atMin: number
  readonly text: string
}

/** 22:00 / 22:15 / 22:25 / 22:29 四级清场广播（到点各播一次）。 */
export const CLEARING_BROADCASTS: readonly ClearingBroadcast[] = [
  { stage: 0, atMin: 22 * 60, text: '烟花大秀圆满结束 · 22:30 闭园，返程专线在正门广场候客' },
  { stage: 1, atMin: 22 * 60 + 15, text: '距 22:30 闭园还有 15 分钟 · 请收拾随身物品，准备返程' },
  { stage: 2, atMin: 22 * 60 + 25, text: '最后 5 分钟 · 请尽快前往正门广场乘返程专线' },
  { stage: 3, atMin: 22 * 60 + 29, text: '最后 1 分钟 · 22:30 准时闭园，专车送您返回桂林市区' },
]

export const PHASE_STATUS_LABEL: Readonly<Record<ParkPhase, string>> = {
  day: '日游',
  dusk: '黄金晚霞',
  evening: '蓝调夜场',
  fireworks: '灵湖烟花盛典',
  clearing: '清场中',
  closed: '已闭园',
}

export interface ParkClockView {
  readonly phase: ParkPhase
  /** 北京时间当日内毫秒。 */
  readonly msOfDay: number
  readonly minutes: number
  /** HH:MM（北京时间）。 */
  readonly hhmm: string
  /** 珐琅条时钟文案，如「北京 14:25」。 */
  readonly clockLabel: string
  readonly statusLabel: string
  /** 夜场色调（evening / fireworks / clearing / closed）。 */
  readonly night: boolean
  /** 20:00–22:00 烟花盛典进行中。 */
  readonly fireworksLive: boolean
  /** 清场期距 22:30 的秒数（向上取整）；非清场期为 null。 */
  readonly secondsToClose: number | null
  /** 清场倒计时文案，如「22:30 清场返城 · 剩 18 分」；非清场期为 null。 */
  readonly clearingLabel: string | null
  /** 当前已到的清场广播级（0..3）；非清场期为 -1。 */
  readonly clearingStage: number
  readonly clearingBroadcast: string | null
  /** 22:30–09:59 未开园 / 已闭园，应自动返程。 */
  readonly shouldForceExit: boolean
  /** 营业时间外（< 10:00）视为尚未开园；>= 22:30 视为今日已闭园。 */
  readonly beforeOpen: boolean
}

const pad2 = (n: number) => String(n).padStart(2, '0')

export function parkClockAt(nowMs: number, overrideMinutes: number | null = null): ParkClockView {
  const msOfDay = beijingMsOfDay(nowMs, overrideMinutes)
  const minutes = Math.floor(msOfDay / MIN_MS)
  const phase = phaseAtMs(msOfDay)
  const hhmm = `${pad2(Math.floor(minutes / 60))}:${pad2(minutes % 60)}`
  const clearing = phase === 'clearing'
  const secondsToClose = clearing ? Math.max(1, Math.ceil((PARK_CLOSE_MIN * MIN_MS - msOfDay) / 1000)) : null
  let clearingStage = -1
  if (clearing) {
    for (const b of CLEARING_BROADCASTS) if (minutes >= b.atMin) clearingStage = b.stage
  }
  return {
    phase,
    msOfDay,
    minutes,
    hhmm,
    clockLabel: `北京 ${hhmm}`,
    statusLabel: PHASE_STATUS_LABEL[phase],
    night: phase === 'evening' || phase === 'fireworks' || phase === 'clearing' || phase === 'closed',
    fireworksLive: phase === 'fireworks',
    secondsToClose,
    clearingLabel: clearing ? `22:30 清场返城 · 剩 ${Math.ceil((secondsToClose as number) / 60)} 分` : null,
    clearingStage,
    clearingBroadcast: clearingStage >= 0 ? CLEARING_BROADCASTS[clearingStage].text : null,
    shouldForceExit: phase === 'closed',
    beforeOpen: phase === 'closed' && minutes < PARK_OPEN_MIN,
  }
}