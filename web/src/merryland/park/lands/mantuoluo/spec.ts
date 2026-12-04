// @frame plan
/**
 * 曼佗罗园 片区卡（L0 纯数据 · R1b-6b，照 pirate/spec.ts 结构）。
 *
 * 坐标：#19 湖岸路是 survey 字面量逐点 P() 的直弦（与 core/paths 同源）；月老堤 = terrain.yuelaoCauseLine()（#19 尾 3 点 →
 * 月老阁登岛口 → 岛心，半宽 CAUSE_WALK_HALF，R1b-6b 必修 1/2）；游湖码头 + 跳板 = contract.MLD_DECKS 矩形栈台（必修 3）。
 * 招牌只录 C3 原文：风雨侗桥 · 月老阁 · 福满云天 · 游湖码头（无「曼佗罗园」图集键 → 堡门只挂无字绿匾）。
 * 实拍：.research-idok644/refs/08_bridges_linghu_mandala/*（mld_mandala_1_03 白石圆塔堡门、mld_mandala_1_08 白栏长堤、
 * mld_boat_fuman_02 福满云天、official_mandala_01 古画舫、mld_mandala_1_06 风雨侗桥）。
 *
 * 版式（MANTUOLUO_LAYOUT）：#19 起点白石圆塔堡门 + 湖岸石灯笼 / 美人靠 / 竹篱 / 红挂灯柱（×1.3）/ 太湖石 / 茶花丛；
 * 堤头月老姻缘树（红绸）；月老阁排队 = 登岛口单列（堤面只够单列，不设栏）；福满云天走 queueNear 自找段。全园最静的区。
 */
import { MLD_CRUISE_GANGWAY, MLD_SITES, localToWorld, wallBox, type MldObstacle } from '../../../contract.ts'
import { MLD_LAND_PALETTE } from '../../style/palette.ts'
import type { XZ } from '../../survey.ts'
import { P, Pline } from '../../plan.ts'
import { CAUSE_WALK_HALF, yuelaoCauseLine } from '../../terrain.ts'
import { cruiseWalkLine, getPathQuery } from '../../core/paths.ts'
import { fillRoadBeats } from '../beats.ts'
import { queueRailObstacles, spurSnake, type QueueGroup } from '../queues.ts'
import { freeSpot, gatePosts, lerpXZ, queueNear, walkableLoop } from '../placing.ts'
import type { LandPaveSet } from '../pave.ts'
import type { AttractionSpec, BeatSpec, LandSpec, SignSpec } from '../../core/types.ts'
import { rideHeightK } from '../../life/ride-phase.ts'

const REF = '.research-idok644/refs/08_bridges_linghu_mandala/'
const S = MLD_SITES
const PI = Math.PI
const xz = (s: { readonly x: number; readonly z: number }): XZ => [s.x, s.z]

// ── 湖岸路 / 入口（与 core/paths 同源字面量） ────────────────────────────────────────

/** #19 湖岸路（风雨侗桥西北桥头 → 福满云天山脚 → 月老堤）。 */
export const R19: readonly XZ[] = Pline([
  [-114.9, -146.2], [-132.1, -155.9], [-145.6, -167.2], [-149.5, -181.0], [-149.8, -197.2], [-147.9, -214.9], [-139.3, -226.5],
  [-128.7, -235.3], [-116.0, -240.3], [-114.0, -248.0], [-114.9, -263.5], [-118.2, -275.1], [-117.9, -286.1], [-117.0, -300.3],
])
/** 月老堤（规划系折线，末点 = 岛心）。 */
export const CAUSE: readonly XZ[] = yuelaoCauseLine()
/** 月老阁登岛口（core/paths 栈道终点）。 */
export const YUELAO_LANDING: XZ = [S.yuelao.x, S.yuelao.z + 5.1]
/** 堤头（#19 尾 3 点之首，陆上）。 */
export const CAUSE_HEAD: XZ = CAUSE.length > 2 ? CAUSE[0] : R19[R19.length - 3]
/** 福满云天支路（#19 [-147.9,-214.9] → 阁前 7.6 m）。 */
const FUMAN_FOOT = P(-147.9, -214.9)
const FUMAN_ENT: XZ = [S.fumanyuntian.x + 7.6, S.fumanyuntian.z]

/**
 * 游湖码头跳板陆端（contract 跳板线形栈道陆端往码头内收 0.8 m，仍在跳板面上）+ 跳板根（码头内沿外 0.6 m）。
 * R1b-6c：码头靠曼佗罗东岸，跳板朝岸（GW.side = −1），陆端经 core/paths.cruiseWalkLine 接园路。
 */
const CP = S.cruisePier
const GW = MLD_CRUISE_GANGWAY
const cpLocal = (lz: number): XZ => {
  const w = localToWorld(CP.x, CP.z, CP.rot ?? 0, 0, GW.side * lz)
  return [w.x, w.z]
}
export const PIER_LAND: XZ = cpLocal((CP.hd ?? 2) + GW.reach - 0.8)
const PIER_ROOT: XZ = cpLocal((CP.hd ?? 2) + 0.6)

/** 堡门：#19 起点往里 4–26 m 找两柱都落陆地的一处（白石圆塔 + 方柱，门洞跨路）。 */
export const MANTUOLUO_GATE = gatePosts(R19, 4, 26, 4.1, 1.7)

// ── 排队 ─────────────────────────────────────────────────────────────────────────

export type MantuoluoQueueId = 'fuman'

export const MANTUOLUO_QUEUES: Readonly<Record<MantuoluoQueueId, QueueGroup | null>> = {
  fuman: queueNear(FUMAN_ENT, 34, 8, [], 'mantuoluo') ?? queueNear(FUMAN_ENT, 24, 8),
}

const QUEUE_OBS: MldObstacle[] = (Object.keys(MANTUOLUO_QUEUES) as MantuoluoQueueId[]).flatMap(id => {
  const g = MANTUOLUO_QUEUES[id]
  return g ? queueRailObstacles(g, `mantuoluo-queue-${id}`) : []
})

/** 折线上自末点倒退 d 米处（月老阁单列排队用）。 */
function backAlong(line: readonly XZ[], d: number): { at: XZ; u: XZ } {
  let left = d
  for (let i = line.length - 1; i > 0; i--) {
    const [bx, bz] = line[i]
    const [ax, az] = line[i - 1]
    const L = Math.hypot(bx - ax, bz - az)
    if (L < 1e-6) continue
    const u: XZ = [(bx - ax) / L, (bz - az) / L]
    if (left <= L) return { at: [bx - u[0] * left, bz - u[1] * left], u }
    left -= L
  }
  const [ax, az] = line[0]
  const [bx, bz] = line[1]
  const L = Math.max(1e-6, Math.hypot(bx - ax, bz - az))
  return { at: line[0], u: [(bx - ax) / L, (bz - az) / L] }
}

/** 堤上到登岛口为止的一段（去掉登岛口 → 岛心）。 */
const CAUSE_WALK: readonly XZ[] = CAUSE.length > 2 ? CAUSE.slice(0, CAUSE.length - 1) : [CAUSE_HEAD, YUELAO_LANDING]

/** 月老阁：登岛口沿堤倒退单列（偏堤右 1.1 m，堤面半宽 2.8 → 左侧留 ≥ 1.7 m 通行）；只取不落水、离园路图 ≤ 4.4 m 的点。 */
function yuelaoQueue(): XZ[] {
  const q = getPathQuery()
  const out: XZ[] = []
  for (const d of [1.2, 2.8, 4.4, 6.0]) {
    const { at, u } = backAlong(CAUSE_WALK, d)
    const off = Math.min(1.1, CAUSE_WALK_HALF - 1.6)
    const p: XZ = [at[0] + u[1] * off, at[1] - u[0] * off]
    const hit = q.nearest(p[0], p[1], 20)
    if (!hit || hit.dist > 4.4) break
    out.push(p)
  }
  return out.length >= 2 ? out : []
}

const YUELAO_QUEUE = yuelaoQueue()

/** 画舫：跳板中线单列（陆端 → 码头沿）；离园路图 > 4.4 m（跳板不在图上）则不排，只给入口点。 */
function cruiseQueue(): XZ[] {
  const q = getPathQuery()
  const pts = [0.15, 0.45, 0.75].map(t => lerpXZ(PIER_LAND, PIER_ROOT, t))
  return pts.every(p => {
    const hit = q.nearest(p[0], p[1], 20)
    return hit && hit.dist <= 4.4
  }) ? pts : []
}

const CRUISE_QUEUE = cruiseQueue()

/** 跳板陆端 → 园路的步行连接线（园路图同源；铺卵石、两侧不种树）。 */
export const CRUISE_LINK: readonly XZ[] | null = cruiseWalkLine()

// ── 铺装（青石板湖岸路 + 卵石小广场） ─────────────────────────────────────────────

export const MANTUOLUO_PAVE: readonly LandPaveSet[] = [
  {
    style: 'mantuoluo-pebble',
    prio: 3,
    circles: [
      { x: CAUSE_HEAD[0], z: CAUSE_HEAD[1], r: 5 },
      { x: FUMAN_ENT[0], z: FUMAN_ENT[1], r: 5.5 },
      { x: PIER_LAND[0], z: PIER_LAND[1], r: 3.5 },
      ...(MANTUOLUO_GATE ? [{ x: MANTUOLUO_GATE.at[0], z: MANTUOLUO_GATE.at[1], r: 5 }] : []),
    ],
    lines: [
      { line: [FUMAN_FOOT, FUMAN_ENT], half: 2.0 },
      { line: CAUSE_WALK, half: CAUSE_WALK_HALF - 0.4 },
      ...(CRUISE_LINK ? [{ line: CRUISE_LINK, half: 1.5 }] : []),
    ],
  },
]

// ── 摆件 ─────────────────────────────────────────────────────────────────────────

export type MantuoluoPropKind = 'stone-lantern' | 'meirenkao' | 'bamboo-fence' | 'lantern-post' | 'wish-tree' | 'taihu-rock' | 'camellia' | 'kiosk'

export interface MantuoluoProp {
  readonly kind: MantuoluoPropKind
  readonly at: XZ
  readonly yaw: number
  readonly tone?: number
}

export const MANTUOLUO_PROP_R: Readonly<Record<MantuoluoPropKind, number>> = {
  'stone-lantern': 0.45, meirenkao: 0.6, 'bamboo-fence': 0.35, 'lantern-post': 0.25, 'wish-tree': 2.0, 'taihu-rock': 0.9, camellia: 0.8, kiosk: 1.7,
}

const R19_MID = (i: number): XZ => lerpXZ(R19[i], R19[i + 1], 0.5)

const RING: readonly { readonly at: XZ; readonly r: number; readonly kinds: readonly MantuoluoPropKind[] }[] = [
  ...(MANTUOLUO_GATE ? [{ at: MANTUOLUO_GATE.at, r: 6.4, kinds: ['stone-lantern', 'camellia', 'lantern-post', 'stone-lantern', 'bamboo-fence', 'taihu-rock'] as MantuoluoPropKind[] }] : []),
  { at: R19_MID(2), r: 4.6, kinds: ['meirenkao', 'stone-lantern', 'lantern-post', 'bamboo-fence'] },
  { at: R19_MID(4), r: 4.6, kinds: ['lantern-post', 'camellia', 'meirenkao', 'stone-lantern'] },
  { at: FUMAN_ENT, r: 6.2, kinds: ['stone-lantern', 'taihu-rock', 'lantern-post', 'stone-lantern', 'camellia', 'meirenkao', 'kiosk'] },
  { at: R19_MID(7), r: 4.6, kinds: ['bamboo-fence', 'lantern-post', 'stone-lantern', 'meirenkao'] },
  { at: CAUSE_HEAD, r: 6.0, kinds: ['wish-tree', 'stone-lantern', 'lantern-post', 'meirenkao', 'stone-lantern', 'camellia', 'lantern-post'] },
  { at: PIER_LAND, r: 4.8, kinds: ['lantern-post', 'stone-lantern', 'lantern-post', 'taihu-rock', 'meirenkao'] },
]

const RING_DR = [0, 1.2, -1.0, 2.4, 3.6] as const
const RING_DA = [0, 0.22, -0.22, 0.45, -0.45] as const

function settleProps(): MantuoluoProp[] {
  const out: MantuoluoProp[] = []
  const taken: MldObstacle[] = [...QUEUE_OBS]
  if (MANTUOLUO_GATE) for (const [x, z] of MANTUOLUO_GATE.posts) taken.push({ kind: 'circle', x, z, r: 1.8, label: 'mantuoluo-gate' })
  RING.forEach((g, gi) => {
    g.kinds.forEach((kind, i) => {
      const a0 = (i / g.kinds.length) * PI * 2 + gi * 0.61
      const r = MANTUOLUO_PROP_R[kind]
      let at: XZ | null = null
      search: for (const dr of RING_DR) {
        for (const da of RING_DA) {
          const a = a0 + da
          const p: XZ = [g.at[0] + Math.sin(a) * (g.r + dr), g.at[1] + Math.cos(a) * (g.r + dr)]
          if (freeSpot(p[0], p[1], r, 0.3, taken)) {
            at = p
            break search
          }
        }
      }
      if (!at) return
      out.push({ kind, at, yaw: Math.atan2(g.at[0] - at[0], g.at[1] - at[1]), tone: (gi + i) % 3 })
      taken.push({ kind: 'circle', x: at[0], z: at[1], r, label: `mantuoluo-${kind}` })
    })
  })
  return out
}

const PROPS = settleProps()

export const MANTUOLUO_LAYOUT = {
  queues: MANTUOLUO_QUEUES,
  gate: MANTUOLUO_GATE,
  props: PROPS,
  /** D 层：吉祥物在 #19 福满云天山脚 ↔ 月老堤头段来回（只取可走的弦点，贴岸点剔除）。 */
  mascotLoop: walkableLoop([R19[5], R19_MID(5), R19[6], R19_MID(6), R19[7], R19_MID(7), R19[8], R19_MID(8)]),
} as const

function layoutObstacles(): MldObstacle[] {
  const out: MldObstacle[] = [...QUEUE_OBS]
  if (MANTUOLUO_GATE) {
    const [a, c] = MANTUOLUO_GATE.posts
    out.push({ kind: 'circle', x: a[0], z: a[1], r: 1.75, label: 'mantuoluo-gate-tower' })
    out.push({ kind: 'circle', x: c[0], z: c[1], r: 0.95, label: 'mantuoluo-gate-pier' })
  }
  for (const p of PROPS) {
    if (p.kind === 'meirenkao' || p.kind === 'bamboo-fence') {
      const c = Math.cos(p.yaw)
      const s = Math.sin(p.yaw)
      const h = p.kind === 'meirenkao' ? 1.0 : 1.4
      out.push(wallBox([p.at[0] - h * c, p.at[1] + h * s], [p.at[0] + h * c, p.at[1] - h * s], 0.3, `mantuoluo-${p.kind}`))
      continue
    }
    out.push({ kind: 'circle', x: p.at[0], z: p.at[1], r: p.kind === 'wish-tree' ? 0.6 : MANTUOLUO_PROP_R[p.kind], label: `mantuoluo-${p.kind}` })
  }
  return out
}

// ── 招牌（C3 原文） ───────────────────────────────────────────────────────────────

const SIGNS: readonly SignSpec[] = [
  { key: 'mantuoluo.windRain', lines: [{ text: '风雨侗桥', script: 'sc' }], px: [256, 64], style: 'gold-frame-plaque', lit: true, ref: `${REF}mld_mandala_1_06.jpg` },
  { key: 'mantuoluo.yuelao', lines: [{ text: '月老阁', script: 'sc' }], px: [256, 64], style: 'gold-frame-plaque', lit: true, ref: `${REF}mld_europe_1_02.jpg` },
  { key: 'mantuoluo.fuman', lines: [{ text: '福满云天', script: 'sc' }], px: [256, 64], style: 'gold-frame-plaque', lit: true, ref: `${REF}mld_boat_fuman_02.jpg` },
  { key: 'mantuoluo.cruise', lines: [{ text: '游湖码头', script: 'sc' }], px: [256, 64], style: 'wood-board', lit: true, ref: `${REF}official_mandala_01.jpg` },
]

// ── 设施 ─────────────────────────────────────────────────────────────────────────

const fumanQueue = (): XZ[] => {
  const g = MANTUOLUO_QUEUES.fuman
  return g ? spurSnake(g) : []
}

const ATTRACTIONS: readonly AttractionSpec[] = [
  { id: 'mantuoluo.yuelao', name: '月老阁', land: 'mantuoluo', kind: 'walkthrough', site: 'yuelao', entrance: YUELAO_QUEUE[0] ?? YUELAO_LANDING, exit: YUELAO_LANDING, queue: YUELAO_QUEUE, capacity: 12, cycleS: 45, thrill: 0 },
  { id: 'mantuoluo.fuman', name: '福满云天', land: 'mantuoluo', kind: 'walkthrough', site: 'fumanyuntian', entrance: fumanQueue()[0] ?? FUMAN_ENT, exit: FUMAN_ENT, queue: fumanQueue(), capacity: 20, cycleS: 60, thrill: 0 },
  { id: 'mantuoluo.cruise', name: '游湖码头', land: 'mantuoluo', kind: 'transport', site: 'cruisePier', entrance: CRUISE_QUEUE[0] ?? PIER_LAND, exit: PIER_LAND, queue: CRUISE_QUEUE, capacity: 24, cycleS: 240, thrill: 0 },
]

// ── 体验节拍 ───────────────────────────────────────────────────────────────────

const NAMED_BEATS: readonly BeatSpec[] = [
  { id: 'mantuoluo.B40', at: CAUSE_HEAD, kind: 'photo', note: '月老堤头 · 姻缘树红绸 · 白栏长堤望湖心岛月老阁' },
  { id: 'mantuoluo.B41', at: YUELAO_LANDING, kind: 'photo', note: '月老阁黑瓦对称殿阁 · 汉白玉台基（阁前合影）' },
  { id: 'mantuoluo.B42', at: FUMAN_ENT, kind: 'photo', note: '福满云天三层黑瓦方阁 · 翼角起翘 · 炭黑圆柱回廊 · 黑底金字匾' },
  { id: 'mantuoluo.B43', at: R19_MID(4), kind: 'rest', note: '美人靠 · 垂柳临水' },
  { id: 'mantuoluo.B44', at: R19[1], kind: 'look', note: '风雨侗桥五亭（西北桥头回望）' },
  ...(MANTUOLUO_GATE ? [{ id: 'mantuoluo.B45', at: MANTUOLUO_GATE.at, kind: 'photo' as const, note: '白石圆塔堡门 · 绿匾' }] : []),
  // R4 B3：原补齐节拍 road-1（-90.7, -120.1）改为命名节拍，落在 R19 第 7 段路边带实物圈中心
  { id: 'mantuoluo.B46', at: R19_MID(7), kind: 'rest', note: '堤前湖岸 · 美人靠 · 石灯笼 · 红挂灯柱 · 竹篱' },
  { id: 'mantuoluo.B47', at: PIER_LAND, kind: 'play', note: '游湖码头 · 红灯笼登船口 · 黄瓦古画舫靠泊' },
]

const mapRing = (ring: readonly XZ[]): XZ[] => ring.map(([x, z]) => P(x, z))

const PAL = MLD_LAND_PALETTE.mantuoluo

export const MANTUOLUO_SPEC: LandSpec = {
  id: 'mantuoluo',
  family: 'garden',
  palette: PAL,
  // C3：侗桥亭檐 ×1.3 · 挂灯 ×1.3；其余克制（全园最静的区）
  exaggeration: { height: rideHeightK('fumanyuntian'), roofOverhang: 1.3, eaveCurl: 1.2, sign: 1.1, trim: 1.1, prop: 1.3 },
  bounds: mapRing([[-108, -138], [-160, -150], [-215, -200], [-205, -255], [-150, -330], [-60, -345], [20, -378], [28, -345], [-85, -290], [-98, -160]]),
  clusters: [
    { id: 'yuelao', center: P(-124.3, -313.1), radius: 24, reflect: true, cast: true, landmarks: ['yuelao'] },
    { id: 'fuman', center: P(-194.6, -212.5), radius: 24, reflect: false, cast: true, landmarks: ['fumanyuntian'] },
    { id: 'pier', center: xz(S.cruisePier), radius: 20, reflect: true, cast: true, landmarks: ['cruisePier'] },
  ],
  landmarks: [
    { id: 'yuelao', name: '月老阁', tier: 2, site: S.yuelao, heightM: 8.2, signs: ['mantuoluo.yuelao'], refs: [`${REF}mld_europe_1_02.jpg`, `${REF}mld_mandala_1_08.jpg`] },
    { id: 'fumanyuntian', name: '福满云天', tier: 2, site: S.fumanyuntian, heightM: 17.7 * rideHeightK('fumanyuntian'), signs: ['mantuoluo.fuman'], refs: [`${REF}mld_boat_fuman_02.jpg`, `${REF}mld_mandala_1_05.jpg`] },
    { id: 'cruisePier', name: '游湖码头', tier: 3, site: S.cruisePier, heightM: 3, signs: ['mantuoluo.cruise'], refs: [`${REF}official_mandala_01.jpg`, `${REF}mld_mandala_1_02.jpg`] },
  ],
  signs: SIGNS,
  paving: [
    { pattern: 'bluestone', colors: PAL.ground, scaleM: 0.6, area: { line: R19, half: 2.6 }, priority: 2 },
    { pattern: 'pebble', colors: [0x8a8f88, 0x6e7470, 0x9a9e96], scaleM: 0.2, area: { line: CAUSE_WALK, half: CAUSE_WALK_HALF - 0.4 }, priority: 3 },
    { pattern: 'pebble', colors: [0x8a8f88, 0x6e7470, 0x9a9e96], scaleM: 0.2, area: { circle: FUMAN_ENT, r: 5.5 }, priority: 3 },
  ],
  flora: [
    { kind: 'maple', perHa: 6, where: 'roadside', spacingM: 10, scale: [0.9, 1.25] },
    { kind: 'willow', perHa: 5, where: 'roadside', spacingM: 12, scale: [1.0, 1.3] },
    { kind: 'camellia', perHa: 14, where: 'land', spacingM: 5, scale: [0.8, 1.1] },
    { kind: 'bamboo', perHa: 4, where: 'land', spacingM: 8, scale: [0.9, 1.2] },
  ],
  dressing: [
    { kind: 'bench', variant: 'stone' },
    { kind: 'lamp', variant: 'palace' },
  ],
  attractions: ATTRACTIONS,
  sounds: [
    { id: 'mantuoluo.yuelao-chime', kind: 'chime', at: xz(S.yuelao), y: 4, radiusM: 26, gain: 0.16, everyS: [8, 18] },
    { id: 'mantuoluo.lake', kind: 'water', at: lerpXZ(CAUSE_HEAD, YUELAO_LANDING, 0.5), y: 0, radiusM: 34, gain: 0.2 },
    { id: 'mantuoluo.birds', kind: 'bird', at: xz(S.fumanyuntian), y: 8, radiusM: 46, gain: 0.18, everyS: [4, 10] },
    { id: 'mantuoluo.oars', kind: 'splash', at: xz(S.cruisePier), y: 0, radiusM: 28, gain: 0.14, everyS: [6, 14] },
    { id: 'mantuoluo.bell', kind: 'gong', at: FUMAN_ENT, y: 6, radiusM: 70, gain: 0.12, everyS: [40, 80] },
    { id: 'mantuoluo.bridge-chime', kind: 'chime', at: R19[1], y: 4, radiusM: 24, gain: 0.12, everyS: [14, 30] },
    { id: 'mantuoluo.insects', kind: 'insects', at: R19_MID(5), y: 0.5, radiusM: 36, gain: 0.12, nightOnly: true },
  ],
  bgm: { mood: 'guqin', bpm: 68, gain: 0.26, nightMood: 'guqin' },
  lights: [
    ...PROPS.filter(p => p.kind === 'lantern-post').map(p => ({ kind: 'lantern' as const, at: p.at, y: 2.5, color: 0xff4a30, sizeM: 1.17, flicker: 0.12 })),
    ...PROPS.filter(p => p.kind === 'stone-lantern').map(p => ({ kind: 'lantern' as const, at: p.at, y: 1.05, color: 0xffb060, sizeM: 0.6, flicker: 0.08 })),
    { kind: 'lantern-string', at: CAUSE_HEAD, y: 1.6, color: 0xff4a30, sizeM: 1.17, flicker: 0.1, line: CAUSE_WALK },
    { kind: 'window', at: xz(S.yuelao), y: 3.2, color: 0xffc070, sizeM: 1.4 },
    { kind: 'window', at: xz(S.fumanyuntian), y: 6, color: 0xffd08a, sizeM: 1.6 },
  ],
  stamps: [
    { id: 'mantuoluo.yuelao', land: 'mantuoluo', name: '月老阁', at: YUELAO_LANDING, radiusM: 6, landmark: 'yuelao' },
    { id: 'mantuoluo.fuman', land: 'mantuoluo', name: '福满云天', at: FUMAN_ENT, radiusM: 7, landmark: 'fumanyuntian' },
    { id: 'mantuoluo.cruise', land: 'mantuoluo', name: '游湖码头', at: PIER_LAND, radiusM: 6, landmark: 'cruisePier' },
  ],
  vistas: [
    { from: CAUSE_HEAD, landmark: 'yuelao', halfAngleDeg: 12, lengthM: 30 },
    { from: R19[4], landmark: 'fumanyuntian', halfAngleDeg: 10, lengthM: 24 },
  ],
  beats: fillRoadBeats('mantuoluo', NAMED_BEATS, '石灯笼 · 美人靠 · 红挂灯'),
  obstacles: layoutObstacles(),
  crowd: {
    perHa: 60,
    // 月老堤中段 / 登岛口加驻足：湖心岛在园区最远端，原权重下机位 27 只剩 1 人（宿主 11-30 实测）。
    linger: [CAUSE_HEAD, FUMAN_ENT, R19_MID(4), R19[1], ...(CAUSE.length > 3 ? [CAUSE[1], CAUSE[2]] : [])],
    draw: 1.15,
  },
}
