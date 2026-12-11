/**
 * 梦幻水世界 `dream.water` 激流大冲关 · 潮汐冲浪赛纯逻辑（L0 · 零 THREE / DOM，Node 单测）。
 *
 * - 钱包一律走 GlolPlayLink（契约见 play/glol-link.ts：不足 → null 不扣）；本文件只拥有玩家档案
 *   （坐骑图鉴、最佳纪录、黄金潮汐秀 / 黄金挑战赛、首礼标记），持久化在 storage[WATER_STORAGE_KEY]。
 * - storage 为 null 或读写抛错只记内存；坏数据逐字段兜底，绝不抛；每次操作先并存储现值（跨页签不互覆）。
 * - 滑道小游戏 createWaterGame 完全确定性：同 seed / slot / mount / goldenRun 必得同道具布局与同 NPC 榜。
 */
import type { GlolPlayLink } from '../../play/glol-link.ts'
import type { StampStorage } from '../../play/stamps.ts'

export const WATER_STORAGE_KEY = 'mld.water.v1'

export const MOUNT_IDS = ['wave', 'flamingo', 'koi', 'crown'] as const
export type MountId = (typeof MOUNT_IDS)[number]

export interface MountSpec {
  id: MountId
  name: string
  tagline: string
  /** 解锁价（奖券张）；wave 免费默认拥有。 */
  cost: number
  /** 吸珠半径加成（比例）。 */
  pickupBonus: number
  /** 开局自带涡流能量 0..1。 */
  initEnergy: number
  /** 结算分数倍率。 */
  scoreMult: number
  /** 尾迹颜色（十六进制）。 */
  trailColor: number
}

export const MOUNT_SPECS: readonly MountSpec[] = [
  { id: 'wave', name: '碧波浪花圈', tagline: '碧浪初雪，浪花随行', cost: 0, pickupBonus: 0, initEnergy: 0, scoreMult: 1.0, trailColor: 0x4fc3f7 },
  { id: 'flamingo', name: '粉钻火烈鸟', tagline: '柔粉尾迹，吸珠 +10%', cost: 8, pickupBonus: 0.1, initEnergy: 0.15, scoreMult: 1.05, trailColor: 0xf48fb1 },
  { id: 'koi', name: '琉璃锦鲤板', tagline: '鎏金尾浪，吸珠 +25%，分数 ×1.15', cost: 15, pickupBonus: 0.25, initEnergy: 0.3, scoreMult: 1.15, trailColor: 0xffc94d },
  { id: 'crown', name: '水晶潮汐王冠', tagline: '彩虹星砂，吸珠 +38%，开局半涡流，分数 ×1.25', cost: 30, pickupBonus: 0.38, initEnergy: 0.5, scoreMult: 1.25, trailColor: 0xffe082 },
]

const MOUNT_MAP = new Map<MountId, MountSpec>(MOUNT_SPECS.map(s => [s.id, s]))
export const mountSpec = (id: MountId): MountSpec => MOUNT_MAP.get(id) ?? MOUNT_MAP.get('wave')!

/** 商业常量（奖券张 / 秒）。 */
export const WATER_ECONOMY = {
  /** 引爆 18 秒全园黄金潮汐双彩虹水幕秀。 */
  goldenShowCost: 2,
  goldenShowDuration: 18,
  /** 本局黄金珍珠挑战赛：交错 6 枚黄金珍珠 + 满涡流 + 结算奖券 ×2。 */
  goldenRunCost: 3,
  firstRideBonus: 3,
  firstSplashBonus: 2,
  firstSssBonus: 4,
} as const

export type SurfGrade = 'B' | 'A' | 'S' | 'SS' | 'SSS'
export type WaterRankTitle = '初探浪客' | '翡翠冲浪手' | '黄金驭浪师' | '潮汐之王'

export interface WaterProfile {
  /** 始终包含 'wave'。 */
  owned: MountId[]
  equipped: MountId
  bestScore: number
  bestCombo: number
  rides: number
  sssCount: number
  showsTriggered: number
  firstSplashClaimed: boolean
  /** 已购下一局黄金挑战赛待消耗。 */
  goldenRunArmed: boolean
}

export type BuyFail = { ok: false; reason: 'insufficient'; need: number; balance: number }

export interface WaterStore {
  profile(): WaterProfile
  balance(): number
  rankTitle(): WaterRankTitle
  buyOrEquipMount(id: MountId): { ok: true; action: 'bought' | 'equipped'; balance: number } | BuyFail
  buyGoldenShow(): { ok: true; balance: number } | BuyFail
  buyGoldenRun(): { ok: true; balance: number; alreadyArmed?: boolean } | BuyFail
  /** 开始一局时消耗已购标志，返回本局是否黄金赛。 */
  consumeGoldenRun(): boolean
  /** 首次踩北侧潮汐踏板被淋湿：未领过发 firstSplashBonus 并置标记，领过返回 0。 */
  claimFirstSplash(): number
  recordRun(res: SurfResult): { tickets: number; newBest: boolean; firstRide: boolean; firstSss: boolean; balance: number }
}

/* ---------------- 档案持久化 ---------------- */

const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0)
const nat = (v: unknown): number => Math.max(0, Math.floor(num(v)))
const isMount = (v: unknown): v is MountId => MOUNT_IDS.includes(v as MountId)
const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v))

export function defaultWaterProfile(): WaterProfile {
  return {
    owned: ['wave'],
    equipped: 'wave',
    bestScore: 0,
    bestCombo: 0,
    rides: 0,
    sssCount: 0,
    showsTriggered: 0,
    firstSplashClaimed: false,
    goldenRunArmed: false,
  }
}

/** 坏数据逐字段兜底：不认识的坐骑丢弃、wave 永远在、装备必须已拥有。 */
export function parseWaterProfile(raw: string | null): WaterProfile {
  const d = defaultWaterProfile()
  let o: Record<string, unknown>
  try {
    const v: unknown = raw ? JSON.parse(raw) : null
    if (!v || typeof v !== 'object') return d
    o = v as Record<string, unknown>
  } catch {
    return d
  }
  const owned = [...new Set((Array.isArray(o.owned) ? o.owned : []).filter(isMount))]
  if (!owned.includes('wave')) owned.unshift('wave')
  return {
    owned,
    equipped: isMount(o.equipped) && owned.includes(o.equipped) ? o.equipped : 'wave',
    bestScore: nat(o.bestScore),
    bestCombo: nat(o.bestCombo),
    rides: nat(o.rides),
    sssCount: nat(o.sssCount),
    showsTriggered: nat(o.showsTriggered),
    firstSplashClaimed: o.firstSplashClaimed === true,
    goldenRunArmed: o.goldenRunArmed === true,
  }
}

/** 跨页签合并：计数各自取大、坐骑取并集、布尔取或；装备优先取盘上合法值。 */
const mergeProfile = (a: WaterProfile, b: WaterProfile): WaterProfile => {
  const owned = [...new Set([...a.owned, ...b.owned])]
  const equipped = owned.includes(b.equipped) ? b.equipped : owned.includes(a.equipped) ? a.equipped : 'wave'
  return {
    owned,
    equipped,
    bestScore: Math.max(a.bestScore, b.bestScore),
    bestCombo: Math.max(a.bestCombo, b.bestCombo),
    rides: Math.max(a.rides, b.rides),
    sssCount: Math.max(a.sssCount, b.sssCount),
    showsTriggered: Math.max(a.showsTriggered, b.showsTriggered),
    firstSplashClaimed: a.firstSplashClaimed || b.firstSplashClaimed,
    goldenRunArmed: a.goldenRunArmed || b.goldenRunArmed,
  }
}

const readDisk = (storage: StampStorage | null): WaterProfile | null => {
  try {
    return storage ? parseWaterProfile(storage.getItem(WATER_STORAGE_KEY)) : null
  } catch {
    return null
  }
}

const GRADE_TICKETS: Record<SurfGrade, number> = { B: 1, A: 2, S: 3, SS: 4, SSS: 5 }

export function createWaterStore(storage: StampStorage | null, link: GlolPlayLink): WaterStore {
  let p = readDisk(storage) ?? defaultWaterProfile()
  /** 每次操作先并存储现值，不拿旧内存覆盖别的页签刚写的档案。 */
  const sync = (): WaterProfile => {
    const disk = readDisk(storage)
    if (disk) p = mergeProfile(p, disk)
    return p
  }
  const save = (): void => {
    if (!storage) return
    try {
      storage.setItem(WATER_STORAGE_KEY, JSON.stringify(p))
    } catch {
      /* 存不下只记内存 */
    }
  }
  const need = (cost: number): number => Math.max(0, cost - link.balance())

  return {
    profile: () => JSON.parse(JSON.stringify(sync())) as WaterProfile,
    balance: () => link.balance(),
    rankTitle() {
      const w = sync()
      if (w.rides === 0) return '初探浪客'
      if (w.sssCount > 0 || w.bestScore >= 1800) return '潮汐之王'
      return w.bestScore < 900 ? '翡翠冲浪手' : '黄金驭浪师'
    },
    buyOrEquipMount(id) {
      const w = sync()
      const spec = mountSpec(id)
      if (w.owned.includes(id)) {
        p = { ...w, equipped: id }
        save()
        return { ok: true, action: 'equipped', balance: link.balance() }
      }
      const after = link.spendTickets(spec.cost, `merryland:dream.water.mount.${id}`)
      if (after === null) return { ok: false, reason: 'insufficient', need: need(spec.cost), balance: link.balance() }
      p = { ...w, owned: [...w.owned, id], equipped: id }
      save()
      link.achievement(`merryland:dream.water.mount.${id}`)
      return { ok: true, action: 'bought', balance: after }
    },
    buyGoldenShow() {
      const w = sync()
      const after = link.spendTickets(WATER_ECONOMY.goldenShowCost, 'merryland:dream.water.goldenShow')
      if (after === null) return { ok: false, reason: 'insufficient', need: need(WATER_ECONOMY.goldenShowCost), balance: link.balance() }
      p = { ...w, showsTriggered: w.showsTriggered + 1 }
      save()
      link.achievement('merryland:dream.water.goldenShow')
      return { ok: true, balance: after }
    },
    buyGoldenRun() {
      const w = sync()
      if (w.goldenRunArmed) return { ok: true, balance: link.balance(), alreadyArmed: true }
      const after = link.spendTickets(WATER_ECONOMY.goldenRunCost, 'merryland:dream.water.goldenRun')
      if (after === null) return { ok: false, reason: 'insufficient', need: need(WATER_ECONOMY.goldenRunCost), balance: link.balance() }
      p = { ...w, goldenRunArmed: true }
      save()
      return { ok: true, balance: after }
    },
    consumeGoldenRun() {
      const w = sync()
      if (!w.goldenRunArmed) return false
      p = { ...w, goldenRunArmed: false }
      save()
      return true
    },
    claimFirstSplash() {
      const w = sync()
      if (w.firstSplashClaimed) return 0
      link.grantTickets(WATER_ECONOMY.firstSplashBonus, 'merryland:dream.water.firstSplash')
      p = { ...w, firstSplashClaimed: true }
      save()
      link.achievement('merryland:dream.water.firstSplash')
      return WATER_ECONOMY.firstSplashBonus
    },
    recordRun(res) {
      const w = sync()
      const firstRide = w.rides === 0
      const firstSss = res.grade === 'SSS' && w.sssCount === 0
      let tickets = GRADE_TICKETS[res.grade] * (res.goldenRun ? 2 : 1)
      if (firstRide) tickets += WATER_ECONOMY.firstRideBonus
      if (firstSss) tickets += WATER_ECONOMY.firstSssBonus
      const newBest = res.score > w.bestScore
      const balance = link.grantTickets(tickets, 'merryland:dream.water')
      p = {
        ...w,
        rides: w.rides + 1,
        bestScore: Math.max(w.bestScore, res.score),
        bestCombo: Math.max(w.bestCombo, res.maxCombo),
        sssCount: w.sssCount + (res.grade === 'SSS' ? 1 : 0),
      }
      save()
      link.achievement(`merryland:dream.water.grade.${res.grade}`)
      if (firstRide) link.achievement('merryland:dream.water.firstRide')
      if (firstSss) link.achievement('merryland:dream.water.sss')
      if (res.goldenRun) link.achievement('merryland:dream.water.goldenRun')
      if (res.bucketSynced) link.achievement('merryland:dream.water.bucketSync')
      return { tickets, newBest, firstRide, firstSss, balance }
    },
  }
}

/* ---------------- 滑道冲浪小游戏 ---------------- */

export const SLIDE_START_T = 23.5
export const SLIDE_END_T = 31.5
export const RIDE_TOTAL_T = 40
/** 横向夹位（米）：宝蓝滑槽内半宽 0.6 m，留足余量。 */
export const LANE_LIMIT = 0.46
/** 落水 splash 段结束、进入 done 的路线时刻。 */
const SPLASH_END_T = 39.0
/** 蓄能节拍周期（秒）与窗口（周期末 0.3 s）。 */
const BEAT_PERIOD = 1.2
const BEAT_WINDOW = 0.3
/** 基础吸珠半径（米），坐骑加成按比例放大，涡流冲刺再 ×1.75。 */
const BASE_PICKUP_R = 0.18
const RING_LAT_TOL = 0.55
const BOOST_COST = 0.35
const BOOST_SECONDS = 2.2
const RING_ENERGY = 0.35
const CHARGE_GAIN = 0.25
const BUCKET_SYNC_SCORE = 500

export type PickupKind = 'pearl' | 'star' | 'ring' | 'goldPearl'
export type WaterPhase = 'climb' | 'slide' | 'splash' | 'done'

export interface SlidePickup {
  id: number
  /** 沿滑道比例 0.05..0.95。 */
  u: number
  /** 横向位置（米）∈ [-0.42, 0.42]。 */
  lat: number
  kind: PickupKind
  taken: boolean
  takenAt: number
}

const PICKUP_SCORE: Record<PickupKind, number> = { pearl: 100, star: 280, ring: 180, goldPearl: 350 }

export type WaterGameEvent =
  | { type: 'pickup'; kind: PickupKind; score: number; combo: number; id: number }
  | { type: 'splash'; bucketSync: boolean }

export interface WaterSnapshot {
  phase: WaterPhase
  slideU: number
  lat: number
  roll: number
  energy: number
  boostLeft: number
  /** 连击倍率顶到 ×5（combo ≥ 12）。 */
  fever: boolean
  score: number
  combo: number
  maxCombo: number
  takenCount: number
  totalPickups: number
  bucketSynced: boolean
  beatHot: boolean
  pickups: readonly SlidePickup[]
}

export interface BoardRow {
  name: string
  score: number
  me: boolean
}

export interface SurfResult {
  score: number
  maxCombo: number
  grade: SurfGrade
  /** 1..20，与本班 19 名 NPC 确定性比拼。 */
  rank: number
  bucketSynced: boolean
  goldenRun: boolean
  mount: MountId
  pickupsHit: number
  pickupsTotal: number
  /** 前 5 名排行榜（含自己）。 */
  board: readonly BoardRow[]
}

export interface WaterGame {
  step(dt: number, routeT: number, axisX: number, bucketPouring: boolean): readonly WaterGameEvent[]
  pulse(): { ok: boolean; kind: 'charge' | 'boost' | 'none'; perfect?: boolean }
  snapshot(): WaterSnapshot
  result(): SurfResult
}

/** 确定性 RNG（mulberry32）：道具布局与 NPC 榜同 seed 必同。 */
function seededRng(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const NPC_NAMES = [
  '浪里白条', '阿桂', '小螺号', '漓江渔火', '象山月光', '叠彩山风', '七星伴月',
  '伏波晚浪', '桃花江畔', '芦笛岩光', '遇龙竹筏', '银子岩晶', '龙脊云梯',
  '黄布倒影', '九马画山', '兴坪老渔', '西街灯火', '碧莲峰影', '书童山月',
] as const

function buildPickups(seed: number, goldenRun: boolean): SlidePickup[] {
  const rnd = seededRng(seed ^ 0x57a7e)
  const out: SlidePickup[] = []
  const phase = rnd() * Math.PI * 2
  let id = 0
  const push = (u: number, lat: number, kind: PickupKind): void => {
    out.push({ id: id++, u: clamp(u, 0.05, 0.95), lat: clamp(lat, -0.42, 0.42), kind, taken: false, takenAt: 0 })
  }
  // 18 枚珍珠沿平滑 S 曲线压弯线。
  for (let i = 0; i < 18; i++) {
    const u = 0.05 + (0.9 * i) / 17
    push(u, 0.36 * Math.sin(u * Math.PI * 2.2 + phase), 'pearl')
  }
  // 3 枚高难外槽星（±0.40 m）。
  const starU = [0.18, 0.48, 0.78] as const
  for (let i = 0; i < starU.length; i++) {
    const sign = (i + (rnd() > 0.5 ? 1 : 0)) % 2 === 0 ? 1 : -1
    push(starU[i]!, sign * 0.4, 'star')
  }
  // 3 道涡流加速门。
  for (const u of [0.25, 0.55, 0.82] as const) push(u, 0, 'ring')
  // 黄金挑战赛：6 枚黄金珍珠与珍珠交错。
  if (goldenRun) {
    for (let i = 0; i < 6; i++) {
      const u = 0.1 + (0.8 * i) / 5 + 0.025
      push(u, (i % 2 === 0 ? 1 : -1) * (0.16 + rnd() * 0.12), 'goldPearl')
    }
  }
  return out.sort((a, b) => a.u - b.u)
}

const gradeOf = (score: number): SurfGrade =>
  score < 600 ? 'B' : score < 1100 ? 'A' : score < 1700 ? 'S' : score < 2400 ? 'SS' : 'SSS'

const phaseOf = (routeT: number): WaterPhase =>
  routeT < SLIDE_START_T ? 'climb' : routeT < SLIDE_END_T ? 'slide' : routeT < SPLASH_END_T ? 'splash' : 'done'

const comboMult = (combo: number): number => 1 + Math.min(4, Math.floor(combo / 3))

export function createWaterGame(opts: { seed: number; slot: number; mount: MountId; goldenRun: boolean }): WaterGame {
  const spec = mountSpec(opts.mount)
  const pickups = buildPickups(opts.seed, opts.goldenRun)
  const npcRnd = seededRng((opts.seed ^ Math.imul(opts.slot + 1, 0x9e3779b9)) >>> 0)
  const npcs: BoardRow[] = NPC_NAMES.map(name => ({ name, score: 260 + Math.floor(npcRnd() * 2300), me: false }))

  let phase: WaterPhase = 'climb'
  let slideU = 0
  let lat = 0
  let latV = 0
  let roll = 0
  let energy = opts.goldenRun ? 1 : spec.initEnergy
  let boostLeft = 0
  let score = 0
  let combo = 0
  let maxCombo = 0
  let takenCount = 0
  let bucketSynced = false
  let beatPhase = 0

  const beatHot = (): boolean => phase === 'climb' && beatPhase >= BEAT_PERIOD - BEAT_WINDOW
  const pickupR = (): number => BASE_PICKUP_R * (1 + spec.pickupBonus) * (boostLeft > 0 ? 1.75 : 1)

  const takePickup = (p: SlidePickup, routeT: number, events: WaterGameEvent[]): void => {
    p.taken = true
    p.takenAt = routeT
    takenCount++
    combo++
    maxCombo = Math.max(maxCombo, combo)
    const pts = Math.round(PICKUP_SCORE[p.kind] * comboMult(combo) * spec.scoreMult * (boostLeft > 0 ? 1.5 : 1))
    score += pts
    if (p.kind === 'ring') energy = Math.min(1, energy + RING_ENERGY)
    events.push({ type: 'pickup', kind: p.kind, score: pts, combo, id: p.id })
  }

  return {
    step(dt, routeT, axisX, bucketPouring) {
      const events: WaterGameEvent[] = []
      const d = clamp(num(dt), 0, 0.25)
      const prev = phase
      phase = phaseOf(routeT)
      if (phase === 'climb') {
        beatPhase = (beatPhase + d) % BEAT_PERIOD
        lat = 0
        latV = 0
        roll = 0
      } else if (phase === 'slide') {
        // 平滑弹簧阻尼横移：目标 = 摇杆 × 槽宽，严格夹在 ±LANE_LIMIT。
        const target = clamp(num(axisX), -1, 1) * LANE_LIMIT
        latV += ((target - lat) * 26 - latV * 9) * d
        lat += latV * d
        if (lat < -LANE_LIMIT || lat > LANE_LIMIT) {
          lat = clamp(lat, -LANE_LIMIT, LANE_LIMIT)
          latV = 0
        }
        roll = clamp(latV * 0.4, -0.45, 0.45)
        boostLeft = Math.max(0, boostLeft - d)
        slideU = clamp((routeT - SLIDE_START_T) / (SLIDE_END_T - SLIDE_START_T), 0, 1)
        const r = pickupR()
        for (const p of pickups) {
          if (p.taken || Math.abs(p.u - slideU) >= 0.036) continue
          const tol = p.kind === 'ring' ? RING_LAT_TOL : r
          if (Math.abs(lat - p.lat) < tol) takePickup(p, routeT, events)
        }
      } else {
        boostLeft = Math.max(0, boostLeft - d)
        latV *= Math.max(0, 1 - 4 * d)
        roll *= Math.max(0, 1 - 4 * d)
      }
      if (prev === 'slide' && phase === 'splash') {
        // 天降洪福 · 巨浪同频：落水瞬间恰逢北侧大水桶倾泻。
        if (bucketPouring) {
          bucketSynced = true
          score += BUCKET_SYNC_SCORE
        }
        events.push({ type: 'splash', bucketSync: bucketPouring })
      }
      return events
    },
    pulse() {
      if (phase === 'climb') {
        const hot = beatHot()
        if (hot) energy = Math.min(1, energy + CHARGE_GAIN)
        return { ok: hot, kind: 'charge', perfect: hot }
      }
      if (phase === 'slide' && energy >= BOOST_COST) {
        energy -= BOOST_COST
        boostLeft = BOOST_SECONDS
        return { ok: true, kind: 'boost' }
      }
      return { ok: false, kind: 'none' }
    },
    snapshot() {
      return {
        phase,
        slideU,
        lat,
        roll,
        energy,
        boostLeft,
        fever: comboMult(combo) >= 5,
        score,
        combo,
        maxCombo,
        takenCount,
        totalPickups: pickups.length,
        bucketSynced,
        beatHot: beatHot(),
        pickups: pickups.map(p => ({ ...p })),
      }
    },
    result() {
      const me: BoardRow = { name: '我', score, me: true }
      const rows = [...npcs, me].sort((a, b) => b.score - a.score || Number(b.me) - Number(a.me))
      return {
        score,
        maxCombo,
        grade: gradeOf(score),
        rank: 1 + npcs.filter(n => n.score > score).length,
        bucketSynced,
        goldenRun: opts.goldenRun,
        mount: opts.mount,
        pickupsHit: takenCount,
        pickupsTotal: pickups.length,
        board: rows.slice(0, 5),
      }
    },
  }
}