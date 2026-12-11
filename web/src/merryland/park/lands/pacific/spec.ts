// @frame plan
/**
 * 南太平洋 片区卡（L0 纯数据 · R1b-6b，照 pirate/spec.ts 结构）。
 *
 * 坐标：设施落点取 contract.MLD_SITES（蹦极跳 / 南洋礼堂 / 破浪过山车各自锚核平移，飞艇冲浪组 D_SURF）；入口支路两端与
 * core/paths STATIC_CONNECTORS 同源。招牌只录 C3 原文：蹦极跳 · 飞艇冲浪 · 破浪过山车 · 镭射战船。
 * 实拍：.research-idok644/refs/06_south_pacific/*（baidu_verified_bungee_01 前倾图腾塔、mld_europe_1_09 茅草 A 字山花亭 +
 * 竹栏 + 彩绘柱、official_pacific_04 破浪过山车、official_pacific_01 镭射战船、official_pacific_09 泼水广场棕榈遮阳伞）。
 *
 * 版式（PACIFIC_LAYOUT）：#16 北段 tiki 图腾门（×1.2）；各入口小广场 tiki 火把 / 图腾柱 / 冲浪板立牌 / 草裙摊 / 茅草伞 /
 * 火山石 / 竹栏 / 扶桑花；排队栏优先贴入口支路（与海盗村同法），不行再 queueNear 自找段。
 */
import { MLD_SITES, wallBox, type MldObstacle } from '../../../contract.ts'
import { MLD_LAND_PALETTE } from '../../style/palette.ts'
import type { XZ } from '../../survey.ts'
import { P, Pline } from '../../plan.ts'
import { fillRoadBeats } from '../beats.ts'
import { rideHeightK } from '../../life/ride-phase.ts'
import { queueRailObstacles, spurSnake, type QueueGroup } from '../queues.ts'
import { freeSpot, gatePosts, lerpXZ, nearShotCamera, queueMid, queueNear, spurQueueFree, walkableLoop } from '../placing.ts'
import { PIRATE_QUEUES } from '../pirate/spec.ts'
import type { LandPaveSet } from '../pave.ts'
import { RELIEF_CONES } from '../../relief.ts'
import type { AttractionSpec, BeatSpec, LandSpec, SignSpec } from '../../core/types.ts'

const REF = '.research-idok644/refs/06_south_pacific/'
const S = MLD_SITES
const PI = Math.PI
const xz = (s: { readonly x: number; readonly z: number }): XZ => [s.x, s.z]

// ── 入口（与 core/paths 同源） ─────────────────────────────────────────────────────

export type PacificGateId = 'bungee' | 'surf' | 'surfRock' | 'coaster' | 'laser' | 'hall'

interface Spur {
  readonly entrance: XZ
  readonly from: XZ
}

export const PACIFIC_SPURS: Readonly<Record<PacificGateId, Spur>> = {
  bungee: { entrance: [S.bungee.x + S.bungee.r + 2, S.bungee.z], from: P(105.2, -15.5) },
  surf: { entrance: [S.surfStation.x + S.surfStation.hw + 2, S.surfStation.z], from: P(143.2, -52.4) },
  surfRock: { entrance: [S.surfRock.x + 5, S.surfRock.z], from: P(137.2, -75.1) },
  // IDOK-644：站房 25 m 长，入口改在站房西北角（面朝北侧东西向园路，站外 ≥ 8 m 净空）
  coaster: { entrance: [S.coasterStation.x - S.coasterStation.hw + 1.5, S.coasterStation.z - S.coasterStation.hd - 3], from: [S.coasterStation.x - S.coasterStation.hw + 1.5, S.coasterStation.z - S.coasterStation.hd - 7] },
  // IDOK-644：西岸木栈码头入口（出口在码头南端另设）
  laser: { entrance: [S.laserPool.x - S.laserPool.r - 3.5, S.laserPool.z + 2.6], from: P(96.2, 45.0) },
  hall: { entrance: [S.islandHall.x + 9, S.islandHall.z], from: P(99.3, 30) },
}

/** #16 北段（蹦极跳支路口 → 海盗村方向）：tiki 图腾门落在这一段。 */
const R16_NORTH: readonly XZ[] = Pline([[105.2, -15.5], [103.9, -18.3], [101.3, -23.7], [95.0, -29.9]])
/** #16 南段（礼堂 → 镭射战船 → 南端），吉祥物巡游线取弦点。 */
const R16_SOUTH: readonly XZ[] = Pline([[104.6, 4.4], [96.2, 45.0], [92.7, 72.6]])

export const PACIFIC_GATE = gatePosts(R16_NORTH, 5, 26, 4.0, 0.75)

// ── 主题排队栏 ─────────────────────────────────────────────────────────────────────

export type PacificQueueId = 'bungee' | 'surf' | 'coaster'

const PIRATE_MIDS: XZ[] = Object.values(PIRATE_QUEUES).flatMap(g => (g ? [queueMid(g)] : []))

/** 先贴入口支路（队头在设施口），糊机位 / 与已排段重叠就改 queueNear 在 30 m 内自找主路 / 支路直段。 */
function queueFor(spur: Spur, target: XZ, taken: XZ[]): QueueGroup | null {
  const okGroup = (g: QueueGroup | null): g is QueueGroup => {
    if (!g) return false
    const m = queueMid(g)
    const half = (g.s1 - g.s0) / 2
    if (nearShotCamera(m[0], m[1], half)) return false
    return !taken.some(p => Math.hypot(p[0] - m[0], p[1] - m[1]) < half + 7)
  }
  const spurG = spurQueueFree(spur.entrance, spur.from, 1, 1.95, 9)
  const g = okGroup(spurG) ? spurG : queueNear(target, 30, 9, taken, 'pacific') ?? queueNear(target, 22, 9, taken)
  if (g) taken.push(queueMid(g))
  return g
}

function settleQueues(): Readonly<Record<PacificQueueId, QueueGroup | null>> {
  const taken = [...PIRATE_MIDS]
  return {
    bungee: queueFor(PACIFIC_SPURS.bungee, xz(S.bungee), taken),
    surf: queueFor(PACIFIC_SPURS.surf, xz(S.surfStation), taken),
    coaster: queueFor(PACIFIC_SPURS.coaster, xz(S.coasterStation), taken),
  }
}

export const PACIFIC_QUEUES = settleQueues()

export const pacificQueueLine = (id: PacificQueueId): XZ[] => {
  const g = PACIFIC_QUEUES[id]
  return g ? spurSnake(g) : []
}

const QUEUE_OBS: MldObstacle[] = (Object.keys(PACIFIC_QUEUES) as PacificQueueId[]).flatMap(id => {
  const g = PACIFIC_QUEUES[id]
  return g ? queueRailObstacles(g, `pacific-queue-${id}`) : []
})

// ── 铺装（红褐石板 + 沙） ─────────────────────────────────────────────────────────

const PLAZA_R: Readonly<Record<PacificGateId, number>> = { bungee: 4, surf: 5, surfRock: 4, coaster: 3.5, laser: 3, hall: 5.5 }

export const PACIFIC_PAVE: readonly LandPaveSet[] = [
  {
    style: 'pacific-slab',
    prio: 3,
    circles: [
      ...(Object.keys(PACIFIC_SPURS) as PacificGateId[]).map(id => ({ x: PACIFIC_SPURS[id].entrance[0], z: PACIFIC_SPURS[id].entrance[1], r: PLAZA_R[id] })),
      ...(PACIFIC_GATE ? [{ x: PACIFIC_GATE.at[0], z: PACIFIC_GATE.at[1], r: 5.5 }] : []),
    ],
    lines: [
      ...(Object.keys(PACIFIC_SPURS) as PacificGateId[]).map(id => ({ line: [PACIFIC_SPURS[id].entrance, PACIFIC_SPURS[id].from] as XZ[], half: 2.0 })),
      ...volcanoPave(),
    ],
  },
]

/** §20 火山登顶步道（同 relief 步道中线，石板半宽 2.0，两侧 0.2 m 让给压顶矮墙；外拐角补短铺装）+ 观景台一圈石板环（火山口沿外到台沿）。 */
function volcanoPave(): { line: XZ[]; half: number }[] {
  const out: { line: XZ[]; half: number }[] = []
  for (const c of RELIEF_CONES) {
    if (c.trail) {
      const line = c.trail.line
      out.push({ line: line.map(p => [p[0], p[1]] as XZ), half: 2.0 })
      // 方角平台外拐角补铺：原折线转弯是圆角（半宽 2.0），矮墙内角在离折点 1.72√2 ≈ 2.43 m 处；
      // 沿外角方向 (u1 − u2) × 0.707 外伸 1 m + half 1.5，盖到 2.50 m 且侧向 2.21 m 贴齐步道边
      for (let i = 1; i + 1 < line.length; i++) {
        const a = line[i - 1]
        const b = line[i]
        const d = line[i + 1]
        const l1 = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1
        const l2 = Math.hypot(d[0] - b[0], d[1] - b[1]) || 1
        const u1x = (b[0] - a[0]) / l1
        const u1z = (b[1] - a[1]) / l1
        const u2x = (d[0] - b[0]) / l2
        const u2z = (d[1] - b[1]) / l2
        const q: XZ = [b[0] + (u1x - u2x) * 0.707, b[1] + (u1z - u2z) * 0.707]
        out.push({ line: [[b[0], b[1]], q], half: 1.5 })
      }
    }
    const deckR = c.tiers[c.tiers.length - 1][0]
    const r = (c.crater.r + deckR) / 2 + 0.05
    const ring: XZ[] = []
    for (let k = 0; k <= 20; k++) ring.push([c.x + r * Math.cos((k / 20) * Math.PI * 2), c.z + r * Math.sin((k / 20) * Math.PI * 2)])
    out.push({ line: ring, half: (deckR - c.crater.r) / 2 - 0.2 })
  }
  return out
}

// ── 摆件 ─────────────────────────────────────────────────────────────────────────

export type PacificPropKind = 'tiki-torch' | 'totem' | 'surfboards' | 'grass-stall' | 'parasol' | 'boulder' | 'bamboo-fence' | 'hibiscus' | 'bench'

export interface PacificProp {
  readonly kind: PacificPropKind
  readonly at: XZ
  readonly yaw: number
  readonly tone?: number
}

export const PACIFIC_PROP_R: Readonly<Record<PacificPropKind, number>> = {
  'tiki-torch': 0.2, totem: 0.55, surfboards: 0.8, 'grass-stall': 1.7, parasol: 1.3, boulder: 1.0, 'bamboo-fence': 0.35, hibiscus: 0.8, bench: 0.55,
}

const RING: readonly { readonly at: XZ; readonly r: number; readonly kinds: readonly PacificPropKind[] }[] = [
  ...(PACIFIC_GATE ? [{ at: PACIFIC_GATE.at, r: 6.2, kinds: ['tiki-torch', 'hibiscus', 'surfboards', 'tiki-torch', 'boulder', 'parasol'] as PacificPropKind[] }] : []),
  { at: PACIFIC_SPURS.bungee.entrance, r: 6.0, kinds: ['tiki-torch', 'surfboards', 'totem', 'bamboo-fence', 'tiki-torch', 'hibiscus', 'boulder'] },
  { at: PACIFIC_SPURS.surf.entrance, r: 5.6, kinds: ['tiki-torch', 'bamboo-fence', 'surfboards', 'grass-stall', 'tiki-torch', 'boulder'] },
  { at: PACIFIC_SPURS.surfRock.entrance, r: 5.0, kinds: ['tiki-torch', 'boulder', 'hibiscus', 'tiki-torch'] },
  { at: PACIFIC_SPURS.coaster.entrance, r: 6.5, kinds: ['tiki-torch', 'boulder', 'totem', 'bamboo-fence', 'parasol', 'tiki-torch', 'hibiscus', 'grass-stall'] },
  { at: PACIFIC_SPURS.laser.entrance, r: 5.2, kinds: ['tiki-torch', 'parasol', 'surfboards', 'hibiscus', 'bench'] },
  { at: PACIFIC_SPURS.hall.entrance, r: 6.0, kinds: ['tiki-torch', 'totem', 'parasol', 'hibiscus', 'bench', 'tiki-torch'] },
]

const RING_DR = [0, 1.2, -1.0, 2.4, 3.6] as const
const RING_DA = [0, 0.22, -0.22, 0.45, -0.45] as const

function settleProps(): PacificProp[] {
  const out: PacificProp[] = []
  const taken: MldObstacle[] = [...QUEUE_OBS]
  if (PACIFIC_GATE) for (const [x, z] of PACIFIC_GATE.posts) taken.push({ kind: 'circle', x, z, r: 0.9, label: 'pacific-gate' })
  RING.forEach((g, gi) => {
    g.kinds.forEach((kind, i) => {
      const a0 = (i / g.kinds.length) * PI * 2 + gi * 0.47
      const r = PACIFIC_PROP_R[kind]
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
      taken.push({ kind: 'circle', x: at[0], z: at[1], r, label: `pacific-${kind}` })
    })
  })
  return out
}

const PROPS = settleProps()

export const PACIFIC_LAYOUT = {
  queues: PACIFIC_QUEUES,
  spurs: PACIFIC_SPURS,
  gate: PACIFIC_GATE,
  props: PROPS,
  /** D 层：吉祥物在 #16 南段（礼堂 ↔ 镭射战船 ↔ 南端）来回。 */
  mascotLoop: walkableLoop([
    lerpXZ(R16_SOUTH[0], R16_SOUTH[1], 0.55), lerpXZ(R16_SOUTH[0], R16_SOUTH[1], 0.75), R16_SOUTH[1],
    lerpXZ(R16_SOUTH[1], R16_SOUTH[2], 0.3), lerpXZ(R16_SOUTH[1], R16_SOUTH[2], 0.55),
  ]),
} as const

function layoutObstacles(): MldObstacle[] {
  const out: MldObstacle[] = [...QUEUE_OBS]
  if (PACIFIC_GATE) for (const [x, z] of PACIFIC_GATE.posts) out.push({ kind: 'circle', x, z, r: 0.7, label: 'pacific-tiki-gate' })
  for (const p of PROPS) {
    if (p.kind === 'bench' || p.kind === 'bamboo-fence') {
      const c = Math.cos(p.yaw)
      const s = Math.sin(p.yaw)
      const h = p.kind === 'bench' ? 0.9 : 1.4
      out.push(wallBox([p.at[0] - h * c, p.at[1] + h * s], [p.at[0] + h * c, p.at[1] - h * s], 0.3, `pacific-${p.kind}`))
      continue
    }
    // 茅草伞只挡伞杆 + 底座
    out.push({ kind: 'circle', x: p.at[0], z: p.at[1], r: p.kind === 'parasol' ? 0.35 : PACIFIC_PROP_R[p.kind], label: `pacific-${p.kind}` })
  }
  return out
}

// ── 招牌（C3 原文） ───────────────────────────────────────────────────────────────

const SIGNS: readonly SignSpec[] = [
  { key: 'pacific.bungee', lines: [{ text: '蹦极跳', script: 'sc' }], px: [256, 64], style: 'wood-board', lit: true, ref: `${REF}baidu_verified_bungee_01.jpg` },
  { key: 'pacific.surf', lines: [{ text: '飞艇冲浪', script: 'sc' }], px: [256, 64], style: 'wood-board', lit: true, ref: `${REF}pacific_zone_baidu_03.jpg` },
  { key: 'pacific.coaster', lines: [{ text: '破浪过山车', script: 'sc' }], px: [320, 64], style: 'custom', lit: true, ref: `${REF}official_pacific_04.jpg` },
  { key: 'pacific.laser', lines: [{ text: '镭射战船', script: 'sc' }], px: [256, 64], style: 'custom', lit: true, ref: `${REF}official_pacific_01.jpg` },
  // 桥头牌（C3「跨水桥梁」卡原文；片区归属按 PROTOTYPE-VISUAL-BIBLE，图集格见 atlas/signs.ts）
  { key: 'pacific.rainbow', lines: [{ text: '彩虹桥', script: 'sc' }], px: [256, 64], style: 'custom', lit: false, ref: `${REF}pacific_bungee_baidu_09.jpg` },
]

// ── 设施 ─────────────────────────────────────────────────────────────────────────

function attraction(id: PacificQueueId, name: string, site: string, spur: Spur, capacity: number, cycleS: number, thrill: AttractionSpec['thrill'], exit: XZ = spur.entrance): AttractionSpec {
  const queue = pacificQueueLine(id)
  return { id: `pacific.${id}`, name, land: 'pacific', kind: 'ride', site, entrance: queue[0] ?? spur.entrance, exit, queue, capacity, cycleS, thrill }
}

/** IDOK-644 出口（与入口分开，lands/pacific/rides.ts 的出口闸门同位）。 */
export const PACIFIC_EXITS = {
  bungee: [S.bungee.x + S.bungee.r + 2.1, S.bungee.z - 3.2],
  surf: [S.surfStation.x + S.surfStation.hw + 1.5, S.surfStation.z + 5],
  // V2 台阶互换（12-06）：入口走东台阶（x 164）、出口走西台阶（x 156.5，让开 x 157 立柱）；出口闸在西台阶脚正北 ≈ 2 m
  coaster: [S.coasterStation.x - 0.5, S.coasterStation.z - S.coasterStation.hd - 4],
  laser: [S.laserPool.x - S.laserPool.r - 3.5, S.laserPool.z - 3.4],
} as const satisfies Record<string, XZ>

const ATTRACTIONS: readonly AttractionSpec[] = [
  { ...attraction('bungee', '蹦极跳', 'bungee', PACIFIC_SPURS.bungee, 2, 30, 3, PACIFIC_EXITS.bungee), entrance: [86, 47] },
  { ...attraction('surf', '飞艇冲浪', 'surfStation', PACIFIC_SPURS.surf, 16, 50, 2, PACIFIC_EXITS.surf), entrance: [114, 21] },
  { ...attraction('coaster', '破浪过山车', 'coasterStation', PACIFIC_SPURS.coaster, 16, 71, 3, PACIFIC_EXITS.coaster), entrance: [164, 78.6] },
  { id: 'pacific.laser', name: '镭射战船', land: 'pacific', kind: 'ride', site: 'laserPool', entrance: [97, 92], exit: PACIFIC_EXITS.laser, queue: [], capacity: 8, cycleS: 60, thrill: 1 },
]

// ── 体验节拍 ───────────────────────────────────────────────────────────────────

const NAMED_BEATS: readonly BeatSpec[] = [
  { id: 'pacific.B30', at: PACIFIC_SPURS.bungee.entrance, kind: 'photo', note: '60° 前倾波利尼西亚图腾蹦极塔 · 跳客下坠' },
  { id: 'pacific.B31', at: PACIFIC_SPURS.surf.entrance, kind: 'play', note: '飞艇冲浪 · 火山礁滑道巨浪 · 红燕尾叉旗茅草亭' },
  { id: 'pacific.B32', at: PACIFIC_SPURS.surfRock.entrance, kind: 'look', note: '冲浪池边看浪花' },
  { id: 'pacific.B33', at: PACIFIC_SPURS.coaster.entrance, kind: 'photo', note: '破浪过山车红黑蒸汽机车 · 铁锈棕双轨' },
  { id: 'pacific.B34', at: PACIFIC_SPURS.laser.entrance, kind: 'play', note: '镭射战船 · 黄黑战船墨绿石池' },
  { id: 'pacific.B35', at: PACIFIC_SPURS.hall.entrance, kind: 'rest', note: '白墙薄荷绿顶南洋礼堂 · 山花门廊 · 白柱回廊 · 屋脊小亭' },
  ...(PACIFIC_GATE ? [{ id: 'pacific.B36', at: PACIFIC_GATE.at, kind: 'photo' as const, note: 'tiki 图腾门' }] : []),
  // R4：过山车外圈 / 西弯 / 南口命名节拍（主路命名节拍最远 53.5 → 19.9 m，沿路补齐节拍归零）。站点均在本区主路上、可走。
  { id: 'pacific.B37', at: [78.5, 24.2], kind: 'look', note: '主路西弯 · 仰看 50 m 前倾图腾蹦极塔' },
  { id: 'pacific.B38', at: [152.0, 31.6], kind: 'look', note: '破浪过山车外圈北段 · 铁锈棕双轨贴路掠过' },
  { id: 'pacific.B39', at: [175.6, 54.0], kind: 'look', note: '破浪过山车外圈东弯 · 车厢压弯掠过' },
  { id: 'pacific.B39b', at: [140.3, 105.0], kind: 'photo', note: '破浪过山车外圈南段 · 红黑蒸汽机车与双轨同框' },
  { id: 'pacific.B35b', at: [86.7, 121.0], kind: 'look', note: '南太平洋南口 · 北望南洋礼堂薄荷绿顶与蹦极塔' },
  // §21：火山登顶步道进园路图后，观景台（步道终点 = paths VOLCANO_DECK_REF 节点）做驻足点，游客上山在台上停留张望。
  { id: 'pacific.B40', at: [38, 94], kind: 'look', note: '火山观景台 · 西望中央湖 · 东北望过山车' },
]

const mapRing = (ring: readonly XZ[]): XZ[] => ring.map(([x, z]) => P(x, z))

const PAL = MLD_LAND_PALETTE.pacific
const K_BUNGEE = rideHeightK('bungee')

export const PACIFIC_SPEC: LandSpec = {
  id: 'pacific',
  family: 'polynesian',
  palette: PAL,
  // C3：茅草檐 ×1.4 · 图腾柱 ×1.2 · 叉旗 ×1.3；height = 蹦极塔锚点 k
  exaggeration: { height: K_BUNGEE, roofOverhang: 1.4, eaveCurl: 1, sign: 1.2, trim: 1.2, prop: 1.3 },
  bounds: mapRing([[70, -40], [120, -95], [160, -80], [190, 20], [185, 95], [110, 110], [80, 70], [70, 0]]),
  clusters: [
    { id: 'bungee', center: P(92, -15), radius: 17, reflect: true, cast: true, landmarks: ['bungee'] },
    { id: 'surf', center: P(125, -60), radius: 21, reflect: false, cast: true, landmarks: ['surfRock', 'surfStation', 'surfPool'] },
    { id: 'coaster', center: P(160, 50), radius: 28, reflect: false, cast: true, landmarks: ['coasterStation', 'laserPool'] },
    { id: 'hall', center: P(84, 30), radius: 20, reflect: true, cast: true, landmarks: ['islandHall'] },
  ],
  landmarks: [
    { id: 'bungee', name: '蹦极跳', tier: 1, site: S.bungee, heightM: 50 * K_BUNGEE, signs: ['pacific.bungee'], refs: [`${REF}baidu_verified_bungee_01.jpg`, `${REF}pacific_bungee_baidu_03.jpg`] },
    { id: 'surfStation', name: '飞艇冲浪', tier: 2, site: S.surfStation, heightM: 9, signs: ['pacific.surf'], refs: [`${REF}mld_europe_1_09.jpg`, `${REF}baidu_verified_airship_02.jpg`] },
    { id: 'surfRock', name: '飞艇冲浪', tier: 2, site: S.surfRock, heightM: 15, signs: [], refs: [`${REF}baidu_verified_airship_01.jpg`, `${REF}mld_nine_arch_02.jpg`] },
    { id: 'coasterStation', name: '破浪过山车', tier: 1, site: S.coasterStation, heightM: 21 * rideHeightK('coasterStation'), signs: ['pacific.coaster'], refs: [`${REF}official_pacific_04.jpg`, `${REF}mld_aerial_2_02.jpg`] },
    { id: 'laserPool', name: '镭射战船', tier: 3, site: S.laserPool, heightM: 2, signs: ['pacific.laser'], refs: [`${REF}official_pacific_01.jpg`] },
    { id: 'islandHall', name: '南太平洋', tier: 2, site: S.islandHall, heightM: 9.5 * rideHeightK('islandHall'), signs: [], refs: [`${REF}pacific_bungee_baidu_07.jpg`, `${REF}pacific_zone_baidu_05.jpg`] },
  ],
  signs: SIGNS,
  paving: [
    { pattern: 'flagstone-grid', colors: [0x9a4e36, 0x8a4430, 0xe6d3a8], scaleM: 0.9, area: { circle: PACIFIC_SPURS.bungee.entrance, r: 5.5 }, priority: 3 },
    { pattern: 'flagstone-grid', colors: [0x9a4e36, 0x8a4430, 0xe6d3a8], scaleM: 0.9, area: { circle: PACIFIC_SPURS.coaster.entrance, r: 6 }, priority: 3 },
    { pattern: 'sand', colors: [0xe6d3a8, 0xd8c294], scaleM: 1, area: { line: R16_SOUTH, half: 3 }, priority: 2 },
  ],
  flora: [
    { kind: 'palm', perHa: 14, where: 'roadside', spacingM: 7, scale: [0.95, 1.3] },
    { kind: 'banana', perHa: 6, where: 'roadside', spacingM: 9, scale: [0.9, 1.2] },
    { kind: 'flowerbed', perHa: 4, where: 'roadside', spacingM: 14, scale: [0.9, 1.1], palette: [0xe02a2a, 0xf28a2a, 0xf4d36a] },
  ],
  dressing: [
    { kind: 'parasol', variant: 'thatch' },
    { kind: 'bench', variant: 'wood' },
  ],
  attractions: ATTRACTIONS,
  // 蹦极 / 过山车尖叫已在 ride-phase.bigRideSounds（BIG_RIDE_SCREAM.bungee / coaster），这里不重复
  sounds: [
    { id: 'pacific.surf-splash', kind: 'splash', at: xz(S.surfPool), y: 1, radiusM: 46, gain: 0.3, everyS: [5, 11] },
    { id: 'pacific.surf-lift', kind: 'chain-lift', at: xz(S.surfRock), y: 8, radiusM: 30, gain: 0.12, everyS: [9, 15] },
    { id: 'pacific.coaster-chain', kind: 'chain-lift', at: [S.coasterStation.x, S.coasterStation.z - 10], y: 10, radiusM: 50, gain: 0.18, everyS: [18, 26] },
    { id: 'pacific.bungee-winch', kind: 'machine', at: xz(S.bungee), y: 3, radiusM: 26, gain: 0.12 },
    { id: 'pacific.laser-water', kind: 'water', at: xz(S.laserPool), y: 0, radiusM: 30, gain: 0.18 },
    { id: 'pacific.gulls', kind: 'gull', at: xz(S.islandHall), y: 12, radiusM: 60, gain: 0.16, everyS: [6, 14] },
    { id: 'pacific.insects', kind: 'insects', at: PACIFIC_SPURS.hall.entrance, y: 0.5, radiusM: 34, gain: 0.1, nightOnly: true },
  ],
  bgm: { mood: 'island', bpm: 88, gain: 0.3, nightMood: 'island' },
  lights: [
    ...PROPS.filter(p => p.kind === 'tiki-torch').map(p => ({ kind: 'torch' as const, at: p.at, y: 2.3, color: 0xff7a2a, sizeM: 1.3, flicker: 0.35 })),
    { kind: 'pool', at: xz(S.surfPool), y: 0, color: 0x4fc3e8, sizeM: 6 },
    { kind: 'pool', at: xz(S.laserPool), y: 0, color: 0x2fa58a, sizeM: 5 },
    { kind: 'chase', at: [S.coasterStation.x, S.coasterStation.z - 10], y: 6, color: 0xffd27a, sizeM: 0.3 },
    { kind: 'window', at: xz(S.islandHall), y: 2.6, color: 0xffe2a8, sizeM: 1.2 },
  ],
  stamps: [
    { id: 'pacific.bungee', land: 'pacific', name: '蹦极跳', at: PACIFIC_SPURS.bungee.entrance, radiusM: 7, landmark: 'bungee' },
    { id: 'pacific.surf', land: 'pacific', name: '飞艇冲浪', at: PACIFIC_SPURS.surf.entrance, radiusM: 6, landmark: 'surfStation' },
    { id: 'pacific.coaster', land: 'pacific', name: '破浪过山车', at: PACIFIC_SPURS.coaster.entrance, radiusM: 7, landmark: 'coasterStation' },
  ],
  vistas: [
    { from: R16_SOUTH[1], landmark: 'bungee', halfAngleDeg: 12, lengthM: 60 },
    { from: PACIFIC_SPURS.coaster.from, landmark: 'coasterStation', halfAngleDeg: 12, lengthM: 30 },
  ],
  beats: fillRoadBeats('pacific', NAMED_BEATS, 'tiki 火把 · 冲浪板 · 茅草伞'),
  obstacles: layoutObstacles(),
  crowd: {
    perHa: 100,
    linger: [PACIFIC_SPURS.surfRock.entrance, PACIFIC_SPURS.hall.entrance, PACIFIC_SPURS.laser.entrance, R16_SOUTH[1]],
    draw: 1.25,
  },
}
