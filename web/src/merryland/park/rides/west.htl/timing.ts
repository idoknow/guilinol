/**
 * 轰天雷 V4 运行曲线（纯函数，零 THREE / DOM）：跳楼机「慢升吊胃口 → 塔顶悬停（时长每轮不同，中途假掉一下）
 * → 1.1 g 推落 → 气垫刹车 → 「轰」一声气炮把座架弹回半空 → 两次小弹 → 缓降回站」。44 s 一轮。
 *
 * - 悬停时长按轮号哈希（2.6–5.2 s），所有客户端同一时钟同一结果（多人联机看到同一刻掉落）；
 *   多出来的时间补在回站前的停稳段，运转结束时刻 HTL_END 恒定，装载窗不抖。
 * - 返回值 lift = 0（站台）… 1（塔顶），座架高 = lift × 行程（片区 tower.ts：H − 9）。
 * - life/ride-phase.ts 的 htlLift / rideMoving / bigRideCues 都从这里取（共用文件只留转接）。
 */

/** 一轮（s）。 */
export const HTL_CYCLE = 44
/** 慢升时长（s）：梯形速度，起停各 1.5 s 缓入缓出，匀速段约 3.8 m/s。 */
export const HTL_RISE = 11
const RISE_ACC = 1.5
/** 悬停时长范围（s）。 */
export const HTL_HOLD_MIN = 2.6
export const HTL_HOLD_MAX = 5.2
/** 悬停到这一比例时假掉一下：下坠 TEASE_M 米、0.15 s，之后挂在这。 */
const TEASE_AT = 0.55
const TEASE_S = 0.15
/** 换算 g 用的名义行程（m）：塔高 45 − 9。 */
export const HTL_TRAVEL_M = 36
const TEASE = 0.3 / HTL_TRAVEL_M
const TOP = 1 - TEASE
/** 推落加速度（m/s²，1.1 g：比自由落体还快一点，座上失重）。 */
const DROP_G = 10.8
/** 落到这里开始气垫刹车、刹停在这里。 */
const L_BRAKE = 0.36
const L_LOW = 0.12
const DROP_S = Math.sqrt((2 * (TOP - L_BRAKE) * HTL_TRAVEL_M) / DROP_G)
const DROP_V = DROP_G * DROP_S
const BRAKE_D = (L_BRAKE - L_LOW) * HTL_TRAVEL_M
const BRAKE_S = (2 * BRAKE_D) / DROP_V
/** 刹停后憋一口气（嘶——）再「轰」。 */
const PRE_POP_S = 0.45
/** 气炮弹起：三段抛物线（高度占行程比例），时长按 1 g 抛体算。 */
const POPS: readonly number[] = [0.36, 0.1, 0.03]
const popDur = (h: number) => Math.sqrt((8 * h * HTL_TRAVEL_M) / 9.81)
const POP_S = POPS.map(popDur)
const POP_TOTAL = POP_S.reduce((a, b) => a + b, 0)
/** 回站前停稳（s，另加悬停没用满的时间）、缓降时长。 */
const SETTLE_S = 1
const DESCEND_S = 3.5
/** 运转结束（之后到 HTL_CYCLE 是停站上下客）。 */
export const HTL_END = HTL_RISE + HTL_HOLD_MAX + DROP_S + BRAKE_S + PRE_POP_S + POP_TOTAL + SETTLE_S + DESCEND_S

const mod = (a: number, n: number) => ((a % n) + n) % n
const smooth = (u: number) => {
  const x = Math.max(0, Math.min(1, u))
  return x * x * (3 - 2 * x)
}

/** 第 k 轮的悬停时长（s）。 */
export function htlHold(k: number): number {
  const h = Math.imul((k | 0) ^ 0x5bd1e995, 0x9e3779b1) >>> 0
  const u = (Math.imul(h ^ (h >>> 15), 0x85ebca6b) >>> 0) / 4294967296
  return HTL_HOLD_MIN + (HTL_HOLD_MAX - HTL_HOLD_MIN) * u
}

/** 第 k 轮开始坠落的周期内时刻（s）。 */
export function htlDropAt(k: number): number {
  return HTL_RISE + htlHold(k)
}

export type HtlStage = 'dwell' | 'rise' | 'hold' | 'drop' | 'brake' | 'pop' | 'settle' | 'descend'

export interface HtlKin {
  /** 周期内时刻（s）。 */
  readonly c: number
  /** 轮号。 */
  readonly k: number
  readonly stage: HtlStage
  /** 0 站台 … 1 塔顶。 */
  readonly lift: number
  /** 本段已过时间（s）与本段时长。 */
  readonly u: number
  readonly dur: number
  /** 悬停里的倒数（s，非悬停 = −1）：离坠落还剩多久。 */
  readonly toDrop: number
}

/** 运行学：段、高度。 */
export function htlKin(t: number): HtlKin {
  const c = mod(t, HTL_CYCLE)
  const k = Math.floor(t / HTL_CYCLE)
  const hold = htlHold(k)
  if (c < HTL_RISE) {
    const T = HTL_RISE
    const v = 1 / (T - RISE_ACC)
    let lift: number
    if (c < RISE_ACC) lift = (0.5 * v * c * c) / RISE_ACC
    else if (c < T - RISE_ACC) lift = v * (c - RISE_ACC / 2)
    else lift = 1 - (0.5 * v * (T - c) * (T - c)) / RISE_ACC
    return { c, k, stage: 'rise', lift, u: c, dur: T, toDrop: -1 }
  }
  let u = c - HTL_RISE
  if (u < hold) {
    const at = hold * TEASE_AT
    const lift = u < at ? 1 : 1 - TEASE * smooth((u - at) / TEASE_S)
    return { c, k, stage: 'hold', lift, u, dur: hold, toDrop: hold - u }
  }
  u -= hold
  if (u < DROP_S) return { c, k, stage: 'drop', lift: TOP - (0.5 * DROP_G * u * u) / HTL_TRAVEL_M, u, dur: DROP_S, toDrop: -1 }
  u -= DROP_S
  if (u < BRAKE_S) {
    const a = (DROP_V * DROP_V) / (2 * BRAKE_D)
    return { c, k, stage: 'brake', lift: L_BRAKE - (DROP_V * u - 0.5 * a * u * u) / HTL_TRAVEL_M, u, dur: BRAKE_S, toDrop: -1 }
  }
  u -= BRAKE_S
  if (u < PRE_POP_S) return { c, k, stage: 'settle', lift: L_LOW, u, dur: PRE_POP_S, toDrop: -1 }
  u -= PRE_POP_S
  for (let i = 0; i < POPS.length; i++) {
    const d = POP_S[i]!
    if (u < d) {
      const x = u / d
      return { c, k, stage: 'pop', lift: L_LOW + 4 * POPS[i]! * x * (1 - x), u, dur: d, toDrop: -1 }
    }
    u -= d
  }
  const settle = SETTLE_S + (HTL_HOLD_MAX - hold)
  if (u < settle) return { c, k, stage: 'settle', lift: L_LOW, u, dur: settle, toDrop: -1 }
  u -= settle
  if (u < DESCEND_S) return { c, k, stage: 'descend', lift: L_LOW * (1 - smooth(u / DESCEND_S)), u, dur: DESCEND_S, toDrop: -1 }
  return { c, k, stage: 'dwell', lift: 0, u: c - HTL_END, dur: HTL_CYCLE - HTL_END, toDrop: -1 }
}

/** 座架归一高度（= htlKin(t).lift，热路径免分配版）。 */
export function htlLiftAt(t: number): number {
  return htlKin(t).lift
}

/** 此刻在运转（上下客 / 停站不算）。 */
export function htlMoving(t: number): boolean {
  return mod(t, HTL_CYCLE) < HTL_END
}

/** 竖直速度（m/s，向上为正）与过载（g，座上感受：1 = 平常，< 0.2 = 失重，> 2 = 压进座椅），数值差分。 */
export function htlFeel(t: number): { readonly vel: number; readonly g: number } {
  const h = 1 / 120
  const a = htlLiftAt(t - h) * HTL_TRAVEL_M
  const b = htlLiftAt(t) * HTL_TRAVEL_M
  const c = htlLiftAt(t + h) * HTL_TRAVEL_M
  const vel = (c - a) / (2 * h)
  const acc = (c - 2 * b + a) / (h * h)
  return { vel, g: 1 + acc / 9.81 }
}

/** (t0, t1] 内跨过的「放」那一刻（尖叫 / 抓拍挂这里），返回绝对时刻；没有 = NaN。步长 > 1 s（切后台回来）不补发。 */
export function htlDropCrossed(t0: number, t1: number, lag = 0): number {
  if (!(t1 > t0) || t1 - t0 > 1) return NaN
  for (let k = Math.floor(t0 / HTL_CYCLE) - 1; k <= Math.floor(t1 / HTL_CYCLE); k++) {
    const at = k * HTL_CYCLE + htlDropAt(k) + lag
    if (at > t0 && at <= t1) return at
  }
  return NaN
}

/** 气炮「轰」的周期内时刻（刹停 + 憋气之后）。 */
export const HTL_POP_AFTER_DROP = DROP_S + BRAKE_S + PRE_POP_S
/** 名义：自由落体段时长 / 末速（s，m/s），HUD 与单测用。 */
export const HTL_DROP_S = DROP_S
export const HTL_DROP_V = DROP_V
