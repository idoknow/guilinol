/**
 * 兴安乐满地园区 ParkScene（R2b · L2 运行时）：独立 Scene + Camera，上车懒加载、返程整体释放（index.ts 只是薄壳）。
 *
 * 构建：base 常驻（地形 / 驳岸 / 远盘 / 群峰 / 铺装 / 招牌 / 灯具 / 水面 / 桥梁 / 树 / 返程站与大巴）+ 旧片区构建（lands/<区>/legacy.ts）
 * 照常往桶里画 → solid / cloth 桶部件按簇路由（core/piece.ts），每簇近 / 中 / 远三档交给 core/streamer.ts：
 * 入园同步 settle 落点三圈（首帧即收敛），之后每帧在预算内流式；远圈件合成全园 1 DC 总表（FarBatch）。
 *
 * 渲染一帧 = [阴影专用 pass] + 水面倒影 + 主画面：
 * - 阴影：只在阴影图需要重画的帧，用「空视锥 + 只开 CASTER_LAYER」的相机走一次 render，只把近圈簇阴影代理（中圈子集）、
 *   框内树代理、框内桥块、大巴代理画进 1024² 阴影图；镜像 / 主画面 needsUpdate = false，不再重画阴影。
 *   桌面档才投影（mobile：sun.castShadow = false）。
 * - 倒影：REFLECT_LAYER 只有天空、群峰、驳岸、远圈总表、桥梁大件代理、临水地标簇中圈代理、光晕（夜）与角色。
 * - 让位（R1b-7，core/pass-yield.ts）：主画面 + 倒影 + 阴影顶到 MLD_BUDGET 时，先把阴影投射者收近，
 *   再让倒影先去角色与地标代理、最后只画天际线层（REFLECT_LEAN_LAYER）；帧压力护栏 FRAME_TARGET 只管人群与远树，管不到这两个 pass。
 *   附加 pass 让到底（3 级）仍超线才进第 4 级，收主画面峰值项（R4 预算收尾：人群峰值上限）。
 *   第 4 级仍超线进第 5 级（IDOK-644 fix3）：阴影刷新帧不重画倒影（沿用上一帧倒影贴图），120 m 外的设施细节件不画。
 *   进园（warm）直接从最高级起步，再按回升逻辑逐级放开；传送 / 机位照旧从全量重新判定。
 *
 * 资源：base 在流式开始前整树入账（owner 'base'），流式件由流式器按件入账；离园前 auditScene 核查无漏登记，
 * disposeAll → ledger.releaseAll 后 report().clean 必须为真（园区 leakedGeom / leakedTex = 0）。
 */
import * as THREE from 'three'
import { atmo, env } from '../../../look/time'
import { sky } from '../../../look/atmosphere'
import { MLD_BUDGET, MLD_PARK, MLD_PARK_Y, MLD_PLAYER, MLD_SHOTS_PROBE_28, MLD_ZONE_LABEL, returnDoorPoint, yawFacing, type MldZoneId } from '../../contract.ts'
import { zoneAt } from '../../collision.ts'
import { CAM_CLEAR, CAM_NEAR_CLEAR_M, glowScale, releaseTemplates, setKitDetail, setNight, textureBytes, type DisposeCounts } from '../../kit.ts'
import type { MldAtmos, MldFrameDiag, MldLeakReport, MldShotNo } from '../../types.ts'
import { finishRideLayer } from '../life/rides.ts'
import { takeSceneRiders, takeSeats } from '../life/seats.ts'
import { riderSeats } from '../life/seated.ts'
import { chinaRideMoving } from '../lands/china/spec.ts'
import { buildFestive, propKindsInView, type PropAnchor } from '../life/festive.ts'
import { REFLECT_BRIDGE_LAYER, REFLECT_LAYER, REFLECT_LEAN_LAYER, SOLID_GROUPS, createBuild, finalize } from '../build.ts'
import { createEntryYieldState, createYieldState, mirrorLevelAt, splitAt, peakAt, shadowNearAt, stepYield, type PassCost } from './pass-yield.ts'
import { contentShare } from './content-share.ts'
import { createHudZone } from '../hud-zone.ts'
import { nightGlows } from '../style/night.ts'
import { groundHeight } from '../terrain.ts'
import { buildLandscape, plantTrees } from '../landscape.ts'
import { createWater } from '../water.ts'
import { buildBridges } from '../bridges.ts'
import { ParkPlayer, type ParkPose } from '../player.ts'
import { createParkTransit } from '../transit.ts'
import { detectTier } from '../style/toon.ts'
import { aimSun } from '../style/sun.ts'
import { createFestivalMood, type FestivalMoodController } from '../style/festival-mood.ts'
import { bakeStaticCaster, createTreeCaster } from '../base/casters.ts'
import { createTreeCull } from '../base/treecull.ts'
import { buildDressing } from '../dress/build.ts'
import { buildFences } from '../dress/fences.ts'
import { buildPerimeter } from '../dress/perimeter.ts'
import { beginQueueMazes, buildEnclosures, buildQueueMazes, planParkMazes } from '../dress/queue-dress.ts'
import { mazeSpecPool, pathEdgeDist, planQueueMazes, setMazeYield, withMazeQueues } from '../dress/queue-maze.ts'
import { enclosureOneWays, planEnclosures, riderGeoOf, withEnclosureExits, withEnclosureQueues } from '../dress/enclosure.ts'
import { createRideSession, type RideSession } from '../ride-session.ts'
import { createFlowSession, type FlowProject, type FlowSession } from '../flow-session.ts'
import { FLOW_BIG, rideDuration } from '../play/ride-flow.ts'
import type { CrowdFlow } from '../life/sim.ts'
import { createPlaySession, type PlaySession } from '../play/session.ts'
import { createGameHost, type GameHost } from '../play/games/host.ts'
import { gameClaims } from '../play/games/sites.ts'
import { collectMods, createModHost, flowConfigs, type ModHost } from '../mods/host.ts'
import { GRID_CELL_M, ROUTE_MARGIN_M, buildReturnStop, extraSounds, landCues, landPropAnchors, landSpecs, legacyAdapters, listClusters, mascotRoutes, type EntranceHandle } from './registry.ts'
import { getPathQuery } from './paths.ts'
import { createCrowd } from '../life/crowd.ts'
import { createNpcDiag, mountNpcDiag, npcDiagEnabled, unmountNpcDiag } from '../life/npc-diag.ts'
import { createAmbience } from '../audio/ambience.ts'
import { existingCityAudio, resumeCityAudio } from '../../../city-audio.ts'
import type { AmbienceListener, BgmSpec, LandId, LandSpec, SoundSourceSpec } from './types.ts'
import { distToRing, insideRing, type XZ } from '../survey.ts'
import { CASTER_LAYER, buildBridgeMeshes, buildFarBatch, cullSplitMesh, groupRings, pieceProducer, pinCasterLayers, routeParts, type BucketPart, type PartGroup } from './piece.ts'
import { createResourceLedger, type LedgerAudit } from './ledger.ts'
import { createStreamer } from './streamer.ts'
import type { BudgetCell, LodRing, MldTier, StreamOwner, StreamView } from './types.ts'
import { MLD_RING_RADII } from './types.ts'

export interface ParkFrameStats {
  calls: number
  triangles: number
}

export interface ParkStreamSnapshot {
  near: number
  mid: number
  far: number
  pending: number
  buildMsLastFrame: number
  /** 超预算的层与被降档的簇（探针）。 */
  over: readonly string[]
  demoted: readonly string[]
}

export interface ParkScene {
  readonly scene: THREE.Scene
  readonly camera: THREE.PerspectiveCamera
  readonly player: ParkPlayer
  /** IDOK-644 项目 F 互动（排队 / 乘坐）：开了 flow 的项目走 V1 全流程，其余走旧会话。 */
  readonly ride: RideSession
  /** IDOK-644 V1 乘坐全流程（玩家侧；探针 / 截图验收读 state()）。 */
  readonly flow: FlowSession
  /** IDOK-644 R5 集印 + 合影（场景零几何，只经 HUD / toast 表现；step 内推进，dispose 时清会话态）。 */
  readonly play: PlaySession
  /** IDOK-644 V1 小游戏（抢绣球 / 套圈）：在座时 F 先给这里。 */
  readonly games: GameHost
  /** IDOK-644 V1 项目插件（park/rides/*、park/extras/*，一个项目一个会话）。 */
  readonly mods: ModHost
  /** 构建耗时（ms，含落点三圈同步收敛）。 */
  readonly buildMs: number
  /** 入园首帧主画面可见三角形（base + 驻留簇，含实例；不含阴影 / 倒影 pass），预算核对用。 */
  readonly staticTriangles: number
  /** 分项三角形数（网格名 → 三角形，降序；只计主画面可见），预算排查用。 */
  triangleBreakdown(): ReadonlyArray<readonly [string, number]>
  /** R1b-5b 上一帧分项（主画面 / 倒影 / 阴影 pass 的 DC 与 △ + 远圈总表 △ + 主画面 △ 前 10 名网格），预算排查用。 */
  frameStats(): MldFrameDiag
  readonly textureBytes: number
  readonly tier: MldTier
  /** 当前片区（4 Hz 刷新）。 */
  zone(): MldZoneId
  zoneName(): string
  /** 到返程大巴车门的水平距离（米）。 */
  returnDistance(): number
  pose(): ParkPose
  /** 瞬移：同步收敛落点三圈后返回。 */
  teleport(x: number, z: number, yaw?: number): ParkPose
  /**
   * 固定验收机位 1–28（contract.MLD_SHOTS_PROBE_28；1–5 = Phase A，6–9 = R3 正门 / 中国城，10–16 = R1b-5 入园 30 秒样板 t0…t30，17–22 = R1b-6a 三区，23–28 = R1b-6b 三区）：
   * 同步收敛后返回（下一帧即收敛画面）。
   */
  shot(n: MldShotNo): boolean
  /** 氛围滤镜与场地奇观控制器（golden / bluehour / vintage / off）。 */
  readonly mood: FestivalMoodController
  /** 生命层统计（模拟总数 / 近圈 / 中圈）。 */
  crowdStats(): { simulated: number; near: number; mid: number }
  /** IDOK-644：本帧画出的全部活跃 NPC 位置只读快照（npc-diag 找密集排队 / 贴脸帧用）。 */
  crowdPositions(): { x: number; y: number; z: number; yaw: number; activity: string }[]
  /** 氛围层验收快照（R1b-5：动着的大设施 / 可闻声种 / 道具种类 / 画面人数）；读的是上一帧相机。 */
  atmosStats(): MldAtmos
  /** 建完当前位置近 + 中 + 远三圈、清零淡入（验收截图前 await）。 */
  settle(): Promise<void>
  /** 流式驻留快照。 */
  streamStats(): ParkStreamSnapshot
  /** IDOK-644 公交连续过渡：入园（大巴驶入 → 下车 → 开场镜头），揭幕前调用，演完 resolve。 */
  arrive(start?: Promise<unknown>): Promise<void>
  /** 离园：走到车门上车、大巴驶离；可以盖遮罩时 resolve。 */
  depart(): Promise<void>
  /** 过渡运镜进行中（不弹返程提示、不响应上车键）。 */
  readonly inTransit: boolean
  /** 玩家有输入：入园段直接跳到下车完毕。 */
  skipTransit(): void
  /** 推进动画、玩家与流式（dt 秒）。 */
  step(dt: number): void
  /** 画一帧，返回本帧 draw call / 三角形（含阴影 pass 与水面倒影）。 */
  render(renderer: THREE.WebGLRenderer): ParkFrameStats
  /** 预编译着色器（换场遮罩期间调用，进园第一帧不卡）。 */
  warm(renderer: THREE.WebGLRenderer): Promise<void>
  dispose(): DisposeCounts
  /** 最近一次 dispose 的账本对账（dispose 前为 null；renderer 计数由 runtime 补）。 */
  leakReport(): Omit<MldLeakReport, 'rendererBefore' | 'rendererAfter'> | null
}

const SIZE = new THREE.Vector2()
const UP = new THREE.Vector3(0, 1, 0)

const SHADOW_SIZE = 1024
/** R3b：70 → 60 m（texel 0.137 → 0.117 m；阴影 pass 视锥面积 −27%，近处影更利、远处 100 m 外不投影）。 */
const SHADOW_HALF = 60
/** 阴影框中心沿视线前移（玩家身后留 ~16 m、前方 ~104 m）。 */
const SHADOW_LEAD = 44
const SHADOW_MOVE = 8
const SHADOW_EVERY_MS = 1500
/** R1b-6 G 层：入夜阴影强度在 night 0.45 → 0.7 间淡出，全黑后跳过阴影 pass（夜景靠自发光 / 光晕，省阴影 DC 与三角）。 */
const SHADOW_NIGHT_FROM = 0.45
const SHADOW_NIGHT_OFF = 0.7
/** 太阳贴地 / 落山后光源仰角下限（只影响阴影投射方向，夜间太阳强度本身很低）。 */
const SUN_MIN_Y = 0.16
/** 阴影代理的地面截断：框外接圆 + 最长影长（6 m 树 @ 仰角 9.2° ≈ 37 m）。 */
const SHADOW_REACH = SHADOW_HALF * Math.SQRT2 + 40
/**
 * R1b-7 让位第 1 级（core/pass-yield.ts）：阴影投射者的地面截断收到阴影框内切圆。
 * 框角与黄昏长影的远端投射者先让（桥块的影子大多落在不收影的水面上），近处玩家周围的影子不变。
 */
const SHADOW_REACH_NEAR = SHADOW_HALF
/** 阴影代理入选的光源系方框外扩（树冠 / 屋檐伸出）。 */
const SHADOW_MARGIN = 8
/** 远圈总表在簇离开远圈后多留的时长（等中圈淡入完成，避免空一拍）。 */
const FAR_LINGER_S = 0.4
/** 光池 / 光晕白天（night < 该值）整体隐藏：光晕白天只有 4% 亮度，省 2 DC。 */
const NIGHT_FX_MIN = 0.02
/** 乘坐设施动态件（userData.mldRide）离玩家超过该距离不画。 */
const RIDE_SHOW_M = 180
/**
 * 让位第 5 级（core/pass-yield.ts splitAt）：设施细节件只画该距离以内的（IDOK-644 fix3）。
 * 这些组都是骨架之外的细节（海盗船座椅与乘客、碰碰船、卡丁车、旋转椅等），120 m 外每个只占几个像素；
 * 骨架、站房与轨道照常画。湖岸北岸朝湖时海盗船细节件约 160 m、8.9k △。
 */
const RIDE_PEAK_SHOW_M = 120
/** 落客区返程大巴：玩家离车 > 此距离就不画（远处常被山 / 建筑挡住，整车 ~12 DC，车轮 InstancedMesh 不做视锥裁剪）。 */
const BUS_SHOW_M = 110
/** R3b：移动档主画面树实例的距离上限（米；桌面不截）。R1b-5b：300 → 190（移动档雾更早吃掉远树）。 */
const TREE_MAX_M_MOBILE = 150
/** R1b-5b：移动档曲面细分档（圆柱 / 圆锥 ≥ 8 段、球 ≥ 7 经线按比例减段；kit.setKitDetail）。R1b-6a：0.6 → 0.5；R1b-6 收尾：0.5 → 0.45（南太平洋设备补全后移动档全镜头回到 160k 内）。 */
const MOBILE_CURVE_DETAIL = 0.45
/** R1b-5b：远圈总表按视锥（左右 + 近裁面，忽略俯仰 → 倒影与高耸设施不漏）压缩；簇球半径外扩（米）。 */
const FAR_CULL_PAD_M = 18
/** 远圈簇包围球竖向半高（大设施 ≈ 65 m 高，球心抬 20 m）。 */
const FAR_CULL_HALF_H = 48
/**
 * R3b 帧压力护栏（ARCHITECTURE D5 的快速版）：实测一帧（主画面 + 当帧阴影 pass）超「目标 × 0.96」即抬压力，
 * 下一帧起收人群名额（× 1 − 0.6p）与远树（桌面 ∞ → 150 m、移动 300 → 130 m）；低于 0.86 目标后每帧回落 0.02。
 * 目标：桌面 75 DC / 210k（R3 验收），移动 60 / 160k（硬红线）。
 */
const FRAME_TARGET: Readonly<Record<MldTier, { calls: number; tris: number }>> = {
  // R1b-6a：护栏收到本轮全镜头线 70 / 200k、移动 50 / 135k
  desktop: { calls: 70, tris: 200_000 },
  mobile: { calls: 50, tris: 135_000 },
}
const TREE_MAX_M_PRESSED: Readonly<Record<MldTier, number>> = { desktop: 150, mobile: 100 }
/** 片区 BGM 交叉淡变：跨片区边界 ±该距离内线性过渡（中国城城门正处 gate / china 边界）。 */
const BGM_FADE_M = 10
/** 入园前人群预跑（秒）：先让人流落到排队栏 / 广场上。 */
const CROWD_WARM_S = 60

/** 到片区边界的有符号距离（内正外负）。 */
function signedToRing(spec: LandSpec, x: number, z: number): number {
  const d = distToRing(spec.bounds, x, z, BGM_FADE_M + 1)
  return insideRing(spec.bounds, x, z) ? d : -d
}

/** 片区 BGM 权重：已迁移片区按边界 ±BGM_FADE_M 交叉淡变；不足 1 的余量给脚下片区（未迁移的区无 BGM = 渐弱）。 */
function bgmWeights(specs: readonly LandSpec[], x: number, z: number, here: LandId): Partial<Record<LandId, number>> {
  const w: Partial<Record<LandId, number>> = {}
  let sum = 0
  for (const s of specs) {
    const v = Math.min(1, Math.max(0, (signedToRing(s, x, z) + BGM_FADE_M) / (2 * BGM_FADE_M)))
    if (v <= 0) continue
    w[s.id] = (w[s.id] ?? 0) + v
    sum += v
  }
  if (sum > 1) {
    for (const k of Object.keys(w) as LandId[]) w[k] = (w[k] ?? 0) / sum
  } else if (sum < 1) {
    w[here] = (w[here] ?? 0) + (1 - sum)
  }
  return w
}

interface ShadowState {
  enabled: boolean
  type: THREE.ShadowMapType
  autoUpdate: boolean
  needsUpdate: boolean
}

type LeakSummary = Omit<MldLeakReport, 'rendererBefore' | 'rendererAfter'>

/** 主画面可见三角形（traverseVisible + layer 0 + drawRange；InstancedMesh × count；Points 不计）。 */
const _liveSphere = new THREE.Sphere()
function liveTriangles(root: THREE.Object3D, into?: Map<string, number>, frustum?: THREE.Frustum): number {
  let n = 0
  root.traverseVisible(obj => {
    const mesh = obj as THREE.Mesh
    if (!(mesh.geometry instanceof THREE.BufferGeometry) || obj instanceof THREE.Points) return
    if (!obj.layers.isEnabled(0)) return
    const g = mesh.geometry
    // 可选：同 three 的视锥剔除（非实例网格），排查用读数贴近真实绘制
    if (frustum && obj.frustumCulled && !(obj instanceof THREE.InstancedMesh)) {
      if (!g.boundingSphere) g.computeBoundingSphere()
      if (g.boundingSphere && !frustum.intersectsSphere(_liveSphere.copy(g.boundingSphere).applyMatrix4(obj.matrixWorld))) return
    }
    const total = g.index ? g.index.count : g.attributes.position?.count ?? 0
    // 同 three：画 [start, min(total, start + count))（外缘子块只画末段时 start > 0）
    const from = Math.max(0, g.drawRange.start)
    const drawn = Math.max(0, Math.min(total, from + g.drawRange.count) - from)
    const tris = (Number.isFinite(drawn) ? drawn : total) / 3
    const t = obj instanceof THREE.InstancedMesh ? tris * obj.count : tris
    n += t
    if (into) {
      const key = obj.name || obj.parent?.name || '(unnamed)'
      into.set(key, (into.get(key) ?? 0) + t)
    }
  })
  return Math.round(n)
}

export function createPark(): ParkScene {
  const t0 = performance.now()
  const tier = detectTier()
  const desktop = tier === 'desktop'
  const scene = new THREE.Scene()
  scene.name = 'merryland-park'
  // 只为打开 USE_FOG：雾色、距离全部由共享的 atmo uniform 决定（look/atmosphere.ts）。
  scene.fog = new THREE.Fog(0x000000, 0, 1)

  const camera = new THREE.PerspectiveCamera(MLD_PLAYER.fovDeg, 16 / 9, 0.15, 5000)
  camera.name = 'merryland-camera'

  const dome = sky()
  dome.name = 'merryland-sky'
  dome.layers.enable(REFLECT_LAYER)
  scene.add(dome)

  const sun = new THREE.DirectionalLight(env.sunColor, env.sunPower)
  sun.name = 'merryland-sun'
  sun.castShadow = desktop
  sun.shadow.mapSize.set(SHADOW_SIZE, SHADOW_SIZE)
  const sc = sun.shadow.camera
  sc.left = -SHADOW_HALF
  sc.right = SHADOW_HALF
  sc.top = SHADOW_HALF
  sc.bottom = -SHADOW_HALF
  sc.near = 1
  sc.far = 700
  sc.updateProjectionMatrix()
  // 半宽维持 70 m（texel ≈ 0.137 m）；normalBias ≈ 1 texel 压掉坡面 / 桥面暗纹。
  sun.shadow.bias = -0.0004
  sun.shadow.normalBias = 0.14
  const hemi = new THREE.HemisphereLight(env.hemiSky, env.hemiGround, env.hemiPower)
  hemi.name = 'merryland-hemi'
  // 灯光同样按相机图层筛选：镜像相机（REFLECT_LAYER）与阴影 pass 相机（CASTER_LAYER）都要能收集到太阳。
  sun.layers.enable(REFLECT_LAYER)
  sun.layers.enable(CASTER_LAYER)
  hemi.layers.enable(REFLECT_LAYER)
  scene.add(sun, sun.target, hemi)

  const root = new THREE.Group()
  root.name = 'merryland-park-root'
  root.position.y = MLD_PARK_Y
  scene.add(root)

  // ── base + 旧片区构建（顺序 = 旧 createPark：地形 → 水 → 桥 → 正门 + 返程站 → 七区 → 树 → 路边带）──
  const internal = createBuild(root)
  const b = internal.build
  const toon = b.toon
  // 移动档：之后新建的 Kit 圆柱 / 圆锥 / 球模板减段（releaseTemplates() 复位为 1）
  setKitDetail(desktop ? 1 : MOBILE_CURVE_DETAIL)
  // V2-E 迷宫先排（纯函数，与单测同一调用、两档同框）：地景路灯 / 片区手种树落笔时让开迷宫（mazeYield），
  // 魔术城堡岩壁 / 过山车墩等结构反过来在 planQueueMazes 里预占。
  const mazeFirst = planQueueMazes(landSpecs().flatMap(l => l.attractions), getPathQuery(), mazeSpecPool(landSpecs()))
  setMazeYield(mazeFirst)
  const land = buildLandscape(b)
  const water = createWater(root)
  buildBridges(b)
  let entrance: EntranceHandle | null = null
  // IDOK-644 排队迷宫：片区构建期间旧排队栏只登记，规划完只补画没排上迷宫的项目那几组。
  beginQueueMazes()
  for (const adapter of legacyAdapters()) {
    adapter.build(b)
    if (adapter.land === 'gate') entrance = buildReturnStop(b)
  }
  if (!entrance) entrance = buildReturnStop(b)
  const bus = entrance.bus
  // 迷宫按当前占地 / 入口 / 碰撞现算；先画（栏 / 牌坊 / 亭碰撞进 b.extra、禁入区进 b.clear），种树与路边带随后避开。
  const mazes = planParkMazes(b, landSpecs(), getPathQuery(), mazeFirst)
  setMazeYield(null)
  // IDOK-644 V1 项目插件（park/rides/<id>/index.ts）：导出 flow 的项目才开乘坐全流程。
  const modList = collectMods()
  const flowCfg = flowConfigs(modList)
  // IDOK-644 V1 乘坐流程围合：迷宫 + 引道 + 站台 + 出口通道围死（只有牌坊进、出口闸出）；迷宫出口闸机挪到围合出口闸。
  const enclosures = planEnclosures({
    edgeDist: pathEdgeDist(getPathQuery()),
    extra: [...b.extra],
    mazes: mazes.plans,
    attractions: landSpecs().flatMap(l => l.attractions),
    flows: flowCfg,
  })
  const mazePlans = withEnclosureExits(mazes.plans, enclosures)
  buildQueueMazes(b, mazePlans, tier)
  buildEnclosures(b, enclosures, mazePlans, tier)
  /** 换上围合队列的片区卡（人群排队 / F 互动 / 护栏都按围合排队折线）。 */
  const queuedSpecs = withEnclosureQueues(withMazeQueues(landSpecs(), mazePlans), enclosures)
  // IDOK-644 V2-D 整园围墙：墙 / 栏碰撞先进 b.extra（种树、路边带随后让开）；不投影、不进倒影，员工门牌近处才画。
  const perimeter = buildPerimeter(b, tier)
  plantTrees(b)
  // IDOK-644 V1 小游戏场地先占位：路边带 / 护栏绕开场子，求解完撤掉（每个采样点固定取一次随机数，别处不连带变）。
  const gameClaim = gameClaims()
  b.extra.push(...gameClaim)
  // 路边带在种树之后：自带种子、不动共享 b.rng，树位逐位不变；求解时避开树干碰撞。
  buildDressing(b)
  // IDOK-644 项目护栏：路边带之后（只占空地，不压园路 / 排队栏 / 迷宫），薄墙碰撞进 b.extra；有围合的项目不再画。
  buildFences(b, queuedSpecs, tier, mazePlans, new Set(enclosures.keys()))
  for (const c of gameClaim) b.extra.splice(b.extra.indexOf(c), 1)

  // ── 部件路由：solid（除跨水桥梁）+ cloth → 簇 / 网格散件簇 ──
  const sources: { parts: BucketPart[]; cloth: boolean }[] = []
  for (const g of SOLID_GROUPS) if (g !== 'bridges') sources.push({ parts: internal.buckets.solid[g].parts, cloth: false })
  sources.push({ parts: internal.buckets.cloth.parts, cloth: true })
  const clusters = listClusters()
  const specByKey = new Map(clusters.map(c => [c.key, c]))
  const groups: PartGroup[] = routeParts(
    sources,
    clusters.map(c => ({ key: c.key, x: c.spec.center[0], z: c.spec.center[1], r: c.spec.radius, fringe: c.spec.fringe })),
    ROUTE_MARGIN_M,
    GRID_CELL_M,
  )
  const groupByKey = new Map(groups.map(g => [g.key, g]))

  // 跨水桥梁：base 常驻，120 m 分块（主画面 + 阴影 pass 逐块剔除）+ 大件镜面代理。
  const bridges = buildBridgeMeshes(internal.buckets.solid.bridges.parts, toon)
  for (const m of bridges.cells) root.add(m)
  // 远看版（V2-E 预算，piece.ts BridgeMeshes.lod）：块离相机远过近圈就换只含中圈件的几何，近圈内换回；滞回同三圈
  const bridgeLodM = MLD_RING_RADII[tier].near
  const bridgeLodH = MLD_RING_RADII[tier].hysteresis
  const bridgeLod = [...bridges.lod].map(([mesh, g]) => {
    const s = g.full.boundingSphere!
    return { mesh, full: g.full, lean: g.far, x: s.center.x, z: s.center.z, r: s.radius, far: false }
  })
  const _bridgeEye = new THREE.Vector3()
  const updateBridgeLod = () => {
    if (!bridgeLod.length) return
    root.worldToLocal(_bridgeEye.setFromMatrixPosition(camera.matrixWorld))
    for (const c of bridgeLod) {
      const d = Math.hypot(_bridgeEye.x - c.x, _bridgeEye.z - c.z) - c.r
      const far = c.far ? d > bridgeLodM - bridgeLodH : d > bridgeLodM + bridgeLodH
      if (far === c.far) continue
      c.far = far
      c.mesh.geometry = far ? c.lean : c.full
    }
  }
  if (bridges.mirror) {
    bridges.mirror.receiveShadow = true
    root.add(bridges.mirror)
  }
  // R4 C 组：八区夜灯声明（LandSpec.lights）由 style/night 统一换成光晕点，并进现有 mld-glows（Points：0 △、不新增 DC）。
  for (const g of nightGlows(landSpecs().flatMap(l => l.lights), groundHeight, { tier }).glows) b.glows.add(g.x, g.y, g.z, g.color, g.size, g.phase)
  // 其余桶（铺装 / 夜灯 / 霓虹 / 招牌 / 接地阴影 / 光池 / 光晕）照旧 1 桶 1 DC。
  finalize(internal, { routed: true })

  // R1b-5：6 座 L1 大设施的动件（摆船 / 飞翔臂 / 蹦极绳人 / 轰天雷座舱 / 过山车列车）合 1 网格常驻 base（1 DC，远景天际线也在动）。
  const rideLayer = finishRideLayer(b, toon)
  if (rideLayer.mesh) root.add(rideLayer.mesh)
  // R1b-5 C / E 层：样板区（正门 + 中国城）彩旗 / 气球 / 泡泡 / 礼花 / 小摊，单独 3 DC，按距离整组显隐。
  const festive = buildFestive(toon, b.extra)
  root.add(festive.group)

  const farBatch = buildFarBatch(groups, toon)
  if (farBatch.mesh) {
    farBatch.mesh.receiveShadow = true
    root.add(farBatch.mesh)
  }

  // 角色也用 Kit 模板拼装：必须在 releaseTemplates() 之前构建。路由部件引用的模板几何只是 CPU 数据（dispose 不清属性）。
  const player = new ParkPlayer(camera, b.extra)
  player.oneWays = [...enclosures.values()].flatMap(enclosureOneWays)
  scene.add(player.avatar)
  releaseTemplates()

  // ── 生命层（R3：只在已迁移片区卡的区内）：人群 + 吉祥物挂 root，下方账本整树入账；blob 贴图进 b.textures ──
  const specs = queuedSpecs
  const door = returnDoorPoint()
  const arrival: XZ = [MLD_PARK.arrival.x, MLD_PARK.arrival.z]
  // V1 乘坐流程：玩家与 NPC 共用同一份状态机几何
  const flowProjects: FlowProject[] = []
  const crowdFlows = new Map<string, CrowdFlow>()
  for (const a of specs.flatMap(l => l.attractions)) {
    const e = enclosures.get(a.id)
    const m = mazes.plans.get(a.id)
    const cfg = flowCfg.get(a.id)
    if (!e || !m || !cfg) continue
    const geo = riderGeoOf(e, m)
    flowProjects.push({ spec: a, geo, cfg })
    crowdFlows.set(a.id, { geo, big: a.site ? FLOW_BIG[a.site] : undefined, rideS: rideDuration(a.cycleS) })
  }
  const crowd = createCrowd({
    flows: crowdFlows,
    rideClock: () => atmo.uTime.value as number,
    // 同舱先画（life/crowd.ts）：玩家在座时报所乘项目，不在座 = null；flow 在下面才建，回调惰性，warm 不调
    playerRide: () => {
      const f = flow.state()
      return f.stage === 'seating' || f.stage === 'ride' || f.stage === 'landed' ? f.id : null
    },
    tier,
    specs,
    paths: getPathQuery(),
    toon,
    parent: root,
    obstacles: b.extra,
    textures: b.textures,
    spawn: [arrival],
    exits: [[door.x, door.z]],
    mascots: mascotRoutes(),
    camera,
  })
  crowd.warm(CROWD_WARM_S, arrival)

  // ── 声景：片区卡声源 + BGM；共享 city-audio 上下文（不 new / 不 close），首个手势后 resume ──
  const bgm: Partial<Record<LandId, BgmSpec>> = {}
  const soundList: SoundSourceSpec[] = []
  for (const s of specs) {
    bgm[s.id] = s.bgm
    soundList.push(...s.sounds)
  }
  soundList.push(...extraSounds())
  const ambience = createAmbience({ sources: soundList, bgm })
  /** atmos 统计：触发型声源（尖叫 / 闸机）最近一次触发的 atmo.uTime；12 s 内算「可闻」。 */
  const soundById = new Map(soundList.map(s => [s.id, s]))
  const lastFired = new Map<string, number>()
  /** 排队栏放行即闸机「嘀」：声源 attraction ↔ 上一帧队长。 */
  const turnstiles = soundList.filter(s => s.kind === 'turnstile' && s.attraction)
  const lastQueue = new Map<string, number>()
  let beepDue: { id: string; at: number }[] = []
  const cues: string[] = []
  let audioStarted = false
  let cueT = -1
  const unlockAudio = () => {
    const ac = existingCityAudio()
    if (ac) void resumeCityAudio(ac)
  }
  const gestureHost = typeof window !== 'undefined' ? window : null
  gestureHost?.addEventListener('pointerdown', unlockAudio, { passive: true })
  gestureHost?.addEventListener('keydown', unlockAudio)

  // 乘坐设施动态件（旋转木马转子 / 秋千吊椅 / 极限旋转臂）：远了不画
  const rides = root.children.filter(o => o.userData.mldRide === true)
  let rideClock = 0
  /** 各设施细节组的绘制量（建好后不变；实例网格按当时 count），第 5 级回升估算要加回被距离收起的那些。 */
  const rideCost = new Map<THREE.Object3D, PassCost>()
  const rideCostOf = (o: THREE.Object3D): PassCost => {
    let c = rideCost.get(o)
    if (c) return c
    c = { calls: 0, tris: 0 }
    o.traverse(m => {
      const g = (m as THREE.Mesh).geometry
      if (!(g instanceof THREE.BufferGeometry) || m instanceof THREE.Points || !(m as THREE.Mesh).isMesh) return
      const n = (g.index ? g.index.count : g.attributes.position?.count ?? 0) / 3
      c!.calls++
      c!.tris += m instanceof THREE.InstancedMesh ? n * m.count : n
    })
    c.tris = Math.round(c.tris)
    rideCost.set(o, c)
    return c
  }
  /** 第 5 级本轮被距离收起的设施细节件（回到 4 级会重新画）。 */
  const rideHeld: PassCost = { calls: 0, tris: 0 }
  // atmos 验收快照（R1b-5）用的临时对象 + 片区卡陈设锚点
  const atmosFrustum = new THREE.Frustum()
  const atmosPV = new THREE.Matrix4()
  const atmosCam = new THREE.Vector3()
  const atmosSphere = new THREE.Sphere()
  const propAnchors = landPropAnchors()
  festive.step(MLD_PARK.arrival.x, MLD_PARK.arrival.z)

  // ── base 图层 / 投影整理（REFLECT 只留天际线 / 地标代理 / 驳岸；投影只走阴影 pass 代理）──
  land.ground?.layers.disable(REFLECT_LAYER)
  if (land.walls) land.walls.castShadow = false
  const casterMat = new THREE.MeshBasicMaterial({ color: 0x000000 })
  casterMat.name = 'mld-caster'
  const treeMeshes: THREE.InstancedMesh[] = []
  const allTrees: THREE.InstancedMesh[] = []
  for (const o of root.children) {
    if (!(o instanceof THREE.InstancedMesh) || !o.name.startsWith('mld-trees-')) continue
    o.castShadow = false
    o.layers.disable(REFLECT_LAYER)
    allTrees.push(o)
    if (o.name !== 'mld-trees-bush') treeMeshes.push(o)
  }
  const treeCaster = desktop ? createTreeCaster(treeMeshes, casterMat, CASTER_LAYER) : null
  if (treeCaster) root.add(treeCaster.mesh)
  // R3b：主画面树实例按视锥压缩（阴影代理读自己的快照）；移动档再截 TREE_MAX_M_MOBILE 外的树（雾里本就看不清）
  const treeCull = createTreeCull(allTrees, desktop ? 0 : TREE_MAX_M_MOBILE)
  const busCast: THREE.Mesh[] = []
  bus.group.updateMatrixWorld(true)
  bus.group.traverse(o => {
    const mesh = o as THREE.Mesh
    if (mesh.isMesh) {
      const mat = mesh.material as THREE.Material
      if (!mat.transparent && mat.depthWrite !== false) busCast.push(mesh)
    }
    o.castShadow = false
    o.layers.disable(REFLECT_LAYER)
  })
  const busCaster = desktop ? bakeStaticCaster(busCast, root, casterMat, CASTER_LAYER, 'mld-bus-caster') : null
  if (busCaster) root.add(busCaster)
  if (!desktop) for (const m of bridges.cells) m.layers.disable(CASTER_LAYER)

  // 光池 / 光晕（白天隐藏）
  const pools = root.getObjectByName('mld-pools') ?? null
  const glows = root.getObjectByName('mld-glows') ?? null
  // R1b-7 倒影让位图层：天际线层（天空、灯光、群峰剪影、远圈总表、驳岸、光晕）+ 桥梁镜像单独一层（让位 2 级仍保留）。
  for (const o of [dome, sun, hemi, land.skyline, land.walls, farBatch.mesh, glows]) o?.layers.enable(REFLECT_LEAN_LAYER)
  bridges.mirror?.layers.enable(REFLECT_BRIDGE_LAYER)

  const streamRoot = new THREE.Group()
  streamRoot.name = 'mld-stream'
  root.add(streamRoot)
  root.updateMatrixWorld(true)

  // ── 资源账本：base 整树入账（流式根此时为空）+ 水面 RT / 贴图 + 高度场等 uniform 贴图 + 共享材质 ──
  const ledger = createResourceLedger()
  ledger.trackObject('base', root, { geometries: true, materials: true, textures: true, label: 'base' })
  for (const c of bridgeLod) ledger.trackGeometry('base', c.lean, c.lean.name)
  ledger.trackObject('base', dome, { geometries: true, materials: true, textures: true, label: 'sky' })
  ledger.trackObject('base:player', player.avatar, { geometries: true, materials: true, textures: true, label: 'player' })
  ledger.trackRenderTarget('base', water.resources.renderTarget, 'water:mirror')
  for (const t of water.resources.textures) ledger.trackTexture('base', t, 'water')
  for (const t of b.textures) ledger.trackTexture('base', t, t.name || 'base:texture')
  ledger.trackMaterial('base', casterMat, 'caster')
  const trackToon = () => {
    for (const m of toon.materials()) ledger.trackMaterial('base', m, `toon:${m.name || m.type}`)
  }
  trackToon()

  // J10：玩家与近景 NPC 换桂林 OL 同款角色（异步加载，挂好后入账本；加载失败保留方块兜底）。
  const trackGlol = (owner: string) => (obj: THREE.Object3D, label: string) => {
    ledger.trackObject(owner, obj, { geometries: true, materials: true, textures: true, label })
  }
  player.startGlol(trackGlol('base:player'), tier)
  festive.setOnSwap?.(mesh => ledger.trackObject('base', mesh, { geometries: true, label: 'festive-vendors' }))
  crowd.startGlol(trackGlol('base:crowd-glol'))
  // 营销氛围滤镜与 1000× 场地奇观（?mldMood=golden|bluehour|vintage|off；玩家默认 golden，?verify 默认 off 零回归）
  let teleportFn: ((x: number, z: number, yaw?: number) => void) | null = null
  const festivalMood = createFestivalMood({
    tier, root, dome, sun, hemi, water, toon,
    onTrack: trackGlol('base'),
    onTeleport: (x, z, yaw) => teleportFn?.(x, z, yaw),
  })

  // ── 流式 ──
  const streamer = createStreamer({
    tier,
    root: streamRoot,
    ledger,
    // <= 0：settle() 同步连续跑完（入园 / 瞬移 / 验收机位当帧收敛）。
    settleSliceMs: 0,
    estimateCost: (unit, ring) => costOf(groupByKey.get(unit.key), ring),
  })
  const pieceMats = { toon, caster: casterMat }
  /** 外缘子块分段网格（ClusterSpec.fringe，现只有 europe/kart 近 / 中 toon）：prepare 里主相机每帧判一次两段。 */
  const splitMeshes = new Set<THREE.Mesh>()
  const onSplit = (m: THREE.Mesh) => splitMeshes.add(m)
  for (const g of groups) {
    const spec = specByKey.get(g.key)
    const owner: StreamOwner = spec ? spec.land : 'dress'
    const cast = desktop && (spec ? spec.spec.cast : true)
    streamer.register(
      {
        key: g.key,
        owner,
        center: [g.cx, g.cz],
        radius: g.radius,
        layer: 'near',
        rings: groupRings(g),
        reflect: spec ? spec.spec.reflect : false,
        cast,
      },
      // 分段只按主相机剔除：进倒影层的簇（reflect）不登记，镜面 pass 照画全段
      pieceProducer(g, pieceMats, cast, spec && !spec.spec.reflect ? onSplit : undefined),
    )
  }

  let disposed = false
  let lastLeak: LeakSummary | null = null
  let currentZone: MldZoneId = 'gate'
  let zoneClock = 0
  let lastNight = -1
  let lastGlow = -1
  let clock = 0
  let lastX = 0
  let lastZ = 0
  let speed = 0
  const farSeen = new Map<string, number>()

  const viewOf = (): StreamView => ({
    x: player.x,
    z: player.z,
    camX: camera.position.x,
    camZ: camera.position.z,
    yaw: player.yaw,
    speed,
  })

  /**
   * 让位第 4 级：玩家黑描边壳（GLOL creator-*-outline，与身体同面数约 5k △ + 1 DC）不画。
   * 只有桌面档跑让位，桌面档描边默认开（GLOL_PEOPLE_BUDGET.desktop.playerOutline）。
   */
  let outlinePeak = false
  const setPlayerOutline = (on: boolean) =>
    player.avatar.traverse(o => {
      if (o.name === 'creator-body-outline' || o.name === 'creator-outline') o.visible = on
    })
  /** 让位第 4 级（pass-yield peakAt）：簇阴影代理只画峰值截（piece.ts CASTER_PEAK_TRIS）。 */
  let casterPeak = false
  const fixCasters = () => pinCasterLayers(streamRoot, desktop, casterPeak)

  // R1b-5b：远圈视锥压缩（相机背后 / 两侧外的远簇不进索引；左右 + 近裁面三面判定、球外扩 FAR_CULL_PAD_M）
  const farBounds = new Map(groups.map(g => [g.key, { x: g.cx, z: g.cz, r: Math.hypot(g.radius, FAR_CULL_HALF_H) + FAR_CULL_PAD_M }]))
  const farFrustum = new THREE.Frustum()
  const farPV = new THREE.Matrix4()
  const farPt = new THREE.Vector3()
  let farDrawn = 0
  const farInView = (key: string): boolean => {
    const bd = farBounds.get(key)
    if (!bd) return true
    farPt.set(bd.x + root.position.x, root.position.y + 20, bd.z + root.position.z)
    const pl = farFrustum.planes
    // three Frustum：0 右 / 1 左 / 5 近
    return pl[0].distanceToPoint(farPt) >= -bd.r && pl[1].distanceToPoint(farPt) >= -bd.r && pl[5].distanceToPoint(farPt) >= -bd.r
  }
  const refreshFar = (instant: boolean) => {
    if (!farBatch.mesh) return
    farFrustum.setFromProjectionMatrix(farPV.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse))
    farDrawn = farBatch.show(key => {
      if (streamer.residency(key) === 'far') {
        farSeen.set(key, clock)
        return farInView(key)
      }
      if (instant) {
        farSeen.delete(key)
        return false
      }
      const at = farSeen.get(key)
      return at !== undefined && clock - at < FAR_LINGER_S && farInView(key)
    })
  }

  let shadowDirty = true
  // R1b-7 附加 pass 让位（core/pass-yield.ts）：只在桌面档跑（移动档本就不画倒影、不投影）。
  const yieldState = createYieldState()
  let shadowReach = SHADOW_REACH
  let rideSplit = false
  /**
   * 按当前让位档同步各杠杆（下一帧生效）：第 1 级起阴影收近；第 4 级收人群峰值、玩家描边壳、阴影代理峰值截；
   * 第 5 级设施细节件收近（step 里按 rideClock 一轮生效）。
   */
  const applyYield = () => {
    // 第 5 级进出：设施细节件的距离门限下一步就换（不等 0.25 s 一轮）
    if (rideSplit !== splitAt(yieldState.stage)) {
      rideSplit = splitAt(yieldState.stage)
      rideClock = 0
    }
    const peak = peakAt(yieldState.stage)
    crowd.setPeak(peak)
    if (outlinePeak !== peak) {
      outlinePeak = peak
      setPlayerOutline(!peak)
    }
    if (casterPeak !== peak) {
      casterPeak = peak
      fixCasters()
      shadowDirty = true
    }
    const reach = shadowNearAt(yieldState.stage) ? SHADOW_REACH_NEAR : SHADOW_REACH
    if (reach !== shadowReach) {
      shadowReach = reach
      shadowDirty = true
    }
  }
  const resetYield = () => {
    Object.assign(yieldState, createYieldState())
    applyYield()
  }
  /** 同步收敛（settleSliceMs = 0：settle 的 Promise 在返回前已完成全部工作）。传送 / 机位是画面断点，让位档从全量重新判定。 */
  const settleNow = () => {
    void streamer.settle(viewOf())
    fixCasters()
    refreshFar(true)
    resetYield()
    shadowDirty = true
  }

  player.place(MLD_PARK.arrival.x, MLD_PARK.arrival.z, MLD_PARK.arrival.yaw)
  camera.updateMatrixWorld()
  lastX = player.x
  lastZ = player.z
  settleNow()
  currentZone = zoneAt(player.x, player.z)
  // R1b-5 开场镜头：下车先望天际线（方位 335°：蹦极 345° / 三拱门楼 350° / 飞翔 357° 都在画内），
  // 0.5 s 后 2.5 s 缓转到正门（落点朝向 ≈ 290°）；任何输入跳过。yaw = −方位。
  player.startIntro(-(335 * Math.PI) / 180, MLD_PARK.arrival.yaw)
  camera.updateMatrixWorld()
  // IDOK-644 公交连续过渡（park/transit.ts）：大巴沿车身轴开动，烘焙的阴影代理跟着平移。
  const busRest = bus.group.position.clone()
  const transit = createParkTransit({
    bus,
    player,
    camera,
    night: () => Math.min(1, Math.max(0, env.night)),
    onMove: () => {
      shadowDirty = true
      busCaster?.position.set(bus.group.position.x - busRest.x, 0, bus.group.position.z - busRest.z)
    },
    // 下车后直接面向正门，只让吊臂缓回跟拍长度；天际线横摇留给无大巴的直达入园（startIntro 默认路径）。
    intro: () => {
      const yaw = yawFacing(MLD_PARK.gate.x - player.x, MLD_PARK.gate.z - player.z)
      player.startIntro(yaw, yaw, 0.8, 0.12, 4.5, 0)
    },
  })
  // IDOK-644 项目 F 互动：排队走位 + 第一视角乘坐（相机接管在骨骼推进之后）。
  const seats = takeSeats(b)
  const oldRide = createRideSession({
    attractions: specs.flatMap(l => l.attractions).filter(a => !crowdFlows.has(a.id)),
    sim: crowd.sim,
    player,
    camera,
    rides: rideLayer,
    seats,
    arches: new Map([...mazes.plans.values()].map(m => [m.id, [m.arch.x, m.arch.z] as const])),
    blocked: () => transit.active,
  })
  const flow = createFlowSession({ projects: flowProjects, sim: crowd.sim, player, camera, rides: rideLayer, seats, blocked: () => transit.active })
  // V2-A 真人乘客：NPC 坐进与玩家同一套座位
  crowd.setSeats(riderSeats(new Map(flowProjects.map(p => [p.spec.id, p.cfg.seat])), seats))
  crowd.setSceneRiders(takeSceneRiders(b))
  /** F / HUD / busy 合一：流程项目优先（两边互斥：同一时刻只会有一边 busy）。 */
  const ride: RideSession = {
    update(dt, clock) {
      if (!flow.busy) oldRide.update(dt, clock)
      if (!oldRide.busy) flow.update(dt, clock)
    },
    hud: () => (flow.busy ? flow.hud() : oldRide.busy ? oldRide.hud() : (flow.hud() ?? oldRide.hud())),
    interact: () => (oldRide.busy ? oldRide.interact() : flow.interact() || oldRide.interact()),
    get busy() {
      return flow.busy || oldRide.busy
    },
    state() {
      if (!flow.busy) return oldRide.state()
      const f = flow.state()
      const riding = f.stage === 'seating' || f.stage === 'ride' || f.stage === 'landed' || f.stage === 'unseating'
      return { phase: riding ? 'ride' : 'queue', id: f.id }
    },
  }
  const hudZone = createHudZone(specs.flatMap(l => l.attractions), zoneAt)
  // IDOK-644 R5 集印 + 合影：接驳 / 排队 / 乘坐中不盖章、不进合影（集印记录存 localStorage `mld.stamps.v1`）。
  const play = createPlaySession({ specs, player, blocked: () => transit.active || ride.busy })
  // IDOK-644 V1 小游戏：房间 + 借游客 + 场景件（play/games/）；接驳 / 排队 / 乘坐 / 合影中不入座。
  const games = createGameHost({ toon, tier, player, agents: crowd.sim.agents, paths: getPathQuery(), extra: b.extra, blocked: () => transit.active || ride.busy || player.photoActive })
  root.add(games.group)
  ledger.trackObject('base:games', games.group, { geometries: true, materials: true, label: 'games' })
  // IDOK-644 V1 项目插件：各项目会话只加自己目录，宿主自动收集。
  const mods = createModHost({ toon, tier, player, agents: crowd.sim.agents, paths: getPathQuery(), extra: b.extra, blocked: () => transit.active || ride.busy || player.photoActive || games.busy, ride: () => flow.state() }, modList)
  root.add(mods.group)
  ledger.trackObject('base:mods', mods.group, { geometries: true, materials: true, label: 'mods' })
  // 人群先摆一帧（实例可见 → warm() 的 compileAsync 能编到 crowd 变体，进园首帧不卡）。
  crowd.step(0, viewOf(), Math.min(1, Math.max(0, env.night)))
  // 流式件全部挂好后补登记晚建的共享材质变体（slot 按几何属性取变体）。
  trackToon()

  const staticTriangles = liveTriangles(root)
  let texBytes = bus.textureBytes + water.textureBytes() + (desktop ? SHADOW_SIZE * SHADOW_SIZE * 8 : 0)
  for (const tex of b.textures) texBytes += textureBytes(tex)

  const glowMats = b.lit.filter(m => 'uScale' in m.uniforms)
  const buildMs = performance.now() - t0

  // 滚轮推拉吊臂：ui.ts 不收滚轮，这里只在园区存续期挂一个被动监听，且只认画布 / 园区拖拽层上的滚动。
  const onWheel = (e: WheelEvent) => {
    if (disposed) return
    const t = e.target
    if (!(t instanceof Element) || !(t instanceof HTMLCanvasElement || t.closest('.mld-park__layer'))) return
    player.zoom(e.deltaMode === 1 ? e.deltaY * 40 : e.deltaMode === 2 ? e.deltaY * 400 : e.deltaY)
  }
  const wheelHost = typeof window !== 'undefined' ? window : null
  wheelHost?.addEventListener('wheel', onWheel, { passive: true })

  // 夜场半球光保底：只做「下限 + 轻微提亮冷蓝天光 / 暖地光」，不改宿主 env，城园色调仍一致。
  const NIGHT_SKY = new THREE.Color(0x66729a)
  const NIGHT_GROUND = new THREE.Color(0x5a4a3c)
  const syncLights = () => {
    sun.color.copy(env.sunColor)
    sun.intensity = env.sunPower
    const n = Math.min(1, Math.max(0, env.night))
    hemi.color.copy(env.hemiSky).lerp(NIGHT_SKY, n * 0.32)
    hemi.groundColor.copy(env.hemiGround).lerp(NIGHT_GROUND, n * 0.28)
    hemi.intensity = Math.max(env.hemiPower, 1.05 * n + env.hemiPower * (1 - n))
  }

  const syncNight = (night: number) => {
    if (Math.abs(night - lastNight) < 0.002) return
    lastNight = night
    land.groundNight.value = night
    setNight(b.lit, night)
    for (const e of b.emissive) e.mat.emissiveIntensity = e.day + (e.night - e.day) * night
    // night 槽四个变体（设施 / 游戏 / 彩蛋 / 卡丁车灯）与移动档夜灯变体（kits/night-lamp.ts）共用一个 uMldNight。
    b.toon.setNight(night)
    const fx = night >= NIGHT_FX_MIN
    if (pools) pools.visible = fx
    if (glows) glows.visible = fx
    // 阴影淡出（不改 castShadow → 不触发材质重编译）；天亮回到 > 0 时先重画一次阴影图
    const u = Math.min(1, Math.max(0, (night - SHADOW_NIGHT_FROM) / (SHADOW_NIGHT_OFF - SHADOW_NIGHT_FROM)))
    const si = 1 - u * u * (3 - 2 * u)
    if (si > 0 && sun.shadow.intensity <= 0) shadowDirty = true
    sun.shadow.intensity = si
  }

  // ── 太阳阴影：光源系内按纹素对齐，移动 / 转身超过阈值或定时才重画阴影图 ──
  const sunDir = new THREE.Vector3()
  const lx = new THREE.Vector3()
  const ly = new THREE.Vector3()
  const centre = new THREE.Vector3()
  let shadowX = Infinity
  let shadowZ = Infinity
  let shadowAt = -Infinity
  const texel = (2 * SHADOW_HALF) / SHADOW_SIZE
  const half = SHADOW_HALF + SHADOW_MARGIN
  const inShadowBox = (wx: number, wy: number, wz: number): boolean => {
    const dx = wx - centre.x
    const dy = wy - centre.y
    const dz = wz - centre.z
    if (Math.hypot(dx, dz) > shadowReach) return false
    return Math.abs(dx * lx.x + dy * lx.y + dz * lx.z) <= half && Math.abs(dx * ly.x + dy * ly.y + dz * ly.z) <= half
  }
  const _bc = new THREE.Vector3()
  const placeSun = (): boolean => {
    // 移动档只按园区/主城太阳方向摆平行光（style/sun.ts，口径同下），不做任何阴影工作。
    if (!desktop) return aimSun(sun, festivalMood.sunDirOverride ?? env.sunDir, sunDir)
    if (sun.shadow.intensity <= 0) return false
    const now = performance.now()
    const cx = player.x - Math.sin(player.yaw) * SHADOW_LEAD
    const cz = player.z - Math.cos(player.yaw) * SHADOW_LEAD
    if (!shadowDirty && Math.hypot(cx - shadowX, cz - shadowZ) < SHADOW_MOVE && now - shadowAt < SHADOW_EVERY_MS) return false
    shadowDirty = false
    shadowX = cx
    shadowZ = cz
    shadowAt = now
    sunDir.copy(festivalMood.sunDirOverride ?? env.sunDir)
    if (!(sunDir.lengthSq() > 1e-8)) sunDir.set(0.3, 1, 0.2)
    sunDir.normalize()
    if (sunDir.y < SUN_MIN_Y) {
      const h = Math.hypot(sunDir.x, sunDir.z) || 1
      const k = Math.sqrt(1 - SUN_MIN_Y * SUN_MIN_Y) / h
      sunDir.set(sunDir.x * k, SUN_MIN_Y, sunDir.z * k)
    }
    // 光源相机基：z = 指向太阳，x = up × z，y = z × x（与 DirectionalLight 阴影相机 lookAt 一致）
    lx.crossVectors(UP, sunDir)
    if (lx.lengthSq() < 1e-8) lx.set(1, 0, 0)
    lx.normalize()
    ly.crossVectors(sunDir, lx)
    centre.set(cx, player.pose().y, cz)
    const u = Math.round(centre.dot(lx) / texel) * texel
    const v = Math.round(centre.dot(ly) / texel) * texel
    const w = centre.dot(sunDir)
    centre.copy(lx).multiplyScalar(u).addScaledVector(ly, v).addScaledVector(sunDir, w)
    sun.target.position.copy(centre)
    sun.position.copy(centre).addScaledVector(sunDir, 320)
    sun.target.updateMatrixWorld()
    sun.updateMatrixWorld()
    // 代理按地面距离截断（黄昏光线贴地时阴影相机视锥沿光线拉长，旧做法把整排远景都画进阴影图）。
    treeCaster?.update((x, y, z) => inShadowBox(x, y + MLD_PARK_Y, z))
    for (const m of bridges.cells) {
      const s = m.geometry.boundingSphere
      if (!s) continue
      _bc.copy(s.center).applyMatrix4(m.matrixWorld)
      const near = Math.hypot(_bc.x - centre.x, _bc.z - centre.z) <= shadowReach + s.radius
      if (near) m.layers.enable(CASTER_LAYER)
      else m.layers.disable(CASTER_LAYER)
    }
    if (busCaster) {
      const s = busCaster.geometry.boundingSphere
      busCaster.visible = !!s && Math.hypot(s.center.x - centre.x, s.center.z - centre.z) <= shadowReach + s.radius
    }
    // 让位收近时簇阴影代理同样按地面距离截断（step 里 fixCasters 每帧复位图层，这里只影响本次阴影 pass）。
    if (shadowReach < SHADOW_REACH) {
      streamRoot.traverse(o => {
        if (!o.userData.mldCaster || !(o as THREE.Mesh).isMesh) return
        const g = (o as THREE.Mesh).geometry
        if (!g.boundingSphere) g.computeBoundingSphere()
        const s = g.boundingSphere
        if (!s) return
        _bc.copy(s.center).applyMatrix4(o.matrixWorld)
        const r = s.radius * o.matrixWorld.getMaxScaleOnAxis()
        if (Math.hypot(_bc.x - centre.x, _bc.z - centre.z) > shadowReach + r) o.layers.disable(CASTER_LAYER)
      })
    }
    return true
  }

  // 阴影专用 pass 相机：远在地下、近远裁面只有 0.1 m 厚 → 主画面阶段什么都不画，只让 WebGLShadowMap 收集 CASTER_LAYER 投影体。
  const casterCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 0.2)
  casterCam.name = 'merryland-shadow-pass'
  casterCam.position.set(0, -1e6, 0)
  casterCam.lookAt(0, -2e6, 0)
  casterCam.layers.set(CASTER_LAYER)
  casterCam.updateMatrixWorld()

  const borrowShadows = (renderer: THREE.WebGLRenderer, update: boolean): ShadowState => {
    const sm = renderer.shadowMap
    const prev: ShadowState = { enabled: sm.enabled, type: sm.type, autoUpdate: sm.autoUpdate, needsUpdate: sm.needsUpdate }
    sm.enabled = true
    sm.type = THREE.PCFShadowMap
    sm.autoUpdate = false
    sm.needsUpdate = update
    return prev
  }
  const restoreShadows = (renderer: THREE.WebGLRenderer, prev: ShadowState) => {
    const sm = renderer.shadowMap
    sm.enabled = prev.enabled
    sm.type = prev.type
    sm.autoUpdate = prev.autoUpdate
    sm.needsUpdate = prev.needsUpdate
  }

  // 外缘子块分段剔除：只按主相机、每帧一次；流式器已卸下的网格（宿主组脱离场景）出表，宿主组隐藏时跳过。
  // 分段网格不在倒影层（kart reflect = false）也不在 CASTER_LAYER（阴影走独立代理），倒影 / 阴影 pass 都画不到它们。
  const splitFrustum = new THREE.Frustum()
  const splitPV = new THREE.Matrix4()
  const cullSplit = () => {
    if (!splitMeshes.size) return
    splitFrustum.setFromProjectionMatrix(splitPV.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse))
    for (const m of splitMeshes) {
      const host = m.parent
      if (!host?.parent) {
        splitMeshes.delete(m)
        continue
      }
      if (host.visible) cullSplitMesh(m, splitFrustum)
    }
  }

  const prepare = (renderer: THREE.WebGLRenderer) => {
    mountDiag(renderer)
    renderer.getSize(SIZE)
    const aspect = SIZE.y > 0 ? SIZE.x / SIZE.y : camera.aspect
    if (Math.abs(aspect - camera.aspect) > 1e-4) {
      camera.aspect = aspect
      camera.updateProjectionMatrix()
    }
    syncLights()
    dome.update()
    festivalMood.applyFrame(atmo.uTime.value as number, renderer, camera)
    camera.updateMatrixWorld()
    treeCull?.update(camera, root)
    cullSplit()
    updateBridgeLod()
    // 远圈视锥压缩用当帧相机（step 里那次读的是上一帧矩阵）；集合不变时 show() 只比签名
    refreshFar(false)
  }

  // ── 近镜头让镜（R1b-5b）：道具 / 树 / 招牌 / 灯具 / 游客材质共享 kit.CAM_CLEAR；只在园区主画面 pass 打开 ──
  // 深度项只防近裁面（≤ 1.2 m）；挡在相机与玩家之间的由 mldClearCut 的玩家视锥抖动渐隐（12-04 老板反馈⑤）
  const _clearFwd = new THREE.Vector3()
  const clearOn = () => {
    const p = player.pose()
    const clearM = Math.min(CAM_NEAR_CLEAR_M, player.cameraDistance() - 0.6)
    camera.getWorldDirection(_clearFwd)
    CAM_CLEAR.uMldClearP.value.set(p.x + root.position.x, p.y, p.z + root.position.z, clearM > 0.3 ? 1 : 0)
    CAM_CLEAR.uMldClearF.value.set(_clearFwd.x, _clearFwd.y, _clearFwd.z, Math.max(0.3, clearM))
  }
  const clearOff = () => {
    CAM_CLEAR.uMldClearP.value.w = 0
  }

  // ── 帧压力护栏（FRAME_TARGET）：超额快抬、回落慢放；作用于人群名额与远树距离，下一帧生效 ──
  const target = FRAME_TARGET[tier]
  let pressure = 0
  let appliedPressure = -1
  let treeMaxNow = desktop ? 0 : TREE_MAX_M_MOBILE
  const diag = { mainCalls: 0, mainTris: 0, mirrorCalls: 0, mirrorTris: 0, shadowCalls: 0, shadowTris: 0 }
  /** 本帧倒影是否按第 5 级错帧沿用上一帧（没重画）。 */
  let mirrorHeld = false
  // 帧时长护栏：真机持续慢帧（≈ <40 fps）也按超额处理，弱机先减人减远树（DPR 由主循环另调）。
  // 自动化环境（navigator.webdriver）不启用，免得无头后台节流误伤验收计数。
  const frameGuard = typeof navigator !== 'undefined' && !navigator.webdriver && typeof performance !== 'undefined'
  let lastFrameAt = 0
  let frameMs = 16.7
  const stepPressure = (calls: number, tris: number) => {
    let slow = 0
    if (frameGuard) {
      const now = performance.now()
      const ms = lastFrameAt > 0 ? now - lastFrameAt : 16.7
      lastFrameAt = now
      // 切页 / 卡死回来的超长帧不计入
      if (ms < 250) frameMs += (ms - frameMs) * 0.05
      slow = frameMs > 25 ? frameMs / 25 : frameMs < 19 ? 0 : 1
    }
    const over = Math.max(tris / (target.tris * 0.96), calls / (target.calls - 2), slow > 1 ? slow : 0)
    // 抬升按超额比例渐进（单帧尖峰不再一步砍人）；回落带宽滞回，避免人数在阈值附近来回跳。
    if (over > 1) pressure = Math.min(1, pressure + Math.min(0.05, 0.006 + (over - 1) * 0.2))
    else if (slow < 1 && tris < target.tris * 0.8 && calls < target.calls - 8) pressure = Math.max(0, pressure - 0.004)
    if (Math.abs(pressure - appliedPressure) < 0.02 && pressure > 0) return
    if (pressure === appliedPressure) return
    appliedPressure = pressure
    // 人群最多收到一半（crowd 内部再限速）；远树先让。
    crowd.setDrawScale(1 - 0.5 * pressure)
    const far = desktop ? 0 : TREE_MAX_M_MOBILE
    const pressed = TREE_MAX_M_PRESSED[tier]
    // 桌面不截（0）→ 压力起来后从 400 m 线性收到 150 m
    const from = far > 0 ? far : 400
    treeMaxNow = pressure <= 0 ? far : from + (pressed - from) * pressure
    treeCull?.setMaxDist(treeMaxNow)
  }

  // ── 附加 pass 让位（R1b-7，core/pass-yield.ts）：按 MLD_BUDGET 硬红线逐级收阴影、收倒影，下一帧生效 ──
  const yieldBudget: PassCost = { calls: MLD_BUDGET.drawCalls, tris: MLD_BUDGET.triangles }
  const stepPassYield = (shadowFresh: boolean) => {
    const shadowOn = sun.shadow.intensity > 0
    const changed = stepYield(
      yieldState,
      {
        now: performance.now(),
        main: { calls: diag.mainCalls, tris: diag.mainTris },
        mirror: { calls: diag.mirrorCalls, tris: diag.mirrorTris },
        mirrorDrawn: diag.mirrorCalls > 0,
        mirrorHeld,
        held: rideHeld,
        shadow: shadowOn ? { calls: diag.shadowCalls, tris: diag.shadowTris } : { calls: 0, tris: 0 },
        shadowOn,
        shadowFresh,
      },
      yieldBudget,
    )
    // 第 4 级：附加 pass 已让到底仍超线 → 收主画面峰值项（人群峰值上限：不画带骨骼 NPC、近圈名额封顶）
    if (changed) applyYield()
  }

  const streamStats = (): ParkStreamSnapshot => {
    const s = streamer.stats()
    return { near: s.resident.near, mid: s.resident.mid, far: s.resident.far, pending: s.pending, buildMsLastFrame: s.buildMsLastFrame, over: s.over, demoted: s.demoted }
  }

  /** 声景：听者 = 玩家脚底 + 相机水平朝向；设施尖叫与动画同一时钟（atmo.uTime）；闸机放行一人一声「嘀」。 */
  const stepAudio = (dt: number, t: number, night: number) => {
    if (!audioStarted) {
      const ac = existingCityAudio()
      if (ac) {
        ambience.start(ac)
        audioStarted = true
      }
    }
    const listener: AmbienceListener = {
      x: player.x,
      z: player.z,
      yaw: player.yaw,
      weights: bgmWeights(specs, player.x, player.z, currentZone),
      night,
      crowdNear: crowd.stats().near,
    }
    ambience.update(listener, dt)
    if (cueT >= 0 && t > cueT && t - cueT < 1) {
      for (const id of landCues(cueT, t, cues)) {
        ambience.trigger(id)
        lastFired.set(id, t)
      }
    }
    cueT = t
    for (const s of turnstiles) {
      const key = s.attraction as string
      const q = crowd.sim.queueLength(key)
      const prev = lastQueue.get(key) ?? q
      lastQueue.set(key, q)
      const passed = Math.min(3, prev - q)
      for (let k = 0; k < passed; k++) beepDue.push({ id: s.id, at: clock + k * 0.55 })
    }
    if (beepDue.length) {
      const due = beepDue.filter(e => e.at <= clock)
      if (due.length) {
        for (const e of due) {
          ambience.trigger(e.id)
          lastFired.set(e.id, t)
        }
        beepDue = beepDue.filter(e => e.at > clock)
      }
    }
  }

  const frameStatsNow = (): MldFrameDiag => {
    const m = new Map<string, number>()
    if (!disposed) {
      camera.updateMatrixWorld()
      atmosFrustum.setFromProjectionMatrix(atmosPV.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse))
      liveTriangles(scene, m, atmosFrustum)
    }
    const top = [...m.entries()].sort((a, b) => b[1] - a[1]).slice(0, 10).map(([k, v]) => [k, Math.round(v)] as [string, number])
    return {
      ...diag,
      farTris: farDrawn,
      farTotal: farBatch.totalTris,
      treeMaxM: treeMaxNow,
      pressure: Math.round(pressure * 100) / 100,
      yieldStage: yieldState.stage,
      top,
      // R4 C 组：同一张视锥内「网格名 → △」表分内容 / 基建，倒影与阴影 △ 记在基建一侧
      content: contentShare(m, diag),
    }
  }

  // IDOK-644 阶段1 只读诊断（?mldDiag=1 / ?verify）：window.__mldDiag，首次拿到真实 renderer 时挂载，离园卸载。
  let diagMounted = false
  const mountDiag = (renderer: THREE.WebGLRenderer) => {
    if (diagMounted || disposed || !npcDiagEnabled()) return
    diagMounted = true
    mountNpcDiag(createNpcDiag({ scene, renderer, crowdStats: () => crowd.stats(), frameStats: frameStatsNow, crowdPositions: () => crowd.debugPositions() }))
  }

  const parkObj: ParkScene = {
    mood: festivalMood,
    scene,
    arrive: async start => {
      await transit.arrive(start)
      festivalMood.triggerArrival()
    },
    depart: () => transit.depart(),
    get inTransit() {
      return transit.active
    },
    skipTransit: () => transit.skip(),
    camera,
    player,
    ride,
    flow,
    play,
    games,
    mods,
    buildMs,
    staticTriangles,
    triangleBreakdown() {
      const m = new Map<string, number>()
      liveTriangles(root, m)
      return [...m.entries()].map(([k, v]) => [k, Math.round(v)] as const).sort((a, b) => b[1] - a[1])
    },
    frameStats: frameStatsNow,
    textureBytes: texBytes,
    tier,
    zone: () => currentZone,
    zoneName: () => MLD_ZONE_LABEL[currentZone].name,
    returnDistance() {
      const d = returnDoorPoint()
      return Math.hypot(player.x - d.x, player.z - d.z)
    },
    pose: () => player.pose(),
    teleport(x, z, yaw) {
      const p = player.place(x, z, yaw ?? player.yaw)
      currentZone = hudZone(p.x, p.z, ride.busy ? ride.state() : null)
      if (!disposed) {
        camera.updateMatrixWorld()
        lastX = player.x
        lastZ = player.z
        settleNow()
      }
      return p
    },
    crowdStats: () => crowd.stats(),
    crowdPositions: () => crowd.debugPositions(),
    atmosStats() {
      if (disposed) return { ridesMovingInView: [], soundCues: [], propKinds: [], peopleInView: 0 }
      camera.updateMatrixWorld()
      atmosFrustum.setFromProjectionMatrix(atmosPV.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse))
      camera.getWorldPosition(atmosCam)
      const t = atmo.uTime.value as number
      // 大设施：运转层 6 座（骨原点球）+ 中国城 rig（可见且在动）
      const rideSet = new Set<string>()
      rideLayer.movingInView(atmosFrustum, t, root.position, rideSet)
      for (const o of rides) {
        if (!o.visible || !chinaRideMoving(o.name, t)) continue
        atmosSphere.center.copy(o.position).add(root.position)
        atmosSphere.radius = 10
        if (atmosFrustum.intersectsSphere(atmosSphere)) rideSet.add(o.name.replace(/^mld-china-/, ''))
      }
      // 声种：听者在半径内的常响 / 轮播声源 + 12 s 内触发过的同步声源（尖叫 / 闸机）+ BGM + 人声底噪
      const heard = new Set<string>()
      if (bgm[currentZone]) heard.add('bgm')
      if (crowd.stats().near > 0) heard.add('crowd')
      for (const s of soundList) {
        if (Math.hypot(s.at[0] - player.x, s.at[1] - player.z) > s.radiusM) continue
        if (s.nightOnly && env.night < 0.5) continue
        if (s.attraction) {
          const ft = lastFired.get(s.id)
          if (ft === undefined || t - ft > 12 || t < ft) continue
        }
        heard.add(s.kind)
      }
      const props = new Set<string>()
      festive.kindsInView(atmosFrustum, atmosCam, root.position, props)
      propKindsInView(propAnchors, atmosFrustum, atmosCam, root.position, props)
      const cs = crowd.stats()
      return { ridesMovingInView: [...rideSet], soundCues: [...heard], propKinds: [...props], peopleInView: cs.near + cs.mid }
    },
    shot(n) {
      if (disposed) return false
      const s = MLD_SHOTS_PROBE_28[n - 1]
      if (!s) return false
      player.release()
      player.place(s.x, s.z, s.yaw, s.pitch)
      player.setShot(s.boom, s.pitch)
      currentZone = hudZone(player.x, player.z, ride.busy ? ride.state() : null)
      lastX = player.x
      lastZ = player.z
      settleNow()
      return true
    },
    async settle() {
      if (disposed) return
      await streamer.settle(viewOf())
      if (disposed) return
      fixCasters()
      refreshFar(true)
      shadowDirty = true
    },
    streamStats,
    step(dt) {
      if (disposed) return
      player.update(dt)
      transit.step(dt)
      clock += dt
      zoneClock -= dt
      if (zoneClock <= 0) {
        zoneClock = 0.25
        currentZone = hudZone(player.x, player.z, ride.busy ? ride.state() : null)
      }
      const moved = Math.hypot(player.x - lastX, player.z - lastZ)
      speed = dt > 1e-4 ? moved / dt : 0
      lastX = player.x
      lastZ = player.z
      streamer.update(viewOf(), dt)
      streamer.pump(streamer.defaultBudgetMs)
      fixCasters()
      refreshFar(false)
      const night = festivalMood.nightOverride ?? Math.min(1, Math.max(0, env.night))
      syncNight(night)
      water.update(night)
      const t = atmo.uTime.value as number
      festivalMood.step(t)
      rideClock -= dt
      if (rideClock <= 0) {
        rideClock = 0.25
        // R1b-6：组可在 userData.mldRideShowM 里给更近的隐藏距离（移动档远处小船 / 列车）
        // IDOK-644 fix3：让位第 5 级时细节件只画 RIDE_PEAK_SHOW_M 以内的，被收起的记进 rideHeld 供回升估算
        const peakFar = splitAt(yieldState.stage)
        rideHeld.calls = 0
        rideHeld.tris = 0
        for (const o of rides) {
          const d = Math.hypot(o.position.x - player.x, o.position.z - player.z)
          const show = d <= ((o.userData.mldRideShowM as number | undefined) ?? RIDE_SHOW_M)
          o.visible = show && (!peakFar || d <= RIDE_PEAK_SHOW_M)
          if (show && !o.visible) {
            const c = rideCostOf(o)
            rideHeld.calls += c.calls
            rideHeld.tris += c.tris
          }
        }
        bus.group.visible = Math.hypot(bus.group.position.x - player.x, bus.group.position.z - player.z) <= BUS_SHOW_M
      }
      streamer.stepAnimators(t, dt, night)
      for (const anim of b.animators) anim(t, dt, night)
      rideLayer.step(t)
      ride.update(dt, t)
      play.step(dt)
      games.step(dt)
      mods.step(dt, t, night)
      festive.step(player.x, player.z)
      perimeter.step(player.x, player.z)
      crowd.step(dt, viewOf(), night)
      // 人群骨骼 / 烘焙实例本帧已摆定：插件在这之后覆写 NPC 姿态（寻宝挖铲），不实现 postCrowd 的插件零影响
      mods.postCrowd?.(dt, t, night)
      stepAudio(dt, t, night)
    },
    render(renderer) {
      if (disposed) return { calls: 0, triangles: 0 }
      prepare(renderer)
      const gs = glowScale(renderer, camera)
      if (Math.abs(gs - lastGlow) > 0.01) {
        lastGlow = gs
        for (const m of glowMats) m.uniforms.uScale.value = gs
        bus.setGlowScale(gs)
      }
      const update = placeSun()
      const prev = borrowShadows(renderer, false)
      const info = renderer.info
      try {
        info.reset()
        let extraCalls = 0
        let extraTris = 0
        if (update) {
          // 阴影专用 pass：主画面阶段空视锥 → 只画阴影图。
          renderer.shadowMap.needsUpdate = true
          renderer.render(scene, casterCam)
          renderer.shadowMap.needsUpdate = false
          // autoReset 时读本次；宿主自管（autoReset = false）时开头已清零，读到的就是阴影 pass 累计
          extraCalls += info.render.calls
          extraTris += info.render.triangles
        }
        const shadowEnd = info.render.triangles
        // R1b-5b：移动档不画水面倒影（省整条倒影 pass 的 DC；水面退回天色反射 + 岸距渐变）
        // R1b-7：让位时倒影按档收层（2 级去角色与地标代理，3 级只剩天际线层）
        // IDOK-644 fix3 让位第 5 级错帧：阴影刷新帧不重画倒影，倒影贴图沿用上一帧（上一帧真画过才沿用）
        mirrorHeld = update && splitAt(yieldState.stage) && diag.mirrorCalls > 0
        const mirrorCalls = mirrorHeld ? 0 : water.renderMirror(renderer, scene, camera, desktop, mirrorLevelAt(yieldState.stage))
        // autoReset 时倒影的 render() 先清零统计：读到的就是倒影本身；宿主自管时减去阴影 pass 累计
        const mirrorTris = mirrorCalls > 0 ? (info.autoReset ? info.render.triangles : info.render.triangles - shadowEnd) : 0
        const preCalls = info.autoReset ? 0 : info.render.calls
        const preTris = info.autoReset ? 0 : info.render.triangles
        clearOn()
        renderer.render(scene, camera)
        // autoReset 时每次 render() 先清零统计：阴影 pass / 倒影的计数另外加回来。
        const calls = info.autoReset ? info.render.calls + mirrorCalls + extraCalls : info.render.calls
        const triangles = info.autoReset ? info.render.triangles + extraTris + mirrorTris : info.render.triangles
        diag.mainCalls = info.render.calls - preCalls
        diag.mainTris = info.render.triangles - preTris
        diag.mirrorCalls = mirrorCalls
        diag.mirrorTris = mirrorTris
        diag.shadowCalls = update ? extraCalls : diag.shadowCalls
        diag.shadowTris = update ? extraTris : diag.shadowTris
        // 本函数开头已 info.reset()：宿主自管 info（autoReset = false，主城即如此）时读数也是本帧值，照样喂护栏。
        stepPressure(calls, triangles)
        if (desktop) stepPassYield(update)
        return { calls, triangles }
      } finally {
        clearOff()
        restoreShadows(renderer, prev)
      }
    },
    async warm(renderer) {
      if (disposed) return
      await Promise.all([streamer.settle(viewOf()), player.waitGlol(4000), crowd.waitGlol(4000)])
      if (disposed) return
      fixCasters()
      refreshFar(true)
      trackToon()
      prepare(renderer)
      shadowDirty = true
      placeSun()
      shadowDirty = true
      syncNight(festivalMood.nightOverride ?? Math.min(1, Math.max(0, env.night)))
      // compileAsync 先同步走一遍 compile()（按当下 shadowMap 状态定 program 参数）再异步等链接，
      // 所以借用阴影状态只包住这次同步调用，await 期间宿主状态已恢复。
      crowd.setGlolWarmVisible(true)
      const prev = borrowShadows(renderer, false)
      let pending: Promise<unknown> | null = null
      try {
        pending = renderer.compileAsync(scene, camera)
      } catch (err) {
        console.warn('Merryland shader warmup unavailable', err)
      } finally {
        restoreShadows(renderer, prev)
      }
      try {
        if (pending) await pending
      } catch (err) {
        console.warn('Merryland shader warmup unavailable', err)
      } finally {
        crowd.setGlolWarmVisible(false)
      }
      // IDOK-644 fix3 进园首帧：让位直接从最高级起步（着色器已按全量编译，回升时不再现编），再按常规回升逐级放开。
      // 只管入园这一次：之后的传送 / 机位照旧从全量重新判定。
      if (desktop && !disposed) {
        Object.assign(yieldState, createEntryYieldState(performance.now()))
        applyYield()
      }
    },
    dispose() {
      if (disposed) return { geometries: 0, materials: 0, textures: 0 }
      disposed = true
      festivalMood.dispose()
      unmountNpcDiag()
      play.reset()
      games.dispose()
      mods.dispose()
      wheelHost?.removeEventListener('wheel', onWheel)
      gestureHost?.removeEventListener('pointerdown', unlockAudio)
      gestureHost?.removeEventListener('keydown', unlockAudio)
      // 晚建的共享材质变体 + 渲染器懒建的阴影图也入账，再核查场景树无漏登记。
      trackToon()
      if (sun.shadow.map) ledger.trackRenderTarget('base', sun.shadow.map, 'sun:shadowMap')
      const audit: LedgerAudit = ledger.auditScene(scene)
      // 声景只断开节点（共享上下文不 close）；人群先摘网格 + 自释放，再由账本对账。
      ambience.dispose()
      crowd.dispose()
      beepDue = []
      lastQueue.clear()
      rides.length = 0
      // 组件自带的释放（摘 uniform / 画布 / 监听）先走；GPU 资源随后由账本统一 dispose（重复 dispose 在 three 中为空操作）。
      bus.group.removeFromParent()
      bus.dispose()
      water.dispose()
      player.dispose()
      const counts = streamer.disposeAll()
      const report = ledger.report()
      scene.remove(dome, sun, sun.target, hemi, root, player.avatar)
      sun.dispose()
      hemi.dispose()
      b.lit.length = 0
      b.emissive.length = 0
      b.animators.length = 0
      b.textures.length = 0
      b.extra.length = 0
      glowMats.length = 0
      groups.length = 0
      groupByKey.clear()
      farSeen.clear()
      for (const g of SOLID_GROUPS) internal.buckets.solid[g].parts.length = 0
      internal.buckets.cloth.parts.length = 0
      lastLeak = {
        untracked: { geometries: audit.untrackedGeometries, materials: audit.untrackedMaterials, textures: audit.untrackedTextures },
        leakedGeom: report.active.geometries,
        leakedTex: report.active.textures,
        leakedMat: report.active.materials,
        leakedRT: report.active.renderTargets,
        clean: report.clean && audit.untrackedGeometries === 0 && audit.untrackedMaterials === 0 && audit.untrackedTextures === 0,
        unreleased: report.unreleased.slice(0, 12).map(e => `${e.owner}:${e.label}`),
      }
      if (!lastLeak.clean) console.warn('Merryland park leak audit', lastLeak)
      return { geometries: counts.geometries, materials: counts.materials, textures: counts.textures }
    },
    leakReport: () => lastLeak,
  }
  teleportFn = (x, z, yaw) => parkObj.teleport(x, z, yaw)
  return parkObj
}

function costOf(g: PartGroup | undefined, ring: LodRing): BudgetCell {
  if (!g) return { drawCalls: 0, triangles: 0 }
  if (ring === 'near') return { drawCalls: 1, triangles: g.nearTris }
  if (ring === 'mid') return { drawCalls: g.mid.length ? 1 : 0, triangles: g.midTris }
  return { drawCalls: 0, triangles: g.farTris }
}
