/**
 * 笑满天攻略数据（L0 · 纯数据 · 零 DOM，Node 单测）。
 *
 * 价目一律读各设施自己的经济常量（改价这里自动跟），设施位置取 contract 选址 / 玩法选址常量，
 * 营业时段取 park/style/park-clock。面板（panel.ts）只管排版，不写任何数字。
 */
import { MLD_SITES, MLD_ZONE_LABEL, type MldZoneId } from '../contract.ts'
import { QUEUE_SIGNS } from '../park/dress/queue-signs.ts'
import { CLAW } from '../park/extras/claw/rules.ts'
import { CLAW_SITE } from '../park/extras/claw/site.ts'
import { BALLOON_CATALOG } from '../park/extras/eggs/balloon-catalog.ts'
import { SEAL_IDS, SEAL_REWARD_TICKETS } from '../park/extras/eggs/logic.ts'
import { ticketsFor } from '../park/extras/watergun/rules.ts'
import { WG_SITE } from '../park/extras/watergun/site.ts'
import { LUCKY_TREES } from '../park/flora/ambient-life.ts'
import { PLAN, zoneOfPlan } from '../park/plan.ts'
import { PLAY_MARKS } from '../park/play/marks.ts'
import { rewardFor } from '../park/play/minigame.ts'
import { DODGE_SITE, DRAGON_SITE, FREEZE_SITE, LANTERN_SITE, PARADE_SITE, PHOTO_SITE, RAT_SITE, RIDDLE_SITE, RING_SITE, TOP_SITE, XIUQIU_SITE } from '../park/play/games/sites.ts'
import { BUMP_SITE } from '../park/extras/bumper/site.ts'
import { SHOOT_SITE } from '../park/extras/shooting/site.ts'
import {
  PARK_CLEARING_MIN,
  PARK_CLOSE_MIN,
  PARK_DUSK_MIN,
  PARK_EVENING_MIN,
  PARK_FIREWORKS_MIN,
  PARK_OPEN_MIN,
  PHASE_STATUS_LABEL,
  type ParkPhase,
} from '../park/style/park-clock.ts'
import { PRICES as CAROUSEL_PRICES } from '../park/rides/china.carousel/stables.ts'
import { CHARTER_COST as SHENMA_CHARTER, SHOWS as SHENMA_SHOWS } from '../park/rides/china.shenma/catalog.ts'
import { SKINS as SWING_SKINS } from '../park/rides/china.swing/gameplay.ts'
import { PASS_TIERS as DREAM_CASTLE_PASS } from '../park/rides/dream.castle/contract.ts'
import { MOUNT_SPECS as WATER_MOUNTS } from '../park/rides/dream.water/rules.ts'
import { PANDA_ECONOMY } from '../park/rides/europe.panda/gameplay.ts'
import { VENICE_KILNS } from '../park/rides/europe.venice/economy.ts'
import { CRUISE_TIERS } from '../park/rides/mantuoluo.cruise/economy.ts'
import { LANTERN_OFFERINGS as FUMAN_LANTERNS } from '../park/rides/mantuoluo.fuman/rules.ts'
import { OFFERINGS as YUELAO_OFFERINGS } from '../park/rides/mantuoluo.yuelao/oracle.ts'
import { BUNGEE_TIERS } from '../park/rides/pacific.bungee/constants.ts'
import { GACHA_COST as COASTER_GACHA, VIP_PASS_COST as COASTER_VIP } from '../park/rides/pacific.coaster/economy.ts'
import { LOADOUTS as LASER_LOADOUTS } from '../park/rides/pacific.laser/catalog.ts'
import { DAILY_CAP as CASTLE_DAILY_CAP } from '../park/rides/west.castle/economy.ts'
import { HIT_TICKETS as CASTLE_HIT, PERFECT_BONUS as CASTLE_PERFECT } from '../park/rides/west.castle/stage.ts'
import { RIDE_TIERS as JOURNEY_TIERS } from '../park/rides/west.journey/economy.ts'

// ── 片区 ────────────────────────────────────────────────────────────────

/** 攻略里片区的先后（正门进园顺时针）。 */
export const ZONE_ORDER: readonly MldZoneId[] = ['gate', 'china', 'west', 'dream', 'pirate', 'pacific', 'europe', 'mantuoluo', 'bridge']

export const zoneName = (z: MldZoneId): string => MLD_ZONE_LABEL[z]?.name ?? ''

const zoneAt = (x: number, z: number): MldZoneId => zoneOfPlan(x, z, { anyGround: true }) ?? 'gate'
const zoneOfRide = (id: string): MldZoneId => {
  const z = id.split('.')[0] as MldZoneId
  return z in MLD_ZONE_LABEL ? z : 'gate'
}

// ── 券：价目 ─────────────────────────────────────────────────────────────

export interface PricePart {
  /** 花在什么上（两个字）。 */
  readonly what: string
  /** 付费档价格，升序去重（免费档不列）。 */
  readonly costs: readonly number[]
}
export interface PriceRow {
  readonly id: string
  readonly name: string
  readonly zone: MldZoneId | null
  readonly parts: readonly PricePart[]
}

const paid = (xs: Iterable<number>): number[] => [...new Set([...xs].filter(n => Number.isFinite(n) && n > 0))].sort((a, b) => a - b)
const part = (what: string, xs: Iterable<number>): PricePart => ({ what, costs: paid(xs) })
const costOf = <T extends { readonly cost: number }>(xs: Iterable<T> | Readonly<Record<string, T>>): number[] =>
  (Symbol.iterator in Object(xs) ? [...(xs as Iterable<T>)] : Object.values(xs as Record<string, T>)).map(t => t.cost)

const rideName = (id: string): string => QUEUE_SIGNS[id]?.text ?? (id === 'europe.venice' ? '威尼斯商店' : id)
const ride = (id: string, ...parts: PricePart[]): PriceRow => ({ id, name: rideName(id), zone: zoneOfRide(id), parts })

export const PRICE_ROWS: readonly PriceRow[] = [
  ride('china.carousel', part('许愿', [CAROUSEL_PRICES.WISH_SINGLE, CAROUSEL_PRICES.WISH_TRIPLE])),
  ride('china.swing', part('租座', Object.values(SWING_SKINS).map(s => s.rentCost))),
  ride('china.shenma', part('换片', costOf(SHENMA_SHOWS)), part('包场', [SHENMA_CHARTER])),
  ride('west.journey', part('座位', costOf(JOURNEY_TIERS))),
  ride('dream.castle', part('座位', costOf(DREAM_CASTLE_PASS))),
  ride('dream.water', part('坐骑', costOf(WATER_MOUNTS))),
  ride('pacific.bungee', part('跳法', costOf(BUNGEE_TIERS))),
  ride('pacific.coaster', part('贵宾', [COASTER_VIP]), part('扭蛋', [COASTER_GACHA])),
  ride('pacific.laser', part('军令', costOf(LASER_LOADOUTS))),
  ride('europe.panda', part('贵宾', [PANDA_ECONOMY.VIP_PASS_COST])),
  ride('europe.venice', part('开窑', costOf(VENICE_KILNS))),
  ride('mantuoluo.yuelao', part('求签', costOf(YUELAO_OFFERINGS))),
  ride('mantuoluo.fuman', part('祈灯', costOf(FUMAN_LANTERNS))),
  ride('mantuoluo.cruise', part('船舱', costOf(CRUISE_TIERS))),
  { id: 'extra.claw', name: CLAW_SITE.name, zone: zoneAt(CLAW_SITE.origin[0], CLAW_SITE.origin[1]), parts: [part('每局', [CLAW.cost])] },
  { id: 'extra.balloon', name: '气球摊', zone: null, parts: [part('气球', BALLOON_CATALOG.map(b => b.price))] },
]

/** 「座位 5 · 15 券」；档位多于 3 个写区间「5–30 券」。 */
export function priceText(row: PriceRow): string {
  const segs = row.parts
    .filter(p => p.costs.length)
    .map(p => {
      const c = p.costs
      return `${p.what} ${c.length > 3 ? `${c[0]}–${c[c.length - 1]}` : c.join(' · ')}`
    })
  return segs.length ? `${segs.join(' · ')} 券` : '免费'
}

// ── 券：怎么得 / 怎么花 ──────────────────────────────────────────────────

export interface GuideLine {
  /** 左列短词（键名 / 来源）。 */
  readonly k: string
  /** 一句话。 */
  readonly t: string
}

const treeMin = Math.min(...LUCKY_TREES.map(t => t.reward))
const treeMax = Math.max(...LUCKY_TREES.map(t => t.reward))
const range = (a: number, b: number) => (a === b ? `${a}` : `${a}–${b}`)

export const EARN_LINES: readonly GuideLine[] = [
  { k: '小游戏', t: `第 1 名 ${rewardFor(1, 4)} 券，第 2 名 ${rewardFor(2, 4)}，第 3 名 ${rewardFor(3, 4)}，其余 ${rewardFor(4, 5)}；单人局 ${rewardFor(1, 1)}` },
  { k: '水枪大战', t: `赢 ${ticketsFor(1, false)} 券，平 ${ticketsFor(0, false)}，输 ${ticketsFor(-1, false)}，MVP 再加 ${ticketsFor(1, true) - ticketsFor(1, false)}` },
  { k: '坐设施', t: '不少设施下车按表现发券，还有成就奖励' },
  { k: '魔术城堡', t: `免费看，藏鸽、喊停、穿环每关 ${CASTLE_HIT} 券，五关全成再加 ${CASTLE_PERFECT}，日上限 ${CASTLE_DAILY_CAP}` },
  { k: '摇桂花树', t: `每棵 ${range(treeMin, treeMax)} 券，一分钟后可再摇` },
  { k: '隐藏石印', t: `集齐 ${SEAL_IDS.length} 枚送 ${SEAL_REWARD_TICKETS} 券` },
  { k: '每日首访', t: '不少设施每天第一次来会送券' },
]

export const SPEND_LINES: readonly GuideLine[] = [
  { k: '升级座位', t: '落座后底部出现座位档，点一档就扣券' },
  { k: '其他玩法', t: '抽卡、换装、求签、祈灯，都在该设施的券面板里' },
  { k: '不花也行', t: '普通座、普通档一律免费；券不够不会扣' },
  { k: '余额', t: '屏幕上的「余 N 券」就是你的券，点一下看说明' },
]

// ── 设施清单（地图标位）────────────────────────────────────────────────

export interface Facility {
  readonly id: string
  readonly name: string
  readonly zone: MldZoneId
  readonly kind: 'ride' | 'game'
  readonly x: number
  readonly z: number
}

/** 大项目 id → contract 选址键。 */
const RIDE_SITE: Readonly<Record<string, keyof typeof MLD_SITES>> = {
  'china.carousel': 'carousel',
  'china.swing': 'swing',
  'china.spin': 'extremeSpin',
  'china.shenma': 'shenma',
  'west.htl': 'hongtianlei',
  'west.journey': 'magicalJourney',
  'west.castle': 'magicCastle',
  'dream.castle': 'dreamCastle',
  'dream.flying': 'flyingTower',
  'dream.scream': 'screamSwing',
  'dream.water': 'waterWorld',
  'pirate.ship': 'pirateShip',
  'pirate.storm': 'stormWaves',
  'pacific.bungee': 'bungee',
  'pacific.surf': 'surfStation',
  'pacific.coaster': 'coasterStation',
  'pacific.laser': 'laserPool',
  'europe.kart': 'kart',
  'europe.panda': 'blueCastle',
  'europe.venice': 'pinkHouse',
  'mantuoluo.yuelao': 'yuelao',
  'mantuoluo.fuman': 'fumanyuntian',
  'mantuoluo.cruise': 'cruisePier',
}

/** 玩法印 id → 名字（取各玩法选址常量里的 name；寻宝 / 剧场的名字只写在各自 index 里）。 */
const GAME_NAME: Readonly<Record<string, string>> = {
  [XIUQIU_SITE.id]: XIUQIU_SITE.name,
  [RING_SITE.id]: RING_SITE.name,
  [DRAGON_SITE.id]: DRAGON_SITE.name,
  [RIDDLE_SITE.id]: RIDDLE_SITE.name,
  [PARADE_SITE.id]: PARADE_SITE.name,
  [LANTERN_SITE.id]: LANTERN_SITE.name,
  [RAT_SITE.id]: RAT_SITE.name,
  [PHOTO_SITE.id]: PHOTO_SITE.name,
  [FREEZE_SITE.id]: FREEZE_SITE.name,
  [DODGE_SITE.id]: DODGE_SITE.name,
  [TOP_SITE.id]: TOP_SITE.name,
  'extra.shooting': SHOOT_SITE.name,
  'extra.bumper': BUMP_SITE.name,
  'extra.claw': CLAW_SITE.name,
  'extra.treasure': '骷髅岩寻宝',
  'extra.theatre': '欢乐剧场',
}

const zoneRank = (z: MldZoneId) => {
  const i = ZONE_ORDER.indexOf(z)
  return i < 0 ? ZONE_ORDER.length : i
}

export const FACILITIES: readonly Facility[] = (() => {
  const out: Facility[] = []
  for (const [id, key] of Object.entries(RIDE_SITE)) {
    const s = MLD_SITES[key]
    out.push({ id, name: rideName(id), zone: zoneOfRide(id), kind: 'ride', x: s.x, z: s.z })
  }
  for (const m of PLAY_MARKS) out.push({ id: m.id, name: GAME_NAME[m.id] ?? m.id, zone: zoneAt(m.x, m.z), kind: 'game', x: m.x, z: m.z })
  out.push({ id: WG_SITE.id, name: WG_SITE.name, zone: zoneAt(WG_SITE.at[0], WG_SITE.at[1]), kind: 'game', x: WG_SITE.at[0], z: WG_SITE.at[1] })
  // 同片区：大项目在前，小游戏在后，各自保持登记顺序
  return out
    .map((f, i) => ({ f, i }))
    .sort((a, b) => zoneRank(a.f.zone) - zoneRank(b.f.zone) || (a.f.kind === b.f.kind ? 0 : a.f.kind === 'ride' ? -1 : 1) || a.i - b.i)
    .map(x => x.f)
})()

// ── 全园图投影（同 park/minimap.ts：陆地四环外包 36 m，等比铺进画布居中）──────

const ATLAS_PAD_M = 36

export interface AtlasFrame {
  readonly x0: number
  readonly z0: number
  readonly wm: number
  readonly hm: number
}

let frame: AtlasFrame | null = null
export function atlasFrame(): AtlasFrame {
  if (frame) return frame
  let minX = Infinity
  let maxX = -Infinity
  let minZ = Infinity
  let maxZ = -Infinity
  for (const ring of [PLAN.eastMainland, PLAN.westIsland, PLAN.mantuoluoWalk, PLAN.parkingLot])
    for (const [x, z] of ring) {
      if (x < minX) minX = x
      if (x > maxX) maxX = x
      if (z < minZ) minZ = z
      if (z > maxZ) maxZ = z
    }
  frame = { x0: minX - ATLAS_PAD_M, z0: minZ - ATLAS_PAD_M, wm: maxX - minX + ATLAS_PAD_M * 2, hm: maxZ - minZ + ATLAS_PAD_M * 2 }
  return frame
}

/** 园区坐标 → w×h 画布上的点（与 ParkMapPainter.atlas 同一套等比居中）。 */
export function atlasPoint(x: number, z: number, w: number, h: number): { x: number; y: number } {
  const f = atlasFrame()
  const k = Math.min(w / f.wm, h / f.hm)
  return { x: (w - f.wm * k) / 2 + (x - f.x0) * k, y: (h - f.hm * k) / 2 + (z - f.z0) * k }
}

// ── 日夜 ────────────────────────────────────────────────────────────────

export const hhmm = (min: number): string => `${String(Math.floor(min / 60) % 24).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`

export interface ClockRow {
  readonly phase: ParkPhase
  readonly at: string
  readonly label: string
  readonly t: string
}

export function clockRows(direct: boolean): readonly ClockRow[] {
  const row = (phase: ParkPhase, min: number, t: string): ClockRow => ({ phase, at: hhmm(min), label: PHASE_STATUS_LABEL[phase], t })
  return [
    row('day', PARK_OPEN_MIN, '开园，设施和小游戏全开'),
    row('dusk', PARK_DUSK_MIN, '天色转金，适合拍照'),
    row('evening', PARK_EVENING_MIN, '全园亮灯，夜场开始'),
    row('fireworks', PARK_FIREWORKS_MIN, `灵湖放烟花，到 ${hhmm(PARK_CLEARING_MIN)}`),
    row('clearing', PARK_CLEARING_MIN, '广播提醒返程'),
    row('closed', PARK_CLOSE_MIN, direct ? '闭园（直达模式不会送你走）' : '闭园，自动送回桂林市区'),
  ]
}

export const CLOCK_TIPS: readonly GuideLine[] = [
  { k: '时间', t: '园里用北京时间，和现实同步' },
  { k: '看夜景', t: '白天点顶部时间条的「夜场预览 10s」先看一眼' },
  { k: '看烟花', t: `${hhmm(PARK_FIREWORKS_MIN)} 后时间条按钮可直达灵湖烟花位` },
]
