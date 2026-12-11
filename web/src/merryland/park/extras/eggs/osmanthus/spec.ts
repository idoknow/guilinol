/**
 * 进门桂花（L0 · 纯逻辑，可单测）：古树站位、阵风时间表、花毯积累、爆发槽分配、多人事件格式。
 *
 * 多人约定：表现人人看得到，奖励按人记（claims.ts）。
 * - 阵风按墙钟秒算（gustAt）：同一时刻所有客户端算出同一阵风，不用同步。
 * - 摇树是事件（OsmEvent：谁、哪棵、什么时候、种子）：本机摇 → 出箱；别人摇 → apply 同样渲染一遍，不发券。
 * - 爆发槽固定个数，满了顶掉最老的：十几个人同时摇，顶点数不变、帧时间不变。
 */
import { LUCKY_TREES, type LuckyTreeSpot } from '../../../flora/ambient-life.ts'

/** 门区三棵桂花古树（有树身 + 常落花雨 + 金粉 + 花毯）；其余奇遇树摇动时只借爆发槽。 */
export const OSM_GATE_IDS = ['gate-outer-east', 'gate-outer-west', 'gate-inner'] as const
export type OsmGateId = (typeof OSM_GATE_IDS)[number]

/** 古树缩放（1 = 高约 6.2 m、冠幅约 6 m）：门外两棵最大（冠幅约 8 m，压过普通行道树），门内一棵略小，不挡门楼。 */
export const OSM_TREE_SCALE: Readonly<Record<OsmGateId, number>> = {
  'gate-outer-east': 1.32,
  'gate-outer-west': 1.32,
  'gate-inner': 1.12,
}

/** 冠心高度 / 冠半径（缩放 1 时，米）：树身、花瓣、碰撞共用。 */
export const OSM_CROWN = { y: 3.9, rx: 2.9, ry: 2.1 } as const
/** 树池半径（米，缩放 1）：碰撞圆 + 花毯中心区。 */
export const OSM_POOL_R = 1.25
/** 摇树判定距离（米，到树心）：冠幅大，比旧 4.5 m 放宽到 5.2 m。 */
export const OSM_SHAKE_R = 5.2

/** 爆发调色：0 金桂 / 1 樱粉百花 / 2 茶花红 / 3 柳絮白绿。 */
export type OsmPalette = 0 | 1 | 2 | 3
const PALETTE_OF: Readonly<Record<string, OsmPalette>> = {
  'china-square': 1,
  'dream-blossom': 1,
  'mantuoluo-camellia': 2,
  'linghu-shore': 3,
}
export const paletteOf = (id: string): OsmPalette => PALETTE_OF[id] ?? 0

export const isGateTree = (id: string): id is OsmGateId => (OSM_GATE_IDS as readonly string[]).includes(id)
export const treeScale = (id: string): number => (isGateTree(id) ? OSM_TREE_SCALE[id] : 0.8)
export const luckyTree = (id: string): LuckyTreeSpot | undefined => LUCKY_TREES.find(t => t.id === id)

/** 离 (x, z) 最近、在摇树半径内的奇遇树（门区古树半径按缩放放大）。 */
export function nearestTree(x: number, z: number, trees: readonly LuckyTreeSpot[] = LUCKY_TREES): { tree: LuckyTreeSpot; dist: number } | null {
  let best: { tree: LuckyTreeSpot; dist: number } | null = null
  for (const t of trees) {
    const d = Math.hypot(t.x - x, t.z - z)
    const r = isGateTree(t.id) ? OSM_SHAKE_R * treeScale(t.id) : 4.5
    if (d <= r && (!best || d < best.dist)) best = { tree: t, dist: d }
  }
  return best
}

// ── 阵风 ──────────────────────────────────────────────────────────────

/** 一阵风：t0 / dur 为墙钟秒；dir 弧度（风往哪吹，园区局部 xz：x = cos，z = sin）；power 0..1；tree = 门区古树下标，-1 = 三棵一起。 */
export interface OsmGust {
  readonly idx: number
  readonly t0: number
  readonly dur: number
  readonly dir: number
  readonly power: number
  readonly tree: number
}

/** 阵风窗口：每 11 s 一个窗口，约 7 成窗口起风；主导风向从门外吹向门内（+x → −x 偏一点）。 */
export const GUST = { period: 11, chance: 0.72, durMin: 3.2, durMax: 4.8, dir: Math.PI * 0.94, spread: 0.55 } as const

/** 整数哈希 → [0, 1)。 */
export function hash01(n: number, salt = 0): number {
  let t = (Math.imul(n | 0, 0x9e3779b1) ^ Math.imul(salt | 0, 0x85ebca6b)) >>> 0
  t = Math.imul(t ^ (t >>> 16), 0x7feb352d) >>> 0
  t = Math.imul(t ^ (t >>> 15), 0x846ca68b) >>> 0
  return ((t ^ (t >>> 16)) >>> 0) / 4294967296
}

/** 第 idx 个窗口的阵风（没起风返回 null）。 */
export function gustOf(idx: number): OsmGust | null {
  if (hash01(idx, 1) > GUST.chance) return null
  const dur = GUST.durMin + hash01(idx, 2) * (GUST.durMax - GUST.durMin)
  // 起风点落在窗口前段，保证同一窗口内吹完（窗口长 11 s，风最长 4.8 s + 花瓣飘 6 s 也不跨两个窗口太多）
  const t0 = idx * GUST.period + hash01(idx, 3) * (GUST.period - GUST.durMax - 0.5)
  const dir = GUST.dir + (hash01(idx, 4) - 0.5) * 2 * GUST.spread
  const power = 0.55 + hash01(idx, 5) * 0.45
  const pick = hash01(idx, 6)
  const tree = pick < 0.34 ? -1 : Math.min(OSM_GATE_IDS.length - 1, Math.floor(((pick - 0.34) / 0.66) * OSM_GATE_IDS.length))
  return { idx, t0, dur, dir, power, tree }
}

/** 墙钟秒 sec 时最近开始的阵风（含正在吹的和刚吹完 7 s 内的）；没有返回 null。 */
export function gustAt(sec: number): OsmGust | null {
  const idx = Math.floor(sec / GUST.period)
  for (const i of [idx, idx - 1]) {
    const g = gustOf(i)
    if (g && sec >= g.t0 && sec < g.t0 + g.dur + 7) return g
  }
  return null
}

/** 阵风包络 0..1：前 30 % 起、后段落（平滑）。 */
export function gustEnvelope(g: OsmGust | null, sec: number): number {
  if (!g) return 0
  const k = (sec - g.t0) / g.dur
  if (k <= 0 || k >= 1) return 0
  const rise = Math.min(1, k / 0.3)
  const fall = Math.min(1, (1 - k) / 0.45)
  const s = Math.min(rise, fall)
  return s * s * (3 - 2 * s) * g.power
}

// ── 花毯 ──────────────────────────────────────────────────────────────

/** 花毯：进门时有一层底（0.42），人在门区每分钟积一点，摇一次厚一截，起风也添一点；离园重置。 */
export const CARPET = { base: 0.55, perMin: 0.09, shake: 0.12, gust: 0.015, max: 1 } as const

/** 推进花毯厚度：near = 玩家在门区（花瓣真在落）；返回新厚度。 */
export function carpetStep(fill: number, dtS: number, near: boolean): number {
  if (!near || !(dtS > 0)) return fill
  return Math.min(CARPET.max, fill + (CARPET.perMin / 60) * dtS)
}

export const carpetBump = (fill: number, amount: number): number => Math.min(CARPET.max, fill + amount)

// ── 摇后花雨 ──────────────────────────────────────────────────────────

/**
 * 平时与摇后的反差：不摇只落 idle 这一成（常落）、gust 这一成（阵风团）、dust 这一成（金粉）；
 * 摇一下整棵树 rise 秒内涨满，满雨保持到 E（摇时 + rise + hold），再 fall 秒退回平时。
 * 花瓣按「本轮出发时刻」的雨量决定这轮落不落，所以涨雨是从冠里一片片出发，退雨是落完不补，不会半空闪现 / 消失。
 */
export const OSM_RAIN = { idle: 0.2, gust: 0.45, dust: 0.5, rise: 0.2, hold: 3.5, fall: 5 } as const

/** t 时刻的雨量 0..1；T = 起雨时刻，E = 满雨结束时刻。 */
export function rainLevel(t: number, T: number, E: number): number {
  if (t < T) return 0
  if (t < T + OSM_RAIN.rise) return (t - T) / OSM_RAIN.rise
  if (t < E) return 1
  const k = Math.min(1, (t - E) / OSM_RAIN.fall)
  return 1 - k * k * (3 - 2 * k)
}

/** 摇一下：还在下雨就只把满雨延长（起雨时刻不动，已出发的花瓣不受影响）；雨停了重新起雨。 */
export function rainShake(T: number, E: number, now: number): [number, number] {
  if (now < E + OSM_RAIN.fall) return [T, Math.max(E, now + OSM_RAIN.hold)]
  return [now, now + OSM_RAIN.rise + OSM_RAIN.hold]
}

// ── 爆发槽 ────────────────────────────────────────────────────────────

/** 爆发槽数：桌面 12、手机 8（每槽顶点固定，满了顶最老的）。 */
export const OSM_BURST_SLOTS = { desktop: 12, mobile: 8 } as const
/** 一次爆发持续（秒）：花瓣爆开、打旋、落地、淡出。 */
export const OSM_BURST_LIFE = 7.5

/** 选槽：先找空槽（从没用过或已播完），都在播就顶掉开始最早的。 */
export function pickSlot(starts: ArrayLike<number>, now: number, life = OSM_BURST_LIFE): number {
  let oldest = 0
  for (let i = 0; i < starts.length; i++) {
    const s = starts[i]!
    if (!(s > -1e8) || now - s >= life) return i
    if (s < starts[oldest]!) oldest = i
  }
  return oldest
}

// ── 多人事件 ──────────────────────────────────────────────────────────

/** 摇树事件（可同步数据）：谁、哪棵、墙钟毫秒、种子（花瓣散布按种子算，各端一致）。 */
export interface OsmEvent {
  readonly kind: 'shake'
  readonly tree: string
  readonly by: string
  readonly at: number
  readonly seed: number
}

export function isOsmEvent(v: unknown): v is OsmEvent {
  if (!v || typeof v !== 'object') return false
  const e = v as Record<string, unknown>
  return (
    e.kind === 'shake' &&
    typeof e.tree === 'string' &&
    !!luckyTree(e.tree) &&
    typeof e.by === 'string' &&
    e.by.length > 0 &&
    e.by.length <= 64 &&
    typeof e.at === 'number' &&
    Number.isFinite(e.at) &&
    typeof e.seed === 'number' &&
    Number.isFinite(e.seed)
  )
}
