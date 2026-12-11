/**
 * 炫酷值（docs/emoto-mod.md）：一辆私家电摩改得有多炫。纯函数，改装台、炸街挑战、车库共用。
 * 按外观字段和动力等级算分（不按商品算，套装和单品不会重复计分）；分档决定改装台的称号和炸街倍率。
 */
import {
  createDefaultVisualForModel,
  EBIKE_VISUAL_CATALOG,
  PERSONAL_EBIKE_MODELS,
  type PersistedEbikeUpgrades,
  type PersistedEbikeVisual,
  type PersonalEbikeModelId,
} from './catalog'

export type FlexTierId = 'stock' | 'light' | 'mid' | 'heavy' | 'wild' | 'king'

export interface FlexTier {
  readonly id: FlexTierId
  readonly name: string
  readonly min: number
}

/** 素车 → 车王。阈值按满改旗舰约 220 分定：车王要把大部分槽都改上。 */
export const FLEX_TIERS: readonly FlexTier[] = [
  {id: 'stock', name: '素车', min: 0},
  {id: 'light', name: '小改', min: 20},
  {id: 'mid', name: '中改', min: 50},
  {id: 'heavy', name: '大改', min: 90},
  {id: 'wild', name: '爆改', min: 135},
  {id: 'king', name: '车王', min: 180},
]

/** 车型底子：鬼火、旗舰天生就凶。 */
const MODEL_BASE: Readonly<Record<PersonalEbikeModelId, number>> = {
  lijiang_light: 0,
  pebble_retro: 6,
  city_range: 2,
  guiwang_classic: 6,
  guihuo_street: 14,
  xiangshan_gt: 10,
}

const WRAP = {gloss: 0, matte: 8, chrome: 18, chameleon: 24} as const
const RIM = {stock: 0, gold: 12, red: 10, chrome: 14} as const
const TIRE = {stock: 0, sport: 4, drag: 6} as const
const HORN = {stock: 0, snail: 6, tune: 8} as const
const GLOW = {steady: 0, breath: 6, flow: 12} as const

export interface FlexInput {
  readonly modelId: PersonalEbikeModelId
  readonly visual: Readonly<PersistedEbikeVisual>
  readonly upgrades: Readonly<PersistedEbikeUpgrades>
}

/** 炫酷值（整数，≥ 0）。 */
export function flexScore({modelId, visual: v, upgrades: u}: FlexInput): number {
  const model = PERSONAL_EBIKE_MODELS[modelId]
  let n = MODEL_BASE[modelId] ?? 0
  if (v.paintColor !== undefined && v.paintColor !== model.defaultVisual.paintColor) n += 4
  n += WRAP[v.wrap ?? 'gloss'] + RIM[v.rim ?? 'stock'] + TIRE[v.tire ?? 'stock'] + HORN[v.horn ?? 'stock']
  if (v.brake === 'caliper') n += 8
  if (v.underglow) n += 14 + GLOW[v.glowMode ?? 'steady']
  if (v.angelEye) n += 10
  if (v.demonEye) n += 12
  if (v.headlightTier === 2) n += 6
  if (v.goldShock) n += 8
  if (v.tailWing) n += 8
  if (v.exhaust) n += 8
  if (v.windshield === 'tinted') n += 5
  if (v.bars === 'bull') n += 10
  if (v.smoke && v.smoke !== 'white') n += 10
  if (v.preset === 'ghostfire') n += 6
  // 外卖箱、通勤箱压分：实用，但不炫。
  if (v.topbox === 'commuter') n -= 2
  else if (v.topbox === 'delivery') n -= 4
  n += u.motorLevel * 4 + u.controllerLevel * 4 + u.batteryLevel
  return Math.max(0, Math.round(n))
}

export function flexTier(score: number): FlexTier {
  let tier = FLEX_TIERS[0]
  for (const t of FLEX_TIERS) if (score >= t.min) tier = t
  return tier
}

/** 下一档（车王返回 null）。 */
export function nextFlexTier(score: number): FlexTier | null {
  return FLEX_TIERS.find(t => t.min > score) ?? null
}

/** 炸街得分倍率：素车 ×1，每 100 炫酷值 +0.5，封顶 ×2。 */
export function flexMultiplier(score: number): number {
  return Math.min(2, 1 + Math.max(0, score) / 200)
}

const maxCache = new Map<PersonalEbikeModelId, number>()

/** 这款车动力拉满、每个能改的槽挑最炫一件时的炫酷值（车行卡片「炫酷上限」、改装台进度条用）。 */
export function maxFlexScore(modelId: PersonalEbikeModelId): number {
  const hit = maxCache.get(modelId)
  if (hit !== undefined) return hit
  const model = PERSONAL_EBIKE_MODELS[modelId]
  const upgrades = {...model.maxUpgrades}
  let visual: PersistedEbikeVisual = createDefaultVisualForModel(modelId)
  for (const slot of model.allowedVisuals) {
    let best = visual
    let bestScore = flexScore({modelId, visual, upgrades})
    for (const vis of EBIKE_VISUAL_CATALOG) {
      if (vis.slotKey !== slot) continue
      const next = {...visual, ...vis.patch}
      const score = flexScore({modelId, visual: next, upgrades})
      if (score > bestScore) [best, bestScore] = [next, score]
    }
    visual = best
  }
  const score = flexScore({modelId, visual, upgrades})
  maxCache.set(modelId, score)
  return score
}
