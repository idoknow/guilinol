// @frame plan
/**
 * 美国西部 片区卡（L0 纯数据 · R1b-6a，照 china/spec.ts 结构）。
 *
 * 坐标：survey 字面量一律经 P() / Pline() 映入规划系；1849 木屋街在 westStreet 锚核（r 20）内刚体平移，街上摆件相对几何 1:1。
 * 规划系园路是逐点 P() 后的直弦 —— 弦上取点用 lerpXZ，不再对中间点 P()。
 * 招牌只录 C3 原文：STAGE COACH & BANK 1849 · 魔术城堡 · 轰天雷 · 梦幻旅程 / MAGICAL JOURNEY · 禁止攀爬。
 * 片区门楼（实拍：叠木瞭望塔 + 金字塔顶 + 横梁木牌 + 蓝三角旗 + 仙人掌花池 + 红岩尖）不上字：实拍门楼英文字样不在 C3。
 * 实拍：.research-idok644/refs/03_wild_west/*。
 *
 * 版式（WEST_LAYOUT）：门楼 / 木屋街拴马栏 · 木桶 · 车轮 · 油灯柱 · 饮马槽 · 驿站马车合影点 / 魔术城堡前庭小吃亭 / 轰天雷广场一圈摆件 /
 * 峡谷观景木台；三组主题排队栏贴设施入口支路（placing.spurQueueFree 按规划系支路实长取段）。build.ts 只负责画。
 */
import { MLD_SITES, deckById, localToWorld, wallBox, type MldLineDeck, type MldObstacle } from '../../../contract.ts'
import { MLD_LAND_PALETTE } from '../../style/palette.ts'
import { zoneAt } from '../../../collision.ts'
import type { XZ } from '../../survey.ts'
import { P, Pline } from '../../plan.ts'
import { fillRoadBeats } from '../beats.ts'
import { rideHeightK } from '../../life/ride-phase.ts'
import { queueRailObstacles, spurSnake, unitOf, type QueueGroup } from '../queues.ts'
import { freeSpot, lerpXZ, nearestOnPaths, spurQueueFree } from '../placing.ts'
import type { LandPaveSet } from '../pave.ts'
import { faceRoad } from '../../dress/park-roads.ts'
import type { AttractionSpec, BeatSpec, LandSpec, SignSpec } from '../../core/types.ts'

const REF = '.research-idok644/refs/03_wild_west/'
const S = MLD_SITES
const PI = Math.PI
const HALF = PI / 2
const xz = (s: { readonly x: number; readonly z: number }): XZ => [s.x, s.z]
const along = (o: XZ, u: XZ, s: number, off: number): XZ => [o[0] + u[0] * s + u[1] * off, o[1] + u[1] * s - u[0] * off]

// ── 园路弦（与 core/paths 同源字面量） ─────────────────────────────────────────────

/** #154 末段弦：门楼（北）→ 1849 木屋街 → 魔术城堡路口（南）。 */
const ST_N = P(259.2, 101.6)
const ST_S = P(258.0, 67.3)
const ST_U = unitOf(ST_N, ST_S)

/** 片区门楼：弦上北起 25 %（survey z ≈ 93，木屋街北端外 4.5 m）；局部 +z 朝北迎客，瞭望塔在西（局部 −x）。 */
export const WEST_GATE = {
  at: lerpXZ(ST_N, ST_S, 0.25),
  yaw: Math.atan2(-ST_U[0], -ST_U[1]),
  towerOff: 7.4,
  postOff: 6.6,
  /** 横梁高（叠木塔 9 m × timber 1.2）。 */
  boomY: 6.6,
} as const

const gl = (lx: number, lz: number): XZ => {
  const p = localToWorld(WEST_GATE.at[0], WEST_GATE.at[1], WEST_GATE.yaw, lx, lz)
  return [p.x, p.z]
}

export const CASTLE_IN: XZ = [S.magicCastle.x, S.magicCastle.z + 13]

/**
 * 魔术城堡岩壁 + 城堡实体盒碰撞（place 局部 x ±10.6、z −8.8…2.4：含岩体外沿与后排圆塔）。
 * landmarks.ts 落笔登记与排队迷宫规划预占同一份（朝向 = faceRoad，与 place 一致）。
 */
export function magicCastleBox(): MldObstacle {
  const s = S.magicCastle
  const ry = faceRoad(s.x, s.z, s.r + 4)
  const c = localToWorld(s.x, s.z, ry, 0, -3.2)
  return { kind: 'box', x: c.x, z: c.z, hw: 10.6, hd: 5.6, rot: ry, label: 'magic-castle' }
}
const CASTLE_U = unitOf(CASTLE_IN, ST_S)
/** 轰天雷入口支路折点（#145 → 折点 → 塔脚入口）。 */
export const HTL_BEND = P(248, -106)
const HTL_FROM = P(260.4, -126.7)
export const HTL_IN: XZ = [S.hongtianlei.x + 5, S.hongtianlei.z - 1.2]
/** 轰天雷站台朝向（正面对入口）+ 出口（V2 台阶互换：正前台阶下客，出口朝支路端，局部 (−3.2, 8.4)：flows 与缺省两种围合的出口闸都不压支路端旁的台阶带；左前台阶改上客，入口 E 在其外 (−4.0, 4.0)）。 */
export const HTL_YAW = Math.atan2(HTL_IN[0] - S.hongtianlei.x, HTL_IN[1] - S.hongtianlei.z)
const HTL_EXIT: XZ = (() => { const p = localToWorld(S.hongtianlei.x, S.hongtianlei.z, HTL_YAW, -3.2, 8.4); return [p.x, p.z] })()
const JOURNEY_IN: XZ = [S.magicalJourney.x + 8, S.magicalJourney.z]
/** 梦幻旅程入口支路接 r12 坡道脚（= core/paths 支路；原接点在梦幻高地南缘台面上，翻 3 m 坡道南肩）。 */
const JOURNEY_FROM = P(295.6, -54.5)
/** 梦幻旅程出口：假立面左门外（局部 (−8.2, 8.0)，朝向 = 占地 rot，与 legacy 同系），下车往支路端走 6 m。 */
const JOURNEY_EXIT: XZ = (() => { const s = S.magicalJourney; const p = localToWorld(s.x, s.z, s.rot ?? 0, -8.2, 8.0); return [p.x, p.z] })()
const RAFT_IN: XZ = [S.raftStation.x + 8, S.raftStation.z]
/** 峡谷洞观景口（入口支路端，河道西岸陆地）。 */
export const CANYON_LOOK = P(308, 16)

// ── 主题排队栏（贴设施入口支路；支路过短 / 落点不合格 = null，设施只给入口） ─────────────────────

export type WestQueueId = 'htl' | 'journey' | 'castle'

export const WEST_QUEUES: Readonly<Record<WestQueueId, QueueGroup | null>> = {
  /** 轰天雷：#145 → 折点那段，队头在折点（塔脚入口前 5.6 m），西侧两道。 */
  htl: spurQueueFree(HTL_BEND, HTL_FROM, -1),
  /** 梦幻旅程：入口支路北侧两道。 */
  journey: spurQueueFree(JOURNEY_IN, JOURNEY_FROM, 1),
  /** 魔术城堡：入口支路东侧两道（西侧留给小吃亭 / 长椅）。 */
  castle: spurQueueFree(CASTLE_IN, ST_S, 1, 1.8, 9),
}

export const westQueueLine = (id: WestQueueId): XZ[] => {
  const g = WEST_QUEUES[id]
  return g ? spurSnake(g) : []
}

const queueObstacles = (): MldObstacle[] => {
  const out: MldObstacle[] = []
  for (const id of Object.keys(WEST_QUEUES) as WestQueueId[]) {
    const g = WEST_QUEUES[id]
    if (g) out.push(...queueRailObstacles(g, `west-queue-${id}`))
  }
  return out
}
const QUEUE_OBS = queueObstacles()

// ── 铺装（style/ground.ts 栅格化：0 三角形） ───────────────────────────────────────

const deck = deckById('canyonRafting') as MldLineDeck | undefined

/** 峡谷桥两端落地坪 + 接最近园路的夯土引道（R1b-5 交接：桥头与园路端对不上）。 */
function canyonLandings(): { circles: { x: number; z: number; r: number }[]; lines: { line: XZ[]; half: number }[] } {
  const circles: { x: number; z: number; r: number }[] = []
  const lines: { line: XZ[]; half: number }[] = []
  if (!deck || deck.axis.length < 2) return { circles, lines }
  const ax = deck.axis
  for (const [end, prev] of [[ax[0], ax[1]], [ax[ax.length - 1], ax[ax.length - 2]]] as const) {
    const u = unitOf(prev, end)
    const land: XZ = [end[0] + u[0] * 2.2, end[1] + u[1] * 2.2]
    circles.push({ x: land[0], z: land[1], r: 3.4 })
    const q = nearestOnPaths(land[0], land[1], (kind, d) => kind !== 'bridge' && !d)
    if (q && Math.hypot(q[0] - land[0], q[1] - land[1]) < 26) lines.push({ line: [land, q], half: 2.2 })
  }
  return { circles, lines }
}
const CANYON = canyonLandings()

/** 渠道两端落地坪中心（build 画桥头拴绳木桩用）。 */
export const CANYON_LANDINGS: readonly XZ[] = CANYON.circles.map(c => [c.x, c.z] as XZ)

/**
 * 两层：夯土（road:west，C3 #C9A27A / #B48A5E）铺满木屋街到两侧门廊前沿（半宽 6.4：门廊前沿离街心 ≈ 5.3 m）、
 * 门楼前后、城堡前庭、轰天雷折点广场、峡谷桥头；木栈道（C3 #8A6A48）沿两排门廊连成一条（门廊之间不露草）。
 */
export const WEST_PAVE: readonly LandPaveSet[] = [
  {
    style: 'road:west',
    prio: 2,
    circles: [
      { x: WEST_GATE.at[0], z: WEST_GATE.at[1], r: 8 },
      { x: CASTLE_IN[0], z: CASTLE_IN[1], r: 6.2 },
      { x: HTL_BEND[0], z: HTL_BEND[1], r: 6.5 },
      { x: HTL_IN[0], z: HTL_IN[1], r: 3.6 },
      { x: CANYON_LOOK[0], z: CANYON_LOOK[1], r: 3.8 },
      ...CANYON.circles,
    ],
    lines: [
      { line: [lerpXZ(ST_N, ST_S, 0.12), ST_S], half: 6.4 },
      { line: [ST_S, CASTLE_IN], half: 2.4 },
      { line: [HTL_BEND, HTL_IN], half: 2.4 },
      ...CANYON.lines,
    ],
  },
  {
    style: 'west-boardwalk',
    prio: 3,
    circles: [],
    lines: [
      { line: Pline([[252.4, 63.8], [252.4, 89.2]]), half: 1.25 },
      { line: Pline([[264.6, 67.8], [264.6, 84.6]]), half: 1.25 },
    ],
  },
]

// ── 摆件（survey 字面量 · 木屋街锚核内刚体） ───────────────────────────────────────

export type WestPropKind =
  | 'hitch' | 'barrels' | 'wheel' | 'lamp' | 'trough' | 'cactus' | 'stagecoach' | 'kiosk' | 'bench' | 'spire' | 'boulder' | 'warning'

export interface WestProp {
  readonly kind: WestPropKind
  readonly at: XZ
  /** 局部 +z 朝向（rotation.y）；长件沿局部 x。 */
  readonly yaw: number
  readonly tone?: number
}

/** 落点净空半径（也是圆碰撞半径；长件用 wallBox，见 PROP_LEN）。 */
export const WEST_PROP_R: Readonly<Record<WestPropKind, number>> = {
  hitch: 0.3, barrels: 0.95, wheel: 0.55, lamp: 0.22, trough: 0.5, cactus: 0.9, stagecoach: 2.3, kiosk: 1.7, bench: 0.55, spire: 2.2, boulder: 1.3, warning: 0.15,
}
/** 长件沿局部 x 的长度（wallBox）。 */
const PROP_LEN: Partial<Record<WestPropKind, number>> = { hitch: 3.0, trough: 2.0, bench: 1.8 }

const E = HALF
const W = -HALF

/** 木屋街西排（面东）/ 东排（面西）+ 门楼两侧 + 城堡前庭（西侧，东侧让排队栏）。 */
const RAW_PROPS: readonly WestProp[] = [
  { kind: 'hitch', at: P(254.6, 68.0), yaw: E },
  { kind: 'hitch', at: P(254.6, 85.2), yaw: E },
  { kind: 'hitch', at: P(262.2, 72.0), yaw: W },
  { kind: 'barrels', at: P(252.6, 72.25), yaw: E, tone: 0 },
  { kind: 'barrels', at: P(265.6, 76.25), yaw: W, tone: 1 },
  { kind: 'wheel', at: P(253.5, 76.8), yaw: E },
  { kind: 'wheel', at: P(263.3, 68.8), yaw: W },
  { kind: 'lamp', at: P(254.3, 64.0), yaw: E },
  { kind: 'lamp', at: P(254.3, 77.0), yaw: E },
  { kind: 'lamp', at: P(254.3, 89.6), yaw: E },
  { kind: 'lamp', at: P(262.4, 66.6), yaw: W },
  { kind: 'lamp', at: P(262.4, 79.2), yaw: W },
  { kind: 'lamp', at: P(262.4, 86.2), yaw: W },
  { kind: 'trough', at: P(262.4, 82.4), yaw: W },
  // 驿站马车（STAGE COACH & BANK 1849 合影点）：东排北端外，车辕朝街
  { kind: 'stagecoach', at: P(265.4, 88.6), yaw: W },
  // 门楼外两侧：仙人掌花池 + 丹霞红岩尖（实拍 gate_full / official_wildwest_01）
  { kind: 'cactus', at: gl(-10.6, 3.6), yaw: 0 },
  { kind: 'cactus', at: gl(9.8, 3.4), yaw: 0 },
  { kind: 'spire', at: gl(-13.8, -1.2), yaw: 0.4, tone: 0 },
  { kind: 'spire', at: gl(12.6, 0.8), yaw: -0.3, tone: 1 },
  { kind: 'boulder', at: gl(-11.4, -4.6), yaw: 0.8 },
  // 魔术城堡前庭：支路西侧小吃亭 + 长椅 + 两池仙人掌
  { kind: 'kiosk', at: along(CASTLE_IN, CASTLE_U, 2.0, -5.6), yaw: Math.atan2(CASTLE_U[1], -CASTLE_U[0]), tone: 0 },
  { kind: 'bench', at: along(CASTLE_IN, CASTLE_U, 6.5, -4.2), yaw: Math.atan2(CASTLE_U[1], -CASTLE_U[0]) },
  { kind: 'cactus', at: along(CASTLE_IN, CASTLE_U, 9.0, -4.4), yaw: 0 },
  { kind: 'cactus', at: along(CASTLE_IN, CASTLE_U, 10.5, 5.6), yaw: 0 },
]

/**
 * R4 路边小景（审计 §2 第 5 条「命名节拍加密」）：主路上补齐节拍原本离实物 18–52 m（空节拍），这里在三处空档各放一组实物，
 * 节拍落在主路中线（nearestOnPaths 吸附），实物摆在路肩外（离中线 3.5–6.5 m + 件半径，过 freeSpot）。near 为规划系锚点。
 */
interface RoadStop {
  readonly id: string
  readonly near: XZ
  readonly kind: BeatSpec['kind']
  readonly note: string
  readonly props: readonly WestPropKind[]
}

const ROAD_STOPS: readonly RoadStop[] = [
  { id: 'west.B12c', near: P(283.9, 57.0), kind: 'buy', note: '木屋街南口 · 小吃亭 · 木桶 · 煤油灯柱', props: ['kiosk', 'barrels', 'lamp'] },
  { id: 'west.B13b', near: P(208.0, -4.2), kind: 'look', note: '西部界口 · 马车轮 · 仙人掌 · 煤油灯柱', props: ['wheel', 'cactus', 'lamp'] },
  { id: 'west.B14b', near: P(304.1, -71.8), kind: 'look', note: '峡谷段 · 丹霞红岩尖 · 巨石 · 煤油灯柱', props: ['spire', 'boulder', 'lamp'] },
]

const snapMain = (near: XZ): XZ => nearestOnPaths(near[0], near[1], kind => kind === 'main') ?? near

/** 一组路边实物：绕节拍点按 16 向 × 4 圈找落点，同组件间方位错开 ≥ 0.5 rad；朝向 = 面向主路。 */
function stopProps(st: RoadStop, taken: MldObstacle[]): WestProp[] {
  const at = snapMain(st.near)
  const out: WestProp[] = []
  const used: number[] = []
  st.props.forEach((kind, n) => {
    const r = WEST_PROP_R[kind]
    for (const rad of [3.5, 4.5, 5.5, 6.5]) {
      for (let j = 0; j < 16; j++) {
        const a = (j / 16) * PI * 2
        if (used.some(u => Math.abs(Math.atan2(Math.sin(a - u), Math.cos(a - u))) < 0.5)) continue
        const p: XZ = [at[0] + Math.sin(a) * (rad + r), at[1] + Math.cos(a) * (rad + r)]
        if (zoneAt(p[0], p[1]) !== 'west' || !freeSpot(p[0], p[1], r, 0.3, taken)) continue
        out.push({ kind, at: p, yaw: Math.atan2(at[0] - p[0], at[1] - p[1]), tone: n % 2 })
        taken.push({ kind: 'circle', x: p[0], z: p[1], r, label: `west-${kind}` })
        used.push(a)
        return
      }
    }
  })
  return out
}

/** 轰天雷折点广场一圈（r 7.2，8 向轮转件型；落点不合格自动剔除）。 */
function htlRing(): WestProp[] {
  const kinds: readonly WestPropKind[] = ['lamp', 'barrels', 'cactus', 'bench', 'lamp', 'boulder', 'wheel', 'cactus']
  const out: WestProp[] = []
  kinds.forEach((kind, i) => {
    const a = (i / kinds.length) * PI * 2 + 0.2
    const p: XZ = [HTL_BEND[0] + Math.sin(a) * 7.2, HTL_BEND[1] + Math.cos(a) * 7.2]
    out.push({ kind, at: p, yaw: Math.atan2(HTL_BEND[0] - p[0], HTL_BEND[1] - p[1]) })
  })
  return out
}

function settleProps(): WestProp[] {
  const out: WestProp[] = []
  const taken: MldObstacle[] = [...QUEUE_OBS]
  for (const p of [...RAW_PROPS, ...htlRing()]) {
    const r = WEST_PROP_R[p.kind]
    if (!freeSpot(p.at[0], p.at[1], r, 0.3, taken)) continue
    out.push(p)
    taken.push({ kind: 'circle', x: p.at[0], z: p.at[1], r, label: `west-${p.kind}` })
  }
  for (const st of ROAD_STOPS) out.push(...stopProps(st, taken))
  return out
}

export const WEST_LAYOUT = {
  queues: WEST_QUEUES,
  gate: WEST_GATE,
  props: settleProps(),
  /** D 层：吉祥物在木屋街来回巡游（街心两侧 1.6 m，不上门廊）。 */
  mascotLoop: [P(258.6, 88.0), P(257.0, 80.0), P(257.2, 71.0), P(259.6, 73.0), P(259.8, 84.0)] as readonly XZ[],
} as const

function layoutObstacles(): MldObstacle[] {
  const out: MldObstacle[] = [...QUEUE_OBS]
  for (const p of WEST_LAYOUT.props) {
    const len = PROP_LEN[p.kind]
    if (len) {
      const c = Math.cos(p.yaw)
      const s = Math.sin(p.yaw)
      out.push(wallBox([p.at[0] - (len / 2) * c, p.at[1] + (len / 2) * s], [p.at[0] + (len / 2) * c, p.at[1] - (len / 2) * s], 0.35, `west-${p.kind}`))
      continue
    }
    if (p.kind === 'stagecoach') {
      // 车身沿局部 z（车辕朝街）
      const sn = Math.sin(p.yaw)
      const cs = Math.cos(p.yaw)
      out.push(wallBox([p.at[0] - 2.0 * sn, p.at[1] - 2.0 * cs], [p.at[0] + 2.0 * sn, p.at[1] + 2.0 * cs], 1.05, 'west-stagecoach'))
      continue
    }
    out.push({ kind: 'circle', x: p.at[0], z: p.at[1], r: WEST_PROP_R[p.kind], label: `west-${p.kind}` })
  }
  // 门楼：叠木瞭望塔（井干方木 3.6 m 见方，角距 2.5）+ 东立柱
  const t = gl(-WEST_GATE.towerOff, 0)
  out.push({ kind: 'circle', x: t[0], z: t[1], r: 2.4, label: 'west-gate-tower' })
  const q = gl(WEST_GATE.postOff, 0)
  out.push({ kind: 'circle', x: q[0], z: q[1], r: 0.45, label: 'west-gate-post' })
  return out
}

// ── 招牌（C3 原文） ───────────────────────────────────────────────────────────────

const SIGNS: readonly SignSpec[] = [
  { key: 'west.bank1849', lines: [{ text: 'STAGE COACH & BANK 1849', script: 'en' }], px: [512, 96], style: 'wood-board', lit: true, ref: `${REF}west_street_baidu_01.jpg` },
  { key: 'west.magicCastle', lines: [{ text: '魔术城堡', script: 'sc' }], px: [256, 64], style: 'wood-board', lit: true, ref: `${REF}official_wildwest_05.jpg` },
  { key: 'west.hongtianlei', lines: [{ text: '轰天雷', script: 'sc' }], px: [256, 64], style: 'custom', lit: true, ref: `${REF}vr720_08_hongtianlei_and_magical_journey.jpg` },
  { key: 'west.journey', lines: [{ text: '梦幻旅程', script: 'sc' }, { text: 'MAGICAL JOURNEY', script: 'en' }], px: [512, 128], style: 'custom', lit: true, ref: `${REF}vr720_08_hongtianlei_and_magical_journey.jpg` },
  { key: 'west.noClimb', lines: [{ text: '禁止攀爬', script: 'sc' }], px: [256, 64], style: 'warning', lit: false, ref: `${REF}official_wildwest_08.jpg` },
  // 桥头牌（C3「跨水桥梁」卡原文；片区归属按 PROTOTYPE-VISUAL-BIBLE，图集格见 atlas/signs.ts）
  { key: 'west.canyonBridge', lines: [{ text: '峡谷桥', script: 'sc' }], px: [256, 64], style: 'wood-board', lit: false, ref: `${REF}vr720_07_canyon_rafting.jpg` },
]

// ── 设施（排队 → 人群模拟） ───────────────────────────────────────────────────────────

function attraction(id: WestQueueId, name: string, kind: AttractionSpec['kind'], site: string, entrance: XZ, exit: XZ, capacity: number, cycleS: number, thrill: AttractionSpec['thrill']): AttractionSpec {
  const queue = westQueueLine(id)
  return { id: `west.${id}`, name, land: 'west', kind, site, entrance: queue[0] ?? entrance, exit, queue, capacity, cycleS, thrill }
}

const ATTRACTIONS: readonly AttractionSpec[] = [
  { ...attraction('htl', '轰天雷', 'ride', 'hongtianlei', HTL_BEND, HTL_EXIT, 16, 44, 3), entrance: [213.1230, -24.9439] },
  { ...attraction('journey', '梦幻旅程', 'ride', 'magicalJourney', JOURNEY_IN, JOURNEY_EXIT, 24, 240, 1), entrance: [241, -13] },
  { ...attraction('castle', '魔术城堡', 'show', 'magicCastle', CASTLE_IN, CASTLE_IN, 40, 300, 0), entrance: [219, 67] },
]

// ── 体验节拍 ───────────────────────────────────────────────────────────────────

const NAMED_BEATS: readonly BeatSpec[] = [
  { id: 'west.B11', at: gl(0, 3), kind: 'photo', note: '叠木瞭望塔门楼 · 横梁木牌 · 蓝三角旗 · 红岩尖' },
  { id: 'west.B12', at: P(261.6, 88.6), kind: 'photo', note: 'STAGE COACH & BANK 1849 · 驿站马车' },
  { id: 'west.B12b', at: P(258.4, 76.0), kind: 'buy', note: '1849 木屋街 · 假立面门廊 · 拴马栏' },
  { id: 'west.B13', at: along(CASTLE_IN, CASTLE_U, 1.5, 0), kind: 'play', note: '魔术城堡 · 红岩瀑布' },
  { id: 'west.B14', at: CANYON_LOOK, kind: 'look', note: '大峡谷岩洞 · 漂流艇冲浪' },
  { id: 'west.B15', at: RAFT_IN, kind: 'look', note: '漂流站 · 圆形橡皮艇' },
  { id: 'west.B16', at: HTL_BEND, kind: 'play', note: '轰天雷图腾塔 · 自由落体尖叫' },
  { id: 'west.B16b', at: JOURNEY_IN, kind: 'play', note: '梦幻旅程黄城堡' },
  // R4：路边小景（实物见 ROAD_STOPS / WEST_LAYOUT.props）
  ...ROAD_STOPS.map(st => ({ id: st.id, at: snapMain(st.near), kind: st.kind, note: st.note })),
]

const mapRing = (ring: readonly XZ[]): XZ[] => ring.map(([x, z]) => P(x, z))

const PAL = MLD_LAND_PALETTE.west
const K_HTL = rideHeightK('hongtianlei')

export const WEST_SPEC: LandSpec = {
  id: 'west',
  family: 'western',
  palette: PAL,
  // C3：假立面 ×1.3、招牌 ×1.3、木构 ×1.2；height = 轰天雷锚点 k（塔高 30 k）
  exaggeration: { height: K_HTL, roofOverhang: 1.15, eaveCurl: 1, sign: 1.3, trim: 1.2, prop: 1.2 },
  bounds: mapRing([[238, 85], [310, 85], [335, 20], [325, -30], [300, -62], [290, -118], [232, -118], [226, -80], [246, -40], [238, 20], [238, 62]]),
  clusters: [
    { id: 'street', center: P(258, 62), radius: 30, reflect: false, cast: true, landmarks: ['westGate', 'westStreet', 'magicCastle'] },
    // 簇参数与旧注册表一致（reflect 会加镜面代理 DC，R1b-6a 不增）
    { id: 'canyon', center: P(300, 4), radius: 25, reflect: false, cast: true, landmarks: ['canyonCave'] },
    { id: 'thunder', center: P(253, -96), radius: 26, reflect: false, cast: true, landmarks: ['hongtianlei', 'magicalJourney'] },
  ],
  landmarks: [
    {
      id: 'hongtianlei', name: '轰天雷', tier: 1, site: S.hongtianlei, heightM: 30 * K_HTL,
      signs: ['west.hongtianlei', 'west.noClimb'], refs: [`${REF}vr720_08_hongtianlei_and_magical_journey.jpg`, `${REF}official_wildwest_01.jpg`],
    },
    {
      id: 'magicalJourney', name: '梦幻旅程', tier: 2, site: S.magicalJourney, heightM: 12.7,
      signs: ['west.journey'], refs: [`${REF}vr720_08_hongtianlei_and_magical_journey.jpg`],
    },
    {
      id: 'magicCastle', name: '魔术城堡', tier: 2, site: S.magicCastle, heightM: 16 * rideHeightK('magicCastle'),
      signs: ['west.magicCastle'], refs: [`${REF}official_wildwest_05.jpg`, `${REF}baidu_verified_west_02.jpg`],
    },
    {
      id: 'westStreet', name: 'STAGE COACH & BANK 1849', tier: 3, site: { x: P(258.5, 76.5)[0], z: P(258.5, 76.5)[1], hw: 13, hd: 14, rot: 0 }, heightM: 8.3,
      signs: ['west.bank1849'], refs: [`${REF}west_street_baidu_01.jpg`, `${REF}mld_street_detail_02.jpg`],
    },
    {
      id: 'westGate', name: '美国西部', tier: 2, site: { x: WEST_GATE.at[0], z: WEST_GATE.at[1], hw: 8, hd: 2, rot: WEST_GATE.yaw }, heightM: 11,
      signs: ['west.noClimb'], refs: [`${REF}gate_full_baidu_04.jpg`, `${REF}official_wildwest_01.jpg`],
    },
    {
      id: 'canyonCave', name: '峡谷桥', tier: 3, site: S.canyonCave, heightM: 9,
      signs: [], refs: [`${REF}vr720_07_canyon_rafting.jpg`, `${REF}west_canyon_baidu_07.jpg`],
    },
  ],
  signs: SIGNS,
  paving: [
    { pattern: 'rammed-earth', colors: PAL.ground, scaleM: 1, area: { line: [lerpXZ(ST_N, ST_S, 0.12), ST_S], half: 6.4 }, priority: 2 },
    { pattern: 'planks', colors: [0x8a6a48, 0x7a5a3c, 0x9a7a56], scaleM: 0.3, area: { line: Pline([[252.4, 63.8], [252.4, 89.2]]), half: 1.25 }, priority: 3 },
    { pattern: 'planks', colors: [0x8a6a48, 0x7a5a3c, 0x9a7a56], scaleM: 0.3, area: { line: Pline([[264.6, 67.8], [264.6, 84.6]]), half: 1.25 }, priority: 3 },
    { pattern: 'rammed-earth', colors: PAL.ground, scaleM: 1, area: { circle: HTL_BEND, r: 6.5 }, priority: 2 },
  ],
  flora: [
    { kind: 'cactus', perHa: 8, where: 'roadside', spacingM: 10, scale: [0.9, 1.3] },
  ],
  dressing: [
    { kind: 'bench', variant: 'wood' },
    { kind: 'flag', variant: 'pennant' },
  ],
  attractions: ATTRACTIONS,
  // 轰天雷尖叫已在 ride-phase.bigRideSounds（BIG_RIDE_SCREAM.hongtianlei），这里不重复
  sounds: [
    { id: 'west.htl-machine', kind: 'machine', at: xz(S.hongtianlei), y: 2, radiusM: 34, gain: 0.2 },
    { id: 'west.raft-water', kind: 'water', at: xz(S.raftStation), y: 0.3, radiusM: 30, gain: 0.22 },
    { id: 'west.waterfall', kind: 'water', at: xz(S.magicCastle), y: 4, radiusM: 26, gain: 0.2 },
    { id: 'west.canyon-splash', kind: 'splash', at: xz(S.canyonCave), y: 0.5, radiusM: 40, gain: 0.26, everyS: [7, 15] },
    { id: 'west.journey-whistle', kind: 'whistle', at: xz(S.magicalJourney), y: 5, radiusM: 42, gain: 0.18, everyS: [35, 60] },
    { id: 'west.birds', kind: 'bird', at: P(258, 50), y: 6, radiusM: 30, gain: 0.14, everyS: [8, 18] },
    { id: 'west.insects', kind: 'insects', at: P(250, -60), y: 0.5, radiusM: 36, gain: 0.12, nightOnly: true },
  ],
  bgm: { mood: 'banjo', bpm: 100, gain: 0.3, nightMood: 'banjo' },
  lights: [
    ...RAW_PROPS.filter(p => p.kind === 'lamp').map(p => ({ kind: 'gas-lamp' as const, at: p.at, y: 3.1, color: 0xffb54a, sizeM: 1.2, flicker: 0.12 })),
    { kind: 'torch', at: gl(-WEST_GATE.towerOff, 0), y: 8.2, color: 0xffb54a, sizeM: 1.6, flicker: 0.2 },
    { kind: 'flood', at: xz(S.magicCastle), y: 5, color: 0x8fd8ff, sizeM: 8 },
    { kind: 'pool', at: xz(S.canyonCave), y: 1, color: 0x5ad0ff, sizeM: 5 },
    { kind: 'chase', at: xz(S.hongtianlei), y: 6, color: 0xffe08a, sizeM: 1.2 },
    ...[0, 1, 2].map(i => ({ kind: 'window' as const, at: P(247, 68 + i * 8.5), y: 2.1, color: PAL.nightWarm, sizeM: 2 })),
  ],
  stamps: [
    { id: 'west.gate', land: 'west', name: '美国西部', at: gl(0, 3), radiusM: 7, landmark: 'westGate' },
    { id: 'west.htl', land: 'west', name: '轰天雷', at: HTL_BEND, radiusM: 7, landmark: 'hongtianlei' },
    { id: 'west.castle', land: 'west', name: '魔术城堡', at: CASTLE_IN, radiusM: 6, landmark: 'magicCastle' },
  ],
  vistas: [
    { from: lerpXZ(ST_N, ST_S, 0.05), landmark: 'westGate', halfAngleDeg: 12, lengthM: 20 },
    { from: lerpXZ(ST_N, ST_S, 0.4), landmark: 'magicCastle', halfAngleDeg: 9, lengthM: 34 },
    { from: HTL_FROM, landmark: 'hongtianlei', halfAngleDeg: 10, lengthM: 30 },
  ],
  beats: fillRoadBeats('west', NAMED_BEATS, '拴马栏 · 木桶 · 油灯柱'),
  obstacles: layoutObstacles(),
  crowd: {
    perHa: 110,
    linger: [lerpXZ(ST_N, ST_S, 0.55), gl(0, -3), along(CASTLE_IN, CASTLE_U, 3, -2.6), along(HTL_BEND, unitOf(HTL_BEND, HTL_FROM), 0, 4.2), CANYON_LOOK],
    draw: 1.3,
  },
}
