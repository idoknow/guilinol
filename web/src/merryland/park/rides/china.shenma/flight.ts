/**
 * 神马影院 `china.shenma` 2.0 剧作五幕时间轴 + 御风穿云小游戏（L0 · 零 THREE / DOM，Node 单测）。
 *
 * - 五幕：0–9.5 序幕 / 9.5–15.5 烟雨漓江 / 15.5–21.5 天马破壁 / 21.5–29.6 九霄穿云 / 29.6–40 万灯满堂彩；
 *   portalPulse 只在 14.2–16.0 s 破壁瞬间平滑脉冲 0→1→0，喂银幕着色器。
 * - 御风穿云：8 个固定种子祥云光环（10.6–28.8 s），玩家方向键控神马归一化位置，越过 ring.t 判距：
 *   ≤ RING_HIT_R 穿过、≤ 55% 完美。不按键时慢速自动巡航（靠拢一点但不保证全中），主动操控才能吃满完美。
 */

export type ActId = 0 | 1 | 2 | 3 | 4

export interface ActInfo {
  id: ActId
  name: string
  t0: number
  t1: number
  /** 幕内进度 0..1。 */
  u: number
  intensity: number
  portalPulse: number
}

export const RIDE_END_S = 40
const PORTAL_T0 = 14.2
const PORTAL_T1 = 16.0

const ACT_DEFS: readonly { id: ActId; name: string; t0: number; t1: number; intensity: number }[] = [
  { id: 0, name: '序幕·卷轴初启', t0: 0, t1: 9.5, intensity: 0.25 },
  { id: 1, name: '一幕·烟雨漓江', t0: 9.5, t1: 15.5, intensity: 0.45 },
  { id: 2, name: '二幕·天马破壁', t0: 15.5, t1: 21.5, intensity: 0.85 },
  { id: 3, name: '三幕·九霄穿云', t0: 21.5, t1: 29.6, intensity: 1 },
  { id: 4, name: '终幕·万灯满堂彩', t0: 29.6, t1: RIDE_END_S, intensity: 0.65 },
]

const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v))
const clamp01 = (v: number): number => clamp(v, 0, 1)
const finite = (v: number): number => (Number.isFinite(v) ? v : 0)

/** rideT 秒所在的幕（越界钉在首 / 尾幕，NaN 当 0）。 */
export function actAt(rideT: number): ActInfo {
  const t = clamp(finite(rideT), 0, RIDE_END_S)
  let def = ACT_DEFS[ACT_DEFS.length - 1]!
  for (const a of ACT_DEFS) {
    if (t < a.t1) {
      def = a
      break
    }
  }
  const u = clamp01((t - def.t0) / (def.t1 - def.t0))
  let portalPulse = 0
  if (t > PORTAL_T0 && t < PORTAL_T1) {
    const s = Math.sin((Math.PI * (t - PORTAL_T0)) / (PORTAL_T1 - PORTAL_T0))
    portalPulse = s * s
  }
  return { id: def.id, name: def.name, t0: def.t0, t1: def.t1, u, intensity: def.intensity, portalPulse }
}

export const RING_COUNT = 8
export const RING_T0 = 10.6
export const RING_T1 = 28.8
export const RING_HIT_R = 0.42
export const RING_PERFECT_K = 0.55
export const WIND_SEED = 0x5e243
/** 下一环提前多久开始给 activeRing（HUD 瞄准提示）。 */
const RING_LEAD_S = 2.6
/** 银幕着色器一眼看多远（够罩 3 个环）。 */
const VIEW_LEAD_S = 7.5
/** 主动操控满键速度（归一化 / 秒）。 */
const MOVE_X = 1.7
const MOVE_Y = 1.2
/** 自动巡航：向下一环慢速靠拢，封顶 0.14/s，故意追不满。 */
const AUTO_GAIN = 0.6
const AUTO_MAX = 0.14

export interface WindRing {
  index: number
  t: number
  x: number
  y: number
  radius: number
}

function mulberry(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** 固定种子光环表：t 在 [T0, T1] 均分，x ∈ [-0.68, 0.68]、y ∈ [-0.35, 0.42]。 */
export function makeRings(seed = WIND_SEED, n = RING_COUNT): WindRing[] {
  const r = mulberry(seed)
  const out: WindRing[] = []
  for (let i = 0; i < n; i++) {
    const t = n <= 1 ? RING_T0 : RING_T0 + ((RING_T1 - RING_T0) * i) / (n - 1)
    out.push({
      index: i,
      t: Math.round(t * 1000) / 1000,
      x: Math.round((-0.68 + 1.36 * r()) * 1000) / 1000,
      y: Math.round((-0.35 + 0.77 * r()) * 1000) / 1000,
      radius: 0.5,
    })
  }
  return out
}

export const WIND_RINGS: readonly WindRing[] = makeRings()

/** 方向键可操控窗口（含破壁前后一点余量）。 */
export function isSteerWindow(rideT: number): boolean {
  return rideT >= 9.5 && rideT <= 30.2
}

export interface RingView {
  index: number
  x: number
  y: number
  /** 迎面深度进度 0（远）..1（贴脸）。 */
  progress: number
}

/** 银幕着色器用：最多 3 个即将迎面飞来的光环（纯函数，只看时刻）。 */
export function activeRingsView(rideT: number): RingView[] {
  const t = finite(rideT)
  const out: RingView[] = []
  for (const r of WIND_RINGS) {
    if (r.t < t) continue
    out.push({ index: r.index, x: r.x, y: r.y, progress: clamp01(1 - (r.t - t) / VIEW_LEAD_S) })
    if (out.length >= 3) break
  }
  return out
}

export interface WindStepResult {
  /** 本步新穿过的环下标。 */
  passed: number[]
  /** 本步新完美穿环的下标。 */
  perfect: number[]
  activeRing: RingView | null
}

/** 一场御风穿云：step 由主循环 fixedUpdate 喂（dt 秒、rideT 秒、方向输入 ax/ay ∈ [-1,1]）。 */
export class WindFlight {
  steerX = 0
  steerY = 0
  /** 压弯倾角（弧度，左压为负）。 */
  roll = 0
  hits = 0
  perfects = 0
  readonly rings: readonly WindRing[]
  private resolved: boolean[]
  private vx = 0
  private vy = 0

  constructor(rings: readonly WindRing[] = WIND_RINGS) {
    this.rings = rings
    this.resolved = rings.map(() => false)
  }

  get resolvedCount(): number {
    return this.resolved.filter(Boolean).length
  }

  get done(): boolean {
    return this.resolvedCount >= this.rings.length
  }

  private nextRing(t: number): WindRing | null {
    for (let i = 0; i < this.rings.length; i++) {
      if (!this.resolved[i] && this.rings[i]!.t > t) return this.rings[i]!
    }
    return null
  }

  step(dt: number, rideT: number, ax: number, ay: number): WindStepResult {
    const d = Number.isFinite(dt) && dt > 0 ? Math.min(dt, 0.1) : 0
    const t = finite(rideT)
    const ix = clamp(finite(ax), -1, 1)
    const iy = clamp(finite(ay), -1, 1)
    if (d > 0) {
      const manual = ix !== 0 || iy !== 0
      let tx: number
      let ty: number
      if (manual) {
        tx = ix * MOVE_X
        ty = iy * MOVE_Y
      } else {
        const next = this.nextRing(t)
        tx = clamp(((next ? next.x : 0) - this.steerX) * AUTO_GAIN, -AUTO_MAX, AUTO_MAX)
        ty = clamp(((next ? next.y : 0) - this.steerY) * AUTO_GAIN, -AUTO_MAX, AUTO_MAX)
      }
      const k = 1 - Math.exp(-d * (manual ? 14 : 4))
      this.vx += (tx - this.vx) * k
      this.vy += (ty - this.vy) * k
      this.steerX = clamp(this.steerX + this.vx * d, -1, 1)
      this.steerY = clamp(this.steerY + this.vy * d, -0.7, 0.7)
      const rollTarget = clamp(-this.vx * 0.45, -0.6, 0.6)
      this.roll += (rollTarget - this.roll) * (1 - Math.exp(-d * 8))
    }
    const passed: number[] = []
    const perfect: number[] = []
    for (let i = 0; i < this.rings.length; i++) {
      const r = this.rings[i]!
      if (this.resolved[i] || t < r.t) continue
      this.resolved[i] = true
      const dist = Math.hypot(this.steerX - r.x, this.steerY - r.y)
      if (dist <= RING_HIT_R) {
        passed.push(i)
        this.hits++
        if (dist <= RING_HIT_R * RING_PERFECT_K) {
          perfect.push(i)
          this.perfects++
        }
      }
    }
    const next = this.nextRing(t)
    const activeRing =
      next && next.t - t <= RING_LEAD_S
        ? { index: next.index, x: next.x, y: next.y, progress: clamp01(1 - (next.t - t) / RING_LEAD_S) }
        : null
    return { passed, perfect, activeRing }
  }
}