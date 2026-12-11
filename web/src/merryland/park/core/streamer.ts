/**
 * 园区三圈流式加载器（L2 运行时，实现 types.ts 的 Streamer，按 D4 规范）：
 * - 判圈与预算规划委托 ./rings.ts 与 ./budget.ts；
 * - 生成器作业队列按 圈权重 × 1/距离 × 视线前方×2 排序，每 yield 检查性能时间预算（桌面 4 ms / 移动 3 ms）；
 * - 近圈半径 + 25 m 预取隐藏待命；近圈 LRU（桌面 8 / 移动 4）、中圈全缓存、远圈常驻；
 * - 互补 4×4 Bayer dither 交叉淡入（克隆材质借 customProgramCacheKey 共享 program，克隆按材质与方向池化复用、结束只归还，避免共享 program 被释放后反复重编）；
 * - ?verify 自动令 fadeS = 0；settle(view) 建完落点三圈并清零淡入；disposeAll() 与资源账本对账归零。
 */
import * as THREE from 'three'
import type { DisposeCounts } from '../../kit.ts'
import type { Animator } from '../build.ts'
import type { XZ } from '../survey.ts'
import type {
  BudgetCell,
  BudgetLayer,
  BudgetPlanner,
  LandBuildResult,
  LodRing,
  MldTier,
  PieceJob,
  Residency,
  RingDemand,
  RingPlan,
  RingRadii,
  StreamStats,
  StreamUnit,
  StreamView,
  Streamer,
  TierBudget,
} from './types.ts'
import { MLD_RING_RADII, MLD_TIER_BUDGET } from './types.ts'
import { planBudget as defaultPlanBudget } from './budget.ts'
import { classifyRing, viewForwardCos } from './rings.ts'
import { ResourceLedger, createResourceLedger } from './ledger.ts'
import { createTpCatchup, type TpCatchup } from './tp-catchup.ts'
import {
  BUDGET_LAYERS,
  DEFAULT_FRAME_BUDGET_MS,
  DITHER_PROGRAM_CACHE_TAG,
  NEAR_LRU_CAPACITY,
  NearLru,
  budgetFloor,
  budgetPriority,
  compareJobPriority,
  computeJobPriority,
  detectVerifyMode,
  emptyBudgetCost,
  fadeAlpha,
  injectDitherFragment,
  resolveFadeDuration,
  summarizeBudgetOver,
} from './streamer-logic.ts'

/** 与 park/build.ts 保持一致的水面倒影图层编号。 */
const REFLECT_LAYER = 1

/** 默认各档未构建前的粗略估算代价，用于首次预算规划。 */
const DEFAULT_ESTIMATED_COST: Readonly<Record<LodRing, BudgetCell>> = {
  near: { drawCalls: 3, triangles: 12_000 },
  mid: { drawCalls: 2, triangles: 2_500 },
  far: { drawCalls: 1, triangles: 600 },
}

// ── 与并行模块 ./rings.ts 对齐的最小判圈接口假设（见 NOTES） ─────────────

export interface RingTarget {
  readonly center: XZ
  readonly radius: number
  readonly rings: readonly LodRing[]
}

export interface RingState {
  readonly current: Residency
  readonly behindS: number
}

export interface RingDecision {
  readonly want: Residency
  readonly dist: number
  readonly prefetchNear: boolean
  readonly forwardCos: number
  readonly behindS: number
}

const RING_ORDER: readonly LodRing[] = ['near', 'mid', 'far']

/**
 * 适配 ./rings.ts 的 classifyRing：簇缺该圈表示时取更粗一档；更粗的都没有就退回簇里最粗的现有档
 * （12-09 主体不消失：没有远圈件的簇远处画它的中 / 近圈，不判 'none'；簇一圈都没有才 'none'）。
 */
export const defaultDecideRing = (target: RingTarget, view: StreamView, radii: RingRadii, state: RingState, dt: number): RingDecision => {
  const prev = state.current === 'none'
    ? null
    : { distanceRing: state.current, ring: state.current, dist: 0, behindS: state.behindS, prefetchNear: false, inFront: true, demotedBehind: false }
  const s = classifyRing(target, view, prev, dt, radii)
  let want: Residency = 'none'
  for (let k = RING_ORDER.indexOf(s.ring); k < RING_ORDER.length; k++) {
    if (target.rings.includes(RING_ORDER[k])) { want = RING_ORDER[k]; break }
  }
  if (want === 'none') {
    for (let k = RING_ORDER.length - 1; k >= 0; k--) {
      if (target.rings.includes(RING_ORDER[k])) { want = RING_ORDER[k]; break }
    }
  }
  return { want, dist: s.dist, prefetchNear: s.prefetchNear, forwardCos: viewForwardCos(view, target.center), behindS: s.behindS }
}

export type RingDecider = (
  target: RingTarget,
  view: StreamView,
  radii: RingRadii,
  state: RingState,
  dt: number,
) => RingDecision

/** 本地兼容扩展：若 produce 返回的 LandBuildResult 附带场景节点或额外自有资源，流式器自动接管挂接与入账。 */
export interface MountedBuildResult extends LandBuildResult {
  readonly object?: THREE.Object3D | null
  readonly ownedMaterials?: readonly THREE.Material[]
  readonly ownedTextures?: readonly THREE.Texture[]
  readonly ownedRenderTargets?: readonly THREE.WebGLRenderTarget[]
}

export interface StreamerOptions {
  readonly tier: MldTier
  /** 流式网格挂载父节点（可选；未传时仍管理 visible、材质切换与账本释放）。 */
  readonly root?: THREE.Object3D
  /** 共享资源账本（缺省内部创建）。 */
  readonly ledger?: ResourceLedger
  readonly radii?: RingRadii
  readonly budget?: TierBudget
  /** 是否开启无头验收确定模式（缺省从 location.search 检测 ?verify）。 */
  readonly verify?: boolean
  readonly frameBudgetMs?: number
  readonly nearLruCapacity?: number
  readonly planBudget?: BudgetPlanner
  readonly decideRing?: RingDecider
  /** 未构建档的预算估算函数（可选）。 */
  readonly estimateCost?: (unit: StreamUnit, ring: LodRing) => BudgetCell
  /** 当 LandBuildResult 未内联 object 字段时，由外部按 (unit, ring, result) 解析对应节点。 */
  readonly resolveObject?: (unit: StreamUnit, ring: LodRing, result: LandBuildResult) => THREE.Object3D | null
  /** settle() 单片推进时间（ms，默认 12；<= 0 时同步连续跑完）。 */
  readonly settleSliceMs?: number
  readonly now?: () => number
}

export interface ParkStreamer extends Streamer {
  readonly tier: MldTier
  readonly ledger: ResourceLedger
  readonly defaultBudgetMs: number
  /** 仅驱动当前驻留近圈的单元动画器（中圈冻结定格）。 */
  stepAnimators(t: number, dt: number, night: number): void
  /** 显示体检（__mldPerf.audit）：各簇驻留档 / 目标档，及此刻正在交叉淡入的网格（挂 dither 克隆属正常）。 */
  inspect(): { units: StreamUnitInfo[]; fadingMeshes: Set<THREE.Mesh>; fades: StreamFadeInfo[] }
  /**
   * 传送断点（core/tp-catchup.ts）：按新视点瞬时重判各簇——已建好的档直接切、没建好的旧件顶着（主体不消失），
   * 再在 msBudget 内按优先级（近圈 / 近处 / 视线前方先）补建；剩下的交给之后每帧 pump。返回剩余作业数。不走 rAF。
   */
  retarget(view: StreamView, msBudget: number): number
  /** 传送后分帧收敛状态（park.teleport 落地 / step 追赶预算与错帧放行）。 */
  readonly tp: TpCatchup
}

export interface StreamFadeInfo {
  readonly key: string
  readonly from: Residency
  readonly to: Residency
  readonly elapsed: number
  readonly duration: number
  readonly chain: number
}

export interface StreamUnitInfo {
  readonly key: string
  readonly cx: number
  readonly cz: number
  readonly r: number
  readonly resident: Residency
  readonly want: Residency
  readonly rings: readonly LodRing[]
}

// ── 内部数据结构 ─────────────────────────────────────────────────────────

interface BuiltPiece {
  readonly ring: LodRing
  readonly owner: string
  readonly object: THREE.Object3D | null
  readonly animators: readonly Animator[]
  readonly cost: BudgetCell
  /** 当本簇处于 near 且 reflect=true 时，该 mid 件仅对镜像相机可见。 */
  mirrorProxyOnly: boolean
}

interface QueuedJob {
  readonly id: string
  readonly unitKey: string
  readonly ring: LodRing
  readonly owner: string
  prefetch: boolean
  priority: number
  gen: PieceJob | null
}

interface MaterialSwap {
  readonly mesh: THREE.Mesh
  readonly original: THREE.Material | THREE.Material[]
}

interface ActiveFade {
  readonly unitKey: string
  readonly owner: string
  readonly fromRing: Residency
  readonly toRing: Residency
  /** 本次淡入借出的池化克隆（各自一个 alpha uniform，逐帧同步）。 */
  readonly borrowed: DitherLoan[]
  readonly swaps: MaterialSwap[]
  readonly duration: number
  elapsed: number
  /** 连环打断次数：上一次淡入没走完就被这次接上 +1（显示体检用：正常 0–2，持续涨 = 淡入走不完）。 */
  readonly chain: number
}

/** 池化的 dither 克隆：alpha uniform 在首次编译时绑进材质，复用时只改 value。 */
interface DitherClone {
  readonly mat: THREE.Material
  readonly alpha: { value: number }
}

interface DitherLoan {
  readonly base: THREE.Material
  readonly mode: -1 | 1
  readonly clone: DitherClone
}

/** 借 / 还 dither 克隆（streamer 闭包内的材质池）。 */
type DitherBorrow = (base: THREE.Material, mode: -1 | 1) => DitherClone

interface UnitRecord {
  readonly unit: StreamUnit
  readonly produce: (ring: LodRing) => PieceJob
  readonly pieces: Partial<Record<LodRing, BuiltPiece>>
  resident: Residency
  wantRing: Residency
  prefetchNear: boolean
  behindS: number
  lastDist: number
  lastForwardCos: number
}

/** dither 克隆池在资源账本里的 owner（常驻，disposeAll 释放）。 */
const DITHER_POOL_OWNER = 'dither-pool'
/** 克隆 → 原材质：网格上残留 / 同一淡入里重复遇到的克隆一律回溯原材质，绝不克隆克隆（否则缓存键逐次叠 '|dither'、每帧编新 program）。 */
const ditherBaseOf = new WeakMap<THREE.Material, THREE.Material>()
const ditherBase = (m: THREE.Material): THREE.Material => ditherBaseOf.get(m) ?? m
/** 显示体检：材质是不是流式淡入的 dither 克隆（淡入结束后还挂在网格上 = 残留抖点 / 隐形）。 */
export const isDitherClone = (m: THREE.Material): boolean => ditherBaseOf.has(m)

// ── Dither 材质克隆与着色器复用 ──────────────────────────────────────────

function createDitherClone(
  base: THREE.Material,
  alphaUniform: { value: number },
  mode: -1 | 1,
): THREE.Material {
  const clone = base.clone()
  ditherBaseOf.set(clone, base)
  const prevKey = typeof base.customProgramCacheKey === 'function' ? base.customProgramCacheKey() : ''
  const prevCompile = base.onBeforeCompile
  const modeUniform = { value: mode }

  // 固定 tag + 基础材质 key，确保同一种材质的淡入与淡出克隆完全复用同一 WebGLProgram。
  clone.customProgramCacheKey = () => (prevKey ? `${prevKey}|${DITHER_PROGRAM_CACHE_TAG}` : DITHER_PROGRAM_CACHE_TAG)
  clone.onBeforeCompile = (shader, renderer) => {
    if (typeof prevCompile === 'function') {
      prevCompile.call(clone, shader, renderer)
    }
    shader.uniforms.uDitherAlpha = alphaUniform
    shader.uniforms.uDitherMode = modeUniform
    shader.fragmentShader = injectDitherFragment(shader.fragmentShader)
  }
  if (clone instanceof THREE.ShaderMaterial) {
    clone.uniforms.uDitherAlpha = alphaUniform
    clone.uniforms.uDitherMode = modeUniform
  }
  clone.needsUpdate = true
  return clone
}

function applyDitherToTree(root: THREE.Object3D, mode: -1 | 1, borrow: DitherBorrow, loans: DitherLoan[], swaps: MaterialSwap[]): void {
  // 同一侧淡入/淡出内，相同基础材质只借一次。
  const side = new Map<THREE.Material, THREE.Material>()
  const take = (raw: THREE.Material): THREE.Material => {
    const mat = ditherBase(raw)
    let m = side.get(mat)
    if (!m) {
      const clone = borrow(mat, mode)
      loans.push({ base: mat, mode, clone })
      m = clone.mat
      side.set(mat, m)
    }
    return m
  }

  root.traverse(obj => {
    const mesh = obj as THREE.Mesh
    if (!mesh.isMesh || !mesh.material) return
    const orig = mesh.material
    // 记原材质（不是克隆）：新旧两档共用网格时第二次遇到的是第一次换上的克隆，还原必须回到原材质。
    swaps.push({ mesh, original: Array.isArray(orig) ? orig.map(ditherBase) : ditherBase(orig) })
    mesh.material = Array.isArray(orig) ? orig.map(take) : take(orig)
  })
}

// ── 网格图层与投影标记（按 D4 三圈表） ───────────────────────────────────

function applyRingFlags(
  root: THREE.Object3D,
  unit: StreamUnit,
  ring: LodRing,
  tier: MldTier,
  mirrorOnly = false,
): void {
  const cast = !mirrorOnly && ring === 'near' && tier === 'desktop' && unit.cast
  const reflect = mirrorOnly || (ring === 'mid' && unit.reflect) || ring === 'far'
  root.traverse(obj => {
    if ((obj as THREE.Mesh).isMesh) {
      obj.castShadow = cast
    }
    if (mirrorOnly) obj.layers.disable(0)
    else obj.layers.enable(0)
    if (reflect) obj.layers.enable(REFLECT_LAYER)
    else obj.layers.disable(REFLECT_LAYER)
  })
}

function nextFrameYield(): Promise<void> {
  if (typeof requestAnimationFrame === 'function') {
    return new Promise(resolve => requestAnimationFrame(() => resolve()))
  }
  return Promise.resolve()
}

function defaultSearch(): string {
  const loc = (globalThis as { location?: { search?: string } }).location
  return typeof loc?.search === 'string' ? loc.search : ''
}

function pieceOwnerKey(unitKey: string, ring: LodRing): string {
  return `piece:${unitKey}:${ring}`
}

function jobKey(unitKey: string, ring: LodRing): string {
  return `${unitKey}:${ring}`
}

// ── 流式器实现 ───────────────────────────────────────────────────────────

export function createStreamer(options: StreamerOptions): ParkStreamer {
  const tier = options.tier
  const root = options.root ?? null
  const ledger = options.ledger ?? createResourceLedger()
  const baseRadii = options.radii ?? MLD_RING_RADII[tier]
  const budget = options.budget ?? MLD_TIER_BUDGET[tier]
  const verify = options.verify ?? detectVerifyMode(defaultSearch())
  const fadeS = resolveFadeDuration(baseRadii.fadeS, verify)
  const radii: RingRadii = fadeS === baseRadii.fadeS ? baseRadii : { ...baseRadii, fadeS }
  const defaultBudgetMs = options.frameBudgetMs ?? DEFAULT_FRAME_BUDGET_MS[tier]
  const nearLru = new NearLru<string>(options.nearLruCapacity ?? NEAR_LRU_CAPACITY[tier])
  const planBudget: BudgetPlanner = options.planBudget ?? defaultPlanBudget
  const decideRing: RingDecider = options.decideRing ?? (defaultDecideRing as RingDecider)
  const settleSliceMs = options.settleSliceMs ?? 12
  const now = options.now ?? (() => performance.now())
  // retarget 在下方返回对象里；?verify 不启用（验收走同步 settle 的确定画面），?mldTp=0 关掉作 A/B 对照
  const tpOn = !verify && !/[?&]mldTp=0\b/.test(defaultSearch())
  const tp = createTpCatchup({ tier, enabled: tpOn, now, retarget: (view, ms) => api.retarget(view, ms) })

  const units = new Map<string, UnitRecord>()
  const jobs = new Map<string, QueuedJob>()
  const activeFades = new Map<string, ActiveFade>()

  // dither 克隆池：按 (基础材质, 方向) 复用，淡入结束只归还不释放。
  // 逐次克隆 + dispose 会让最后一个使用者带走共享 WebGLProgram，下一次淡入整套着色器重编
  // （真机实测每秒数十次 link，Metal 下每次几十毫秒 → 越逛越卡、主循环随之降 DPR 出马赛克）。
  // 池内克隆登记在账本 DITHER_POOL_OWNER 名下，disposeAll() 统一释放。
  const ditherFree = new Map<THREE.Material, [DitherClone[], DitherClone[]]>()
  const borrowDither: DitherBorrow = (base, mode) => {
    let lanes = ditherFree.get(base)
    if (!lanes) {
      lanes = [[], []]
      ditherFree.set(base, lanes)
    }
    const hit = lanes[mode < 0 ? 0 : 1].pop()
    if (hit) return hit
    const alpha = { value: fadeAlpha(0) }
    const mat = createDitherClone(base, alpha, mode)
    ledger.trackMaterial(DITHER_POOL_OWNER, mat, `dither:${base.name || base.type}`)
    return { mat, alpha }
  }

  let fadeSeq = 0
  let buildMsLastFrame = 0
  let lastPlan: RingPlan | null = null
  let lastView: StreamView | null = null
  let disposed = false

  const estimateCost = (rec: UnitRecord, ring: LodRing): BudgetCell => {
    const built = rec.pieces[ring]
    if (built) return built.cost
    if (options.estimateCost) return options.estimateCost(rec.unit, ring)
    return DEFAULT_ESTIMATED_COST[ring]
  }

  /** 同步 mid 倒影代理：近圈本身不进倒影，改用同簇 mid 代理只挂 REFLECT_LAYER。 */
  const syncMirrorProxy = (rec: UnitRecord): void => {
    const mid = rec.pieces.mid
    if (!mid || !mid.object) return
    const fade = activeFades.get(rec.unit.key)
    if (fade && (fade.fromRing === 'mid' || fade.toRing === 'mid')) return

    if (rec.resident === 'mid') {
      mid.mirrorProxyOnly = false
      applyRingFlags(mid.object, rec.unit, 'mid', tier, false)
      mid.object.visible = true
      return
    }
    if (rec.resident === 'near' && rec.unit.reflect) {
      mid.mirrorProxyOnly = true
      applyRingFlags(mid.object, rec.unit, 'mid', tier, true)
      mid.object.visible = true
      return
    }
    mid.mirrorProxyOnly = false
    applyRingFlags(mid.object, rec.unit, 'mid', tier, false)
    mid.object.visible = false
  }

  /** 恢复并结束单簇当前交叉淡入，释放全部临时克隆材质。 */
  const finishFade = (unitKey: string, hideOld = true): void => {
    const fade = activeFades.get(unitKey)
    if (!fade) return
    activeFades.delete(unitKey)

    for (const swap of fade.swaps) {
      swap.mesh.material = swap.original
    }
    for (const loan of fade.borrowed) ditherFree.get(loan.base)?.[loan.mode < 0 ? 0 : 1].push(loan.clone)

    const rec = units.get(unitKey)
    if (!rec) return
    if (hideOld && fade.fromRing !== 'none' && fade.fromRing !== fade.toRing) {
      const oldPiece = rec.pieces[fade.fromRing]
      if (oldPiece?.object) oldPiece.object.visible = false
    }
    if (fade.toRing !== 'none') {
      const newPiece = rec.pieces[fade.toRing]
      if (newPiece?.object) newPiece.object.visible = true
    }
    syncMirrorProxy(rec)
  }

  const finishAllFades = (): void => {
    for (const key of [...activeFades.keys()]) finishFade(key, true)
  }

  /** 切换单簇展示档（必要时启动互补 4×4 Bayer dither 交叉淡入）。 */
  const transitionTo = (rec: UnitRecord, nextRing: Residency, instant = false): void => {
    const prevRing = rec.resident
    // 淡入开始时 resident 已置为目标档：同一目标档每帧重申（update 每帧对每簇都调）必须让淡入接着走完。
    // 12-09 前这里会 finishFade 再按「同档→同档」重开，α 每帧回到 1 → 近件永远挂 dither 克隆（高帧率整件隐形、中帧率 1/16 点阵）。
    if (prevRing === nextRing && activeFades.has(rec.unit.key)) {
      if (instant) finishFade(rec.unit.key, true)
      return
    }
    if (prevRing === nextRing) {
      if (nextRing !== 'none') {
        const cur = rec.pieces[nextRing]
        if (cur?.object) cur.object.visible = true
      }
      syncMirrorProxy(rec)
      return
    }

    // 中断未完成的旧淡入，避免孤儿克隆材质残留。
    const chain = activeFades.has(rec.unit.key) ? activeFades.get(rec.unit.key)!.chain + 1 : 0
    if (activeFades.has(rec.unit.key)) {
      finishFade(rec.unit.key, true)
    }

    const oldPiece = prevRing !== 'none' ? rec.pieces[prevRing] : undefined
    const newPiece = nextRing !== 'none' ? rec.pieces[nextRing] : undefined
    if (nextRing === 'near' && newPiece) {
      nearLru.touch(rec.unit.key)
    }

    // 淡入起点若目标为 mid，先恢复主相机层确保双边参与交叉。
    if (newPiece?.object && nextRing === 'mid' && newPiece.mirrorProxyOnly) {
      newPiece.mirrorProxyOnly = false
      applyRingFlags(newPiece.object, rec.unit, 'mid', tier, false)
    }
    if (oldPiece?.object && prevRing === 'mid' && oldPiece.mirrorProxyOnly) {
      oldPiece.mirrorProxyOnly = false
      applyRingFlags(oldPiece.object, rec.unit, 'mid', tier, false)
    }

    const useFade = !instant && radii.fadeS > 0 && Boolean(oldPiece?.object || newPiece?.object)
    rec.resident = nextRing

    if (!useFade) {
      for (const r of ['near', 'mid', 'far'] as const) {
        const p = rec.pieces[r]
        if (p?.object) p.object.visible = r === nextRing
      }
      syncMirrorProxy(rec)
      return
    }

    const fadeOwner = `fade:${rec.unit.key}:${++fadeSeq}`
    const borrowed: DitherLoan[] = []
    const swaps: MaterialSwap[] = []

    if (oldPiece?.object) {
      oldPiece.object.visible = true
      applyDitherToTree(oldPiece.object, -1, borrowDither, borrowed, swaps)
    }
    if (newPiece?.object) {
      newPiece.object.visible = true
      applyDitherToTree(newPiece.object, 1, borrowDither, borrowed, swaps)
    }

    // 隐藏无关的第三档，防止叠画。
    for (const r of ['near', 'mid', 'far'] as const) {
      if (r === prevRing || r === nextRing) continue
      const p = rec.pieces[r]
      if (p?.object) p.object.visible = false
    }

    const a0 = fadeAlpha(0)
    for (const loan of borrowed) loan.clone.alpha.value = a0

    if (swaps.length === 0) {
      if (oldPiece?.object) oldPiece.object.visible = false
      if (newPiece?.object) newPiece.object.visible = true
      syncMirrorProxy(rec)
      return
    }

    activeFades.set(rec.unit.key, {
      unitKey: rec.unit.key,
      owner: fadeOwner,
      fromRing: prevRing,
      toRing: nextRing,
      borrowed,
      swaps,
      duration: radii.fadeS,
      elapsed: 0,
      chain,
    })
  }

  /** 计算不可被近圈 LRU 淘汰的单元集合（当前驻留、目标为近圈、正在预取或参与淡入）。 */
  const collectPinnedNear = (): Set<string> => {
    const pinned = new Set<string>()
    for (const rec of units.values()) {
      const k = rec.unit.key
      if (rec.resident === 'near' || rec.wantRing === 'near' || rec.prefetchNear) {
        pinned.add(k)
        continue
      }
      const fade = activeFades.get(k)
      if (fade && (fade.fromRing === 'near' || fade.toRing === 'near')) {
        pinned.add(k)
      }
    }
    return pinned
  }

  /** 释放单个已缓存的近圈件。 */
  const releaseNearPiece = (unitKey: string): void => {
    const rec = units.get(unitKey)
    if (!rec) return
    const piece = rec.pieces.near
    if (!piece) return
    delete rec.pieces.near
    if (piece.object) piece.object.removeFromParent()
    ledger.release(piece.owner)
    nearLru.delete(unitKey)
  }

  const pruneNearCache = (): void => {
    const evicted = nearLru.evict(collectPinnedNear())
    for (const k of evicted) releaseNearPiece(k)
  }

  /** 安全取消单个在途作业，释放可能已产生的半成品资源。 */
  const cancelJob = (id: string): void => {
    const job = jobs.get(id)
    if (!job) return
    jobs.delete(id)
    if (job.gen) {
      try {
        job.gen.return(undefined as unknown as LandBuildResult)
      } catch {
        // 生成器内部已终止时忽略。
      }
      job.gen = null
    }
    ledger.release(job.owner)
  }

  const enqueueJob = (rec: UnitRecord, ring: LodRing, prefetch: boolean, view: StreamView): void => {
    if (rec.pieces[ring]) return
    if (!rec.unit.rings.includes(ring)) return
    const id = jobKey(rec.unit.key, ring)
    const priority = computeJobPriority({
      ring,
      dist: rec.lastDist,
      center: rec.unit.center,
      camX: view.camX,
      camZ: view.camZ,
      yaw: view.yaw,
      prefetch,
    })
    const existing = jobs.get(id)
    if (existing) {
      // 若从预取升级为正式请求，保留生成器进度并提权。
      existing.prefetch = existing.prefetch && prefetch
      existing.priority = priority
      return
    }
    jobs.set(id, {
      id,
      unitKey: rec.unit.key,
      ring,
      owner: pieceOwnerKey(rec.unit.key, ring),
      prefetch,
      priority,
      gen: null,
    })
  }

  /** 完成单个作业并封装入缓存；若恰好为目标档则触发切换，否则隐藏待命。 */
  const completeJob = (job: QueuedJob, rawResult: LandBuildResult, instantTransition = false): void => {
    jobs.delete(job.id)
    const rec = units.get(job.unitKey)
    if (!rec || disposed) {
      ledger.release(job.owner)
      return
    }

    const result = rawResult as MountedBuildResult
    const obj = result.object ?? options.resolveObject?.(rec.unit, job.ring, rawResult) ?? null
    if (obj) {
      if (!obj.name) obj.name = `${rec.unit.key}:${job.ring}`
      applyRingFlags(obj, rec.unit, job.ring, tier, false)
      obj.visible = false
      if (root && !obj.parent) root.add(obj)
      ledger.trackObject(job.owner, obj, { geometries: true, materials: false, textures: false, label: obj.name })
    }
    if (result.ownedMaterials) {
      for (const m of result.ownedMaterials) ledger.trackMaterial(job.owner, m, `${job.owner}:mat`)
    }
    if (result.ownedTextures) {
      for (const t of result.ownedTextures) ledger.trackTexture(job.owner, t, `${job.owner}:tex`)
    }
    if (result.ownedRenderTargets) {
      for (const rt of result.ownedRenderTargets) ledger.trackRenderTarget(job.owner, rt, `${job.owner}:rt`)
    }

    const piece: BuiltPiece = {
      ring: job.ring,
      owner: job.owner,
      object: obj,
      animators: result.animators ?? [],
      cost: result.cost,
      mirrorProxyOnly: false,
    }
    rec.pieces[job.ring] = piece

    if (job.ring === 'near') {
      const evicted = nearLru.put(rec.unit.key, collectPinnedNear())
      for (const k of evicted) releaseNearPiece(k)
    }

    if (rec.wantRing === job.ring) {
      transitionTo(rec, job.ring, instantTransition)
    } else if (job.ring === 'mid') {
      syncMirrorProxy(rec)
    }
  }

  /** 选出当前优先级最高的作业（确定性平手决胜）。 */
  const pickNextJob = (): QueuedJob | null => {
    let best: QueuedJob | null = null
    for (const job of jobs.values()) {
      if (!best || compareJobPriority(
        { key: job.unitKey, ring: job.ring, priority: job.priority },
        { key: best.unitKey, ring: best.ring, priority: best.priority },
      ) < 0) {
        best = job
      }
    }
    return best
  }

  const advanceFades = (dt: number): void => {
    if (activeFades.size === 0 || dt <= 0) return
    for (const [unitKey, fade] of [...activeFades.entries()]) {
      fade.elapsed += dt
      const progress = fade.duration > 0 ? Math.min(1, fade.elapsed / fade.duration) : 1
      const a = fadeAlpha(progress)
      for (const loan of fade.borrowed) loan.clone.alpha.value = a
      if (progress >= 1) finishFade(unitKey, true)
    }
  }

  const pumpInternal = (msBudget: number, instantTransition: boolean): number => {
    if (disposed || jobs.size === 0 || msBudget <= 0) {
      buildMsLastFrame = 0
      return jobs.size
    }
    const t0 = now()
    while (jobs.size > 0) {
      const job = pickNextJob()
      if (!job) break
      const rec = units.get(job.unitKey)
      if (!rec) {
        cancelJob(job.id)
        continue
      }
      if (!job.gen) {
        job.gen = rec.produce(job.ring)
      }
      const step = job.gen.next()
      if (step.done) {
        job.gen = null
        completeJob(job, step.value, instantTransition)
      }
      // 生成器每次 yield 或完成后立即检查时间预算。
      if (now() - t0 >= msBudget) break
    }
    buildMsLastFrame = now() - t0
    return jobs.size
  }

  const updateInternal = (view: StreamView, dt: number, instantTransition = false): void => {
    if (disposed) return
    lastView = view
    const safeDt = Math.max(0, dt)
    const demands: RingDemand[] = []
    const decisions = new Map<string, RingDecision>()

    for (const rec of units.values()) {
      const decision = decideRing(
        { center: rec.unit.center, radius: rec.unit.radius, rings: rec.unit.rings },
        view,
        radii,
        { current: rec.resident, behindS: rec.behindS },
        safeDt,
      )
      rec.behindS = decision.behindS
      rec.lastDist = decision.dist
      rec.lastForwardCos = decision.forwardCos
      decisions.set(rec.unit.key, decision)

      const cost: Partial<Record<LodRing, BudgetCell>> = {}
      for (const r of rec.unit.rings) cost[r] = estimateCost(rec, r)
      const priorityRing: LodRing = decision.want === 'none' ? 'far' : decision.want
      demands.push({
        key: rec.unit.key,
        want: decision.want,
        layer: rec.unit.layer,
        cost,
        priority: budgetPriority(priorityRing, decision.dist),
        floor: budgetFloor(decision.want, rec.unit.rings),
      })
    }

    const plan = planBudget(demands, budget)
    lastPlan = plan
    const demotedSet = new Set(plan.demoted)
    const neededJobIds = new Set<string>()

    for (const rec of units.values()) {
      const key = rec.unit.key
      const decision = decisions.get(key)!
      const granted = plan.grant.get(key) ?? 'none'
      rec.wantRing = granted
      // 若预算已对该簇降档，不盲目预取近圈。
      rec.prefetchNear =
        decision.prefetchNear &&
        granted !== 'near' &&
        !demotedSet.has(key) &&
        rec.unit.rings.includes('near')

      if (granted === 'none') {
        transitionTo(rec, 'none', instantTransition)
      } else if (rec.pieces[granted]) {
        transitionTo(rec, granted, instantTransition)
      } else {
        enqueueJob(rec, granted, false, view)
        neededJobIds.add(jobKey(key, granted))
      }

      if (rec.prefetchNear && !rec.pieces.near) {
        enqueueJob(rec, 'near', true, view)
        neededJobIds.add(jobKey(key, 'near'))
      }

      // 近圈本身不进水面倒影：如该簇需要倒影且提供 mid，后台补建 mid 供镜像代理使用。
      if (granted === 'near' && rec.unit.reflect && rec.unit.rings.includes('mid') && !rec.pieces.mid) {
        enqueueJob(rec, 'mid', true, view)
        neededJobIds.add(jobKey(key, 'mid'))
      }
    }

    // 取消本帧已不再需要的过时作业。
    for (const id of [...jobs.keys()]) {
      if (!neededJobIds.has(id)) cancelJob(id)
    }

    advanceFades(safeDt)
    pruneNearCache()
  }

  const api: ParkStreamer = {
    tier,
    ledger,
    defaultBudgetMs,
    tp,

    register(unit, produce) {
      if (disposed) return
      if (units.has(unit.key)) {
        // 重复注册先清理旧单元状态。
        for (const r of ['near', 'mid', 'far'] as const) cancelJob(jobKey(unit.key, r))
        finishFade(unit.key, true)
        const old = units.get(unit.key)!
        for (const p of Object.values(old.pieces)) {
          if (p?.object) p.object.removeFromParent()
          if (p) ledger.release(p.owner)
        }
        nearLru.delete(unit.key)
      }
      units.set(unit.key, {
        unit,
        produce,
        pieces: {},
        resident: 'none',
        wantRing: 'none',
        prefetchNear: false,
        behindS: 0,
        lastDist: Infinity,
        lastForwardCos: 1,
      })
    },

    // 传送追赶期件到即切：传送是画面断点，交叉淡入只会在落地后多编一批 dither 着色器（实测多 ~75 ms）
    update(view, dt) {
      updateInternal(view, dt, tp.active)
    },

    pump(msBudget) {
      return pumpInternal(msBudget, tp.active)
    },

    async settle(view) {
      if (disposed) return
      const slice = settleSliceMs > 0 ? settleSliceMs : Number.POSITIVE_INFINITY
      const maxPasses = 16
      for (let pass = 0; pass < maxPasses && !disposed; pass++) {
        updateInternal(view, 0, true)
        finishAllFades()
        if (jobs.size === 0) break
        while (jobs.size > 0 && !disposed) {
          pumpInternal(slice, true)
          if (jobs.size > 0 && Number.isFinite(slice)) {
            await nextFrameYield()
          }
        }
      }
      if (!disposed) {
        updateInternal(view, 0, true)
        finishAllFades()
      }
    },

    retarget(view, msBudget) {
      if (disposed) return 0
      updateInternal(view, 0, true)
      finishAllFades()
      return pumpInternal(msBudget, true)
    },

    residency(key) {
      return units.get(key)?.resident ?? 'none'
    },

    inspect() {
      const list: StreamUnitInfo[] = []
      for (const rec of units.values()) {
        list.push({ key: rec.unit.key, cx: rec.unit.center[0], cz: rec.unit.center[1], r: rec.unit.radius, resident: rec.resident, want: rec.wantRing, rings: rec.unit.rings })
      }
      const fadingMeshes = new Set<THREE.Mesh>()
      const fades: StreamFadeInfo[] = []
      for (const fade of activeFades.values()) {
        for (const swap of fade.swaps) fadingMeshes.add(swap.mesh)
        fades.push({ key: fade.unitKey, from: fade.fromRing, to: fade.toRing, elapsed: fade.elapsed, duration: fade.duration, chain: fade.chain })
      }
      return { units: list, fadingMeshes, fades }
    },

    stepAnimators(t, dt, night) {
      if (disposed) return
      for (const rec of units.values()) {
        if (rec.resident !== 'near') continue
        const nearPiece = rec.pieces.near
        if (!nearPiece) continue
        for (const anim of nearPiece.animators) anim(t, dt, night)
      }
    },

    stats(): StreamStats {
      const resident: Record<LodRing, number> = { near: 0, mid: 0, far: 0 }
      const cost = emptyBudgetCost()
      const addCell = (layer: BudgetLayer, cell: BudgetCell) => {
        cost[layer] = {
          drawCalls: cost[layer].drawCalls + cell.drawCalls,
          triangles: cost[layer].triangles + cell.triangles,
        }
      }

      for (const rec of units.values()) {
        if (rec.resident !== 'none') {
          resident[rec.resident]++
          const p = rec.pieces[rec.resident]
          if (p) addCell(rec.unit.layer, p.cost)
        }
        // 近圈使用中圈做镜面倒影代理时，把代理代价记到 mirror 层。
        if (rec.resident === 'near' && rec.pieces.mid?.mirrorProxyOnly) {
          addCell('mirror', rec.pieces.mid.cost)
        }
        // 淡入期间旧件的额外绘制开销记入 reserve 层。
        const fade = activeFades.get(rec.unit.key)
        if (fade && fade.fromRing !== 'none' && fade.fromRing !== fade.toRing) {
          const oldPiece = rec.pieces[fade.fromRing]
          if (oldPiece) addCell('reserve', oldPiece.cost)
        }
      }

      // 若尚无实测单元但预算规划已有层数据（例如外部固定层），保持有效非负结构。
      if (lastPlan && units.size === 0) {
        for (const layer of BUDGET_LAYERS) cost[layer] = lastPlan.cost[layer]
      }

      const over = summarizeBudgetOver(cost, budget)
      return {
        tier,
        resident,
        pending: jobs.size,
        fading: activeFades.size,
        buildMsLastFrame,
        cost,
        over,
        demoted: lastPlan?.demoted ?? [],
      }
    },

    disposeAll(): DisposeCounts {
      if (disposed) return { geometries: 0, materials: 0, textures: 0 }
      disposed = true
      for (const id of [...jobs.keys()]) cancelJob(id)
      finishAllFades()
      for (const rec of units.values()) {
        for (const r of ['near', 'mid', 'far'] as const) {
          const p = rec.pieces[r]
          if (p?.object) p.object.removeFromParent()
          delete rec.pieces[r]
        }
        rec.resident = 'none'
      }
      units.clear()
      nearLru.clear()
      lastPlan = null
      lastView = null
      return ledger.releaseAll()
    },
  }
  return api
}

export type { StreamView }
