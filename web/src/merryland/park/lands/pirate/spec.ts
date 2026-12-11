// @frame plan
/**
 * 海盗村 片区卡（L0 纯数据 · R1b-6a，照 china/spec.ts 结构）。
 *
 * 坐标：survey 字面量经 P() / Pline() 映入规划系（石堡 / 骷髅岩 / 惊涛骇浪 / 港口餐厅同一锚核刚体平移 D_PIRATE）；
 * #151 村道是逐点 P() 的直弦，与 core/paths 同源。招牌只录 C3 原文：海盗船（红立体字）· 惊涛骇浪 · 港口餐厅。
 * 实拍：.research-idok644/refs/05_pirate_village/*。
 *
 * 版式（PIRATE_LAYOUT）：#151 村道整幅鹅卵石 + 各入口小广场（木桶 / 系缆桩 / 渔网 / 海盗旗 / 火把柱 / 铁炮 / 船锚 / 宝箱合影点轮转）；
 * 海盗船：6 孔白拱平台南半边是候船区（contract 平台向南加宽），上客闸 / 出口闸都在船身南侧台面上，排队迷宫铺在台面；
 * 惊涛骇浪：排队迷宫在入口对面、村道以南的空地上（摆件不进 STORM_QUEUE_YARD）。
 */
import { MLD_SITES, localToWorld, wallBox, type MldObstacle } from '../../../contract.ts'
import { MLD_LAND_PALETTE } from '../../style/palette.ts'
import type { XZ } from '../../survey.ts'
import { P, Pline } from '../../plan.ts'
import { fillRoadBeats } from '../beats.ts'
import { PIRATE_CYCLE, rideHeightK } from '../../life/ride-phase.ts'
import { queueRailObstacles, spurSnake, type QueueGroup } from '../queues.ts'
import { freeSpot, lerpXZ, spurQueueFree } from '../placing.ts'
import type { LandPaveSet } from '../pave.ts'
import type { AttractionSpec, BeatSpec, LandSpec, SignSpec } from '../../core/types.ts'

const REF = '.research-idok644/refs/05_pirate_village/'
const S = MLD_SITES
const PI = Math.PI
const xz = (s: { readonly x: number; readonly z: number }): XZ => [s.x, s.z]

// ── 村道 / 入口（与 core/paths 同源字面量） ─────────────────────────────────────────

/** #151 村道（#149 南口 → 港口餐厅 → 石堡 → 骷髅岩 → #149 北口）。 */
const R151: readonly XZ[] = Pline([[42.3, -99.3], [32.7, -97.1], [22.2, -86.9], [29.7, -84.4], [39.1, -81.4], [48, -78.9], [54.4, -76.5]])
/** 海盗村栈道接 #149 的路口（core/paths 支路 [51.7,-81.85] → [55,-84]）。 */
export const BOARDWALK_FOOT = P(51.7, -81.85)
const BOARDWALK_LAND = P(55, -84)

export type PirateGateId = 'castle' | 'skull' | 'storm' | 'harbor'

interface Spur {
  readonly entrance: XZ
  readonly from: XZ
}

export const PIRATE_SPURS: Readonly<Record<PirateGateId, Spur>> = {
  castle: { entrance: [S.pirateCastle.x, S.pirateCastle.z - 8], from: P(29.7, -84.4) },
  skull: { entrance: [S.skullRock.x, S.skullRock.z - 8], from: P(48.0, -78.9) },
  storm: { entrance: [S.stormWaves.x, S.stormWaves.z + 7], from: P(39.1, -81.4) },
  harbor: { entrance: [S.harborRestaurant.x, S.harborRestaurant.z - 6], from: P(22.2, -86.9) },
}

// ── 主题排队栏 ─────────────────────────────────────────────────────────────────────

export type PirateQueueId = 'ship' | 'storm'

/**
 * 旧版装饰排队栏（排上迷宫的项目不画、碰撞让位给迷宫）。
 * 海盗船：排队改在白拱平台台面上的迷宫（见 SHIP_GATE），岸上不再设栏 → null；
 * 惊涛骇浪：入口北侧次路一小段（队头离入口 3.8 m），规划系坐标，不再过 P()。
 */
export const PIRATE_QUEUES: Readonly<Record<PirateQueueId, QueueGroup | null>> = {
  ship: null,
  storm: spurQueueFree([46.5, -21.2], [54, -18.5], 1, 2.2, 8),
}

// ── 海盗船候船区（白拱平台南半边） ─────────────────────────────────────────────────

const SHIP = S.pirateShip
const K_SHIP = rideHeightK('pirateShip')
/** 船位局部 (lx, lz) → 世界（局部 +z = 平台加宽的候船区一侧）。 */
const shipLocal = (lx: number, lz: number): XZ => {
  const p = localToWorld(SHIP.x, SHIP.z, SHIP.rot ?? 0, lx, lz)
  return [p.x, p.z]
}
/** 上客闸：船身南侧居中偏东，离船位外沿 0.8 m（摆臂外挂耳 z ±2.85，船位半深 3.2）。 */
const SHIP_GATE: XZ = shipLocal(1.5, (SHIP.hd ?? 0) + 0.8)
/** 出口闸：同侧偏西，下船后沿平台园路回栈道。 */
const SHIP_EXIT: XZ = shipLocal(-6, (SHIP.hd ?? 0) + 0.8)

// ── 惊涛骇浪排队（入口闸隔村道正对的空地） ───────────────────────────────────────

/**
 * 上客闸：设施自带的东南入口闸门（rides.ts stormStatic：34° 闸门、基台半径 5.4 m），闸外 0.6 m。
 * 出口仍是正南闸门外的入口支路口（PIRATE_SPURS.storm.entrance）。
 */
const STORM_GATE: XZ = (() => {
  const a = (34 * PI) / 180
  const r = 5.4 + 0.6
  return [S.stormWaves.x + Math.sin(a) * r, S.stormWaves.z + Math.cos(a) * r]
})()

/**
 * 惊涛骇浪排队迷宫场地：入口闸南面隔村道，石堡东墙与骷髅岩支路之间的空地（规划系坐标，不再过 P()）。
 * 设施所在的三角岛四面是路、岛上被基台占满，迷宫只能放到对面；入口小广场的摆件不进这块。
 * 迷宫本身仍由 queue-maze 按当前占地现排，这里只让位。
 */
const STORM_QUEUE_YARD: MldObstacle = { kind: 'box', x: 46.8, z: -14, hw: 4.4, hd: 5, rot: 0, label: 'pirate-storm-queue-yard' }

/** A 字摆架四只脚（rides.ts：局部 (±8.2, ±3.0) × K、底座 Ø1.8 × K）：碰撞，迷宫 / 牌坊让位。 */
const SHIP_LEG_OBS: MldObstacle[] = [-1, 1].flatMap(sx => [-1, 1].map(sz => {
  const [x, z] = shipLocal(sx * 8.2 * K_SHIP, sz * 3.0 * K_SHIP)
  return { kind: 'circle' as const, x, z, r: 0.9 * K_SHIP + 0.15, label: 'pirate-ship-leg' }
}))

export const pirateQueueLine = (id: PirateQueueId): XZ[] => {
  const g = PIRATE_QUEUES[id]
  return g ? spurSnake(g) : []
}

const QUEUE_OBS: MldObstacle[] = (Object.keys(PIRATE_QUEUES) as PirateQueueId[]).flatMap(id => {
  const g = PIRATE_QUEUES[id]
  return g ? queueRailObstacles(g, `pirate-queue-${id}`) : []
})

// ── 铺装（鹅卵石村道 + 入口广场） ───────────────────────────────────────────────────

const PLAZA_R: Readonly<Record<PirateGateId, number>> = { castle: 6, skull: 6.5, storm: 5, harbor: 5 }

export const PIRATE_PAVE: readonly LandPaveSet[] = [
  {
    style: 'pirate-cobble',
    prio: 3,
    circles: [
      ...(Object.keys(PIRATE_SPURS) as PirateGateId[]).map(id => ({ x: PIRATE_SPURS[id].entrance[0], z: PIRATE_SPURS[id].entrance[1], r: PLAZA_R[id] })),
      { x: BOARDWALK_FOOT[0], z: BOARDWALK_FOOT[1], r: 5.5 },
    ],
    lines: [
      { line: R151, half: 4.2 },
      { line: [BOARDWALK_FOOT, BOARDWALK_LAND], half: 2.6 },
      ...(Object.keys(PIRATE_SPURS) as PirateGateId[]).map(id => ({ line: [PIRATE_SPURS[id].entrance, PIRATE_SPURS[id].from] as XZ[], half: 2.4 })),
    ],
  },
]

// ── 摆件 ─────────────────────────────────────────────────────────────────────────

export type PiratePropKind = 'barrels' | 'bollard' | 'net' | 'flag' | 'torch' | 'cannon' | 'anchor' | 'chest' | 'kiosk' | 'bench'

export interface PirateProp {
  readonly kind: PiratePropKind
  readonly at: XZ
  readonly yaw: number
  readonly tone?: number
}

export const PIRATE_PROP_R: Readonly<Record<PiratePropKind, number>> = {
  barrels: 0.95, bollard: 0.25, net: 0.9, flag: 0.18, torch: 0.2, cannon: 1.0, anchor: 0.8, chest: 0.7, kiosk: 1.7, bench: 0.55,
}

const RING: readonly { readonly at: XZ; readonly r: number; readonly kinds: readonly PiratePropKind[] }[] = [
  { at: PIRATE_SPURS.castle.entrance, r: 6.6, kinds: ['torch', 'cannon', 'barrels', 'flag', 'torch', 'chest', 'net'] },
  { at: PIRATE_SPURS.skull.entrance, r: 7.1, kinds: ['torch', 'anchor', 'barrels', 'torch', 'flag', 'bench'] },
  { at: PIRATE_SPURS.storm.entrance, r: 5.6, kinds: ['torch', 'net', 'bollard', 'torch', 'barrels'] },
  { at: PIRATE_SPURS.harbor.entrance, r: 5.6, kinds: ['torch', 'barrels', 'kiosk', 'torch', 'net', 'bench'] },
  { at: BOARDWALK_FOOT, r: 6.1, kinds: ['torch', 'bollard', 'flag', 'cannon', 'torch', 'bollard', 'barrels', 'anchor'] },
]

const RING_DR = [0, 1.2, -1.0, 2.4, 3.6] as const
const RING_DA = [0, 0.22, -0.22, 0.45, -0.45] as const

function settleProps(): PirateProp[] {
  const out: PirateProp[] = []
  const taken: MldObstacle[] = [...QUEUE_OBS, STORM_QUEUE_YARD]
  RING.forEach((g, gi) => {
    g.kinds.forEach((kind, i) => {
      const a0 = (i / g.kinds.length) * PI * 2 + gi * 0.53
      const r = PIRATE_PROP_R[kind]
      // 原位被排队栏 / 园路 / 水占住时就近挪：先改半径，再左右偏一点角度。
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
      taken.push({ kind: 'circle', x: at[0], z: at[1], r, label: `pirate-${kind}` })
    })
  })
  return out
}

const PROPS = settleProps()

export const PIRATE_LAYOUT = {
  queues: PIRATE_QUEUES,
  spurs: PIRATE_SPURS,
  props: PROPS,
  /** D 层：吉祥物在 #151 石堡 ↔ 骷髅岩段来回。 */
  mascotLoop: [R151[3], lerpXZ(R151[3], R151[4], 0.5), R151[4], lerpXZ(R151[4], R151[5], 0.5), R151[5]] as readonly XZ[],
} as const

function layoutObstacles(): MldObstacle[] {
  const out: MldObstacle[] = [...QUEUE_OBS, ...SHIP_LEG_OBS]
  for (const p of PROPS) {
    if (p.kind === 'bench') {
      const c = Math.cos(p.yaw)
      const s = Math.sin(p.yaw)
      out.push(wallBox([p.at[0] - 0.9 * c, p.at[1] + 0.9 * s], [p.at[0] + 0.9 * c, p.at[1] - 0.9 * s], 0.35, 'pirate-bench'))
      continue
    }
    out.push({ kind: 'circle', x: p.at[0], z: p.at[1], r: PIRATE_PROP_R[p.kind], label: `pirate-${p.kind}` })
  }
  return out
}

// ── 招牌（C3 原文） ───────────────────────────────────────────────────────────────

const SIGNS: readonly SignSpec[] = [
  { key: 'pirate.ship', lines: [{ text: '海盗船', script: 'sc' }], px: [256, 64], style: 'red-3d', lit: true, ref: `${REF}pirate_ship_baidu_01.jpg` },
  { key: 'pirate.storm', lines: [{ text: '惊涛骇浪', script: 'sc' }], px: [256, 64], style: 'custom', lit: true, ref: `${REF}pirate_waves_baidu_02.jpg` },
  { key: 'pirate.harbor', lines: [{ text: '港口餐厅', script: 'sc' }], px: [256, 64], style: 'wood-board', lit: true, ref: `${REF}official_pirate_03.jpg` },
]

// ── 设施 ─────────────────────────────────────────────────────────────────────────

/** entrance = 上客闸（排队迷宫的队首）；queue = 旧版装饰排队栏折线（只在排不上迷宫时用）。 */
function attraction(id: PirateQueueId, name: string, site: string, entrance: XZ, exit: XZ, capacity: number, cycleS: number, thrill: AttractionSpec['thrill']): AttractionSpec {
  return { id: `pirate.${id}`, name, land: 'pirate', kind: 'ride', site, entrance, exit, queue: pirateQueueLine(id), capacity, cycleS, thrill }
}

const ATTRACTIONS: readonly AttractionSpec[] = [
  attraction('ship', '海盗船', 'pirateShip', SHIP_GATE, SHIP_EXIT, 40, PIRATE_CYCLE.cycle, 3),
  attraction('storm', '惊涛骇浪', 'stormWaves', STORM_GATE, PIRATE_SPURS.storm.entrance, 24, 60, 2),
]

// ── 体验节拍 ───────────────────────────────────────────────────────────────────

const NAMED_BEATS: readonly BeatSpec[] = [
  { id: 'pirate.B24', at: BOARDWALK_FOOT, kind: 'photo', note: '海盗船 A 字架 · 圆盾 · 6 孔白拱平台' },
  { id: 'pirate.B25', at: PIRATE_SPURS.castle.entrance, kind: 'photo', note: '绿松石尖顶白石堡 · 券门红黑长幡 · 铁炮 · 宝箱' },
  { id: 'pirate.B26', at: PIRATE_SPURS.skull.entrance, kind: 'look', note: '黑褐页岩张口骷髅崖' },
  { id: 'pirate.B27', at: PIRATE_SPURS.storm.entrance, kind: 'play', note: '惊涛骇浪 · 钴蓝浪花 · 倾斜黄沉船' },
  { id: 'pirate.B28', at: PIRATE_SPURS.harbor.entrance, kind: 'buy', note: '港口餐厅 · 深棕陡坡顶 · 露明木构 · 船灯' },
  // R4：南北两口命名节拍（主路命名节拍最远 57.3 → 13.4 m，沿路补齐节拍归零）。站点均在本区主路上、可走。
  { id: 'pirate.B29', at: [65.5, 17.0], kind: 'look', note: '海盗村北口 · 回望骷髅崖侧脸与绿松石尖顶石堡' },
  { id: 'pirate.B29b', at: [77.5, -73.9], kind: 'look', note: '九孔桥北头 · 海盗村南口：白石连拱木廊桥头，北望海盗船 A 字架' },
]

const mapRing = (ring: readonly XZ[]): XZ[] => ring.map(([x, z]) => P(x, z))

const PAL = MLD_LAND_PALETTE.pirate

export const PIRATE_SPEC: LandSpec = {
  id: 'pirate',
  family: 'pirate',
  palette: PAL,
  // C3：骷髅 ×1.2、船体 ×1.15、缆绳 / 木桶 ×1.2；height = 海盗船锚点 k
  exaggeration: { height: K_SHIP, roofOverhang: 1.1, eaveCurl: 1, sign: 1.25, trim: 1.15, prop: 1.2 },
  bounds: mapRing([[0, -50], [60, -40], [100, -70], [100, -105], [60, -108], [15, -100], [-5, -80]]),
  clusters: [
    { id: 'castle', center: P(32, -72), radius: 22.5, reflect: true, cast: true, landmarks: ['pirateCastle', 'skullRock', 'stormWaves', 'harborRestaurant'] },
    { id: 'ship', center: P(88, -88), radius: 20, reflect: true, cast: true, landmarks: ['pirateShip'] },
  ],
  landmarks: [
    { id: 'pirateShip', name: '海盗船', tier: 1, site: S.pirateShip, heightM: 17 * K_SHIP, signs: ['pirate.ship'], refs: [`${REF}pirate_ship_baidu_01.jpg`, `${REF}official_pirate_01.jpg`] },
    { id: 'pirateCastle', name: '海盗村', tier: 2, site: S.pirateCastle, heightM: 14 * rideHeightK('pirateCastle'), signs: [], refs: [`${REF}official_pirate_02.jpg`, `${REF}baidu_verified_pirate_01.jpg`] },
    { id: 'skullRock', name: '海盗村', tier: 2, site: S.skullRock, heightM: 12, signs: [], refs: [`${REF}baidu_verified_pirate_02.jpg`] },
    { id: 'stormWaves', name: '惊涛骇浪', tier: 3, site: S.stormWaves, heightM: 8, signs: ['pirate.storm'], refs: [`${REF}pirate_waves_baidu_02.jpg`, `${REF}pirate_waves_baidu_06.jpg`] },
    { id: 'harborRestaurant', name: '港口餐厅', tier: 3, site: S.harborRestaurant, heightM: 8, signs: ['pirate.harbor'], refs: [`${REF}official_pirate_03.jpg`] },
  ],
  signs: SIGNS,
  paving: [
    { pattern: 'pebble', colors: PAL.ground, scaleM: 0.28, area: { line: R151, half: 4.2 }, priority: 3 },
    { pattern: 'pebble', colors: PAL.ground, scaleM: 0.28, area: { circle: BOARDWALK_FOOT, r: 5.5 }, priority: 3 },
  ],
  flora: [
    { kind: 'palm', perHa: 6, where: 'roadside', spacingM: 12, scale: [0.9, 1.2] },
  ],
  dressing: [
    { kind: 'bench', variant: 'wood' },
    { kind: 'flag', variant: 'pennant' },
  ],
  attractions: ATTRACTIONS,
  // 海盗船尖叫已在 ride-phase.bigRideSounds（BIG_RIDE_SCREAM.pirateShip），这里不重复
  sounds: [
    { id: 'pirate.ship-creak', kind: 'machine', at: xz(S.pirateShip), y: 6, radiusM: 36, gain: 0.16 },
    { id: 'pirate.gulls', kind: 'gull', at: P(70, -80), y: 10, radiusM: 60, gain: 0.2, everyS: [5, 12] },
    { id: 'pirate.waves', kind: 'water', at: P(62, -95), y: 0, radiusM: 40, gain: 0.22 },
    { id: 'pirate.storm-splash', kind: 'splash', at: xz(S.stormWaves), y: 1, radiusM: 36, gain: 0.26, everyS: [6, 13] },
    { id: 'pirate.storm-scream', kind: 'scream', at: xz(S.stormWaves), y: 4, radiusM: 55, gain: 0.22, everyS: [14, 28] },
    { id: 'pirate.harbor-chime', kind: 'chime', at: PIRATE_SPURS.harbor.entrance, y: 3, radiusM: 20, gain: 0.14, everyS: [12, 26] },
    { id: 'pirate.insects', kind: 'insects', at: P(20, -70), y: 0.5, radiusM: 30, gain: 0.1, nightOnly: true },
  ],
  bgm: { mood: 'shanty', bpm: 110, gain: 0.3, nightMood: 'shanty' },
  lights: [
    ...PROPS.filter(p => p.kind === 'torch').map(p => ({ kind: 'torch' as const, at: p.at, y: 2.6, color: 0xff7a2a, sizeM: 1.3, flicker: 0.35 })),
    { kind: 'neon', at: xz(S.skullRock), y: 7, color: 0xff2a1a, sizeM: 0.8, flicker: 0.2 },
    { kind: 'neon', at: xz(S.pirateShip), y: 14, color: 0xffd27a, sizeM: 0.3 },
  ],
  stamps: [
    { id: 'pirate.ship', land: 'pirate', name: '海盗船', at: BOARDWALK_FOOT, radiusM: 7, landmark: 'pirateShip' },
    { id: 'pirate.storm', land: 'pirate', name: '惊涛骇浪', at: PIRATE_SPURS.storm.entrance, radiusM: 6, landmark: 'stormWaves' },
  ],
  vistas: [
    { from: R151[5], landmark: 'pirateShip', halfAngleDeg: 10, lengthM: 40 },
    { from: R151[2], landmark: 'pirateCastle', halfAngleDeg: 10, lengthM: 20 },
  ],
  beats: fillRoadBeats('pirate', NAMED_BEATS, '木桶 · 系缆桩 · 火把柱'),
  obstacles: layoutObstacles(),
  crowd: {
    perHa: 110,
    linger: [BOARDWALK_FOOT, PIRATE_SPURS.castle.entrance, PIRATE_SPURS.skull.entrance, PIRATE_SPURS.harbor.entrance, R151[4]],
    draw: 1.3,
  },
}
