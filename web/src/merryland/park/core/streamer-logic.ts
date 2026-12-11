/**
 * 流式加载器纯逻辑模块（L0，零 THREE / DOM 依赖）：
 * 作业优先级、近圈 LRU 淘汰、互补 4×4 Bayer dither 阈值与 GLSL 片段注入、?verify 解析与预算汇总。
 */
import type { BudgetCell, BudgetLayer, LodRing, MldTier, Residency, TierBudget } from './types.ts'
import type { XZ } from '../survey.ts'
import { BUDGET_LAYERS } from './budget.ts'

// ── 常量 ────────────────────────────────────────────────────────────────

/** 预算层顺序：唯一定义在 ./budget.ts，这里转出保持旧导入路径可用。 */
export { BUDGET_LAYERS }

/** 每帧分帧构建时间预算（毫秒）。 */
export const DEFAULT_FRAME_BUDGET_MS: Readonly<Record<MldTier, number>> = {
  desktop: 4,
  mobile: 3,
}

/** 近圈件 LRU 缓存上限（中圈全缓存、远圈常驻）。 */
export const NEAR_LRU_CAPACITY: Readonly<Record<MldTier, number>> = {
  desktop: 8,
  mobile: 4,
}

/** 圈权重：近圈最高、中圈次之、远圈兜底。 */
export const RING_PRIORITY_WEIGHT: Readonly<Record<LodRing, number>> = {
  near: 4,
  mid: 2,
  far: 1,
}

/** 预取近圈作业（near + 25 m 隐藏待命）相对正式近圈的优先级缩放。 */
export const PREFETCH_PRIORITY_SCALE = 0.75

/** 距离分母下限（米），防止簇内 dist = 0 除零。 */
export const MIN_PRIORITY_DIST_M = 1

/** 同一种淡入材质复用 WebGLProgram 的固定 cache key 后缀。 */
export const DITHER_PROGRAM_CACHE_TAG = 'mld-bayer4-dither-v1'

/** 标准 4×4 Bayer 矩阵（行主序，值域 0..15）。 */
export const BAYER_4X4: readonly number[] = [
  0, 8, 2, 10,
  12, 4, 14, 6,
  3, 11, 1, 9,
  15, 7, 13, 5,
]

const RING_SORT_ORDER: Readonly<Record<LodRing, number>> = {
  near: 0,
  mid: 1,
  far: 2,
}

// ── 确定性伪随机（独立实现，零外部运行时依赖） ───────────────────────────

export function seeded(seed: number): () => number {
  let s = seed >>> 0
  return () => {
    s = (s + 0x6d2b79f5) >>> 0
    let t = s
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

export function clamp01(v: number): number {
  if (!(v > 0)) return 0
  if (v >= 1) return 1
  return v
}

// ── 作业优先级（圈权重 × 1/距离 × 视线前方×2） ──────────────────────────

export interface JobPriorityInput {
  readonly ring: LodRing
  /** 玩家到簇外接圆的距离（米，>= 0）。 */
  readonly dist: number
  /** 簇中心坐标 [x, z]。 */
  readonly center: XZ
  /** 相机水平位置与朝向（同园区约定：yaw=0 望向 -z，前向 = (-sin(yaw), -cos(yaw))）。 */
  readonly camX: number
  readonly camZ: number
  readonly yaw: number
  /** 是否为近圈 + 25 m 预取作业。 */
  readonly prefetch?: boolean
}

export interface PrioritizedJobKey {
  readonly key: string
  readonly ring: LodRing
  readonly priority: number
}

/** 计算目标相对相机水平前向的余弦值 [-1, 1]；与相机重合时视为正前方（1）。 */
export function forwardCos(camX: number, camZ: number, yaw: number, targetX: number, targetZ: number): number {
  const dx = targetX - camX
  const dz = targetZ - camZ
  const len = Math.hypot(dx, dz)
  if (len <= 1e-6) return 1
  const fwdX = -Math.sin(yaw)
  const fwdZ = -Math.cos(yaw)
  const dot = (dx * fwdX + dz * fwdZ) / len
  if (dot > 1) return 1
  if (dot < -1) return -1
  return dot
}

/** 目标是否位于相机视线前方（默认前半球 cos > 0）。 */
export function isInFront(
  camX: number,
  camZ: number,
  yaw: number,
  targetX: number,
  targetZ: number,
  cosThreshold = 0,
): boolean {
  return forwardCos(camX, camZ, yaw, targetX, targetZ) > cosThreshold
}

/** 优先级 = 圈权重 × (预取系数) × (1 / max(1, 距离)) × (视线前方 ? 2 : 1)。 */
export function computeJobPriority(input: JobPriorityInput): number {
  const ringWeight = RING_PRIORITY_WEIGHT[input.ring]
  const prefetchScale = input.prefetch ? PREFETCH_PRIORITY_SCALE : 1
  const safeDist = Number.isFinite(input.dist) ? Math.max(MIN_PRIORITY_DIST_M, input.dist) : 1e6
  const frontMult = isInFront(input.camX, input.camZ, input.yaw, input.center[0], input.center[1]) ? 2 : 1
  return (ringWeight * prefetchScale * frontMult) / safeDist
}

/**
 * 预算降档优先级 = 圈权重 / max(1, 距离)：不含视线前方加权。
 * 加权会让原地转身改写降档名单（前方簇抢走额度、身后簇被挤成碎片子集或 none），转头即闪；朝向只用于构建排队。
 */
export function budgetPriority(ring: LodRing, dist: number): number {
  const safeDist = Number.isFinite(dist) ? Math.max(MIN_PRIORITY_DIST_M, dist) : 1e6
  return RING_PRIORITY_WEIGHT[ring] / safeDist
}

/**
 * 预算降档下限：近圈簇保持近圈（中 / 远圈子集按件大小截取，近看会剩悬空的梁、牌、灯），
 * 其余最多降到该簇最粗的档，绝不因预算降成 none（整簇消失）。远圈件进全园远圈总表、逐帧视锥压缩，0 DC。
 */
export function budgetFloor(want: Residency, rings: readonly LodRing[]): Residency {
  if (want === 'none' || want === 'near') return want
  return rings.includes('far') ? 'far' : rings.includes('mid') ? 'mid' : want
}

/** 作业确定性排序：高优先级在前；同优先级按 key 升序、ring（near < mid < far）升序。 */
export function compareJobPriority(a: PrioritizedJobKey, b: PrioritizedJobKey): number {
  const diff = b.priority - a.priority
  if (Math.abs(diff) > 1e-12) return diff
  if (a.key !== b.key) return a.key < b.key ? -1 : 1
  return RING_SORT_ORDER[a.ring] - RING_SORT_ORDER[b.ring]
}

// ── 近圈件 LRU 缓存（跳过 pinned 活跃 / 淡入项） ─────────────────────────

export class NearLru<K = string> {
  readonly capacity: number
  private readonly entries = new Map<K, true>()

  constructor(capacity: number) {
    this.capacity = Math.max(0, Math.floor(capacity))
  }

  get size(): number {
    return this.entries.size
  }

  has(key: K): boolean {
    return this.entries.has(key)
  }

  /** 标记命中并移至最新（MRU）端。 */
  touch(key: K): void {
    if (this.entries.has(key)) this.entries.delete(key)
    this.entries.set(key, true)
  }

  delete(key: K): boolean {
    return this.entries.delete(key)
  }

  clear(): void {
    this.entries.clear()
  }

  /** 按最旧（LRU）到最新（MRU）返回全部 key。 */
  keys(): K[] {
    return [...this.entries.keys()]
  }

  /** 淘汰最久未用的非 pinned 条目，直到 size <= capacity 或无可淘汰项。 */
  evict(pinned?: ReadonlySet<K>): K[] {
    const evicted: K[] = []
    if (this.entries.size <= this.capacity) return evicted
    for (const key of this.entries.keys()) {
      if (this.entries.size <= this.capacity) break
      if (pinned && pinned.has(key)) continue
      this.entries.delete(key)
      evicted.push(key)
    }
    return evicted
  }

  /** 写入 / 刷新 key 后立即按 pinned 集合执行淘汰，返回被淘汰的 key 列表。 */
  put(key: K, pinned?: ReadonlySet<K>): K[] {
    this.touch(key)
    return this.evict(pinned)
  }
}

// ── 互补 4×4 Bayer Dither 交叉淡入 ───────────────────────────────────────

/** 像素 (x, y) 的 4×4 Bayer 归一化阈值，严格落在 (0, 1) 内，保证端点 a=0 / a=1 无残留。 */
export function bayer4Threshold(x: number, y: number): number {
  const px = ((Math.floor(x) % 4) + 4) % 4
  const py = ((Math.floor(y) % 4) + 4) % 4
  return (BAYER_4X4[py * 4 + px] + 0.5) / 16
}

/** 旧件丢弃判据：阈值 > a 丢弃（a 从 1 降到 0 时旧件从 100% 淡出到 0%）。 */
export function ditherDiscardOld(x: number, y: number, a: number): boolean {
  return bayer4Threshold(x, y) > a
}

/** 新件丢弃判据：阈值 <= a 丢弃（与旧件严格互补，a 从 1 降到 0 时新件从 0% 淡入到 100%）。 */
export function ditherDiscardNew(x: number, y: number, a: number): boolean {
  return bayer4Threshold(x, y) <= a
}

/** 淡入进度 progress ∈ [0, 1] 转阈值参数 a ∈ [1, 0]。 */
export function fadeAlpha(progress: number): number {
  return 1 - clamp01(progress)
}

/** ?verify 下强制 fadeS = 0，确保无头验收截图确定。 */
export function resolveFadeDuration(baseFadeS: number, verify: boolean): number {
  if (verify) return 0
  return Number.isFinite(baseFadeS) && baseFadeS > 0 ? baseFadeS : 0
}

/** 解析 URL 查询串是否开启 ?verify（?verify / ?verify=1 / ?verify=true 为真；0/false 为假）。 */
export function detectVerifyMode(search?: string): boolean {
  if (!search) return false
  const raw = search.startsWith('?') ? search.slice(1) : search
  if (!raw) return false
  for (const part of raw.split('&')) {
    if (!part) continue
    const eq = part.indexOf('=')
    const name = eq < 0 ? part : part.slice(0, eq)
    if (name !== 'verify') continue
    if (eq < 0) return true
    const val = part.slice(eq + 1).toLowerCase()
    return val !== '0' && val !== 'false' && val !== 'off'
  }
  return false
}

const DITHER_GLSL_DECL = /* glsl */ `
uniform float uDitherAlpha;
uniform float uDitherMode;
float mldFadeBayer4(vec2 fc) {
  vec2 p = mod(floor(fc), 4.0);
  vec2 p1 = floor(p * 0.5);
  vec2 p0 = p - p1 * 2.0;
  float b = (abs(p0.x - p0.y) * 2.0 + p0.y) * 4.0 + (abs(p1.x - p1.y) * 2.0 + p1.y);
  return (b + 0.5) / 16.0;
}
`

const DITHER_GLSL_GUARD = /* glsl */ `
  {
    float mldThr = mldFadeBayer4(gl_FragCoord.xy);
    if (uDitherMode < 0.0) {
      if (mldThr > uDitherAlpha) discard;
    } else if (uDitherMode > 0.0) {
      if (mldThr <= uDitherAlpha) discard;
    }
  }
`

const MAIN_OPEN_RE = /void\s+main\s*\(\s*\)\s*\{/

/** 往片段着色器幂等注入互补 4×4 Bayer dither discard（声明置于 void main() 之前，兼容 WebGL2 / 自定义 ShaderMaterial）。 */
export function injectDitherFragment(fragmentShader: string): string {
  // 幂等看 uDitherAlpha：卡通材质的近镜头让镜（kit.CAM_CLEAR_GLSL）自带 mldBayer4，按函数名判会误判已注入、淡入失效。
  if (fragmentShader.includes('uDitherAlpha')) return fragmentShader
  if (!MAIN_OPEN_RE.test(fragmentShader)) return fragmentShader
  return fragmentShader.replace(MAIN_OPEN_RE, match => `${DITHER_GLSL_DECL}\n${match}${DITHER_GLSL_GUARD}`)
}

// ── 预算统计纯工具 ───────────────────────────────────────────────────────

export function emptyBudgetCost(): Record<BudgetLayer, BudgetCell> {
  return {
    base: { drawCalls: 0, triangles: 0 },
    far: { drawCalls: 0, triangles: 0 },
    mid: { drawCalls: 0, triangles: 0 },
    near: { drawCalls: 0, triangles: 0 },
    life: { drawCalls: 0, triangles: 0 },
    fx: { drawCalls: 0, triangles: 0 },
    mirror: { drawCalls: 0, triangles: 0 },
    shadow: { drawCalls: 0, triangles: 0 },
    reserve: { drawCalls: 0, triangles: 0 },
  }
}

/** 汇总所有超过本档 drawCalls 或 triangles 预算上限的分层。 */
export function summarizeBudgetOver(
  cost: Readonly<Record<BudgetLayer, BudgetCell>>,
  table: TierBudget,
): BudgetLayer[] {
  const over: BudgetLayer[] = []
  for (const layer of BUDGET_LAYERS) {
    const actual = cost[layer]
    const limit = table.layers[layer]
    if (actual.drawCalls > limit.drawCalls || actual.triangles > limit.triangles) {
      over.push(layer)
    }
  }
  return over
}
