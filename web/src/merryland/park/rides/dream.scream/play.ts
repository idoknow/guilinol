/**
 * 惊声尖叫乘坐小账（12-10 重做，纯函数，Node 单测直接 import）：
 * 不卖座位、不打分、不抽卡、不攒星——只记这一趟真发生了什么：最高摆角、甩过水平线（|摆角| > 90°）几次、双手离把几秒，
 * 再在满幅顶点里挑一个镜头最好的时刻倒数三声抓拍（票根 v2，只进票根册）。
 * 提示与键位也在这里：底中提示带 + 底栏 F / C / R，不自建 DOM。
 */
import type { ModHud, ModKey } from '../../mods/host.ts'
import { screamApexTimes, screamSwingAngle } from './timing.ts'

/** 倒数间隔（s）、声数。 */
export const SHOT_BEEP_S = 0.8
export const SHOT_BEEPS = 3
/** |摆角| 过这个算「甩过水平线」。 */
export const OVER_DEG = 90
/** 起摆前多久响开摆铃（s）。 */
export const BELL_LEAD_S = 2.5

const DEG = 180 / Math.PI

/**
 * 从这一趟满幅顶点里挑抓拍时刻：至少留够三声倒数；score 越小越好（rider.shotScoreAt）。
 * 没合适的 = NaN（不拍）。
 */
export function pickScreamShot(t: number, score: (at: number) => number): number {
  let best = Number.NaN
  let bestS = Infinity
  for (const p of screamApexTimes(t)) {
    if (p < t + SHOT_BEEP_S * SHOT_BEEPS + 0.2) continue
    const s = score(p)
    if (s < bestS - 1e-6) {
      bestS = s
      best = p
    }
  }
  return best
}

/** 倒数：3 / 2 / 1；0 = 快门；-1 = 不在倒数里。 */
export function shotCount(t: number, shotT: number): number {
  if (!Number.isFinite(shotT)) return -1
  const left = shotT - t
  if (left > SHOT_BEEP_S * SHOT_BEEPS || left < -0.6) return -1
  if (left <= 0) return 0
  return Math.ceil(left / SHOT_BEEP_S)
}

/** 快门到点没（按过没过 shotT 判，卡帧也照按）。 */
export function shotDue(t: number, shotT: number): boolean {
  return Number.isFinite(shotT) && t >= shotT
}

export interface ScreamRideLog {
  /** 本趟最大摆角（度，绝对值）。 */
  readonly maxDeg: number
  /** 甩过水平线次数（|摆角| 从 ≤ 90° 过到 > 90°）。 */
  readonly over: number
  /** 摆动中双手离把累计秒。 */
  readonly handsS: number
  /** 快门那一刻：举手？摆角（度）？没拍 = null。 */
  readonly shot: { readonly hands: boolean; readonly deg: number } | null
}

export interface ScreamRideTally extends ScreamRideLog {
  step(dt: number, t: number, handsUp: boolean): void
  snap(t: number, handsUp: boolean): void
  reset(): void
}

export function createScreamTally(): ScreamRideTally {
  let maxDeg = 0
  let over = 0
  let handsS = 0
  let wasOver = false
  let shot: ScreamRideLog['shot'] = null
  return {
    get maxDeg() {
      return maxDeg
    },
    get over() {
      return over
    },
    get handsS() {
      return handsS
    },
    get shot() {
      return shot
    },
    step(dt, t, handsUp) {
      if (!(dt > 0) || dt > 0.5) return
      const deg = Math.abs(screamSwingAngle(t)) * DEG
      maxDeg = Math.max(maxDeg, deg)
      const now = deg > OVER_DEG
      if (now && !wasOver) over++
      wasOver = now
      if (handsUp && deg > 15) handsS += dt
    },
    snap(t, handsUp) {
      shot = { hands: handsUp, deg: Math.round(Math.abs(screamSwingAngle(t)) * DEG) }
    },
    reset() {
      maxDeg = 0
      over = 0
      handsS = 0
      wasOver = false
      shot = null
    },
  }
}

export const SHOT_TITLE = '惊声尖叫'

/** 票根副行（≤ 28 字）。 */
export function shotLine(log: ScreamRideLog): string {
  const s = log.shot
  if (!s) return `最高摆角 ${Math.round(log.maxDeg)}°`
  const hands = s.hands ? '双手离把' : '紧握压杠'
  return log.over > 0 ? `${hands} · 摆角 ${s.deg}° · 甩过水平 ${log.over} 次` : `${hands} · 摆角 ${s.deg}°`
}

/** 票根印（≤ 6 字）。 */
export function shotStamp(log: ScreamRideLog): string {
  return log.shot?.hands ? '双手离把' : '车上抓拍'
}

/** 落地小结（toast）。 */
export function rideSummary(log: ScreamRideLog): string | null {
  const deg = Math.round(log.maxDeg)
  if (deg < 10) return null
  const parts = [`最高摆角 ${deg}°`]
  if (log.over > 0) parts.push(`甩过水平 ${log.over} 次`)
  const secs = Math.round(log.handsS)
  if (secs >= 1) parts.push(`双手离把 ${secs} 秒`)
  return parts.join(' · ')
}

const KEYS_GRIP: readonly ModKey[] = [
  { k: 'F', label: '举手' },
  { k: 'C', label: '换视角' },
  { k: 'R', label: '回正' },
]
const KEYS_UP: readonly ModKey[] = [
  { k: 'F', label: '握杠' },
  { k: 'C', label: '换视角' },
  { k: 'R', label: '回正' },
]

/** 乘坐中底栏键位（触屏：宿主只给 F 一个互动键，C / R 走拖屏与小地图，不放重复键）。 */
export function screamRideKeys(handsUp: boolean): readonly ModKey[] {
  return handsUp ? KEYS_UP : KEYS_GRIP
}

export interface ScreamPromptIn {
  readonly handsUp: boolean
  /** 抓拍倒数（3 / 2 / 1；0 = 快门；-1 = 不在倒数）。 */
  readonly count: number
  /** 离起摆还有几秒（0 = 在摆）。 */
  readonly goIn: number
}

/** 乘坐中提示带：起摆前倒计时；倒数时喊看镜头；平时只说手在哪。 */
export function screamRidePrompt(s: ScreamPromptIn): ModHud {
  const act = s.handsUp ? '握杠' : '举手'
  if (s.count > 0) return { prompt: `车上抓拍 ${s.count} · ${s.handsUp ? '举着别放' : '举手'}`, act }
  if (s.count === 0) return { prompt: '咔嚓', act }
  if (s.goIn > 0) return { prompt: `压杠已落锁 · ${Math.ceil(s.goIn)} 秒后起摆`, act }
  return { prompt: s.handsUp ? '双手离把' : '紧握压杠', act }
}
