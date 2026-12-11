// @frame survey
/**
 * 笑满天旅游专线（IDOK-644）纯数据契约：线路、主城站台、园区锚点、片区、桥面、碰撞体与性能预算。
 *
 * 零 THREE / DOM 依赖：schedule.ts、collision.ts 与 Node 单测（merryland.test.mjs）直接导入；
 * 3D 构建（station.ts / park/*.ts）也从这里取同一份坐标，保证「看到的」和「走到的」一致。
 *
 * 坐标约定与宿主一致：x 东、z 南、y 上（米）；Object3D.rotation.y = yaw 时，
 * 局部 (lx, lz) → 父系 (lx·cos + lz·sin, −lx·sin + lz·cos)；相机 / walkTo 的 yaw 朝 (−sin, −cos) 看。
 *
 * 园区世界坐标一律经 park/plan.ts（P / Pline / Pyaw / PLAN / PLAN_BRIDGES）映射到规划系；
 * PLAN_ENABLED = false 时恒等，与测绘底座逐位一致。
 */
import { insideRing, polylineLength, type SurveyBridgeId, type XZ } from './park/survey.ts'
import { P, PLAN, PLAN_BRIDGES, PLAN_ENABLED, PLAN_TERRAIN, Pline, Pyaw, type PlanBridge } from './park/plan.ts'
import { PLAN_STOP_OVERRIDES } from './park/plan/anchors.ts'

export interface MldXZ {
  readonly x: number
  readonly z: number
}

export const MLD_LINE = {
  name: '笑满天旅游专线',
  short: '笑满天专线',
  city: '兴安',
  from: '桂林中心广场',
  to: '兴安灵湖笑满天',
  en: 'MERRYLAND EXPRESS',
  /** 车身侧标。 */
  livery: '桂林 ⇄ 笑满天 MERRYLAND',
} as const

/** 宿主 F 键仲裁用的固定 id（walk/interact-arbiter.ts 放行 tour + solo）。 */
export const MLD_INTERACT_ID = 'merryland_bus_stop'

// ── 主城站台 ─────────────────────────────────────────────────────────────
// 中心广场北沿（铺装环内，距出生点约 50 m，首屏 130° 视野外）。站台局部系：+x 沿广场 E 轴（= 大巴行进方向），
// +z 指向广场（S 轴，偏南）。大巴走 −z 一侧的落客道，右侧车门朝站台。

const PLAZA_E = { x: 0.938, z: 0.346 } as const

export const MLD_STOP = {
  id: MLD_INTERACT_ID,
  name: '笑满天旅游专线站',
  world: { x: -828.2, z: 175.0 },
  /** 站台局部系 rotation.y：局部 +x → 广场 E 轴。 */
  yaw: Math.atan2(-PLAZA_E.z, PLAZA_E.x),
  /** 采样不到地面时的兜底高程（中心广场铺装面，同 xiaoxianggang/frame.ts surfaceY）。 */
  fallbackGrade: 153.87,
  /** walkTo 落点（站台局部）：候车区，面朝落客道与电子站牌。 */
  land: { x: 0.8, z: 0.4 },
  /** 停靠时前门正对的路缘点（站台局部）。 */
  door: { x: 0.6, z: -1.75 },
  /** 大巴中心线（站台局部 z）。 */
  laneZ: -3.18,
  /** 停靠时车身中心（站台局部 x）。 */
  dockX: -3.7,
  /** 进站前从多远驶来、驶离后开出多远（沿 +x，米）。 */
  approach: 70,
  leave: 85,
  /** 两端各留多少米做淡入淡出，不在视野里硬生生冒出来。 */
  fadeSpan: 9,
  platform: { minX: -6.2, maxX: 6.9, minZ: -1.75, maxZ: 1.95 },
  /** 电子站牌立柱（站台局部）。 */
  pylon: { x: 5.6, z: -0.55 },
  /** F 交互 / 自动弹卡 / 免发车提醒（已在站台附近）/ 3D 可见的半径（米）。 */
  interactRadius: 7.5,
  cardRadius: 13,
  pillHideRadius: 32,
  visibleRadius: 950,
} as const

export function stopLocalToWorld(lx: number, lz: number): MldXZ {
  const c = Math.cos(MLD_STOP.yaw)
  const s = Math.sin(MLD_STOP.yaw)
  return { x: MLD_STOP.world.x + lx * c + lz * s, z: MLD_STOP.world.z - lx * s + lz * c }
}

export function worldToStopLocal(x: number, z: number): MldXZ {
  const c = Math.cos(MLD_STOP.yaw)
  const s = Math.sin(MLD_STOP.yaw)
  const dx = x - MLD_STOP.world.x
  const dz = z - MLD_STOP.world.z
  return { x: dx * c - dz * s, z: dx * s + dz * c }
}

/** 宿主 walkTo / camera.rotation.y 约定：朝 dir 看的 yaw。 */
export function yawFacing(dx: number, dz: number): number {
  return Math.atan2(-dx, -dz)
}

/** 站台落点（世界）与朝向：面朝落客道（站台局部 −z）。 */
export function stopLanding(): { x: number; z: number; yaw: number } {
  const p = stopLocalToWorld(MLD_STOP.land.x, MLD_STOP.land.z)
  const ahead = stopLocalToWorld(MLD_STOP.land.x + 1.2, MLD_STOP.land.z - 3)
  return { x: p.x, z: p.z, yaw: yawFacing(ahead.x - p.x, ahead.z - p.z) }
}

/** 局部 (lx, lz) → 世界（以 (ox, oz) 为原点、rotation.y = yaw）。 */
export function localToWorld(ox: number, oz: number, yaw: number, lx: number, lz: number): MldXZ {
  const c = Math.cos(yaw)
  const s = Math.sin(yaw)
  return { x: ox + lx * c + lz * s, z: oz - lx * s + lz * c }
}

// ── 园区（独立场景，地图外） ──────────────────────────────────────────────

/**
 * 园区地面的世界高度。与主城铺装同一量级（look.heightFogBase = 150），
 * 共享的高度雾公式在园区里读出与桂林市区一致的空气感，而不是整片泡在谷底浓雾里。
 */
export const MLD_PARK_Y = 152

/** 7 大实景片区 + 正门广场 / 停车场 + 跨水桥梁。 */
export type MldZoneId = 'gate' | 'china' | 'west' | 'dream' | 'pirate' | 'pacific' | 'europe' | 'mantuoluo' | 'bridge'

export const MLD_ZONE_LABEL: Record<MldZoneId, { name: string; en: string }> = {
  gate: { name: '正门广场 · 停车场', en: 'Main Gate & Parking' },
  china: { name: '欢乐中国城', en: 'Joy China Town' },
  west: { name: '美国西部区', en: 'American Wild West' },
  dream: { name: '梦幻世界区', en: 'Dream World' },
  pirate: { name: '海盗村', en: 'Pirate Village' },
  pacific: { name: '南太平洋区', en: 'South Pacific' },
  europe: { name: '欧洲区', en: 'European Town' },
  mantuoluo: { name: '曼佗罗园', en: 'Mantuoluo Garden' },
  bridge: { name: '跨水桥梁', en: 'Lake Bridges' },
}

/** 7 大实景片区（不含正门广场与桥梁）。 */
export const MLD_REAL_ZONES: readonly MldZoneId[] = ['china', 'west', 'dream', 'pirate', 'pacific', 'europe', 'mantuoluo']

// ── 园区锚点（测绘字面量经 plan.ts 映射） ──────────────────────────────────

const HALF_PI = Math.PI / 2

/** 正门 A 票口：门楼朝东（局部 +z → 世界 +x，面向停车场），局部 +x → 世界 −z（北）。门区钉死 u ≡ 0。 */
const GATE = { x: PLAN.entrance.x, z: 254.7, yaw: HALF_PI } as const
const [CHINA_GATE_X, CHINA_GATE_Z] = P(134, 176)
/** 歡樂中國城三拱城门楼：朝西（局部 +z → 世界 −x），骑在中国城主轴园路上。 */
const CHINA_GATE = { x: CHINA_GATE_X, z: CHINA_GATE_Z, yaw: Pyaw(134, 176, -HALF_PI) } as const
/** 门区钉死带内的站簇不走位移场：规划开启时取 PLAN_STOP_OVERRIDES 整体西移落点，关闭时测绘原值。 */
const stopAt = (o: { readonly from: XZ; readonly to: XZ }): XZ => (PLAN_ENABLED ? o.to : o.from)
const [RETURN_BUS_X, RETURN_BUS_Z] = stopAt(PLAN_STOP_OVERRIDES.returnBus)
/** 返程大巴：停车场西南落客港湾，车头朝西，右侧车门朝北边候车亭。 */
const RETURN_BUS = { x: RETURN_BUS_X, z: RETURN_BUS_Z, yaw: HALF_PI } as const
const [RETURN_SHELTER_X, RETURN_SHELTER_Z] = stopAt(PLAN_STOP_OVERRIDES.returnShelter)
const RETURN_SHELTER = { x: RETURN_SHELTER_X, z: RETURN_SHELTER_Z } as const
const [ARRIVAL_X, ARRIVAL_Z] = stopAt(PLAN_STOP_OVERRIDES.arrival)
/** 站簇整体平移量（落客港湾黄线 / 站簇 cluster 跟随）。 */
export const MLD_STOP_SHIFT: MldXZ = { x: ARRIVAL_X - 179.5, z: ARRIVAL_Z - 249.2 }
const [MASCOT_ROCK_X, MASCOT_ROCK_Z] = P(124, 254.7)
const [, CHINA_WALL_NORTH_Z] = P(134, 160)
const [, CHINA_WALL_SOUTH_Z] = P(134, 222.5)

/** 返程站牌柱相对候车亭中心的 x 偏移（亭子东侧、车尾之外）。 */
export const MLD_RETURN_PYLON_DX = 6.3

export const MLD_PARK = {
  /** 下车点：落客港湾西头，面朝西边正门 A 票口。 */
  arrival: { x: ARRIVAL_X, z: ARRIVAL_Z, yaw: yawFacing(GATE.x - ARRIVAL_X, GATE.z - ARRIVAL_Z) },
  returnBus: RETURN_BUS,
  returnShelter: RETURN_SHELTER,
  gate: GATE,
  /** 正门局部：6 根朱红圆柱（前后两排）、闸机行（局部 z = 0）、售票亭、八角阁楼。 */
  gateColumnsX: [-15, -9, -3, 3, 9, 15] as readonly number[],
  gateColumnRowZ: 3.5,
  gateLaneHalf: 2.4,
  gateTowerX: 20.5,
  gateTowerR: 5.6,
  /** 正门前红褐假山台（3 只皮索吉祥物 + AAAAA 云牌）。 */
  mascotRock: { x: MASCOT_ROCK_X, z: MASCOT_ROCK_Z, r: 4.2 },
  chinaGate: CHINA_GATE,
  /** 中国城城门：中拱半宽、侧拱区间、两端敌台。 */
  chinaArchHalf: 2.2,
  chinaSideArch: [4.2, 7.2] as readonly [number, number],
  chinaTowerHalf: [7.2, 11] as readonly [number, number],
  /** 中国城西城墙（北到湖岸、南接围墙）。 */
  chinaWallX: CHINA_GATE.x,
  chinaWallNorthZ: CHINA_WALL_NORTH_Z,
  chinaWallSouthZ: CHINA_WALL_SOUTH_Z,
  /** 园区围墙（中国城南仿古城墙沿停车场共边）。 */
  fenceNorth: [[GATE.x, GATE.z - 20.5 - 5.6], P(138.7, 221.5)] as readonly XZ[],
  cityWall: Pline([[138.7, 221.5], [146.2, 215.1], [278.2, 202.4], [292.8, 190.8]]) as readonly XZ[],
  fenceSouth: [[GATE.x, GATE.z + 20.5 + 5.6], P(106.8, 320.6)] as readonly XZ[],
} as const

// ── 桥面 / 栈桥 / 浮桥（可走高架面） ─────────────────────────────────────

export interface MldLineDeck {
  readonly kind: 'line'
  readonly id: string
  readonly group: string
  readonly name: string
  /** 桥轴折线（世界 XZ）。 */
  readonly axis: readonly XZ[]
  readonly length: number
  /** 可走半宽（栏杆 / 美人靠内侧）。 */
  readonly halfWidth: number
  /** 视觉桥面半宽（含栏杆）。 */
  readonly outerHalf: number
  readonly deckY: number
  /** 两端引桥 / 石阶长度（从桥头地面线性升到桥面）。 */
  readonly rampStart: number
  readonly rampEnd: number
  /** 两端桥头是否接地（接地端有 padR 半径的桥头小广场，免岸线留白）。 */
  readonly padStart: boolean
  readonly padEnd: boolean
  /** 是否计入「跨水桥梁」片区。 */
  readonly bridge: boolean
  readonly survey?: SurveyBridgeId
}

export interface MldRectDeck {
  readonly kind: 'rect'
  readonly id: string
  readonly group: string
  readonly name: string
  readonly x: number
  readonly z: number
  readonly hw: number
  readonly hd: number
  readonly rot: number
  readonly deckY: number
  /**
   * 排队迷宫可铺在这块平台上（栏杆 / 立柱 / 牌坊落在台面高）。只给四面临水、不接地的整块平台开；
   * 真桥、栈道、浮桥一律不铺。
   */
  readonly queue?: boolean
}

export type MldDeck = MldLineDeck | MldRectDeck

/** 桥头小广场半径 = 可走半宽 + 该值。 */
export const MLD_PAD_EXTRA = 2.2

function lineDeck(o: Omit<MldLineDeck, 'kind' | 'length'>): MldLineDeck {
  return { kind: 'line', length: polylineLength(o.axis), ...o }
}

type PlanBridgeWithAxis = PlanBridge & { readonly axis?: readonly XZ[] }

/**
 * 测绘 3 点折线桥（emeraldBay / canyonRafting）的中间折点（与 survey.ts 同源）。
 * plan.ts 的 PlanBridge 当前仅暴露首尾 a/b；若后续补充可选 axis 则优先读 pb.axis；
 * 恒等模式保留中折点以维持 MLD_DECKS / PathGraph / MLD_SHOTS 逐位一致，规划模式取 [pb.a, pb.b]。
 */
const SURVEY_BRIDGE_MID: Readonly<Partial<Record<SurveyBridgeId, XZ>>> = {
  emeraldBay: [(110.6722411 - 110.6711215) * 100468, -(25.5843523 - 25.5857742) * 110782],
  canyonRafting: [(110.6741171 - 110.6711215) * 100468, -(25.5854789 - 25.5857742) * 110782],
}

function surveyDeck(id: SurveyBridgeId, name: string, o: { halfWidth: number; outerHalf: number; deckY: number; ramp: number }): MldLineDeck {
  const pb = PLAN_BRIDGES.find(b => b.id === id) as PlanBridgeWithAxis | undefined
  if (!pb) throw new Error(`Missing PLAN_BRIDGES entry: ${id}`)
  const mid = !PLAN_ENABLED ? SURVEY_BRIDGE_MID[id] : undefined
  const axis: readonly XZ[] = pb.axis && pb.axis.length >= 2 ? pb.axis : mid ? [pb.a, mid, pb.b] : [pb.a, pb.b]
  const deckY = pb.deckY ?? o.deckY
  const ramp = pb.ramp ?? o.ramp
  return lineDeck({
    id, group: id, name, survey: id, axis, bridge: true,
    halfWidth: o.halfWidth, outerHalf: o.outerHalf, deckY, rampStart: ramp, rampEnd: ramp, padStart: true, padEnd: true,
  })
}

/** 测绘系翡翠湾西半岛南岸近似线（恒等模式原公式）。 */
const surveyPontoonShore = (x: number): number => 123.5 + 0.241 * (x + 0.7)

/** 规划系西半岛南岸线：取 PLAN.westIsland 在 X = x 处的最南交点，越界时退回 P 映射岸线弦。 */
function planPontoonShore(x: number): number {
  const ring = PLAN.westIsland
  let maxZ = -Infinity
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const ax = ring[j][0]
    const az = ring[j][1]
    const bx = ring[i][0]
    const bz = ring[i][1]
    if ((ax <= x && bx >= x) || (bx <= x && ax >= x)) {
      const dx = bx - ax
      if (Math.abs(dx) < 1e-9) {
        const z = Math.max(az, bz)
        if (z > maxZ) maxZ = z
      } else {
        const t = (x - ax) / dx
        if (t >= 0 && t <= 1) {
          const z = az + (bz - az) * t
          if (z > maxZ) maxZ = z
        }
      }
    }
  }
  if (Number.isFinite(maxZ)) return maxZ
  const s0 = P(2, surveyPontoonShore(2))
  const s1 = P(40, surveyPontoonShore(40))
  const dx = s1[0] - s0[0]
  if (Math.abs(dx) < 1e-9) return s0[1]
  return s0[1] + ((x - s0[0]) / dx) * (s1[1] - s0[1])
}

/** 翡翠湾 4 条白色游船浮桥：西半岛南岸（恒等时 z = 123.5 + 0.241(x + 0.7)）向南伸入翡翠湾。 */
const PONTOON_X: readonly number[] = [9, 17, 25, 33]
export const MLD_PONTOON_SHORE = (x: number): number => (PLAN_ENABLED ? planPontoonShore(x) : surveyPontoonShore(x))

/**
 * 海盗船白拱平台：船架占北半边（原 25.2 × 15.2 m 船位，中心与 MLD_SITES.pirateShip 重合），
 * 向南（平台局部 +z，北湾开阔水面）加宽 PIRATE_PLAT_QUEUE_M 作候船区，海盗船排队迷宫铺在台面上。
 */
const PIRATE_PLAT_HD = 7.6
const PIRATE_PLAT_QUEUE_M = 11
const PIRATE_PLAT_ROT = Pyaw(88, -90, 0)
const [PIRATE_PLAT_X, PIRATE_PLAT_Z] = (() => {
  const [x, z] = P(88, -90)
  const h = PIRATE_PLAT_QUEUE_M / 2
  // 局部 +z 在世界里是 (sin rot, cos rot)（与 collision.deckAt 同号）
  return [x + Math.sin(PIRATE_PLAT_ROT) * h, z + Math.cos(PIRATE_PLAT_ROT) * h]
})()

/** 游湖码头旧址（测绘系北湾湖心，R1b-6b 前）：只在 PLAN_ENABLED = false 时沿用；plan/anchors 的 cruisePier 锚点照旧，不牵动形变场。 */
const CRUISE_PIER_SURVEY = { x: 4, z: -361, hw: 9, hd: 2, rot: 0 }
/** R1b-6b 游湖码头栈台面高（水面 −0.75 上 0.95 m 干舷，与岸地面 ≈ 0 只差一小步）。 */
export const MLD_CRUISE_DECK_Y = 0.2

// ── R1b-6c 游湖码头靠岸（@frame plan） ──────────────────────────────────────
// 旧码头落在北湾湖心（离最近可走岸 59 m，跳板陆端伸进水里，人上不去）。现搬到曼佗罗东岸：
// 栈台顺岸线贴岸（official_mandala_01：黄瓦画舫贴岸靠泊、石柱木栏），陆侧一条跳板搭上岸，画舫泊在湖侧。
// 规划系直接给值、按 PLAN 园区陆环（= collision.inParkRings，内湖 / 漂流河道按水算）现场找岸线，不改 anchors / field。

/** 宿主实测曼佗罗东岸可走点（规划系，11-30）：岸线搜索种子。 */
const CRUISE_SHORE_SEED: XZ = [-50.1, -185.8]
/** 栈台半长（顺岸，放大后的画舫 ≈ 23 m 整条靠得下）/ 半宽（离岸）。 */
const CRUISE_HW = 11.5
const CRUISE_HD = 2
/** 栈台内沿离岸线最少（米）：跳板跨这段水面。 */
const CRUISE_GAP_MIN = 2.0
/** 跳板伸进岸内（米，上限）：陆端在 SHORE_CLEAR + 人半径（1.25 m）之外，末 2.5 m 顺坡落地（collision.deckFloor 引桥段）。 */
const CRUISE_INLAND_MAX = 4.5
/** 画舫放大倍数（原型船长 13 m → 夸张 1.6 倍 ≈ 21 m，近看像实拍那条大画舫）。 */
export const MLD_CRUISE_BOAT_SCALE = 1.6
/** 画舫半长 / 半宽（放大后，含船头卷涡 / 船尾上翘与舷边护木）；bridges.huafang 体量不超出。 */
const BOAT_HALF_LEN = 7.25 * MLD_CRUISE_BOAT_SCALE
const BOAT_HALF_BEAM = 1.9 * MLD_CRUISE_BOAT_SCALE
/** 船舷离栈台湖侧沿的系泊间隙（米）。 */
const BOAT_FENDER = 0.35
/** 船心沿栈台北移（米）。 */
const BOAT_SHIFT = 3

let cruiseRings: readonly (readonly XZ[])[] | null = null
/** 园区陆地（与 terrain.surfaceAt 同序：漂流河道 / 月老内湖圆盘先判水，再看 4 块园区陆环）。 */
function cruiseLand(x: number, z: number): boolean {
  if (insideRing(PLAN.raftingChannel, x, z)) return false
  const yl = PLAN_TERRAIN.yuelao
  if (Math.hypot(x - yl.x, z - yl.z) < yl.pondR + 1) return false
  cruiseRings ??= [PLAN.eastMainland, PLAN.westIsland, PLAN.parkingLot, PLAN.mantuoluoWalk]
  for (const r of cruiseRings) if (insideRing(r, x, z)) return true
  return false
}

/** 自 p0 沿单位向量 d 走（0.2 m 步），返回第一段陆地的出水里程（最后一个陆地点再加半步 = 岸线）；p0 不在陆上先往前找陆。 */
function shoreAlong(p0: XZ, d: XZ, maxM = 40): number | null {
  const land = (s: number) => cruiseLand(p0[0] + d[0] * s, p0[1] + d[1] * s)
  let s = 0
  while (s < maxM && !land(s)) s += 0.2
  if (!land(s)) return null
  while (s < maxM) {
    if (!land(s + 0.2)) return s + 0.1
    s += 0.2
  }
  return null
}

interface CruisePlan {
  readonly x: number
  readonly z: number
  readonly rot: number
  readonly gap: number
  readonly inland: number
}

/**
 * 码头选址：种子点向东（湖面）找岸线 S；南北 ±7 m 两处岸点定岸线切向 t（指北）、湖向法线 n；
 * 顺岸 ±(hw + 1) 逐米量岸线外凸，栈台内沿离最凸处 ≥ 0.8 m；跳板陆端 = S 沿 −n 进岸 inland（≤ 4.5 m、≤ 陆宽一半）。
 */
function planCruisePier(): CruisePlan | null {
  const [sx, sz] = CRUISE_SHORE_SEED
  const east: XZ = [1, 0]
  const s0 = shoreAlong([sx, sz], east)
  const sN = shoreAlong([sx, sz - 7], east)
  const sS = shoreAlong([sx, sz + 7], east)
  if (s0 === null || sN === null || sS === null) return null
  const S: XZ = [sx + s0, sz]
  let tx = sN - sS
  let tz = -14
  const L = Math.hypot(tx, tz)
  tx /= L
  tz /= L
  let nx = -tz
  let nz = tx
  if (nx < 0) {
    nx = -nx
    nz = -nz
  }
  // 顺岸逐米量岸线外凸（相对切线，朝湖为正）：栈台段要求内沿离岸 ≥ 0.8 m；画舫北伸出栈台那段要求船舷离岸 ≥ 0.8 m
  const bulgeAt = (u: number): number => {
    const p: XZ = [S[0] + tx * u - nx * 8, S[1] + tz * u - nz * 8]
    const d = shoreAlong(p, [nx, nz], 30)
    return d === null ? 0 : d - 8
  }
  let bulgePier = 0
  for (let u = -(CRUISE_HW + 1); u <= CRUISE_HW + 1; u += 1) bulgePier = Math.max(bulgePier, bulgeAt(u))
  let bulgeBoat = 0
  for (let u = CRUISE_HW + 1; u <= BOAT_SHIFT + BOAT_HALF_LEN + 1; u += 1) bulgeBoat = Math.max(bulgeBoat, bulgeAt(u))
  const gap = Math.max(CRUISE_GAP_MIN, bulgePier + 0.8, bulgeBoat + 0.8 - 2 * CRUISE_HD - BOAT_FENDER)
  // 岸内陆宽：自岸线往里走到第一处非陆地（窄岸条上跳板不伸过头）
  let width = 0
  while (width < 12 && cruiseLand(S[0] - nx * (width + 0.4), S[1] - nz * (width + 0.4))) width += 0.4
  const inland = Math.max(2.5, Math.min(CRUISE_INLAND_MAX, width / 2))
  const off = gap + CRUISE_HD
  return { x: S[0] + nx * off, z: S[1] + nz * off, rot: Math.atan2(nx, nz), gap, inland }
}

const CRUISE_PLAN: CruisePlan | null = PLAN_ENABLED ? planCruisePier() : null
const [CRUISE_X, CRUISE_Z] = CRUISE_PLAN ? [CRUISE_PLAN.x, CRUISE_PLAN.z] : P(CRUISE_PIER_SURVEY.x, CRUISE_PIER_SURVEY.z)
/** 码头 rotation.y：局部 +x 顺岸（指北）、+z 朝湖（画舫一侧），−z 朝岸（跳板一侧）。 */
const CRUISE_ROT = CRUISE_PLAN ? CRUISE_PLAN.rot : Pyaw(CRUISE_PIER_SURVEY.x, CRUISE_PIER_SURVEY.z, CRUISE_PIER_SURVEY.rot)
const CRUISE_HW_EFF = CRUISE_PLAN ? CRUISE_HW : CRUISE_PIER_SURVEY.hw
/** 码头局部 (lx, lz) → 世界（rotation.y = CRUISE_ROT，与 collision.deckAt 互逆）。 */
function cruiseLocal(lx: number, lz: number): XZ {
  const c = Math.cos(CRUISE_ROT)
  const s = Math.sin(CRUISE_ROT)
  return [CRUISE_X + lx * c + lz * s, CRUISE_Z - lx * s + lz * c]
}
/** 跳板：陆侧 side = −1（局部 −z）；reach = 自码头内沿起算到陆端（跨水 gap + 进岸 inland）。 */
const CRUISE_GW = CRUISE_PLAN ? { side: -1, reach: CRUISE_PLAN.gap + CRUISE_PLAN.inland } : { side: 1, reach: 6 }
/**
 * 码头跳板（构建 / 排队 / 园路接线同源）：陆侧 side（局部 ±z）、自码头边起算长度 reach、画面半宽 hw；
 * land = 陆端（世界，园路图从这里接 #19 湖岸路），root = 码头内沿中点。
 */
export const MLD_CRUISE_GANGWAY = {
  side: CRUISE_GW.side,
  reach: CRUISE_GW.reach,
  hw: 1.6,
  land: cruiseLocal(0, CRUISE_GW.side * (CRUISE_HD + CRUISE_GW.reach)),
  root: cruiseLocal(0, CRUISE_GW.side * CRUISE_HD),
} as const
/** 跳板可走半宽（白石望柱栏内侧）。 */
const CRUISE_GW_WALK = 1.45
/**
 * 黄瓦画舫泊位（@frame plan）：栈台湖侧（局部 +z）贴靠，船长顺栈台、船心北移 BOAT_SHIFT（栈台南段湖面敞开，
 * 站栈台南头往东南望得见对岸欧洲岛 / 海盗船）；yaw = 船体 rotation.y（船体局部 +z = 船头 → 栈台局部 −x：船头朝南，
 * 对着机位 28、也是出湖航向）。
 * hw / hd = 世界包围盒半长 / 半宽（船体局部 z / x），测试与机位吊臂避让同源；pierLx / pierLz = 船心在栈台局部系。
 */
export const MLD_CRUISE_BOAT = (() => {
  const lz = CRUISE_HD + BOAT_FENDER + BOAT_HALF_BEAM
  const [x, z] = cruiseLocal(BOAT_SHIFT, lz)
  return {
    x, z, yaw: CRUISE_ROT - Math.PI / 2, scale: MLD_CRUISE_BOAT_SCALE,
    hw: BOAT_HALF_LEN, hd: BOAT_HALF_BEAM, pierLx: BOAT_SHIFT, pierLz: lz,
  } as const
})()
/** 渡船出湖航点（栈台南端外 4 m、离栈台湖侧 12 m 的开阔水面），paths.ts 渡船航线经此转向对岸。 */
export const MLD_CRUISE_FERRY_OUT: XZ = cruiseLocal(-(CRUISE_HW_EFF + 4), CRUISE_HD + 12)
/** 世界点 → 码头局部（cruiseLocal 逆变换）。 */
export function mldCruiseToLocal(x: number, z: number): XZ {
  const c = Math.cos(CRUISE_ROT)
  const s = Math.sin(CRUISE_ROT)
  const dx = x - CRUISE_X
  const dz = z - CRUISE_Z
  return [dx * c - dz * s, dx * s + dz * c]
}

const [laserPoolX, laserPoolZ] = P(126, 46)

export const MLD_DECKS: readonly MldDeck[] = [
  // 风雨侗桥：桥面 +7.6（水面 −0.75 → 7.5 m 通航净高），两端石阶引桥。
  surveyDeck('windRainDong', '风雨侗桥', { halfWidth: 2.0, outerHalf: 3.2, deckY: 7.6, ramp: 14 }),
  surveyDeck('nineArch', '九孔桥', { halfWidth: 1.9, outerHalf: 2.6, deckY: 3.0, ramp: 7 }),
  surveyDeck('rainbow', '彩虹桥', { halfWidth: 2.0, outerHalf: 2.6, deckY: 1.9, ramp: 12 }),
  surveyDeck('emeraldBay', '翡翠湾桥', { halfWidth: 2.0, outerHalf: 2.5, deckY: 1.6, ramp: 6 }),
  surveyDeck('canyonRafting', '峡谷桥', { halfWidth: 1.7, outerHalf: 2.3, deckY: 1.4, ramp: 5 }),
  ...PONTOON_X.map((x, i) => {
    const [px, pz] = P(x, surveyPontoonShore(x))
    const shoreZ = MLD_PONTOON_SHORE(px)
    const tip = P(x, surveyPontoonShore(x) + 19)
    const end: XZ = PLAN_ENABLED ? [tip[0], shoreZ + (tip[1] - pz)] : [px, shoreZ + 19]
    return lineDeck({
      // 陆端伸进岸内 3 m（过 SHORE_CLEAR），陆上段贴地，rampStart 内余下 ~2 m 在水面上下到浮箱（collision.deckFloor 下沉引桥）
      id: `pontoon-${i + 1}`, group: `pontoon-${i + 1}`, name: '翡翠湾游船浮桥',
      axis: [[px, shoreZ - 3], end],
      halfWidth: 1.15, outerHalf: 1.5, deckY: -0.45, rampStart: 5.6, rampEnd: 0, padStart: true, padEnd: false, bridge: false,
    })
  }),
  // 海盗船：6 孔白拱基座平台（北湾水上）+ 西半岛东北角栈道。
  lineDeck({
    id: 'pirate-boardwalk', group: 'pirate', name: '海盗村栈道',
    axis: Pline([[55, -84], [77, -88]]), halfWidth: 1.6, outerHalf: 2.0, deckY: 1.2, rampStart: 5, rampEnd: 0, padStart: true, padEnd: false, bridge: false,
  }),
  {
    kind: 'rect', id: 'pirate-platform', group: 'pirate', name: '海盗船白拱平台',
    x: PIRATE_PLAT_X, z: PIRATE_PLAT_Z, hw: 12.6, hd: PIRATE_PLAT_HD + PIRATE_PLAT_QUEUE_M / 2, rot: PIRATE_PLAT_ROT, deckY: 1.2, queue: true,
  },
  // R1b-6b 游湖码头：渡船航线两端落点可走（矩形栈台不注入园路图，ferry 边仍按设计跨水）。
  { kind: 'rect', id: 'cruise-pier', group: 'mantuoluo', name: '游湖码头', x: CRUISE_X, z: CRUISE_Z, hw: CRUISE_HW_EFF, hd: CRUISE_HD + 0.2, rot: CRUISE_ROT, deckY: MLD_CRUISE_DECK_Y },
  // R1b-6c 跳板改线形栈道：栈台中心 → 岸内陆端（末 2.5 m 顺坡落地 + 桥头小广场免岸线余量）；
  // 线形非桥栈道由 paths.ts 自动注入 boardwalk 边，码头不再是园路图孤点。
  lineDeck({
    id: 'cruise-gangway', group: 'mantuoluo', name: '游湖码头跳板',
    axis: [[CRUISE_X, CRUISE_Z], MLD_CRUISE_GANGWAY.land],
    halfWidth: CRUISE_GW_WALK, outerHalf: MLD_CRUISE_GANGWAY.hw + 0.1, deckY: MLD_CRUISE_DECK_Y,
    rampStart: 0, rampEnd: 2.5, padStart: false, padEnd: true, bridge: false,
  }),
  { kind: 'rect', id: 'laser-dock', group: 'pacific', name: '镭射战船西岸候船木台',
    x: laserPoolX - 16.43, z: laserPoolZ + 18.6, hw: 4, hd: 12.5, rot: -0.21, deckY: 0.15, queue: true },
]

export function deckById(id: string): MldDeck | undefined {
  return MLD_DECKS.find(d => d.id === id)
}

/** 桥轴上距起点 s 米处的点与切向。 */
export function axisPoint(deck: MldLineDeck, s: number): { x: number; z: number; dx: number; dz: number } {
  const a = deck.axis
  let left = Math.max(0, Math.min(deck.length, s))
  for (let i = 1; i < a.length; i++) {
    const sx = a[i][0] - a[i - 1][0]
    const sz = a[i][1] - a[i - 1][1]
    const len = Math.hypot(sx, sz)
    if (left <= len || i === a.length - 1) {
      const t = len > 0 ? Math.min(1, left / len) : 0
      return { x: a[i - 1][0] + sx * t, z: a[i - 1][1] + sz * t, dx: sx / len, dz: sz / len }
    }
    left -= len
  }
  return { x: a[0][0], z: a[0][1], dx: 1, dz: 0 }
}

// ── 建筑占地（构建与碰撞共用） ─────────────────────────────────────────────

export interface MldSite {
  readonly x: number
  readonly z: number
  /** 盒：局部半宽 / 半深；圆：r。 */
  readonly hw?: number
  readonly hd?: number
  readonly r?: number
  /** rotation.y（局部 +z = 正面）。 */
  readonly rot?: number
}

type MappedSite<T extends MldSite> = {
  readonly [K in keyof T]: K extends 'x' | 'z' | 'rot' ? number : T[K]
}

/** 测绘系站点统一过 P() / Pyaw()，尺寸 hw / hd / r 原样保留。 */
function site<T extends MldSite>(s: T): MappedSite<T> {
  const [x, z] = P(s.x, s.z)
  if (s.rot !== undefined) {
    return { ...s, x, z, rot: Pyaw(s.x, s.z, s.rot) } as unknown as MappedSite<T>
  }
  return { ...s, x, z } as unknown as MappedSite<T>
}

const roadDir = (a: XZ, b: XZ) => Math.atan2(-(b[1] - a[1]), b[0] - a[0])

/** 各片区地标占地（原型体量），字面量取高德 / OSM POI 测绘系并经 site() 映入规划系。 */
export const MLD_SITES = {
  // 欢乐中国城
  // IDOK-644 设备做大（rides-v2 报告推荐占地，按园路 / 水岸 / 机位净空收）：影院台基 20×20；木马 Ø20 平台（离 #150 广场弦 ≥0.7 m 西移）；
  // 秋千 Ø20.6 围栏圈（原址南临水北压路 → 东移到广场西坡空地）；极限旋转 U 轨 40×11（沿 #154 后退离路）。
  shenma: site({ x: 152, z: 201.5, hw: 10, hd: 10, rot: Math.PI }),
  carousel: site({ x: 211.4, z: 75.3, r: 10 }),
  folkPlaza: site({ x: 214.9, z: 79.8, r: 22 }),
  swing: site({ x: 190.2, z: 111.3, r: 10.3 }),
  extremeSpin: site({ x: 234.6, z: 152.6, hw: 20, hd: 5.5, rot: roadDir([217.7, 152.9], [232.8, 130.2]) }),
  // 美国西部
  raftStation: site({ x: 280, z: -6, hw: 7, hd: 4.5, rot: 0 }),
  magicCastle: site({ x: 258, z: 33, r: 11 }),
  canyonCave: site({ x: 324, z: 16, r: 6 }),
  hongtianlei: site({ x: 239.7, z: -100.3, r: 4.5 }),
  // IDOK-644：暗乘馆 26 × 12（报告 26 × 20 主馆；前有支路、后有轰天雷支路 → 向西加宽，中心西移 4 m，入口支路端随中心）
  magicalJourney: site({ x: 266, z: -88, hw: 13, hd: 6, rot: Math.PI / 2 }),
  // 梦幻世界
  flyingTower: site({ x: 136, z: -112, r: 5.4 }),
  dreamCastle: site({ x: 266, z: -156, hw: 9.5, hd: 6.2, rot: 0 }),
  screamSwing: site({ x: 232, z: -152, r: 6 }),
  pixelsStation: site({ x: 200, z: -167, hw: 7, hd: 3, rot: 0 }),
  waterWorld: site({ x: 339, z: -140, hw: 10.5, hd: 12, rot: 0 }),
  magicFactory: site({ x: 300, z: -150, hw: 8, hd: 6, rot: 0 }),
  joyTheatre: site({ x: 155, z: -196, hw: 10, hd: 7, rot: 0 }),
  // 海盗村
  pirateShip: site({ x: 88, z: -90, hw: 9.5, hd: 3.2, rot: 0 }),
  pirateCastle: site({ x: 30, z: -68, hw: 7, hd: 6, rot: 0 }),
  skullRock: site({ x: 44, z: -58, r: 6 }),
  stormWaves: site({ x: 36, z: -91, r: 5.5 }),
  harborRestaurant: site({ x: 16, z: -74, hw: 5, hd: 4, rot: 0 }),
  // 南太平洋
  bungee: site({ x: 86.34, z: -14.68, r: 6.5 }),
  surfRock: site({ x: 131, z: -68, r: 5.5 }),
  surfStation: site({ x: 134, z: -49, hw: 4, hd: 6, rot: 0 }),
  surfPool: site({ x: 112, z: -66, r: 9 }),
  coasterStation: site({ x: 182, z: 59.2, hw: 12.5, hd: 5, rot: 0 }),
  laserPool: site({ x: 126, z: 46, r: 13 }),
  islandHall: site({ x: 84, z: 30, hw: 8, hd: 6, rot: -Math.PI / 2 }),
  // 欧洲区
  yellowTower: site({ x: -20, z: -133, r: 4.2 }),
  pinkHouse: site({ x: -9.5, z: -137, hw: 4.5, hd: 3.5, rot: Math.PI }),
  blueCastle: site({ x: -0.5, z: -138, hw: 3.8, hd: 3.8, rot: Math.PI }),
  marcoPlaza: site({ x: -12, z: -120, r: 14 }),
  kart: site({ x: -6, z: -56, hw: 26, hd: 10, rot: 0 }),
  // 曼佗罗园
  yuelao: site({ x: -124.3, z: -313.1, hw: 4.2, hd: 3.2, rot: 0 }),
  fumanyuntian: site({ x: -194.6, z: -212.5, hw: 5, hd: 5, rot: -Math.PI / 4 }),
  // R1b-6c：游湖码头已在规划系现场选址（曼佗罗东岸贴岸），不再过 P()；rot 局部 +z 朝湖（画舫侧）。
  cruisePier: { x: CRUISE_X, z: CRUISE_Z, hw: CRUISE_HW_EFF, hd: CRUISE_HD, rot: CRUISE_ROT },
} as const satisfies Record<string, MldSite>

/** 雅趣精舍街（中国城主轴两侧，白墙橘红褐瓦）。 */
export const MLD_CHINA_SHOPS: readonly MldSite[] = [
  site({ x: 166, z: 187.6, hw: 4.2, hd: 3.4, rot: 0 }),
  site({ x: 178, z: 186.6, hw: 4.2, hd: 3.4, rot: 0 }),
  site({ x: 190, z: 183.8, hw: 4.2, hd: 3.4, rot: 0.2 }),
  site({ x: 202, z: 181, hw: 4.2, hd: 3.4, rot: 0.2 }),
  site({ x: 180, z: 167, hw: 4, hd: 2.8, rot: Math.PI }),
  site({ x: 191, z: 163, hw: 4, hd: 2.8, rot: Math.PI }),
]

/** 1849 西部木屋街（园路 x ≈ 258 两侧）。 */
export const MLD_WEST_STREET: readonly MldSite[] = [
  site({ x: 247, z: 68, hw: 3.5, hd: 4, rot: -HALF_PI }),
  site({ x: 247, z: 76.5, hw: 3.5, hd: 4, rot: -HALF_PI }),
  site({ x: 247, z: 85, hw: 3.5, hd: 4, rot: -HALF_PI }),
  site({ x: 270, z: 72, hw: 3.5, hd: 4, rot: HALF_PI }),
  site({ x: 270, z: 80.5, hw: 3.5, hd: 4, rot: HALF_PI }),
]

// ── 碰撞体 ───────────────────────────────────────────────────────────────

export interface MldCircleObstacle {
  readonly kind: 'circle'
  readonly x: number
  readonly z: number
  readonly r: number
  readonly label: string
}

export interface MldBoxObstacle {
  readonly kind: 'box'
  readonly x: number
  readonly z: number
  /** 局部半宽（x）与半深（z）。 */
  readonly hw: number
  readonly hd: number
  /** rotation.y。 */
  readonly rot: number
  readonly label: string
}

export type MldObstacle = MldCircleObstacle | MldBoxObstacle

const circle = (x: number, z: number, r: number, label: string): MldCircleObstacle => ({ kind: 'circle', x, z, r, label })
const box = (x: number, z: number, hw: number, hd: number, rot: number, label: string): MldBoxObstacle => ({
  kind: 'box', x, z, hw, hd, rot, label,
})

/** 两点之间的墙 / 围栏（厚 2·hd）。 */
export function wallBox(a: XZ, b: XZ, hd: number, label: string): MldBoxObstacle {
  const dx = b[0] - a[0]
  const dz = b[1] - a[1]
  return box((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, Math.hypot(dx, dz) / 2, hd, Math.atan2(-dz, dx), label)
}

/**
 * 中国城西城墙南端 z（R1b-5 宿主问题：原止于 P(134, 222.5)，与园区北围墙之间留 ≈ 1 m 缝、可钻出园）：
 * 补到西城墙线与北围墙中心线相交处（城墙碰撞体与围墙碰撞体重叠，缝合）；不比原值短。
 */
export function chinaWallSouthEnd(): number {
  const pk = MLD_PARK
  const [a, b] = pk.fenceNorth
  const t = Math.min(1, Math.max(0, (pk.chinaWallX - a[0]) / (b[0] - a[0])))
  return Math.max(pk.chinaWallSouthZ, a[1] + (b[1] - a[1]) * t)
}

function siteObstacle(s: MldSite, label: string): MldObstacle {
  if (s.r !== undefined) return circle(s.x, s.z, s.r, label)
  return box(s.x, s.z, s.hw ?? 1, s.hd ?? 1, s.rot ?? 0, label)
}

/** 不做碰撞的占地（广场 / 水上 / 岩体内 / 平台上另有碰撞的）。 */
const NON_SOLID_SITES = new Set<string>(['folkPlaza', 'marcoPlaza', 'surfPool', 'laserPool', 'magicCastle', 'canyonCave', 'cruisePier', 'kart'])

function obstacles(): MldObstacle[] {
  const pk = MLD_PARK
  const out: MldObstacle[] = []
  // 返程大巴与候车亭（后墙 + 座椅），车门前空地保持通畅。
  out.push(box(pk.returnBus.x, pk.returnBus.z, 1.32, 6.1, pk.returnBus.yaw, 'return-bus'))
  out.push(box(pk.returnShelter.x, pk.returnShelter.z - 1.35, 4.6, 0.22, 0, 'return-shelter-back'))
  out.push(box(pk.returnShelter.x, pk.returnShelter.z - 0.75, 3.2, 0.32, 0, 'return-shelter-bench'))
  out.push(circle(pk.returnShelter.x + MLD_RETURN_PYLON_DX, pk.returnShelter.z + 1.0, 0.45, 'return-pylon'))

  // 正门 A 票口：朱红圆柱、闸机行（中央无障碍通道 |x| < 2.4 留空）、两端售票亭、白墙八角阁楼。
  const g = pk.gate
  const at = (lx: number, lz: number) => localToWorld(g.x, g.z, g.yaw, lx, lz)
  for (const lx of pk.gateColumnsX) {
    for (const lz of [-pk.gateColumnRowZ, pk.gateColumnRowZ]) {
      const p = at(lx, lz)
      out.push(circle(p.x, p.z, 0.55, 'gate-column'))
    }
  }
  for (const side of [-1, 1]) {
    const t = at(side * 5.7, 0)
    out.push(box(t.x, t.z, 3.3, 0.35, g.yaw, 'gate-turnstiles'))
    const o = at(side * 12, 0)
    out.push(box(o.x, o.z, 3.0, 3.2, g.yaw, 'gate-ticket-office'))
    const tw = at(side * pk.gateTowerX, 0)
    out.push(circle(tw.x, tw.z, pk.gateTowerR, 'gate-tower'))
  }
  out.push(circle(pk.mascotRock.x, pk.mascotRock.z, pk.mascotRock.r, 'gate-mascot-rock'))
  out.push(wallBox(pk.fenceNorth[0], pk.fenceNorth[1], 0.3, 'park-fence'))
  out.push(wallBox(pk.fenceSouth[0], pk.fenceSouth[1], 0.3, 'park-fence'))
  for (let i = 1; i < pk.cityWall.length; i++) out.push(wallBox(pk.cityWall[i - 1], pk.cityWall[i], 0.8, 'china-city-wall'))

  // 歡樂中國城三拱城门：拱间墩 + 两端敌台；城墙北到湖岸、南接园区围墙。
  const cg = pk.chinaGate
  const cat = (lx: number) => localToWorld(cg.x, cg.z, cg.yaw, lx, 0)
  for (const side of [-1, 1]) {
    const pier = cat(side * ((pk.chinaArchHalf + pk.chinaSideArch[0]) / 2))
    out.push(box(pier.x, pier.z, (pk.chinaSideArch[0] - pk.chinaArchHalf) / 2, 4, cg.yaw, 'china-gate-pier'))
    const tower = cat(side * ((pk.chinaTowerHalf[0] + pk.chinaTowerHalf[1]) / 2))
    out.push(box(tower.x, tower.z, (pk.chinaTowerHalf[1] - pk.chinaTowerHalf[0]) / 2, 4.5, cg.yaw, 'china-gate-tower'))
  }
  const north = cg.z - pk.chinaTowerHalf[1]
  const south = cg.z + pk.chinaTowerHalf[1]
  out.push(wallBox([pk.chinaWallX, pk.chinaWallNorthZ], [pk.chinaWallX, north], 0.9, 'china-west-wall'))
  out.push(wallBox([pk.chinaWallX, south], [pk.chinaWallX, chinaWallSouthEnd()], 0.9, 'china-west-wall'))

  for (const [id, s] of Object.entries(MLD_SITES)) if (!NON_SOLID_SITES.has(id)) out.push(siteObstacle(s, `site-${id}`))
  for (const s of MLD_CHINA_SHOPS) out.push(siteObstacle(s, 'china-shop'))
  for (const s of MLD_WEST_STREET) out.push(siteObstacle(s, 'west-1849'))

  // D式漂移黑轮胎墙：四边围合，两长边中部留 8 m 进出口。
  const k = MLD_SITES.kart
  const seg = (k.hw * 2 - 8) / 2
  for (const zz of [k.z - k.hd, k.z + k.hd]) {
    out.push(box(k.x - k.hw + seg / 2, zz, seg / 2, 0.4, 0, 'kart-tyres'))
    out.push(box(k.x + k.hw - seg / 2, zz, seg / 2, 0.4, 0, 'kart-tyres'))
  }
  out.push(box(k.x - k.hw, k.z, 0.4, k.hd, 0, 'kart-tyres'))
  out.push(box(k.x + k.hw, k.z, 0.4, k.hd, 0, 'kart-tyres'))
  return out
}

export const MLD_OBSTACLES: readonly MldObstacle[] = obstacles()

/** 返程大巴前门（世界 XZ）：F 交互点。 */
export function returnDoorPoint(): MldXZ {
  const b = MLD_PARK.returnBus
  // 大巴局部：+x = 右侧（车门侧），−z = 车头；门在 (1.9, −5.05)，略向外留出站立位。
  return localToWorld(b.x, b.z, b.yaw, 1.9, -5.05)
}

// ── 第三人称游园 ─────────────────────────────────────────────────────────

export const MLD_PLAYER = {
  radius: 0.35,
  /** 角色身高（相机注视点取胸口偏上）。 */
  height: 1.7,
  eye: 1.62,
  /** 同主城 walkConfig：走 1.65、Shift 跑 9（片段 / 步态层按主城规则切 walk / run / sprint）。 */
  walk: 1.65,
  run: 9,
  // 加减速 / 侧向抓地 / 转身见 park/move-feel.ts（主城 walkConfig 同款线性口径）
  fovDeg: 62,
  pitchMin: -1.15,
  pitchMax: 1.05,
  /** 拖拽 / 指针锁定转头灵敏度（rad/px），同主城 walkConfig.sensitivity / touchSensitivity。 */
  lookRadPerPx: 0.003,
  touchLookRadPerPx: 0.0046,
  returnRadius: 6.5,
  /** 第三人称跟随距离（滚轮 3.2–16 m）、缺省俯仰。 */
  follow: 6.5,
  followMin: 3.2,
  followMax: 16,
  pitchDefault: -0.16,
  /** 相机碰撞球半径（不入墙、不入水）。 */
  camRadius: 0.3,
} as const

/** Phase A 验收机位（只给探针 shot(n) 用，不进玩家 UI）。boom = 相机臂长（可超出滚轮上限）。 */
export interface MldShot {
  readonly name: string
  readonly x: number
  readonly z: number
  readonly yaw: number
  readonly pitch: number
  readonly boom: number
}

function shot(s: MldShot): MldShot {
  const [x, z] = P(s.x, s.z)
  return { ...s, x, z, yaw: Pyaw(s.x, s.z, s.yaw) }
}

function shotOnDeck(id: string, s: number, look: XZ, pitch: number, boom: number, name: string): MldShot {
  const d = deckById(id)
  if (!d || d.kind !== 'line') return { name, x: 0, z: 0, yaw: 0, pitch, boom }
  const p = axisPoint(d, s < 0 ? d.length + s : s)
  const [lx, lz] = P(look[0], look[1])
  return { name, x: p.x, z: p.z, yaw: yawFacing(lx - p.x, lz - p.z), pitch, boom }
}

/** 桥面机位贴栏：角色从桥轴向瞄点一侧横移 lateral 米（≤ 可走半宽 − 0.4），相机随短吊臂留在桥面上空。 */
function shotOnDeckSide(id: string, s: number, look: XZ, lateral: number, pitch: number, boom: number, name: string): MldShot {
  const d = deckById(id)
  if (!d || d.kind !== 'line') return { name, x: 0, z: 0, yaw: 0, pitch, boom }
  const p = axisPoint(d, s < 0 ? d.length + s : s)
  const [lx, lz] = P(look[0], look[1])
  // 桥面法线（左手）；朝瞄点一侧取正
  let nx = p.dz
  let nz = -p.dx
  if (nx * (lx - p.x) + nz * (lz - p.z) < 0) {
    nx = -nx
    nz = -nz
  }
  const off = Math.min(lateral, d.halfWidth - 0.4)
  const x = p.x + nx * off
  const z = p.z + nz * off
  return { name, x, z, yaw: yawFacing(lx - x, lz - z), pitch, boom }
}

/** 规划系两点机位（@frame plan：落位 / 瞄点已在规划系）。 */
function shotPlan(name: string, from: XZ, look: XZ, pitch: number, boom: number): MldShot {
  return { name, x: from[0], z: from[1], yaw: yawFacing(look[0] - from[0], look[1] - from[1]), pitch, boom }
}

/** 规划系手写机位（@frame plan，坐标 / yaw 已在规划系）；PLAN_ENABLED = false 时回落测绘机位经 shot()。 */
function framed(survey: MldShot, plan: MldShot): MldShot {
  return PLAN_ENABLED ? plan : shot(survey)
}

/** 测绘机位 + 测绘瞄点同经 P()，yaw 在规划系按两点重算（@frame survey；恒等模式与旧值逐位一致）。 */
function shotToward(name: string, from: XZ, look: XZ, pitch: number, boom: number): MldShot {
  const [x, z] = P(from[0], from[1])
  const [lx, lz] = P(look[0], look[1])
  return { name, x, z, yaw: yawFacing(lx - x, lz - z), pitch, boom }
}

/** 方位角（度，0 = 北、顺时针）→ 相机 yaw（SCALE-PLAN §3 表直接抄度数）。 */
function bearingYaw(deg: number): number {
  const r = (deg * Math.PI) / 180
  return yawFacing(Math.sin(r), -Math.cos(r))
}

export const MLD_SHOTS: readonly MldShot[] = [
  // @frame plan：R1b-5 落位西移到车头西北 (128, 262)：吊臂相机 (133.5, 269.1) 在返程大巴车头（x ≥ 138.4）以西，
  // 大巴相对相机方位 ≈ 90°（出画）；A 票口柱廊左 35°、吉祥物假山居中偏右、蹦极 / 高空飞翔塔冠右 26°–36°（方位 322°）。
  framed(
    { name: '南落客广场 → A 票口', x: 152, z: 254.7, yaw: HALF_PI, pitch: -0.1, boom: 9 },
    { name: '南落客广场 → A 票口 / 吉祥物假山 / 天际线', x: 128, z: 262, yaw: yawFacing(-0.616, -0.788), pitch: 0.05, boom: 9 },
  ),
  // 视线左转 8°：右缘中国城西墙北端移出画框，过山车 / 蹦极 / 高空飞翔仍在框内（桥面取 PLAN_BRIDGES，瞄点经 P）。
  shotOnDeck('emeraldBay', -5, [95.6, -28.1], 0.02, 7.5, '翡翠湾桥南端 → 双内湾 / 过山车 / 蹦极 / 高空飞翔'),
  // @frame plan：R1b-5 林丘东肩不再俯瞰草坡（旧 pitch −0.28 满画草坡）：改朝南平视越湖，蹦极塔（方位 209°）+ 过山车提升段（171°）同框。
  framed(
    { name: '林丘东肩 → 蹦极 / 过山车 / 双内湾', x: 156, z: -96, yaw: yawFacing(-0.159, 0.987), pitch: -0.05, boom: 12 },
    // R1b-5b：落位下坡东移 6 m（同朝向）：西侧草坡边线右移 ≈ 26°，右半画不再是坡面
    // R1b-6a（宿主问题 4）：仍半画草坡 → 落位不动（可走性不变），视线左转 7°（方位 189° → 182°：草坡边线再右移出画，
    // 蹦极 209° 在右 27°、过山车提升段 171° 在左 11°）、抬头平视（pitch −0.05 → 0.03）、吊臂 12 → 10（脚下草面少一截）
    { name: '林丘东肩 → 蹦极 / 过山车 / 双内湾', x: 136, z: -33.3, yaw: bearingYaw(182), pitch: 0.03, boom: 10 },
  ),
  // @frame plan：R1b-5 欧洲区西岸不再拍侗桥台阶特写：同一落点转向正东越湖，海盗船（83°）+ 高空飞翔（93°）同框。
  framed(
    { name: '欧洲区西岸 → 海盗船 / 高空飞翔', x: -30.15, z: -112.95, yaw: yawFacing(1, 0.026), pitch: 0.04, boom: 8 },
    { name: '欧洲区西岸 → 海盗船 / 高空飞翔', x: -12.45, z: -38.85, yaw: yawFacing(110.45, 2.85), pitch: 0.04, boom: 8 },
  ),
  // R1b-5：桥中段不再高位俯看桥面（旧 pitch −0.24 / boom 14）：压低吊臂平视，摆动中的海盗船满画、石堡在左。
  // R1b-6a（宿主问题 4）：吊臂 8 m 把相机甩出桥外 → 近侧米白栏板 + 桥下七彩拱肋挡在相机与角色之间（遮挡抖动镂空块）。
  // 改：角色贴望船一侧栏内 1.4 m、吊臂 4.5、略仰 —— 相机留在桥面上空，栏板 / 拱肋都在视线以下。
  shotOnDeckSide('rainbow', PLAN_ENABLED ? 17 : 22, [92, -88], 1.4, 0.08, 4.5, '彩虹桥中段 → 海盗船（摆动）/ 石堡'),
]

/**
 * R3 垂直切片机位 6–9（正门 / 中国城）。单列一表：Phase A 的 MLD_SHOTS（1–5）原样不动（既有单测锁定长度 5），
 * shot(n) 按 MLD_SHOTS_ALL[n − 1] 取。
 */
export const MLD_SHOTS_R3: readonly MldShot[] = [
  // 门内广场回望：导览牌 / 纪念品亭 / 人流 + 柱廊背面与闸机出口。
  shot({ name: '门内广场 → 正门柱廊 / 闸机出口', x: 86, z: 256, yaw: yawFacing(1, 0), pitch: -0.08, boom: 8 }),
  // @frame plan：城门前广场西南角 3/4 侧看三拱城门（城门 / 翡翠湾桥南头同位移 (−6, +10) 刚体，相对几何 1:1）。
  framed(
    { name: '主路西口 → 歡樂中國城三拱城门', x: 119.5, z: 182.5, yaw: yawFacing(134 - 119.5, 176 - 182.5), pitch: 0.06, boom: 7 },
    { name: '主路西口 → 歡樂中國城三拱城门', x: 113.5, z: 192.5, yaw: yawFacing(128 - 113.5, 186 - 192.5), pitch: 0.06, boom: 7 },
  ),
  // @frame plan：门内主街东望（主街核 r 26 内纯平移 (−4, +4)）：跨街灯笼串 + 雅趣精舍立面，街尾极限旋转 U 轨。
  // R1b-5b：落位沿视线后撤 5 m —— 北侧玩具摊车（街弧长 s ≈ 18、偏北 3.3 m）从相机左侧 2 m 糊脸退到左前 ≈ 8 m 中景，
  // 南侧饮品摊 / 路口立柱对在相机正侧（≈ 75°）出画
  framed(
    { name: '中国城主街 → 精舍街 / 灯笼串 / 极限旋转', x: 166, z: 178.6, yaw: yawFacing(203.5 - 166, 171.7 - 178.6), pitch: 0.03, boom: 7 },
    { name: '中国城主街 → 精舍街 / 灯笼串 / 极限旋转', x: 157.1, z: 183.5, yaw: yawFacing(199.5 - 157.1, 175.7 - 183.5), pitch: 0.03, boom: 7 },
  ),
  // @frame survey：民俗广场东北角俯看（相机贴 #150 末端，随 Pline 园路同源映射；瞄点木马 / 秋千之间重算 yaw）。
  shotToward('民俗广场东北 → 旋转木马 / 疯狂秋千', [226.4, 116], [200, 92], -0.12, 8),
]

/** 全部验收机位 1–9（下标 = n − 1）。 */
export const MLD_SHOTS_ALL: readonly MldShot[] = [...MLD_SHOTS, ...MLD_SHOTS_R3]

/**
 * R1b-5「入园 30 秒样板」分镜 7 格（@frame plan）：t = 0 / 5 / 10 / 15 / 20 / 25 / 30 s，
 * 落位沿 PLAN_ENTRY_ROUTE（步行 4.3 m/s 推算），朝向按 SCALE-PLAN §3 分镜表方位角。
 * 探针 shot(n)：n = 10 + k（k = 0…6 ↔ t = 5k s），即 shot(10) … shot(16)。
 */
export const MLD_SHOTS_SAMPLE: readonly MldShot[] = [
  // t0：落客点西北 1.8 m（相机 (136.3, 268.7) 在大巴车头西北，大巴方位 ≈ 59° 出画），仰拍天际线：蹦极 347° / 飞翔 356° / 门楼 290° 左缘
  { name: '样板 t0 · 下车 → 天际线 / 吉祥物 / 彩旗列', x: 134.6, z: 265.1, yaw: bearingYaw(335), pitch: 0.1, boom: 4 },
  // t5（R1b-5b）：进排队栏中央通道（#148 中线 s ≈ 7.6，两侧栏 ±2.5 m），正对柱廊 + 气球拱门 + 闸机；
  // 吊臂相机 (118, 254.6) 在假山西缘（x ≈ 119.8）以西 → 假山 / 吉祥物在相机背后，不再糊右三分之一
  { name: '样板 t5 · A 票口柱廊满画 / 闸机 / 气球拱门', x: 112, z: 254.2, yaw: bearingYaw(266), pitch: 0.15, boom: 6 },
  // t10：过闸机转身北望（10 秒判定机位）：蹦极 / 海盗船 / 飞翔 / 过山车。R1b-5b：落位东南移 1.5 m、吊臂 5.5，
  // 相机 (92.4, 250.4) 在导览图牌（90.5, 249.6）东侧 → 图牌出画左缘（≈ 97°），气球小贩右前、泡泡机左前
  { name: '样板 t10 · 门内转身见全景', x: 93, z: 245, yaw: bearingYaw(6), pitch: 0.12, boom: 5.5 },
  // t15：湖滨路 → 海盗船顶点（尖叫挂相位）。R1b-5b：沿湖滨路再北 7 m，相机 (95.6, 236.6) 过了 z 238.5 彩旗串
  // （旗杆在相机背后），北八角阁（104.4, 234.2，r 5.6）在相机右后 ≈ 86° 出画
  // R1b-6a（宿主问题 1：noon_13 白柱 = 北八角阁 (104.4, 234.2) 白墙柱身被相机→角色胶囊半透镂空）：
  // 落位沿入园路线再南 8 m 到 (100.5, 222.6)（PLAN_ENTRY_ROUTE [94,242]→[101,221] 弦上），方位 12°：
  // 相机 ≈ (99.2, 228.9)，八角阁在相机右后 ≈ 123°，彻底出画且不在胶囊上
  { name: '样板 t15 · 湖滨路 → 海盗船 / 过山车', x: 100.5, z: 222.6, yaw: bearingYaw(12), pitch: 0.08, boom: 6.5 },
  // t20：湖滨路南段 → 轰天雷露出（32° / 13°）
  { name: '样板 t20 · 湖滨路 → 轰天雷 / 过山车', x: 101.9, z: 217.1, yaw: bearingYaw(19), pitch: 0.08, boom: 6.5 },
  // t25（R1b-5b）：三层城楼总高 ≈ 24 m，地面机位视场上沿 ≤ 俯仰 + 31°（长吊臂仰拍会被地面抬升压平）→
  // 改上翡翠湾桥面（南端北 9 m，桥面 +1.6 m）短吊臂仰拍：相机离门面 ≈ 21 m，整座城楼 + 敌台 + 城门广场吉祥物同框
  shotOnDeck('emeraldBay', -9, [134, 176], 0.34, 3.4, '样板 t25 · 翡翠湾桥 → 歡樂中國城三拱城门（城楼整座入画）'),
  // t30：过城门 → 精舍街
  { name: '样板 t30 · 精舍街', x: 137, z: 185.8, yaw: bearingYaw(85), pitch: 0.04, boom: 5 },
]

/** 探针 shot(n) 全表：1–9 = MLD_SHOTS_ALL，10–16 = MLD_SHOTS_SAMPLE。 */
export const MLD_SHOTS_PROBE: readonly MldShot[] = [...MLD_SHOTS_ALL, ...MLD_SHOTS_SAMPLE]

/**
 * R1b-6a 三区验收机位 17–22（@frame plan：落位取园路顶点 / 弦上点或桥面轴点，瞄点取 MLD_SITES；规划系两点重算 yaw）。
 * 每区 2 格，人尺度（吊臂 4.5–6.5、略仰），画里都有正在动的大设施：
 * 17 西部门楼内 → 1849 木屋街纵深 + 街尾轰天雷（坠落）；18 #145 → 轰天雷图腾塔 + 梦幻旅程；
 * 19 梦幻世界南路 → 高空飞翔（旋臂）+ 欢乐剧场；20 #145 → 惊声尖叫（摆锤）+ 梦幻城堡；
 * 21 海盗村 #151 → 海盗船（摆动）+ 骷髅岩 / 石堡；22 海盗村栈道 → 海盗船满画。
 */
export const MLD_SHOTS_LANDS: readonly MldShot[] = [
  shotPlan('西部 · 门楼内 → 1849 木屋街 / 轰天雷', lerpPlan(P(259.2, 101.6), P(258.0, 67.3), 0.36), [MLD_SITES.hongtianlei.x, MLD_SITES.hongtianlei.z], 0.1, 5.5),
  shotToward('西部 · #145 → 轰天雷图腾塔 / 梦幻旅程', [260.4, -126.7], [246, -98], 0.24, 6),
  shotToward('梦幻世界 · 南路 → 高空飞翔 / 欢乐剧场', [142.6, -152.4], [136, -112], 0.16, 6.5),
  shotToward('梦幻世界 · #145 → 惊声尖叫 / 梦幻城堡', [234, -133.6], [246, -153], 0.14, 6),
  shotToward('海盗村 · #151 → 海盗船 / 骷髅岩', [48, -78.9], [88, -90], 0.1, 5.5),
  shotOnDeck('pirate-boardwalk', 8, [88, -90], 0.12, 4.5, '海盗村 · 栈道 → 海盗船（摆动）'),
]

function lerpPlan(a: XZ, b: XZ, t: number): XZ {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]
}

/** 探针 shot(n) 扩展全表（R1b-6a）：1–16 = MLD_SHOTS_PROBE，17–22 = MLD_SHOTS_LANDS。 */
export const MLD_SHOTS_PROBE_ALL: readonly MldShot[] = [...MLD_SHOTS_PROBE, ...MLD_SHOTS_LANDS]

const siteXZ = (s: { readonly x: number; readonly z: number }): XZ => [s.x, s.z]

/**
 * R1b-6b 三区验收机位 23–28（@frame plan：落位取园路弦上点 / 码头栈台，瞄点取 MLD_SITES；规划系两点重算 yaw）。
 * 人眼尺度（吊臂 5–6、略仰），大设施骨层全园常驻运转，远景天际线也在动：
 * 23 岛厅东路 → 蹦极跳（弹跳）+ 白墙薄荷顶岛厅 + 远处飞艇冲浪茅草站；24 过山车南路 → 破浪过山车（行驶）+ 火山岩 / 椰林；
 * 25 欧洲岛西口 → 黄塔 / 威尼斯商店阶梯山墙门 / 熊猫城堡蓝鳞尖顶 + 远处海盗船（摆动）；
 * 26 D式漂移北口 → 黑白格龙门 / 卡丁车 / 轮胎墙 + 蹦极塔；
 * 27 月老堤 → 月老阁（湖心岛，白石栏堤 + 红灯笼）；28 游湖码头 → 画舫 / 风雨侗桥 + 远处海盗船 · 高空飞翔。
 */
/**
 * 机位 28（R1b-6c，@frame plan）：栈台南段湖侧，3/4 斜看黄瓦画舫（三重顶 + 船头卷涡），背景湖面远山。
 * 码头局部系：玩家站船头往北 2.6 m、lz = 1.2；瞄点越过画舫中段落到湖心（船心偏瞄向约 20°，整船入画）。
 * 吊臂相机落在栈台岸侧水缝上方，不进船。旧解（瞄对岸城堡）画舫在镜头身后，只露船头一角。
 */
function cruisePierShot(): MldShot {
  const tip = BOAT_SHIFT - BOAT_HALF_LEN
  const from = cruiseLocal(tip + 2.6, Math.min(1.2, CRUISE_HD - 0.6))
  const look = cruiseLocal(BOAT_SHIFT + 11, CRUISE_HD + 28)
  return shotPlan('曼陀罗 · 游湖码头栈台 → 黄瓦画舫 / 湖面远山', from, look, 0.06, 5.5)
}

export const MLD_SHOTS_LANDS_6B: readonly MldShot[] = [
  shotPlan('南太平洋 · 岛厅东路 → 蹦极跳 / 薄荷顶岛厅', lerpPlan(P(96.2, 45.0), P(92.7, 72.6), 0.15), siteXZ(MLD_SITES.bungee), 0.26, 6),
  shotPlan(
    '南太平洋 · 过山车南路 → 破浪过山车 / 火山岩',
    lerpPlan(P(161.7, 61.3), P(160.7, 72.4), 0.6),
    [MLD_SITES.coasterStation.x, MLD_SITES.coasterStation.z - 10],
    0.14,
    6,
  ),
  shotPlan(
    '欧洲岛 · 西口 → 黄塔 / 威尼斯商店 / 熊猫城堡 / 海盗船',
    lerpPlan(P(-14.2, -110.9), P(-32.5, -122.8), 0.75),
    // 瞄点偏左：黄塔（15 m 外）落进左三分之一，不再半截糊在画框边；海盗船仍在右缘内。
    lerpPlan(siteXZ(MLD_SITES.blueCastle), siteXZ(MLD_SITES.pirateShip), 0.05),
    0.1,
    5.5,
  ),
  shotPlan(
    '欧洲岛 · D式漂移北口 → 黑白格龙门 / 卡丁车 / 蹦极跳',
    lerpPlan(P(-2, -80), [MLD_SITES.kart.x, MLD_SITES.kart.z - 10], 0.7),
    lerpPlan(siteXZ(MLD_SITES.kart), siteXZ(MLD_SITES.bungee), 0.2),
    0.08,
    5,
  ),
  // 瞄点偏阁东 4 m：登岛口拍照 / 排队的人落在玩家左侧，不被跟拍主角正好挡住。
  shotPlan(
    '曼陀罗 · 月老堤 → 月老阁（湖心岛）',
    lerpPlan(P(-117.9, -286.1), P(-117.0, -300.3), 0.4),
    [MLD_SITES.yuelao.x + 4, MLD_SITES.yuelao.z],
    0.12,
    5,
  ),
  // R1b-6c 游湖码头已靠曼佗罗东岸：站栈台南段、瞄欧洲岛城堡与海盗船之间，黄瓦画舫贴栈台占左前景（近看），
  // 对岸城堡 / 海盗船 / 高空飞翔在画舫船尾右侧开阔湖面上；吊臂 5.5 m 落在栈台面上（船舷内侧 ≥ 2.5 m）。
  cruisePierShot(),
]

/** 火山观景台台顶落位：锥心 (38, 88)（= park/relief.ts RELIEF_CONES pacific-volcano，单测对位）沿方位 deg 离心 r 米，朝同一方位看出去。 */
function volcanoDeckShot(name: string, deg: number, r: number, pitch: number, boom: number): MldShot {
  const t = (deg * Math.PI) / 180
  return { name, x: 38 + Math.sin(t) * r, z: 88 - Math.cos(t) * r, yaw: bearingYaw(deg), pitch, boom }
}

/**
 * V2 第 29 号标准验收机位（12-06）：火山观景台台顶 → 全园。人站台面东北段（方位 47°、离心 6 m，东架投币望远镜 54° 左侧），
 * 朝 47° 看出去：台顶 10° … 72° 七个方位实测这一向视锥内转动中的设施最多（9 个：轰天雷 / 梦幻旅程 / 高空飞翔 / 惊声尖叫 / 海盗船 /
 * 旋转木马 …）、画面也最满（同为台顶预算最重的一向）。吊臂 6、俯 0.06 同地面机位口径（相机落在火山口上空，口沿矮墙在画下沿）。
 */
export const MLD_SHOTS_VISTA: readonly MldShot[] = [volcanoDeckShot('火山观景台 → 全园', 47, 6, -0.06, 6)]

/**
 * 探针 shot(n) 全表（R1b-6b）：1–22 = MLD_SHOTS_PROBE_ALL，23–28 = MLD_SHOTS_LANDS_6B，29 = MLD_SHOTS_VISTA（V2 火山观景台）。
 * 旧表长度（22 / 16 / 9 / 5）原样不动；core/park.ts 的 shot(n) 读本表（表名沿用 _28，宿主侧不动）。
 */
export const MLD_SHOTS_PROBE_28: readonly MldShot[] = [...MLD_SHOTS_PROBE_ALL, ...MLD_SHOTS_LANDS_6B, ...MLD_SHOTS_VISTA]

// ── 整园边界（IDOK-644 V2-D）：规划系坐标；闭合多边形由 park/dress/perimeter-plan.ts 现算 ──────

export interface MldPerimeterSection {
  /** 沿哪块园区陆地环走（PLAN 字段名）。 */
  readonly ring: 'eastMainland' | 'westIsland' | 'mantuoluoWalk'
  /** 起止点（投影到环上）；via 定绕行方向（取经过 via 那一侧）。 */
  readonly from: XZ
  readonly to: XZ
  readonly via: XZ
}

/**
 * 路线（顺时针看图）：正门北塔 → fenceNorth → cityWall → 东陆地外缘（美国西部 / 梦幻世界）→ 水域 → 曼佗罗园外缘
 * → 水域（风雨桥南侧）→ 西半岛西岸（欧洲 / 海盗）→ 水域（浮桥南侧）→ 正门广场西岸 → fenceSouth → 正门南塔 → 正门。
 * 水域段只是多边形的边（湖面本就不可走），不出几何、不进碰撞。
 */
export const MLD_PERIMETER = {
  /** 围墙中心线离陆地环边缘（米）：玩家脚底本就离岸 ≥ 1.25 m，墙在其外。 */
  wallInset: 1.5,
  /** 湖岸栏杆中心线离岸（米）：压在驳岸压顶上。 */
  railInset: 0.55,
  /** 园内侧墙高（米，地面以上）。 */
  wallHeight: 2.8,
  railHeight: 1.05,
  wallThick: 0.5,
  railThick: 0.12,
  east: { ring: 'eastMainland', from: [292.4, 191.1], to: [80, -79], via: [341.3, -78.7] } as MldPerimeterSection,
  /** 东段收尾：绕过九拱桥头小广场，落到湖边（园外陆地上的一小段墙）。 */
  eastTail: [[76, -84], [70, -87]] as readonly XZ[],
  /** 东陆地西北角（九拱桥头东侧）→ 曼佗罗园北端（游湖码头、画舫航线都在内侧）。 */
  waterNorth: [[60, -100], [20, -150], [0, -205]] as readonly XZ[],
  mantuoluo: { ring: 'mantuoluoWalk', from: [-60, -222], to: [-87.8, -58.5], via: [-182.6, -104.6] } as MldPerimeterSection,
  /** 曼佗罗园西南 → 西半岛西北（风雨桥在多边形内侧）。 */
  waterBridge: [] as readonly XZ[],
  west: { ring: 'westIsland', from: [-17.3, -30.4], to: [-28.1, 126.5], via: [-74.9, 106.9] } as MldPerimeterSection,
  /** 西半岛西南 → 正门广场西岸（四条浮桥、翡翠湾桥都在内侧）。 */
  waterSouth: [[-30, 182], [40, 192]] as readonly XZ[],
  gateCoast: { ring: 'eastMainland', from: [89.0, 181.1], to: [106.8, 320.6], via: [62.8, 246.5] } as MldPerimeterSection,
  /** 员工门：取离该点最近的一段直墙，门宽 3.2 m，关闭上锁（碰撞不开口）。 */
  staffDoor: [340, 40] as XZ,
  staffDoorWidth: 3.2,
} as const

// ── 性能预算（园区场景单帧） ──────────────────────────────────────────────

export const MLD_BUDGET = {
  drawCalls: 95,
  triangles: 280_000,
  textureBytes: 28 * 1024 * 1024,
  fpsDesktop: 60,
  fpsMobile: 30,
  /** Phase A 实际目标（白模阶段）。 */
  phaseA: { drawCalls: 60, triangles: 150_000 },
} as const
