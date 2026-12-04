/**
 * 三圈 LOD 判定与流式追踪（L0 纯逻辑，零 THREE / DOM，ARCHITECTURE D4）：
 * - 距离以玩家脚底（非相机）到簇外接圆边界为准；
 * - 进出圈滞回 ±12 m（桌面）/ ±10 m（移动），消除边界抖动；
 * - 中圈簇偏离相机前向 > 110° 持续 > 3 s 降为远圈省内存，近圈不因转头降级；
 * - 近圈外缘 + prefetch（25 m）内标记预取；状态显式传入与返回，便于单测。
 */
import type { XZ } from '../survey.ts'
import { MLD_RING_RADII, type LodRing, type MldTier, type Residency, type RingRadii, type StreamView } from './types.ts'

/** 中圈视线背后降级判定角（度，偏离相机前向大于该角视为在背后）。 */
export const BEHIND_DEMOTE_DEG = 110
/** 中圈在视线背后超过该时长（秒）后降为远圈。 */
export const BEHIND_DEMOTE_S = 3.0
/** 视线前方加权半角（度，用于作业优先级 ×2）。 */
export const FRONT_CONE_DEG = 90

const COS_BEHIND = Math.cos((BEHIND_DEMOTE_DEG * Math.PI) / 180)
const COS_FRONT = Math.cos((FRONT_CONE_DEG * Math.PI) / 180)

/** 参与判圈的流式目标几何（外接圆）。 */
export interface RingTarget {
  readonly center: XZ
  readonly radius: number
}

/** 带 key 的流式目标（供批量追踪使用）。 */
export interface KeyedRingTarget extends RingTarget {
  readonly key: string
}

/** 单个簇的显式判圈状态（纯不可变值对象）。 */
export interface RingState {
  /** 仅由距离 + 滞回决定的圈层（不受视线背后临时降级影响）。 */
  readonly distanceRing: LodRing
  /** 最终有效圈层（中圈背后超时会压为 'far'）。 */
  readonly ring: LodRing
  /** 玩家脚底到簇外接圆边界的距离（米，圆内为 0）。 */
  readonly dist: number
  /** 连续位于视线背后（> 110°）的累计时长（秒）。 */
  readonly behindS: number
  /** 是否处于近圈预取带（未在近圈且距离 ≤ near + prefetch）。 */
  readonly prefetchNear: boolean
  /** 簇中心是否位于相机前半球视野内（≤ 90°）。 */
  readonly inFront: boolean
  /** 是否因视线背后超时正处于降级状态。 */
  readonly demotedBehind: boolean
}

export interface RingTracker {
  readonly tier: MldTier
  readonly radii: RingRadii
  /** 纯函数式步进：显式传入旧状态表，返回新状态表，不修改内部状态。 */
  step(
    prev: ReadonlyMap<string, RingState>,
    targets: readonly KeyedRingTarget[],
    view: StreamView,
    dt: number,
    radiiOverride?: Partial<RingRadii>,
  ): Map<string, RingState>
  /** 有状态便捷更新：推进内部状态表并返回只读视图。 */
  update(
    targets: readonly KeyedRingTarget[],
    view: StreamView,
    dt: number,
    radiiOverride?: Partial<RingRadii>,
  ): ReadonlyMap<string, RingState>
  get(key: string): RingState | undefined
  snapshot(): ReadonlyMap<string, RingState>
  reset(): void
}

function resolveRadii(tierOrRadii: MldTier | RingRadii = 'desktop'): RingRadii {
  return typeof tierOrRadii === 'string' ? MLD_RING_RADII[tierOrRadii] : tierOrRadii
}

/** 玩家脚底 (x, z) 到簇外接圆边界的距离（米）。 */
export function circleDistance(x: number, z: number, target: RingTarget): number {
  const d = Math.hypot(x - target.center[0], z - target.center[1]) - target.radius
  return d > 0 ? d : 0
}

/** 簇中心相对相机前向的水平夹角余弦（相机朝向约定同 contract.ts：(-sin yaw, -cos yaw)）。 */
export function viewForwardCos(view: Pick<StreamView, 'camX' | 'camZ' | 'yaw'>, center: XZ): number {
  const vx = center[0] - view.camX
  const vz = center[1] - view.camZ
  const len = Math.hypot(vx, vz)
  if (len < 1e-6) return 1
  const fx = -Math.sin(view.yaw)
  const fz = -Math.cos(view.yaw)
  const cos = (vx * fx + vz * fz) / len
  return Math.max(-1, Math.min(1, cos))
}

/** 簇中心偏离相机前向的水平夹角（度，[0, 180]）。 */
export function viewAngleDeg(view: Pick<StreamView, 'camX' | 'camZ' | 'yaw'>, center: XZ): number {
  return (Math.acos(viewForwardCos(view, center)) * 180) / Math.PI
}

/**
 * 纯距离 + ±hysteresis 滞回判圈：
 * - 首次判定（prev === 'none'）：d ≤ near → near，d ≤ mid → mid，否则 far；
 * - 已在某圈时：向内切圈阈值减 hysteresis，向外切圈阈值加 hysteresis，避免在临界线反复抖动。
 */
export function classifyRingDistance(dist: number, prev: Residency, radii: RingRadii): LodRing {
  const h = radii.hysteresis
  const nearIn = Math.max(0, radii.near - h)
  const nearOut = radii.near + h
  const midIn = Math.max(nearIn, radii.mid - h)
  const midOut = radii.mid + h

  if (prev === 'none') {
    if (dist <= radii.near) return 'near'
    if (dist <= radii.mid) return 'mid'
    return 'far'
  }
  if (prev === 'near') {
    if (dist <= nearOut) return 'near'
    if (dist <= midOut) return 'mid'
    return 'far'
  }
  if (prev === 'mid') {
    if (dist < nearIn) return 'near'
    if (dist <= midOut) return 'mid'
    return 'far'
  }
  if (dist < nearIn) return 'near'
  if (dist < midIn) return 'mid'
  return 'far'
}

/**
 * 单簇完整判圈（纯函数，状态显式传入并返回）：
 * - 合并距离滞回、中圈视线背后计时降级与近圈预取标记。
 */
export function classifyRing(
  target: RingTarget,
  view: StreamView,
  prev: RingState | Residency | null = null,
  dt = 0,
  tierOrRadii: MldTier | RingRadii = 'desktop',
): RingState {
  const radii = resolveRadii(tierOrRadii)
  const safeDt = dt > 0 && Number.isFinite(dt) ? dt : 0
  const dist = circleDistance(view.x, view.z, target)

  const prevDistRing: Residency =
    prev === null ? 'none' : typeof prev === 'string' ? prev : prev.distanceRing
  const prevBehindS = prev !== null && typeof prev !== 'string' ? prev.behindS : 0

  const distanceRing = classifyRingDistance(dist, prevDistRing, radii)
  const cosFwd = viewForwardCos(view, target.center)
  const inFront = cosFwd >= COS_FRONT
  const isBehind = cosFwd < COS_BEHIND

  let behindS = 0
  let ring: LodRing = distanceRing
  let demotedBehind = false

  // 近圈绝不因转头降级；仅中圈在视线背后 > 110° 持续超过 3 s 后降为远圈
  if (distanceRing === 'mid') {
    if (isBehind) {
      behindS = prevBehindS + safeDt
      if (behindS >= BEHIND_DEMOTE_S) {
        ring = 'far'
        demotedBehind = true
      }
    } else {
      behindS = 0
    }
  }

  const prefetchNear = ring !== 'near' && dist <= radii.near + radii.prefetch

  return {
    distanceRing,
    ring,
    dist,
    behindS,
    prefetchNear,
    inFront,
    demotedBehind,
  }
}

const RING_WEIGHT: Readonly<Record<LodRing, number>> = {
  near: 4,
  mid: 2,
  far: 1,
}

/**
 * 生成器作业 / 预算调度优先级（ARCHITECTURE D4）：
 * 优先级 = 圈权重 × (1 / max(1, dist)) × (视线前方 ? 2 : 1)。
 */
export function streamPriority(
  state: Pick<RingState, 'ring' | 'dist' | 'inFront' | 'prefetchNear'>,
  landmarkWeight = 1,
): number {
  const baseWeight = state.prefetchNear && state.ring !== 'near' ? 3 : RING_WEIGHT[state.ring]
  const invDist = 1 / Math.max(1, state.dist)
  const frontMul = state.inFront ? 2 : 1
  return baseWeight * invDist * frontMul * landmarkWeight
}

/** 创建三圈追踪器：支持纯函数式 step(prevMap, ...) 与便捷内部状态 update(...)。 */
export function createRingTracker(tier: MldTier = 'desktop', customRadii?: Partial<RingRadii>): RingTracker {
  const base = MLD_RING_RADII[tier]
  const radii: RingRadii = customRadii ? { ...base, ...customRadii } : base
  let states = new Map<string, RingState>()

  const step: RingTracker['step'] = (prev, targets, view, dt, radiiOverride) => {
    const activeRadii: RingRadii = radiiOverride ? { ...radii, ...radiiOverride } : radii
    const next = new Map<string, RingState>()
    for (const target of targets) {
      const p = prev.get(target.key) ?? null
      next.set(target.key, classifyRing(target, view, p, dt, activeRadii))
    }
    return next
  }

  const update: RingTracker['update'] = (targets, view, dt, radiiOverride) => {
    states = step(states, targets, view, dt, radiiOverride)
    return states
  }

  return {
    tier,
    radii,
    step,
    update,
    get: key => states.get(key),
    snapshot: () => new Map(states),
    reset: () => {
      states = new Map()
    },
  }
}
