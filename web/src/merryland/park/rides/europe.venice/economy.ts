/**
 * 威尼斯商店（europe.venice）收藏经济（L0 · 纯逻辑 · 零 THREE / DOM，Node 单测可直接 import）。
 *
 * 12 款高定藏品 × 4 系列、6 镀层、4 羽冠、4 档吹制窑；火候 QTE、SSR/UR 双保底、
 * 夜场 UR 翻倍、3 合 1 熔炼、7 日签到、4 级贵宾徽阶。奖券一律走 GlolPlayLink，
 * 收藏进度存 VENICE_STORAGE_KEY（JSON 坏数据安全回落空档）。
 * 随机全部走内置种子 RNG（opts.seed 可复现），不碰 全局随机数。
 */
import type { GlolPlayLink, LinkStorage } from '../../play/glol-link.ts'

export const VENICE_STORAGE_KEY = 'mld.venice.v1'

export type VeniceSeries = 'mask' | 'murano' | 'gondola' | 'collab'
export type VeniceRarity = 'R' | 'SR' | 'SSR' | 'UR'
export type VeniceShape = 'bauta' | 'volto' | 'colombina' | 'solare' | 'chalice' | 'vase' | 'orb' | 'gondola'

export interface VeniceArtifact {
  id: string
  name: string
  ital: string
  series: VeniceSeries
  rarity: VeniceRarity
  shape: VeniceShape
  baseHex: number
  accentHex: number
  glowHex: number
  /** 收藏分：R=100 / SR=260 / SSR=680 / UR=1800。 */
  score: number
  lore: string
  /** 夜场（night ≥ 0.45）抽取权重 ×2。 */
  nightOnly?: boolean
}

export const VENICE_CATALOG: readonly VeniceArtifact[] = [
  {
    id: 'mask-bauta', name: '绯红白塔面具', ital: 'Bauta Cremisi', series: 'mask', rarity: 'R', shape: 'bauta',
    baseHex: 0xb3273a, accentHex: 0xf5efe2, glowHex: 0xff6b7a, score: 100,
    lore: '纸胎髹漆尖喙可容饮食，狂欢节匿名之礼。',
  },
  {
    id: 'mask-volto', name: '圣马可钴蓝满面', ital: 'Volto San Marco', series: 'mask', rarity: 'SR', shape: 'volto',
    baseHex: 0x1f4fa8, accentHex: 0xe8c66a, glowHex: 0x5f8dff, score: 260,
    lore: '全脸白坯髹钴蓝，广场晨鸽落肩亦不惊。',
  },
  {
    id: 'mask-colombina', name: '翡翠孔雀蝶翼面', ital: 'Colombina Smeraldo', series: 'mask', rarity: 'SSR', shape: 'colombina',
    baseHex: 0x1d8a63, accentHex: 0x74e0b8, glowHex: 0x3dffb0, score: 680,
    lore: '半面蝶翼缀孔雀翠翎，歌剧包厢里的低语。',
  },
  {
    id: 'mask-solare', name: '星夜总督·太阳神假面', ital: 'Solare del Doge', series: 'mask', rarity: 'UR', shape: 'solare',
    baseHex: 0xd9a521, accentHex: 0x2b2350, glowHex: 0xffd76a, score: 1800, nightOnly: true,
    lore: '总督金箔太阳神面，星夜运河灯火为其加冕。',
  },
  {
    id: 'murano-amber', name: '琥珀蜜糖吹制杯', ital: "Calice d'Ambra", series: 'murano', rarity: 'R', shape: 'chalice',
    baseHex: 0xc97e2d, accentHex: 0xf3d9a4, glowHex: 0xffb35c, score: 100,
    lore: '琥珀蜜糖色吹制，岛窑千年炉火一口成型。',
  },
  {
    id: 'murano-lagoon', name: '泻湖翠浪螺旋瓶', ital: 'Vaso Laguna', series: 'murano', rarity: 'SR', shape: 'vase',
    baseHex: 0x2e8f9e, accentHex: 0xbfe8e2, glowHex: 0x62e6d8, score: 260,
    lore: '泻湖翠浪入瓶，螺旋纹路是潮水的签名。',
  },
  {
    id: 'murano-millefiori', name: '千花星芒鎏金瓶', ital: 'Vaso Millefiori', series: 'murano', rarity: 'SSR', shape: 'vase',
    baseHex: 0x9e2438, accentHex: 0xf0c860, glowHex: 0xffc668, score: 680,
    lore: '千花玻璃切片拼星芒，鎏金口沿封住春天。',
  },
  {
    id: 'murano-galaxy', name: '穆拉诺·千花银河心', ital: 'Cuore Galassia', series: 'murano', rarity: 'UR', shape: 'orb',
    baseHex: 0x27356e, accentHex: 0x9fd8ff, glowHex: 0x8fb7ff, score: 1800, nightOnly: true,
    lore: '银河心封存千花碎星，入夜才肯缓缓自转。',
  },
  {
    id: 'gondola-classic', name: '里亚托乌木贡多拉', ital: 'Gondola Rialto', series: 'gondola', rarity: 'R', shape: 'gondola',
    baseHex: 0x2a2320, accentHex: 0xc8b89a, glowHex: 0xffe9c4, score: 100,
    lore: '里亚托桥下乌木船影，六齿船首梳开晨雾。',
  },
  {
    id: 'gondola-velvet', name: '绯红丝绒夜游舟', ital: 'Gondola Notturna', series: 'gondola', rarity: 'SR', shape: 'gondola',
    baseHex: 0x8e1f3c, accentHex: 0xe6c07a, glowHex: 0xff7d9c, score: 260,
    lore: '绯红丝绒座椅夜游舟，船歌只唱给月亮听。',
  },
  {
    id: 'gondola-doge', name: '黄金布森托罗御舟', ital: "Bucintoro d'Oro", series: 'gondola', rarity: 'SSR', shape: 'gondola',
    baseHex: 0xc9a227, accentHex: 0x7a1f2b, glowHex: 0xffe08a, score: 680,
    lore: '布森托罗御舟缩制，总督与海订婚的仪仗。',
  },
  {
    id: 'collab-li-venice', name: '漓江星辉·双城琉璃舟', ital: 'Ponte Lijiang', series: 'collab', rarity: 'UR', shape: 'gondola',
    baseHex: 0x2f6f8f, accentHex: 0xe8c66a, glowHex: 0x7fd8ff, score: 1800, nightOnly: true,
    lore: '漓江星辉落进琉璃舟，两城水色共此一船。',
  },
]

export interface VeniceFinish {
  id: string
  name: string
  cost: number
}

export const VENICE_FINISHES: readonly VeniceFinish[] = [
  { id: 'default', name: '原窑本色', cost: 0 },
  { id: 'velvet-crimson', name: '威尼斯深红丝绒', cost: 2 },
  { id: 'marco-cobalt', name: '圣马可钴蓝珐琅', cost: 2 },
  { id: 'gold-crackle', name: '24K 纯金箔裂纹', cost: 2 },
  { id: 'murano-aurora', name: '穆拉诺极光虹彩', cost: 2 },
  { id: 'obsidian-gold', name: '暗夜黑曜鎏金', cost: 2 },
]

export interface VeniceCrest {
  id: string
  name: string
  cost: number
}

export const VENICE_CRESTS: readonly VeniceCrest[] = [
  { id: 'none', name: '无羽冠', cost: 0 },
  { id: 'peacock', name: '孔雀翠翎', cost: 3 },
  { id: 'sunburst', name: '太阳金芒', cost: 3 },
  { id: 'laurel', name: '月桂星冠', cost: 3 },
]

export type VeniceKilnId = 'free' | 'standard' | 'gilded' | 'doge5'

export interface VeniceKiln {
  id: VeniceKilnId
  name: string
  cost: number
  pulls: number
  rates: Readonly<Record<VeniceRarity, number>>
  /** 每日首窑：按本地日期每天 1 次，保底 R+。 */
  dailyFree?: boolean
  /** 总督五连：5 抽内必保至少 1 件 SSR+。 */
  ssrFloor?: boolean
  /** 每窑额外 +1 大师火候保底值（攒满 3 下次任意窑自动大师火候）。 */
  masteryBonus?: number
}

export const VENICE_KILNS: readonly VeniceKiln[] = [
  {
    id: 'free', name: '每日首窑试吹', cost: 0, pulls: 1, dailyFree: true,
    rates: { R: 0.58, SR: 0.29, SSR: 0.115, UR: 0.015 },
  },
  {
    id: 'standard', name: '寻常琉璃窑', cost: 2, pulls: 1,
    rates: { R: 0.58, SR: 0.29, SSR: 0.115, UR: 0.015 },
  },
  {
    id: 'gilded', name: '圣马可鎏金窑', cost: 6, pulls: 1, masteryBonus: 1,
    rates: { R: 0.18, SR: 0.44, SSR: 0.335, UR: 0.045 },
  },
  {
    id: 'doge5', name: '总督五连盛典', cost: 25, pulls: 5, ssrFloor: true,
    rates: { R: 0.58, SR: 0.29, SSR: 0.115, UR: 0.015 },
  },
]

export const RARITY_ORDER: readonly VeniceRarity[] = ['R', 'SR', 'SSR', 'UR']
export const RARITY_SCORE: Readonly<Record<VeniceRarity, number>> = { R: 100, SR: 260, SSR: 680, UR: 1800 }
const rank = (r: VeniceRarity): number => RARITY_ORDER.indexOf(r)

export const NIGHT_THRESHOLD = 0.45
export const PITY_SSR = 10
export const PITY_UR = 20
export const MASTERY_MAX = 3
export const TRANSMUTE_COST = 3

export type HeatGrade = 'normal' | 'good' | 'perfect'

export interface HeatQte {
  grade: HeatGrade
  /** 低稀有度跃升一阶的几率（R→SR→SSR→UR）。 */
  bonusRate: number
  label: string
}

/** 火候 QTE：黄金星辉区 [0.66, 0.82] 大师火候；温润区 0.12；其余初火。 */
export function evaluateHeatQte(heat01: number): HeatQte {
  const h = Number.isFinite(heat01) ? Math.min(1, Math.max(0, heat01)) : 0
  if (h >= 0.66 && h <= 0.82) return { grade: 'perfect', bonusRate: 0.35, label: '大师火候 · 琉璃暴击' }
  if ((h >= 0.42 && h < 0.66) || (h > 0.82 && h <= 0.92)) return { grade: 'good', bonusRate: 0.12, label: '火候纯青' }
  return { grade: 'normal', bonusRate: 0, label: '初火成形' }
}

export const VIP_NAMES: readonly string[] = ['威尼斯学徒', '穆拉诺匠师', '圣马可金匠', '狂欢节总督']

/** 贵宾徽阶：累计消费或收藏分任一达标即晋阶。 */
export function vipTierOf(totalSpent: number, collectionScore: number): number {
  if (totalSpent >= 80 || collectionScore >= 4200) return 3
  if (totalSpent >= 30 || collectionScore >= 1800) return 2
  if (totalSpent >= 10 || collectionScore >= 600) return 1
  return 0
}

export interface VenicePack {
  id: string
  name: string
  tickets: number
  bonus: number
}

export const VENICE_PACKS: readonly VenicePack[] = [
  { id: 'pack-10', name: '泻湖小酌', tickets: 10, bonus: 0 },
  { id: 'pack-30', name: '穆拉诺礼匣', tickets: 30, bonus: 5 },
  { id: 'pack-80', name: '总督盛典', tickets: 80, bonus: 20 },
]

/** 7 日签到奖励（第 1..7 天）；第 7 天另赠限定联名藏品。穆拉诺匠师起每日 +1 券。 */
export const CHECKIN_REWARDS: readonly number[] = [2, 2, 5, 2, 3, 3, 8]
export const CHECKIN_DAY7_ITEM = 'collab-li-venice'

export interface OwnedItem {
  uid: string
  catalogId: string
  /** 收藏编号，如 VNZ-26-0001，随实例递增。 */
  serial: string
  count: number
  finish: string
  crest: string
  inscription: string
  forgedAt: string
  isPerfect: boolean
}

interface DemoEntry {
  packId: string
  tickets: number
  day: string
}

interface VeniceState {
  owned: OwnedItem[]
  pitySsr: number
  pityUr: number
  mastery: number
  /** 琉璃余烬：重复抽到返还的份数（纪念计数，熔炼走 count）。 */
  embers: number
  serialSeq: number
  totalSpent: number
  freeDay: string | null
  checkInDay: string | null
  checkInStreak: number
  equippedId: string | null
  demoLedger: DemoEntry[]
}

const freshState = (): VeniceState => ({
  owned: [], pitySsr: 0, pityUr: 0, mastery: 0, embers: 0, serialSeq: 0, totalSpent: 0,
  freeDay: null, checkInDay: null, checkInStreak: 0, equippedId: null, demoLedger: [],
})

export interface ForgePull {
  artifact: VeniceArtifact
  item: OwnedItem
  duplicate: boolean
  /** 火候跃升一阶。 */
  upgraded: boolean
  pity: 'ssr' | 'ur' | 'doge' | null
}

export type ForgeResult =
  | { ok: false; reason: 'unknown-kiln' | 'free-used' | 'balance' }
  | {
      ok: true
      kilnId: VeniceKilnId
      cost: number
      balance: number
      grade: HeatQte
      pulls: ForgePull[]
      embers: number
      pitySsr: number
      pityUr: number
      mastery: number
    }

export type CheckInResult =
  | { ok: false; reason: 'claimed' | 'bad-day' }
  | { ok: true; day: number; tickets: number; bonusItem: VeniceArtifact | null; balance: number }

export type CustomizeResult =
  | { ok: false; reason: 'not-owned' | 'unknown-finish' | 'unknown-crest' | 'bad-inscription' | 'balance' }
  | { ok: true; item: OwnedItem; balance: number }

export type TransmuteResult =
  | { ok: false; reason: 'not-owned' | 'need-duplicates' | 'max-rarity' }
  | { ok: true; consumed: number; artifact: VeniceArtifact; item: OwnedItem }

export type EquipResult = { ok: false; reason: 'not-owned' } | { ok: true; equippedId: string | null }

export type RechargeResult =
  | { ok: false; reason: 'unknown-pack' | 'cancelled'; hint: string }
  | { ok: true; demo: boolean; tickets: number; balance: number; hint: string }

export interface VeniceSnapshot {
  balance: number
  owned: OwnedItem[]
  pitySsr: number
  pityUr: number
  mastery: number
  embers: number
  totalSpent: number
  collectionScore: number
  vipTier: number
  vipName: string
  equippedId: string | null
  freeAvailable: boolean
  checkInDay: string | null
  checkInStreak: number
  demoLedger: DemoEntry[]
}

export interface VeniceEconomy {
  snapshot(): VeniceSnapshot
  canFreeToday(): boolean
  dailyCheckIn(): CheckInResult
  claimDailyCheckIn(dayKey: string): CheckInResult
  forge(kilnId: string, heat01: number, night?: number): ForgeResult
  customizeFinish(catalogId: string, finishId: string): CustomizeResult
  customizeCrest(catalogId: string, crestId: string, inscription: string): CustomizeResult
  transmute(catalogId: string): TransmuteResult
  transmuteDuplicates(catalogId: string): TransmuteResult
  equip(catalogId: string | null): EquipResult
  exchangeCoins(packId: string): Promise<RechargeResult>
  rechargeDemo(packId: string): RechargeResult
  resetSession(): VeniceSnapshot
}

export interface VeniceEconomyOpts {
  link: GlolPlayLink
  storage: LinkStorage | null
  seed?: number
  /** 本地日期 YYYY-MM-DD；单测可注入确定性日期。 */
  nowDay?: () => string
  /** 主站充值钩子：返回 true / resolve(true) 才发券；未传则走银庄体验兑换。 */
  onRecharge?: (packId: string) => boolean | Promise<boolean>
}

const CATALOG_BY_ID = new Map(VENICE_CATALOG.map((a) => [a.id, a]))
const FINISH_IDS = new Set(VENICE_FINISHES.map((f) => f.id))
const CREST_IDS = new Set(VENICE_CRESTS.map((c) => c.id))

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/

const localDay = (): string => {
  const d = new Date()
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`
}

const prevDay = (dayKey: string): string => {
  const [y, m, d] = dayKey.split('-').map(Number)
  const t = new Date(Date.UTC(y!, m! - 1, d!) - 86400000)
  const p = (n: number) => String(n).padStart(2, '0')
  return `${t.getUTCFullYear()}-${p(t.getUTCMonth() + 1)}-${p(t.getUTCDate())}`
}

/** mulberry32：种子确定即序列确定，单测可复现。 */
const makeRng = (seed: number): (() => number) => {
  let s = (Number.isFinite(seed) ? Math.floor(seed) : 20261207) >>> 0
  if (s === 0) s = 0x9e3779b9
  return () => {
    s = (s + 0x6d2b79f5) >>> 0
    let t = s
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const uint = (v: unknown, d = 0): number =>
  typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= Number.MAX_SAFE_INTEGER ? Math.floor(v) : d
const str = (v: unknown, d = ''): string => (typeof v === 'string' ? v : d)

const parseState = (raw: string | null): VeniceState => {
  const base = freshState()
  try {
    const v: unknown = raw ? JSON.parse(raw) : null
    if (!v || typeof v !== 'object') return base
    const o = v as Record<string, unknown>
    const owned: OwnedItem[] = []
    if (Array.isArray(o.owned)) {
      for (const e of o.owned) {
        if (!e || typeof e !== 'object') continue
        const it = e as Record<string, unknown>
        const catalogId = str(it.catalogId)
        if (!CATALOG_BY_ID.has(catalogId)) continue
        const count = uint(it.count, 1)
        if (count < 1) continue
        owned.push({
          uid: str(it.uid, catalogId),
          catalogId,
          serial: str(it.serial),
          count,
          finish: FINISH_IDS.has(str(it.finish)) ? str(it.finish) : 'default',
          crest: CREST_IDS.has(str(it.crest)) ? str(it.crest) : 'none',
          inscription: str(it.inscription),
          forgedAt: str(it.forgedAt),
          isPerfect: it.isPerfect === true,
        })
      }
    }
    const ledger: DemoEntry[] = []
    if (Array.isArray(o.demoLedger)) {
      for (const e of o.demoLedger) {
        if (!e || typeof e !== 'object') continue
        const it = e as Record<string, unknown>
        ledger.push({ packId: str(it.packId), tickets: uint(it.tickets), day: str(it.day) })
      }
    }
    const equippedId = str(o.equippedId) || null
    const checkInDay = DAY_RE.test(str(o.checkInDay)) ? str(o.checkInDay) : null
    return {
      owned,
      pitySsr: Math.min(uint(o.pitySsr), PITY_SSR),
      pityUr: Math.min(uint(o.pityUr), PITY_UR),
      mastery: Math.min(uint(o.mastery), MASTERY_MAX),
      embers: uint(o.embers),
      serialSeq: uint(o.serialSeq),
      totalSpent: uint(o.totalSpent),
      freeDay: DAY_RE.test(str(o.freeDay)) ? str(o.freeDay) : null,
      checkInDay,
      checkInStreak: Math.min(uint(o.checkInStreak), 7),
      equippedId: equippedId && owned.some((it) => it.catalogId === equippedId) ? equippedId : null,
      demoLedger: ledger,
    }
  } catch {
    return base
  }
}

export function createVeniceEconomy(opts: VeniceEconomyOpts): VeniceEconomy {
  const { link, storage } = opts
  const nowDay = opts.nowDay ?? localDay
  const rng = makeRng(opts.seed ?? 20261207)
  let state = parseState(storage ? safeGet(storage) : null)

  function safeGet(s: LinkStorage): string | null {
    try {
      return s.getItem(VENICE_STORAGE_KEY)
    } catch {
      return null
    }
  }

  const save = (): void => {
    if (!storage) return
    try {
      storage.setItem(VENICE_STORAGE_KEY, JSON.stringify(state))
    } catch {
      /* 存不下只记内存 */
    }
  }

  const collectionScore = (): number =>
    state.owned.reduce((sum, it) => sum + (CATALOG_BY_ID.get(it.catalogId)?.score ?? 0), 0)

  const vipTier = (): number => vipTierOf(state.totalSpent, collectionScore())

  const ownedOf = (catalogId: string): OwnedItem | undefined => state.owned.find((it) => it.catalogId === catalogId)

  /** 入库：已有则 count+1 返 1 余烬；新藏品发递增编号。 */
  const addItem = (artifact: VeniceArtifact, day: string, isPerfect: boolean): { item: OwnedItem; duplicate: boolean } => {
    const exist = ownedOf(artifact.id)
    if (exist) {
      exist.count += 1
      state.embers += 1
      return { item: exist, duplicate: true }
    }
    state.serialSeq += 1
    const serial = `VNZ-${day.slice(2, 4)}-${String(state.serialSeq).padStart(4, '0')}`
    const item: OwnedItem = {
      uid: serial, catalogId: artifact.id, serial, count: 1,
      finish: 'default', crest: 'none', inscription: '', forgedAt: day, isPerfect,
    }
    state.owned.push(item)
    if (artifact.rarity === 'UR') link.achievement('mld.venice.ur')
    if (state.owned.length === VENICE_CATALOG.length) link.achievement('mld.venice.collector')
    return { item, duplicate: false }
  }

  /** 夜场 UR 基础概率 ×2，其余稀有度按比例归一。 */
  const nightRates = (rates: Readonly<Record<VeniceRarity, number>>, night: number): Record<VeniceRarity, number> => {
    if (night < NIGHT_THRESHOLD) return { ...rates }
    const ur = Math.min(1, rates.UR * 2)
    const k = (1 - ur) / (1 - rates.UR)
    return { R: rates.R * k, SR: rates.SR * k, SSR: rates.SSR * k, UR: ur }
  }

  const rollRarity = (rates: Readonly<Record<VeniceRarity, number>>): VeniceRarity => {
    const x = rng()
    let acc = 0
    for (const r of RARITY_ORDER) {
      acc += rates[r]
      if (x < acc) return r
    }
    return 'R'
  }

  /** 同稀有度池内按权重挑款：夜场 nightOnly 款 ×2。 */
  const pickArtifact = (rarity: VeniceRarity, night: number): VeniceArtifact => {
    const pool = VENICE_CATALOG.filter((a) => a.rarity === rarity)
    const weights = pool.map((a) => (night >= NIGHT_THRESHOLD && a.nightOnly ? 2 : 1))
    const total = weights.reduce((s, w) => s + w, 0)
    let x = rng() * total
    for (let i = 0; i < pool.length; i++) {
      x -= weights[i]!
      if (x < 0) return pool[i]!
    }
    return pool[pool.length - 1]!
  }

  const snapshot = (): VeniceSnapshot => ({
    balance: link.balance(),
    owned: state.owned.map((it) => ({ ...it })),
    pitySsr: state.pitySsr,
    pityUr: state.pityUr,
    mastery: state.mastery,
    embers: state.embers,
    totalSpent: state.totalSpent,
    collectionScore: collectionScore(),
    vipTier: vipTier(),
    vipName: VIP_NAMES[vipTier()]!,
    equippedId: state.equippedId,
    freeAvailable: state.freeDay !== nowDay(),
    checkInDay: state.checkInDay,
    checkInStreak: state.checkInStreak,
    demoLedger: state.demoLedger.map((e) => ({ ...e })),
  })

  const claimDailyCheckIn = (dayKey: string): CheckInResult => {
    if (!DAY_RE.test(dayKey)) return { ok: false, reason: 'bad-day' }
    if (state.checkInDay === dayKey) return { ok: false, reason: 'claimed' }
    const streak = state.checkInDay === prevDay(dayKey) ? (state.checkInStreak % 7) + 1 : 1
    let tickets = CHECKIN_REWARDS[streak - 1]!
    if (vipTier() >= 1) tickets += 1
    link.grantTickets(tickets, 'venice:checkin')
    let bonusItem: VeniceArtifact | null = null
    if (streak === 7) {
      bonusItem = CATALOG_BY_ID.get(CHECKIN_DAY7_ITEM)!
      addItem(bonusItem, dayKey, false)
    }
    state.checkInDay = dayKey
    state.checkInStreak = streak
    save()
    return { ok: true, day: streak, tickets, bonusItem, balance: link.balance() }
  }

  const forge = (kilnId: string, heat01: number, night = 0): ForgeResult => {
    const kiln = VENICE_KILNS.find((k) => k.id === kilnId)
    if (!kiln) return { ok: false, reason: 'unknown-kiln' }
    const day = nowDay()
    const n = Number.isFinite(night) ? Math.min(1, Math.max(0, night)) : 0
    if (kiln.dailyFree && state.freeDay === day) return { ok: false, reason: 'free-used' }
    if (kiln.cost > 0 && link.spendTickets(kiln.cost, `venice:${kiln.id}`) === null) return { ok: false, reason: 'balance' }
    state.totalSpent += kiln.cost
    if (kiln.dailyFree) state.freeDay = day

    let grade = evaluateHeatQte(heat01)
    state.mastery = Math.min(MASTERY_MAX, state.mastery + (kiln.masteryBonus ?? 0))
    if (state.mastery >= MASTERY_MAX) {
      state.mastery -= MASTERY_MAX
      grade = { grade: 'perfect', bonusRate: 0.35, label: '大师火候 · 琉璃暴击' }
    }

    const rates = nightRates(kiln.rates, n)
    interface Draft { rarity: VeniceRarity; upgraded: boolean; pity: 'ssr' | 'ur' | 'doge' | null }
    const drafts: Draft[] = []
    for (let i = 0; i < kiln.pulls; i++) {
      state.pitySsr += 1
      state.pityUr += 1
      let rarity = rollRarity(rates)
      let pity: Draft['pity'] = null
      if (state.pityUr >= PITY_UR) {
        rarity = 'UR'
        pity = 'ur'
      } else if (state.pitySsr >= PITY_SSR && rank(rarity) < rank('SSR')) {
        rarity = 'SSR'
        pity = 'ssr'
      }
      let upgraded = false
      if (grade.bonusRate > 0 && rank(rarity) < rank('UR') && rng() < grade.bonusRate) {
        rarity = RARITY_ORDER[rank(rarity) + 1]!
        upgraded = true
      }
      if (rarity === 'UR') {
        state.pitySsr = 0
        state.pityUr = 0
      } else if (rarity === 'SSR') {
        state.pitySsr = 0
      }
      drafts.push({ rarity, upgraded, pity })
    }
    if (kiln.ssrFloor && !drafts.some((d) => rank(d.rarity) >= rank('SSR'))) {
      const last = drafts[drafts.length - 1]!
      last.rarity = 'SSR'
      last.pity = 'doge'
      state.pitySsr = 0
    }

    const pulls: ForgePull[] = drafts.map((d) => {
      const artifact = pickArtifact(d.rarity, n)
      const { item, duplicate } = addItem(artifact, day, grade.grade === 'perfect')
      return { artifact, item: { ...item }, duplicate, upgraded: d.upgraded, pity: d.pity }
    })
    save()
    return {
      ok: true, kilnId: kiln.id, cost: kiln.cost, balance: link.balance(), grade, pulls,
      embers: state.embers, pitySsr: state.pitySsr, pityUr: state.pityUr, mastery: state.mastery,
    }
  }

  const customizeFinish = (catalogId: string, finishId: string): CustomizeResult => {
    const item = ownedOf(catalogId)
    if (!item) return { ok: false, reason: 'not-owned' }
    const finish = VENICE_FINISHES.find((f) => f.id === finishId)
    if (!finish) return { ok: false, reason: 'unknown-finish' }
    if (finish.cost > 0 && link.spendTickets(finish.cost, `venice:finish:${finishId}`) === null) {
      return { ok: false, reason: 'balance' }
    }
    state.totalSpent += finish.cost
    item.finish = finish.id
    save()
    return { ok: true, item: { ...item }, balance: link.balance() }
  }

  const customizeCrest = (catalogId: string, crestId: string, inscription: string): CustomizeResult => {
    const item = ownedOf(catalogId)
    if (!item) return { ok: false, reason: 'not-owned' }
    const crest = VENICE_CRESTS.find((c) => c.id === crestId)
    if (!crest) return { ok: false, reason: 'unknown-crest' }
    if (crest.id !== 'none' && [...inscription].length !== 4) return { ok: false, reason: 'bad-inscription' }
    if (crest.cost > 0 && link.spendTickets(crest.cost, `venice:crest:${crestId}`) === null) {
      return { ok: false, reason: 'balance' }
    }
    state.totalSpent += crest.cost
    item.crest = crest.id
    item.inscription = crest.id === 'none' ? '' : inscription
    save()
    return { ok: true, item: { ...item }, balance: link.balance() }
  }

  /** 3 合 1 高阶重铸：count ≥ 4（留 1 耗 3），免费升一阶随机新款。 */
  const transmute = (catalogId: string): TransmuteResult => {
    const item = ownedOf(catalogId)
    if (!item) return { ok: false, reason: 'not-owned' }
    const artifact = CATALOG_BY_ID.get(catalogId)!
    if (rank(artifact.rarity) >= rank('UR')) return { ok: false, reason: 'max-rarity' }
    if (item.count < TRANSMUTE_COST + 1) return { ok: false, reason: 'need-duplicates' }
    item.count -= TRANSMUTE_COST
    const next = pickArtifact(RARITY_ORDER[rank(artifact.rarity) + 1]!, 0)
    const { item: forged } = addItem(next, nowDay(), false)
    save()
    return { ok: true, consumed: TRANSMUTE_COST, artifact: next, item: { ...forged } }
  }

  const equip = (catalogId: string | null): EquipResult => {
    if (catalogId !== null && !ownedOf(catalogId)) return { ok: false, reason: 'not-owned' }
    state.equippedId = catalogId
    save()
    return { ok: true, equippedId: state.equippedId }
  }

  const DEMO_HINT = '笑满天银庄体验兑换：已发券并记入演示账单；正式上线将走主站充值，也可前往园内小游戏赚券。'
  const EARN_HINT = '可前往园内小游戏赚券，或使用笑满天银庄体验兑换（演示发券）继续试玩。'

  const rechargeDemo = (packId: string): RechargeResult => {
    const pack = VENICE_PACKS.find((p) => p.id === packId)
    if (!pack) return { ok: false, reason: 'unknown-pack', hint: EARN_HINT }
    const tickets = pack.tickets + pack.bonus
    link.grantTickets(tickets, `venice:demo:${packId}`)
    state.demoLedger.push({ packId, tickets, day: nowDay() })
    save()
    return { ok: true, demo: true, tickets, balance: link.balance(), hint: DEMO_HINT }
  }

  const exchangeCoins = async (packId: string): Promise<RechargeResult> => {
    const pack = VENICE_PACKS.find((p) => p.id === packId)
    if (!pack) return { ok: false, reason: 'unknown-pack', hint: EARN_HINT }
    if (!opts.onRecharge) return rechargeDemo(packId)
    let paid = false
    try {
      paid = (await opts.onRecharge(packId)) === true
    } catch {
      paid = false
    }
    if (!paid) return { ok: false, reason: 'cancelled', hint: EARN_HINT }
    const tickets = pack.tickets + pack.bonus
    link.grantTickets(tickets, `venice:recharge:${packId}`)
    return { ok: true, demo: false, tickets, balance: link.balance(), hint: '主站充值到账，礼券已入袋。' }
  }

  const resetSession = (): VeniceSnapshot => {
    state = freshState()
    if (storage) {
      try {
        if (storage.removeItem) storage.removeItem(VENICE_STORAGE_KEY)
        else storage.setItem(VENICE_STORAGE_KEY, JSON.stringify(state))
      } catch {
        /* 清不掉也只重置内存 */
      }
    }
    return snapshot()
  }

  return {
    snapshot,
    canFreeToday: () => state.freeDay !== nowDay(),
    dailyCheckIn: () => claimDailyCheckIn(nowDay()),
    claimDailyCheckIn,
    forge,
    customizeFinish,
    customizeCrest,
    transmute,
    transmuteDuplicates: transmute,
    equip,
    exchangeCoins,
    rechargeDemo,
    resetSession,
  }
}