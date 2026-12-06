/**
 * 梦幻旅程 V2 暗乘五幕（纯逻辑，无 three，单测直跑）：幕区划分 / 幕灯亮度 / 宝箱开合。
 *
 * - 幕区：按车道走向切整圈轨道（占地局部，车道 A z 2.4 西行 / B 0 东行 / C −2.4 西行 / D −4.6 东行，东侧回站）：
 *   ① 荧光矿洞 = A 道 + 西 U 弯（停站、发车、回站都在这）；② 奇幻峡谷 = B 道西半；③ 星河漩涡 = B 道东半 + 东 U 弯；
 *   ④ 蒸汽火车 = C 道 + 西 U 弯（迎面火车头）；⑤ 黄金归途 = D 道 + 东侧回站弯。每幕起点是轨道上一点，弧长现算，首尾相接 = 覆盖整圈、不重叠。
 * - 幕灯：参考点（本机乘客那节车厢的弧长；不坐 = null）→ 各幕目标亮度：进幕前 ACT_PRE_M 米开始渐亮、出幕后 ACT_POST_M 米内渐暗（smoothstep），
 *   当前幕 1、别的幕暗乘基底 ACT_BASE；不坐本项目 = 整馆待机 ACT_STANDBY。显示值再按时间限速（满幅 ≥ ACT_FADE_S 秒），不闪、不一帧跳。
 * - 宝箱：参考点进入 [宝箱 − LID_OPEN_M, 宝箱 + LID_AFTER_M]（弧长）→ 开，盖子进度按 LID_S 秒线性走，角度 = 缓出；离开窗 → 同速合上。
 */

export type XZ = readonly [number, number]

export interface ActDef {
  readonly id: 'mine' | 'canyon' | 'stars' | 'train' | 'gold'
  readonly name: string
  /** 主色（幕灯满亮色）。 */
  readonly color: number
  /** 本幕起点（轨道上的点，占地局部 x, z）；本幕 = 起点 → 下一幕起点。 */
  readonly from: XZ
}

/** 五幕（按乘坐先后）。色取报告：#00D2D3 荧光青、#FF6B35 炽橙、暖金 #FFB84D；星河冷紫蓝、火车大灯暖白。 */
export const ACTS: readonly ActDef[] = [
  { id: 'mine', name: '荧光矿洞', color: 0x00d2d3, from: [10.4, 2.4] },
  { id: 'canyon', name: '奇幻峡谷', color: 0xff6b35, from: [-10, 0] },
  { id: 'stars', name: '星河漩涡', color: 0x8f9cff, from: [1.0, 0] },
  { id: 'train', name: '蒸汽火车', color: 0xffe2a8, from: [8.2, -2.4] },
  { id: 'gold', name: '黄金归途', color: 0xffb84d, from: [-10, -4.6] },
]

/** 进幕前多少米开始渐亮 / 出幕后多少米内渐暗。 */
export const ACT_PRE_M = 4
export const ACT_POST_M = 3
/** 乘坐时非当前幕的暗乘基底 / 没人坐时整馆待机亮度。 */
export const ACT_BASE = 0.2
export const ACT_STANDBY = 0.45
/** 显示亮度满幅变化最短秒数（限速：每秒最多变 1 / ACT_FADE_S）。 */
export const ACT_FADE_S = 0.7

/** 宝箱（占地局部，坐 C / D 之间低岩墙顶的石台上 y 1.12，箱口朝西南迎着 D 道来车）与它在 D 道上的过点。 */
export const CHEST = { at: [8.0, 1.12, -3.5] as const, pass: [8.0, -4.6] as XZ, ry: -2.0 }
/** 箱体（宽 × 高 × 深，米）：铰轴在箱顶后沿。 */
export const CHEST_BOX = { w: 0.9, h: 0.45, d: 0.55 } as const
export const LID_OPEN_M = 6
export const LID_AFTER_M = 3
/** 开 / 合一次的秒数（0.8–1.2）。 */
export const LID_S = 1.0
/** 全开角（弧度，绕后沿铰轴往后掀）。 */
export const LID_MAX = 1.85

const mod = (x: number, m: number) => ((x % m) + m) % m
const smooth = (x: number) => (x <= 0 ? 0 : x >= 1 ? 1 : x * x * (3 - 2 * x))

/** 闭合折线（pts 末点 = 首点，acc 累计弧长）上离 (x, z) 最近点的弧长（同 stamp.ts arcOf，免交叉依赖）。 */
export function arcNear(pts: readonly { x: number; z: number }[], acc: readonly number[], x: number, z: number): number {
  let best = Infinity
  let s = 0
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1]
    const b = pts[i]
    const dx = b.x - a.x
    const dz = b.z - a.z
    const l2 = dx * dx + dz * dz
    const u = l2 > 1e-12 ? Math.max(0, Math.min(1, ((x - a.x) * dx + (z - a.z) * dz) / l2)) : 0
    const d = Math.hypot(a.x + dx * u - x, a.z + dz * u - z)
    if (d < best - 1e-9) {
      best = d
      s = acc[i - 1] + (acc[i] - acc[i - 1]) * u
    }
  }
  return s
}

export interface ActRanges {
  readonly L: number
  /** 各幕起点弧长 [0, L)。 */
  readonly a: readonly number[]
  /** 各幕长度（首尾相接，和 = L）。 */
  readonly len: readonly number[]
}

export function actRanges(pts: readonly { x: number; z: number }[], acc: readonly number[]): ActRanges {
  const L = acc[acc.length - 1]
  const a = ACTS.map(d => mod(arcNear(pts, acc, d.from[0], d.from[1]), L))
  const len = a.map((s, i) => mod(a[(i + 1) % a.length] - s, L))
  return { L, a, len }
}

/** 弧长 s 落在哪一幕。 */
export function actAt(s: number, R: ActRanges): number {
  for (let i = 0; i < R.a.length; i++) if (mod(s - R.a[i], R.L) < R.len[i]) return i
  return 0
}

/** 参考点弧长 → 各幕目标亮度（0–1，空间渐变，连续）。 */
export function actTargets(s: number, R: ActRanges, out: Float32Array = new Float32Array(ACTS.length)): Float32Array {
  for (let i = 0; i < R.a.length; i++) {
    const u = mod(s - R.a[i], R.L)
    if (u < R.len[i]) {
      out[i] = 1
      continue
    }
    const after = u - R.len[i]
    const before = R.L - u
    out[i] = Math.max(smooth(1 - before / ACT_PRE_M), smooth(1 - after / ACT_POST_M))
  }
  return out
}

/** 显示值弹簧角频率（临界阻尼：任意幅度的阶跃都要 ≈ 0.95 s 才到 99%，起落都是 S 形）。 */
const ACT_OMEGA = 7

/**
 * 幕灯显示亮度（逐帧）：目标 = 乘坐时 基底 + 空间渐变，不坐 = 待机；
 * 显示值走临界阻尼弹簧（S 形、无过冲）并限速（每秒最多变 1 / ACT_FADE_S），≤ 1/60 s 分步积分。
 */
export class ActLights {
  readonly level = new Float32Array(ACTS.length).fill(ACT_STANDBY)
  private readonly vel = new Float32Array(ACTS.length)
  private readonly tgt = new Float32Array(ACTS.length)
  /** ref = 参考点弧长（null = 没人坐，整馆待机）。返回是否有变化。 */
  step(dt: number, ref: number | null, R: ActRanges): boolean {
    if (!(dt > 0) || !Number.isFinite(dt)) return false
    if (ref === null) this.tgt.fill(ACT_STANDBY)
    else {
      actTargets(ref, R, this.tgt)
      for (let i = 0; i < this.tgt.length; i++) this.tgt[i] = ACT_BASE + (1 - ACT_BASE) * this.tgt[i]
    }
    const total = Math.min(1, dt)
    const n = Math.max(1, Math.ceil(total * 60 - 1e-6))
    const h = total / n
    const vMax = 1 / ACT_FADE_S
    const w = ACT_OMEGA
    let moved = false
    for (let i = 0; i < this.level.length; i++) {
      let x = this.level[i]
      let v = this.vel[i]
      const g = this.tgt[i]
      if (Math.abs(g - x) < 1e-4 && Math.abs(v) < 1e-4) {
        this.level[i] = g
        this.vel[i] = 0
        continue
      }
      for (let k = 0; k < n; k++) {
        v += (w * w * (g - x) - 2 * w * v) * h
        v = Math.max(-vMax, Math.min(vMax, v))
        x += v * h
        if (x < ACT_BASE || x > 1) {
          x = Math.max(ACT_BASE, Math.min(1, x))
          v = 0
        }
      }
      this.level[i] = x
      this.vel[i] = v
      moved = true
    }
    return moved
  }
  /** 回待机（插件 reset）。 */
  reset(): void {
    this.level.fill(ACT_STANDBY)
    this.vel.fill(0)
  }
}

/** 宝箱盖：p 0…1 线性（LID_S 秒走满），角度 = LID_MAX × 缓出（1 − (1 − p)³）。 */
export class ChestLid {
  p = 0
  /** ref = 参考点弧长（null = 合上）；chestS = 宝箱过点弧长。 */
  step(dt: number, ref: number | null, chestS: number, L: number): boolean {
    if (!(dt > 0) || !Number.isFinite(dt)) return false
    const open = ref !== null && lidWants(ref, chestS, L)
    const p0 = this.p
    const k = dt / LID_S
    this.p = open ? Math.min(1, this.p + k) : Math.max(0, this.p - k)
    return this.p !== p0
  }
  get angle(): number {
    return lidAngle(this.p)
  }
}

export const lidAngle = (p: number) => LID_MAX * (1 - (1 - Math.max(0, Math.min(1, p))) ** 3)

/** 参考点在不在开箱窗里（弧长差折到 (−L/2, L/2]）。 */
export function lidWants(ref: number, chestS: number, L: number): boolean {
  let d = mod(ref - chestS, L)
  if (d > L / 2) d -= L
  return d >= -LID_OPEN_M && d <= LID_AFTER_M
}
