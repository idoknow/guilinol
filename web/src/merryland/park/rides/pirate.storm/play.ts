/**
 * 惊涛骇浪（pirate.storm）玩法纯逻辑（12-10 重做；Node 单测直接 import，不碰 three / DOM / 存储）。
 *
 * 真设备能玩的只有一件事：坐稳后「握杠」还是「举手」。本文件管：
 * - 举手计时：只在起浪到减速（tau 13 → 50）算「双手离把」秒数，票根写实数。
 * - 最高离地：本趟骑手眼位离地最高（米），落地 toast 和票根都写它。
 * - 浪尖抓拍：满浪段里本舱每个浪尖（臂抬到最高）挑一个，倒数 3 声后快门；按下那一刻举手还是握杠写进票根。
 * - 票根字样（横版票根：标题 ≤ 10、副行 ≤ 28、印 ≤ 6）。
 *
 * 不发券、不加分、没有付费档、没有排名和战报弹窗（12-10 投诉清单）。
 */
import {
  STORM_ARMS,
  STORM_CYCLE,
  STORM_PEAK,
  STORM_STOP,
  STORM_WAVE_HZ,
  stormCycleStart,
  stormTau,
} from './clock.ts'

export const RIDE_ID = 'pirate.storm'
export const MOD_LABEL = 'mod:pirate.storm'

/** 举手计时段（tau，s）：起浪 → 减速完。 */
export const HANDS_FROM = 13
export const HANDS_TO = 50
/** 倒数三声各隔 0.8 s。 */
export const SHOT_BEEP_S = 0.8
export const SHOT_BEEPS = 3

/**
 * 本趟（t 时刻在车上）第 arm 舱满浪段里的浪尖绝对时刻（臂角最高，按时间先后）。
 * 停稳上客窗跨周期（tau 52 → 3）：tau ≥ STOP 坐上的人坐的是下一班。
 */
export function shotPeaks(t: number, arm: number): number[] {
  const c0 = stormCycleStart(t) + (stormTau(t) >= STORM_STOP ? STORM_CYCLE : 0)
  const out: number[] = []
  const lo = STORM_PEAK[0] + 1
  const hi = STORM_PEAK[1] - 1
  // 臂 a 的浪相位 sin(2π f c + a·2π/6) = 1 ⇔ c = (1/4 − a/6 + n) / f
  for (let n = -2; n < 20; n++) {
    const c = (0.25 - arm / STORM_ARMS + n) / STORM_WAVE_HZ
    if (c >= lo && c <= hi) out.push(c0 + c)
  }
  return out
}

/** 选一个浪尖拍：score 越小越好；after = 最早可选（留够倒数）；没有 = NaN。 */
export function pickShot(peaks: readonly number[], after: number, score: (t: number) => number): number {
  let best = NaN
  let bestS = Infinity
  for (const p of peaks) {
    if (p < after + SHOT_BEEP_S * SHOT_BEEPS) continue
    const s = score(p)
    if (s < bestS - 1e-6) {
      bestS = s
      best = p
    }
  }
  return best
}

/** 倒数：t 时刻该响第几声（3 / 2 / 1；0 = 快门；-1 = 不在倒数里）。 */
export function shotCount(t: number, shotT: number): number {
  if (!Number.isFinite(shotT)) return -1
  const left = shotT - t
  if (left > SHOT_BEEP_S * SHOT_BEEPS || left < -0.6) return -1
  if (left <= 0) return 0
  return Math.ceil(left / SHOT_BEEP_S)
}

/** 快门到点（按「过了 shotT」判，卡帧跨过也按）。 */
export function shotDue(t: number, shotT: number): boolean {
  return Number.isFinite(shotT) && t >= shotT
}

export interface StormRideLog {
  /** 起浪后举手累计秒数。 */
  readonly handsS: number
  /** 本趟眼位最高离地（m）。 */
  readonly maxM: number
  /** 快门那一刻：举手？离地多高（m，一位小数）？没拍 = null。 */
  readonly shot: {readonly hands: boolean; readonly m: number} | null
}

export interface StormRideTally extends StormRideLog {
  /** eyeM = 此刻骑手眼位离地（m）。 */
  step(dt: number, t: number, handsUp: boolean, eyeM: number): void
  snap(handsUp: boolean, eyeM: number): void
  reset(): void
}

const r1 = (x: number) => Math.round(x * 10) / 10

export function createStormRideTally(): StormRideTally {
  let handsS = 0
  let maxM = 0
  let shot: StormRideLog['shot'] = null
  return {
    get handsS() {
      return handsS
    },
    get maxM() {
      return maxM
    },
    get shot() {
      return shot
    },
    step(dt, t, handsUp, eyeM) {
      if (Number.isFinite(eyeM)) maxM = Math.max(maxM, eyeM)
      const tau = stormTau(t)
      if (handsUp && tau >= HANDS_FROM && tau < HANDS_TO && dt > 0 && dt < 0.5) handsS += dt
    },
    snap(handsUp, eyeM) {
      shot = {hands: handsUp, m: r1(eyeM)}
    },
    reset() {
      handsS = 0
      maxM = 0
      shot = null
    },
  }
}

export const SHOT_TITLE = '惊涛骇浪'

/** 落地 toast（null = 不弹）：最高离地 + 举手秒数。 */
export function rideToast(log: StormRideLog): string | null {
  if (log.maxM < 2) return null
  const secs = Math.round(log.handsS)
  const m = r1(log.maxM)
  return secs >= 1 ? `浪尖离地 ${m} 米 · 双手离把 ${secs} 秒` : `浪尖离地 ${m} 米`
}

/** 票根副行（≤ 28 字）。 */
export function shotLine(log: StormRideLog): string {
  const s = log.shot
  if (!s) return `浪尖离地 ${r1(log.maxM)} 米`
  const hands = s.hands ? '双手离把' : '紧握压杠'
  const secs = Math.round(log.handsS)
  return secs >= 1 ? `${hands} · 离地 ${s.m} 米 · 举手 ${secs} 秒` : `${hands} · 离地 ${s.m} 米`
}

/** 票根印（≤ 6 字）。 */
export function shotStamp(log: StormRideLog): string {
  return log.shot?.hands ? '双手离把' : '浪尖抓拍'
}

/** 抓拍机位（座位系 S：+z 骑手正前、+y 舱上）：骑手正前 3.4 m、座面上 1.1 m，回看胸口；取景半高 1.15 m。 */
export const SHOT_OUT = 3.4
export const SHOT_UP = 1.1
export const SHOT_AT_UP = 0.55
export const SHOT_HALF_H = 1.15

/**
 * 浪尖打分（越小越好）：骑手正前越接近水平越好（票根里带海平线），离地越高越好；
 * fwdY = 骑手正前的世界 y 分量，eyeM = 眼位离地（m）。
 */
export function shotScore(fwdY: number, eyeM: number): number {
  return Math.abs(fwdY) - 0.08 * eyeM + (fwdY < -0.4 ? 1 : 0)
}
