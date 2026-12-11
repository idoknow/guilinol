// @frame survey
/**
 * 笑满天园路图（L0 纯逻辑，零 THREE / DOM）：
 * - 来源：PLAN.internalRoads（裁掉园外段）+ MLD_DECKS（5 座跨水桥 / 4 条浮桥 / 海盗栈道）+ 手工连接件；
 * - 处理：端点 2.5 m 吸附、陆地平面交点打断、按来源定 kind 与宽度、按 collision.planZoneAt 定片区；
 * - 查询：最近边、A* 寻路（可避开指定 kind）、按弧长取点与切向；图与默认查询模块内 memo。
 */
import { isWater, walkable, planZoneAt } from '../../collision.ts'
import { MLD_CRUISE_FERRY_OUT, MLD_CRUISE_GANGWAY, MLD_DECKS, MLD_PARK, MLD_PONTOON_SHORE, MLD_SITES, deckById, type MldLineDeck } from '../../contract.ts'
import { P, PLAN, PLAN_BRIDGES } from '../plan.ts'
import { RELIEF_CONES, RELIEF_STAIRS } from '../relief.ts'
import {
  distToRing,
  insideRing,
  polylineLength,
  type Ring,
  type SurveyBridgeId,
  type XZ,
} from '../survey.ts'
import type {
  LandId,
  PathEdge,
  PathEdgeKind,
  PathGraph,
  PathHit,
  PathNode,
  PathNodeKind,
  PathQuery,
  PathRoute,
} from './types.ts'

/** 端点吸附半径（米，ARCHITECTURE D7）。 */
export const PATH_SNAP_M = 2.5
/** 默认路宽（米）：主路 4.8、次路 3.0、广场 6.0、渡船航线 6.0。 */
export const PATH_WIDTH_MAIN = 4.8
export const PATH_WIDTH_SECONDARY = 3.0
export const PATH_WIDTH_PLAZA = 6.0
export const PATH_WIDTH_FERRY = 6.0

/** 园区 4 块陆地闭合多边形（用于裁剪园外道路，取自 PLAN）。 */
const PARK_LAND_RINGS: readonly Ring[] = [
  PLAN.eastMainland,
  PLAN.westIsland,
  PLAN.parkingLot,
  PLAN.mantuoluoWalk,
]

/** 实测园路中归类为次路的索引（其余园内园路为主路）。 */
const SECONDARY_ROAD_INDICES = new Set<number>([18])

interface RawPolyline {
  readonly points: readonly XZ[]
  readonly kind: PathEdgeKind
  readonly widthM: number
  readonly planarSplit: boolean
  readonly deck?: string
  readonly bridge?: SurveyBridgeId
  readonly startKind?: PathNodeKind
  readonly startRef?: string
  readonly endKind?: PathNodeKind
  readonly endRef?: string
}

interface NodeHint {
  readonly x: number
  readonly z: number
  readonly kind: PathNodeKind
  readonly ref?: string
}

/** 节点类型合并优先级（同点吸附时保留语义更强的类型）。 */
const NODE_KIND_PRIORITY: Readonly<Record<PathNodeKind, number>> = {
  gate: 9,
  bus: 8,
  'bridge-head': 7,
  pier: 6,
  entrance: 5,
  plaza: 4,
  vista: 3,
  junction: 2,
  end: 1,
}

// ── 陆地裁剪与几何工具 ─────────────────────────────────────────────────────

/** 判断点是否在园区陆地范围内（含多边形边界 0.5 m 容差）且不落水。 */
function inParkLand(x: number, z: number): boolean {
  if (isWater(x, z)) return false
  for (const ring of PARK_LAND_RINGS) {
    if (insideRing(ring, x, z)) return true
    if (distToRing(ring, x, z, 0.55) <= 0.5) return true
  }
  return false
}

/**
 * 将园路折线裁切到园区陆地内：
 * - 整段合法时保留原端点，避免产生冗余共线顶点；
 * - 跨越园界或水界时按 1 m 步长截断并丢弃 < 1 m 的碎片。
 */
function clipPolylineToParkLand(line: readonly XZ[]): XZ[][] {
  const out: XZ[][] = []
  let cur: XZ[] = []
  const flush = () => {
    if (cur.length >= 2 && polylineLength(cur) >= 1.0) out.push(cur)
    cur = []
  }
  const pushPt = (pt: XZ) => {
    const last = cur[cur.length - 1]
    if (!last || Math.hypot(pt[0] - last[0], pt[1] - last[1]) > 1e-3) cur.push(pt)
  }

  for (let i = 1; i < line.length; i++) {
    const a = line[i - 1]
    const b = line[i]
    const len = Math.hypot(b[0] - a[0], b[1] - a[1])
    if (len < 1e-4) continue
    const steps = Math.max(1, Math.ceil(len / 1.0))
    let allOk = true
    for (let k = 0; k <= steps; k++) {
      const t = k / steps
      if (!inParkLand(a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t)) {
        allOk = false
        break
      }
    }
    if (allOk) {
      pushPt(a)
      pushPt(b)
      continue
    }
    for (let k = 0; k < steps; k++) {
      const t0 = k / steps
      const t1 = (k + 1) / steps
      const tm = (t0 + t1) / 2
      const p0: XZ = [a[0] + (b[0] - a[0]) * t0, a[1] + (b[1] - a[1]) * t0]
      const p1: XZ = [a[0] + (b[0] - a[0]) * t1, a[1] + (b[1] - a[1]) * t1]
      const pmx = a[0] + (b[0] - a[0]) * tm
      const pmz = a[1] + (b[1] - a[1]) * tm
      if (inParkLand(p0[0], p0[1]) && inParkLand(p1[0], p1[1]) && inParkLand(pmx, pmz)) {
        pushPt(p0)
        pushPt(p1)
      } else {
        flush()
      }
    }
  }
  flush()
  return out
}

/** 二维线段投影参数 t ∈ [0, 1] 与距离。 */
function projectPointToSeg(px: number, pz: number, a: XZ, b: XZ): { t: number; x: number; z: number; dist: number } {
  const dx = b[0] - a[0]
  const dz = b[1] - a[1]
  const l2 = dx * dx + dz * dz
  const t = l2 > 1e-9 ? Math.max(0, Math.min(1, ((px - a[0]) * dx + (pz - a[1]) * dz) / l2)) : 0
  const x = a[0] + dx * t
  const z = a[1] + dz * t
  return { t, x, z, dist: Math.hypot(px - x, pz - z) }
}

/** 二维线段求交（不含共线重叠）。 */
function segmentIntersection(a: XZ, b: XZ, c: XZ, d: XZ): { t: number; u: number; pt: XZ } | null {
  const rx = b[0] - a[0]
  const rz = b[1] - a[1]
  const sx = d[0] - c[0]
  const sz = d[1] - c[1]
  const denom = rx * sz - rz * sx
  if (Math.abs(denom) < 1e-8) return null
  const qpx = c[0] - a[0]
  const qpz = c[1] - a[1]
  const t = (qpx * sz - qpz * sx) / denom
  const u = (qpx * rz - qpz * rx) / denom
  const eps = 1e-6
  if (t < -eps || t > 1 + eps || u < -eps || u > 1 + eps) return null
  const tc = Math.max(0, Math.min(1, t))
  const uc = Math.max(0, Math.min(1, u))
  return { t: tc, u: uc, pt: [a[0] + rx * tc, a[1] + rz * tc] }
}

/** 折线沿弧长 s 处取点与单位切向。 */
function samplePolyline(
  points: readonly XZ[],
  totalLen: number,
  s: number,
): { x: number; z: number; dx: number; dz: number } {
  const clamped = Math.max(0, Math.min(totalLen, s))
  let left = clamped
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1]
    const b = points[i]
    const vx = b[0] - a[0]
    const vz = b[1] - a[1]
    const len = Math.hypot(vx, vz)
    if (len < 1e-8) continue
    if (left <= len || i === points.length - 1) {
      const t = Math.max(0, Math.min(1, left / len))
      return { x: a[0] + vx * t, z: a[1] + vz * t, dx: vx / len, dz: vz / len }
    }
    left -= len
  }
  return { x: points[0][0], z: points[0][1], dx: 1, dz: 0 }
}

// ── 手工连接件（坐标由 contract.ts / plan.ts 推导） ────────────────────────

function pontoonRoot(idx: number, surveyX: number): XZ {
  const d = deckById(`pontoon-${idx}`)
  if (d?.kind === 'line' && d.axis.length > 0) return d.axis[0]
  const [px] = P(surveyX, 123.5 + 0.241 * (surveyX + 0.7))
  return [px, MLD_PONTOON_SHORE(px) - 3]
}

/**
 * 翡翠湾 4 条浮桥靠岸端沿西半岛南岸串联至翡翠湾桥西头的岸边步道。
 * 前 4 点直接取 MLD_DECKS 浮桥靠岸端，恒等时等于 [x, MLD_PONTOON_SHORE(x) - 3]。
 */
const PONTOON_SHORE_WALK: readonly XZ[] = [
  pontoonRoot(1, 9),
  pontoonRoot(2, 17),
  pontoonRoot(3, 25),
  pontoonRoot(4, 33),
  P(66, 135),
  P(86, 144),
  P(105.0, 138.6),
]

/** 梦幻高地东缘水世界台阶（施工高差唯一出处 relief.ts）：b = 台边顶，a = 前坪底。 */
const WATER_STAIR = RELIEF_STAIRS.find(s => s.id === 'dream-water')!
/**
 * V2-E 水枪大战支路中线（extras/watergun 站位 (277, −80)，水世界馆北草坪）：台阶脚 → 先朝南让开水世界出口闸 / 分流栏 →
 * 馆南 → 馆东 → 馆北 → 门外，一路施工高 0 平地（北 = −z）。
 * 前坪 8 m 整条是水世界排队迷宫、西边贴高地挡墙：直穿要么压迷宫、要么把迷宫挤没；绕馆是唯一不压迷宫 / 不翻墙的走法。
 * 门外端停在围栏外 4.6 m（场地 + 1 m 外沿、门外落脚点离路缘 ≥ 0.5 m，watergun.test 落点口径）。铺装（梦幻马赛克）用同一条线。
 */
export const WATERGUN_SPUR: readonly XZ[] = [
  WATER_STAIR.a,
  [270.2, -42.8],
  [272.0, -40.8],
  [297.4, -40.8],
  [299.4, -42.8],
  [299.4, -68.4],
  [297.4, -70.4],
  [277.0, -70.4],
]

/** 梦幻高地南缘大台阶：轰天雷支路沿台阶下到台阶脚。 */
const GRAND_STAIR = RELIEF_STAIRS.find(s => s.id === 'dream-grand')!

/** 静态陆地连接件：正门广场、落客港湾、海盗栈道岸口及各 MLD_SITES 设施入口短连。 */
const STATIC_CONNECTORS: readonly RawPolyline[] = [
  // 正门落客港湾与公交站接停车场南环路
  {
    points: [
      [MLD_PARK.arrival.x, MLD_PARK.arrival.z],
      P(179.5, 255.5),
    ],
    kind: 'plaza',
    widthM: PATH_WIDTH_PLAZA,
    planarSplit: true,
    startKind: 'bus',
    startRef: 'arrival',
  },
  // R1b-5（宿主问题 8）：落客点 (136, 266) 直连 A 票口前路 R148（入园主动线第 1 段）。原只经停车场南环路东绕 ≈ 90 m；
  // 中点绕吉祥物假山台南侧（离台心 ≥ 4.6 m > 碰撞圆 4.2），止于排队栏尾（s 13.4）之东、略越 R148 中线以便平面切分成节点。
  {
    points: [
      [MLD_PARK.arrival.x, MLD_PARK.arrival.z],
      [122, 261],
      [118.27, 252.27],
    ],
    kind: 'plaza',
    widthM: PATH_WIDTH_PLAZA,
    planarSplit: true,
    startKind: 'bus',
    startRef: 'arrival',
  },
  {
    points: [
      [MLD_PARK.arrival.x, MLD_PARK.arrival.z],
      [MLD_PARK.returnShelter.x, MLD_PARK.returnShelter.z],
    ],
    kind: 'plaza',
    widthM: PATH_WIDTH_PLAZA,
    planarSplit: true,
    startKind: 'bus',
    startRef: 'arrival',
    endKind: 'bus',
    endRef: 'returnBus',
  },
  {
    points: [
      [MLD_PARK.returnShelter.x, MLD_PARK.returnShelter.z],
      P(219.1, 251.5),
    ],
    kind: 'plaza',
    widthM: PATH_WIDTH_PLAZA,
    planarSplit: true,
    startKind: 'bus',
    startRef: 'returnBus',
    endKind: 'bus',
    endRef: 'P',
  },
  // 门内广场直连（正门内侧经开阔广场到城门外园路）
  {
    points: [
      P(84.3, 254.3),
      P(96, 215),
      P(104.3, 176.3),
    ],
    kind: 'plaza',
    widthM: PATH_WIDTH_PLAZA,
    planarSplit: true,
    startKind: 'plaza',
    startRef: 'gatePlaza',
  },
  // 西半岛南岸浮桥串联步道
  {
    points: PONTOON_SHORE_WALK,
    kind: 'secondary',
    widthM: PATH_WIDTH_SECONDARY,
    planarSplit: true,
  },
  // 海盗村栈道接西半岛东岸主路 #16（[49.0,-87.2]->[54.4,-76.5] 中点）
  {
    points: [
      P(51.7, -81.85),
      P(55, -84),
    ],
    kind: 'secondary',
    widthM: PATH_WIDTH_SECONDARY,
    planarSplit: true,
  },
  // 海盗船白拱平台段（从海盗村栈道东端到海盗船入口，走 deck 平台不落水）
  {
    points: [
      P(77, -88),
      [MLD_SITES.pirateShip.x, MLD_SITES.pirateShip.z],
    ],
    kind: 'boardwalk',
    widthM: 3.2,
    planarSplit: false,
    deck: 'pirate-platform',
    endKind: 'entrance',
    endRef: 'pirateShip',
  },

  // ── 欢乐中国城设施入口 ──
  {
    points: [
      P(152, 176.6),
      [MLD_SITES.shenma.x, MLD_SITES.shenma.z - 8],
    ],
    kind: 'secondary',
    widthM: PATH_WIDTH_SECONDARY,
    planarSplit: true,
    endKind: 'entrance',
    endRef: 'shenma',
  },
  {
    points: [
      P(211.1, 100.2),
      [MLD_SITES.carousel.x, MLD_SITES.carousel.z + 9.7],
    ],
    kind: 'plaza',
    widthM: PATH_WIDTH_PLAZA,
    planarSplit: true,
    endKind: 'entrance',
    endRef: 'carousel',
  },
  {
    points: [
      [MLD_SITES.carousel.x, MLD_SITES.carousel.z + 9.7],
      [MLD_SITES.folkPlaza.x + 11.1, MLD_SITES.folkPlaza.z + 2.2],
      P(258.44, 80),
    ],
    kind: 'plaza',
    widthM: PATH_WIDTH_PLAZA,
    planarSplit: true,
    startKind: 'entrance',
    startRef: 'carousel',
  },
  {
    points: [
      [MLD_SITES.folkPlaza.x + 11.1, MLD_SITES.folkPlaza.z + 2.2],
      [MLD_SITES.folkPlaza.x + 11.1, MLD_SITES.folkPlaza.z - 4.8],
    ],
    kind: 'plaza',
    widthM: PATH_WIDTH_PLAZA,
    planarSplit: true,
    endKind: 'plaza',
    endRef: 'folkPlaza',
  },
  {
    points: [
      P(177.8, 98.8),
      [MLD_SITES.swing.x, MLD_SITES.swing.z - 7.5],
    ],
    kind: 'secondary',
    widthM: PATH_WIDTH_SECONDARY,
    planarSplit: true,
    endKind: 'entrance',
    endRef: 'swing',
  },
  {
    points: [
      P(232.8, 130.2),
      P(229, 142),
    ],
    kind: 'secondary',
    widthM: PATH_WIDTH_SECONDARY,
    planarSplit: true,
    endKind: 'entrance',
    endRef: 'extremeSpin',
  },

  // ── 美国西部设施入口 ──
  {
    points: [
      P(293.44, -6),
      [MLD_SITES.raftStation.x + 8, MLD_SITES.raftStation.z],
    ],
    kind: 'secondary',
    widthM: PATH_WIDTH_SECONDARY,
    planarSplit: true,
    endKind: 'entrance',
    endRef: 'raftStation',
  },
  {
    points: [
      P(258.0, 67.3),
      [MLD_SITES.magicCastle.x, MLD_SITES.magicCastle.z + 13],
    ],
    kind: 'secondary',
    widthM: PATH_WIDTH_SECONDARY,
    planarSplit: true,
    endKind: 'entrance',
    endRef: 'magicCastle',
  },
  {
    // 峡谷洞位于河道岩体内，观景入口设在河道西岸陆地
    points: [
      P(296.5, 18.1),
      P(308, 16),
    ],
    kind: 'secondary',
    widthM: PATH_WIDTH_SECONDARY,
    planarSplit: true,
    endKind: 'entrance',
    endRef: 'canyonCave',
  },
  {
    points: [
      P(260.4, -126.7),
      P(248, -106),
      // 支路端 = 梦幻大台阶脚（dream-grand.a）。原端点（塔前 htl.x + 5, z − 1.2）从台阶西侧 1 m 高处侧跨下台，
      // 且正压在新迷宫引道上；塔朝向 HTL_YAW 仍按原端点（west/spec），站台不动
      GRAND_STAIR.a,
    ],
    kind: 'secondary',
    widthM: PATH_WIDTH_SECONDARY,
    planarSplit: true,
    endKind: 'entrance',
    endRef: 'hongtianlei',
  },
  {
    // 接 r12 坡道脚（施工高差 0）：原接点 P(272.5, −114.4) 在梦幻高地南缘台面上，支路要翻 3 m 高的坡道南肩
    points: [
      P(295.6, -54.5),
      [MLD_SITES.magicalJourney.x + 8, MLD_SITES.magicalJourney.z],
    ],
    kind: 'secondary',
    widthM: PATH_WIDTH_SECONDARY,
    planarSplit: true,
    endKind: 'entrance',
    endRef: 'magicalJourney',
  },

  // ── 梦幻世界设施入口 ──
  {
    points: [
      P(117.4, -113.9),
      [MLD_SITES.flyingTower.x - 6, MLD_SITES.flyingTower.z],
    ],
    kind: 'secondary',
    widthM: PATH_WIDTH_SECONDARY,
    planarSplit: true,
    endKind: 'entrance',
    endRef: 'flyingTower',
  },
  {
    points: [
      P(260.4, -126.7),
      [MLD_SITES.dreamCastle.x, MLD_SITES.dreamCastle.z + 8],
    ],
    kind: 'secondary',
    widthM: PATH_WIDTH_SECONDARY,
    planarSplit: true,
    endKind: 'entrance',
    endRef: 'dreamCastle',
  },
  {
    points: [
      P(234.0, -133.6),
      [MLD_SITES.screamSwing.x, MLD_SITES.screamSwing.z + 7],
    ],
    kind: 'secondary',
    widthM: PATH_WIDTH_SECONDARY,
    planarSplit: true,
    endKind: 'entrance',
    endRef: 'screamSwing',
  },
  {
    points: [
      P(200.7, -154.7),
      [MLD_SITES.pixelsStation.x, MLD_SITES.pixelsStation.z + 5],
    ],
    kind: 'secondary',
    widthM: PATH_WIDTH_SECONDARY,
    planarSplit: true,
    endKind: 'entrance',
    endRef: 'pixelsStation',
  },
  {
    // 台面（与魔法工厂支路同一接点）→ 沿东缘内侧 2 m → 东缘水世界台阶（dream-water）下到前坪，支路端 = 台阶脚。
    // 原接点 P(315.4, −108.8) 在东南角坡道上 2.2 m，支路要翻坡道北肩；前坪只 8 m 宽，再伸到入口门前就把排队迷宫挤没了
    points: [
      P(304.0, -113.4),
      [WATER_STAIR.b[0] - 2, -41],
      [WATER_STAIR.b[0] - 2, WATER_STAIR.b[1]],
      WATER_STAIR.a,
    ],
    kind: 'secondary',
    widthM: PATH_WIDTH_SECONDARY,
    planarSplit: true,
    endKind: 'entrance',
    endRef: 'waterWorld',
  },
  {
    // V2-E 水枪大战支路（WATERGUN_SPUR 注释）。
    points: WATERGUN_SPUR,
    kind: 'secondary',
    widthM: PATH_WIDTH_SECONDARY,
    planarSplit: true,
    endKind: 'entrance',
    endRef: 'watergun',
  },
  {
    points: [
      P(304.0, -113.4),
      [MLD_SITES.magicFactory.x, MLD_SITES.magicFactory.z + 8],
    ],
    kind: 'secondary',
    widthM: PATH_WIDTH_SECONDARY,
    planarSplit: true,
    endKind: 'entrance',
    endRef: 'magicFactory',
  },
  {
    points: [
      // 接 r12 梦幻西坡道低段（施工高差 0.44 m）：原接点 P(151.4, −150.6) 在坡上 1 m，支路要翻坡道北肩（同 DREAM_SPURS.theatre）
      P(142.6, -152.4),
      [MLD_SITES.joyTheatre.x, MLD_SITES.joyTheatre.z + 9],
    ],
    kind: 'secondary',
    widthM: PATH_WIDTH_SECONDARY,
    planarSplit: true,
    endKind: 'entrance',
    endRef: 'joyTheatre',
  },

  // ── 海盗村设施入口 ──
  {
    points: [
      P(29.7, -84.4),
      [MLD_SITES.pirateCastle.x, MLD_SITES.pirateCastle.z - 8],
    ],
    kind: 'secondary',
    widthM: PATH_WIDTH_SECONDARY,
    planarSplit: true,
    endKind: 'entrance',
    endRef: 'pirateCastle',
  },
  {
    points: [
      P(48.0, -78.9),
      [MLD_SITES.skullRock.x, MLD_SITES.skullRock.z - 8],
    ],
    kind: 'secondary',
    widthM: PATH_WIDTH_SECONDARY,
    planarSplit: true,
    endKind: 'entrance',
    endRef: 'skullRock',
  },
  {
    points: [
      P(39.1, -81.4),
      [MLD_SITES.stormWaves.x, MLD_SITES.stormWaves.z + 7],
    ],
    kind: 'secondary',
    widthM: PATH_WIDTH_SECONDARY,
    planarSplit: true,
    endKind: 'entrance',
    endRef: 'stormWaves',
  },
  {
    points: [
      P(22.2, -86.9),
      [MLD_SITES.harborRestaurant.x, MLD_SITES.harborRestaurant.z - 6],
    ],
    kind: 'secondary',
    widthM: PATH_WIDTH_SECONDARY,
    planarSplit: true,
    endKind: 'entrance',
    endRef: 'harborRestaurant',
  },

  // ── 南太平洋设施入口 ──
  {
    points: [
      P(105.2, -15.5),
      [MLD_SITES.bungee.x + MLD_SITES.bungee.r + 2, MLD_SITES.bungee.z],
    ],
    kind: 'secondary',
    widthM: PATH_WIDTH_SECONDARY,
    planarSplit: true,
    endKind: 'entrance',
    endRef: 'bungee',
  },
  {
    points: [
      P(137.2, -75.1),
      [MLD_SITES.surfRock.x + 5, MLD_SITES.surfRock.z],
    ],
    kind: 'secondary',
    widthM: PATH_WIDTH_SECONDARY,
    planarSplit: true,
    endKind: 'entrance',
    endRef: 'surfRock',
  },
  {
    // 冲浪水池观景口设于东岸陆地（与冲浪礁台相距 4 m）
    points: [
      [MLD_SITES.surfRock.x + 5, MLD_SITES.surfRock.z],
      [MLD_SITES.surfRock.x + 5, MLD_SITES.surfRock.z + 4],
    ],
    kind: 'secondary',
    widthM: PATH_WIDTH_SECONDARY,
    planarSplit: true,
    endKind: 'entrance',
    endRef: 'surfPool',
  },
  {
    points: [
      P(143.2, -52.4),
      [MLD_SITES.surfStation.x + MLD_SITES.surfStation.hw + 2, MLD_SITES.surfStation.z],
    ],
    kind: 'secondary',
    widthM: PATH_WIDTH_SECONDARY,
    planarSplit: true,
    endKind: 'entrance',
    endRef: 'surfStation',
  },
  {
    points: [
      // IDOK-644：站房西北角入口，自北侧东西向园路接入
      [MLD_SITES.coasterStation.x - MLD_SITES.coasterStation.hw + 1.5, MLD_SITES.coasterStation.z - MLD_SITES.coasterStation.hd - 7],
      [MLD_SITES.coasterStation.x - MLD_SITES.coasterStation.hw + 1.5, MLD_SITES.coasterStation.z - MLD_SITES.coasterStation.hd - 3],
    ],
    kind: 'secondary',
    widthM: PATH_WIDTH_SECONDARY,
    planarSplit: true,
    endKind: 'entrance',
    endRef: 'coasterStation',
  },
  {
    // 镭射战船水池位于海峡水面，入口设于西半岛东岸陆地（IDOK-644：对准西岸木栈码头）
    points: [
      P(96.2, 45.0),
      [MLD_SITES.laserPool.x - MLD_SITES.laserPool.r - 3.5, MLD_SITES.laserPool.z + 2.6],
    ],
    kind: 'secondary',
    widthM: PATH_WIDTH_SECONDARY,
    planarSplit: true,
    endKind: 'entrance',
    endRef: 'laserPool',
  },
  {
    points: [
      P(99.3, 30),
      [MLD_SITES.islandHall.x + 9, MLD_SITES.islandHall.z],
    ],
    kind: 'secondary',
    widthM: PATH_WIDTH_SECONDARY,
    planarSplit: true,
    endKind: 'entrance',
    endRef: 'islandHall',
  },

  // ── 欧洲区设施入口 ──
  {
    points: [
      P(-14.2, -110.9),
      [MLD_SITES.marcoPlaza.x, MLD_SITES.marcoPlaza.z],
    ],
    kind: 'plaza',
    widthM: PATH_WIDTH_PLAZA,
    planarSplit: true,
    endKind: 'plaza',
    endRef: 'marcoPlaza',
  },
  {
    points: [
      [MLD_SITES.marcoPlaza.x, MLD_SITES.marcoPlaza.z],
      [MLD_SITES.yellowTower.x + 2, MLD_SITES.yellowTower.z + 5],
    ],
    kind: 'secondary',
    widthM: PATH_WIDTH_SECONDARY,
    planarSplit: true,
    endKind: 'entrance',
    endRef: 'yellowTower',
  },
  {
    points: [
      [MLD_SITES.marcoPlaza.x, MLD_SITES.marcoPlaza.z],
      [MLD_SITES.pinkHouse.x, MLD_SITES.pinkHouse.z + 5],
    ],
    kind: 'secondary',
    widthM: PATH_WIDTH_SECONDARY,
    planarSplit: true,
    endKind: 'entrance',
    endRef: 'pinkHouse',
  },
  {
    points: [
      [MLD_SITES.marcoPlaza.x, MLD_SITES.marcoPlaza.z],
      [MLD_SITES.blueCastle.x - 1.5, MLD_SITES.blueCastle.z + 6],
    ],
    kind: 'secondary',
    widthM: PATH_WIDTH_SECONDARY,
    planarSplit: true,
    endKind: 'entrance',
    endRef: 'blueCastle',
  },
  {
    points: [
      P(3.0, -92.1),
      P(-2, -80),
      [MLD_SITES.kart.x, MLD_SITES.kart.z - 10],
    ],
    kind: 'secondary',
    widthM: PATH_WIDTH_SECONDARY,
    planarSplit: true,
    endKind: 'entrance',
    endRef: 'kart',
  },

  // ── 曼佗罗园陆地设施入口 ──
  {
    points: [
      P(-147.9, -214.9),
      [MLD_SITES.fumanyuntian.x + 7.6, MLD_SITES.fumanyuntian.z],
    ],
    kind: 'secondary',
    widthM: PATH_WIDTH_SECONDARY,
    planarSplit: true,
    endKind: 'entrance',
    endRef: 'fumanyuntian',
  },
]

// ── 折线打断与图构建 ───────────────────────────────────────────────────────

interface SplitMark {
  readonly segIdx: number
  readonly t: number
  readonly pt: XZ
}

/** 将平面折线在交叉点与端点投影处切分为子折线。 */
function splitPolylines(raw: readonly RawPolyline[]): RawPolyline[] {
  const splits = new Map<number, SplitMark[]>()
  const addSplit = (idx: number, segIdx: number, t: number, pt: XZ) => {
    let arr = splits.get(idx)
    if (!arr) {
      arr = []
      splits.set(idx, arr)
    }
    arr.push({ segIdx, t, pt })
  }

  // 1. 平面折线两两交点 + 同折线非相邻段自交点（如停车场环路）
  for (let i = 0; i < raw.length; i++) {
    if (!raw[i].planarSplit) continue
    const pi = raw[i].points
    for (let j = i; j < raw.length; j++) {
      if (!raw[j].planarSplit) continue
      const pj = raw[j].points
      for (let si = 0; si < pi.length - 1; si++) {
        const sjStart = i === j ? si + 2 : 0
        for (let sj = sjStart; sj < pj.length - 1; sj++) {
          const hit = segmentIntersection(pi[si], pi[si + 1], pj[sj], pj[sj + 1])
          if (!hit) continue
          if (hit.t > 1e-4 && hit.t < 1 - 1e-4) addSplit(i, si, hit.t, hit.pt)
          if (hit.u > 1e-4 && hit.u < 1 - 1e-4) addSplit(j, sj, hit.u, hit.pt)
          if ((hit.t <= 1e-4 && si > 0) || (hit.t >= 1 - 1e-4 && si + 1 < pi.length - 1)) {
            addSplit(i, si, hit.t, hit.pt)
          }
          if ((hit.u <= 1e-4 && sj > 0) || (hit.u >= 1 - 1e-4 && sj + 1 < pj.length - 1)) {
            addSplit(j, sj, hit.u, hit.pt)
          }
        }
      }
    }
  }

  // 2. 所有折线（含桥 / 浮桥 / 连接件）的端点在 2.5 m 内吸附并切开平面折线
  for (let i = 0; i < raw.length; i++) {
    const ends: readonly XZ[] = [raw[i].points[0], raw[i].points[raw[i].points.length - 1]]
    for (const endPt of ends) {
      for (let j = 0; j < raw.length; j++) {
        if (i === j || !raw[j].planarSplit) continue
        const pj = raw[j].points
        let bestDist = PATH_SNAP_M
        let bestSeg = -1
        let bestT = 0
        let bestPt: XZ = endPt
        for (let sj = 0; sj < pj.length - 1; sj++) {
          const proj = projectPointToSeg(endPt[0], endPt[1], pj[sj], pj[sj + 1])
          if (proj.dist <= bestDist) {
            bestDist = proj.dist
            bestSeg = sj
            bestT = proj.t
            bestPt = [proj.x, proj.z]
          }
        }
        if (bestSeg < 0) continue
        const atVeryStart = bestSeg === 0 && bestT < 1e-3
        const atVeryEnd = bestSeg === pj.length - 2 && bestT > 1 - 1e-3
        if (!atVeryStart && !atVeryEnd) {
          addSplit(j, bestSeg, bestT, bestPt)
        }
      }
    }
  }

  // 3. 按切点切分折线
  const result: RawPolyline[] = []
  for (let i = 0; i < raw.length; i++) {
    const line = raw[i]
    const marks = splits.get(i)
    if (!marks || marks.length === 0) {
      result.push(line)
      continue
    }
    marks.sort((a, b) => (a.segIdx !== b.segIdx ? a.segIdx - b.segIdx : a.t - b.t))
    const pts = line.points
    let mIdx = 0
    let current: XZ[] = [pts[0]]
    const pieces: XZ[][] = []

    const pushCurrent = (p: XZ) => {
      const last = current[current.length - 1]
      if (!last || Math.hypot(p[0] - last[0], p[1] - last[1]) > 0.05) current.push(p)
    }

    for (let s = 0; s < pts.length - 1; s++) {
      while (mIdx < marks.length && marks[mIdx].segIdx === s) {
        const mk = marks[mIdx++]
        pushCurrent(mk.pt)
        if (current.length >= 2) pieces.push(current)
        current = [mk.pt]
      }
      pushCurrent(pts[s + 1])
    }
    if (current.length >= 2) pieces.push(current)

    for (let k = 0; k < pieces.length; k++) {
      result.push({
        points: pieces[k],
        kind: line.kind,
        widthM: line.widthM,
        planarSplit: line.planarSplit,
        deck: line.deck,
        bridge: line.bridge,
        startKind: k === 0 ? line.startKind : undefined,
        startRef: k === 0 ? line.startRef : undefined,
        endKind: k === pieces.length - 1 ? line.endKind : undefined,
        endRef: k === pieces.length - 1 ? line.endRef : undefined,
      })
    }
  }
  return result
}

interface MutableNode {
  id: number
  x: number
  z: number
  kind: PathNodeKind
  ref?: string
}

function mergeNodeMeta(node: MutableNode, kind?: PathNodeKind, ref?: string): void {
  if (kind && NODE_KIND_PRIORITY[kind] > NODE_KIND_PRIORITY[node.kind]) {
    node.kind = kind
    if (ref) node.ref = ref
  } else if (ref && !node.ref) {
    node.ref = ref
  }
}

// ── R1b-6c 游湖码头接线：跳板陆端 → 最近园路（@frame plan） ─────────────────────────────
// 码头跳板是线形非桥栈道（MLD_DECKS 'cruise-gangway'），第 2 步自动注入 boardwalk 边（栈台中心 → 陆端）；
// 这里再补一段步行连接线（kind 'secondary'，不参与平面切分）把陆端接到最近的园内园路上：
// 先试直连最近园路投影点（每 0.2 m 采样 walkable，人半径 0.35 / 0.5 都过）；不通则在 1 m 网格上 A* 绕行后拉直。

/** 连接线采样人半径（比默认 0.35 宽一圈，人群并排走不擦水 / 不擦障碍）。 */
const CRUISE_LINK_R = 0.5
/** A* 网格半径（格）与扩展上限。 */
const CRUISE_LINK_GRID = 80
const CRUISE_LINK_MAX_EXPAND = 16000

function cruiseLinkOk(x: number, z: number): boolean {
  return walkable(x, z) && walkable(x, z, CRUISE_LINK_R)
}

function cruiseLinkClear(a: XZ, b: XZ): boolean {
  const L = Math.hypot(b[0] - a[0], b[1] - a[1])
  const n = Math.max(1, Math.ceil(L / 0.2))
  for (let i = 0; i <= n; i++) {
    if (!cruiseLinkOk(a[0] + ((b[0] - a[0]) * i) / n, a[1] + ((b[1] - a[1]) * i) / n)) return false
  }
  return true
}

/** 园内园路（与第 1 步同源裁剪）的所有线段。 */
function parkRoadSegments(): [XZ, XZ][] {
  const segs: [XZ, XZ][] = []
  for (const road of PLAN.internalRoads) {
    for (const pts of clipPolylineToParkLand(road)) {
      for (let i = 0; i + 1 < pts.length; i++) segs.push([pts[i], pts[i + 1]])
    }
  }
  return segs
}

/** 点到园路最近投影（限 maxD 内），无则 null。 */
function nearestRoadPoint(segs: readonly [XZ, XZ][], x: number, z: number, maxD: number): XZ | null {
  let best: XZ | null = null
  let bd = maxD
  for (const [a, b] of segs) {
    const p = projectPointToSeg(x, z, a, b)
    if (p.dist < bd) {
      bd = p.dist
      best = [p.x, p.z]
    }
  }
  return best
}

/** 1 m 网格 A*（八邻、不切角），起点 = start 本身；到达「能直连园路投影」的格即止。返回含端点的折线或 null。 */
function cruiseLinkAstar(start: XZ, allSegs: readonly [XZ, XZ][]): XZ[] | null {
  let segs = allSegs
  const G = CRUISE_LINK_GRID
  const W = G * 2 + 1
  const cell = (i: number, j: number): XZ => [start[0] + i - G, start[1] + j - G]
  const pass = new Int8Array(W * W)
  const ok = (i: number, j: number): boolean => {
    if (i < 0 || j < 0 || i >= W || j >= W) return false
    const k = i * W + j
    if (pass[k] === 0) {
      const [x, z] = cell(i, j)
      pass[k] = cruiseLinkOk(x, z) ? 1 : 2
    }
    return pass[k] === 1
  }
  const gCost = new Float32Array(W * W).fill(Infinity)
  const from = new Int32Array(W * W).fill(-1)
  const closed = new Uint8Array(W * W)
  // 二叉堆（f, k）
  const heapF: number[] = []
  const heapK: number[] = []
  const push = (f: number, k: number) => {
    let i = heapF.length
    heapF.push(f)
    heapK.push(k)
    while (i > 0) {
      const p = (i - 1) >> 1
      if (heapF[p] <= heapF[i]) break
      ;[heapF[p], heapF[i]] = [heapF[i], heapF[p]]
      ;[heapK[p], heapK[i]] = [heapK[i], heapK[p]]
      i = p
    }
  }
  const pop = (): number => {
    const top = heapK[0]
    const lf = heapF.pop()!
    const lk = heapK.pop()!
    if (heapF.length > 0) {
      heapF[0] = lf
      heapK[0] = lk
      let i = 0
      for (;;) {
        const l = i * 2 + 1
        const r = l + 1
        let m = i
        if (l < heapF.length && heapF[l] < heapF[m]) m = l
        if (r < heapF.length && heapF[r] < heapF[m]) m = r
        if (m === i) break
        ;[heapF[m], heapF[i]] = [heapF[i], heapF[m]]
        ;[heapK[m], heapK[i]] = [heapK[i], heapK[m]]
        i = m
      }
    }
    return top
  }
  const h = (x: number, z: number): number => {
    const q = nearestRoadPoint(segs, x, z, 1e9)
    return q ? Math.hypot(q[0] - x, q[1] - z) : 0
  }
  // 启发只看网格范围内的园路段（远处段永远不是最近者，省 O(全园段数) 扫描）
  const near = segs.filter(([a, b]) => projectPointToSeg(start[0], start[1], a, b).dist <= G * 1.5)
  if (near.length === 0) return null
  segs = near
  const k0 = G * W + G
  gCost[k0] = 0
  push(h(start[0], start[1]), k0)
  let expanded = 0
  while (heapF.length > 0 && expanded < CRUISE_LINK_MAX_EXPAND) {
    const k = pop()
    if (closed[k]) continue
    closed[k] = 1
    expanded++
    const i = Math.floor(k / W)
    const j = k - i * W
    const here = cell(i, j)
    const q = nearestRoadPoint(segs, here[0], here[1], 1.5)
    if (q && cruiseLinkClear(here, q)) {
      const out: XZ[] = [q]
      for (let c = k; c >= 0; c = from[c]) {
        const ci = Math.floor(c / W)
        out.push(c === k0 ? start : cell(ci, c - ci * W))
      }
      return out.reverse()
    }
    for (let di = -1; di <= 1; di++) {
      for (let dj = -1; dj <= 1; dj++) {
        if (di === 0 && dj === 0) continue
        const ni = i + di
        const nj = j + dj
        if (!ok(ni, nj)) continue
        if (di !== 0 && dj !== 0 && (!ok(i + di, j) || !ok(i, j + dj))) continue
        const nk = ni * W + nj
        if (closed[nk]) continue
        const g = gCost[k] + (di !== 0 && dj !== 0 ? Math.SQRT2 : 1)
        if (g >= gCost[nk]) continue
        gCost[nk] = g
        from[nk] = k
        const [nx, nz] = cell(ni, nj)
        push(g + h(nx, nz), nk)
      }
    }
  }
  return null
}

/** 折线贪心拉直（相邻保留点之间整段 cruiseLinkClear）。 */
function cruiseLinkPull(pts: readonly XZ[]): XZ[] {
  const out: XZ[] = [pts[0]]
  let i = 0
  while (i < pts.length - 1) {
    let j = pts.length - 1
    while (j > i + 1 && !cruiseLinkClear(pts[i], pts[j])) j--
    out.push(pts[j])
    i = j
  }
  return out
}

let cruiseLinkMemo: readonly XZ[] | null | undefined
/**
 * 游湖码头步行连接线（跳板陆端 → 最近园路投影点，@frame plan）：园路图 / 曼佗罗铺装 / 免种树带同源。
 * 已在园路上（≤ 0.6 m）或找不到可走连线时返回 null。
 */
export function cruiseWalkLine(): readonly XZ[] | null {
  if (cruiseLinkMemo !== undefined) return cruiseLinkMemo
  const land = MLD_CRUISE_GANGWAY.land
  const segs = parkRoadSegments()
  const cands: { q: XZ; d: number }[] = []
  for (const [a, b] of segs) {
    const p = projectPointToSeg(land[0], land[1], a, b)
    if (p.dist <= CRUISE_LINK_GRID) cands.push({ q: [p.x, p.z], d: p.dist })
  }
  cands.sort((u, v) => u.d - v.d)
  if (cands.length > 0 && cands[0].d <= 0.6) return (cruiseLinkMemo = null)
  for (const c of cands.slice(0, 12)) {
    if (cruiseLinkClear(land, c.q)) return (cruiseLinkMemo = [land, c.q])
  }
  const path = cruiseLinkAstar(land, segs)
  return (cruiseLinkMemo = path ? cruiseLinkPull(path) : null)
}

/** 收集并构造成标准园路图（纯函数，无副作用）。 */
// ── 火山步道接线（TERRAIN-PLAN §21）：只进图、不重铺、不让别处换解 ─────────────────────
// relief.ts RELIEF_CONES 的登顶步道（§20 已铺装、已削坡）接成园路边。它若进 splitPolylines，口部那条主路会被切成两段：
// 其后边 id 全部顺移，路边带（R4 按边序吃随机流）与主路节拍采样（每边从 0 起步 5 m）一起换解。所以图建完后再追加：
//   口部节点 J（步道起点在宿主园路中线上的投影）+ 两条接驳边（宿主 a→J、J→宿主 b：与宿主同几何、同宽、同向）
//   + 步道边 J→观景台（vista 节点，ref VOLCANO_DECK_REF）。
// 接驳边与步道都记 'stairs'：路边带 dressEdge / 主路节拍（只采 main）/ 排队带 queueNear（只认 main、secondary）都不认，
// 宿主边原样保留；路宽净空（pathClearance / 迷宫 pathEdgeDist / 围合 keepClear）对接驳边是同几何同宽，取最小值不变。
// nearest 对宿主带上的点只看接驳边（同点、同切向、同宽），从宿主中段去观景台直接拐进 J，不绕端点。
// 唯一例外是宿主中点：人群 sim 按「当前边中点 → 目的地」算路（getCachedRoute 取 pointAt(边, 长 / 2)），起点若吸到接驳边，
// compileRouteSegments 会让走在宿主上的人先走到端点、再跳回接驳边上的投影点（一步瞬移 30+ m，follow-r1b6c 抓到）。
// 宿主中点只归宿主（TRAIL_HOST_ANCHOR），每条边的中点都归它自己，sim 的路线首段恒为人所在的边。

/** 图 → 宿主中点、宿主边与两条接驳边 id（只认 constructPathGraph 产出的那份 edges 数组；截取 / 克隆的图照常等距取后者）。 */
const TRAIL_HOST_ANCHOR = new WeakMap<readonly PathEdge[], { readonly x: number; readonly z: number; readonly host: number; readonly links: readonly number[] }>()

/** 火山步道顶端观景台节点的 ref（PathNode kind 'vista'）。 */
export const VOLCANO_DECK_REF = 'volcanoDeck'

/** 步道起点离宿主园路中线最多这么远才算接上（米）。 */
const VOLCANO_TRAIL_MOUTH_M = 1

function attachVolcanoTrail(nodes: MutableNode[], edges: PathEdge[], adj: number[][]): void {
  const trail = RELIEF_CONES.find(c => c.trail)?.trail
  if (!trail || trail.line.length < 2) return
  const mouth = trail.line[0]

  // 宿主：离步道起点最近的平地园路（主 / 次路），须在 VOLCANO_TRAIL_MOUTH_M 内
  let host: PathEdge | null = null
  let hostS = 0
  let hostDist = VOLCANO_TRAIL_MOUTH_M
  for (const e of edges) {
    if (e.kind !== 'main' && e.kind !== 'secondary') continue
    let acc = 0
    for (let i = 1; i < e.points.length; i++) {
      const pr = projectPointToSeg(mouth[0], mouth[1], e.points[i - 1], e.points[i])
      const len = Math.hypot(e.points[i][0] - e.points[i - 1][0], e.points[i][1] - e.points[i - 1][1])
      if (pr.dist < hostDist) {
        hostDist = pr.dist
        host = e
        hostS = acc + pr.t * len
      }
      acc += len
    }
  }
  if (!host) throw new Error(`火山步道起点 (${mouth[0]}, ${mouth[1]}) ${VOLCANO_TRAIL_MOUTH_M} m 内没有园路`)

  const addNode = (pt: XZ, kind: PathNodeKind, ref?: string): number => {
    const id = nodes.length
    nodes.push({ id, x: pt[0], z: pt[1], kind, ...(ref ? { ref } : {}) })
    adj[id] = []
    return id
  }
  const addEdge = (a: number, b: number, kind: PathEdgeKind, widthM: number, pts: XZ[], land: LandId): void => {
    pts[0] = [nodes[a].x, nodes[a].z]
    pts[pts.length - 1] = [nodes[b].x, nodes[b].z]
    const id = edges.length
    edges.push({ id, a, b, kind, widthM, lengthM: polylineLength(pts), land, points: pts })
    adj[a].push(id)
    adj[b].push(id)
  }

  // 口部节点：落在宿主端点 2.5 m 内就用端点，否则在中线上新开 J 并补两条接驳边
  const hostA = nodes[host.a]
  const hostB = nodes[host.b]
  const p = samplePolyline(host.points, host.lengthM, hostS)
  let j: number
  if (Math.hypot(hostA.x - p.x, hostA.z - p.z) <= PATH_SNAP_M) j = host.a
  else if (Math.hypot(hostB.x - p.x, hostB.z - p.z) <= PATH_SNAP_M) j = host.b
  else j = addNode([p.x, p.z], 'junction')

  const deckPt = trail.line[trail.line.length - 1]
  const deck = addNode(deckPt, 'vista', VOLCANO_DECK_REF)
  const trailPts: XZ[] = trail.line.map(q => [q[0], q[1]] as XZ)
  const mid = samplePolyline(trailPts, polylineLength(trailPts), polylineLength(trailPts) / 2)
  addEdge(j, deck, 'stairs', trail.half * 2, trailPts, planZoneAt(mid.x, mid.z))

  if (j !== host.a && j !== host.b) {
    addEdge(host.a, j, 'stairs', host.widthM, sliceEdgePoints(host, 0, hostS), host.land)
    addEdge(j, host.b, 'stairs', host.widthM, sliceEdgePoints(host, hostS, host.lengthM), host.land)
    const m = samplePolyline(host.points, host.lengthM, host.lengthM * 0.5)
    TRAIL_HOST_ANCHOR.set(edges, { x: m.x, z: m.z, host: host.id, links: [edges.length - 2, edges.length - 1] })
  }
}

function constructPathGraph(): PathGraph {
  const raw: RawPolyline[] = []
  let mantuoluoStart: XZ = P(-114.9, -146.2)
  let mantuoluoEnd: XZ = P(-117.0, -300.3)

  // 1. 裁剪 PLAN.internalRoads 园路
  for (let i = 0; i < PLAN.internalRoads.length; i++) {
    const pieces = clipPolylineToParkLand(PLAN.internalRoads[i])
    const secondary = SECONDARY_ROAD_INDICES.has(i)
    for (const pts of pieces) {
      raw.push({
        points: pts,
        kind: secondary ? 'secondary' : 'main',
        widthM: secondary ? PATH_WIDTH_SECONDARY : PATH_WIDTH_MAIN,
        planarSplit: true,
      })
    }
    if (i === 19 && pieces.length > 0) {
      mantuoluoStart = pieces[0][0]
      const lastPiece = pieces[pieces.length - 1]
      mantuoluoEnd = lastPiece[lastPiece.length - 1]
    }
  }

  // 2. 注入 MLD_DECKS（5 座跨水桥 + 4 条浮桥 + 海盗栈道）
  for (const d of MLD_DECKS) {
    if (d.kind !== 'line') continue
    const ld: MldLineDeck = d
    if (ld.bridge) {
      raw.push({
        points: ld.axis,
        kind: 'bridge',
        widthM: ld.halfWidth * 2,
        planarSplit: false,
        deck: ld.id,
        bridge: ld.survey,
        startKind: 'bridge-head',
        startRef: ld.survey,
        endKind: 'bridge-head',
        endRef: ld.survey,
      })
    } else {
      const isPontoon = ld.id.startsWith('pontoon-')
      raw.push({
        points: ld.axis,
        kind: 'boardwalk',
        widthM: ld.halfWidth * 2,
        planarSplit: false,
        deck: ld.id,
        startKind: 'junction',
        endKind: isPontoon ? 'pier' : 'junction',
        endRef: isPontoon ? ld.id : undefined,
      })
    }
  }

  // 3. 注入静态手工连接件 + 曼佗罗园动态岸端连接（风雨侗桥西北头、月老阁栈桥、游湖码头渡船航线）
  for (const c of STATIC_CONNECTORS) raw.push(c)

  const wrbDeck = deckById('windRainDong')
  const wrbNw: XZ =
    wrbDeck?.kind === 'line' && wrbDeck.axis.length > 0
      ? wrbDeck.axis[wrbDeck.axis.length - 1]
      : PLAN_BRIDGES.find(b => b.id === 'windRainDong')!.b
  if (Math.hypot(wrbNw[0] - mantuoluoStart[0], wrbNw[1] - mantuoluoStart[1]) > 0.2) {
    raw.push({
      points: [wrbNw, mantuoluoStart],
      kind: 'main',
      widthM: PATH_WIDTH_MAIN,
      planarSplit: true,
      startKind: 'bridge-head',
      startRef: 'windRainDong',
    })
  }

  // 曼佗罗园北湾岸边 → 月老阁湖心岛木栈桥（跨越月老阁内湖）
  raw.push({
    points: [mantuoluoEnd, [MLD_SITES.yuelao.x, MLD_SITES.yuelao.z + 5.1]],
    kind: 'boardwalk',
    widthM: 2.4,
    planarSplit: false,
    endKind: 'entrance',
    endRef: 'yuelao',
  })

  // R1b-6c 游湖码头已靠曼佗罗东岸：步行经跳板栈道（第 2 步 boardwalk）+ 下面这段连接线上园路；
  // 渡船航线改由码头栈台出湖（画舫南侧开阔水面）→ 风雨侗桥欧洲岛桥头，两端都落在可走桥面 / 栈台上。
  const cpXZ: XZ = [MLD_SITES.cruisePier.x, MLD_SITES.cruisePier.z]
  const cruiseLink = cruiseWalkLine()
  if (cruiseLink && cruiseLink.length >= 2) {
    raw.push({
      points: cruiseLink,
      kind: 'secondary',
      widthM: PATH_WIDTH_SECONDARY,
      planarSplit: false,
    })
  }
  const wrbEu: XZ | null = wrbDeck?.kind === 'line' && wrbDeck.axis.length > 0 ? wrbDeck.axis[0] : null
  raw.push({
    points: wrbEu ? [cpXZ, MLD_CRUISE_FERRY_OUT, wrbEu] : [mantuoluoEnd, cpXZ],
    kind: 'ferry',
    widthM: PATH_WIDTH_FERRY,
    planarSplit: false,
    ...(wrbEu
      ? { startKind: 'pier' as const, startRef: 'cruisePier', endKind: 'bridge-head' as const, endRef: 'windRainDong' }
      : { endKind: 'pier' as const, endRef: 'cruisePier' }),
  })

  // 4. 切分折线
  const pieces = splitPolylines(raw)

  // 5. 节点 2.5 m 吸附与建边
  const mNodes: MutableNode[] = []
  const getOrAddNode = (pt: XZ, kind?: PathNodeKind, ref?: string): number => {
    let bestId = -1
    let bestDist = PATH_SNAP_M
    for (let i = 0; i < mNodes.length; i++) {
      const d = Math.hypot(mNodes[i].x - pt[0], mNodes[i].z - pt[1])
      if (d <= bestDist) {
        bestDist = d
        bestId = i
      }
    }
    if (bestId >= 0) {
      mergeNodeMeta(mNodes[bestId], kind, ref)
      return bestId
    }
    const id = mNodes.length
    mNodes.push({ id, x: pt[0], z: pt[1], kind: kind ?? 'junction', ref })
    return id
  }

  // 预先锚定正门 A 票口与落客港湾，保证关键节点坐标精确
  const fixedHints: readonly NodeHint[] = [
    { x: MLD_PARK.gate.x, z: MLD_PARK.gate.z, kind: 'gate', ref: 'gate' },
    { x: MLD_PARK.arrival.x, z: MLD_PARK.arrival.z, kind: 'bus', ref: 'arrival' },
  ]
  for (const h of fixedHints) getOrAddNode([h.x, h.z], h.kind, h.ref)

  const edges: PathEdge[] = []
  const adj: number[][] = []
  const ensureAdj = (id: number) => {
    while (adj.length <= id) adj.push([])
  }

  for (const piece of pieces) {
    const first = piece.points[0]
    const last = piece.points[piece.points.length - 1]
    const a = getOrAddNode(first, piece.startKind, piece.startRef)
    const b = getOrAddNode(last, piece.endKind, piece.endRef)
    if (a === b) continue

    const pts: XZ[] = piece.points.map(p => [p[0], p[1]] as const)
    pts[0] = [mNodes[a].x, mNodes[a].z]
    pts[pts.length - 1] = [mNodes[b].x, mNodes[b].z]
    const lengthM = polylineLength(pts)
    if (lengthM < 0.05) continue

    const mid = samplePolyline(pts, lengthM, lengthM * 0.5)
    // 非涉水边中点二次防落水校验
    const waterAllowed = piece.kind === 'bridge' || piece.kind === 'boardwalk' || piece.kind === 'ferry'
    if (!waterAllowed && isWater(mid.x, mid.z)) continue

    // 跳过同对节点完全重合的重复边
    let duplicate = false
    ensureAdj(Math.max(a, b))
    for (const eid of adj[a]) {
      const e = edges[eid]
      if ((e.a === a && e.b === b) || (e.a === b && e.b === a)) {
        const em = samplePolyline(e.points, e.lengthM, e.lengthM * 0.5)
        if (e.kind === piece.kind && Math.hypot(em.x - mid.x, em.z - mid.z) < 1.0) {
          duplicate = true
          break
        }
      }
    }
    if (duplicate) continue

    const land: LandId = piece.bridge ? 'bridge' : planZoneAt(mid.x, mid.z)
    const id = edges.length
    edges.push({
      id,
      a,
      b,
      kind: piece.kind,
      widthM: piece.widthM,
      lengthM,
      land,
      points: pts,
      ...(piece.deck ? { deck: piece.deck } : {}),
      ...(piece.bridge ? { bridge: piece.bridge } : {}),
    })
    adj[a].push(id)
    adj[b].push(id)
  }

  // 6. 火山步道：既有节点 / 边全部建完后追加（见 attachVolcanoTrail）
  ensureAdj(mNodes.length - 1)
  attachVolcanoTrail(mNodes, edges, adj)

  ensureAdj(mNodes.length - 1)

  // 根据度数整理普通 junction / end 语义，并补全片区归属
  const nodes: PathNode[] = mNodes.map(n => {
    const deg = adj[n.id]?.length ?? 0
    let kind = n.kind
    if (kind === 'junction' && deg === 1) kind = 'end'
    else if (kind === 'end' && deg >= 3) kind = 'junction'
    return {
      id: n.id,
      x: n.x,
      z: n.z,
      kind,
      land: planZoneAt(n.x, n.z),
      ...(n.ref ? { ref: n.ref } : {}),
    }
  })

  return { nodes, edges, adjacency: adj }
}

// ── 园路查询（最近边 · A* · 按弧长取点） ───────────────────────────────────

/** 沿单条边从 s0 截取到 s1（支持正向与反向）。 */
function sliceEdgePoints(edge: PathEdge, s0: number, s1: number): XZ[] {
  const forward = s1 >= s0
  const lo = Math.max(0, Math.min(edge.lengthM, Math.min(s0, s1)))
  const hi = Math.max(0, Math.min(edge.lengthM, Math.max(s0, s1)))
  const start = samplePolyline(edge.points, edge.lengthM, lo)
  const end = samplePolyline(edge.points, edge.lengthM, hi)
  const pts: XZ[] = [[start.x, start.z]]

  let acc = 0
  for (let i = 1; i < edge.points.length; i++) {
    const prev = edge.points[i - 1]
    const next = edge.points[i]
    acc += Math.hypot(next[0] - prev[0], next[1] - prev[1])
    if (acc > lo + 1e-4 && acc < hi - 1e-4) pts.push(next)
  }
  const last = pts[pts.length - 1]
  if (Math.hypot(end.x - last[0], end.z - last[1]) > 1e-4) pts.push([end.x, end.z])
  return forward ? pts : pts.reverse()
}

function appendPolyline(dst: XZ[], src: readonly XZ[]): void {
  for (const p of src) {
    const last = dst[dst.length - 1]
    if (!last || Math.hypot(p[0] - last[0], p[1] - last[1]) > 1e-4) dst.push(p)
  }
}

/** 轻量二叉最小堆（供 A* 开放集使用）。 */
interface HeapItem {
  readonly id: number
  readonly f: number
}

class MinHeap {
  private readonly items: HeapItem[] = []

  get size(): number {
    return this.items.length
  }

  push(item: HeapItem): void {
    const arr = this.items
    arr.push(item)
    let i = arr.length - 1
    while (i > 0) {
      const p = (i - 1) >> 1
      if (arr[p].f <= arr[i].f) break
      const tmp = arr[p]
      arr[p] = arr[i]
      arr[i] = tmp
      i = p
    }
  }

  pop(): HeapItem | undefined {
    const arr = this.items
    if (arr.length === 0) return undefined
    const top = arr[0]
    const last = arr.pop()!
    if (arr.length > 0) {
      arr[0] = last
      let i = 0
      const n = arr.length
      while (true) {
        const l = i * 2 + 1
        const r = l + 1
        let smallest = i
        if (l < n && arr[l].f < arr[smallest].f) smallest = l
        if (r < n && arr[r].f < arr[smallest].f) smallest = r
        if (smallest === i) break
        const tmp = arr[i]
        arr[i] = arr[smallest]
        arr[smallest] = tmp
        i = smallest
      }
    }
    return top
  }
}

function nearestOnGraph(
  graph: PathGraph,
  x: number,
  z: number,
  maxDist = Infinity,
  avoid?: ReadonlySet<PathEdgeKind> | null,
): PathHit | null {
  let best: PathHit | null = null
  let bestDist = maxDist
  // 宿主中点只归宿主；其余点不看宿主、只看两条接驳边（同几何，插了口部点后折线段有 ~1e-15 m 法向差，
  // 等距取后者靠不住：实测宿主带 1,990 个采样点有 53 个吸回宿主，去观景台要绕端点折返）。避开台阶时接驳边本就不认，宿主照常。
  const anchor = TRAIL_HOST_ANCHOR.get(graph.edges)
  const onHostMid = anchor !== undefined && Math.hypot(x - anchor.x, z - anchor.z) < 1e-6
  const skip = anchor ? (onHostMid ? anchor.links : avoid?.has('stairs') ? null : [anchor.host]) : null
  for (const edge of graph.edges) {
    if (avoid && avoid.has(edge.kind)) continue
    if (skip && skip.includes(edge.id)) continue
    const pts = edge.points
    let acc = 0
    for (let i = 1; i < pts.length; i++) {
      const a = pts[i - 1]
      const b = pts[i]
      const vx = b[0] - a[0]
      const vz = b[1] - a[1]
      const len = Math.hypot(vx, vz)
      if (len < 1e-8) continue
      const t = Math.max(0, Math.min(1, ((x - a[0]) * vx + (z - a[1]) * vz) / (len * len)))
      const qx = a[0] + vx * t
      const qz = a[1] + vz * t
      const dist = Math.hypot(x - qx, z - qz)
      if (dist <= bestDist) {
        bestDist = dist
        // 园区坐标 x 东 z 南：切向 (tx, tz) 的右侧法向为 (-tz, tx)，左负右正
        const tx = vx / len
        const tz = vz / len
        const lat = (x - qx) * -tz + (z - qz) * tx
        best = { edge: edge.id, s: acc + t * len, lat, dist }
      }
      acc += len
    }
  }
  return best
}

/** 为指定园路图构造 PathQuery 查询器。 */
export function createPathQuery(graph: PathGraph = buildPathGraph()): PathQuery {
  const pointAt = (edgeId: number, s: number): { x: number; z: number; dx: number; dz: number } => {
    const edge = graph.edges[edgeId]
    if (!edge) throw new RangeError(`PathEdge id out of range: ${edgeId}`)
    return samplePolyline(edge.points, edge.lengthM, s)
  }

  const nearest = (x: number, z: number, maxDist = Infinity): PathHit | null =>
    nearestOnGraph(graph, x, z, maxDist, null)

  const route = (from: XZ, to: XZ, avoid?: readonly PathEdgeKind[]): PathRoute | null => {
    const avoidSet = avoid && avoid.length > 0 ? new Set<PathEdgeKind>(avoid) : null
    const startHit = nearestOnGraph(graph, from[0], from[1], Infinity, avoidSet)
    const endHit = nearestOnGraph(graph, to[0], to[1], Infinity, avoidSet)
    if (!startHit || !endHit) return null

    const startEdge = graph.edges[startHit.edge]
    const endEdge = graph.edges[endHit.edge]
    const endPt = samplePolyline(endEdge.points, endEdge.lengthM, endHit.s)

    let directCost = Infinity
    if (startHit.edge === endHit.edge) {
      directCost = Math.abs(endHit.s - startHit.s)
    }

    const n = graph.nodes.length
    const GOAL = n
    const gScore = new Float64Array(n + 1)
    gScore.fill(Infinity)
    const prevNode = new Int32Array(n + 1)
    prevNode.fill(-2)
    const prevEdge = new Int32Array(n + 1)
    prevEdge.fill(-1)
    const closed = new Uint8Array(n + 1)
    const heap = new MinHeap()

    const h = (nid: number): number => {
      if (nid === GOAL) return 0
      const node = graph.nodes[nid]
      return Math.hypot(node.x - endPt.x, node.z - endPt.z)
    }

    const seedStart = (nid: number, cost: number) => {
      if (cost < gScore[nid]) {
        gScore[nid] = cost
        prevNode[nid] = -1
        prevEdge[nid] = startEdge.id
        heap.push({ id: nid, f: cost + h(nid) })
      }
    }
    seedStart(startEdge.a, startHit.s)
    seedStart(startEdge.b, startEdge.lengthM - startHit.s)

    while (heap.size > 0) {
      const cur = heap.pop()!
      const u = cur.id
      if (closed[u]) continue
      closed[u] = 1
      if (u === GOAL) break
      if (gScore[u] > directCost) break

      if (u === endEdge.a || u === endEdge.b) {
        const tailCost = u === endEdge.a ? endHit.s : endEdge.lengthM - endHit.s
        const cand = gScore[u] + tailCost
        if (cand < gScore[GOAL]) {
          gScore[GOAL] = cand
          prevNode[GOAL] = u
          prevEdge[GOAL] = endEdge.id
          heap.push({ id: GOAL, f: cand })
        }
      }

      for (const eid of graph.adjacency[u]) {
        const edge = graph.edges[eid]
        if (avoidSet && avoidSet.has(edge.kind)) continue
        const v = edge.a === u ? edge.b : edge.a
        if (closed[v]) continue
        const cand = gScore[u] + edge.lengthM
        if (cand < gScore[v]) {
          gScore[v] = cand
          prevNode[v] = u
          prevEdge[v] = eid
          heap.push({ id: v, f: cand + h(v) })
        }
      }
    }

    if (directCost <= gScore[GOAL] && directCost < Infinity) {
      const pts = sliceEdgePoints(startEdge, startHit.s, endHit.s)
      return { edges: [startEdge.id], lengthM: polylineLength(pts), points: pts }
    }
    if (!Number.isFinite(gScore[GOAL])) return null

    const chainNodes: number[] = []
    const chainEdges: number[] = []
    let cur = prevNode[GOAL]
    while (cur >= 0) {
      chainNodes.push(cur)
      const pe = prevEdge[cur]
      const pn = prevNode[cur]
      if (pn >= 0) chainEdges.push(pe)
      cur = pn
    }
    chainNodes.reverse()
    chainEdges.reverse()

    const edgeIds: number[] = []
    const pushEdgeId = (eid: number) => {
      if (edgeIds[edgeIds.length - 1] !== eid) edgeIds.push(eid)
    }
    const points: XZ[] = []

    const firstNode = chainNodes[0]
    const firstTargetS = firstNode === startEdge.a ? 0 : startEdge.lengthM
    if (Math.abs(firstTargetS - startHit.s) > 1e-4) {
      pushEdgeId(startEdge.id)
      appendPolyline(points, sliceEdgePoints(startEdge, startHit.s, firstTargetS))
    } else {
      const p = samplePolyline(startEdge.points, startEdge.lengthM, startHit.s)
      appendPolyline(points, [[p.x, p.z]])
    }

    for (let i = 0; i < chainEdges.length; i++) {
      const edge = graph.edges[chainEdges[i]]
      const fromN = chainNodes[i]
      pushEdgeId(edge.id)
      const segPts = fromN === edge.a ? edge.points : [...edge.points].reverse()
      appendPolyline(points, segPts)
    }

    const lastNode = chainNodes[chainNodes.length - 1]
    const lastStartS = lastNode === endEdge.a ? 0 : endEdge.lengthM
    if (Math.abs(endHit.s - lastStartS) > 1e-4) {
      pushEdgeId(endEdge.id)
      appendPolyline(points, sliceEdgePoints(endEdge, lastStartS, endHit.s))
    } else if (edgeIds.length === 0) {
      pushEdgeId(endEdge.id)
    }

    return {
      edges: edgeIds,
      lengthM: polylineLength(points),
      points,
    }
  }

  return { graph, nearest, route, pointAt }
}

// ── 模块内 memo 与便捷查询导出 ─────────────────────────────────────────────

let cachedGraph: PathGraph | null = null
let cachedQuery: PathQuery | null = null

/** 构建并缓存全园园路图（同一进程内多次调用返回同一不可变引用）。 */
export function buildPathGraph(): PathGraph {
  if (!cachedGraph) cachedGraph = constructPathGraph()
  return cachedGraph
}

/** 获取默认全园园路图的 memo 查询器。 */
export function getPathQuery(): PathQuery {
  if (!cachedQuery) cachedQuery = createPathQuery(buildPathGraph())
  return cachedQuery
}

export function nearestEdge(x: number, z: number, maxDist?: number): PathHit | null {
  return getPathQuery().nearest(x, z, maxDist)
}

export function routePath(from: XZ, to: XZ, avoid?: readonly PathEdgeKind[]): PathRoute | null {
  return getPathQuery().route(from, to, avoid)
}

export function pointAtEdge(edge: number, s: number): { x: number; z: number; dx: number; dz: number } {
  return getPathQuery().pointAt(edge, s)
}

/** 按 ref 查节点（如 'gate'、设施名、桥 id）。 */
export function findPathNodeByRef(ref: string, graph: PathGraph = buildPathGraph()): PathNode | undefined {
  return graph.nodes.find(n => n.ref === ref)
}

/** 从指定节点 BFS 收集所有可达节点 id（可过滤禁止通行的边类型）。 */
export function reachableNodeIds(
  startNodeId: number,
  avoid?: readonly PathEdgeKind[],
  graph: PathGraph = buildPathGraph(),
): Set<number> {
  const visited = new Set<number>()
  if (startNodeId < 0 || startNodeId >= graph.nodes.length) return visited
  const avoidSet = avoid && avoid.length > 0 ? new Set<PathEdgeKind>(avoid) : null
  const queue: number[] = [startNodeId]
  visited.add(startNodeId)
  for (let head = 0; head < queue.length; head++) {
    const u = queue[head]
    for (const eid of graph.adjacency[u]) {
      const e = graph.edges[eid]
      if (avoidSet && avoidSet.has(e.kind)) continue
      const v = e.a === u ? e.b : e.a
      if (!visited.has(v)) {
        visited.add(v)
        queue.push(v)
      }
    }
  }
  return visited
}
