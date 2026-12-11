// 第四幕「悬浮穿环」纯逻辑（无 three）：助手飘到魔术桌上方，一只铜环套在她腰间上下游走、越走越快，
// 观众按住（空格 / F / 触屏「升」）让她往上飘、松开往下落，把她的腰一直留在环里。环里时间 ≥ 65% 算成。
// 物理按固定步长 1/60 s 积分（与帧率无关）；环的走法同一 seed 处处相同。
// 时钟 t = 本幕本地时间（0 = 本幕起点）。
import { clamp01, helperHome, lerp, rng, smooth, stageTop, table } from './stage.ts'

/** 段落：走到桌后 → 飘起到桌心上方 → 套环预备 → 玩 → 收环 → 落到桌面站好（下一幕大变活人就在桌上变）。 */
export const FLOAT = { walk: 1.2, rise: 0.9, ready: 0.8, play: 8, result: 0.8, land: 0.9 } as const
export const riseFrom = FLOAT.walk
export const readyFrom = riseFrom + FLOAT.rise
export const playFrom = readyFrom + FLOAT.ready
export const playTo = playFrom + FLOAT.play
export const landFrom = playTo + FLOAT.result
export const floatSeconds = landFrom + FLOAT.land

/** 可飘高度区间（米，脚离「悬浮基准面」）与起始高度。 */
export const H_MIN = 0
export const H_MAX = 0.9
export const H0 = 0.45
/** 按住升 / 松开落的目标速度（m/s）与加速度（m/s²）。 */
export const RISE_MPS = 1.0
export const ACCEL = 6
/** 腰在环心上下这么多以内算「在环里」（米）。 */
export const TOLERANCE = 0.15
/** 环里时间占比达到它算成。 */
export const PASS = 0.65
export const STEP = 1 / 60

/** 悬浮基准：桌后台面上方 0.1 m（h = 0 时脚底在此）；腰在脚上 0.95 m。环在桌后升起，前排正中也整幅看得见。 */
export const floatBase = { x: table.x, z: table.z - 0.7, y: stageTop + 0.1 }
export const WAIST = 0.95
/** 桌后起飘点（桌右半边后面，魔术师这时站在桌左后）。 */
export const behind = { x: table.x + 0.95, z: table.z - 0.9 }

export interface FloatPlan {
  readonly seed: number
  /** 主波方向（±1）、副波方向（±1）、副波频率（Hz）。 */
  readonly dir: number
  readonly dir2: number
  readonly f2: number
}
export function createFloatPlan(seed: number): FloatPlan {
  const s = Math.floor(Number.isFinite(seed) ? seed : 0) >>> 0
  const next = rng(s ^ 0xc2b2ae35)
  return { seed: s, dir: next() < 0.5 ? 1 : -1, dir2: next() < 0.5 ? 1 : -1, f2: 0.8 + next() * 0.25 }
}

const A1 = 0.24
const A2 = 0.05
const F0 = 0.28
const F1 = 0.55

/** 玩的第 τ 秒（0..FLOAT.play）环心高度（同 h 口径）：起点 = H0，主波频率从 0.28 Hz 线性涨到 0.55 Hz。 */
export function hoopH(plan: FloatPlan, tau: number): number {
  const T = FLOAT.play
  const u = Math.max(0, Math.min(T, tau))
  const phase = 2 * Math.PI * (F0 * u + ((F1 - F0) * u * u) / (2 * T))
  return H0 + plan.dir * A1 * Math.sin(phase) + plan.dir2 * A2 * Math.sin(2 * Math.PI * plan.f2 * u)
}

/** 本机玩家这一幕的状态：高度、速度、环里 / 总步数、固定步长余量、结算。 */
export interface FloatState {
  h: number
  v: number
  inside: number
  total: number
  acc: number
  hit: boolean
  settled: boolean
  /** 本幕已推进到的本地时刻。 */
  t: number
}
export function createFloatState(): FloatState {
  return { h: H0, v: 0, inside: 0, total: 0, acc: 0, hit: false, settled: false, t: 0 }
}

/** 一步：按住目标速度 +RISE、松开 -RISE，加速度限幅；碰上下限停住。 */
function substep(s: FloatState, hold: boolean) {
  const target = hold ? RISE_MPS : -RISE_MPS
  const dv = Math.max(-ACCEL * STEP, Math.min(ACCEL * STEP, target - s.v))
  s.v += dv
  s.h += s.v * STEP
  if (s.h <= H_MIN) {
    s.h = H_MIN
    if (s.v < 0) s.v = 0
  } else if (s.h >= H_MAX) {
    s.h = H_MAX
    if (s.v > 0) s.v = 0
  }
}

/** 推进到本地时刻 t（按住 = hold）。只在玩的窗口里积分、计分；窗口外高度归 H0。 */
export function stepFloat(s: FloatState, plan: FloatPlan, t: number, hold: boolean): void {
  if (t < playFrom) {
    s.h = H0
    s.v = 0
    s.t = t
    s.acc = 0
    return
  }
  s.acc += Math.min(t, playTo) - Math.max(s.t, playFrom)
  s.t = t
  while (s.acc >= STEP - 1e-9 && s.total < Math.round(FLOAT.play / STEP)) {
    s.acc -= STEP
    substep(s, hold)
    const tau = (s.total + 1) * STEP
    if (Math.abs(s.h - hoopH(plan, tau)) <= TOLERANCE) s.inside++
    s.total++
  }
  if (s.acc < 0) s.acc = 0
}

/** 环里占比（0..1）。 */
export function insideRatio(s: FloatState): number {
  return s.inside / Math.round(FLOAT.play / STEP)
}

export interface FloatSettled {
  readonly hit: boolean
  readonly ratio: number
}
/** 玩的窗口结束时结一次。 */
export function settleFloat(s: FloatState, t: number): FloatSettled | null {
  if (s.settled || t < playTo) return null
  s.settled = true
  const ratio = insideRatio(s)
  s.hit = ratio >= PASS
  return { hit: s.hit, ratio }
}

/** 助手位姿：脚底位置、朝向、walk 走路摆腿 0..1、arms 双臂上举 0..1。 */
export interface FloaterPose {
  x: number
  y: number
  z: number
  yaw: number
  walk: number
  arms: number
}

/** 本幕助手：候场位 → 桌右后 → 飘到桌后正中（高度 = 玩家控制的 h）→ 先升过桌面、再滑到桌面正中站好（接大变活人）。 */
export function floaterPose(s: FloatState, plan: FloatPlan, t: number, out: FloaterPose): FloaterPose {
  out.walk = 0
  out.arms = 0
  out.yaw = 0
  if (t < riseFrom) {
    const k = smooth(t / FLOAT.walk)
    out.x = lerp(helperHome.x, behind.x, k)
    out.z = lerp(helperHome.z, behind.z, k)
    out.y = stageTop
    out.walk = k < 1 ? 1 : 0
    out.yaw = Math.atan2(behind.x - helperHome.x, behind.z - helperHome.z) * (1 - smooth((t - FLOAT.walk + 0.3) / 0.3))
    return out
  }
  const top = floatBase.y
  if (t < readyFrom) {
    const k = smooth((t - riseFrom) / FLOAT.rise)
    out.x = lerp(behind.x, floatBase.x, k)
    out.z = lerp(behind.z, floatBase.z, k)
    out.y = lerp(stageTop, top + H0, k) + 0.12 * Math.sin(Math.PI * k)
    out.arms = 0.6 * k
    return out
  }
  if (t < landFrom) {
    const h = t < playFrom ? H0 : s.h
    out.x = floatBase.x
    out.z = floatBase.z
    out.y = top + h + 0.015 * Math.sin(t * 3.1)
    out.arms = 0.6 + 0.15 * Math.sin(t * 1.7)
    return out
  }
  // 先升到桌面上 0.3 m，再往前滑落到桌面正中（脚不穿桌沿）
  const u = clamp01((t - landFrom) / FLOAT.land)
  const up = smooth(u / 0.45)
  const k = smooth((u - 0.35) / 0.65)
  out.x = lerp(floatBase.x, table.x, k)
  out.z = lerp(floatBase.z, table.z, k)
  out.y = lerp(lerp(top + s.h, table.top + 0.3, up), table.top, k)
  out.arms = 0.6 * (1 - k)
  return out
}

/** 铜环：环心（腰高）与是否露出；ready 段从头顶落下套住，result 段升空收走。 */
export interface HoopPose {
  x: number
  y: number
  z: number
  /** 0..1 缩放（0 = 不画）。 */
  scale: number
  /** 腰在环里（给环亮色）。 */
  inside: boolean
}
export function hoopPose(s: FloatState, plan: FloatPlan, t: number, out: HoopPose): HoopPose {
  out.x = floatBase.x
  out.z = floatBase.z
  out.inside = false
  const base = floatBase.y + WAIST
  if (t < readyFrom || t >= landFrom) {
    out.y = base + H0
    out.scale = 0
    return out
  }
  if (t < playFrom) {
    const k = smooth((t - readyFrom) / FLOAT.ready)
    out.y = base + H0 + (1 - k) * 1.2
    out.scale = k
    out.inside = k > 0.9
    return out
  }
  if (t < playTo) {
    const hh = hoopH(plan, t - playFrom)
    out.y = base + hh
    out.scale = 1
    out.inside = Math.abs(s.h - hh) <= TOLERANCE
    return out
  }
  const k = smooth((t - playTo) / FLOAT.result)
  out.y = base + hoopH(plan, FLOAT.play) + k * 1.6
  out.scale = 1 - clamp01((k - 0.6) / 0.4)
  return out
}
