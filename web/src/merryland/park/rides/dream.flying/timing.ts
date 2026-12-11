/**
 * 高空飞翔运行曲线（纯函数，零 THREE / DOM）：塔式飞椅「底部起转 → 边转边升 → 塔顶巡航（两次缓缓起伏）
 * → 边降边减速 → 低速落底 → 停稳」。96 s 一轮，运转 80 s（塔顶 ≥ 0.84 约 37 s），停站窗 16 s。
 *
 * - 转速分段线性（角度解析积分）；整轮转数取整（表按比例微调），每轮停在同一转角 → 上下座走线逐轮一致。
 * - 升降分段 smooth；外甩角由转速按圆锥摆稳态解出（挂点 r0 5.9 m、链 6.8 m，扣 4 % 风阻：9 rpm ≈ 42°）。
 * - 落底前已降到 ≤ 2.5 rpm、外甩 ≤ 5°，飞椅不会低空扫过排队栏。
 * - life/ride-phase.ts 的 flyingAngle / flyingLift / flyingTilt / rideMoving 都从这里取（共用文件只留转接）。
 */

const TAU = Math.PI * 2
const mod = (a: number, n: number): number => ((a % n) + n) % n
const smooth = (x: number): number => {
  const u = Math.min(1, Math.max(0, x))
  return u * u * (3 - 2 * u)
}

/** 一轮（s）。 */
export const FLY_CYCLE = 96
/** 宿主时钟偏移（s）：与轰天雷 / 海盗船 / 蹦极 / 过山车错开（sample-r1b5：任意时刻 ≥ 2 座大设施在转）。 */
export const FLY_OFF = 24
/** 周期内开转 / 停稳时刻（s）：[FLY_GO, FLY_STOP) 运转，其余是停站窗（下客 + 上客）。 */
export const FLY_GO = 8
export const FLY_STOP = 88
/** 塔顶巡航段（lift ≥ 0.84）大致起止（s），HUD / 自动抓拍取这里。 */
export const FLY_TOP_FROM = 30
export const FLY_TOP_TO = 67

const RPM_RAW: readonly (readonly [number, number])[] = [
  [0, 0],
  [FLY_GO, 0],
  [12, 1.5],
  [18, 4],
  [28, 8.5],
  [34, 9],
  [66, 9],
  [72, 7],
  [80, 4],
  [84, 2.5],
  [FLY_STOP, 0],
  [FLY_CYCLE, 0],
]
const LIFT: readonly (readonly [number, number])[] = [
  [0, 0],
  [10, 0],
  [14, 0.03],
  [32, 1],
  [42, 0.9],
  [50, 1],
  [58, 0.86],
  [66, 1],
  [78, 0.12],
  [84, 0.02],
  [FLY_STOP, 0],
  [FLY_CYCLE, 0],
]
const RPM2W = TAU / 60

function integrate(tab: readonly (readonly [number, number])[]): number {
  let a = 0
  for (let i = 1; i < tab.length; i++) a += ((tab[i - 1][1] + tab[i][1]) / 2) * RPM2W * (tab[i][0] - tab[i - 1][0])
  return a
}
/** 整轮转数取整：表按比例缩放（9 rpm 附近微调，肉眼无差）。 */
const RAW_TURN = integrate(RPM_RAW)
export const FLY_TURNS = Math.round(RAW_TURN / TAU)
const K = (FLY_TURNS * TAU) / RAW_TURN
const RPM: readonly (readonly [number, number])[] = RPM_RAW.map(([c, r]) => [c, r * K] as const)
const ACC: number[] = [0]
for (let i = 1; i < RPM.length; i++)
  ACC.push(ACC[i - 1] + ((RPM[i - 1][1] + RPM[i][1]) / 2) * RPM2W * (RPM[i][0] - RPM[i - 1][0]))

/** 周期内时刻（s）。 */
export function flyCycleT(t: number): number {
  return mod(t - FLY_OFF, FLY_CYCLE)
}

/** 周期内转速（rpm）。 */
export function flyRpm(c: number): number {
  for (let i = 1; i < RPM.length; i++) {
    const [c1, r1] = RPM[i]
    if (c < c1) {
      const [c0, r0] = RPM[i - 1]
      return r0 + ((r1 - r0) * (c - c0)) / (c1 - c0)
    }
  }
  return 0
}

function phi(c: number): number {
  for (let i = 1; i < RPM.length; i++) {
    const [c1, r1] = RPM[i]
    if (c < c1) {
      const [c0, r0] = RPM[i - 1]
      const u = c - c0
      return ACC[i - 1] + (r0 * u + ((r1 - r0) * u * u) / (2 * (c1 - c0))) * RPM2W
    }
  }
  return ACC[ACC.length - 1]
}

/** 转盘角（rad，跨轮连续；整轮转数为整数，停稳角逐轮相同）。 */
export function flyingAngle(t: number): number {
  return mod(phi(flyCycleT(t)), TAU)
}

/** 吊臂座架沿塔身上升比例（0 = 站台，1 = 塔顶运行位）。 */
export function flyingLift(t: number): number {
  const c = flyCycleT(t)
  for (let i = 1; i < LIFT.length; i++) {
    const [c1, h1] = LIFT[i]
    if (c < c1) {
      const [c0, h0] = LIFT[i - 1]
      return h0 + (h1 - h0) * smooth((c - c0) / (c1 - c0))
    }
  }
  return 0
}

/** 飞椅外甩角（rad）：圆锥摆稳态 g·tanθ = ω²(r0 + L·sinθ)，r0 5.9 / L 6.8，再扣 4 % 高空风阻。 */
export function flyingTilt(t: number): number {
  const w = flyRpm(flyCycleT(t)) * RPM2W
  if (w < 1e-4) return 0
  let th = 0.3
  for (let i = 0; i < 8; i++) th = Math.atan((w * w * (5.9 + 6.8 * Math.sin(th))) / 9.8)
  return th * 0.96
}

/** 运转中（停站窗外）。 */
export function flyMoving(t: number): boolean {
  const c = flyCycleT(t)
  return c >= FLY_GO && c < FLY_STOP
}
