/**
 * 极限旋转（china.spin）玩法纯逻辑（12-10 重做；Node 单测可直接 import，不碰 three / DOM / 存储）。
 *
 * 真设备只有一个开关可玩：坐稳后「握杠」还是「举手」。本文件管：
 * - 开停机时钟：车盘按 lands/china/spec.ts spinState 的 90 s 周期走，上客窗口 = 刹停后到下一趟起摆前（tau 88 → 4，6 s），
 *   挂到 rideMovingHook 上让玩家和 NPC 都等停稳才上下（不再出现车还在甩就上座 / 下车）。
 * - 举手计时：只在大摆（摆幅 ≥ 50 %）时算「双手离把」秒数，票根上写实数。
 * - 车上抓拍：满摆 58° 那几个顶点里挑一个，倒数 3 声后快门；按下快门那一刻是举手还是握杠写进票根。
 * - 票根字样（横版票根：标题 ≤ 10、副行 ≤ 28、印 ≤ 6）。
 *
 * 不发券、不加分、没有付费档：笑满天是通票园区，这台设备不卖座位。
 */
import {SPIN_CYCLE_S, SPIN_RIG, spinState} from '../../lands/china/spec.ts'

/** 一个周期里：下一趟起摆前多少秒关上客（tau，s）。 */
export const SPIN_BOARD_CLOSE = 4
/** 起摆（tau，s）：spinAmp 从 s = tau − 8 起算。 */
export const SPIN_START = 8
/** 摆幅归零、车盘停稳（tau，s）：spinAmp 在 s = 80 归零。 */
export const SPIN_STOP = 88
/** 起摆前多少秒响开机铃。 */
export const SPIN_BELL_LEAD = 4.5
/** 摆幅 ≥ 它算大摆（举手计时、尖叫）。 */
export const BIG_SWING = 0.5
/** 抓拍：满摆段（s ∈ [42.4, 63.6]）里的顶点 s = 2.65 + 5.3 n；倒数三声各隔 0.8 s。 */
export const SHOT_PEAK_S: readonly number[] = [45.05, 50.35, 55.65, 60.95]
export const SHOT_BEEP_S = 0.8
export const SHOT_BEEPS = 3

const RAD2DEG = 180 / Math.PI

/** 周期内时刻 tau ∈ [0, SPIN_CYCLE_S)。 */
export function spinTau(t: number): number {
  const tau = t % SPIN_CYCLE_S
  return tau < 0 ? tau + SPIN_CYCLE_S : tau
}

/** 本周期起点（绝对时钟）。 */
export function spinCycleStart(t: number): number {
  return t - spinTau(t)
}

/**
 * rideMovingHook：车在开 = 不能上座、坐着的等它停；停 = 可上座、开过一趟的下车。
 * 上客窗口提前 4 s 关（铃响、压杠落锁），起摆前坐上的人不会被甩在台阶上。
 */
export function spinMoving(t: number): boolean {
  const tau = spinTau(t)
  return tau >= SPIN_BOARD_CLOSE && tau < SPIN_STOP
}

/** 离下一次开放上客还有几秒（正在上客 = 0）。 */
export function spinBoardWait(t: number): number {
  const tau = spinTau(t)
  return spinMoving(t) ? SPIN_STOP - tau : 0
}

/** 此刻摆角（度，带号）。 */
export function spinDeg(t: number): number {
  return spinState(t).phi * RAD2DEG
}

/** 满摆角（度）：票根写的上限。 */
export const SPIN_MAX_DEG = Math.round(58)

/**
 * 这一趟大摆的满摆顶点绝对时刻（按时间先后）。
 * 上客窗跨周期交界（tau 88 → 4）：刹停后（tau ≥ SPIN_STOP）坐稳的人坐的是下一趟，顶点取下一周期；
 * 取本周期会全落在过去，pickShot 无可选 → 整趟不倒数不拍（桌面坐得快常在交界前坐稳）。
 */
export function shotPeaks(t: number): number[] {
  const c0 = spinCycleStart(t) + (spinTau(t) >= SPIN_STOP ? SPIN_CYCLE_S : 0)
  return SHOT_PEAK_S.map(s => c0 + SPIN_START + s)
}

/**
 * 选一个顶点拍：score(t) 越小越好（index 用骑手外向越接近水平、机位离地越高）；分数并列取靠前的。
 * after = 最早可选时刻（留够倒数）；没有可选 = NaN。
 */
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

/** 倒数：返回 t 时刻该响第几声（3 / 2 / 1；0 = 快门；-1 = 不在倒数里）。 */
export function shotCount(t: number, shotT: number): number {
  if (!Number.isFinite(shotT)) return -1
  const left = shotT - t
  if (left > SHOT_BEEP_S * SHOT_BEEPS || left < -0.6) return -1
  if (left <= 0) return 0
  return Math.ceil(left / SHOT_BEEP_S)
}

/** 快门到点没（调用方按一次记 done）：按「过了 shotT」判，不按 shotCount 的 0.6 s 窗口——卡一帧跨过窗口也照样按。 */
export function shotDue(t: number, shotT: number): boolean {
  return Number.isFinite(shotT) && t >= shotT
}

export interface SpinRideLog {
  /** 大摆时举手累计秒数。 */
  readonly handsS: number
  /** 本趟最大摆角（度，绝对值）。 */
  readonly maxDeg: number
  /** 快门那一刻：举手？摆角（度）？没拍 = null。 */
  readonly shot: {readonly hands: boolean; readonly deg: number} | null
}

export interface SpinRideTally extends SpinRideLog {
  step(dt: number, t: number, handsUp: boolean): void
  snap(t: number, handsUp: boolean): void
  reset(): void
}

/** 一趟的实数记录（举手秒数只在大摆时累计）。 */
export function createSpinRideTally(): SpinRideTally {
  let handsS = 0
  let maxDeg = 0
  let shot: SpinRideLog['shot'] = null
  return {
    get handsS() {
      return handsS
    },
    get maxDeg() {
      return maxDeg
    },
    get shot() {
      return shot
    },
    step(dt, t, handsUp) {
      const ss = spinState(t)
      maxDeg = Math.max(maxDeg, Math.abs(ss.phi) * RAD2DEG)
      if (handsUp && ss.amp >= BIG_SWING && dt > 0 && dt < 0.5) handsS += dt
    },
    snap(t, handsUp) {
      shot = {hands: handsUp, deg: Math.round(Math.abs(spinState(t).phi) * RAD2DEG)}
    },
    reset() {
      handsS = 0
      maxDeg = 0
      shot = null
    },
  }
}

export const SHOT_TITLE = '极限旋转'

/** 票根副行（≤ 28 字）：快门那一刻的手 + 摆角 + 本趟举手秒数。 */
export function shotLine(log: SpinRideLog): string {
  const s = log.shot
  if (!s) return `最高摆角 ${Math.round(log.maxDeg)}°`
  const hands = s.hands ? '双手离把' : '紧握压杠'
  const secs = Math.round(log.handsS)
  return secs >= 1 ? `${hands} · 摆角 ${s.deg}° · 举手 ${secs} 秒` : `${hands} · 摆角 ${s.deg}°`
}

/** 票根印（≤ 6 字）。 */
export function shotStamp(log: SpinRideLog): string {
  return log.shot?.hands ? '双手离把' : '车上抓拍'
}

/** 座数：桌面 24、移动 12（lands/china/rides.ts extremeSpin 同式）。 */
export function spinSeatCount(mobile: boolean): number {
  return mobile ? 12 : SPIN_RIG.seats
}
