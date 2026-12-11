/**
 * 笑满天「规划系」锚点、门区钉死多边形、地形参数与区心种子（纯数据模块，零 THREE / DOM）。
 *
 * 数值转录自 SCALE-PLAN.md §1.3、§1.5、§2（v0 初值，供后续 Opus 自由微调维护）。
 * 不导入 contract.ts / terrain.ts 运行时，避免下游接入时产生循环依赖。
 */
import { SURVEY, bridgeAxis, type Ring, type SurveyBridgeId, type XZ } from '../survey.ts'
import type { FieldFrame } from './field.ts'

/** 规划系分区种子 id（门区 + 7 大实景片区；桥梁由「不在陆地环内」判定）。 */
export type PlanZoneId = 'gate' | 'china' | 'west' | 'dream' | 'pirate' | 'pacific' | 'europe' | 'mantuoluo'

export interface PlanAnchor {
  id: string
  from: XZ
  to: XZ
  core: number
  k?: number | undefined
  kind?: 'land' | 'landmark' | 'bridge-head' | 'stop' | undefined
  /** 地标所属片区：zoneOfPlan 以其 to 作附加 Voronoi 子种子（不进位移场）。 */
  zone?: PlanZoneId | undefined
}

/** 规划枢轴：正门 A 票口。 */
export const PLAN_PIVOT: XZ = [104.4, 254.7]

/** 网格外边界缩放比可选覆盖（undefined = 由全部锚点最小二乘仿射拟合自动推出并留 ≥ 20 m 余量）。 */
export const PLAN_BOUNDARY_SCALE: number | undefined = undefined

/** 门区钉死多边形：z ≥ 222 整条南带（覆盖全网格宽度）∪ 南端大停车场外包。 */
export const PLAN_PINS: readonly (readonly XZ[])[] = [
  [[-224, 222], [400, 222], [400, 360], [-224, 360]],
  SURVEY.parkingLot,
]

/** 落客点与返程站簇覆盖值（不进位移场，供契约层读取）。 */
export const PLAN_STOP_OVERRIDES_V0 = {
  arrival: { from: [179.5, 249.2] as XZ, to: [136, 266] as XZ },
  stopCluster: { from: [190, 250] as XZ, to: [142, 268] as XZ, radius: 20 },
  gateK: 1.3,
  mascotRockK: 1.3,
} as const

function bridgeEnds(id: SurveyBridgeId): readonly [XZ, XZ] {
  const ax = bridgeAxis(id)
  return [ax[0], ax[ax.length - 1]] as const
}

const [wrdE, wrdW] = bridgeEnds('windRainDong')
const [nineN, nineS] = bridgeEnds('nineArch')
const [rainW, rainE] = bridgeEnds('rainbow')
const [emN, emS] = bridgeEnds('emeraldBay')

/**
 * SCALE-PLAN §2 + §1.5 锚点表 v0。
 * core 取法：7 个区心 6 m；桥头 6 m；MLD_SITES 已有地标取 r 或 max(hw, hd)，其余取 10 m。
 * 最小修正：china / pirate / pacific 虚拟区心微移上岸；dream 虚拟区心移离 dreamCastle—hongtianlei 共线轴；
 * rainbow:b 东桥头沿桥轴微调 1.8 m 至 [130.5, 95.2] 对齐 28 m 标称桥长。
 */
export const PLAN_ANCHORS_V0: readonly PlanAnchor[] = [
  // ── 7 个片区区心（kind = 'land'，core = 6 m） ──
  { id: 'china', from: [186, 166], to: [160, 189], core: 6, kind: 'land' },
  { id: 'west', from: [270, -10], to: [215, 92], core: 6, kind: 'land' },
  { id: 'dream', from: [198, -158], to: [159, 22], core: 6, kind: 'land' },
  { id: 'pirate', from: [50, -78], to: [59, 76], core: 6, kind: 'land' },
  { id: 'pacific', from: [98, 6], to: [100, 117], core: 6, kind: 'land' },
  { id: 'europe', from: [-8.5, -93], to: [24.5, 70.5], core: 6, kind: 'land' },
  { id: 'mantuoluo', from: [-105, -296], to: [-47, -37], core: 6, kind: 'land' },

  // ── 欢乐中国城 ──
  { id: 'chinaGate', from: [134, 176], to: [123, 194], core: 10, k: 1.3, kind: 'landmark' },
  { id: 'shenma', from: [152, 198], to: [156, 206], core: 8, k: 1.3, kind: 'landmark' },
  { id: 'extremeSpin', from: [236.1, 148.8], to: [192, 172], core: 14, k: 1.5, kind: 'landmark' },
  { id: 'carousel', from: [214.9, 79.8], to: [169, 150], core: 8.5, k: 1.3, kind: 'landmark' },
  { id: 'swing', from: [178, 110], to: [148, 166], core: 6.5, k: 1.3, kind: 'landmark' },

  // ── 美国西部区 ──
  { id: 'westStreet', from: [258, 62], to: [203, 136], core: 11, k: 1.4, kind: 'landmark' },
  { id: 'canyon', from: [300, 4], to: [232, 100], core: 7, k: 1.0, kind: 'landmark' },
  { id: 'hongtianlei', from: [253, -96], to: [209, 40], core: 4.5, k: 1.5, kind: 'landmark' },

  // ── 梦幻世界区 ──
  { id: 'flyingTower', from: [140, -135], to: [125.6, 31], core: 4.2, k: 1.6, kind: 'landmark' },
  { id: 'joyTheatre', from: [160, -190], to: [139, -7], core: 10, k: 1.3, kind: 'landmark' },
  { id: 'dreamCastle', from: [238, -158], to: [180, 20], core: 8, k: 1.5, kind: 'landmark' },
  { id: 'waterWorld', from: [322, -145], to: [238, 12], core: 10, k: 1.3, kind: 'landmark' },

  // ── 海盗村 ──
  { id: 'pirateCastle', from: [32, -72], to: [52, 82], core: 7, k: 1.3, kind: 'landmark' },
  { id: 'pirateShip', from: [88, -88], to: [78, 66], core: 9.5, k: 1.4, kind: 'landmark' },

  // ── 南太平洋区 ──
  { id: 'bungee', from: [92, -15], to: [94, 107], core: 3.5, k: 1.4, kind: 'landmark' },
  { id: 'surf', from: [125, -60], to: [116, 78], core: 9, k: 1.3, kind: 'landmark' },
  { id: 'coaster', from: [160, 50], to: [136, 136], core: 6, k: 1.5, kind: 'landmark' },
  { id: 'islandHall', from: [84, 30], to: [100, 133], core: 8, k: 1.3, kind: 'landmark' },

  // ── 欧洲区 ──
  { id: 'europeTown', from: [-11, -130], to: [30, 45], core: 14, k: 1.4, kind: 'landmark' },
  { id: 'kart', from: [-6, -56], to: [19, 96], core: 17, k: 1.0, kind: 'landmark' },

  // ── 曼佗罗园 ──
  { id: 'yuelao', from: [-124.3, -313.1], to: [-57, -44], core: 4.2, k: 1.3, kind: 'landmark' },
  { id: 'fumanyuntian', from: [-194.6, -212.5], to: [-94, 1.5], core: 5, k: 1.3, kind: 'landmark' },
  { id: 'cruisePier', from: [4, -361], to: [10, -69], core: 9, k: 1.0, kind: 'landmark' },

  // ── 4 座跨水桥桥头锚点（kind = 'bridge-head'，core = 6 m；canyonRafting 随漂流环不设锚） ──
  { id: 'windRainDong:a', from: wrdE, to: [7.8, 54.2], core: 6, k: 1.4, kind: 'bridge-head' },
  { id: 'windRainDong:b', from: wrdW, to: [-55.4, 35.1], core: 6, k: 1.4, kind: 'bridge-head' },
  { id: 'nineArch:a', from: nineN, to: [86.6, 22.6], core: 6, kind: 'bridge-head' },
  { id: 'nineArch:b', from: nineS, to: [64, 58], core: 6, kind: 'bridge-head' },
  { id: 'rainbow:a', from: rainW, to: [104.1, 104.5], core: 6, kind: 'bridge-head' },
  { id: 'rainbow:b', from: rainE, to: [130.5, 95.2], core: 6, kind: 'bridge-head' },
  { id: 'emeraldBay:a', from: emN, to: [105.2, 171.5], core: 6, kind: 'bridge-head' },
  { id: 'emeraldBay:b', from: emS, to: [110, 195], core: 6, kind: 'bridge-head' },
]

/** v0 门区 + 7 大片区 Voronoi 种子（gate 取正门枢轴；仅 PLAN_ANCHORS_V0 实例使用）。 */
export const PLAN_ZONE_SEEDS_V0: Readonly<Record<PlanZoneId, XZ>> = {
  gate: PLAN_PIVOT,
  china: [160, 189],
  west: [215, 92],
  dream: [159, 22],
  pirate: [59, 76],
  pacific: [100, 117],
  europe: [24.5, 70.5],
  mantuoluo: [-47, -37],
}

/** 将环 / 折线绕基准点 from 均匀缩放 scale 后刚体平移到 to。 */
export function rigidRing(ring: Ring, from: XZ, to: XZ, scale = 1): XZ[] {
  const fx = from[0]
  const fz = from[1]
  const tx = to[0]
  const tz = to[1]
  return ring.map(([x, z]): XZ => [tx + (x - fx) * scale, tz + (z - fz) * scale])
}

function ringVertexCentroid(ring: Ring): XZ {
  const closed =
    ring.length >= 2 &&
    Math.hypot(ring[0][0] - ring[ring.length - 1][0], ring[0][1] - ring[ring.length - 1][1]) < 1e-6
  const n = closed ? ring.length - 1 : ring.length
  if (n <= 0) return [0, 0]
  let sx = 0
  let sz = 0
  for (let i = 0; i < n; i++) {
    sx += ring[i][0]
    sz += ring[i][1]
  }
  return [sx / n, sz / n]
}

/** 漂流河道与峡谷外岩壁共用的质心基准与新系峡谷锚目标。 */
export const RAFTING_PLAN_FROM: XZ = ringVertexCentroid(SURVEY.raftingChannel)
export const RAFTING_PLAN_TO: XZ = [
  232 + (RAFTING_PLAN_FROM[0] - 300) * 0.5,
  100 + (RAFTING_PLAN_FROM[1] - 4) * 0.5,
]
export const RAFTING_PLAN_SCALE = 0.5

/** 轰天雷场地环刚体平移起止锚。 */
export const HONGTIANLEI_PLAN_FROM: XZ = [253, -96]
export const HONGTIANLEI_PLAN_TO: XZ = [209, 40]

export interface PlanTerrain {
  readonly hill: { readonly x: number; readonly z: number; readonly r: number; readonly h: number }
  readonly yuelao: {
    readonly x: number
    readonly z: number
    readonly pondR: number
    readonly isleR: number
    readonly causeHalf: number
    readonly causeA: XZ
    readonly causeB: XZ
  }
  readonly rafting: {
    readonly channel: Ring
    readonly outer: Ring
    readonly scale: number
  }
  readonly grid: FieldFrame
}

/** 测绘真值地形参数（同 terrain.ts 现值）。 */
export const PLAN_TERRAIN_SURVEY: PlanTerrain = {
  hill: { x: 136, z: -112, r: 52, h: 18 },
  yuelao: {
    x: -124.3,
    z: -313.1,
    pondR: 24,
    isleR: 10.5,
    causeHalf: 2.2,
    causeA: [-117.9, -286.1],
    causeB: [-122.2, -304.3],
  },
  rafting: {
    channel: SURVEY.raftingChannel,
    outer: SURVEY.raftingOuter,
    scale: 1,
  },
  grid: { x0: -224, z0: -408, step: 4, nx: 157, nz: 193 },
}

const yuelaoCauseV0 = rigidRing(
  [PLAN_TERRAIN_SURVEY.yuelao.causeA, PLAN_TERRAIN_SURVEY.yuelao.causeB],
  [-124.3, -313.1],
  [-57, -44],
  1,
)

/** SCALE-PLAN §1.3 规划系地形参数 v0（GRID 覆盖 x −160..300、z −120..300）。 */
export const PLAN_TERRAIN_V0: PlanTerrain = {
  hill: { x: 123, z: 46, r: 30, h: 22 },
  yuelao: {
    x: -57,
    z: -44,
    pondR: 24,
    isleR: 10.5,
    causeHalf: 2.2,
    causeA: yuelaoCauseV0[0],
    causeB: yuelaoCauseV0[1],
  },
  rafting: {
    channel: rigidRing(SURVEY.raftingChannel, RAFTING_PLAN_FROM, RAFTING_PLAN_TO, RAFTING_PLAN_SCALE),
    outer: rigidRing(SURVEY.raftingOuter, RAFTING_PLAN_FROM, RAFTING_PLAN_TO, RAFTING_PLAN_SCALE),
    scale: RAFTING_PLAN_SCALE,
  },
  grid: { x0: -160, z0: -120, step: 4, nx: 116, nz: 106 },
}

// ═════════════════════════════════════════════════════════════════════════
// R1b-3 新总图（Opus 定稿）：from = 测绘系，to = 规划系。
// 原则：核半径 = 实景占地（不互穿）；相邻对 dNew ≥ max(0.45·dOld + 0.55·Σr, Σr + 4)，同位移组不受限；
// 相对方位 / 拓扑保序；整体 z 向压缩 ≈ 0.72–0.78（比 v0 的 0.5 温和），换取锚点刚性与零折叠。
// 不设 kind = 'land' 虚拟区心：分区改由 PLAN_ZONE_SEEDS（落在陆上地标）+ 锚点 zone 子种子决定。
// ═════════════════════════════════════════════════════════════════════════

const [canyonEndN, canyonEndS] = bridgeEnds('canyonRafting')
/** 峡谷桥测绘中点（≈ [299.33, 31.33]）：峡谷锚 from，漂流环相似变换的不动参考。 */
const CANYON_MID: XZ = [0.5 * (canyonEndN[0] + canyonEndS[0]), 0.5 * (canyonEndN[1] + canyonEndS[1])]
const CANYON_TO: XZ = [257, 62]
/** 漂流河道 / 峡谷外岩壁相似缩放比（v0 = 0.5 过挤；0.75 让河道弯与岩壁保留可读体量）。 */
export const RAFTING_PLAN_SCALE_R1B = 0.75
/** 峡谷相似变换 S(p) = CANYON_TO + s·(p − CANYON_MID)（洞穴等峡谷内地标直接取 S 像，与漂流环同刚体）。 */
function canyonS(p: XZ): XZ {
  return [
    CANYON_TO[0] + (p[0] - CANYON_MID[0]) * RAFTING_PLAN_SCALE_R1B,
    CANYON_TO[1] + (p[1] - CANYON_MID[1]) * RAFTING_PLAN_SCALE_R1B,
  ]
}
const RAFTING_PLAN_TO_R1B: XZ = canyonS(RAFTING_PLAN_FROM)

const shift = (p: XZ, d: XZ): XZ => [p[0] + d[0], p[1] + d[1]]
/** 同位移刚体组（组内相对几何 1:1，组内核互不受 pair cap 约束）。 */
const D_HTL: XZ = [-31.4, 72.4]
const D_PIRATE: XZ = [7.7, 60.1]
const D_SURF: XZ = [-20, 63.5]
const D_EUROPE: XZ = [17.7, 74.1]
const D_CHINA_W: XZ = [-6, 10]
const HTL_CENTER: XZ = ringVertexCentroid(SURVEY.hongtianlei)

/** 落客点与返程站簇（门区钉死带内整体西移 43.5 m、南移 16.8 m：下车 → A 票口 ≈ 34 m，入园 30 s 到城门）。 */
export const PLAN_STOP_OVERRIDES = {
  arrival: { from: [179.5, 249.2] as XZ, to: [136, 266] as XZ },
  returnBus: { from: [188, 252] as XZ, to: [144.5, 268.8] as XZ },
  returnShelter: { from: [193.5, 247.8] as XZ, to: [150, 264.6] as XZ },
  stopCluster: { from: [190, 250] as XZ, to: [146.5, 266.8] as XZ, radius: 22 },
  gateK: 1.3,
  mascotRockK: 1.3,
} as const

/** 新总图锚点表（R1b-3）。core = 实景占地半径；k 为 R1b-5 夸张高度预留系数（本单不接线）。 */
export const PLAN_ANCHORS: readonly PlanAnchor[] = [
  // ── 欢乐中国城（贴门区 pin：小位移；城门 / 主街 / 神马同组近似，民俗广场北移贴内湾） ──
  { id: 'chinaGate', from: [134, 176], to: [128, 186], core: 11, k: 1.3, kind: 'landmark', zone: 'china' },
  { id: 'shenma', from: [152, 198], to: [148, 202], core: 10, k: 1.3, kind: 'landmark', zone: 'china' },
  { id: 'chinaStreet', from: [184, 177], to: [180, 181], core: 26, kind: 'landmark', zone: 'china' },
  { id: 'extremeSpin', from: [236.1, 148.8], to: [222.1, 151.8], core: 15, k: 1.5, kind: 'landmark', zone: 'china' },
  { id: 'swing', from: [178, 110], to: [161, 134], core: 8, k: 1.3, kind: 'landmark', zone: 'china' },
  { id: 'folkPlaza', from: [214.9, 79.8], to: [186, 104], core: 22, k: 1.3, kind: 'landmark', zone: 'china' },

  // ── 美国西部（木屋街 → 魔术城堡 → 峡谷桥 / 漂流站 → 轰天雷，保持南北串联） ──
  { id: 'westStreet', from: [258.5, 76.5], to: [230.5, 97.5], core: 20, k: 1.4, kind: 'landmark', zone: 'west' },
  { id: 'magicCastle', from: [258, 33], to: [222, 58], core: 11, k: 1.3, kind: 'landmark', zone: 'west' },
  { id: 'canyon', from: CANYON_MID, to: CANYON_TO, core: 3.5, k: 1.0, kind: 'landmark', zone: 'west' },
  { id: 'canyonCave', from: [324, 16], to: canyonS([324, 16]), core: 6, kind: 'landmark', zone: 'west' },
  { id: 'raftStation', from: [280, -6], to: [246, 30.5], core: 9, kind: 'landmark', zone: 'west' },
  { id: 'hongtianlei', from: HTL_CENTER, to: shift(HTL_CENTER, D_HTL), core: 16, k: 1.5, kind: 'landmark', zone: 'west' },
  { id: 'magicalJourney', from: [266, -92], to: shift([266, -92], D_HTL), core: 10.8, kind: 'landmark', zone: 'west' },

  // ── 梦幻世界（飞天塔立山顶；剧场 → 像素 → 尖叫 → 城堡 → 工厂 → 水世界自西向东一排） ──
  { id: 'flyingTower', from: [136, -112], to: [115.4, -45], core: 4.2, k: 1.6, kind: 'landmark', zone: 'dream' },
  { id: 'joyTheatre', from: [155, -196], to: [132.4, -95.35], core: 12, k: 1.3, kind: 'landmark', zone: 'dream' },
  { id: 'pixels', from: [200, -167], to: [172.4, -75.65], core: 7.6, kind: 'landmark', zone: 'dream' },
  { id: 'screamSwing', from: [232, -152], to: [201.4, -65.15], core: 6, kind: 'landmark', zone: 'dream' },
  { id: 'dreamCastle', from: [266, -156], to: [226.9, -68.15], core: 10, k: 1.5, kind: 'landmark', zone: 'dream' },
  { id: 'magicFactory', from: [300, -150], to: [254.1, -63.35], core: 10, kind: 'landmark', zone: 'dream' },
  { id: 'waterWorld', from: [339, -140], to: [285.3, -55.35], core: 12.8, k: 1.3, kind: 'landmark', zone: 'dream' },

  // ── 海盗村（城堡 / 骷髅岩 / 风暴 / 餐厅 / 九拱桥南头 / 卡丁车同位移刚体组；海盗船独立微调） ──
  { id: 'pirateCastle', from: [30, -68], to: shift([30, -68], D_PIRATE), core: 9.2, k: 1.3, kind: 'landmark', zone: 'pirate' },
  { id: 'skullRock', from: [44, -58], to: shift([44, -58], D_PIRATE), core: 6, kind: 'landmark', zone: 'pirate' },
  { id: 'stormWaves', from: [36, -91], to: shift([36, -91], D_PIRATE), core: 5.5, kind: 'landmark', zone: 'pirate' },
  { id: 'harborRestaurant', from: [16, -74], to: shift([16, -74], D_PIRATE), core: 6.4, kind: 'landmark', zone: 'pirate' },
  { id: 'pirateShip', from: [88, -90], to: [82, -28], core: 10, k: 1.4, kind: 'landmark', zone: 'pirate' },
  { id: 'kart', from: [-6, -56], to: shift([-6, -56], D_PIRATE), core: 19.7, k: 1.0, kind: 'landmark', zone: 'europe' },

  // ── 南太平洋（冲浪组同位移；蹦极 / 岛厅 / 云霄飞车站分锚） ──
  { id: 'surfPool', from: [112, -66], to: shift([112, -66], D_SURF), core: 9, k: 1.3, kind: 'landmark', zone: 'pacific' },
  { id: 'surfRock', from: [131, -68], to: shift([131, -68], D_SURF), core: 5.5, kind: 'landmark', zone: 'pacific' },
  { id: 'surfStation', from: [136, -49], to: shift([136, -49], D_SURF), core: 4.2, kind: 'landmark', zone: 'pacific' },
  { id: 'bungee', from: [90, -15], to: [83.1, 44.2], core: 3.5, k: 1.4, kind: 'landmark', zone: 'pacific' },
  { id: 'islandHall', from: [84, 30], to: [78.3, 76.6], core: 10, k: 1.3, kind: 'landmark', zone: 'pacific' },
  { id: 'coasterStation', from: [176, 54], to: [151, 80.8], core: 10, k: 1.5, kind: 'landmark', zone: 'pacific' },

  // ── 欧洲区（三色塔楼 + 马可广场同位移刚体组） ──
  { id: 'marcoPlaza', from: [-12, -120], to: shift([-12, -120], D_EUROPE), core: 14, k: 1.4, kind: 'landmark', zone: 'europe' },
  { id: 'yellowTower', from: [-20, -133], to: shift([-20, -133], D_EUROPE), core: 4.2, kind: 'landmark', zone: 'europe' },
  { id: 'pinkHouse', from: [-9.5, -137], to: shift([-9.5, -137], D_EUROPE), core: 5.7, kind: 'landmark', zone: 'europe' },
  { id: 'blueCastle', from: [-0.5, -138], to: shift([-0.5, -138], D_EUROPE), core: 5.4, kind: 'landmark', zone: 'europe' },

  // ── 曼佗罗园（西界 tau 衰减：福满云天 u 控制在 ≈ 55 m，避免贴西边界挤压） ──
  { id: 'fumanyuntian', from: [-194.6, -212.5], to: [-139.6, -104.9], core: 7.1, k: 1.3, kind: 'landmark', zone: 'mantuoluo' },
  { id: 'yuelao', from: [-124.3, -313.1], to: [-80.3, -165.2], core: 9, k: 1.3, kind: 'landmark', zone: 'mantuoluo' },
  { id: 'cruisePier', from: [4, -361], to: [8, -196], core: 9.2, k: 1.0, kind: 'landmark' },

  // ── 4 座跨水桥桥头（canyonRafting 随漂流环相似变换，长度由 PLAN_BRIDGE_LENGTHS 定） ──
  { id: 'windRainDong:a', from: wrdE, to: shift(wrdE, D_EUROPE), core: 6, k: 1.4, kind: 'bridge-head' },
  { id: 'windRainDong:b', from: wrdW, to: [-77.6, -66.2], core: 6, k: 1.4, kind: 'bridge-head' },
  { id: 'nineArch:a', from: nineN, to: [73.7, -76.2], core: 6, kind: 'bridge-head' },
  { id: 'nineArch:b', from: nineS, to: shift(nineS, D_PIRATE), core: 6, kind: 'bridge-head' },
  { id: 'rainbow:a', from: rainW, to: [94.9, 41.4], core: 6, kind: 'bridge-head' },
  { id: 'rainbow:b', from: rainE, to: shift(rainE, D_SURF), core: 6, kind: 'bridge-head' },
  { id: 'emeraldBay:a', from: emN, to: [104, 160], core: 6, kind: 'bridge-head' },
  { id: 'emeraldBay:b', from: emS, to: shift(emS, D_CHINA_W), core: 6, kind: 'bridge-head' },
]

/** 门区 + 7 大片区新系主种子（全部落在陆上地标 to 点；gate 取正门枢轴）。 */
export const PLAN_ZONE_SEEDS: Readonly<Record<PlanZoneId, XZ>> = {
  gate: PLAN_PIVOT,
  china: [180, 181],
  west: [230.5, 97.5],
  dream: [226.9, -68.15],
  pirate: shift([30, -68], D_PIRATE),
  pacific: [83.1, 44.2],
  europe: shift([-12, -120], D_EUROPE),
  mantuoluo: [-139.6, -104.9],
}

/** 新总图 5 座桥设计长度（m）：风雨侗桥保 66 m 容 5 亭；九拱 44（略夸张）；彩虹 36（内湾留 ≥ 29 m 水面）。 */
export const PLAN_BRIDGE_LENGTHS: Readonly<Record<SurveyBridgeId, number>> = {
  windRainDong: 66,
  nineArch: 44,
  rainbow: 36,
  emeraldBay: 26.4,
  canyonRafting: 20,
}

const YUELAO_PLAN: XZ = [-80.3, -165.2]
/** 月老祠池 / 岛 / 堤：相对测绘按 0.72 等比缩，几何中心落 yuelao 锚 to。 */
const YUELAO_SCALE = 0.72

/** R1b-3 规划系地形参数（GRID 覆盖新总图外包 x −188..356、z −248..312，4 m 步长）。 */
export const PLAN_TERRAIN_R1B: PlanTerrain = {
  // 峰高 22 → 18：主环路南段与上丘支路翻丘，坡度要压在 MAX_SLOPE 内（见 terrain.hillHeight）。
  hill: { x: 115.4, z: -45, r: 38, h: 18 },
  yuelao: {
    x: YUELAO_PLAN[0],
    z: YUELAO_PLAN[1],
    pondR: 17.5,
    isleR: 8,
    causeHalf: 2.0,
    causeA: rigidRing([PLAN_TERRAIN_SURVEY.yuelao.causeA], [-124.3, -313.1], YUELAO_PLAN, YUELAO_SCALE)[0],
    causeB: rigidRing([PLAN_TERRAIN_SURVEY.yuelao.causeB], [-124.3, -313.1], YUELAO_PLAN, YUELAO_SCALE)[0],
  },
  rafting: {
    channel: rigidRing(SURVEY.raftingChannel, RAFTING_PLAN_FROM, RAFTING_PLAN_TO_R1B, RAFTING_PLAN_SCALE_R1B),
    outer: rigidRing(SURVEY.raftingOuter, RAFTING_PLAN_FROM, RAFTING_PLAN_TO_R1B, RAFTING_PLAN_SCALE_R1B),
    scale: RAFTING_PLAN_SCALE_R1B,
  },
  grid: { x0: -188, z0: -248, step: 4, nx: 137, nz: 141 },
}

/** 一套规划实例的配套数据（锚点 + 分区种子 + 地形 + 漂流缩放 + 峡谷桥长）。 */
export interface PlanProfile {
  readonly anchors: readonly PlanAnchor[]
  readonly zoneSeeds: Readonly<Record<PlanZoneId, XZ>>
  readonly terrain: PlanTerrain
  readonly raftingScale: number
  readonly raftingTo: XZ
  readonly canyonLengthM: number
  /** 仅参与分区最近种子判定的子种子（不进位移场、不移动任何几何）。 */
  readonly zoneSubSeeds?: readonly { readonly zone: PlanZoneId; readonly at: XZ }[] | undefined
}

/**
 * R1b-5：翡翠湾 4 条游船浮桥码头（POI 02，测绘标注归欢乐中国城）规划系落在 (20.3, 164)，
 * 离 islandHall 种子 105 m、离 chinaGate 110 m → 被判 pacific。码头边补一颗 china 子种子；
 * 半径 ~50 m 内只有湖西岸码头 / 浮桥，无其他 POI、无主种子。
 */
const PLAN_ZONE_SUB_SEEDS: readonly { readonly zone: PlanZoneId; readonly at: XZ }[] = [
  { zone: 'china', at: [22, 162] },
]

export const PLAN_PROFILE_V0: PlanProfile = {
  anchors: PLAN_ANCHORS_V0,
  zoneSeeds: PLAN_ZONE_SEEDS_V0,
  terrain: PLAN_TERRAIN_V0,
  raftingScale: RAFTING_PLAN_SCALE,
  raftingTo: RAFTING_PLAN_TO,
  canyonLengthM: 18,
}

export const PLAN_PROFILE: PlanProfile = {
  anchors: PLAN_ANCHORS,
  zoneSeeds: PLAN_ZONE_SEEDS,
  terrain: PLAN_TERRAIN_R1B,
  raftingScale: RAFTING_PLAN_SCALE_R1B,
  raftingTo: RAFTING_PLAN_TO_R1B,
  canyonLengthM: PLAN_BRIDGE_LENGTHS.canyonRafting,
  zoneSubSeeds: PLAN_ZONE_SUB_SEEDS,
}

/**
 * SCALE-PLAN §3 六条视廊（纯数据，射线检验由 agy 实现）。
 * 方位约定：0° = 北（−z），顺时针；方向向量 (sin θ, −cos θ)。eyeY / targetY 为离园区地面高度（m）。
 * target = 锚点 id；at = 实际瞄点（缺省取该锚点 to）。occluders = 允许部分遮挡的白名单 id。
 */
export interface PlanVista {
  readonly id: string
  readonly from: XZ
  readonly eyeY: number
  readonly target: string
  readonly at?: XZ | undefined
  readonly targetY: number
  readonly bearingDeg: number
  readonly bearingTolDeg: number
  readonly minElevDeg: number
  readonly occluders: readonly string[]
}

export const PLAN_VISTAS: readonly PlanVista[] = [
  // 1) 下车即见飞天塔冠（须高于中国城城门楼仰角 ≈ 15.6°）
  { id: 'arrival-flyingTower', from: [136, 266], eyeY: 1.7, target: 'flyingTower', targetY: 102, bearingDeg: 356.2, bearingTolDeg: 6, minElevDeg: 16.5, occluders: ['chinaGate'] },
  // 2) 下车见蹦极塔顶
  { id: 'arrival-bungee', from: [136, 266], eyeY: 1.7, target: 'bungee', targetY: 70, bearingDeg: 346.6, bearingTolDeg: 6, minElevDeg: 15.5, occluders: [] },
  // 3) 下车湖窗：西北 315°–345° 看到翡翠湾水面（吉祥物假山允许压窗边）
  { id: 'arrival-lake', from: [136, 266], eyeY: 1.7, target: 'emeraldBay:a', targetY: 0, bearingDeg: 330, bearingTolDeg: 15, minElevDeg: -5, occluders: ['mascotRock'] },
  // 4) 湖滨路 B4 正北望海盗船（岛厅以 ≈ 1.4° 余量让开；蹦极塔细杆白名单）
  { id: 'lakeshore-pirateShip', from: [101, 221], eyeY: 1.7, target: 'pirateShip', targetY: 20, bearingDeg: 355.6, bearingTolDeg: 4, minElevDeg: 3.5, occluders: ['bungee'] },
  // 5) 湖滨路 B4 东北望破浪过山车提升坡顶（视线擦中国城西墙 x = 128 以西）。R1b-6：瞄点 = lands/pacific/coaster-course 实际坡顶
  { id: 'lakeshore-coaster', from: [101, 221], eyeY: 1.7, target: 'coasterStation', at: [144.9, 66.3], targetY: 32, bearingDeg: 15.8, bearingTolDeg: 5, minElevDeg: 4, occluders: [] },
  // 6) 翡翠湾桥南头前 10 m 望轰天雷（越内湾、擦中国城以西；飞车轨道白名单）
  { id: 'emerald-hongtianlei', from: [106.7, 196], eyeY: 1.7, target: 'hongtianlei', targetY: 45, bearingDeg: 23.5, bearingTolDeg: 5, minElevDeg: 10, occluders: ['coasterStation'] },
]

/** 入园 30 s 主动线（下车 → A 票口 → 湖滨路 → 翡翠湾桥南头 → 中国城城门），≈ 138.6 m。 */
export const PLAN_ENTRY_ROUTE: readonly XZ[] = [
  [136, 266],
  [124, 258],
  [104.4, 254.7],
  [90, 252],
  [94, 242],
  [101, 221],
  [106, 200],
  shift(emS, D_CHINA_W),
  [117, 186],
  [128, 186],
]
