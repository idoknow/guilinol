/**
 * 笑满天园区核心接口（IDOK-644 重构 R1 拍板，零实现）。设计说明见 ../../ARCHITECTURE.md。
 *
 * 分层：L0 纯数据（零 THREE / DOM，Node 单测）→ L1 生成（THREE）→ L2 运行时（THREE + DOM + WebAudio）。
 * 本文件只有类型 + 极少量纯常量；所有导入都是 `import type`，打包与 Node 剥类型后为空依赖，任何层都可引用。
 * 坐标同 contract.ts：园区局部米制，x 东、z 南、y 上；XZ = [x, z]。
 */
import type * as THREE from 'three'
import type { MldObstacle, MldSite, MldZoneId } from '../../contract.ts'
import type { DisposeCounts, Kit } from '../../kit.ts'
import type { HudView } from '../../ui.ts'
import type { Animator, ParkBuild, TreeKind, TreeSpot } from '../build.ts'
import type { Ring, SurveyBridgeId, XZ } from '../survey.ts'
import type { RideStage } from '../play/ride-flow.ts'

/** 主城候车角色也需要这个层号，不能为此加载园区构建器和图集。 */
export const REFLECT_LAYER = 1
/**
 * 倒影天际线层（R1b-7）：REFLECT_LAYER 的子集 —— 天空、太阳 / 天光、群峰剪影、远圈总表、驳岸、光晕。
 * 帧预算顶线时镜像相机按档收层（park/core/pass-yield.ts）：先让出角色与地标中圈代理，再让出桥梁镜像。
 * 层号避开 CASTER_LAYER（core/piece.ts = 2）。
 */
export const REFLECT_LEAN_LAYER = 3
/** 桥梁镜像代理（R1b-7）：倒影让位 1 档仍保留（天际线层 + 本层），2 档才让出。 */
export const REFLECT_BRIDGE_LAYER = 4

// ── 档位 · 三圈 ──────────────────────────────────────────────────────────

export type MldTier = 'desktop' | 'mobile'

/** 近圈全细节 / 中圈合批代理 / 远圈天际线剪影。 */
export type LodRing = 'near' | 'mid' | 'far'
/** 某流式单元当前驻留档；none = 未加载。 */
export type Residency = LodRing | 'none'

export interface RingRadii {
  /** 近圈外缘（米，玩家到簇外接圆）。 */
  readonly near: number
  /** 中圈外缘；之外为远圈。 */
  readonly mid: number
  /** 进出圈滞回（米）。 */
  readonly hysteresis: number
  /** 近圈预取提前量（米）。 */
  readonly prefetch: number
  /** 互补 dither 交叉淡入时长（秒；?verify 下取 0）。 */
  readonly fadeS: number
}

export const MLD_RING_RADII: Readonly<Record<MldTier, RingRadii>> = {
  // R1b-3：规划系总图收紧（外包 ≈ 0.75×），环半径同比下调，DC / 三角预算不变
  // R1b-6a：三区上卡后全镜头收线（桌面 ≤ 70 DC / 200k、移动 ≤ 50 / 135k）——近圈 / 中圈各收一档；
  // 会动的大设施骨架走 RIDE_SHOW_M（180 m，不动），远景天际线不砍
  desktop: { near: 60, mid: 175, hysteresis: 12, prefetch: 25, fadeS: 0.35 },
  // R1b-6 收尾：移动档中圈 120 → 110 m（南太平洋设备补全后正门北望回到 160k 内；手机雾早吃中远景）
  mobile: { near: 32, mid: 110, hysteresis: 10, prefetch: 25, fadeS: 0.35 },
}

// ── 预算 ────────────────────────────────────────────────────────────────

export interface BudgetCell {
  readonly drawCalls: number
  readonly triangles: number
}

/** 预算分层（含倒影、阴影 pass 与淡入余量）。 */
export type BudgetLayer = 'base' | 'far' | 'mid' | 'near' | 'life' | 'fx' | 'mirror' | 'shadow' | 'reserve'
export type BudgetTable = Readonly<Record<BudgetLayer, BudgetCell>>

/** 贴图池（口径：园区自有 GPU 贴图，含 RT 与 mip）。 */
export type TexturePool = 'atlas' | 'ground' | 'skyline' | 'mirror' | 'shadow' | 'palette' | 'reserve'

export interface TierBudget {
  /** 总额：桌面档必须等于 contract.MLD_BUDGET（单测断言）。 */
  readonly total: BudgetCell & { readonly textureBytes: number }
  /** 各层之和 = total（单测断言）。 */
  readonly layers: BudgetTable
  /** 各池之和 ≤ total.textureBytes（池值为 MB 小数，单测留 1 KB 浮点容差）。 */
  readonly textures: Readonly<Record<TexturePool, number>>
}

const MB = 1024 * 1024

export const MLD_TIER_BUDGET: Readonly<Record<MldTier, TierBudget>> = {
  desktop: {
    total: { drawCalls: 95, triangles: 280_000, textureBytes: 28 * MB },
    layers: {
      base: { drawCalls: 6, triangles: 28_000 },
      far: { drawCalls: 3, triangles: 12_000 },
      mid: { drawCalls: 14, triangles: 50_000 },
      near: { drawCalls: 36, triangles: 110_000 },
      life: { drawCalls: 6, triangles: 24_000 },
      fx: { drawCalls: 6, triangles: 8_000 },
      mirror: { drawCalls: 7, triangles: 16_000 },
      shadow: { drawCalls: 6, triangles: 22_000 },
      reserve: { drawCalls: 11, triangles: 10_000 },
    },
    textures: { atlas: 11.2 * MB, ground: 1 * MB, skyline: 5.6 * MB, mirror: 3 * MB, shadow: 4 * MB, palette: 0.5 * MB, reserve: 2.7 * MB },
  },
  mobile: {
    total: { drawCalls: 60, triangles: 160_000, textureBytes: 8 * MB },
    layers: {
      base: { drawCalls: 5, triangles: 16_000 },
      far: { drawCalls: 2, triangles: 6_000 },
      mid: { drawCalls: 9, triangles: 28_000 },
      near: { drawCalls: 24, triangles: 70_000 },
      life: { drawCalls: 4, triangles: 12_000 },
      fx: { drawCalls: 4, triangles: 5_000 },
      mirror: { drawCalls: 3, triangles: 6_000 },
      shadow: { drawCalls: 0, triangles: 0 },
      reserve: { drawCalls: 9, triangles: 17_000 },
    },
    textures: { atlas: 2.8 * MB, ground: 0.5 * MB, skyline: 1.4 * MB, mirror: 0.8 * MB, shadow: 0, palette: 0.3 * MB, reserve: 2.2 * MB },
  },
}

/** 调度器输入：某单元想要的档及其代价。 */
export interface RingDemand {
  readonly key: string
  readonly want: Residency
  readonly layer: BudgetLayer
  /** 各档代价（缺省档 = 该单元不提供此档）。 */
  readonly cost: Readonly<Partial<Record<LodRing, BudgetCell>>>
  /** 越大越晚被降档（视线前方、地标、集印点加权）。 */
  readonly priority: number
  /** 预算降档下限（含）：规划器不会把该单元降到比它更粗的档；缺省 = 可一路降到 'none'。 */
  readonly floor?: Residency
}

export interface RingPlan {
  readonly grant: ReadonlyMap<string, Residency>
  readonly cost: Readonly<Record<BudgetLayer, BudgetCell>>
  /** 被降档的单元 key（验收要求为空）。 */
  readonly demoted: readonly string[]
  /** 0 = 宽松，≥ 1 = 超额（驱动人群上限与植被近圈收缩）。 */
  readonly pressure: number
}

/** 纯函数预算规划（L0，core/budget.ts 实现）。 */
export type BudgetPlanner = (demands: readonly RingDemand[], table: TierBudget) => RingPlan

// ── 风格 ────────────────────────────────────────────────────────────────

/** sRGB 十六进制。 */
export type Hex = number

/** 立面语法家族（gate / garden / bridge 复用 chinese 语法的变体）。 */
export type StyleFamily = 'gate' | 'chinese' | 'western' | 'fairy' | 'pirate' | 'polynesian' | 'european' | 'garden' | 'bridge'

/** 片区色板：所有色值只来自这里（禁止文件内硬编码）。 */
export interface LandPalette {
  /** 墙 / 结构主色。 */
  readonly primary: readonly Hex[]
  readonly roof: readonly Hex[]
  /** 招牌、旗、伞等点缀。 */
  readonly accent: readonly Hex[]
  /** 线脚 / 勒脚 / 栏杆。 */
  readonly trim: Hex
  /** 铺装图案 2–3 色。 */
  readonly ground: readonly Hex[]
  readonly foliage: readonly Hex[]
  readonly nightWarm: Hex
  readonly neon: readonly Hex[]
}

/** 体量夸张系数（坐标与占地 1:1 不动，只夸张细节尺度）。 */
export interface Exaggeration {
  readonly height: number
  readonly roofOverhang: number
  readonly eaveCurl: number
  readonly sign: number
  readonly trim: number
  readonly prop: number
}

/** MldToon 全局着色参数。 */
export interface ToonShading {
  readonly bands: 2 | 3
  readonly bandSoft: number
  readonly shadowTint: Hex
  readonly hemiSky: Hex
  readonly hemiGround: Hex
  /** 菲涅尔墨线强度（0 = 关）。 */
  readonly rimInk: number
  readonly inkColor: Hex
  readonly aoStrength: number
  /** 墙脚 0.5 m 压暗比例。 */
  readonly baseDarken: number
  readonly saturation: number
  /** 程序纹样淡出距离（米）。 */
  readonly patternFadeM: number
  /** 近圈 L1/L2 地标反向外壳描边（移动档 false）。 */
  readonly hullOutline: boolean
}

/** 共享材质槽：toon 不透明（含图集招牌）/ cutout 双面 alphaTest / night 夜灯自发光。 */
export type MaterialSlot = 'toon' | 'cutout' | 'night'

/** 程序纹样 id（顶点属性 aPat）。 */
export type PatternId = 'none' | 'tile-rows' | 'brick' | 'wood' | 'thatch' | 'scales' | 'ashlar'

/** 程序纹样 id 表（唯一定义；core/batch.ts 与 style/toon.ts 转出）。 */
export const PATTERN_IDS: readonly PatternId[] = ['none', 'tile-rows', 'brick', 'wood', 'thatch', 'scales', 'ashlar']

/** aPat 顶点属性取值（Kit.pat）。 */
export const PATTERN_INDEX: Readonly<Record<PatternId, number>> = {
  none: 0,
  'tile-rows': 1,
  brick: 2,
  wood: 3,
  thatch: 4,
  scales: 5,
  ashlar: 6,
}

export type RoofKind = 'xieshan' | 'chongyan' | 'flat-parapet' | 'false-front' | 'gable' | 'thatch-gable' | 'conical' | 'spire' | 'hip'

export interface FacadeParams {
  readonly family: StyleFamily
  readonly width: number
  readonly depth: number
  readonly floors: number
  readonly floorH: number
  readonly bays: number
  readonly roof: RoofKind
  readonly palette: LandPalette
  readonly exaggeration: Exaggeration
  /** 正面招牌（SignSpec.key）。 */
  readonly sign?: string
  readonly seed: number
}

/** 立面语法（kits/<family>.ts）：在画笔局部系里按圈出几何，返回自报代价。 */
export interface FacadeGrammar {
  readonly family: StyleFamily
  build(k: Kit, p: FacadeParams, ring: LodRing): BudgetCell
}

// ── 招牌 / 图集 ──────────────────────────────────────────────────────────

/** tc 繁体 / sc 简体 / en 英文 / num 数字字母 / logo 图形。 */
export type SignScript = 'tc' | 'sc' | 'en' | 'num' | 'logo'

export interface SignLine {
  /** 原型招牌原文（红线 1：禁止自造文案）。 */
  readonly text: string
  readonly script: SignScript
}

export type SignStyle = 'relief-on-parapet' | 'gold-frame-plaque' | 'vertical-plaque' | 'red-3d' | 'wood-board' | 'warning' | 'custom'

export interface SignSpec {
  /** 全园唯一：`${LandId}.${名}`。 */
  readonly key: string
  readonly lines: readonly SignLine[]
  /** 图集像素（桌面档；移动档按同一归一化布局半分辨率绘制）。 */
  readonly px: readonly [number, number]
  readonly style: SignStyle
  /** 夜间背光。 */
  readonly lit: boolean
  /** 实拍出处（研究资料路径字符串，资料不入库）。 */
  readonly ref: string
}

export interface AtlasRect {
  readonly u0: number
  readonly v0: number
  readonly u1: number
  readonly v1: number
}

/** 纯函数确定性装箱（atlas/pack.ts）。 */
export type AtlasPacker = (signs: readonly SignSpec[], size: readonly [number, number]) => ReadonlyMap<string, AtlasRect>

export interface SignAtlas {
  readonly texture: THREE.Texture
  rect(key: string): AtlasRect
  /** 宽 w 米的招牌平面（高按图集比例，可覆盖）。 */
  plane(key: string, w: number, h?: number): THREE.BufferGeometry
}

// ── 园路图 ──────────────────────────────────────────────────────────────

export type PathNodeKind = 'junction' | 'end' | 'plaza' | 'bridge-head' | 'gate' | 'entrance' | 'pier' | 'bus' | 'vista'
export type PathEdgeKind = 'main' | 'secondary' | 'plaza' | 'bridge' | 'boardwalk' | 'stairs' | 'queue' | 'ferry'

export interface PathNode {
  readonly id: number
  readonly x: number
  readonly z: number
  readonly kind: PathNodeKind
  readonly land: LandId
  /** 关联对象（设施 id / 桥 id / 地标 id）。 */
  readonly ref?: string
}

export interface PathEdge {
  readonly id: number
  readonly a: number
  readonly b: number
  readonly kind: PathEdgeKind
  readonly widthM: number
  readonly lengthM: number
  readonly land: LandId
  /** 中心线折线（含两端点）。 */
  readonly points: readonly XZ[]
  /** 走在桥面 / 栈桥上时的 contract.MLD_DECKS id。 */
  readonly deck?: string
  readonly bridge?: SurveyBridgeId
}

export interface PathGraph {
  readonly nodes: readonly PathNode[]
  readonly edges: readonly PathEdge[]
  /** 节点 → 相邻边 id。 */
  readonly adjacency: readonly (readonly number[])[]
}

export interface PathHit {
  readonly edge: number
  /** 沿边弧长（米）。 */
  readonly s: number
  /** 横向偏移（左负右正，米）。 */
  readonly lat: number
  readonly dist: number
}

export interface PathRoute {
  readonly edges: readonly number[]
  readonly lengthM: number
  readonly points: readonly XZ[]
}

/** 园路图查询（core/paths.ts，L0）。 */
export interface PathQuery {
  readonly graph: PathGraph
  nearest(x: number, z: number, maxDist?: number): PathHit | null
  route(from: XZ, to: XZ, avoid?: readonly PathEdgeKind[]): PathRoute | null
  pointAt(edge: number, s: number): { x: number; z: number; dx: number; dz: number }
}

// ── 路边带 ──────────────────────────────────────────────────────────────

export type DressingKind =
  | 'railing' | 'lamp' | 'flowerbed' | 'bench' | 'bin' | 'kiosk' | 'queue-rail' | 'signpost'
  | 'balloon-stall' | 'flag' | 'planter' | 'lantern-string' | 'bunting' | 'parasol' | 'bollard' | 'map-board'

export type DressingSide = 'left' | 'right' | 'both' | 'alternate'

/** 全园路边带规则（dress/rules.ts，L0）。 */
export interface DressingRule {
  readonly kind: DressingKind
  readonly side: DressingSide
  readonly spacingM: number
  readonly jitterM: number
  /** 自路缘向外偏移（负 = 路内）。 */
  readonly offsetM: number
  readonly edgeKinds: readonly PathEdgeKind[]
  readonly minWidthM?: number
  /** 限定片区；缺省全园。 */
  readonly lands?: readonly LandId[]
  /** 与入口 / 桥头 / 其他摆件的净距。 */
  readonly clearM: number
  /** 只在近圈生成（中圈不出）。 */
  readonly nearOnly: boolean
  readonly priority: number
  /** 是否产生碰撞体。 */
  readonly solid: boolean
}

/** 片区对全园规则的覆盖。 */
export interface DressingOverride {
  readonly kind: DressingKind
  readonly variant?: string
  readonly spacingScale?: number
  readonly off?: boolean
}

/** 求解结果（纯数据，确定性，可单测）。 */
export interface DressingItem {
  readonly kind: DressingKind
  /** 风格变体（如 lamp: palace / oil / candy / torch / tiki / gas / stone）。 */
  readonly variant: string
  readonly land: LandId
  readonly edge: number
  readonly x: number
  readonly z: number
  readonly yaw: number
}

// ── 植被 ────────────────────────────────────────────────────────────────

export type FloraKind = TreeKind | 'bamboo' | 'banana' | 'cactus' | 'camellia' | 'cypress' | 'hedge' | 'flowerbed' | 'lollipop'

export interface FloraRule {
  readonly kind: FloraKind
  /** 每公顷株数。 */
  readonly perHa: number
  /** land = 片区边界内；woods = 与 survey 林地相交；roadside = 园路两侧 3–8 m 带。 */
  readonly where: 'land' | 'woods' | 'roadside' | { readonly ring: Ring }
  readonly spacingM: number
  readonly scale: readonly [number, number]
  readonly palette?: readonly Hex[]
}

export type FloraInstance = TreeSpot & { readonly kind: FloraKind }

// ── 片区声明（L0 纯数据） ───────────────────────────────────────────────

/** 片区 id 即 contract 的片区 id（含 gate 与 bridge）。 */
export type LandId = MldZoneId

/** 流式单元：片区内 40–80 m 的簇。 */
export interface ClusterSpec {
  readonly id: string
  readonly center: XZ
  readonly radius: number
  /** 中圈代理进镜面倒影地标层。 */
  readonly reflect: boolean
  /** 近圈投太阳阴影。 */
  readonly cast: boolean
  readonly landmarks: readonly string[]
  /**
   * 外缘子块（世界坐标圆，可选）：部件中心落在圆内的件排在近 / 中网格末段，主相机按「核心 | 外缘」两段各自剔除
   * （core/piece.ts splitRange）。只给被远处挂件撑大包围球、且 reflect = false 的簇填（剔除只按主相机，
   * reflect 簇不登记、镜面 pass 照画全段）；不填的簇产物逐字节不变。
   */
  readonly fringe?: ClusterFringe
}

export interface ClusterFringe {
  readonly center: XZ
  readonly radius: number
}

export type ClusterKey = `${LandId}/${string}`

/** 1 全园天际线 / 2 片区门户 / 3 设施立面。 */
export type LandmarkTier = 1 | 2 | 3

export interface LandmarkSpec {
  readonly id: string
  /** 原型名称原文。 */
  readonly name: string
  readonly tier: LandmarkTier
  /** 取 contract.MLD_SITES（占地 1:1）。 */
  readonly site: MldSite
  readonly heightM: number
  readonly signs: readonly string[]
  readonly refs: readonly string[]
}

export type PavingPattern =
  | 'herringbone' | 'running-bond' | 'flagstone-grid' | 'crazy-paving' | 'fan-mosaic' | 'cobble-fan'
  | 'planks' | 'rammed-earth' | 'sand' | 'bluestone' | 'pebble' | 'asphalt' | 'lawn' | 'gravel'

export type PavingArea =
  | { readonly ring: Ring }
  | { readonly line: readonly XZ[]; readonly half: number }
  | { readonly circle: XZ; readonly r: number }

/** 程序铺装区（写入 zone-id 图，地面着色器按图案出图）。 */
export interface PavingZone {
  readonly pattern: PavingPattern
  readonly colors: readonly Hex[]
  readonly scaleM: number
  readonly area: PavingArea
  /** 重叠时大者胜。 */
  readonly priority: number
}

/** 视线走廊：from 望向地标，植被 / 摆件在锥内让路。 */
export interface VistaSpec {
  readonly from: XZ
  readonly landmark: string
  readonly halfAngleDeg: number
  readonly lengthM: number
}

/** 体验节拍（每 30–60 m 一个；密度单测用）。 */
export interface BeatSpec {
  readonly id: string
  readonly at: XZ
  readonly kind: 'look' | 'play' | 'photo' | 'buy' | 'rest'
  readonly note: string
}

export interface CrowdHint {
  /** 白天每公顷游客。 */
  readonly perHa: number
  /** 驻足点（广场、合影点）。 */
  readonly linger: readonly XZ[]
  /** 片区人气权重（目的地选择）。 */
  readonly draw: number
}

export interface LandSpec {
  readonly id: LandId
  readonly family: StyleFamily
  readonly palette: LandPalette
  readonly exaggeration: Exaggeration
  /** 片区边界（判 land、密度图、声景权重）。 */
  readonly bounds: Ring
  readonly clusters: readonly ClusterSpec[]
  readonly landmarks: readonly LandmarkSpec[]
  readonly signs: readonly SignSpec[]
  readonly paving: readonly PavingZone[]
  readonly flora: readonly FloraRule[]
  readonly dressing: readonly DressingOverride[]
  readonly attractions: readonly AttractionSpec[]
  readonly sounds: readonly SoundSourceSpec[]
  readonly bgm: BgmSpec
  readonly lights: readonly NightLightSpec[]
  readonly stamps: readonly StampSpec[]
  readonly vistas: readonly VistaSpec[]
  readonly beats: readonly BeatSpec[]
  /** contract.MLD_OBSTACLES 之外的额外碰撞（与 LOD 无关、常驻）。 */
  readonly obstacles: readonly MldObstacle[]
  readonly crowd: CrowdHint
}

// ── 片区生成（L1） ──────────────────────────────────────────────────────

export interface LandBuildContext {
  readonly tier: MldTier
  readonly ring: LodRing
  readonly spec: LandSpec
  readonly cluster: ClusterSpec
  readonly paths: PathQuery
  readonly atlas: SignAtlas
  readonly shading: ToonShading
  /** 由 (land, cluster) 播种：同簇重建逐像素一致。 */
  readonly rng: () => number
  groundAt(x: number, z: number): number
  /** 画进本簇该材质槽合批的画笔（园区局部坐标）。 */
  brush(slot: MaterialSlot): Kit
  /** 动画件独立网格（几何所有权移交 core，近圈才建）。 */
  addDynamic(name: string, geo: THREE.BufferGeometry, slot: MaterialSlot): THREE.Mesh
}

export interface LandBuildResult {
  /** 仅近圈调用；中圈冻结定格。 */
  readonly animators: readonly Animator[]
  /** 自报代价（调度器与实测对账）。 */
  readonly cost: BudgetCell
}

export interface SkylineContext {
  readonly tier: MldTier
  readonly shading: ToonShading
  groundAt(x: number, z: number): number
  /** 全园远圈合批画笔。 */
  brush(): Kit
}

/** 片区模块统一接口（lands/<区>/build.ts 导出）；片区不 new 材质、不挂场景、不持有 GPU 资源。 */
export interface Land {
  readonly spec: LandSpec
  /** 按 ctx.cluster × ctx.ring 生成；每完成一个部件 yield 让出帧。 */
  build(ctx: LandBuildContext): Generator<void, LandBuildResult, void>
  /** L1/L2 剪影进远圈天际线（常驻，进园时建一次）。 */
  skyline(ctx: SkylineContext): void
  /** style = 'custom' 的招牌专属绘制（徽标、云牌、圆盾等）。 */
  drawSign?(key: string, ctx: CanvasRenderingContext2D, w: number, h: number): void
}

/** R2 过渡：把现有 ParkBuild 构建函数包成 Land（near = 原实现）。R4 末删除。 */
export interface LegacyLandAdapter {
  readonly land: LandId
  readonly build: (b: ParkBuild) => void
}

// ── 流式（L2） ──────────────────────────────────────────────────────────

export type StreamOwner = LandId | 'base' | 'flora' | 'dress' | 'life'

export interface StreamUnit {
  /** 片区簇用 ClusterKey。 */
  readonly key: string
  readonly owner: StreamOwner
  readonly center: XZ
  readonly radius: number
  readonly layer: BudgetLayer
  /** 该单元提供的档。 */
  readonly rings: readonly LodRing[]
  readonly reflect: boolean
  readonly cast: boolean
}

/** 构建作业：生成器，每 yield 让出一帧。 */
export type PieceJob = Generator<void, LandBuildResult, void>

export interface StreamView {
  /** 玩家脚底（判圈依据）。 */
  readonly x: number
  readonly z: number
  /** 相机位置与水平朝向（视线优先级）。 */
  readonly camX: number
  readonly camZ: number
  readonly yaw: number
  readonly speed: number
}

export interface StreamStats {
  readonly tier: MldTier
  readonly resident: Readonly<Record<LodRing, number>>
  readonly pending: number
  readonly fading: number
  readonly buildMsLastFrame: number
  readonly cost: Readonly<Record<BudgetLayer, BudgetCell>>
  readonly over: readonly BudgetLayer[]
  /** 本帧被预算降档的簇（探针：大设施「隐身」= 所在簇被降到远圈）。 */
  readonly demoted: readonly string[]
}

export interface Streamer {
  register(unit: StreamUnit, produce: (ring: LodRing) => PieceJob): void
  /** 每帧：判圈、排作业、推进淡入。 */
  update(view: StreamView, dt: number): void
  /** 在 ms 预算内推进构建作业；返回剩余作业数。 */
  pump(msBudget: number): number
  /** 遮罩 / 瞬移 / 验收机位：建完该处近 + 中 + 远再返回。 */
  settle(view: StreamView): Promise<void>
  residency(key: string): Residency
  stats(): StreamStats
  /** 释放全部单元，与资源账本对账（离园 leakedGeom 必须 0）。 */
  disposeAll(): DisposeCounts
}

// ── 生命层 ──────────────────────────────────────────────────────────────

/** board = 过上客闸走向上座点；exit = 下客后走出口通道（V1 乘坐流程项目）。 */
export type GuestActivity = 'walk' | 'queue' | 'linger' | 'photo' | 'sit' | 'ride' | 'leave' | 'board' | 'exit'

export interface GuestAgent {
  readonly id: number
  x: number
  z: number
  yaw: number
  activity: GuestActivity
  edge: number
  s: number
  speed: number
  /** 外观索引（衣 / 裤 / 帽 / 体型）。 */
  look: number
  /** 当前活动结束时刻（秒）。 */
  until: number
  target?: string
}

export interface CrowdTierConfig {
  readonly simulated: number
  readonly nearDraw: number
  readonly midDraw: number
  readonly nearHz: number
  readonly farHz: number
}

/** 纯数据人群模拟（life/sim.ts，L0）。 */
export interface CrowdSim {
  readonly agents: readonly GuestAgent[]
  /** facing = 相机水平朝向（单位向量）；给了才启用「人群跟随」（远处看不见的游客挪到玩家附近、视野外）。 */
  step(dt: number, focus: XZ, night: number, facing?: XZ): void
  queueLength(attractionId: string): number
  /** 玩家排队（F 互动）：不传 playerLeft = 进该项目队尾；传有限 playerLeft ≥ 0（离队首剩余弧长）= 按物理位置就地插入。返回前面人数；非排队项目返回 -1。已在别的队先离队。 */
  joinQueue?(attractionId: string, playerLeft?: number): number
  /** 玩家离队（不在队无事）。 */
  leaveQueue?(): void
  /** 玩家排队状态：不在队且没轮到 = null；boarded = 本轮放行轮到玩家（读一次即清）。传 playerLeft 同步玩家物理剩余弧长。 */
  playerQueue?(playerLeft?: number): PlayerQueueState | null
  /** V1 乘坐流程项目里的游客阶段（不在流程里 = null）。 */
  flowStage?(i: number): RideStage | null
  /** 流程游客此刻在走（排队前移 / 过闸 / 出口通道）。 */
  flowMoving?(i: number): boolean
}

export interface PlayerQueueState {
  readonly id: string
  readonly boarded: boolean
  /** 前面人数 / 第几轮上（1 = 下一轮）/ 预计等待秒。 */
  readonly ahead: number
  readonly round: number
  readonly etaS: number
  /** 玩家在队里该站的位置与朝向（sim 系 yaw）。 */
  readonly x: number
  readonly z: number
  readonly yaw: number
  /** 放行时本批座位号（boarded 时有）。 */
  readonly seat?: number
  /** ② 玩家 queue 段离队首的最小剩余弧长下限（前人身后不穿模；无限制时缺省）。 */
  readonly capLeft?: number
}

/** 人群渲染 + 模拟（L2）。 */
export interface Crowd {
  readonly sim: CrowdSim
  step(dt: number, view: StreamView, night: number): void
  stats(): { simulated: number; near: number; mid: number; rigged?: number }
  dispose(): DisposeCounts
}

// ── 声景 ────────────────────────────────────────────────────────────────

export type BgmMood = 'march' | 'pentatonic' | 'banjo' | 'music-box' | 'shanty' | 'island' | 'waltz' | 'guqin'

export interface BgmSpec {
  readonly mood: BgmMood
  readonly bpm: number
  /** 线性增益 0–1。 */
  readonly gain: number
  readonly nightMood?: BgmMood
}

export type SoundKind =
  | 'scream' | 'machine' | 'chain-lift' | 'water' | 'splash' | 'chime' | 'whistle' | 'gong'
  | 'bird' | 'gull' | 'insects' | 'turnstile' | 'announce' | 'music-box' | 'engine'

export interface SoundSourceSpec {
  readonly id: string
  readonly kind: SoundKind
  readonly at: XZ
  readonly y?: number
  readonly radiusM: number
  readonly gain: number
  /** 间歇触发区间（秒）；缺省为持续音。 */
  readonly everyS?: readonly [number, number]
  /** 与设施周期同步。 */
  readonly attraction?: string
  readonly nightOnly?: boolean
}

export interface AmbienceListener {
  readonly x: number
  readonly z: number
  readonly yaw: number
  /** 片区 BGM 权重（到边界距离归一化，和为 1）。 */
  readonly weights: Readonly<Partial<Record<LandId, number>>>
  readonly night: number
  /** 近圈游客数（人群底噪）。 */
  readonly crowdNear: number
}

/** 声景（audio/ambience.ts）：复用 city-audio 共享 AudioContext，dispose 只断开节点、不 close。 */
export interface Ambience {
  start(ctx: AudioContext): void
  update(listener: AmbienceListener, dt: number): void
  trigger(sourceId: string): void
  setMaster(gain: number): void
  dispose(): void
}

// ── 夜灯 ────────────────────────────────────────────────────────────────

export type NightLightKind = 'window' | 'lantern' | 'lantern-string' | 'neon' | 'chase' | 'flood' | 'torch' | 'gas-lamp' | 'pool'

export interface NightLightSpec {
  readonly kind: NightLightKind
  readonly at: XZ
  readonly y: number
  readonly color: Hex
  readonly sizeM: number
  /** 闪烁幅度 0–1（火把、灯笼）。 */
  readonly flicker?: number
  /** 串灯 / 轮廓灯折线。 */
  readonly line?: readonly XZ[]
}

// ── 设施 · 乘坐 ─────────────────────────────────────────────────────────

export type AttractionKind = 'ride' | 'show' | 'walkthrough' | 'transport' | 'stall'

/**
 * 排队满额 = 几批容量。life/sim 的游客排队上限（rounds × capacity 人）与 dress/queue-maze 的满额队长
 * （rounds × capacity × 0.7 m）共用这一张表，两边必须同口径：迷宫按它排够队位，仿真按它封顶，队尾不会溢出迷宫。
 * 演出（影院 / 剧场）按场次整厅入场，门外只候下一场，排 1 批；其余项目排 2 批（玩家排到队尾时只等 0–2 轮）。
 */
export const QUEUE_ROUNDS: Readonly<Record<AttractionKind, number>> = { ride: 2, show: 1, walkthrough: 2, transport: 2, stall: 2 }

export type RideMotion = 'pendulum' | 'drop-tower' | 'swing-tower' | 'spinner' | 'carousel' | 'track' | 'water-track' | 'boat-route' | 'bungee'

export interface RideSpec {
  readonly motion: RideMotion
  readonly durationS: number
  /** 轨道 / 航线控制点（x, y, z）。 */
  readonly track?: readonly (readonly [number, number, number])[]
  readonly pivot?: readonly [number, number, number]
  readonly seatOffset: readonly [number, number, number]
  readonly fovDeg: number
  /** 0 舒适 / 1 标准 / 2 刺激（决定抖动与 roll 上限）。 */
  readonly comfort: 0 | 1 | 2
}

export interface AttractionSpec {
  readonly id: string
  /** 原型招牌名原文。 */
  readonly name: string
  readonly land: LandId
  readonly kind: AttractionKind
  /** contract.MLD_SITES 的键。 */
  readonly site?: string
  readonly entrance: XZ
  readonly exit: XZ
  /** 排队折线（0.7 m 一格）。 */
  readonly queue: readonly XZ[]
  readonly capacity: number
  readonly cycleS: number
  readonly thrill: 0 | 1 | 2 | 3
  readonly ride?: RideSpec
  /** IDOK-644 V1 乘坐流程：设施运动包络（摆臂 / 甩出的座舱 / A 字架脚），围合必须罩住；rot 同 MldSite。 */
  readonly stationBox?: StationBox
}

/** 旋转盒（与 MldSite 同口径：hw / hd 局部半宽半深，rot = rotation.y）。 */
export interface StationBox {
  readonly x: number
  readonly z: number
  readonly hw: number
  readonly hd: number
  readonly rot?: number
}

export type AttractionPhase = 'idle' | 'loading' | 'running' | 'unloading'

export interface RidePose {
  x: number
  y: number
  z: number
  yaw: number
  pitch: number
  roll: number
  fovDeg: number
  shake: number
}

/** 设施运行时（play/attractions.ts）：驱动近圈动画、声源与座位位姿。 */
export interface Attraction {
  readonly spec: AttractionSpec
  phase(): AttractionPhase
  step(t: number, dt: number, night: number): void
  seatPose(seat: number, out: RidePose): RidePose
}

/** 红线 3：只有乘坐时切第一人称。 */
export type CameraMode = 'third-person' | 'first-person-ride'

export interface RideExperience {
  readonly active: boolean
  readonly camera: CameraMode
  /** 排队 → 上座；不可乘坐返回 false。 */
  begin(attractionId: string): boolean
  /** 返回本帧相机位姿；结束返回 null（已落到出口、恢复第三人称）。 */
  step(dt: number): RidePose | null
  cancel(): void
}

// ── 集印 · HUD ─────────────────────────────────────────────────────────

export interface StampSpec {
  readonly id: string
  readonly land: LandId
  /** 原型地标名。 */
  readonly name: string
  readonly at: XZ
  readonly radiusM: number
  readonly landmark: string
  /** 吉祥物合影点。 */
  readonly mascot?: boolean
}

export const MLD_STAMP_STORAGE_KEY = 'mld.stamps.v1'

export interface StampBook {
  has(id: string): boolean
  /** 新盖返回 true。 */
  collect(id: string): boolean
  list(): readonly string[]
}

/** 体验层 → HUD（ui.ts）衔接；set 复用现有 HudView，其余为 R5 可选扩展。 */
export interface ExperienceHud {
  set(view: HudView): void
  toast(text: string, ms?: number): void
  stamp(spec: StampSpec, total: number): void
  ride(on: boolean, name?: string): void
}
