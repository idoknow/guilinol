// biome-ignore-all lint/style/noNonNullAssertion: moved verbatim from sim.ts (IDOK-1128)
import {
  type Actor,
  CITY_LANE_COMPLIANCE_RATE,
  CITY_NONMOTOR_VIOLATION_RATE,
  type DutyBehaviorState,
  MULTI_VIOLATION_STACK_PROB,
  SECONDARY_VIOLATION_STACK_PROB,
  VIOLATOR_NO_HELMET_CONDITIONAL_RATE,
} from './sim-types.ts'
export type TrafficViolation =
  | 'none'
  | 'no_helmet'
  | 'ebike_overload'
  | 'bike_double'
  | 'wrong_way'
  | 'illegal_mod'
  | 'red_light_run'
  | 'sidewalk_riding'
export type ActiveTrafficViolation = Exclude<TrafficViolation, 'none'>
export const ALL_ACTIVE_TRAFFIC_VIOLATIONS: readonly ActiveTrafficViolation[] = Object.freeze([
  'no_helmet',
  'ebike_overload',
  'bike_double',
  'wrong_way',
  'illegal_mod',
  'red_light_run',
  'sidewalk_riding',
])
export const TRAFFIC_VIOLATION_BITS: Readonly<Record<ActiveTrafficViolation, number>> = Object.freeze({
  no_helmet: 1 << 0,
  ebike_overload: 1 << 1,
  bike_double: 1 << 2,
  wrong_way: 1 << 3,
  illegal_mod: 1 << 4,
  red_light_run: 1 << 5,
  sidewalk_riding: 1 << 6,
})
export type NpcLaneRuleKind = 'sidewalk' | 'nonmotor' | 'motor'
export type LaneEncroachmentKind =
  | 'none'
  | 'scooter_on_sidewalk'
  | 'scooter_on_motor_lane'
  | 'pedestrian_jaywalk'
  | 'car_edge_encroach'
export type SecondaryTrafficViolation = Exclude<ActiveTrafficViolation, 'no_helmet'>
export interface TrafficViolationPolicy {
  /** 全城三道守规基准率（默认 0.95；余下 0.05 为越界/不规范借道）。 */
  laneComplianceRate?: number
  /** 全城/区域非机动车总体违规率（默认 0.60；交警剧情模式可动态上调）。 */
  nonmotorViolationRate?: number
  /** 违规非机动车中包含未戴头盔（no_helmet）的条件概率（默认 0.80）。 */
  noHelmetGivenViolatorRate?: number
  /** 违规非机动车叠加 2 项及以上违章的概率（默认 0.45）。 */
  multiViolationStackRate?: number
  /** 是否允许生成 sidewalk_riding（走人行道）违规；常态全城默认 true，解放桥非剧情默认 false。 */
  allowSidewalkRiding?: boolean
  /** 在次级违章池中为 sidewalk_riding 额外加权（>0 时在非越界槽也可叠加生成，供剧情模式使用）。 */
  sidewalkRidingWeight?: number
  /** 允许逆行（默认 true）。 */
  allowWrongWay?: boolean
  /** 允许闯红灯（默认仅在信号灯路口启用）。 */
  allowRedLightRun?: boolean
  /** 越界非机动车中走人行道的比例（余下走机动车道；默认 0.60）。 */
  sidewalkShareInEncroach?: number
  /** 次级违章相对权重覆写（不含 no_helmet）。 */
  secondaryWeights?: Partial<Record<SecondaryTrafficViolation, number>>
}
export interface DutyStoryOverrideConfig extends TrafficViolationPolicy {
  /** 是否激活交警剧情覆盖模式（默认 true）。 */
  active?: boolean
  /** 区域期望机动车数量覆盖。 */
  desiredCars?: number
  /** 区域期望非机动车数量覆盖。 */
  desiredScooters?: number
  /** 区域违规车辆占总车流上限覆盖（例如剧情模式设 1.0）。 */
  maxViolatorRatio?: number
  /** 区域并发未开单违规车上限覆盖。 */
  maxConcurrentViolators?: number
  /** 开单后违规车刷新冷却时间覆盖（秒）。 */
  violatorCooldownSec?: number
  /** 兼容旧版权重表覆写。 */
  weights?: DutyViolationWeights
}
export interface ActorViolationSnapshot {
  actor: Actor
  actorId: string
  kind: Actor['kind']
  vehicleSubtype: VehicleSubtype | undefined
  violation: TrafficViolation
  violations: ActiveTrafficViolation[]
  violationMask: number
  hasNoHelmet: boolean
  hasSidewalkRiding: boolean
  laneCompliant: boolean
  encroachmentKind: LaneEncroachmentKind
  cited: boolean
  dutyState: DutyBehaviorState
  x: number
  y: number
  z: number
  yaw: number
  speed: number
  headingX: number
  headingZ: number
}
export type VehicleSubtype = 'ebike' | 'bicycle'
export type DutyViolationWeights = Partial<Record<TrafficViolation, number>>
export const SCOOTER_SIDEWALK_ENCROACH_OFFSET = 1.65
export const SCOOTER_MOTOR_ENCROACH_OFFSET = -1.05
export const CAR_EDGE_ENCROACH_OFFSET = 0.36
export const DEFAULT_SECONDARY_WEIGHTS: Readonly<Record<SecondaryTrafficViolation, number>> = Object.freeze({
  ebike_overload: 26,
  wrong_way: 24,
  illegal_mod: 22,
  bike_double: 18,
  red_light_run: 6,
  sidewalk_riding: 0,
})
export const PRIMARY_VIOLATION_ORDER: readonly ActiveTrafficViolation[] = Object.freeze([
  'ebike_overload',
  'bike_double',
  'illegal_mod',
  'sidewalk_riding',
  'wrong_way',
  'red_light_run',
  'no_helmet',
])
export const DEFAULT_AMBIENT_WEIGHTS: Record<TrafficViolation, number> = {
  none: 40,
  no_helmet: 20,
  ebike_overload: 12,
  bike_double: 8,
  illegal_mod: 8,
  wrong_way: 8,
  red_light_run: 1,
  sidewalk_riding: 3,
}
export const DEFAULT_DUTY_WEIGHTS: Record<TrafficViolation, number> = {
  none: 40,
  no_helmet: 20,
  ebike_overload: 13,
  bike_double: 8,
  illegal_mod: 10,
  wrong_way: 9,
  red_light_run: 0,
  sidewalk_riding: 0,
}
export function encodeViolationMask(
  violations: readonly (TrafficViolation | null | undefined)[] | null | undefined,
): number {
  if (!violations) return 0
  let mask = 0
  for (const v of violations) {
    if (!v || v === 'none') continue
    const bit = TRAFFIC_VIOLATION_BITS[v]
    if (bit) mask |= bit
  }
  return mask
}

export function decodeViolationMask(mask: number | null | undefined): ActiveTrafficViolation[] {
  if (!mask || !Number.isFinite(mask)) return []
  const list: ActiveTrafficViolation[] = []
  for (const v of PRIMARY_VIOLATION_ORDER) {
    if ((mask & TRAFFIC_VIOLATION_BITS[v]) !== 0) list.push(v)
  }
  return list
}

export function sortTrafficViolations(
  violations: readonly (TrafficViolation | null | undefined)[],
): ActiveTrafficViolation[] {
  const unique: ActiveTrafficViolation[] = []
  for (const v of violations) {
    if (!v || v === 'none' || !(v in TRAFFIC_VIOLATION_BITS) || unique.includes(v)) continue
    unique.push(v)
  }
  unique.sort((a, b) => PRIMARY_VIOLATION_ORDER.indexOf(a) - PRIMARY_VIOLATION_ORDER.indexOf(b))
  return unique
}

export function pickPrimaryViolation(
  violations: readonly (TrafficViolation | null | undefined)[] | null | undefined,
): TrafficViolation {
  if (!violations || violations.length === 0) return 'none'
  const sorted = sortTrafficViolations(violations)
  return sorted[0] ?? 'none'
}

export function getActorViolations(
  actor?: Pick<Actor, 'violation' | 'violations' | 'violationMask'> | null,
): ActiveTrafficViolation[] {
  if (!actor) return []
  const list: ActiveTrafficViolation[] = []
  if (Array.isArray(actor.violations)) {
    for (const v of actor.violations) {
      if (v && (v as string) !== 'none' && v in TRAFFIC_VIOLATION_BITS && !list.includes(v)) list.push(v)
    }
  }
  if (typeof actor.violationMask === 'number' && actor.violationMask > 0) {
    for (const v of decodeViolationMask(actor.violationMask)) {
      if (!list.includes(v)) list.push(v)
    }
  }
  if (
    actor.violation &&
    actor.violation !== 'none' &&
    actor.violation in TRAFFIC_VIOLATION_BITS &&
    !list.includes(actor.violation)
  ) {
    list.unshift(actor.violation)
  }
  return list
}

export function getActorViolationMask(
  actor?: Pick<Actor, 'violation' | 'violations' | 'violationMask'> | null,
): number {
  return encodeViolationMask(getActorViolations(actor))
}

export function actorHasViolation(
  actor: Pick<Actor, 'violation' | 'violations' | 'violationMask'> | null | undefined,
  target: ActiveTrafficViolation,
): boolean {
  if (!actor) return false
  if (typeof actor.violationMask === 'number') {
    const bit = TRAFFIC_VIOLATION_BITS[target]
    if ((actor.violationMask & bit) !== 0) return true
    if (actor.violation !== target && (!actor.violations || actor.violations.length === 0)) return false
  }
  if (actor.violation === target) return true
  if (Array.isArray(actor.violations)) {
    for (let i = 0; i < actor.violations.length; i++) {
      if (actor.violations[i] === target) return true
    }
  }
  return false
}

export function actorHasAnyViolation(
  actor: Pick<Actor, 'violation' | 'violations' | 'violationMask'> | null | undefined,
): boolean {
  if (!actor) return false
  if (typeof actor.violationMask === 'number' && actor.violationMask > 0) return true
  if (actor.violation && actor.violation !== 'none') return true
  if (Array.isArray(actor.violations)) {
    for (let i = 0; i < actor.violations.length; i++) {
      const v = actor.violations[i]
      if (v && (v as string) !== 'none') return true
    }
  }
  return false
}

export interface LaneComplianceSample {
  ruleKind: NpcLaneRuleKind
  laneCompliant: boolean
  encroachmentKind: LaneEncroachmentKind
  encroachOffset: number
}

export interface TwoWheelProfile {
  vehicleSubtype: VehicleSubtype
  violation: TrafficViolation
  violations: ActiveTrafficViolation[]
  violationMask: number
  laneCompliant: boolean
  encroachmentKind: LaneEncroachmentKind
  encroachOffset: number
}

export function clamp01(v: number): number {
  return Number.isFinite(v) ? Math.max(0, Math.min(1, v)) : 0
}

export function sampleNpcLaneCompliance(
  kind: 'person' | 'scooter' | 'car',
  random: () => number,
  policy?: TrafficViolationPolicy,
): LaneComplianceSample {
  const complianceRate = clamp01(policy?.laneComplianceRate ?? CITY_LANE_COMPLIANCE_RATE)
  const ruleKind: NpcLaneRuleKind = kind === 'person' ? 'sidewalk' : kind === 'scooter' ? 'nonmotor' : 'motor'
  if (random() < complianceRate) {
    return {ruleKind, laneCompliant: true, encroachmentKind: 'none', encroachOffset: 0}
  }
  if (kind === 'person') {
    return {ruleKind, laneCompliant: false, encroachmentKind: 'pedestrian_jaywalk', encroachOffset: 0}
  }
  if (kind === 'car') {
    return {
      ruleKind,
      laneCompliant: false,
      encroachmentKind: 'car_edge_encroach',
      encroachOffset: CAR_EDGE_ENCROACH_OFFSET,
    }
  }
  const allowSidewalk = policy?.allowSidewalkRiding !== false
  const sidewalkShare = clamp01(policy?.sidewalkShareInEncroach ?? 0.6)
  if (allowSidewalk && random() < sidewalkShare) {
    return {
      ruleKind,
      laneCompliant: false,
      encroachmentKind: 'scooter_on_sidewalk',
      encroachOffset: SCOOTER_SIDEWALK_ENCROACH_OFFSET,
    }
  }
  return {
    ruleKind,
    laneCompliant: false,
    encroachmentKind: 'scooter_on_motor_lane',
    encroachOffset: SCOOTER_MOTOR_ENCROACH_OFFSET,
  }
}

export function pickWeightedSecondary(
  pool: readonly {key: SecondaryTrafficViolation; weight: number}[],
  random: () => number,
): SecondaryTrafficViolation | undefined {
  let total = 0
  for (const item of pool) if (item.weight > 0) total += item.weight
  if (total <= 0) return undefined
  let roll = random() * total
  for (const item of pool) {
    if (item.weight <= 0) continue
    roll -= item.weight
    if (roll < 0) return item.key
  }
  for (let i = pool.length - 1; i >= 0; i--) {
    if (pool[i].weight > 0) return pool[i].key
  }
  return undefined
}

export function pickTwoWheelProfile(
  random: () => number,
  weights?: DutyViolationWeights,
  dutyActive = false,
  opts?: {
    allowWrongWay?: boolean
    nearModShop?: boolean
    approachingSignal?: boolean
    policy?: TrafficViolationPolicy
    storyOverride?: DutyStoryOverrideConfig | null
  },
): TwoWheelProfile {
  const story = opts?.storyOverride && opts.storyOverride.active !== false ? opts.storyOverride : undefined
  const policy = opts?.policy
  const effWeights = story?.weights ?? weights
  const complianceRate = clamp01(story?.laneComplianceRate ?? policy?.laneComplianceRate ?? CITY_LANE_COMPLIANCE_RATE)
  const encroachRate = 1 - complianceRate

  const rateFromWeights = (w: DutyViolationWeights): number | undefined => {
    const wNone = Math.max(0, w.none ?? 0)
    let wActive = 0
    for (const k of ALL_ACTIVE_TRAFFIC_VIOLATIONS) wActive += Math.max(0, w[k] ?? 0)
    const sum = wNone + wActive
    return sum > 0 ? clamp01(wActive / sum) : undefined
  }
  let violationRate: number
  if (story?.nonmotorViolationRate !== undefined) {
    violationRate = clamp01(story.nonmotorViolationRate)
  } else if (story?.weights) {
    violationRate = rateFromWeights(story.weights) ?? CITY_NONMOTOR_VIOLATION_RATE
  } else if (policy?.nonmotorViolationRate !== undefined) {
    violationRate = clamp01(policy.nonmotorViolationRate)
  } else if (weights) {
    violationRate = rateFromWeights(weights) ?? CITY_NONMOTOR_VIOLATION_RATE
  } else {
    violationRate = CITY_NONMOTOR_VIOLATION_RATE
  }

  const noHelmetRate = clamp01(
    story?.noHelmetGivenViolatorRate ?? policy?.noHelmetGivenViolatorRate ?? VIOLATOR_NO_HELMET_CONDITIONAL_RATE,
  )
  const stackRate = clamp01(
    story?.multiViolationStackRate ?? policy?.multiViolationStackRate ?? MULTI_VIOLATION_STACK_PROB,
  )
  const allowWrongWay =
    opts?.allowWrongWay !== false && story?.allowWrongWay !== false && policy?.allowWrongWay !== false
  const allowRedLightRun =
    story?.allowRedLightRun ??
    policy?.allowRedLightRun ??
    (effWeights ? (effWeights.red_light_run ?? 0) > 0 : !dutyActive && Boolean(opts?.approachingSignal))
  const storySidewalkW = story?.weights?.sidewalk_riding ?? 0
  const explicitSidewalkWeight =
    story?.sidewalkRidingWeight ??
    (storySidewalkW > 0 ? storySidewalkW : undefined) ??
    policy?.sidewalkRidingWeight ??
    (effWeights?.sidewalk_riding !== undefined && effWeights.sidewalk_riding > 0 ? effWeights.sidewalk_riding : 0)
  const allowSidewalk =
    story?.allowSidewalkRiding ??
    (story?.sidewalkRidingWeight !== undefined && story.sidewalkRidingWeight > 0 ? true : undefined) ??
    (storySidewalkW > 0 ? true : undefined) ??
    policy?.allowSidewalkRiding ??
    (explicitSidewalkWeight > 0 ? true : !dutyActive)
  const sidewalkShareInEncroach = clamp01(
    story?.sidewalkShareInEncroach ?? policy?.sidewalkShareInEncroach ?? (explicitSidewalkWeight > 0 ? 0.78 : 0.6),
  )

  const isViolator = random() < violationRate
  if (!isViolator) {
    const residualEncroach =
      violationRate < encroachRate && 1 - violationRate > 1e-9
        ? (encroachRate - violationRate) / (1 - violationRate)
        : 0
    const encroach = residualEncroach > 0 && random() < residualEncroach
    return {
      vehicleSubtype: random() < 0.72 ? 'ebike' : 'bicycle',
      violation: 'none',
      violations: [],
      violationMask: 0,
      laneCompliant: !encroach,
      encroachmentKind: encroach ? 'scooter_on_motor_lane' : 'none',
      encroachOffset: encroach ? SCOOTER_MOTOR_ENCROACH_OFFSET : 0,
    }
  }

  const picked: ActiveTrafficViolation[] = []
  let laneCompliant = true
  let encroachmentKind: LaneEncroachmentKind = 'none'
  let encroachOffset = 0

  // 1) 精确耦合三道守规率：若 violationRate >= encroachRate，全城 5% 越界全部从违规非机动车中精确按 encroachRate/violationRate 抽取
  const condEncroachProb = violationRate > 1e-9 ? Math.min(1, encroachRate / violationRate) : 0
  if (condEncroachProb > 0 && random() < condEncroachProb) {
    laneCompliant = false
    if (allowSidewalk && random() < sidewalkShareInEncroach) {
      encroachmentKind = 'scooter_on_sidewalk'
      encroachOffset = SCOOTER_SIDEWALK_ENCROACH_OFFSET
      picked.push('sidewalk_riding')
    } else {
      encroachmentKind = 'scooter_on_motor_lane'
      encroachOffset = SCOOTER_MOTOR_ENCROACH_OFFSET
    }
  }

  // 2) 未戴头盔硬指标：所有违规非机动车中严格按 noHelmetRate（默认 80%）包含 no_helmet
  const hasNoHelmet = random() < noHelmetRate
  if (hasNoHelmet) picked.push('no_helmet')

  // 3) 构造次级违章权重池（支持多维重叠叠加且保持车型互斥合法）
  const baseSec = dutyActive ? DEFAULT_DUTY_WEIGHTS : DEFAULT_AMBIENT_WEIGHTS
  const secOverride = story?.secondaryWeights ?? policy?.secondaryWeights
  const rawSecWeight = (k: SecondaryTrafficViolation): number => {
    if (secOverride && secOverride[k] !== undefined) return Math.max(0, secOverride[k]!)
    if (k === 'sidewalk_riding') {
      if (!allowSidewalk) return 0
      if (story?.sidewalkRidingWeight !== undefined) return Math.max(0, story.sidewalkRidingWeight)
      if (story?.weights && story.weights.sidewalk_riding !== undefined)
        return Math.max(0, story.weights.sidewalk_riding)
      if (policy?.sidewalkRidingWeight !== undefined) return Math.max(0, policy.sidewalkRidingWeight)
      if (effWeights) return Math.max(0, effWeights.sidewalk_riding ?? 0)
      return 0
    }
    if (effWeights) return Math.max(0, effWeights[k] ?? 0)
    return DEFAULT_SECONDARY_WEIGHTS[k] ?? Math.max(0, baseSec[k] ?? 0)
  }

  let fixedSubtype: VehicleSubtype | undefined
  const buildPool = (current: readonly ActiveTrafficViolation[]) => {
    const has = (k: ActiveTrafficViolation) => current.includes(k)
    const isBicycleOnly = fixedSubtype === 'bicycle' || has('bike_double')
    const isEbikeOnly = fixedSubtype === 'ebike' || has('ebike_overload') || has('illegal_mod') || has('red_light_run')
    const candidates: {key: SecondaryTrafficViolation; weight: number}[] = []
    if (!isBicycleOnly && !has('ebike_overload')) {
      candidates.push({key: 'ebike_overload', weight: rawSecWeight('ebike_overload')})
    }
    if (!isEbikeOnly && !has('bike_double')) {
      candidates.push({key: 'bike_double', weight: rawSecWeight('bike_double')})
    }
    if (!isBicycleOnly && !has('illegal_mod')) {
      const modMult = opts?.nearModShop && !effWeights && !secOverride ? 1.5 : 1
      candidates.push({key: 'illegal_mod', weight: rawSecWeight('illegal_mod') * modMult})
    }
    if (allowWrongWay && !has('wrong_way')) {
      candidates.push({key: 'wrong_way', weight: rawSecWeight('wrong_way')})
    }
    if (!isBicycleOnly && allowRedLightRun && !has('red_light_run')) {
      const sigMult = opts?.approachingSignal ? 1.8 : 1
      candidates.push({key: 'red_light_run', weight: rawSecWeight('red_light_run') * sigMult})
    }
    if (allowSidewalk && !has('sidewalk_riding')) {
      const swW = rawSecWeight('sidewalk_riding')
      if (swW > 0) candidates.push({key: 'sidewalk_riding', weight: swW})
    }
    return candidates
  }

  const pushSecondary = (choice: SecondaryTrafficViolation) => {
    if (!picked.includes(choice)) picked.push(choice)
    if (choice === 'bike_double') fixedSubtype = 'bicycle'
    else if (choice === 'ebike_overload' || choice === 'illegal_mod' || choice === 'red_light_run') {
      fixedSubtype = 'ebike'
    }
    if (choice === 'sidewalk_riding') {
      laneCompliant = false
      encroachmentKind = 'scooter_on_sidewalk'
      encroachOffset = SCOOTER_SIDEWALK_ENCROACH_OFFSET
    }
  }

  if (picked.length === 0) {
    // 20% 未含 no_helmet 且未走人行道：必选 1 项次级违章，再按概率叠加第 2 项
    const first = pickWeightedSecondary(buildPool(picked), random)
    if (first) {
      pushSecondary(first)
    } else {
      // 极端全 0 权重兜底（绝不添加 no_helmet 破坏 80% 条件概率）
      pushSecondary(allowWrongWay ? 'wrong_way' : 'ebike_overload')
    }
    if (random() < SECONDARY_VIOLATION_STACK_PROB) {
      const second = pickWeightedSecondary(buildPool(picked), random)
      if (second) pushSecondary(second)
    }
  } else {
    // 已有 no_helmet 或 sidewalk_riding：按 stackRate 叠加次级违章，支持 2~3 项重叠
    if (random() < stackRate) {
      const extra1 = pickWeightedSecondary(buildPool(picked), random)
      if (extra1) {
        pushSecondary(extra1)
        if (random() < SECONDARY_VIOLATION_STACK_PROB) {
          const extra2 = pickWeightedSecondary(buildPool(picked), random)
          if (extra2) pushSecondary(extra2)
        }
      }
    }
  }

  const ordered = sortTrafficViolations(picked)
  const primary = ordered[0] ?? 'none'
  const violationMask = encodeViolationMask(ordered)
  const vehicleSubtype: VehicleSubtype = fixedSubtype ?? (ordered.includes('bike_double') ? 'bicycle' : 'ebike')
  return {
    vehicleSubtype,
    violation: primary,
    violations: ordered,
    violationMask,
    laneCompliant,
    encroachmentKind,
    encroachOffset,
  }
}
