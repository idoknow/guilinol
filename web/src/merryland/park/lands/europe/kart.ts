// @frame plan
/**
 * D式漂移赛道（L0 纯数据 / 纯数学）：legacy.ts 画法、karts.ts 车位姿、spec.ts 碰撞同源。
 * 局部系 = 卡丁车场心平移（legacy place ry = 0），+x 东、−z 北（游客从北墙口 x≈0 进场）。
 *
 * 布局（北 → 南）：维修发车道（候发 / 回站，z≈−9）｜维修墙｜北直道（发车线 x = 0，龙门跨道，车往 +x）｜
 * 内场东西两块绿岛｜南直道（中段 D 形内凹 S 弯，车往 −x）；东西两端 R≈5.3 m 发夹弯 = 漂移段。
 * 西北角备用车位，东北角控制塔 + 领奖台。
 *
 * 运动（报告第四章修正后）：车速按曲率限速（直道 ≤ 9 m/s、发夹弯 ≈ 4.9 m/s），出弯按 3 m/s² 补油、入弯按 5 m/s² 收油；
 * 4 辆绕圈车按圈时等分错相。乘坐车（= 龙门下候发车）走独立路线：倒数 → 维修道加速出站并线 → 两圈 → 西端切回维修道，
 * 先收油到 2 m/s 限速再滑回原车位停稳（见 kartRidePose）。
 */
import { MLD_SITES } from '../../../contract.ts'

const KT = MLD_SITES.kart

/** 赛道半宽（米）。 */
export const KART_HALF_W = 2.5
/** 北直道 / 南直道中心线 z。 */
export const KART_LANE_N = -4.0
export const KART_LANE_S = 6.6
/** 发夹弯半径 / 圆心 z / 圆心 |x|（外缘距东西墙 ≈ 0.9 m）。 */
export const KART_HAIR_R = (KART_LANE_S - KART_LANE_N) / 2
export const KART_HAIR_Z = (KART_LANE_S + KART_LANE_N) / 2
export const KART_HAIR_X = KT.hw - 0.9 - KART_HALF_W - KART_HAIR_R
/** 南直道 D 形内凹 S 弯：|x| ≤ IN 处内凹 DIP 米，IN..OUT 余弦过渡。 */
export const KART_CHICANE_IN = 3.5
export const KART_CHICANE_OUT = 10
export const KART_CHICANE_DIP = 2.0
/** 维修发车道中心线 z / 维修墙 z（墙从进站弯到出站弯之间）。 */
export const KART_PIT_Z = -8.95
export const KART_PIT_WALL_Z = -6.85
export const KART_PIT_WALL_X: readonly [number, number] = [-11.0, 6.8]
/** 出站：维修道直行到 x = OUT0，S 弯并入北直道于 x = OUT1；进站：北直道 x = IN0 起 S 弯切回维修道于 x = IN1。 */
export const KART_PIT_OUT: readonly [number, number] = [6.0, 13.0]
export const KART_PIT_IN: readonly [number, number] = [-16.0, -9.0]

/** 内场草岛禁行芯（以场心为中心的矩形；真绿岛更大，见 legacy 画法）。 */
export const KART_INFIELD_HW = 15
export const KART_INFIELD_HD = 0.7

/** 黑白格起终点龙门：跨北直道，立柱在维修墙线与内场一侧。 */
export const KART_GANTRY_X = 0
export const KART_GANTRY_Z: readonly [number, number] = [KART_PIT_WALL_Z, KART_LANE_N + KART_HALF_W + 0.35]
/** 维修道雨棚：x 范围 / 北排柱 z（南排柱立在维修墙上）。 */
export const KART_CANOPY_X: readonly [number, number] = [-12.5, 6.0]
export const KART_CANOPY_NZ = -9.82
/** 雨棚立柱（只立北排、向南悬挑：让出入口人行口与进出站弯）。 */
const CANOPY_POST_X: readonly number[] = [-12.3, -8.2, -4.1, 4.4]
export function canopyPosts(): (readonly [number, number])[] {
  return CANOPY_POST_X.map(x => [x, KART_CANOPY_NZ] as const)
}
/** 出口（北墙外、入口东 10 m：脱盔后从这里回园路，和排队口分开）。 */
export const KART_EXIT: readonly [number, number] = [10.5, -11.8]
/** 东北角二层控制塔（中心 / 半宽 / 半深）与领奖台；西北角备用车位 x。 */
export const KART_TOWER = { x: 21.6, z: -8.3, hw: 1.9, hd: 1.6 } as const
export const KART_PODIUM = { x: 15.6, z: -8.9 } as const
export const KART_SPARE_X: readonly number[] = [-23.4, -21.0, -18.6]
export const KART_SPARE_Z = -8.6
/** 场外泛光灯杆（局部 x, z；立在四周墙内侧）。 */
export const KART_FLOODS: readonly (readonly [number, number])[] = [
  [-25.2, -9.2], [-12.8, -9.6], [9.8, -9.6], [25.2, -9.2],
  [-25.2, 9.2], [-8.5, 9.3], [8.5, 9.3], [25.2, 9.2],
]

/** 绕圈车数。 */
export const KART_RACERS = 4
/** 车速上限 / 横向加速度 / 出弯补油 / 入弯收油（m/s, m/s²）。 */
const V_MAX = 9.0
const A_LAT = 4.5
const A_ACC = 3.0
const A_BRK = 5.0
/** 乘坐车：起步加速度、维修道限速。 */
const A_LAUNCH = 2.6
const V_PIT = 2.0
const A_STOP = 0.6
/** 绕圈车相位扰动（秒）与基准相位。 */
const JITTER_S = 0.25
const PHASE0 = 3.0
/** 漂移：车身偏航 = 曲率 × 增益（夹 ±0.5 rad，低速按 v/5 缩）；侧倾 = 曲率 × 增益（夹 ±0.14 rad）。 */
const DRIFT_GAIN = 1.6
const DRIFT_MAX = 0.5
const ROLL_GAIN = 0.45
const ROLL_MAX = 0.14
/** 前轴到车心（米）：漂移绕前轴甩尾。 */
const FRONT_AXLE = 0.6
/** 重采样步长（米）。 */
const STEP = 0.5

/** 候发车 = 乘坐车停位（龙门正北维修道、入口东侧让出人行口；车头朝 +x 出站方向）。 */
export const KART_WAIT: { readonly x: number; readonly z: number; readonly yaw: number } = { x: 2.4, z: KART_PIT_Z, yaw: Math.PI / 2 }

export interface KartTrack {
  readonly n: number
  readonly step: number
  readonly length: number
  readonly x: Float32Array
  readonly z: Float32Array
  /** rotation.y（局部 +z 朝前）。 */
  readonly heading: Float32Array
  /** 平滑曲率 dψ/ds（1/m，+ = ψ 增大方向转弯）。 */
  readonly curv: Float32Array
  /** 限速剖面（m/s）。 */
  readonly speed: Float32Array
  /** 到第 i 点的累计用时（s）；闭环时 time[n] = 圈时。 */
  readonly time: Float32Array
  /** 闭环：圈时；开放路线：全程用时。 */
  readonly total: number
  readonly closed: boolean
}

const wrapPi = (a: number): number => Math.atan2(Math.sin(a), Math.cos(a))
const clamp = (v: number, m: number): number => Math.max(-m, Math.min(m, v))

/** 南直道内凹量（x 处）。 */
function dipAt(x: number): number {
  const a = Math.abs(x)
  if (a <= KART_CHICANE_IN) return KART_CHICANE_DIP
  if (a >= KART_CHICANE_OUT) return 0
  return (KART_CHICANE_DIP * (1 + Math.cos((Math.PI * (a - KART_CHICANE_IN)) / (KART_CHICANE_OUT - KART_CHICANE_IN)))) / 2
}

/** 密采样主赛道（从北直道西端起，顺行：北直道 +x → 东发夹 → 南直道 −x → 西发夹）。 */
function loopDense(): [number, number][] {
  const out: [number, number][] = []
  const X = KART_HAIR_X
  const R = KART_HAIR_R
  const Z = KART_HAIR_Z
  const N = 400
  for (let i = 0; i < N; i++) out.push([-X + (2 * X * i) / N, KART_LANE_N])
  for (let i = 0; i < N; i++) {
    const th = (Math.PI * i) / N
    out.push([X + R * Math.sin(th), Z - R * Math.cos(th)])
  }
  for (let i = 0; i < N; i++) {
    const x = X - (2 * X * i) / N
    out.push([x, KART_LANE_S - dipAt(x)])
  }
  for (let i = 0; i < N; i++) {
    const th = (Math.PI * i) / N
    out.push([-X - R * Math.sin(th), Z + R * Math.cos(th)])
  }
  return out
}

/** 等弧长重采样 + 切向 / 平滑曲率 + 限速剖面 + 用时表。 */
function finish(dense: readonly [number, number][], closed: boolean, cap?: (x: number, z: number, s: number) => number, v0 = -1, v1 = -1): KartTrack {
  const M = dense.length
  const cum = new Float64Array(closed ? M + 1 : M)
  const at = (i: number) => dense[i % M]
  for (let i = 1; i < cum.length; i++) cum[i] = cum[i - 1] + Math.hypot(at(i)[0] - at(i - 1)[0], at(i)[1] - at(i - 1)[1])
  const length = cum[cum.length - 1]
  const n = closed ? Math.max(16, Math.round(length / STEP)) : Math.max(2, Math.round(length / STEP) + 1)
  const step = closed ? length / n : length / (n - 1)
  const x = new Float32Array(n)
  const z = new Float32Array(n)
  let j = 0
  for (let i = 0; i < n; i++) {
    const s = i * step
    while (j < cum.length - 2 && cum[j + 1] < s) j++
    const L = Math.max(1e-9, cum[j + 1] - cum[j])
    const u = Math.min(1, (s - cum[j]) / L)
    x[i] = at(j)[0] + (at(j + 1)[0] - at(j)[0]) * u
    z[i] = at(j)[1] + (at(j + 1)[1] - at(j)[1]) * u
  }
  const idx = (i: number) => (closed ? (i + n) % n : Math.max(0, Math.min(n - 1, i)))
  const heading = new Float32Array(n)
  for (let i = 0; i < n; i++) heading[i] = Math.atan2(x[idx(i + 1)] - x[idx(i - 1)], z[idx(i + 1)] - z[idx(i - 1)])
  const raw = new Float32Array(n)
  for (let i = 0; i < n; i++) {
    const a = idx(i - 1)
    const b = idx(i + 1)
    raw[i] = b === a ? 0 : wrapPi(heading[b] - heading[a]) / ((b - a + (closed && b < a ? n : 0)) * step)
  }
  const curv = new Float32Array(n)
  const W = 4
  for (let i = 0; i < n; i++) {
    let acc = 0
    for (let k = -W; k <= W; k++) acc += raw[idx(i + k)]
    curv[i] = acc / (W * 2 + 1)
  }
  // 限速：横向 → 封顶 → 前推补油 / 后推收油（闭环推两圈收敛）
  const speed = new Float32Array(n)
  for (let i = 0; i < n; i++) {
    let v = Math.min(V_MAX, Math.sqrt(A_LAT / Math.max(Math.abs(curv[i]), 1e-4)))
    if (cap) v = Math.min(v, cap(x[i], z[i], i * step))
    speed[i] = v
  }
  if (!closed) {
    if (v0 >= 0) speed[0] = v0
    if (v1 >= 0) speed[n - 1] = v1
  }
  const passes = closed ? 2 : 1
  for (let p = 0; p < passes; p++) {
    for (let i = 0; i < (closed ? n : n - 1); i++) {
      const b = idx(i + 1)
      const acc = !closed && v0 >= 0 && speed[0] === 0 && i * step < 40 ? Math.min(A_ACC, A_LAUNCH) : A_ACC
      speed[b] = Math.min(speed[b], Math.sqrt(speed[i] * speed[i] + 2 * acc * step))
    }
    for (let i = closed ? n : n - 1; i > 0; i--) {
      const a = idx(i - 1)
      // 开放路线末 4 m 轻刹滑停（expo.out 观感）
      const brk = !closed && v1 === 0 && (n - 1 - a) * step < 4 ? A_STOP : A_BRK
      speed[a] = Math.min(speed[a], Math.sqrt(speed[idx(i)] * speed[idx(i)] + 2 * brk * step))
    }
  }
  const time = new Float32Array(closed ? n + 1 : n)
  for (let i = 1; i < time.length; i++) {
    const va = speed[idx(i - 1)]
    const vb = speed[idx(i)]
    time[i] = time[i - 1] + step / Math.max(0.05, (va + vb) / 2)
  }
  return { n, step, length, x, z, heading, curv, speed, time, total: time[time.length - 1], closed }
}

let trackMemo: KartTrack | null = null
/** 主赛道中心线（场心局部系，与 legacy place(ry = 0) 同系）。 */
export function kartTrack(): KartTrack {
  if (!trackMemo) trackMemo = finish(loopDense(), true)
  return trackMemo
}

/** 用时 → 弧长（时间表二分）。 */
function sAtTime(tr: KartTrack, t: number): number {
  const T = tr.total
  if (tr.closed) t = ((t % T) + T) % T
  else t = Math.max(0, Math.min(T, t))
  let lo = 0
  let hi = tr.time.length - 1
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1
    if (tr.time[mid] <= t) lo = mid
    else hi = mid
  }
  const dt = tr.time[hi] - tr.time[lo]
  return (lo + (dt > 1e-9 ? (t - tr.time[lo]) / dt : 0)) * tr.step
}

export interface KartPose {
  x: number
  z: number
  yaw: number
  roll: number
}

/** 弧长 s 处位姿：中心线插值；弯中绕前轴甩尾（低速缩小）、朝弯外侧倾。 */
function poseAt(tr: KartTrack, s: number, out: KartPose): KartPose {
  const L = tr.closed ? tr.length : (tr.n - 1) * tr.step
  s = tr.closed ? ((s % L) + L) % L : Math.max(0, Math.min(L, s))
  const f = s / tr.step
  let a = Math.floor(f)
  let u = f - a
  if (!tr.closed && a >= tr.n - 1) {
    a = tr.n - 2
    u = 1
  }
  a %= tr.n
  const b = tr.closed ? (a + 1) % tr.n : a + 1
  const cx = tr.x[a] + (tr.x[b] - tr.x[a]) * u
  const cz = tr.z[a] + (tr.z[b] - tr.z[a]) * u
  const psi = tr.heading[a] + wrapPi(tr.heading[b] - tr.heading[a]) * u
  const k = tr.curv[a] + (tr.curv[b] - tr.curv[a]) * u
  const v = tr.speed[a] + (tr.speed[b] - tr.speed[a]) * u
  const g = Math.min(1, v / 5)
  const drift = clamp(DRIFT_GAIN * k * g, DRIFT_MAX)
  const yaw = psi + drift
  const fx = cx + Math.sin(psi) * FRONT_AXLE
  const fz = cz + Math.cos(psi) * FRONT_AXLE
  out.x = fx - Math.sin(yaw) * FRONT_AXLE
  out.z = fz - Math.cos(yaw) * FRONT_AXLE
  out.yaw = yaw
  out.roll = clamp(ROLL_GAIN * k * g, ROLL_MAX)
  return out
}

/** 第 i 辆绕圈车在 t 秒的位姿（场心局部系）：按限速剖面跑圈，四车按圈时等分错相。 */
export function kartPose(i: number, t: number, out: KartPose): KartPose {
  const tr = kartTrack()
  const tau = t + PHASE0 + (i * tr.total) / KART_RACERS + JITTER_S * Math.sin(0.23 * t + 1.7 * i)
  return poseAt(tr, sAtTime(tr, tau), out)
}

// ── 乘坐车路线（候发位 → 出站 → 2 圈 → 进站 → 回候发位） ───────────────────────────

/** 乘坐车倒数（五灯）秒数。 */
export const KART_RIDE_COUNTDOWN_S = 1.6
/** 乘坐车主赛道圈数（从并线点算起，再跑满这么多圈后进站）。 */
const RIDE_LAPS = 1

const sCurve = (x0: number, z0: number, x1: number, z1: number, n: number): [number, number][] => {
  const out: [number, number][] = []
  for (let i = 0; i < n; i++) {
    const u = i / n
    out.push([x0 + (x1 - x0) * u, z0 + ((z1 - z0) * (1 - Math.cos(Math.PI * u))) / 2])
  }
  return out
}

interface RideRoute {
  readonly tr: KartTrack
  /** 东发夹弯顶点处的路线用时 / 主赛道用时（错相对位用）。 */
  readonly tApexRide: number
  readonly tApexLoop: number
}

let rideMemo: RideRoute | null = null
function rideRoute(): RideRoute {
  if (rideMemo) return rideMemo
  const loop = kartTrack()
  const dense: [number, number][] = []
  // 出站：候发位直行 → S 弯并入北直道
  const [o0, o1] = KART_PIT_OUT
  for (let x = KART_WAIT.x; x < o0; x += 0.1) dense.push([x, KART_PIT_Z])
  dense.push(...sCurve(o0, KART_PIT_Z, o1, KART_LANE_N, 140))
  // 主赛道：从并线点 o1 顺行，跑到第 RIDE_LAPS 圈的进站点 i0
  const [i0, i1] = KART_PIT_IN
  const sOf = (xx: number) => xx + KART_HAIR_X // 北直道从 x = −X 起
  const sMerge = sOf(o1)
  const sExit = sOf(i0) + loop.length * (RIDE_LAPS + 1)
  for (let s = sMerge; s < sExit; s += 0.1) {
    const f = (((s % loop.length) + loop.length) % loop.length) / loop.step
    const a = Math.floor(f) % loop.n
    const b = (a + 1) % loop.n
    const u = f - Math.floor(f)
    dense.push([loop.x[a] + (loop.x[b] - loop.x[a]) * u, loop.z[a] + (loop.z[b] - loop.z[a]) * u])
  }
  // 进站：S 弯切回维修道 → 滑回候发位
  dense.push(...sCurve(i0, KART_LANE_N, i1, KART_PIT_Z, 140))
  for (let x = i1; x <= KART_WAIT.x + 1e-6; x += 0.1) dense.push([x, KART_PIT_Z])
  const tr = finish(dense, false, (x, z, s) => {
    // 进站弯后半段起维修道限速
    if (s > 30 && z < KART_LANE_N - 2.6 && x < o0 - 0.5) return V_PIT
    return Infinity
  }, 0, 0)
  // 东发夹弯顶点（x 最大）在路线与主赛道上的用时
  let ia = 0
  for (let i = 0; i < tr.n && tr.x[i] >= tr.x[ia] - 1e-4; i++) if (tr.x[i] > tr.x[ia]) ia = i
  let la = 0
  for (let i = 0; i < loop.n; i++) if (loop.x[i] > loop.x[la]) la = i
  rideMemo = { tr, tApexRide: tr.time[ia], tApexLoop: loop.time[la] }
  return rideMemo
}

/** 乘坐车出发前要等的秒数：让它过东发夹弯顶点时正好落在两辆绕圈车之间（错相 30%–70% 车距）。 */
export function kartRideWait(t0: number): number {
  const r = rideRoute()
  const T = kartTrack().total
  const gap = T / KART_RACERS
  // 乘坐车等效相位 o = tApexLoop − (t0 + 倒数 + w + tApexRide) − PHASE0，要求 o mod gap ∈ [0.3, 0.7]·gap
  const o0 = r.tApexLoop - (t0 + KART_RIDE_COUNTDOWN_S + r.tApexRide) - PHASE0
  const m = ((o0 % gap) + gap) % gap
  // w 增大 → o 减小
  if (m >= 0.3 * gap && m <= 0.7 * gap) return 0
  return m > 0.7 * gap ? m - 0.7 * gap : m + 0.3 * gap
}

/** 乘坐车全程用时（不含倒数 / 等待）。 */
export function kartRideDuration(): number {
  return rideRoute().tr.total
}

/** 同班座位数（= spec capacity）/ 候发车间距（米，沿维修道向西排）/ 出发错时（秒，后车晚起步 → 拉开车距）。 */
export const KART_SEATS = 6
export const KART_GRID_GAP_M = 2.1
export const KART_GRID_DELAY_S = 0.35
/** 第 slot 辆乘坐车停位（x 向西排，同一条维修道）。 */
export function kartSlotWait(slot: number): { x: number; z: number; yaw: number } {
  return { x: KART_WAIT.x - slot * KART_GRID_GAP_M, z: KART_WAIT.z, yaw: KART_WAIT.yaw }
}

/** 第 slot 辆乘坐车全程用时（含错时，不含倒数 / 等待）。 */
export function kartSlotDuration(slot: number): number {
  return rideRoute().tr.total + slot * KART_GRID_DELAY_S
}

/**
 * 第 slot 辆乘坐车在班次出发后 u 秒的位姿：同一路线，后车晚起步 slot × DELAY、弧长再退 slot × GAP，
 * 停位 / 收车位向西排开（路线开头是直道，往后延伸即维修道；进站弯已西移让出 6 个车位）。
 */
export function kartRidePoseSlot(u: number, slot: number, out: KartPose): number {
  if (slot <= 0) return kartRidePose(u, out)
  const r = rideRoute()
  const back = slot * KART_GRID_GAP_M
  const s = (u <= 0 ? 0 : sAtTime(r.tr, u - slot * KART_GRID_DELAY_S)) - back
  if (s <= 0) {
    out.x = KART_WAIT.x + s
    out.z = KART_WAIT.z
    out.yaw = KART_WAIT.yaw
    out.roll = 0
    return u <= 0 ? 0 : r.tr.speed[0]
  }
  poseAt(r.tr, s, out)
  const f = Math.min(r.tr.n - 1, s / r.tr.step)
  const a = Math.floor(f)
  const b = Math.min(r.tr.n - 1, a + 1)
  return r.tr.speed[a] + (r.tr.speed[b] - r.tr.speed[a]) * (f - a)
}

/** 乘坐车在出发后 u 秒（u < 0 = 还在候发位）的位姿；返回车速（m/s）。 */
export function kartRidePose(u: number, out: KartPose): number {
  const r = rideRoute()
  if (u <= 0) {
    out.x = KART_WAIT.x
    out.z = KART_WAIT.z
    out.yaw = KART_WAIT.yaw
    out.roll = 0
    return 0
  }
  const s = sAtTime(r.tr, u)
  poseAt(r.tr, s, out)
  const f = Math.min(r.tr.n - 1, s / r.tr.step)
  const a = Math.floor(f)
  const b = Math.min(r.tr.n - 1, a + 1)
  return r.tr.speed[a] + (r.tr.speed[b] - r.tr.speed[a]) * (f - a)
}

/** 乘坐车路线中心线（画维修道并线 / 进站弯用；只取维修道段）。 */
export function kartPitLanes(): { readonly out: readonly [number, number][]; readonly in: readonly [number, number][] } {
  const [o0, o1] = KART_PIT_OUT
  const [i0, i1] = KART_PIT_IN
  return { out: sCurve(o0, KART_PIT_Z, o1, KART_LANE_N, 12).concat([[o1, KART_LANE_N]]), in: sCurve(i0, KART_LANE_N, i1, KART_PIT_Z, 12).concat([[i1, KART_PIT_Z]]) }
}

// ── V2 大奖赛（rides/europe.kart/race.ts）用的纯几何：只新增、不改上面任何导出 ─────────────────

/** 中心线标架：位置、朝向（rotation.y）、平滑曲率；不带甩尾。 */
export interface KartFrame {
  x: number
  z: number
  psi: number
  k: number
}

/** 赛道 / 开放路线上弧长 s 处的中心线标架（闭环按圈取模，开放路线夹在两端）。 */
export function kartFrame(tr: KartTrack, s: number, out: KartFrame): KartFrame {
  const L = tr.closed ? tr.length : (tr.n - 1) * tr.step
  s = tr.closed ? ((s % L) + L) % L : Math.max(0, Math.min(L, s))
  const f = s / tr.step
  let a = Math.floor(f)
  let u = f - a
  if (!tr.closed && a >= tr.n - 1) {
    a = tr.n - 2
    u = 1
  }
  a %= tr.n
  const b = tr.closed ? (a + 1) % tr.n : a + 1
  out.x = tr.x[a] + (tr.x[b] - tr.x[a]) * u
  out.z = tr.z[a] + (tr.z[b] - tr.z[a]) * u
  out.psi = tr.heading[a] + wrapPi(tr.heading[b] - tr.heading[a]) * u
  out.k = tr.curv[a] + (tr.curv[b] - tr.curv[a]) * u
  return out
}

/** 第 i 辆绕圈车在 t 秒的主赛道弧长（与 kartPose 同一相位式，∈ [0, 圈长)）。 */
export function kartRacerS(i: number, t: number): number {
  const tr = kartTrack()
  const tau = t + PHASE0 + (i * tr.total) / KART_RACERS + JITTER_S * Math.sin(0.23 * t + 1.7 * i)
  return sAtTime(tr, tau)
}

/** 折线 → 开放路线（等弧长重采样 + 切向 + 平滑曲率；限速剖面按默认横向加速度，不用可忽略）。 */
export function kartPath(points: readonly (readonly [number, number])[]): KartTrack {
  return finish(points.map(p => [p[0], p[1]] as [number, number]), false)
}
