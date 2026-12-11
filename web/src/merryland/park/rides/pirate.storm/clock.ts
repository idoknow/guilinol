/**
 * 惊涛骇浪 `pirate.storm` 机械时钟（12-10 重做；纯函数，不碰 three / DOM，Node 单测直接 import）。
 *
 * 一班 60 s（周期内时刻 tau）：
 * - 52 → 60 → 3：停稳、压杠打开，下客 + 上客（约 11 s）；
 * - 3 → 8：开机铃、压杠落锁，设备不动；
 * - 8 → 21：转盘起转（→ 9.5 rpm），六臂从上客位抬起、起浪；
 * - 21 → 42：满浪，六臂一高一低绕圈起伏（8°–52°，每 4.5 s 一浪），座舱离心外摆约 12° 上再前后摇 ±25°；
 * - 42 → 50：减速、臂收回上客位；50 → 52 停稳等压杠。
 * 挂 rideMovingHook（index.ts）：tau ∈ [3, 52) 算「在开」——玩家和 NPC 都等停稳才上下。
 */

export const STORM_CYCLE = 60
export const STORM_ARMS = 6
/** 铰点：离地高、离转盘轴、臂长（m）；上客位仰角。 */
export const STORM_HINGE = 3.2
export const STORM_HUB = 0.95
export const STORM_ARM = 3.0
export const STORM_LOAD = (-20 * Math.PI) / 180
/** 关上客（tau，s）。 */
export const STORM_BOARD_CLOSE = 3
/** 起转（tau，s）。 */
export const STORM_START = 8
/** 停稳开压杠（tau，s）。 */
export const STORM_STOP = 52
/** 满浪段（tau，s）。 */
export const STORM_PEAK = [21, 42] as const
/** 臂起伏频率（Hz）：相邻臂错相 60°，浪绕圈走。 */
export const STORM_WAVE_HZ = 0.22
/** 座舱前后摇频率（Hz）。 */
const ROCK_HZ = 0.18
/** 起转前多少秒响开机铃。 */
export const STORM_BELL_LEAD = 4.5

const TAU = Math.PI * 2
const DEG = Math.PI / 180
const smooth = (x: number): number => {
  const k = Math.max(0, Math.min(1, x))
  return k * k * (3 - 2 * k)
}
const mod = (a: number, n: number): number => ((a % n) + n) % n

/** 周期内时刻 tau ∈ [0, STORM_CYCLE)。 */
export function stormTau(t: number): number {
  return mod(t, STORM_CYCLE)
}

/** 本周期起点（绝对时钟）。 */
export function stormCycleStart(t: number): number {
  return t - stormTau(t)
}

/** 主盘转速（rpm）。 */
export function stormRpm(c: number): number {
  if (c < 8) return 0
  if (c < 13) return 4.5 * ((c - 8) / 5) ** 3
  if (c < 19) return 4.5 + 3.5 * smooth((c - 13) / 6)
  if (c < 21) return 8 + 1.5 * smooth((c - 19) / 2)
  if (c < 42) return 9.5
  if (c < 50) return 9.5 * (1 - (c - 42) / 8) ** 3
  return 0
}

const DT = 0.02
const N = Math.round(STORM_CYCLE / DT)
const SPIN = new Float64Array(N + 1)
for (let i = 1; i <= N; i++) SPIN[i] = SPIN[i - 1] + stormRpm((i - 0.5) * DT) * (TAU / 60) * DT

/** 主盘转角（rad，[0, 2π)）：查表积分，每班停转角漂一次。 */
export function stormSpin(t: number): number {
  const n = Math.floor(t / STORM_CYCLE)
  const f = mod(t, STORM_CYCLE) / DT
  const i = Math.min(N - 1, Math.floor(f))
  return mod(SPIN[N] * n + SPIN[i] + (SPIN[i + 1] - SPIN[i]) * (f - i), TAU)
}

/** 第 i 臂的浪相位（−1 低 … 1 高）。 */
export function stormWave(t: number, i: number): number {
  return Math.sin(TAU * STORM_WAVE_HZ * mod(t, STORM_CYCLE) + (i * TAU) / STORM_ARMS)
}

/** 第 i 臂仰角（rad）：上客 −20° → 抬到 −5° → 起浪 → 满浪 30° ± 22° → 收回 −20°。 */
export function stormArm(t: number, i: number): number {
  const c = mod(t, STORM_CYCLE)
  if (c < STORM_START || c >= 50) return STORM_LOAD
  const ph = stormWave(t, i)
  if (c < 13) return STORM_LOAD + (-5 * DEG - STORM_LOAD) * smooth((c - STORM_START) / 5)
  if (c < STORM_PEAK[0]) {
    const u = smooth((c - 13) / 8)
    return (-5 + 35 * u) * DEG + 22 * DEG * u * ph
  }
  const full = 30 * DEG + 22 * DEG * ph
  if (c < STORM_PEAK[1]) return full
  const u = smooth((c - STORM_PEAK[1]) / 8)
  return full * (1 - u) + STORM_LOAD * u
}

/** 座舱离心外摆（rad，正 = 舱底甩向外、舱口抬头）：真吊舱外摆 atan(ω²r/g) 的一半（≈ 12° @ 9.5 rpm）。 */
export function stormSwingOut(t: number): number {
  const w = (stormRpm(stormTau(t)) * TAU) / 60
  return 0.5 * Math.atan((w * w * 4.2) / 9.81)
}

/** 座舱前后摇（rad，绕座舱横轴，正 = 舱口抬头）：外摆之上，起浪 ±12° → 满浪 ±25° → 减速段弹簧回正。 */
export function stormRock(t: number, i: number): number {
  const c = mod(t, STORM_CYCLE)
  const out = stormSwingOut(t)
  if (c < 13 || c >= 50) return out
  const ph = Math.sin(TAU * ROCK_HZ * c + i * 1.7)
  if (c < STORM_PEAK[0]) return out + 12 * DEG * smooth((c - 13) / 8) * ph
  if (c < STORM_PEAK[1]) return out + (12 + 13 * smooth((c - STORM_PEAK[0]) / 4)) * DEG * ph
  const u = (c - STORM_PEAK[1]) / 8
  return out + 25 * DEG * Math.exp(-3 * u) * Math.cos(6 * u) * (1 - u) * ph
}

/** rideMovingHook：设备在开（不能上座、坐着的等它停）。 */
export function stormMoving(t: number): boolean {
  const c = stormTau(t)
  return c >= STORM_BOARD_CLOSE && c < STORM_STOP
}

/** 离下一次开压杠还有几秒（停着 = 0）。 */
export function stormBoardWait(t: number): number {
  return stormMoving(t) ? STORM_STOP - stormTau(t) : 0
}

/** 臂端铰点在 t 时刻离地高（m）：第 i 臂。 */
export function stormTipY(t: number, i: number): number {
  return STORM_HINGE + STORM_ARM * Math.sin(stormArm(t, i))
}
