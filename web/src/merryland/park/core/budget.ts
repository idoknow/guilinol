/**
 * 预算规划器与压力调节（L0 纯逻辑，零 THREE / DOM，ARCHITECTURE D5）：
 * - planBudget 实现 types.ts 的 BudgetPlanner：超额时按优先级从低到高将近→中、中→远（必要时→none）降档；
 *   需求带 floor 时绝不降到比 floor 更粗的档（园区流式：近圈簇不降、其余最多降到最粗档，不降成 none）；
 * - stepFramePressure 按外部实测帧统计（连续 30 帧超总额）抬升压力系数，并在回落后缓慢释放；
 * - scaledLimits 随压力收缩植被近圈半径（桌面 90→70 m、移动 60→45 m）与人群近景上限。
 */
import {
  MLD_RING_RADII,
  type BudgetCell,
  type BudgetLayer,
  type BudgetPlanner,
  type BudgetTable,
  type MldTier,
  type Residency,
  type RingDemand,
  type RingPlan,
  type TierBudget,
} from './types.ts'

export const BUDGET_LAYERS: readonly BudgetLayer[] = [
  'base',
  'far',
  'mid',
  'near',
  'life',
  'fx',
  'mirror',
  'shadow',
  'reserve',
]

/** 连续超总额触发压力抬升的帧数阈值（ARCHITECTURE D5）。 */
export const PRESSURE_OVER_FRAMES = 30
/** 连续低于安全水位后开始缓慢回落压力的帧数阈值。 */
export const PRESSURE_RECOVER_FRAMES = 60
/** 压力回落安全水位（占总额比例）。 */
export const PRESSURE_RECOVER_RATIO = 0.85

/** 各档位植被近圈半径与人群近景上限的收缩区间。 */
export const TIER_PRESSURE_LIMITS: Readonly<
  Record<
    MldTier,
    {
      readonly floraNearMaxM: number
      readonly floraNearMinM: number
      readonly crowdNearMax: number
      readonly crowdNearMin: number
    }
  >
> = {
  desktop: {
    floraNearMaxM: MLD_RING_RADII.desktop.near,
    // 高压时植被近圈收缩到常态的约 78%（R1b 前为 90 → 70），随环半径派生，免得改环后收缩失效。
    floraNearMinM: Math.round(MLD_RING_RADII.desktop.near * 0.78),
    crowdNearMax: 100,
    crowdNearMin: 50,
  },
  mobile: {
    floraNearMaxM: MLD_RING_RADII.mobile.near,
    floraNearMinM: Math.round(MLD_RING_RADII.mobile.near * 0.75),
    crowdNearMax: 50,
    crowdNearMin: 25,
  },
}

/** 实测帧统计样本（来自 renderer.info 等外部采集）。 */
export interface FrameBudgetSample {
  readonly drawCalls: number
  readonly triangles: number
  readonly textureBytes?: number
}

/** 连续帧超额压力追踪器状态（纯数据，显式传入与返回）。 */
export interface FramePressureState {
  readonly overStreak: number
  readonly underStreak: number
  readonly pressure: number
}

/** 随压力收缩后的植被近圈半径与人群近景上限。 */
export interface PressureLimits {
  readonly floraNearRadiusM: number
  readonly crowdNearCap: number
}

const ZERO_CELL: BudgetCell = { drawCalls: 0, triangles: 0 }
const RING_LAYERS = new Set<BudgetLayer>(['near', 'mid', 'far'])
const DOWNGRADE_CHAIN: Readonly<Record<Residency, readonly Residency[]>> = {
  near: ['mid', 'far', 'none'],
  mid: ['far', 'none'],
  far: ['none'],
  none: [],
}

/** 汇总所有预算层的 DC 与三角形总数（供对账与测试使用）。 */
export function sumBudgetLayers(layers: BudgetTable): BudgetCell {
  let drawCalls = 0
  let triangles = 0
  for (const layer of BUDGET_LAYERS) {
    drawCalls += layers[layer].drawCalls
    triangles += layers[layer].triangles
  }
  return { drawCalls, triangles }
}

/** 计算某需求处于指定驻留档时的归属层（三圈流式层随降档迁移，其余层保持原归属）。 */
function effectiveLayer(demand: RingDemand, res: Residency): BudgetLayer {
  if (res !== 'none' && RING_LAYERS.has(demand.layer)) return res
  return demand.layer
}

/** 读取某需求在指定驻留档的代价（缺失档视作零）。 */
function costOf(demand: RingDemand, res: Residency): BudgetCell {
  if (res === 'none') return ZERO_CELL
  return demand.cost[res] ?? ZERO_CELL
}

const RES_RANK: Readonly<Record<Residency, number>> = { near: 0, mid: 1, far: 2, none: 3 }

/** 在降档链中寻找下一个真实可用的驻留档（兜底为 'none'；respectFloor 时不越过 demand.floor）。 */
function nextDowngrade(demand: RingDemand, cur: Residency, respectFloor = true): Residency | null {
  const candidates = DOWNGRADE_CHAIN[cur]
  const floor = respectFloor ? demand.floor : undefined
  for (const next of candidates) {
    if (floor !== undefined && RES_RANK[next] > RES_RANK[floor]) return null
    if (next === 'none') return 'none'
    if (demand.cost[next] !== undefined) return next
  }
  return null
}

function createZeroLayerTotals(): Record<BudgetLayer, { drawCalls: number; triangles: number }> {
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

function addCost(dst: { drawCalls: number; triangles: number }, c: BudgetCell, sign: 1 | -1): void {
  dst.drawCalls += c.drawCalls * sign
  dst.triangles += c.triangles * sign
}

function isLayerOver(used: BudgetCell, cap: BudgetCell): boolean {
  return used.drawCalls > cap.drawCalls || used.triangles > cap.triangles
}

/** 由原始需求计算归一化压力系数（0 = 宽松 ≤ 70%，≥ 1 = 超额）。 */
function computeRawPressure(
  rawCost: Readonly<Record<BudgetLayer, BudgetCell>>,
  table: TierBudget,
  hadDemotion: boolean,
): number {
  let rawDc = 0
  let rawTris = 0
  let maxRatio = 0

  for (const layer of BUDGET_LAYERS) {
    const u = rawCost[layer]
    const cap = table.layers[layer]
    rawDc += u.drawCalls
    rawTris += u.triangles
    if (cap.drawCalls > 0) {
      maxRatio = Math.max(maxRatio, u.drawCalls / cap.drawCalls)
    } else if (u.drawCalls > 0) {
      maxRatio = Math.max(maxRatio, 1.5)
    }
    if (cap.triangles > 0) {
      maxRatio = Math.max(maxRatio, u.triangles / cap.triangles)
    } else if (u.triangles > 0) {
      maxRatio = Math.max(maxRatio, 1.5)
    }
  }

  const totalDcRatio = table.total.drawCalls > 0 ? rawDc / table.total.drawCalls : 0
  const totalTriRatio = table.total.triangles > 0 ? rawTris / table.total.triangles : 0
  const load = Math.max(maxRatio, totalDcRatio, totalTriRatio)

  if (load >= 1) return load
  if (hadDemotion) return 1
  if (load <= 0.7) return 0
  return (load - 0.7) / 0.3
}

/** 内部规划实现：支持外部实测压力缩放动态层可用额度。 */
function planInternal(
  demands: readonly RingDemand[],
  table: TierBudget,
  externalPressure: number,
): RingPlan {
  // 有效单层额度：当外部实测压力 >= 1 时适度收紧 near / mid 预算，主动腾出余量
  const ext = Math.max(0, Number.isFinite(externalPressure) ? externalPressure : 0)
  const shrink = ext >= 1 ? 1 / (1 + 0.15 * Math.min(2, ext)) : 1
  const caps: Record<BudgetLayer, BudgetCell> = {
    base: table.layers.base,
    far: table.layers.far,
    mid: {
      drawCalls: Math.floor(table.layers.mid.drawCalls * shrink),
      triangles: Math.floor(table.layers.mid.triangles * shrink),
    },
    near: {
      drawCalls: Math.floor(table.layers.near.drawCalls * shrink),
      triangles: Math.floor(table.layers.near.triangles * shrink),
    },
    life: table.layers.life,
    fx: table.layers.fx,
    mirror: table.layers.mirror,
    shadow: table.layers.shadow,
    reserve: table.layers.reserve,
  }

  const grant = new Map<string, Residency>()
  const assignedLayer = new Map<string, BudgetLayer>()
  const used = createZeroLayerTotals()
  const rawCost = createZeroLayerTotals()

  // 初始化：按需求先满足 want（若 want 档缺失则回落到最近可用低档）
  for (const d of demands) {
    let initRes: Residency = d.want
    if (initRes !== 'none' && d.cost[initRes] === undefined) {
      initRes = nextDowngrade(d, initRes, false) ?? 'none'
    }
    const layer = effectiveLayer(d, initRes)
    const c = costOf(d, initRes)
    grant.set(d.key, initRes)
    assignedLayer.set(d.key, layer)
    addCost(used[layer], c, 1)
    addCost(rawCost[layer], c, 1)
  }

  // 确定性排序：priority 低者先降档；同优先级按 key 字典序稳定排列
  const byPriority = [...demands].sort((a, b) =>
    a.priority !== b.priority ? a.priority - b.priority : a.key < b.key ? -1 : a.key > b.key ? 1 : 0,
  )

  const demotedSet = new Set<string>()

  const downgradeLayerUntilFit = (targetLayer: BudgetLayer) => {
    const cap = caps[targetLayer]
    for (let pass = 0; pass < 4 && isLayerOver(used[targetLayer], cap); pass++) {
      let changed = false
      for (const d of byPriority) {
        if (!isLayerOver(used[targetLayer], cap)) break
        const cur = grant.get(d.key) ?? 'none'
        const curLayer = assignedLayer.get(d.key)
        if (cur === 'none' || curLayer !== targetLayer) continue

        const curCost = costOf(d, cur)
        if (curCost.drawCalls === 0 && curCost.triangles === 0) continue

        const next = nextDowngrade(d, cur)
        if (!next) continue

        const nextLayer = effectiveLayer(d, next)
        const nextCost = costOf(d, next)
        let chosen: Residency = next
        let chosenLayer = nextLayer
        let chosenCost = nextCost
        while (
          chosen !== 'none' &&
          chosenLayer === targetLayer &&
          chosenCost.drawCalls >= curCost.drawCalls &&
          chosenCost.triangles >= curCost.triangles
        ) {
          const deeper = nextDowngrade(d, chosen)
          if (!deeper) break
          chosen = deeper
          chosenLayer = effectiveLayer(d, chosen)
          chosenCost = costOf(d, chosen)
        }

        addCost(used[curLayer], curCost, -1)
        addCost(used[chosenLayer], chosenCost, 1)
        grant.set(d.key, chosen)
        assignedLayer.set(d.key, chosenLayer)
        if (chosen !== d.want) demotedSet.add(d.key)
        changed = true
      }
      if (!changed) break
    }
  }

  // 按流式连锁顺序：先压 near（降到 mid）→ 再压 mid（降到 far）→ 再压 far 与其余层
  const order: readonly BudgetLayer[] = ['near', 'mid', 'far', 'life', 'fx', 'mirror', 'shadow', 'reserve', 'base']
  for (const layer of order) downgradeLayerUntilFit(layer)

  // 二次守卫：确保所有层汇总绝对不超过 table.total
  const totalOver = () => {
    const sum = sumBudgetLayers(used)
    return sum.drawCalls > table.total.drawCalls || sum.triangles > table.total.triangles
  }
  for (let pass = 0; pass < 4 && totalOver(); pass++) {
    let changed = false
    for (const d of byPriority) {
      if (!totalOver()) break
      const cur = grant.get(d.key) ?? 'none'
      if (cur === 'none') continue
      const curLayer = assignedLayer.get(d.key)!
      const curCost = costOf(d, cur)
      if (curCost.drawCalls === 0 && curCost.triangles === 0) continue
      const next = nextDowngrade(d, cur)
      if (!next) continue
      const nextLayer = effectiveLayer(d, next)
      const nextCost = costOf(d, next)
      addCost(used[curLayer], curCost, -1)
      addCost(used[nextLayer], nextCost, 1)
      grant.set(d.key, next)
      assignedLayer.set(d.key, nextLayer)
      if (next !== d.want) demotedSet.add(d.key)
      changed = true
    }
    if (!changed) break
  }

  const demoted = byPriority.filter(d => demotedSet.has(d.key)).map(d => d.key)
  const rawPressure = computeRawPressure(rawCost, table, demoted.length > 0)
  const pressure = Math.max(rawPressure, ext)

  const cost = {} as Record<BudgetLayer, BudgetCell>
  for (const layer of BUDGET_LAYERS) {
    cost[layer] = { drawCalls: used[layer].drawCalls, triangles: used[layer].triangles }
  }

  return { grant, cost, demoted, pressure }
}

/** 纯函数预算规划器（精确实现 types.ts 的 BudgetPlanner）。 */
export const planBudget: BudgetPlanner = (demands, table) => planInternal(demands, table, 0)

/** 带外部实测压力反馈的预算规划器。 */
export function planBudgetWithPressure(
  demands: readonly RingDemand[],
  table: TierBudget,
  externalPressure: number,
): RingPlan {
  return planInternal(demands, table, externalPressure)
}

/** 创建初始实测帧压力状态。 */
export function createFramePressureState(): FramePressureState {
  return { overStreak: 0, underStreak: 0, pressure: 0 }
}

/**
 * 根据单帧实测统计推进压力状态（纯函数，ARCHITECTURE D5）：
 * - 连续 30 帧超总额时抬升压力系数（至少 ≥ 1.0，上限 2.0）；
 * - 连续 60 帧低于 85% 总额时缓慢释放压力，防止频繁抖动。
 */
export function stepFramePressure(
  state: FramePressureState,
  sample: FrameBudgetSample,
  table: TierBudget,
): FramePressureState {
  const dcRatio = table.total.drawCalls > 0 ? sample.drawCalls / table.total.drawCalls : 0
  const triRatio = table.total.triangles > 0 ? sample.triangles / table.total.triangles : 0
  const texRatio =
    sample.textureBytes !== undefined && table.total.textureBytes > 0
      ? sample.textureBytes / table.total.textureBytes
      : 0
  const maxRatio = Math.max(dcRatio, triRatio, texRatio)
  const over = maxRatio > 1

  if (over) {
    const overStreak = state.overStreak + 1
    if (overStreak >= PRESSURE_OVER_FRAMES) {
      const bumped = Math.min(2, Math.max(1, state.pressure + 0.25, maxRatio))
      return { overStreak, underStreak: 0, pressure: bumped }
    }
    return { overStreak, underStreak: 0, pressure: state.pressure }
  }

  if (maxRatio <= PRESSURE_RECOVER_RATIO) {
    const underStreak = state.underStreak + 1
    if (underStreak >= PRESSURE_RECOVER_FRAMES && state.pressure > 0) {
      const relaxed = Math.max(0, state.pressure - 0.2)
      return { overStreak: 0, underStreak: 0, pressure: relaxed }
    }
    return { overStreak: 0, underStreak, pressure: state.pressure }
  }

  return { overStreak: 0, underStreak: 0, pressure: state.pressure }
}

/**
 * 按当前压力系数计算收缩后的植被近圈半径与人群近景上限：
 * - pressure = 0：桌面 90 m / 100 人，移动 60 m / 50 人；
 * - pressure ≥ 1：桌面 70 m / 50 人，移动 45 m / 25 人。
 */
export function scaledLimits(tier: MldTier, pressure: number): PressureLimits {
  const cfg = TIER_PRESSURE_LIMITS[tier]
  const t = Math.max(0, Math.min(1, Number.isFinite(pressure) ? pressure : 0))
  return {
    floraNearRadiusM: cfg.floraNearMaxM + (cfg.floraNearMinM - cfg.floraNearMaxM) * t,
    crowdNearCap: Math.round(cfg.crowdNearMax + (cfg.crowdNearMin - cfg.crowdNearMax) * t),
  }
}
