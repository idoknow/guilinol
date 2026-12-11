// @frame survey
/**
 * 路边带求解（L0 · 纯数据、确定性、无 three / DOM 依赖，可单测）。
 *
 * R3：覆盖正门 A / 欢乐中国城两区**全部**园路边（edge.land ∈ DRESS_LANDS），沿 core/paths 园路图按侧 / 间距 / 抖动 / 外偏
 * 求出 灯柱 · 旗 · 花坛 · 长椅 · 垃圾桶 · 气球摊（主路每 100 m ≥ 12 件，单测 lands-r3）。
 * R2b 的不锈钢栏杆 / 不锈钢排队栏已撤：正门广场乱向细管栏是宿主 R2b 反馈 #2 的根因；排队改由 lands/gate/build.ts
 * 按闸机通道成组画主题排队栏（朱红柱金帽翠绿扶手），中国城设施排队栏由 lands/china/build.ts 画。
 * 每件都校验：不落水、不上桥面、不压路（距最近园路中心线 ≥ 半宽 + 件半径）、不进静态 / 附加障碍 / 保留区、件间净距达标；
 * 高件（灯 / 旗 / 气球摊）避开验收机位 1（南落客广场 → A 票口）视线走廊，不挡门楼匾。
 *
 * R4（IDOK-644 A 组）：西部 / 梦幻 / 海盗村 / 南太平洋 / 欧洲 / 曼佗罗六区按 DRESS_RULES_R4 逐区再走一遍。
 * 主题取自各区片区卡 dressing 覆盖与补齐节拍注记（如西部「拴马栏 · 木桶 · 油灯柱」），件只画图形、不写字。
 * R4 遍排在 R3 规则件与气球摊之后、每区独立种子：gate / china 的件位与取数序列逐位不变（老板已验收的样板区不动）。
 * R4 另加四条约束：主题按路心 zoneAt 分区定（路网边 land 标签与分区不总一致）；离迷宫栏 ≥ QUEUE_GAP_M（不进队道、不堵入口拱）；
 * 离片区自带同类道具 ≥ twinGapM（不成对重复）；只落在簇可达圈或已有散件组的格子里（随现有组合批，不新开 DC）。
 */
import { MLD_PARK, MLD_SHOTS_ALL, MLD_SHOTS_LANDS, MLD_SHOTS_LANDS_6B, MLD_SHOTS_SAMPLE, returnDoorPoint, type MldObstacle } from '../../contract.ts'
import { deckAt, insideObstacle, isWater, reliefWallAt, zoneAt } from '../../collision.ts'
import { getPathQuery } from '../core/paths.ts'
import type { DressingItem, DressingKind, DressingRule, LandId, PathEdge, PathQuery } from '../core/types.ts'
import { inGateSight } from '../lands/gate/spec.ts'
import { P, PLAN } from '../plan.ts'
import { insideRing } from '../survey.ts'

export interface DressAnchor {
  readonly id: string
  readonly land: LandId
  readonly x: number
  readonly z: number
  readonly r: number
}

/** R2b 首批锚点（保留导出：R3 起覆盖改按片区全部园路，锚点只用于气球摊落位）。 */
export const DRESS_RADIUS_M = 30

const G = MLD_PARK.gate
const CG = MLD_PARK.chinaGate

export const DRESS_ANCHORS: readonly DressAnchor[] = [
  { id: 'arrival', land: 'gate', x: MLD_PARK.arrival.x, z: MLD_PARK.arrival.z, r: DRESS_RADIUS_M },
  { id: 'gateA', land: 'gate', x: G.x + 18, z: G.z, r: DRESS_RADIUS_M },
  { id: 'chinaGate', land: 'china', x: CG.x - 12, z: CG.z, r: DRESS_RADIUS_M },
]

/** R3 样板区：DRESS_RULES + 气球摊，输出逐位冻结。 */
export const DRESS_LANDS_R3: readonly LandId[] = ['gate', 'china']
/** R4 六区：DRESS_RULES_R4 逐区规则，排在 R3 之后求解。 */
export const DRESS_LANDS_R4 = ['west', 'dream', 'pirate', 'pacific', 'europe', 'mantuoluo'] as const satisfies readonly LandId[]
export type DressLandR4 = (typeof DRESS_LANDS_R4)[number]
/** 路边带覆盖的片区（R3 + R4 = 全园八区）。 */
export const DRESS_LANDS: readonly LandId[] = [...DRESS_LANDS_R3, ...DRESS_LANDS_R4]

/**
 * 下车点天际线视锥（R1b-5 宿主问题 8：旧 AABB 仍朝 R3 机位 1 (152, 254.7) 西望，落客点已移到 (136, 266)）：
 * 眼位 = 落客点，方位 318°–4°（机位 1 方位 322° 起，含蹦极 347° / 高空飞翔 356°）、50 m 内。灯 / 旗 / 气球摊不进。
 * 门头招牌视锥另由 inGateSight 管。
 */
const SKY = { x: MLD_PARK.arrival.x, z: MLD_PARK.arrival.z, from: 318, to: 4, r: 50 } as const
function inSkyline(x: number, z: number, r = 0): boolean {
  const dx = x - SKY.x
  const dz = z - SKY.z
  const d = Math.hypot(dx, dz)
  if (d < 1 || d > SKY.r) return false
  const brg = ((Math.atan2(dx, -dz) * 180) / Math.PI + 360) % 360
  // R1b-5b：按件的角半宽外扩（半径 + 1.5 m 伞 / 气球悬出）—— 旧版只测中心，4° 边上的气球摊整把伞挡住高空飞翔（356°）
  const pad = (Math.asin(Math.min(1, (r + 1.5) / d)) * 180) / Math.PI
  return brg >= SKY.from - pad || brg <= SKY.to + pad
}
/** 返程车门 / 下车点 / 站牌前的站立空地。 */
const KEEP_OUT: readonly { readonly x: number; readonly z: number; readonly r: number }[] = [
  { ...returnDoorPoint(), r: 4.5 },
  { x: MLD_PARK.arrival.x, z: MLD_PARK.arrival.z, r: 3.5 },
  // 吉祥物假山台合影位（台前 6 m 留空给游客拍照）
  { x: MLD_PARK.mascotRock.x + 6, z: MLD_PARK.mascotRock.z, r: 4 },
]

const keepBox = (cx: number, cz: number, hx: number, hz: number) => {
  const [x, z] = P(cx, cz)
  return { x0: x - hx, x1: x + hx, z0: z - hz, z1: z + hz }
}

/**
 * 片区 build 自画主题件的保留区（世界 AABB）：A 票口前排队区 + 门内广场导览区、中国城城门洞前、民俗广场圆心。
 * 求解器不在这些框里落任何件，避免与成组排队栏 / 导览图牌 / 广场伞阵打架。
 */
export const DRESS_KEEP_BOXES: readonly { readonly x0: number; readonly x1: number; readonly z0: number; readonly z1: number }[] = [
  { x0: G.x - 1, x1: G.x + 14.5, z0: G.z - 11.5, z1: G.z + 11.5 },
  keepBox(83, 254.5, 9, 7.5),
  { x0: CG.x - 9, x1: CG.x + 1, z0: CG.z - 6, z1: CG.z + 6 },
  keepBox(215, 80, 19, 19),
]

export const DRESS_RULES: readonly DressingRule[] = [
  { kind: 'lamp', side: 'alternate', spacingM: 13, jitterM: 1.2, offsetM: 0.7, edgeKinds: ['main', 'secondary', 'plaza'], clearM: 2.6, nearOnly: false, priority: 1, solid: true },
  { kind: 'flag', side: 'both', spacingM: 8.5, jitterM: 0.5, offsetM: 0.45, edgeKinds: ['main', 'plaza'], minWidthM: 4, clearM: 2.2, nearOnly: true, priority: 2, solid: true },
  { kind: 'flowerbed', side: 'alternate', spacingM: 10, jitterM: 1.6, offsetM: 1.5, edgeKinds: ['main', 'secondary', 'plaza'], clearM: 3.4, nearOnly: true, priority: 3, solid: true },
  { kind: 'bench', side: 'alternate', spacingM: 21, jitterM: 1.5, offsetM: 0.55, edgeKinds: ['main', 'secondary', 'plaza'], clearM: 2.4, nearOnly: true, priority: 4, solid: true },
  { kind: 'bin', side: 'alternate', spacingM: 27, jitterM: 2, offsetM: 0.4, edgeKinds: ['main', 'secondary', 'plaza'], clearM: 1.4, nearOnly: true, priority: 5, solid: true },
]

/** 件半径（落位净空 / 碰撞）。栏杆为沿路段长。 */
export const DRESS_RADIUS: Readonly<Partial<Record<DressingKind, number>>> = {
  lamp: 0.22,
  flag: 0.16,
  flowerbed: 1.15,
  bench: 0.9,
  bin: 0.32,
  railing: 0.08,
  'balloon-stall': 1.35,
}
export const RAILING_LEN_M = 3.6

const TALL = new Set<DressingKind>(['lamp', 'flag', 'balloon-stall'])

// ── R4 六区规则 ─────────────────────────────────────────────────────────

/** R4 规则：同 DressingRule，另带本区变体与件半径（落位净空 / 碰撞圆）。 */
export interface DressRuleR4 extends DressingRule {
  readonly variant: string
  readonly radiusM: number
  /** 片区自带同类道具的碰撞标签（等于或以 `-标签` 结尾），twinGapM 内不落（缺省 6 m）。 */
  readonly twins?: readonly string[]
  readonly twinGapM?: number
  /**
   * 只落簇可达圈内（不进网格散件组）：簇的远圈只收 size ≥ 4 m 的件，网格散件组的远圈却收全部中圈级件（size ≥ 1.2 m）
   * 进全园远圈总表（一整块画，视锥剔不掉）。茅草伞伞面 ≈ 3 m，必须随簇走，远圈才剔得掉。
   */
  readonly clusterOnly?: boolean
}

/** R4 件离迷宫栏（碰撞 label = queue）的最小净距：大于队道半宽（0.6 m）与入口拱半宽（1.6 m）减件半径。 */
export const QUEUE_GAP_M = 1.4

/** 西部拴马栏沿路长（railing/hitch：沿路摆，碰撞为薄盒）。 */
export const HITCH_LEN_M = 2.8

const EDGES_ALL = ['main', 'secondary', 'plaza'] as const
const EDGES_WIDE = ['main', 'plaza'] as const

/** 单条 R4 规则：缺省交替侧、近圈件、有碰撞；灯类另由调用方标 nearOnly: false。 */
function r4(
  kind: DressingKind,
  variant: string,
  radiusM: number,
  spacingM: number,
  offsetM: number,
  clearM: number,
  priority: number,
  more: Partial<DressRuleR4> = {},
): DressRuleR4 {
  return { kind, variant, radiusM, side: 'alternate', spacingM, jitterM: Math.min(2, spacingM * 0.1), offsetM, edgeKinds: EDGES_ALL, clearM, nearOnly: true, priority, solid: true, ...more }
}
/** 高灯 / 火把：中圈可见；离旧园路灯与片区自带灯柱 / 火把 ≥ 7 m。 */
const LIT = { nearOnly: false, twins: ['lamp', 'torch', 'lantern-post'], twinGapM: 7 } as const
const WIDE = { edgeKinds: EDGES_WIDE, minWidthM: 4 } as const
const twin = (...twins: string[]) => ({ twins })

/**
 * R4 六区路边带规则。主题来源（片区卡 dressing 覆盖 / 补齐节拍注记）：
 * - west「拴马栏 · 木桶 · 油灯柱」+ 木条椅 / 三角旗；
 * - dream「糖果柱灯 · 棒棒糖树 · 蘑菇凳」+ 三角旗；
 * - pirate「木桶 · 系缆桩 · 火把柱」+ 木条椅 / 三角旗；
 * - pacific「tiki 火把 · 冲浪板 · 茅草伞」+ 木条椅；
 * - europe「煤气灯 · 花箱 · 圆锥柏」+ 木条椅；
 * - mantuoluo「石灯笼 · 美人靠 · 红挂灯」。
 * 主路目标每 100 m ≥ 12 件（单测 lands-r4），间距按片区道具密度与路宽调过。
 */
export const DRESS_RULES_R4: Readonly<Record<DressLandR4, readonly DressRuleR4[]>> = {
  west: [
    r4('lamp', 'oil', 0.22, 14, 0.6, 2.6, 1, LIT),
    r4('railing', 'hitch', 0.2, 17, 0.6, 3.4, 2, { ...WIDE, ...twin('hitch') }),
    r4('planter', 'barrel', 0.72, 16, 0.8, 2.6, 3, twin('barrels')),
    r4('flag', 'pennant', 0.16, 18, 0.45, 2.2, 4, { ...WIDE, nearOnly: false, ...twin('flag') }),
    r4('bench', 'wood', 0.9, 23, 0.55, 2.4, 5, twin('bench')),
    r4('bin', 'barrel', 0.32, 29, 0.4, 1.4, 6),
  ],
  dream: [
    r4('lamp', 'stripe', 0.22, 13, 0.6, 2.6, 1, LIT),
    r4('planter', 'lollipop', 0.55, 14, 0.8, 2.6, 2, twin('lollipop')),
    r4('flag', 'pennant', 0.16, 16, 0.45, 2.2, 3, { ...WIDE, nearOnly: false, ...twin('flag') }),
    r4('bench', 'mushroom', 0.8, 19, 0.6, 2.4, 4, twin('bench')),
    r4('bin', 'dream', 0.32, 27, 0.4, 1.4, 5),
  ],
  pirate: [
    r4('lamp', 'torch', 0.22, 12, 0.6, 2.6, 1, LIT),
    r4('planter', 'barrel', 0.72, 13, 0.8, 2.6, 2, twin('barrels')),
    r4('bollard', 'mooring', 0.3, 10, 0.35, 1.6, 3, twin('bollard')),
    r4('flag', 'pennant', 0.16, 18, 0.45, 2.2, 4, { ...WIDE, nearOnly: false, ...twin('flag') }),
    r4('bench', 'wood', 0.9, 23, 0.55, 2.4, 5, twin('bench')),
    r4('bin', 'barrel', 0.32, 29, 0.4, 1.4, 6),
  ],
  pacific: [
    r4('lamp', 'tiki', 0.2, 12, 0.6, 2.6, 1, LIT),
    r4('signpost', 'surfboard', 0.5, 15, 0.6, 2.2, 2, twin('surfboards')),
    r4('parasol', 'thatch', 1.6, 24, 0.9, 4.2, 3, { ...WIDE, ...twin('parasol'), clusterOnly: true }),
    r4('bench', 'wood', 0.9, 21, 0.55, 2.4, 4, twin('bench')),
    r4('bin', 'bamboo', 0.32, 27, 0.4, 1.4, 5),
  ],
  europe: [
    r4('lamp', 'gas', 0.2, 12, 0.6, 2.6, 1, LIT),
    r4('planter', 'stone', 0.8, 11, 0.6, 2.4, 2, twin('planter')),
    r4('planter', 'cypress', 0.4, 13, 0.7, 2.2, 3, { ...twin('cypress'), twinGapM: 4 }),
    r4('bench', 'wood', 0.9, 19, 0.55, 2.4, 4, twin('bench')),
    r4('bin', 'iron', 0.32, 25, 0.4, 1.4, 5),
  ],
  mantuoluo: [
    r4('lamp', 'palace', 0.22, 14, 0.7, 2.6, 1, LIT),
    r4('lamp', 'stone', 0.32, 12, 0.7, 2.4, 2, twin('stone-lantern')),
    r4('bench', 'meirenkao', 0.9, 19, 0.6, 2.4, 3, twin('meirenkao', 'bench')),
    r4('bin', 'china', 0.32, 27, 0.4, 1.4, 4),
  ],
}

/**
 * 补齐节拍注记词 → 路边带件（`kind/variant`）。词原样取自各区 spec 里 fillRoadBeats 的注记（不造新词）：
 * 注记写了什么，路边就得摆什么（单测 lands-r4 逐条核「补齐节拍 12 m 内有注记里的实物」）。
 */
export const DRESS_THEME_R4: Readonly<Record<DressLandR4, Readonly<Record<string, string>>>> = {
  west: { 拴马栏: 'railing/hitch', 木桶: 'planter/barrel', 油灯柱: 'lamp/oil' },
  dream: { 糖果柱灯: 'lamp/stripe', 棒棒糖树: 'planter/lollipop', 蘑菇凳: 'bench/mushroom' },
  pirate: { 木桶: 'planter/barrel', 系缆桩: 'bollard/mooring', 火把柱: 'lamp/torch' },
  pacific: { 'tiki 火把': 'lamp/tiki', 冲浪板: 'signpost/surfboard', 茅草伞: 'parasol/thatch' },
  europe: { 煤气灯: 'lamp/gas', 花箱: 'planter/stone', 圆锥柏: 'planter/cypress' },
  mantuoluo: { 石灯笼: 'lamp/stone', 美人靠: 'bench/meirenkao', 红挂灯: 'lamp/palace' },
}

/** R4 变体件半径（`kind/variant` → m），dressingObstacles 用；未列的回落 DRESS_RADIUS。 */
const R4_RADIUS: ReadonlyMap<string, number> = new Map(
  Object.values(DRESS_RULES_R4).flatMap(rules => rules.map(r => [`${r.kind}/${r.variant}`, r.radiusM] as const)),
)
/** R4 里不算高件的灯（石灯笼 ≈ 1.6 m）。 */
const LOW_LAMPS = new Set(['stone'])
const tallOf = (kind: DressingKind, variant: string) => TALL.has(kind) && !(kind === 'lamp' && LOW_LAMPS.has(variant))

/** 件半径：R3 区按种类（DRESS_RADIUS，冻结）；R4 区按变体，未列回落按种类。 */
export function dressRadius(it: Pick<DressingItem, 'kind' | 'variant' | 'land'>): number | undefined {
  if (DRESS_LANDS_R3.includes(it.land)) return DRESS_RADIUS[it.kind]
  return R4_RADIUS.get(`${it.kind}/${it.variant}`) ?? DRESS_RADIUS[it.kind]
}

/** R4 每区独立种子（FNV-1a(片区名) ^ 基种子）：一区改规则不扰动别区件位。 */
function landSeed(base: number, land: string): number {
  let h = 0x811c9dc5
  for (let i = 0; i < land.length; i++) h = Math.imul(h ^ land.charCodeAt(i), 0x01000193)
  return (h ^ base) >>> 0
}

/** 验收机位相机眼位 + 朝向（落点 + 吊臂后退）。R1b-5b：入园 30 秒样板 7 格（机位 10–16）一并让出近场。 */
const SHOT_EYES = [...MLD_SHOTS_ALL, ...MLD_SHOTS_SAMPLE, ...MLD_SHOTS_LANDS, ...MLD_SHOTS_LANDS_6B].map(s => {
  const back = s.boom * Math.cos(s.pitch)
  const fx = -Math.sin(s.yaw)
  const fz = -Math.cos(s.yaw)
  return { x: s.x - fx * back, z: s.z - fz * back, fx, fz }
})

/** 机位近场（R3b）：相机前 7 m 内、水平半视角 ≈ 47° 的画框里不落任何件（防灯杆 / 旗杆 / 花坛贴脸）。 */
function inShotNearField(x: number, z: number, r: number): boolean {
  for (const e of SHOT_EYES) {
    const vx = x - e.x
    const vz = z - e.z
    const along = vx * e.fx + vz * e.fz
    if (along < -0.5 || along > 7) continue
    if (Math.abs(vx * e.fz - vz * e.fx) < 0.8 + r + Math.max(0, along) * 1.07) return true
  }
  return false
}
const OLD_LAMP_GAP_M = 7

const VARIANT: Readonly<Record<string, Partial<Record<DressingKind, string>>>> = {
  gate: { lamp: 'candy', flag: 'pennant', flowerbed: 'round', bench: 'wood', bin: 'gate', railing: 'marble', 'balloon-stall': 'cart' },
  china: { lamp: 'palace', flag: 'banner', flowerbed: 'planter', bench: 'stone', bin: 'china', railing: 'marble', 'balloon-stall': 'cart' },
}
const variantOf = (land: LandId, kind: DressingKind) => VARIANT[land]?.[kind] ?? VARIANT.gate[kind] ?? 'default'

/** mulberry32（与 build.seeded 同算法，独立种子：不扰动旧构建共享 rng 的取数序列）。 */
function rng(seed: number): () => number {
  let s = seed >>> 0
  return () => {
    s = (s + 0x6d2b79f5) >>> 0
    let t = s
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

interface Sample {
  readonly x: number
  readonly z: number
  readonly dx: number
  readonly dz: number
  readonly s: number
}

export function edgeLength(e: PathEdge): number {
  let L = 0
  for (let i = 1; i < e.points.length; i++) L += Math.hypot(e.points[i][0] - e.points[i - 1][0], e.points[i][1] - e.points[i - 1][1])
  return L
}

function sampleAt(e: PathEdge, s: number): Sample | null {
  let acc = 0
  for (let i = 1; i < e.points.length; i++) {
    const [ax, az] = e.points[i - 1]
    const [bx, bz] = e.points[i]
    const seg = Math.hypot(bx - ax, bz - az)
    if (seg < 1e-6) continue
    if (acc + seg >= s) {
      const t = (s - acc) / seg
      return { x: ax + (bx - ax) * t, z: az + (bz - az) * t, dx: (bx - ax) / seg, dz: (bz - az) / seg, s }
    }
    acc += seg
  }
  return null
}

/** 该园路边是否归路边带覆盖片区（八区；桥 / 渡 / 台阶不放）。 */
export function dressEdge(e: PathEdge): boolean {
  return DRESS_LANDS.includes(e.land) && e.kind !== 'bridge' && e.kind !== 'ferry' && e.kind !== 'stairs'
}
const r3Edge = (e: PathEdge) => dressEdge(e) && DRESS_LANDS_R3.includes(e.land)

interface Placed {
  readonly x: number
  readonly z: number
  readonly clear: number
}

export interface DressSolveInput {
  /** 已有附加碰撞（片区 b.extra）；求解只读。 */
  readonly extra?: readonly MldObstacle[]
  readonly query?: PathQuery
  readonly seed?: number
  /**
   * R4 合批约束（dress/build.ts 由片区注册表给出；缺省不限 = 纯数据单测口径）。core/piece.ts 把离所有簇外缘 > 路由余量的部件
   * 归进 cellM 网格散件组，一个新格子近圈就多 1 DC。R4 件只落在：簇可达圈内（circles：簇外接圆 + 路由余量），
   * 或该格子里已有别的实体件（extra 中非树碰撞体落在可达圈外 = 那格已有散件组）—— 随现有组合批，不新开 DC。
   */
  readonly reach?: { readonly circles: readonly { readonly x: number; readonly z: number; readonly r: number }[]; readonly cellM: number }
}

/** 件身部件中心与件中心的最大偏差（拴马栏半长 / 木桶对）：可落判定按此留余量。 */
const PART_SPREAD_M = 1.6

/** R4 合批可落判定（见 DressSolveInput.reach）。 */
function reachTest(input: DressSolveInput, extra: readonly MldObstacle[]): (x: number, z: number, clusterOnly: boolean) => boolean {
  const reach = input.reach
  if (!reach) return () => true
  const { circles, cellM } = reach
  const inCircles = (x: number, z: number, pad: number) => circles.some(c => Math.hypot(x - c.x, z - c.z) <= c.r + pad)
  const key = (x: number, z: number) => `${Math.floor(x / cellM)}:${Math.floor(z / cellM)}`
  const occupied = new Set<string>()
  // 树走实例化、桥件走桥梁分块，都不进散件组
  for (const o of extra) if (o.label !== 'tree' && !o.label.startsWith('bridge') && !inCircles(o.x, o.z, 2)) occupied.add(key(o.x, o.z))
  return (x, z, clusterOnly) => {
    if (inCircles(x, z, -PART_SPREAD_M)) return true
    if (clusterOnly) return false
    for (const dx of [-PART_SPREAD_M, PART_SPREAD_M]) for (const dz of [-PART_SPREAD_M, PART_SPREAD_M]) if (!occupied.has(key(x + dx, z + dz))) return false
    return true
  }
}

/** 求解路边带（纯函数：同输入同输出）。输出顺序：R3 规则件 → R3 气球摊 → R4 六区（DRESS_LANDS_R4 序）。 */
export function solveDressing(input: DressSolveInput = {}): DressingItem[] {
  const q = input.query ?? getPathQuery()
  const extra = input.extra ?? []
  const rnd = rng(input.seed ?? 0x6d1d0644)
  const edges = q.graph.edges
  const out: DressingItem[] = []
  const placed: Placed[] = []
  // 旧园路灯（landscape.buildLamps）已在 extra 里：新灯与之拉开，避免同一段路灯柱成对。
  const oldLamps = extra.filter(o => o.kind === 'circle' && o.label === 'lamp')

  const offRoad = (x: number, z: number, r: number): boolean => {
    const hit = q.nearest(x, z, 12)
    if (!hit) return true
    return hit.dist >= edges[hit.edge].widthM / 2 + r + 0.1
  }
  const kept = (x: number, z: number, r: number): boolean => {
    for (const k of KEEP_OUT) if (Math.hypot(x - k.x, z - k.z) < k.r + r) return true
    for (const b of DRESS_KEEP_BOXES) if (x > b.x0 - r && x < b.x1 + r && z > b.z0 - r && z < b.z1 + r) return true
    return false
  }
  const free = (x: number, z: number, r: number, clear: number, tall: boolean): boolean => {
    if (inShotNearField(x, z, r)) return false
    if (tall && inSkyline(x, z, r)) return false
    // B0 视线走廊（落客点 / 机位 1 → 门头招牌视锥）：灯 / 旗 / 气球摊不进
    if (tall && inGateSight(x, z, 1.2)) return false
    if (kept(x, z, r)) return false
    for (const p of placed) if (Math.hypot(x - p.x, z - p.z) < (p.clear + clear) / 2) return false
    if (isWater(x, z) || deckAt(x, z)) return false
    // 挡土墙沿 / 坡道肩不落件：跨墙沿的件一半悬空、一半压进墙顶（中心 + 四向 r + 0.2 m 各验一次）
    const rw = r + 0.2
    if (reliefWallAt(x, z) || reliefWallAt(x + rw, z) || reliefWallAt(x - rw, z) || reliefWallAt(x, z + rw) || reliefWallAt(x, z - rw)) return false
    // 停车场沥青面内不放花坛 / 长椅 / 垃圾桶（只留路灯 / 旗沿外缘）
    if (!tall && insideRing(PLAN.parkingLot, x, z)) return false
    if (insideObstacle(x, z, r + 0.3, extra)) return false
    return offRoad(x, z, r)
  }
  const push = (item: DressingItem, clear: number) => {
    out.push(item)
    placed.push({ x: item.x, z: item.z, clear })
  }

  /**
   * 一条规则沿一组边布点（边序 = 图序，确定性）。R3 与 R4 共用；每个采样点恰取一次 rand()（R3 取数序列与旧版逐位一致）。
   * lane.phase：首点距喇叭口的间距比例（R3 = 0.5）；lane.flip：交替侧从右侧起；lane.fallback：交替侧落不下时试对侧（R4 湖滨路）；
   * lane.zone：只在路心落点 zoneAt = 该区的采样点放件，件归该区（R4：路网边的 land 标签与分区不总一致，主题跟人站的分区走）。
   * 拴马栏（railing）沿路摆：yaw 取路向，两端各验一次可落。
   */
  const lay = (
    rule: DressingRule,
    variant: (e: PathEdge) => string,
    r: number,
    tall: boolean,
    list: readonly PathEdge[],
    rand: () => number,
    ok: (x: number, z: number, r: number, clear: number, tall: boolean) => boolean,
    lane: { readonly phase: number; readonly flip: boolean; readonly fallback: boolean; readonly zone?: LandId } = { phase: 0.5, flip: false, fallback: false },
  ) => {
    const along = rule.kind === 'railing'
    for (const e of list) {
      if (!rule.edgeKinds.includes(e.kind)) continue
      if (rule.minWidthM !== undefined && e.widthM < rule.minWidthM) continue
      const L = edgeLength(e)
      // 路口喇叭口留空：两端各 3 m 不放。
      const s0 = 3
      const s1 = L - 3
      if (s1 <= s0) continue
      let n = 0
      for (let s = s0 + rule.spacingM * lane.phase; s <= s1; s += rule.spacingM, n++) {
        // R4（lane.zone）：采样基点不在本区就跳过、不取数 —— 本区取数序列只被本区采样点消耗，别区路网改动不再扰动本区件位
        if (lane.zone !== undefined) {
          const b = sampleAt(e, s)
          if (!b || zoneAt(b.x, b.z) !== lane.zone) continue
        }
        const js = Math.min(s1, Math.max(s0, s + (rand() - 0.5) * 2 * rule.jitterM))
        const p = sampleAt(e, js)
        if (!p) continue
        if (lane.zone !== undefined && zoneAt(p.x, p.z) !== lane.zone) continue
        const alt = (n + (lane.flip ? 1 : 0)) % 2 === 0 ? -1 : 1
        const sides = rule.side === 'both' ? [-1, 1] : rule.side === 'left' ? [-1] : rule.side === 'right' ? [1] : lane.fallback ? [alt, -alt] : [alt]
        for (const sd of sides) {
          // 左法线 (−dz, dx)
          const off = e.widthM / 2 + rule.offsetM + r
          const x = p.x - p.dz * off * sd
          const z = p.z + p.dx * off * sd
          if (rule.kind === 'lamp' && tall && oldLamps.some(o => Math.hypot(x - o.x, z - o.z) < OLD_LAMP_GAP_M)) continue
          if (along) {
            const h = HITCH_LEN_M / 2
            if (!ok(x - p.dx * h, z - p.dz * h, r, 0, tall) || !ok(x + p.dx * h, z + p.dz * h, r, 0, tall)) continue
          }
          if (!ok(x, z, r, rule.clearM, tall)) continue
          // 栏杆局部 +z 沿路；长椅座面沿路（局部 +x 沿路、背朝路外）；其余件局部 +z 朝路。
          const yaw = along ? Math.atan2(p.dx, p.dz) : Math.atan2(p.x - x, p.z - z)
          push({ kind: rule.kind, variant: variant(e), land: lane.zone ?? e.land, edge: e.id, x, z, yaw }, rule.clearM)
          // 交替侧 + 回退：一个采样点只落一件（对侧只是候补）。
          if (rule.side === 'alternate') break
        }
      }
    }
  }

  // 1) R3 规则件：按优先级沿边布点。
  const rules = [...DRESS_RULES].sort((a, b) => a.priority - b.priority)
  const cand = edges.filter(r3Edge)
  for (const rule of rules) {
    lay(rule, e => variantOf(e.land, rule.kind), DRESS_RADIUS[rule.kind] ?? 0.3, TALL.has(rule.kind), cand, rnd, free)
  }

  // 2) 气球摊：下车点往票口方向 ~10 m 的路边、门内广场、中国城城门前各一，取第一个合法位（按到目标点距离排序，确定性）。
  const arrival = MLD_PARK.arrival
  const [innerPlazaX, innerPlazaZ] = P(92, 246)
  const stallTargets: readonly [number, number, LandId][] = [
    [arrival.x - 10, arrival.z - 5, 'gate'],
    [innerPlazaX, innerPlazaZ, 'gate'],
    [CG.x - 14, CG.z + 9, 'china'],
  ]
  const rStall = DRESS_RADIUS['balloon-stall'] ?? 1.35
  for (const [tx, tz, land] of stallTargets) {
    const spots: { x: number; z: number; e: number; yaw: number; d: number }[] = []
    for (const e of cand) {
      const L = edgeLength(e)
      for (let s = 2; s <= L - 2; s += 2) {
        const p = sampleAt(e, s)
        if (!p) continue
        for (const sd of [-1, 1]) {
          const off = e.widthM / 2 + 0.6 + rStall
          const x = p.x - p.dz * off * sd
          const z = p.z + p.dx * off * sd
          const d = Math.hypot(x - tx, z - tz)
          if (d > 14) continue
          spots.push({ x, z, e: e.id, yaw: Math.atan2(p.x - x, p.z - z), d })
        }
      }
    }
    spots.sort((a, b) => a.d - b.d || a.x - b.x || a.z - b.z)
    for (const sp of spots) {
      if (!free(sp.x, sp.z, rStall, 4.5, true)) continue
      push({ kind: 'balloon-stall', variant: variantOf(land, 'balloon-stall'), land, edge: sp.e, x: sp.x, z: sp.z, yaw: sp.yaw }, 4.5)
      break
    }
  }

  // 3) R4 六区：逐区独立种子，规则按优先级。
  //    另两条只约束 R4：离迷宫栏（label = queue）≥ QUEUE_GAP_M（不进队道、不堵入口拱）；同类件离片区自带道具 ≥ twinGapM（不成对重复）。
  const queueObs = extra.filter(o => o.label === 'queue')
  const inReach = reachTest(input, extra)
  const twinOf = (rule: DressRuleR4) => {
    const tags = rule.twins ?? []
    return tags.length ? extra.filter(o => o.kind === 'circle' && tags.some(t => o.label === t || o.label.endsWith(`-${t}`))) : []
  }
  // 候选边 = 标签属 R4 六区的园路边；每区只取路心落在本区（zoneAt）的采样点。
  const list = edges.filter(e => dressEdge(e) && (DRESS_LANDS_R4 as readonly LandId[]).includes(e.land))
  for (const land of DRESS_LANDS_R4) {
    const rand = rng(landSeed(input.seed ?? 0x6d1d0644, land))
    const landRules = [...DRESS_RULES_R4[land]].sort((a, b) => a.priority - b.priority)
    for (const rule of landRules) {
      const twins = twinOf(rule)
      const gap = rule.twinGapM ?? 6
      const ok = (x: number, z: number, r: number, c: number, tall: boolean): boolean => {
        if (!inReach(x, z, rule.clusterOnly === true)) return false
        if (queueObs.length && insideObstacle(x, z, r + QUEUE_GAP_M, queueObs)) return false
        for (const t of twins) if (t.kind === 'circle' && Math.hypot(x - t.x, z - t.z) < gap) return false
        return free(x, z, r, c, tall)
      }
      // 各规则首点按黄金比错相、起始侧按优先级奇偶交替：灯与后续件不在同一侧同一点上撞位，短边也能采到点。
      const phase = (0.5 + 0.618 * (rule.priority - 1)) % 1
      const lane = { phase, flip: rule.priority % 2 === 0, fallback: true, zone: land }
      lay(rule, () => rule.variant, rule.radiusM, tallOf(rule.kind, rule.variant), list, rand, ok, lane)
    }
  }

  return out
}

/** 求解结果的碰撞体（灯 / 旗 / 花坛 / 长椅 / 垃圾桶 / 气球摊 / R4 变体件 = 圆；栏杆 / 拴马栏 = 薄盒）。 */
export function dressingObstacles(items: readonly DressingItem[]): MldObstacle[] {
  const out: MldObstacle[] = []
  for (const it of items) {
    if (it.kind === 'railing') {
      // 局部 +z 沿栏走向：世界方向 (sin yaw, cos yaw)；box.rot 与 wallBox 同约定 atan2(−dz, dx)。
      const dx = Math.sin(it.yaw)
      const dz = Math.cos(it.yaw)
      const hitch = it.variant === 'hitch'
      const len = hitch ? HITCH_LEN_M : RAILING_LEN_M
      out.push({ kind: 'box', x: it.x, z: it.z, hw: len / 2, hd: hitch ? 0.12 : 0.07, rot: Math.atan2(-dz, dx), label: `dress-${it.kind}` })
      continue
    }
    const r = dressRadius(it)
    if (r === undefined) continue
    out.push({ kind: 'circle', x: it.x, z: it.z, r, label: `dress-${it.kind}` })
  }
  return out
}
