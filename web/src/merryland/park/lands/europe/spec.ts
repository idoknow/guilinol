// @frame plan
/**
 * 欧洲区 片区卡（L0 纯数据 · R1b-6b，照 pacific/spec.ts 结构）。
 *
 * 坐标：设施落点取 contract.MLD_SITES（鹅黄圆塔 / 威尼斯商店 / 熊猫城堡 / 马可波罗广场 / D式漂移）；入口支路两端与
 * core/paths STATIC_CONNECTORS「欧洲区设施入口」同源。招牌只录 C3 原文：马可波罗广场 · 威尼斯商店 · 熊猫城堡 · D式漂移。
 * 实拍：.research-idok644/refs/07_europe_island/*（mld_europe_1_08 珊瑚粉阶梯山墙 + 蓝鳞尖塔、official_europe_01 黑白格龙门
 * + 轮胎墙、baidu_verified_europe_01/02 鹅黄圆塔 / 双塔城堡）。
 *
 * 版式（EUROPE_LAYOUT）：#20 主路（卡丁车支路口 → 西口）白石拱门（无字，铸铁拱 + 双煤气灯）；马可波罗广场 / 西口 / 三座
 * 入口 / 卡丁车北口铸铁煤气灯 · 花箱 · 长椅 · 修剪绿篱 · 圆锥柏 · 小花车 · 轮胎堆；排队栏优先贴入口支路，不行 queueNear。
 */
import { MLD_SITES, wallBox, type MldObstacle } from '../../../contract.ts'
import { MLD_LAND_PALETTE } from '../../style/palette.ts'
import type { XZ } from '../../survey.ts'
import { P, Pline } from '../../plan.ts'
import { fillRoadBeats } from '../beats.ts'
import { queueRailObstacles, spurSnake, type QueueGroup } from '../queues.ts'
import { freeSpot, gatePosts, lerpXZ, nearShotCamera, queueMid, queueNear, spurQueueFree, walkableLoop } from '../placing.ts'
import { PIRATE_QUEUES } from '../pirate/spec.ts'
import type { LandPaveSet } from '../pave.ts'
import type { AttractionSpec, BeatSpec, LandSpec, SignSpec } from '../../core/types.ts'
import { KART_EXIT, KART_FLOODS, KART_GANTRY_X, KART_GANTRY_Z, KART_LANE_N, KART_PIT_WALL_X, KART_PIT_WALL_Z, KART_PODIUM, KART_TOWER, canopyPosts } from './kart.ts'
import { rideHeightK } from '../../life/ride-phase.ts'
import { stairStreetObstacles } from './stair-street.ts'

const REF = '.research-idok644/refs/07_europe_island/'
const S = MLD_SITES
const PI = Math.PI
const xz = (s: { readonly x: number; readonly z: number }): XZ => [s.x, s.z]

// ── 入口（与 core/paths 同源） ─────────────────────────────────────────────────────

export type EuropeGateId = 'west' | 'yellowTower' | 'pinkHouse' | 'blueCastle' | 'kart'

interface Spur {
  readonly entrance: XZ
  readonly from: XZ
}

const MARCO: XZ = xz(S.marcoPlaza)

export const EUROPE_SPURS: Readonly<Record<EuropeGateId, Spur>> = {
  west: { entrance: P(-14.2, -110.9), from: MARCO },
  yellowTower: { entrance: [S.yellowTower.x + 2, S.yellowTower.z + 5], from: MARCO },
  pinkHouse: { entrance: [S.pinkHouse.x, S.pinkHouse.z + 5], from: MARCO },
  blueCastle: { entrance: [S.blueCastle.x - 1.5, S.blueCastle.z + 6], from: MARCO },
  kart: { entrance: [S.kart.x, S.kart.z - 10], from: P(-2, -80) },
}

/** #20 主路（海盗村 → 卡丁车支路口 → 西口 → 曼佗罗方向）。 */
const R20: readonly XZ[] = Pline([[22.2, -86.9], [11.4, -87.5], [3.0, -92.1], [-4.7, -100.7], [-14.2, -110.9], [-32.5, -122.8]])

/** 白石拱门：落在卡丁车支路口与西口之间（进「小镇」的门槛）。 */
export const EUROPE_GATE = gatePosts(R20, 25, 42, 4.0, 1.0)

/** 拱门石墩 + 墩脚两侧花箱（build.archGate 同形：墩 1.4 m 见方，花箱沿路 ±1.25）。 */
const gatePierObstacles = (): MldObstacle[] => {
  const g = EUROPE_GATE
  if (!g) return []
  const ux = Math.sin(g.yaw)
  const uz = Math.cos(g.yaw)
  return g.posts.map(([x, z]) => wallBox([x - ux * 1.3, z - uz * 1.3], [x + ux * 1.3, z + uz * 1.3], 0.75, 'europe-arch-gate'))
}

// ── 主题排队栏 ─────────────────────────────────────────────────────────────────────

export type EuropeQueueId = 'kart' | 'panda'

const PIRATE_MIDS: XZ[] = Object.values(PIRATE_QUEUES).flatMap(g => (g ? [queueMid(g)] : []))

/** 卡丁车场内硬件：龙门立柱 / 雨棚柱 / 维修墙 / 控制塔 / 领奖台 / 泛光灯杆（legacy 画法同源，局部系 = 世界系平移，kart 放置 ry = 0）。 */
const KART_FIXTURES: MldObstacle[] = (() => {
  const K = S.kart
  const c = (x: number, z: number, r: number, label: string): MldObstacle => ({ kind: 'circle', x: K.x + x, z: K.z + z, r, label })
  const bx = (x: number, z: number, hw: number, hd: number, label: string): MldObstacle => ({ kind: 'box', x: K.x + x, z: K.z + z, hw, hd, rot: 0, label })
  const [w0, w1] = KART_PIT_WALL_X
  return [
    ...KART_GANTRY_Z.map(z => c(KART_GANTRY_X, z, 0.3, 'europe-kart-gantry')),
    ...canopyPosts().map(([x, z]) => c(x, z, 0.14, 'europe-kart-canopy')),
    bx((w0 + w1) / 2, KART_PIT_WALL_Z, (w1 - w0) / 2, 0.2, 'europe-kart-pitwall'),
    bx(KART_TOWER.x, KART_TOWER.z, KART_TOWER.hw, KART_TOWER.hd, 'europe-kart-tower'),
    bx(KART_PODIUM.x, KART_PODIUM.z, 1.3, 0.55, 'europe-kart-podium'),
    ...KART_FLOODS.map(([x, z]) => c(x, z, 0.2, 'europe-kart-flood')),
  ]
})()

/** 卡丁车整块场地（只给入口摆件避让用，不进碰撞：场内可走）。 */
const KART_PAD: MldObstacle = { kind: 'box', x: S.kart.x, z: S.kart.z, hw: S.kart.hw + 0.6, hd: S.kart.hd + 0.6, rot: 0, label: 'europe-kart-pad' }

const fixtureHit = (g: QueueGroup): boolean => {
  const obs = queueRailObstacles(g, 'probe')
  return KART_FIXTURES.some(f => {
    if (f.kind !== 'circle') return false
    return obs.some(o => {
      const c = Math.cos(o.rot)
      const s = Math.sin(o.rot)
      const dx = f.x - o.x
      const dz = f.z - o.z
      const lx = dx * c - dz * s
      const lz = dx * s + dz * c
      return Math.abs(lx) < o.hw + f.r && Math.abs(lz) < o.hd + f.r
    })
  })
}

function queueFor(spur: Spur, target: XZ, taken: XZ[]): QueueGroup | null {
  const okGroup = (g: QueueGroup | null): g is QueueGroup => {
    if (!g) return false
    const m = queueMid(g)
    const half = (g.s1 - g.s0) / 2
    if (nearShotCamera(m[0], m[1], half)) return false
    if (fixtureHit(g)) return false
    return !taken.some(p => Math.hypot(p[0] - m[0], p[1] - m[1]) < half + 7)
  }
  const spurG = spurQueueFree(spur.entrance, spur.from, 1, 1.95, 9)
  let g: QueueGroup | null = okGroup(spurG) ? spurG : null
  if (!g) {
    const alt = spurQueueFree(spur.entrance, spur.from, -1, 1.95, 9)
    g = okGroup(alt) ? alt : null
  }
  if (!g) {
    const near = queueNear(target, 30, 9, taken, 'europe') ?? queueNear(target, 22, 9, taken)
    g = near && !fixtureHit(near) ? near : null
  }
  if (g) taken.push(queueMid(g))
  return g
}

function settleQueues(): Readonly<Record<EuropeQueueId, QueueGroup | null>> {
  const taken = [...PIRATE_MIDS]
  return {
    kart: queueFor(EUROPE_SPURS.kart, EUROPE_SPURS.kart.entrance, taken),
    panda: queueFor(EUROPE_SPURS.blueCastle, xz(S.blueCastle), taken),
  }
}

export const EUROPE_QUEUES = settleQueues()

export const europeQueueLine = (id: EuropeQueueId): XZ[] => {
  const g = EUROPE_QUEUES[id]
  return g ? spurSnake(g) : []
}

const QUEUE_OBS: MldObstacle[] = (Object.keys(EUROPE_QUEUES) as EuropeQueueId[]).flatMap(id => {
  const g = EUROPE_QUEUES[id]
  return g ? queueRailObstacles(g, `europe-queue-${id}`) : []
})

// ── 铺装（扇形弹石） ─────────────────────────────────────────────────────────────

const PLAZA_R: Readonly<Record<EuropeGateId, number>> = { west: 5.5, yellowTower: 4, pinkHouse: 4.5, blueCastle: 4.5, kart: 5 }

export const EUROPE_PAVE: readonly LandPaveSet[] = [
  {
    style: 'europe-cobble',
    prio: 3,
    circles: [
      ...(Object.keys(EUROPE_SPURS) as EuropeGateId[]).map(id => ({ x: EUROPE_SPURS[id].entrance[0], z: EUROPE_SPURS[id].entrance[1], r: PLAZA_R[id] })),
      ...(EUROPE_GATE ? [{ x: EUROPE_GATE.at[0], z: EUROPE_GATE.at[1], r: 5 }] : []),
    ],
    lines: (Object.keys(EUROPE_SPURS) as EuropeGateId[]).map(id => ({ line: [EUROPE_SPURS[id].entrance, EUROPE_SPURS[id].from] as XZ[], half: id === 'west' ? 3.0 : 1.9 })),
  },
]

// ── 摆件 ─────────────────────────────────────────────────────────────────────────

export type EuropePropKind = 'gas-lamp' | 'planter' | 'bench' | 'hedge' | 'cypress' | 'flower-cart' | 'tyres'

export interface EuropeProp {
  readonly kind: EuropePropKind
  readonly at: XZ
  readonly yaw: number
  readonly tone?: number
}

export const EUROPE_PROP_R: Readonly<Record<EuropePropKind, number>> = {
  'gas-lamp': 0.22, planter: 1.1, bench: 0.55, hedge: 1.15, cypress: 0.6, 'flower-cart': 1.2, tyres: 0.5,
}

const RING: readonly { readonly at: XZ; readonly r: number; readonly kinds: readonly EuropePropKind[] }[] = [
  ...(EUROPE_GATE ? [{ at: EUROPE_GATE.at, r: 6.0, kinds: ['gas-lamp', 'cypress', 'planter', 'gas-lamp', 'cypress', 'hedge'] as EuropePropKind[] }] : []),
  { at: MARCO, r: S.marcoPlaza.r * 0.62, kinds: ['gas-lamp', 'bench', 'planter', 'gas-lamp', 'bench', 'planter', 'gas-lamp', 'flower-cart'] },
  { at: EUROPE_SPURS.west.entrance, r: 6.0, kinds: ['gas-lamp', 'cypress', 'planter', 'bench', 'cypress'] },
  { at: EUROPE_SPURS.yellowTower.entrance, r: 4.6, kinds: ['gas-lamp', 'hedge', 'planter'] },
  { at: EUROPE_SPURS.pinkHouse.entrance, r: 4.8, kinds: ['gas-lamp', 'flower-cart', 'planter'] },
  { at: EUROPE_SPURS.blueCastle.entrance, r: 5.0, kinds: ['gas-lamp', 'cypress', 'hedge', 'cypress'] },
  { at: EUROPE_SPURS.kart.entrance, r: 6.5, kinds: ['tyres', 'gas-lamp', 'hedge', 'tyres', 'bench', 'cypress'] },
]

const RING_DR = [0, 1.2, -1.0, 2.4, 3.6] as const
const RING_DA = [0, 0.22, -0.22, 0.45, -0.45] as const

function settleProps(): EuropeProp[] {
  const out: EuropeProp[] = []
  const taken: MldObstacle[] = [...QUEUE_OBS, ...KART_FIXTURES, KART_PAD, ...gatePierObstacles()]
  RING.forEach((g, gi) => {
    g.kinds.forEach((kind, i) => {
      const a0 = (i / g.kinds.length) * PI * 2 + gi * 0.53
      const r = EUROPE_PROP_R[kind]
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
      taken.push({ kind: 'circle', x: at[0], z: at[1], r, label: `europe-${kind}` })
    })
  })
  return out
}

const PROPS = settleProps()

export const EUROPE_LAYOUT = {
  queues: EUROPE_QUEUES,
  spurs: EUROPE_SPURS,
  gate: EUROPE_GATE,
  props: PROPS,
  /** D 层：吉祥物在 #20 西口两侧（卡丁车支路口 ↔ 西口 ↔ 往曼佗罗方向）来回。 */
  mascotLoop: walkableLoop([
    lerpXZ(R20[2], R20[3], 0.5), R20[3], lerpXZ(R20[3], R20[4], 0.5), R20[4], lerpXZ(R20[4], R20[5], 0.3), lerpXZ(R20[4], R20[5], 0.5),
  ]),
} as const

function layoutObstacles(): MldObstacle[] {
  const out: MldObstacle[] = [...QUEUE_OBS, ...KART_FIXTURES, ...gatePierObstacles()]
  for (const p of PROPS) {
    if (p.kind === 'bench' || p.kind === 'hedge') {
      const c = Math.cos(p.yaw)
      const s = Math.sin(p.yaw)
      const h = p.kind === 'bench' ? 0.9 : 1.15
      out.push(wallBox([p.at[0] - h * c, p.at[1] + h * s], [p.at[0] + h * c, p.at[1] - h * s], p.kind === 'bench' ? 0.3 : 0.45, `europe-${p.kind}`))
      continue
    }
    out.push({ kind: 'circle', x: p.at[0], z: p.at[1], r: EUROPE_PROP_R[p.kind], label: `europe-${p.kind}` })
  }
  out.push(...stairStreetObstacles())
  return out
}

// ── 招牌（C3 原文） ───────────────────────────────────────────────────────────────

const SIGNS: readonly SignSpec[] = [
  { key: 'europe.marco', lines: [{ text: '马可波罗广场', script: 'sc' }], px: [384, 64], style: 'custom', lit: true, ref: `${REF}baidu_verified_europe_01.jpg` },
  { key: 'europe.venice', lines: [{ text: '威尼斯商店', script: 'sc' }], px: [320, 64], style: 'custom', lit: true, ref: `${REF}mld_europe_1_08.jpg` },
  { key: 'europe.panda', lines: [{ text: '熊猫城堡', script: 'sc' }], px: [256, 64], style: 'custom', lit: true, ref: `${REF}baidu_verified_europe_02.jpg` },
  { key: 'europe.kart', lines: [{ text: 'D式漂移', script: 'sc' }], px: [256, 64], style: 'custom', lit: true, ref: `${REF}official_europe_01.jpg` },
  // 桥头牌（C3「跨水桥梁」卡原文；片区归属按 PROTOTYPE-VISUAL-BIBLE，图集格见 atlas/signs.ts）
  { key: 'europe.nineArch', lines: [{ text: '九孔桥', script: 'sc' }], px: [256, 64], style: 'gold-frame-plaque', lit: false, ref: '.research-idok644/refs/00_maps_aerial/mld_linghu_bridge_08.jpg' },
]

// ── 设施 ─────────────────────────────────────────────────────────────────────────

const kartQueue = europeQueueLine('kart')
const pandaQueue = europeQueueLine('panda')

const ATTRACTIONS: readonly AttractionSpec[] = [
  { id: 'europe.kart', name: 'D式漂移', land: 'europe', kind: 'ride', site: 'kart', entrance: [5, -7], exit: [S.kart.x + KART_EXIT[0], S.kart.z + KART_EXIT[1]], queue: kartQueue, capacity: 6, cycleS: 90, thrill: 2 },
  { id: 'europe.panda', name: '熊猫城堡', land: 'europe', kind: 'walkthrough', site: 'blueCastle', entrance: [18, -59], exit: EUROPE_SPURS.blueCastle.entrance, queue: pandaQueue, capacity: 16, cycleS: 60, thrill: 0 },
  { id: 'europe.venice', name: '威尼斯商店', land: 'europe', kind: 'stall', site: 'pinkHouse', entrance: EUROPE_SPURS.pinkHouse.entrance, exit: EUROPE_SPURS.pinkHouse.entrance, queue: [], capacity: 12, cycleS: 45, thrill: 0 },
]

// ── 体验节拍 ───────────────────────────────────────────────────────────────────

const NAMED_BEATS: readonly BeatSpec[] = [
  { id: 'europe.B50', at: MARCO, kind: 'photo', note: '马可波罗广场 · 双层承盘喷泉 · 扇形弹石' },
  { id: 'europe.B51', at: EUROPE_SPURS.yellowTower.entrance, kind: 'look', note: '鹅黄圆塔 · 钟形青灰尖顶 ×1.35 · 拱券门 · 尖帽老虎窗' },
  { id: 'europe.B52', at: EUROPE_SPURS.pinkHouse.entrance, kind: 'buy', note: '威尼斯商店 · 珊瑚粉阶梯山墙 · 雉堞角楼 · 三连拱 · 蓝鳞尖塔' },
  { id: 'europe.B53', at: EUROPE_SPURS.blueCastle.entrance, kind: 'play', note: '熊猫城堡 · 双塔砖红锥顶' },
  { id: 'europe.B54', at: EUROPE_SPURS.kart.entrance, kind: 'play', note: 'D式漂移 · 维修发车道 · 跨道黑白格龙门 · 五连起跑灯 · 双层轮胎墙 · 发夹弯漂移' },
  { id: 'europe.B55', at: EUROPE_SPURS.west.entrance, kind: 'rest', note: '西口煤气灯长椅 · 圆锥柏' },
  ...(EUROPE_GATE ? [{ id: 'europe.B56', at: EUROPE_GATE.at, kind: 'photo' as const, note: '白石拱门 · 铸铁拱 · 双煤气灯' }] : []),
]

const mapRing = (ring: readonly XZ[]): XZ[] => ring.map(([x, z]) => P(x, z))

const PAL = MLD_LAND_PALETTE.europe

export const EUROPE_SPEC: LandSpec = {
  id: 'europe',
  family: 'european',
  palette: PAL,
  // C3：圆锥尖顶 ×1.35 · 窗套 / 线脚 ×1.25
  exaggeration: { height: rideHeightK('marcoPlaza'), roofOverhang: 1.1, eaveCurl: 1, sign: 1.15, trim: 1.25, prop: 1.2 },
  bounds: mapRing([[-42, -150], [12, -150], [26, -95], [16, -38], [-30, -38], [-36, -95], [-48, -128]]),
  clusters: [
    { id: 'town', center: P(-11, -130), radius: 24, reflect: true, cast: true, landmarks: ['yellowTower', 'pinkHouse', 'blueCastle', 'marcoPlaza'] },
    { id: 'kart', center: P(-6, -56), radius: 30, reflect: false, cast: true, landmarks: ['kart'] },
  ],
  landmarks: [
    { id: 'yellowTower', name: '欧洲岛', tier: 2, site: S.yellowTower, heightM: 17, signs: [], refs: [`${REF}baidu_verified_europe_01.jpg`] },
    { id: 'pinkHouse', name: '威尼斯商店', tier: 2, site: S.pinkHouse, heightM: 15.6, signs: ['europe.venice'], refs: [`${REF}mld_europe_1_08.jpg`] },
    { id: 'blueCastle', name: '熊猫城堡', tier: 1, site: S.blueCastle, heightM: 16 * rideHeightK('marcoPlaza'), signs: ['europe.panda'], refs: [`${REF}baidu_verified_europe_02.jpg`, `${REF}mld_europe_1_08.jpg`] },
    { id: 'marcoPlaza', name: '马可波罗广场', tier: 3, site: S.marcoPlaza, heightM: 4.6, signs: ['europe.marco'], refs: [`${REF}baidu_verified_europe_01.jpg`] },
    { id: 'kart', name: 'D式漂移', tier: 2, site: S.kart, heightM: 9, signs: ['europe.kart'], refs: [`${REF}official_europe_01.jpg`] },
  ],
  signs: SIGNS,
  paving: [
    { pattern: 'cobble-fan', colors: [0x9c8f80, 0xb8ac9c], scaleM: 1, area: { circle: MARCO, r: S.marcoPlaza.r }, priority: 3 },
    { pattern: 'cobble-fan', colors: [0x9c8f80, 0xb8ac9c], scaleM: 1, area: { line: R20, half: 3 }, priority: 2 },
    { pattern: 'asphalt', colors: [0x3a3a3c, 0x9a9a96], scaleM: 1, area: { circle: xz(S.kart), r: 12 }, priority: 1 },
  ],
  flora: [
    { kind: 'cypress', perHa: 10, where: 'roadside', spacingM: 8, scale: [0.9, 1.25] },
    { kind: 'hedge', perHa: 8, where: 'roadside', spacingM: 10, scale: [0.9, 1.1] },
    { kind: 'flowerbed', perHa: 4, where: 'roadside', spacingM: 14, scale: [0.9, 1.1], palette: [0xf29a8c, 0xf4d36a, 0xe8e2f0] },
  ],
  dressing: [
    { kind: 'lamp', variant: 'gas' },
    { kind: 'planter', variant: 'stone' },
    { kind: 'bench', variant: 'wood' },
  ],
  attractions: ATTRACTIONS,
  sounds: [
    { id: 'europe.fountain', kind: 'water', at: MARCO, y: 1.5, radiusM: 30, gain: 0.22 },
    { id: 'europe.kart-engine', kind: 'engine', at: xz(S.kart), y: 0.6, radiusM: 46, gain: 0.2 },
    { id: 'europe.kart-rev', kind: 'engine', at: [S.kart.x + KART_GANTRY_X, S.kart.z + KART_LANE_N], y: 0.8, radiusM: 30, gain: 0.16, everyS: [6, 12] },
    { id: 'europe.bells', kind: 'chime', at: xz(S.yellowTower), y: 12, radiusM: 60, gain: 0.14, everyS: [24, 40] },
    { id: 'europe.birds', kind: 'bird', at: EUROPE_SPURS.west.entrance, y: 6, radiusM: 36, gain: 0.14, everyS: [5, 11] },
    { id: 'europe.insects', kind: 'insects', at: xz(S.blueCastle), y: 0.5, radiusM: 30, gain: 0.08, nightOnly: true },
  ],
  bgm: { mood: 'waltz', bpm: 98, gain: 0.3, nightMood: 'waltz' },
  lights: [
    ...PROPS.filter(p => p.kind === 'gas-lamp').map(p => ({ kind: 'gas-lamp' as const, at: p.at, y: 3.0, color: 0xfff0c8, sizeM: 1.2 })),
    { kind: 'flood', at: xz(S.blueCastle), y: 4, color: 0xc8d8ff, sizeM: 6 },
    { kind: 'flood', at: xz(S.yellowTower), y: 4, color: 0xfff0d0, sizeM: 5 },
    { kind: 'window', at: xz(S.pinkHouse), y: 4, color: 0xffe2a8, sizeM: 1.2 },
    { kind: 'pool', at: MARCO, y: 0.3, color: 0x9fd8f0, sizeM: 3 },
    { kind: 'neon', at: [S.kart.x + KART_GANTRY_X, S.kart.z + KART_LANE_N], y: 4.6, color: 0xff3020, sizeM: 0.4 },
    ...KART_FLOODS.map(([x, z]) => ({ kind: 'flood' as const, at: [S.kart.x + x, S.kart.z + z] as XZ, y: 8.6, color: 0xf8fafc, sizeM: 4 })),
  ],
  stamps: [
    { id: 'europe.marco', land: 'europe', name: '马可波罗广场', at: MARCO, radiusM: 8, landmark: 'marcoPlaza' },
    { id: 'europe.panda', land: 'europe', name: '熊猫城堡', at: EUROPE_SPURS.blueCastle.entrance, radiusM: 6, landmark: 'blueCastle' },
    { id: 'europe.kart', land: 'europe', name: 'D式漂移', at: EUROPE_SPURS.kart.entrance, radiusM: 7, landmark: 'kart' },
  ],
  vistas: [
    { from: R20[4], landmark: 'blueCastle', halfAngleDeg: 12, lengthM: 36 },
    { from: EUROPE_SPURS.kart.from, landmark: 'kart', halfAngleDeg: 14, lengthM: 24 },
  ],
  beats: fillRoadBeats('europe', NAMED_BEATS, '煤气灯 · 花箱 · 圆锥柏'),
  obstacles: layoutObstacles(),
  crowd: {
    perHa: 80,
    linger: [MARCO, EUROPE_SPURS.pinkHouse.entrance, EUROPE_SPURS.west.entrance, R20[3]],
    draw: 1.0,
  },
}
