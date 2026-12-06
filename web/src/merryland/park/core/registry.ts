// @frame survey
/**
 * 片区注册表（L2，ARCHITECTURE D1：全园唯一同时引用全部 lands 的模块）。
 *
 * R2b：每区一份 LegacyLandAdapter（原 prototype-zones.ts / entrance.ts 原样搬出）+ 若干 ClusterSpec。
 * 簇 = 流式单元：中心字面量为测绘系、经 plan.P() 映入规划系，半径 22–40 m 不动；
 * 部件按世界包围盒中心路由到「(距簇心 − 半径) 最小」的簇（core/piece.ts），超出所有簇 ROUTE_MARGIN_M 的散件进 80 m 网格簇。
 *
 * reflect = 临水、隔湖可见的地标（中圈代理进镜面）；cast = 近圈投太阳阴影（桌面档）。
 */
import type { ClusterSpec, LandId, LandSpec, LegacyLandAdapter, SoundSourceSpec } from './types.ts'
import { bigRideCues, bigRideSounds } from '../life/ride-phase.ts'
import { propCategory, type PropAnchor } from '../life/festive.ts'
import type { XZ } from '../survey.ts'
import { P } from '../plan.ts'
import { MLD_PARK, MLD_STOP_SHIFT } from '../../contract.ts'
import { gateLand } from '../lands/gate/build.ts'
import { GATE_LAYOUT } from '../lands/gate/spec.ts'
import { chinaLand } from '../lands/china/build.ts'
import { CHINA_LAYOUT, rideCues as chinaRideCues } from '../lands/china/spec.ts'
import { PROMENADE_LAYOUT } from '../lands/gate/promenade.ts'
import { westLand } from '../lands/west/build.ts'
import { WEST_LAYOUT } from '../lands/west/spec.ts'
import { dreamLand } from '../lands/dream/build.ts'
import { DREAM_LAYOUT, dreamRideCues } from '../lands/dream/spec.ts'
import { pirateLand } from '../lands/pirate/build.ts'
import { PIRATE_LAYOUT } from '../lands/pirate/spec.ts'
import { pacificLand } from '../lands/pacific/build.ts'
import { PACIFIC_LAYOUT } from '../lands/pacific/spec.ts'
import { europeLand } from '../lands/europe/build.ts'
import { EUROPE_LAYOUT } from '../lands/europe/spec.ts'
import { STAIR_SHOP_ZONE } from '../lands/europe/stair-street.ts'
import { mantuoluoLand } from '../lands/mantuoluo/build.ts'
import { MANTUOLUO_LAYOUT } from '../lands/mantuoluo/spec.ts'

export { buildReturnStop, type EntranceHandle } from '../lands/gate/build.ts'

export interface LandEntry {
  readonly land: LandId
  /** null = 该区实体归 base 常驻（跨水桥梁）。 */
  readonly legacy: LegacyLandAdapter | null
  /** R3 起：片区卡（L0 纯数据；音景 / 人群 / 节拍读这里）。未迁移的区为空。 */
  readonly spec?: LandSpec
  readonly clusters: readonly ClusterSpec[]
}

const c = (id: string, x: number, z: number, radius: number, reflect: boolean, landmarks: readonly string[]): ClusterSpec => ({
  id, center: P(x, z), radius, reflect, cast: true, landmarks,
})

/**
 * 构建顺序 = 旧 createPark 顺序（正门 → 中国城 → 西部 → 梦幻 → 海盗 → 南太 → 欧洲 → 曼佗罗），
 * 共享 b.rng 的取数序列因此逐位一致（随机摆件位置不漂）。
 */
export const MLD_LANDS: readonly LandEntry[] = [
  {
    land: 'gate',
    legacy: gateLand,
    spec: gateLand.spec,
    clusters: [
      // 门区钉死带（P 恒等、未压缩）：半径保持；站簇随 PLAN_STOP_OVERRIDES 整体平移
      c('colonnade', 112, 254.7, 40, false, ['gate', 'mascotRock', 'turnstiles']),
      c('stop', 190 + MLD_STOP_SHIFT.x, 250 + MLD_STOP_SHIFT.z, 22, false, ['returnShelter', 'returnPylon']),
    ],
  },
  // R1b-3：其余簇半径 = max(r_core + 10, 0.7 × 旧值)（r_core = 该簇主锚 PLAN_ANCHORS.core）
  {
    land: 'china',
    legacy: chinaLand,
    spec: chinaLand.spec,
    clusters: [
      c('gate', 142, 190, 27, true, ['chinaGate', 'shenma', 'chinaWall']),
      c('street', 196, 172, 36, false, ['chinaShops', 'extremeSpin', 'cityWall']),
      c('plaza', 205, 92, 32, false, ['carousel', 'folkPlaza', 'swing']),
    ],
  },
  {
    land: 'west',
    legacy: westLand,
    spec: westLand.spec,
    clusters: [
      c('street', 258, 62, 30, false, ['magicCastle', 'westStreet']),
      c('canyon', 300, 4, 25, false, ['raftStation', 'canyonCave']),
      c('thunder', 253, -96, 26, false, ['hongtianlei', 'magicalJourney']),
    ],
  },
  {
    land: 'dream',
    legacy: dreamLand,
    spec: dreamLand.spec,
    clusters: [
      c('tower', 140, -135, 24, false, ['flyingTower']),
      c('theatre', 160, -190, 22, false, ['joyTheatre']),
      c('castle', 238, -158, 28, false, ['dreamCastle', 'screamSwing', 'pixelsStation']),
      c('water', 322, -145, 23, false, ['waterWorld', 'magicFactory']),
    ],
  },
  {
    land: 'pirate',
    legacy: pirateLand,
    spec: pirateLand.spec,
    clusters: [
      c('castle', 32, -72, 22.5, true, ['pirateCastle', 'skullRock', 'stormWaves', 'harborRestaurant']),
      c('ship', 88, -88, 20, true, ['pirateShip']),
    ],
  },
  {
    land: 'pacific',
    legacy: pacificLand,
    spec: pacificLand.spec,
    clusters: [
      c('bungee', 92, -15, 17, true, ['bungee']),
      c('surf', 125, -60, 21, false, ['surfRock', 'surfStation', 'surfPool']),
      c('coaster', 160, 50, 28, false, ['coasterStation', 'laserPool']),
      c('hall', 84, 30, 20, true, ['islandHall']),
    ],
  },
  {
    land: 'europe',
    legacy: europeLand,
    spec: europeLand.spec,
    clusters: [
      c('town', -11, -130, 24, true, ['yellowTower', 'pinkHouse', 'blueCastle', 'marcoPlaza']),
      // 台阶街 9 间店只能并进 kart（唯一在并簇余量内的簇），划成外缘子块：朝西看台阶街时身后的车场整段剔掉（TERRAIN-PLAN §19 拆网格）
      { ...c('kart', -6, -56, 30, false, ['kart']), fringe: STAIR_SHOP_ZONE },
    ],
  },
  {
    land: 'mantuoluo',
    legacy: mantuoluoLand,
    spec: mantuoluoLand.spec,
    clusters: [
      c('yuelao', -124.3, -313.1, 24, true, ['yuelao']),
      c('fuman', -194.6, -212.5, 24, false, ['fumanyuntian']),
      c('pier', 4, -361, 20, true, ['cruisePier']),
    ],
  },
  // 跨水桥梁：base 常驻（按 120 m 网格分块投 / 收阴影，大件另出镜面代理），不进簇流式。
  { land: 'bridge', legacy: null, clusters: [] },
]

/** 部件离所有簇外缘超过该距离时改进网格簇（园路灯、围栏远端、散落摆件）。 */
export const ROUTE_MARGIN_M = 20
/** 散件网格边长（米）。 */
export const GRID_CELL_M = 80

export interface RegisteredCluster {
  readonly key: string
  readonly land: LandId
  readonly spec: ClusterSpec
}

/** 全部片区簇（键 = ClusterKey `${land}/${id}`）。 */
export function listClusters(): readonly RegisteredCluster[] {
  const out: RegisteredCluster[] = []
  for (const e of MLD_LANDS) for (const spec of e.clusters) out.push({ key: `${e.land}/${spec.id}`, land: e.land, spec })
  return out
}

/** 旧构建函数（按 MLD_LANDS 顺序）。 */
export function legacyAdapters(): readonly LegacyLandAdapter[] {
  const out: LegacyLandAdapter[] = []
  for (const e of MLD_LANDS) if (e.legacy) out.push(e.legacy)
  return out
}

/** 已迁移到片区卡的区（R3：gate / china；R4 逐区追加）。 */
export function landSpecs(): readonly LandSpec[] {
  const out: LandSpec[] = []
  for (const e of MLD_LANDS) if (e.spec) out.push(e.spec)
  return out
}

/** 吉祥物巡游折线（R3：正门皮索款一条；R1b-5：中国城城门广场第 2 只；R1b-6 各区追加）。 */
export function mascotRoutes(): readonly (readonly XZ[])[] {
  return [
    GATE_LAYOUT.mascotLoop, CHINA_LAYOUT.mascotLoop, WEST_LAYOUT.mascotLoop, DREAM_LAYOUT.mascotLoop, PIRATE_LAYOUT.mascotLoop,
    PACIFIC_LAYOUT.mascotLoop, EUROPE_LAYOUT.mascotLoop, MANTUOLUO_LAYOUT.mascotLoop,
  ]
}

/** 折线中心（吉祥物陈设锚点）。 */
function loopCenter(loop: readonly XZ[]): XZ {
  return [loop.reduce((s, p) => s + p[0], 0) / loop.length, loop.reduce((s, p) => s + p[1], 0) / loop.length]
}

/** R1b-6a / 6b 片区道具高度（atmos 入画判定取道具视觉中心；6b 只加新键，不改 6a 已有键）。 */
const TALL_PROP_Y: Readonly<Record<string, number>> = {
  flag: 3.6, pennant: 3.2, 'candy-lamp': 3.2, lollipop: 2.6, lamp: 3.0, signpost: 2.0, torch: 2.2, spire: 3.0, cactus: 1.8,
  'tiki-torch': 2.3, totem: 3.0, surfboards: 1.4, 'grass-stall': 2.0,
  'gas-lamp': 3.0, cypress: 2.5, 'flower-cart': 1.6,
  'lantern-post': 2.4, 'wish-tree': 3.5, 'stone-lantern': 1.4,
}

/**
 * atmos 陈设锚点（R1b-5）：片区卡道具（正门 / 中国城，按 propCategory 归类）+ 吉祥物（正门假山雕塑组、中国城巡游线中心）。
 * R1b-6 各区迁卡后在此追加。
 */
export function landPropAnchors(): readonly PropAnchor[] {
  const out: PropAnchor[] = []
  for (const p of GATE_LAYOUT.props) out.push({ kind: propCategory(p.kind), x: p.at[0], z: p.at[1], y: p.kind === 'flag-tall' ? 4 : 1.2 })
  for (const p of CHINA_LAYOUT.props) out.push({ kind: propCategory(p.kind), x: p.at[0], z: p.at[1], y: 1.2 })
  // R1b-5b：精舍街跨街灯笼串（取串中点，离地 = 两端挂点均值 − 下垂）+ 北排补铺面檐下幌子
  for (const r of CHINA_LAYOUT.street.runs) {
    out.push({ kind: 'lantern', x: (r.a[0] + r.c[0]) / 2, z: (r.a[2] + r.c[2]) / 2, y: (r.a[1] + r.c[1]) / 2 - r.sag })
  }
  for (const f of CHINA_LAYOUT.streetFronts.shops) {
    const lx = f.hw - 0.12
    const lz = f.hd + 0.72
    out.push({ kind: 'banner', x: f.x + lx * Math.cos(f.yaw) + lz * Math.sin(f.yaw), z: f.z - lx * Math.sin(f.yaw) + lz * Math.cos(f.yaw), y: f.wallH - 0.6 })
  }
  out.push({ kind: 'mascot', x: MLD_PARK.mascotRock.x, z: MLD_PARK.mascotRock.z, y: 3 })
  const loop = CHINA_LAYOUT.mascotLoop
  const cx = loop.reduce((s, p) => s + p[0], 0) / loop.length
  const cz = loop.reduce((s, p) => s + p[1], 0) / loop.length
  out.push({ kind: 'mascot', x: cx, z: cz, y: 1.4 })
  // R1b-6a：正门→中国城步行带 + 西部 / 梦幻 / 海盗三区片区卡道具与吉祥物巡游中心
  const r6a: readonly { readonly kind: string; readonly at: XZ }[] = [...PROMENADE_LAYOUT.props, ...WEST_LAYOUT.props, ...DREAM_LAYOUT.props, ...PIRATE_LAYOUT.props]
  for (const p of r6a) out.push({ kind: propCategory(p.kind), x: p.at[0], z: p.at[1], y: TALL_PROP_Y[p.kind] ?? 1.2 })
  for (const l of [WEST_LAYOUT.mascotLoop, DREAM_LAYOUT.mascotLoop, PIRATE_LAYOUT.mascotLoop]) {
    const [mx, mz] = loopCenter(l)
    out.push({ kind: 'mascot', x: mx, z: mz, y: 1.4 })
  }
  // R1b-6b：南太平洋 / 欧洲区 / 曼佗罗三区片区卡道具与吉祥物巡游中心
  const r6b: readonly { readonly kind: string; readonly at: XZ }[] = [...PACIFIC_LAYOUT.props, ...EUROPE_LAYOUT.props, ...MANTUOLUO_LAYOUT.props]
  for (const p of r6b) out.push({ kind: propCategory(p.kind), x: p.at[0], z: p.at[1], y: TALL_PROP_Y[p.kind] ?? 1.2 })
  for (const l of [PACIFIC_LAYOUT.mascotLoop, EUROPE_LAYOUT.mascotLoop, MANTUOLUO_LAYOUT.mascotLoop]) {
    const [mx, mz] = loopCenter(l)
    out.push({ kind: 'mascot', x: mx, z: mz, y: 1.4 })
  }
  return out
}

/**
 * 不归属片区卡的全园声源（R1b-5：6 座 L1 大设施里 4 座的尖叫，只由 landCues 触发、不自动轮播）。
 * 旧片区迁卡后应移进各自 LandSpec.sounds。
 */
export function extraSounds(): readonly SoundSourceSpec[] {
  return bigRideSounds()
}

const cueBuf: string[] = []

/** (t0, t1] 内应触发的设施同步声源 id（尖叫等，与设施动画同一时钟 atmo.uTime）。R4 各区追加。 */
export function landCues(t0: number, t1: number, out: string[]): string[] {
  out.length = 0
  for (const id of chinaRideCues(t0, t1, cueBuf)) out.push(id)
  for (const id of bigRideCues(t0, t1, cueBuf)) out.push(id)
  for (const id of dreamRideCues(t0, t1, cueBuf)) out.push(id)
  return out
}
