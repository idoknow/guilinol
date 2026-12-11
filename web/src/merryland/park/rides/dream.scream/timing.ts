/**
 * 惊声尖叫运行曲线（纯函数，零 THREE / DOM；12-10 重做，取代 ride-phase 旧 60 s 段）。
 *
 * Giant Frisbee 式大摆锤：臂 14.5 m 小角周期 7.64 s，±110° 时按椭圆积分 T0 / AGM(1, cos θ0/2) 拉长到约 9.9 s；
 * 座环 5 → 11 rpm 自转。114 s 一轮：
 *   c 90 停稳下客、上客 → 下一轮 c 0–9 继续上客 → 9 关压杠（不再上座）→ 12 起摆 → 12–40 逐摆加幅
 *   → 40–76 满幅 ±110°（约 3.5 个来回）→ 76–90 收摆、座环减速 → 90 停稳。
 * 乘坐（摆动）约 78 s，满幅 36 s；停站窗 36 s（其中上客 33 s）。
 * 停站窗 12-10 晚从 18 s 拉到 36 s：一批 24 人从迷宫单列走到上座点，队尾比队首晚到 15–30 s，
 * 15 s 上客窗装不下，排在批尾的人（常常就是玩家）错过窗口要再等一整轮。
 * 摆相位 / 盘转角按 10 ms 表积分（周期随摆幅变，跨轮连续）。life/ride-phase.ts 的 screamSwing* / rideMoving 都从这里取。
 */

const TAU = Math.PI * 2
const RPM2W = TAU / 60
const mod = (a: number, n: number): number => ((a % n) + n) % n
const smooth = (x: number): number => {
  const u = Math.min(1, Math.max(0, x))
  return u * u * (3 - 2 * u)
}
function agm(a: number, b: number): number {
  for (let i = 0; i < 12; i++) {
    const m = (a + b) / 2
    b = Math.sqrt(a * b)
    a = m
  }
  return a
}

/** 一轮（s）、小角周期（s）、满幅（rad）。 */
export const SCREAM_SWING_CYCLE = { cycle: 114, period: 7.64, amp: (110 * Math.PI) / 180 } as const
/** 关压杠（之后不再上座）、起摆、满幅起止、停稳（周期内 s）。 */
export const SCREAM_BOARD_CLOSE = 9
export const SCREAM_GO = 12
export const SCREAM_FULL_FROM = 40
export const SCREAM_FULL_TO = 76
export const SCREAM_STOP = 90
/** 满幅座环转速（rpm）。 */
export const SCREAM_RPM_TOP = 11

/** 周期内时刻（s）。 */
export function screamCycleT(t: number): number {
  return mod(t, SCREAM_SWING_CYCLE.cycle)
}

/** 摆幅包络 0..1。 */
export function screamEnv(c: number): number {
  if (c < SCREAM_GO || c >= SCREAM_STOP) return 0
  if (c < SCREAM_FULL_FROM) return smooth((c - SCREAM_GO) / (SCREAM_FULL_FROM - SCREAM_GO))
  if (c < SCREAM_FULL_TO) return 1
  return 1 - smooth((c - SCREAM_FULL_TO) / (SCREAM_STOP - SCREAM_FULL_TO))
}

/** 座环转速（rpm）。 */
export function screamRpm(c: number): number {
  if (c < SCREAM_GO || c >= SCREAM_STOP) return 0
  if (c < SCREAM_FULL_FROM) return 5 * smooth((c - SCREAM_GO) / 3) + 6 * smooth((c - SCREAM_GO) / (SCREAM_FULL_FROM - SCREAM_GO))
  if (c < SCREAM_FULL_TO) return SCREAM_RPM_TOP
  return SCREAM_RPM_TOP * (1 - smooth((c - SCREAM_FULL_TO) / (SCREAM_STOP - SCREAM_FULL_TO)))
}

const DT = 0.01
const N = Math.round(SCREAM_SWING_CYCLE.cycle / DT)
const PH = new Float64Array(N + 1)
const SP = new Float64Array(N + 1)
for (let i = 1; i <= N; i++) {
  const c = (i - 0.5) * DT
  const a = SCREAM_SWING_CYCLE.amp * screamEnv(c)
  const T = (SCREAM_SWING_CYCLE.period / agm(1, Math.cos(a / 2))) * (1 + (0.02 * a) / SCREAM_SWING_CYCLE.amp)
  PH[i] = PH[i - 1] + (c >= SCREAM_GO && c < SCREAM_STOP ? (TAU / T) * DT : 0)
  SP[i] = SP[i - 1] + screamRpm(c) * RPM2W * DT
}
function tab(t: Float64Array, c: number): number {
  const f = Math.min(N, Math.max(0, c / DT))
  const i = Math.min(N - 1, Math.floor(f))
  return t[i] + (t[i + 1] - t[i]) * (f - i)
}

/** 摆角（rad，带号；正 = 局部 +x 一侧）。 */
export function screamSwingAngle(t: number): number {
  const c = screamCycleT(t)
  return SCREAM_SWING_CYCLE.amp * screamEnv(c) * Math.sin(tab(PH, c))
}

/** 座环自转角（摆动期 5 → 11 rpm，停摆时保持，跨轮连续）。 */
export function screamSwingSpin(t: number): number {
  const n = Math.floor(t / SCREAM_SWING_CYCLE.cycle)
  return mod(SP[N] * n + tab(SP, screamCycleT(t)), TAU)
}

/** (t0, t1] 内满幅段正向顶点（园区尖叫声 cue）。 */
export function screamSwingCrossed(t0: number, t1: number): boolean {
  if (!(t1 > t0) || t1 - t0 > 1) return false
  const p0 = screamCycleT(t0)
  const p1 = screamCycleT(t1)
  if (!(p1 > p0)) return false
  const f0 = tab(PH, p0)
  const f1 = tab(PH, p1)
  return Math.cos(f0) > 0 && Math.cos(f1) <= 0 && Math.sin(f1) > 0 && screamEnv(p1) >= 0.8
}

/** 车在开（关压杠到停稳）：不能上座，坐着的等它停。 */
export function screamMoving(t: number): boolean {
  const c = screamCycleT(t)
  return c >= SCREAM_BOARD_CLOSE && c < SCREAM_STOP
}

/** 离下一次开放上客还有几秒（正在上客 = 0）。 */
export function screamBoardWait(t: number): number {
  const c = screamCycleT(t)
  return screamMoving(t) ? SCREAM_STOP - c : 0
}

/** 离起摆还有几秒（摆动中 = 0）。 */
export function screamGoIn(t: number): number {
  const c = screamCycleT(t)
  if (c >= SCREAM_GO && c < SCREAM_STOP) return 0
  return c < SCREAM_GO ? SCREAM_GO - c : SCREAM_SWING_CYCLE.cycle - c + SCREAM_GO
}

/**
 * 满幅段所有顶点（|摆角| 极大，正反两侧）的绝对时刻，取 t 所在这一趟（停站窗里 = 下一趟）。
 * 顶点 = 相位过 π/2 + kπ。
 */
export function screamApexTimes(t: number): number[] {
  const C = SCREAM_SWING_CYCLE.cycle
  const c = screamCycleT(t)
  const c0 = t - c + (c >= SCREAM_STOP ? C : 0)
  const out: number[] = []
  const i0 = Math.ceil(SCREAM_FULL_FROM / DT)
  const i1 = Math.floor(SCREAM_FULL_TO / DT)
  for (let i = i0; i < i1; i++) {
    const a = Math.floor((PH[i] - Math.PI / 2) / Math.PI)
    const b = Math.floor((PH[i + 1] - Math.PI / 2) / Math.PI)
    if (b > a) {
      const target = (b + 0.5) * Math.PI
      const f = (target - PH[i]) / Math.max(1e-9, PH[i + 1] - PH[i])
      out.push(c0 + (i + f) * DT)
    }
  }
  return out
}
