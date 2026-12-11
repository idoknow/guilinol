/**
 * 海盗船 · 「敢松手」玩法纯逻辑（12-10 重做；无 three / DOM，单测直接调）。
 *
 * 真海盗船上唯一的「玩法」就是：荡到最高点那一下，敢不敢把手从压杠上拿开举起来。
 * - 大顶点：摆角过 APEX_MIN（满幅 70° 的 60%）且角速度换号 = 船荡到一边最高处、要往回落的那一刻（失重最强）。
 * - 松手过顶：到大顶点时双手已离杠 ≥ HOLD_S（临门一抖不算）。
 * - 一轮的大顶点数按 pirateAngle 采样（包络改了自动跟），给 HUD 画刻度、给结算定档。
 * 奖励只在停稳结算一次（index.ts 发券，原因沿用 'pirate.ship.reward'）。
 */
import {PIRATE_CYCLE, pirateAngle} from '../../life/ride-phase.ts'

/** 大顶点门槛（rad）：满幅的 60%（≈ 42°）。 */
export const APEX_MIN = 0.6 * PIRATE_CYCLE.amp
/** 举手要提前这么久（s）才算「松手过顶」。 */
export const HOLD_S = 0.3

export type DareGrade = 'brave' | 'half' | 'held'

/** 结算档（朱印两字）：全数松手 / 过半 / 其余。 */
export const GRADES: Readonly<Record<DareGrade, {readonly seal: string; readonly tickets: number}>> = {
  brave: {seal: '好胆', tickets: 2},
  half: {seal: '过顶', tickets: 1},
  held: {seal: '坐稳', tickets: 0},
}

export interface ApexEvent {
  /** 本趟第几个大顶点（1 起）。 */
  readonly n: number
  /** 船荡向哪边（+ / − 摆角）。 */
  readonly side: -1 | 1
  /** 顶点摆角（度，取正）。 */
  readonly deg: number
  /** 这一下是否松手过顶。 */
  readonly dared: boolean
  /** 连续松手过顶数（含这一下；没松 = 0）。 */
  readonly streak: number
}

export interface DareSummary {
  readonly apexes: number
  readonly dared: number
  readonly best: number
  readonly peakDeg: number
  readonly grade: DareGrade
}

export interface Dare {
  /** 每帧：dt 秒、此刻摆角（rad）、双手是否离杠。到大顶点返回事件，否则 null。 */
  step(dt: number, angle: number, handsUp: boolean): ApexEvent | null
  readonly apexes: number
  readonly dared: number
  readonly streak: number
  /** 双手离杠已多久（s；扶杠 = 0）。 */
  readonly upFor: number
  summary(total: number): DareSummary
  reset(): void
}

export function gradeOf(dared: number, total: number): DareGrade {
  if (total > 0 && dared >= total) return 'brave'
  if (dared * 2 >= Math.max(1, total)) return 'half'
  return 'held'
}

export function createDare(): Dare {
  let prevA = 0
  let prevD = 0
  let started = false
  let apexes = 0
  let dared = 0
  let streak = 0
  let best = 0
  let peak = 0
  let upFor = 0
  return {
    step(dt, angle, handsUp) {
      const safe = Number.isFinite(dt) && dt > 0 ? Math.min(dt, 0.1) : 0
      upFor = handsUp ? upFor + safe : 0
      if (!Number.isFinite(angle)) return null
      if (!started) {
        started = true
        prevA = angle
        prevD = 0
        return null
      }
      const d = angle - prevA
      let ev: ApexEvent | null = null
      // 外摆（|角| 在涨）→ 回落（|角| 在跌）的那一帧 = 顶点
      if (prevD * d < 0 && Math.abs(prevA) >= APEX_MIN && Math.sign(prevD) === Math.sign(prevA)) {
        apexes++
        const ok = handsUp && upFor >= HOLD_S
        if (ok) {
          dared++
          streak++
          best = Math.max(best, streak)
        } else streak = 0
        const deg = (Math.abs(prevA) * 180) / Math.PI
        peak = Math.max(peak, deg)
        ev = {n: apexes, side: prevA > 0 ? 1 : -1, deg, dared: ok, streak}
      }
      if (d !== 0) prevD = d
      prevA = angle
      return ev
    },
    get apexes() {
      return apexes
    },
    get dared() {
      return dared
    },
    get streak() {
      return streak
    },
    get upFor() {
      return upFor
    },
    summary(total) {
      const all = Math.max(total, apexes)
      return {apexes, dared, best, peakDeg: Math.round(peak), grade: gradeOf(dared, all)}
    },
    reset() {
      started = false
      prevA = 0
      prevD = 0
      apexes = 0
      dared = 0
      streak = 0
      best = 0
      peak = 0
      upFor = 0
    },
  }
}

/** 一轮里大顶点的周期内时刻（s，升序）：按 10 ms 采样 pirateAngle。 */
export function bigApexTimes(): number[] {
  const C = PIRATE_CYCLE.cycle
  const dt = 0.01
  const out: number[] = []
  let prevA = pirateAngle(0)
  let prevD = 0
  for (let i = 1; i <= Math.round(C / dt); i++) {
    const t = i * dt
    const a = pirateAngle(t)
    const d = a - prevA
    if (prevD * d < 0 && Math.abs(prevA) >= APEX_MIN && Math.sign(prevD) === Math.sign(prevA))
      out.push(Math.round((t - dt) * 100) / 100)
    if (d !== 0) prevD = d
    prevA = a
  }
  return out
}

/** 一轮大顶点数（模块级缓存，包络不变就不重算）。 */
let apexTotal = -1
export function bigApexCount(): number {
  if (apexTotal < 0) apexTotal = bigApexTimes().length
  return apexTotal
}

/** 顶点附近的「失重度」0..1：摆角接近本摆幅峰值、角速度近 0 时最大（给镜头 / 人体漂浮用）。 */
export function floatAt(angle: number, vel: number): number {
  const a = Math.abs(angle)
  if (a < APEX_MIN * 0.8) return 0
  const high = Math.min(1, (a - APEX_MIN * 0.8) / (PIRATE_CYCLE.amp - APEX_MIN * 0.8))
  const slow = Math.max(0, 1 - Math.abs(vel) / 0.9)
  return high * slow
}
