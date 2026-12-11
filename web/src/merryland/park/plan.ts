/**
 * 笑满天「规划系」压缩变换唯一出口（纯逻辑模块，零 THREE / DOM 依赖）。
 *
 * PLAN_ENABLED = false 时全 API 恒等零开销（不触发场求解）；
 * enabled = true 时惰性求解一次调和位移场并缓存变换结果。
 */
import {
  SURVEY,
  SURVEY_BRIDGES,
  SURVEY_POIS,
  bridgeAxis,
  distToSegment,
  insideRing,
  type Ring,
  type SurveyBridgeId,
  type SurveyPoi,
  type XZ,
} from './survey.ts'
import type { MldZoneId } from '../contract.ts'
import {
  DEFAULT_FIELD_FRAME,
  diagnosePlan,
  sampleField,
  solveField,
  type FieldConstraints,
  type FieldFrame,
  type PlanDiagnosis,
  type PlanField,
} from './plan/field.ts'
import {
  HONGTIANLEI_PLAN_FROM,
  HONGTIANLEI_PLAN_TO,
  PLAN_ANCHORS,
  PLAN_ANCHORS_V0,
  PLAN_BOUNDARY_SCALE,
  PLAN_PINS,
  PLAN_PIVOT,
  PLAN_PROFILE,
  PLAN_PROFILE_V0,
  PLAN_TERRAIN_SURVEY,
  RAFTING_PLAN_FROM,
  rigidRing,
  type PlanAnchor,
  type PlanProfile,
  type PlanTerrain,
} from './plan/anchors.ts'

export { diagnosePlan }
export type { PlanAnchor, PlanProfile, PlanTerrain, FieldFrame, FieldConstraints, PlanField, PlanDiagnosis }

/** 回滚总开关：R1b-3 起打开（新总图 PLAN_ANCHORS）；置 false 即回到恒等 1:1 测绘系。 */
export const PLAN_ENABLED: boolean = true

export interface SurveyLike {
  readonly eastMainland: Ring
  readonly westIsland: Ring
  readonly parkingLot: Ring
  readonly linghuOuter: Ring
  readonly raftingChannel: Ring
  readonly raftingOuter: Ring
  readonly hongtianlei: Ring
  readonly mantuoluoWalk: Ring
  readonly woods: readonly Ring[]
  readonly internalRoads: readonly Ring[]
  readonly s202Roads: readonly Ring[]
  readonly entrance: { readonly x: number; readonly z: number }
}

export interface PlanBridge {
  readonly id: SurveyBridgeId
  readonly a: XZ
  readonly b: XZ
  readonly lengthM: number
  readonly deckY?: number | undefined
  readonly ramp?: number | undefined
  readonly pavilions?: number | undefined
}

export interface PlanApi {
  P(x: number, z: number): XZ
  Pline(pts: readonly XZ[], o?: { densify?: number | undefined; chaikin?: number | undefined }): XZ[]
  Pring(ring: readonly XZ[]): XZ[]
  Pyaw(x: number, z: number, yaw: number): number
  jacobianAt(x: number, z: number): { det: number; rot: number }
  readonly PLAN: SurveyLike
  readonly PLAN_POIS: readonly SurveyPoi[]
  readonly PLAN_BRIDGES: readonly PlanBridge[]
  readonly PLAN_TERRAIN: PlanTerrain
  /** 规划系分区；陆地外返回 null。`anyGround` 时不做陆地判定（水面、岛、桥头也按最近片区种子归区）。 */
  zoneOfPlan(x: number, z: number, opt?: { anyGround?: boolean | undefined }): MldZoneId | null
}

const SURVEY_BRIDGE_META: Readonly<
  Record<SurveyBridgeId, { deckY: number; rampSurvey: number; rampPlan: number; pavilions?: number | undefined }>
> = {
  windRainDong: { deckY: 7.6, rampSurvey: 14, rampPlan: 13, pavilions: 5 },
  nineArch: { deckY: 3.0, rampSurvey: 7, rampPlan: 7 },
  rainbow: { deckY: 1.9, rampSurvey: 12, rampPlan: 8 },
  emeraldBay: { deckY: 1.6, rampSurvey: 6, rampPlan: 6 },
  canyonRafting: { deckY: 1.4, rampSurvey: 5, rampPlan: 5 },
}

const ZONE_IDS: readonly Exclude<MldZoneId, 'bridge'>[] = [
  'gate',
  'china',
  'west',
  'dream',
  'pirate',
  'pacific',
  'europe',
  'mantuoluo',
]

/** 判定 POI 在桥上的距桥轴阈值（m）。 */
const POI_ON_BRIDGE_M = 6

/** 点到折线最近点：返回距离与按弧长归一化的参数 t ∈ [0, 1]。 */
function projectOnPolyline(pts: readonly XZ[], x: number, z: number): { dist: number; t: number } {
  let total = 0
  for (let i = 0; i < pts.length - 1; i++) total += Math.hypot(pts[i + 1][0] - pts[i][0], pts[i + 1][1] - pts[i][1])
  let best = Infinity
  let bestS = 0
  let acc = 0
  for (let i = 0; i < pts.length - 1; i++) {
    const [ax, az] = pts[i]
    const dx = pts[i + 1][0] - ax
    const dz = pts[i + 1][1] - az
    const len2 = dx * dx + dz * dz
    const len = Math.sqrt(len2)
    const u = len2 > 0 ? Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / len2)) : 0
    const d = Math.hypot(ax + dx * u - x, az + dz * u - z)
    if (d < best) {
      best = d
      bestS = acc + u * len
    }
    acc += len
  }
  return { dist: best, t: total > 0 ? bestS / total : 0 }
}

function densifyOpen(pts: readonly XZ[], maxStep: number): XZ[] {
  if (pts.length <= 1 || !(maxStep > 0)) return pts.map(([x, z]): XZ => [x, z])
  const out: XZ[] = []
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i]
    const b = pts[i + 1]
    const segs = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / maxStep))
    for (let k = 0; k < segs; k++) {
      const t = k / segs
      out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t])
    }
  }
  const last = pts[pts.length - 1]
  out.push([last[0], last[1]])
  return out
}

function chaikinOpen(pts: readonly XZ[], passes: number): XZ[] {
  let cur: XZ[] = pts.map(([x, z]): XZ => [x, z])
  for (let p = 0; p < passes; p++) {
    if (cur.length <= 2) break
    const next: XZ[] = [cur[0]]
    for (let i = 0; i < cur.length - 1; i++) {
      const a = cur[i]
      const b = cur[i + 1]
      next.push([0.75 * a[0] + 0.25 * b[0], 0.75 * a[1] + 0.25 * b[1]])
      next.push([0.25 * a[0] + 0.75 * b[0], 0.25 * a[1] + 0.75 * b[1]])
    }
    next.push(cur[cur.length - 1])
    cur = next
  }
  return cur
}

function densifyClosed(openPts: readonly XZ[], maxStep: number): XZ[] {
  const n = openPts.length
  if (n === 0) return []
  const out: XZ[] = []
  for (let i = 0; i < n; i++) {
    const a = openPts[i]
    const b = openPts[(i + 1) % n]
    const segs = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / maxStep))
    for (let k = 0; k < segs; k++) {
      const t = k / segs
      out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t])
    }
  }
  return out
}

function chaikinClosed(openPts: readonly XZ[], passes: number): XZ[] {
  let cur: XZ[] = openPts.map(([x, z]): XZ => [x, z])
  for (let p = 0; p < passes; p++) {
    const n = cur.length
    if (n < 3) break
    const next: XZ[] = []
    for (let i = 0; i < n; i++) {
      const a = cur[i]
      const b = cur[(i + 1) % n]
      next.push([0.75 * a[0] + 0.25 * b[0], 0.75 * a[1] + 0.25 * b[1]])
      next.push([0.25 * a[0] + 0.75 * b[0], 0.25 * a[1] + 0.75 * b[1]])
    }
    cur = next
  }
  return cur
}

function simplifyDP(pts: readonly XZ[], tol: number): XZ[] {
  const n = pts.length
  if (n <= 2) return pts.map(([x, z]): XZ => [x, z])
  const keep = new Uint8Array(n)
  keep[0] = 1
  keep[n - 1] = 1
  const stack: [number, number][] = [[0, n - 1]]
  while (stack.length > 0) {
    const [lo, hi] = stack.pop()!
    if (hi - lo <= 1) continue
    const ax = pts[lo][0]
    const az = pts[lo][1]
    const bx = pts[hi][0]
    const bz = pts[hi][1]
    let maxD = -1
    let idx = -1
    for (let i = lo + 1; i < hi; i++) {
      const d = distToSegment(pts[i][0], pts[i][1], ax, az, bx, bz)
      if (d > maxD) {
        maxD = d
        idx = i
      }
    }
    if (maxD > tol && idx !== -1) {
      keep[idx] = 1
      stack.push([lo, idx], [idx, hi])
    }
  }
  const out: XZ[] = []
  for (let i = 0; i < n; i++) if (keep[i]) out.push(pts[i])
  return out
}

function simplifyClosedDP(openPts: readonly XZ[], tol: number): XZ[] {
  const n = openPts.length
  if (n <= 4) return openPts.map(([x, z]): XZ => [x, z])
  let farIdx = 1
  let maxD2 = -1
  const x0 = openPts[0][0]
  const z0 = openPts[0][1]
  for (let i = 1; i < n; i++) {
    const dx = openPts[i][0] - x0
    const dz = openPts[i][1] - z0
    const d2 = dx * dx + dz * dz
    if (d2 > maxD2) {
      maxD2 = d2
      farIdx = i
    }
  }
  const half1 = openPts.slice(0, farIdx + 1)
  const half2 = [...openPts.slice(farIdx), openPts[0]]
  const s1 = simplifyDP(half1, tol)
  const s2 = simplifyDP(half2, tol)
  const merged: XZ[] = [...s1.slice(0, -1), ...s2.slice(0, -1)]
  return merged.length >= 3 ? merged : openPts.slice(0, 3)
}

function buildSurveyBridges(): readonly PlanBridge[] {
  return SURVEY_BRIDGES.map(sb => {
    const ax = bridgeAxis(sb.id)
    const meta = SURVEY_BRIDGE_META[sb.id]
    const base: PlanBridge = {
      id: sb.id,
      a: ax[0],
      b: ax[ax.length - 1],
      lengthM: sb.lengthM,
      deckY: meta.deckY,
      ramp: meta.rampSurvey,
    }
    return meta.pavilions !== undefined ? { ...base, pavilions: meta.pavilions } : base
  })
}

export function createPlan(o: {
  enabled: boolean
  anchors?: readonly PlanAnchor[] | undefined
  frame?: FieldFrame | undefined
  boundaryScale?: number | undefined
  /** 配套数据（分区种子 / 地形 / 漂流缩放 / 峡谷桥长）；缺省：V0 锚点配 V0，其余配 R1b-3 新总图。 */
  profile?: PlanProfile | undefined
}): PlanApi {
  if (!o.enabled) {
    const surveyBridges = buildSurveyBridges()
    const P = (x: number, z: number): XZ => [x, z]
    const Pline = (pts: readonly XZ[], opt?: { densify?: number | undefined; chaikin?: number | undefined }): XZ[] => {
      let out: XZ[] = opt?.densify ? densifyOpen(pts, opt.densify) : pts.map(([x, z]): XZ => [x, z])
      if (opt?.chaikin) out = chaikinOpen(out, opt.chaikin)
      return out
    }
    const Pring = (ring: readonly XZ[]): XZ[] => ring.map(([x, z]): XZ => [x, z])
    const Pyaw = (_x: number, _z: number, yaw: number): number => yaw
    const jacobianAt = (_x: number, _z: number): { det: number; rot: number } => ({ det: 1, rot: 0 })
    const zoneOfPlan = (_x: number, _z: number): MldZoneId | null => null

    return {
      P,
      Pline,
      Pring,
      Pyaw,
      jacobianAt,
      PLAN: SURVEY,
      PLAN_POIS: SURVEY_POIS,
      PLAN_BRIDGES: surveyBridges,
      PLAN_TERRAIN: PLAN_TERRAIN_SURVEY,
      zoneOfPlan,
    }
  }

  const anchors = o.anchors ?? PLAN_ANCHORS
  const profile = o.profile ?? (anchors === PLAN_ANCHORS_V0 ? PLAN_PROFILE_V0 : PLAN_PROFILE)
  const RAFT_SCALE = profile.raftingScale
  const frame = o.frame ?? DEFAULT_FIELD_FRAME
  const boundaryScale = o.boundaryScale !== undefined ? o.boundaryScale : PLAN_BOUNDARY_SCALE
  const anchorById = new Map<string, PlanAnchor>()
  for (const a of anchors) anchorById.set(a.id, a)

  // 主种子（每区 1 个，id = 区名的锚点可覆盖）+ 地标子种子（anchor.zone）：最近种子所属片区即分区
  const seeds: [Exclude<MldZoneId, 'bridge'>, XZ][] = ZONE_IDS.map((zoneId): [Exclude<MldZoneId, 'bridge'>, XZ] => {
    const custom = zoneId === 'gate' ? undefined : anchorById.get(zoneId)
    return [zoneId, custom ? custom.to : profile.zoneSeeds[zoneId]]
  })
  for (const a of anchors) if (a.zone) seeds.push([a.zone, a.to])
  // R1b-5：分区子种子（只参与 zoneOfPlan 最近种子判定，不进位移场）——修翡翠湾码头误归 pacific。
  for (const s of profile.zoneSubSeeds ?? []) seeds.push([s.zone, s.at])

  let cachedField: PlanField | null = null
  const ensureField = (): PlanField => {
    if (!cachedField) {
      cachedField = solveField(
        {
          anchors,
          pins: PLAN_PINS,
          pivot: PLAN_PIVOT,
          boundaryScale,
        },
        frame,
      )
    }
    return cachedField
  }

  const P = (x: number, z: number): XZ => {
    const [u, v] = sampleField(ensureField(), x, z)
    return [x + u, z + v]
  }

  const Pline = (pts: readonly XZ[], opt?: { densify?: number | undefined; chaikin?: number | undefined }): XZ[] => {
    const dense = opt?.densify ? densifyOpen(pts, opt.densify) : pts
    let mapped: XZ[] = dense.map(([x, z]): XZ => P(x, z))
    if (opt?.chaikin) mapped = chaikinOpen(mapped, opt.chaikin)
    return mapped
  }

  const Pring = (ring: readonly XZ[]): XZ[] => {
    if (ring.length < 3) return ring.map(([x, z]): XZ => P(x, z))
    const closed = Math.hypot(ring[0][0] - ring[ring.length - 1][0], ring[0][1] - ring[ring.length - 1][1]) < 1e-6
    const openSrc = closed ? ring.slice(0, -1) : ring
    if (openSrc.length < 3) return ring.map(([x, z]): XZ => P(x, z))
    const dense = densifyClosed(openSrc, 4)
    const mapped: XZ[] = dense.map(([x, z]): XZ => P(x, z))
    const smoothed = chaikinClosed(mapped, 2)
    const simplified = simplifyClosedDP(smoothed, 0.3)
    if (closed) {
      const first: XZ = [simplified[0][0], simplified[0][1]]
      return [...simplified, first]
    }
    return simplified
  }

  /**
   * 中心差分（h = 0.5 m，总跨度 1 m；边界处自动内缩保距）求雅可比矩阵 J = ∂P/∂(x,z)。
   * 宿主 yaw 约定：视线方向为 (−sin yaw, −cos yaw)，纯旋转 R(θ) = [[cos θ, sin θ], [−sin θ, cos θ]]，
   * 对应 2×2 极分解 J = R(θ)·S 的旋转角为 θ = atan2(J_xz − J_zx, J_xx + J_zz)。
   */
  const jacobianAt = (x: number, z: number): { det: number; rot: number } => {
    const xMax = frame.x0 + (frame.nx - 1) * frame.step
    const zMax = frame.z0 + (frame.nz - 1) * frame.step
    const h = 0.5
    const xLo = Math.max(frame.x0, x - h)
    const xHi = Math.min(xMax, x + h)
    const zLo = Math.max(frame.z0, z - h)
    const zHi = Math.min(zMax, z + h)
    const dx = xHi - xLo || 1
    const dz = zHi - zLo || 1
    const pxp = P(xHi, z)
    const pxm = P(xLo, z)
    const pzp = P(x, zHi)
    const pzm = P(x, zLo)
    const jxx = (pxp[0] - pxm[0]) / dx
    const jzx = (pxp[1] - pxm[1]) / dx
    const jxz = (pzp[0] - pzm[0]) / dz
    const jzz = (pzp[1] - pzm[1]) / dz
    const det = jxx * jzz - jxz * jzx
    const rot = Math.atan2(jxz - jzx, jxx + jzz)
    return { det, rot }
  }

  const Pyaw = (x: number, z: number, yaw: number): number => yaw + jacobianAt(x, z).rot

  /** 漂流环 / 峡谷桥共用的相似变换落点：峡谷锚 to + s·(河道质心 − 峡谷锚 from)；无峡谷锚时取 profile 预置。 */
  const raftingTo = (): XZ => {
    const canyonAnchor = anchorById.get('canyon')
    return canyonAnchor
      ? [
          canyonAnchor.to[0] + (RAFTING_PLAN_FROM[0] - canyonAnchor.from[0]) * RAFT_SCALE,
          canyonAnchor.to[1] + (RAFTING_PLAN_FROM[1] - canyonAnchor.from[1]) * RAFT_SCALE,
        ]
      : profile.raftingTo
  }

  let cachedPlan: SurveyLike | null = null
  const ensurePlan = (): SurveyLike => {
    if (!cachedPlan) {
      const raftTo = raftingTo()
      const htlAnchor = anchorById.get('hongtianlei')
      const htlFrom = htlAnchor ? htlAnchor.from : HONGTIANLEI_PLAN_FROM
      const htlTo = htlAnchor ? htlAnchor.to : HONGTIANLEI_PLAN_TO
      const [ex, ez] = P(SURVEY.entrance.x, SURVEY.entrance.z)

      cachedPlan = {
        eastMainland: Pring(SURVEY.eastMainland),
        westIsland: Pring(SURVEY.westIsland),
        parkingLot: Pring(SURVEY.parkingLot),
        linghuOuter: Pring(SURVEY.linghuOuter),
        raftingChannel: rigidRing(SURVEY.raftingChannel, RAFTING_PLAN_FROM, raftTo, RAFT_SCALE),
        raftingOuter: rigidRing(SURVEY.raftingOuter, RAFTING_PLAN_FROM, raftTo, RAFT_SCALE),
        hongtianlei: rigidRing(SURVEY.hongtianlei, htlFrom, htlTo, 1),
        mantuoluoWalk: Pring(SURVEY.mantuoluoWalk),
        woods: SURVEY.woods.map(w => Pring(w)),
        internalRoads: SURVEY.internalRoads.map(r => Pline(r)),
        // R1b-5：S202 是园外国道，不过位移场（过 P 后在落客点 / 正门视野里被拧弯）；
        // 绘制处已按 outer() 裁掉园内段，测绘系直路与规划系园区不会叠画。
        s202Roads: SURVEY.s202Roads.map(r => r.map(([x, z]): XZ => [x, z])),
        entrance: { x: ex, z: ez },
      }
    }
    return cachedPlan
  }

  // 惰性代理对象：顶层解构 `export const PLAN = plan.PLAN` 不触发求解，读取具体几何字段时才计算
  const lazyPlan: SurveyLike = {
    get eastMainland() { return ensurePlan().eastMainland },
    get westIsland() { return ensurePlan().westIsland },
    get parkingLot() { return ensurePlan().parkingLot },
    get linghuOuter() { return ensurePlan().linghuOuter },
    get raftingChannel() { return ensurePlan().raftingChannel },
    get raftingOuter() { return ensurePlan().raftingOuter },
    get hongtianlei() { return ensurePlan().hongtianlei },
    get mantuoluoWalk() { return ensurePlan().mantuoluoWalk },
    get woods() { return ensurePlan().woods },
    get internalRoads() { return ensurePlan().internalRoads },
    get s202Roads() { return ensurePlan().s202Roads },
    get entrance() { return ensurePlan().entrance },
  }

  let cachedPois: readonly SurveyPoi[] | null = null
  const ensurePois = (): readonly SurveyPoi[] => {
    if (!cachedPois) {
      // 桥上的 POI 按测绘桥轴上的弧长比例落到规划桥面（桥在规划系是拉直、改长的，走位移场会偏离桥面）。
      const bridges = ensureBridges()
      cachedPois = SURVEY_POIS.map(poi => {
        for (const sb of SURVEY_BRIDGES) {
          const hit = projectOnPolyline(bridgeAxis(sb.id), poi.x, poi.z)
          if (hit.dist > POI_ON_BRIDGE_M) continue
          const pb = bridges.find(b => b.id === sb.id)
          if (!pb) break
          const x = pb.a[0] + (pb.b[0] - pb.a[0]) * hit.t
          const z = pb.a[1] + (pb.b[1] - pb.a[1]) * hit.t
          return { ...poi, x, z }
        }
        const [x, z] = P(poi.x, poi.z)
        return { ...poi, x, z }
      })
    }
    return cachedPois
  }

  let cachedBridges: readonly PlanBridge[] | null = null
  const ensureBridges = (): readonly PlanBridge[] => {
    if (!cachedBridges) {
      cachedBridges = SURVEY_BRIDGES.map(sb => {
        const ax = bridgeAxis(sb.id)
        const meta = SURVEY_BRIDGE_META[sb.id]
        let a: XZ
        let b: XZ
        if (sb.id === 'canyonRafting') {
          const moved = rigidRing([ax[0], ax[ax.length - 1]], RAFTING_PLAN_FROM, raftingTo(), RAFT_SCALE)
          const mx = 0.5 * (moved[0][0] + moved[1][0])
          const mz = 0.5 * (moved[0][1] + moved[1][1])
          const dx = moved[1][0] - moved[0][0]
          const dz = moved[1][1] - moved[0][1]
          const curLen = Math.hypot(dx, dz) || 1
          const halfTarget = profile.canyonLengthM / 2
          a = [mx - (dx / curLen) * halfTarget, mz - (dz / curLen) * halfTarget]
          b = [mx + (dx / curLen) * halfTarget, mz + (dz / curLen) * halfTarget]
        } else {
          const headA = anchorById.get(`${sb.id}:a`)
          const headB = anchorById.get(`${sb.id}:b`)
          a = headA ? headA.to : P(ax[0][0], ax[0][1])
          b = headB ? headB.to : P(ax[ax.length - 1][0], ax[ax.length - 1][1])
        }
        const lengthM = Math.hypot(b[0] - a[0], b[1] - a[1])
        const item: PlanBridge = {
          id: sb.id,
          a,
          b,
          lengthM,
          deckY: meta.deckY,
          ramp: meta.rampPlan,
        }
        return meta.pavilions !== undefined ? { ...item, pavilions: meta.pavilions } : item
      })
    }
    return cachedBridges
  }

  const zoneOfPlan = (x: number, z: number, opt?: { anyGround?: boolean | undefined }): MldZoneId | null => {
    const p = ensurePlan()
    const onLand =
      opt?.anyGround ||
      insideRing(p.eastMainland, x, z) ||
      insideRing(p.westIsland, x, z) ||
      insideRing(p.parkingLot, x, z) ||
      insideRing(p.mantuoluoWalk, x, z)
    if (!onLand) return null
    // 停车场随门区钉死（u ≡ 0），而中国城整体西移；纯最近种子会把停车场东段判给 china。
    if (insideRing(p.parkingLot, x, z)) return 'gate'

    let bestZone: Exclude<MldZoneId, 'bridge'> = 'gate'
    let bestD2 = Infinity
    for (let i = 0; i < seeds.length; i++) {
      const [zoneId, seed] = seeds[i]
      const dx = x - seed[0]
      const dz = z - seed[1]
      const d2 = dx * dx + dz * dz
      if (d2 < bestD2) {
        bestD2 = d2
        bestZone = zoneId
      }
    }
    return bestZone
  }

  return {
    P,
    Pline,
    Pring,
    Pyaw,
    jacobianAt,
    PLAN: lazyPlan,
    get PLAN_POIS() { return ensurePois() },
    get PLAN_BRIDGES() { return ensureBridges() },
    PLAN_TERRAIN: profile.terrain,
    zoneOfPlan,
  }
}

const defaultPlan = createPlan({ enabled: PLAN_ENABLED, anchors: PLAN_ANCHORS })

export const P = defaultPlan.P
export const Pline = defaultPlan.Pline
export const Pring = defaultPlan.Pring
export const Pyaw = defaultPlan.Pyaw
export const jacobianAt = defaultPlan.jacobianAt
export const PLAN = defaultPlan.PLAN
export const PLAN_POIS = defaultPlan.PLAN_POIS
export const PLAN_BRIDGES = defaultPlan.PLAN_BRIDGES
export const PLAN_TERRAIN = defaultPlan.PLAN_TERRAIN
export const zoneOfPlan = defaultPlan.zoneOfPlan
