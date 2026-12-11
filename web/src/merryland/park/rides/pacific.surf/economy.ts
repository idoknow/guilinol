/**
 * 飞艇冲浪商业化经济（L0 · 纯逻辑 · 零 THREE / DOM，Node 单测）。
 *
 * 奖券余额 / 扣减 / 发放 / 成就一律走传入的 GlolPlayLink（mld.tickets.v1 由 link 独占，本模块不碰）；
 * 本模块自己的进度（涂装拥有 / 秘宝 / 保底 / 纪录 / 段位 / 连胜 / 打卡）存 SURF_PRO_KEY，坏存储安全兜底。
 * 单局加持勾选不扣钱，发船 consumeLoadout() 才原子扣款，余额不够的自动降级跳过、不阻断发船。
 */
import type {GlolPlayLink, LinkStorage} from '../../play/glol-link.ts'

export const SURF_PRO_KEY = 'mld.surf.pro.v1'

// ── 四阶尊享飞艇涂装 ──

export type CraftId = 'reef' | 'jade' | 'lava' | 'crown'
export type CraftTier = 'free' | 'rare' | 'epic' | 'legend'

export interface CraftDef {
  readonly id: CraftId
  readonly name: string
  readonly tier: CraftTier
  readonly tag: string
  readonly rentCost: number
  readonly buyCost: number
  readonly scoreMult: number
  readonly hullHex: number
  readonly deckHex: number
  readonly trimHex: number
  readonly glowHex: number
  readonly wakeHex: number
  readonly firework: 'none' | 'jade' | 'gold' | 'royal'
}

export const SURF_CRAFTS: readonly CraftDef[] = [
  {
    id: 'reef',
    name: '赤礁破浪号',
    tier: 'free',
    tag: '经典标配',
    rentCost: 0,
    buyCost: 0,
    scoreMult: 1.0,
    hullHex: 0xc83e26,
    deckHex: 0x7c4b2a,
    trimHex: 0xd4a24a,
    glowHex: 0xffa63a,
    wakeHex: 0xd8f5fa,
    firework: 'none',
  },
  {
    id: 'jade',
    name: '沧海琉璃号',
    tier: 'rare',
    tag: '碧波翡翠',
    rentCost: 5,
    buyCost: 25,
    scoreMult: 1.12,
    hullHex: 0x1e8b80,
    deckHex: 0xeef5ef,
    trimHex: 0xdfe9f0,
    glowHex: 0x5ff0df,
    wakeHex: 0x78f0dc,
    firework: 'jade',
  },
  {
    id: 'lava',
    name: '熔岩金龙号',
    tier: 'epic',
    tag: '火山熔金',
    rentCost: 10,
    buyCost: 60,
    scoreMult: 1.25,
    hullHex: 0x2a2426,
    deckHex: 0x4b261b,
    trimHex: 0xf4b63c,
    glowHex: 0xff6220,
    wakeHex: 0xffb84d,
    firework: 'gold',
  },
  {
    id: 'crown',
    name: '星潮皇冠号',
    tier: 'legend',
    tag: '至尊星潮',
    rentCost: 20,
    buyCost: 120,
    scoreMult: 1.4,
    hullHex: 0xf6eedb,
    deckHex: 0x1c2b55,
    trimHex: 0xf6c945,
    glowHex: 0xffe484,
    wakeHex: 0xffe07d,
    firework: 'royal',
  },
]

export const craftById = (id: CraftId): CraftDef => SURF_CRAFTS.find(c => c.id === id)!

// ── 单局秘宝加持 ──

export type CharmId = 'magnet' | 'double' | 'turbo'

export interface CharmDef {
  readonly id: CharmId
  readonly name: string
  readonly cost: number
  readonly brief: string
}

export const SURF_CHARMS: readonly CharmDef[] = [
  {id: 'magnet', name: '海神磁汐符', cost: 2, brief: '扫珠吸附半径+35%'},
  {id: 'double', name: '双倍狂潮令', cost: 3, brief: '达标奖券×2·满贯暴击奖'},
  {id: 'turbo', name: '火山极速涡轮', cost: 2, brief: '满能起航·评分+20%'},
]

export const charmById = (id: CharmId): CharmDef => SURF_CHARMS.find(c => c.id === id)!

// ── 星潮秘宝匣（盲盒） ──

export type RelicId = 'trail-coral' | 'trail-aurora' | 'trail-phoenix' | 'crest-sun' | 'crest-dragon' | 'crest-crown'

export interface RelicDef {
  readonly id: RelicId
  readonly name: string
  readonly kind: 'trail' | 'crest'
  readonly rarity: 'SR' | 'SSR'
  readonly hex: number
}

export const SURF_RELICS: readonly RelicDef[] = [
  {id: 'trail-coral', name: '珊瑚霞尾流', kind: 'trail', rarity: 'SR', hex: 0xff8f7a},
  {id: 'trail-aurora', name: '极光澜尾流', kind: 'trail', rarity: 'SR', hex: 0x7ce8ff},
  {id: 'trail-phoenix', name: '凤凰焰尾流', kind: 'trail', rarity: 'SSR', hex: 0xff9a3c},
  {id: 'crest-sun', name: '烈阳船首徽', kind: 'crest', rarity: 'SR', hex: 0xffc94d},
  {id: 'crest-dragon', name: '苍龙船首徽', kind: 'crest', rarity: 'SSR', hex: 0x59e0b8},
  {id: 'crest-crown', name: '皇冠船首徽', kind: 'crest', rarity: 'SSR', hex: 0xf6c945},
]

export const relicById = (id: RelicId): RelicDef => SURF_RELICS.find(r => r.id === id)!

export const GACHA_COST = 3
export const GACHA_PITY = 8
/** 重复秘宝折算返券。 */
export const GACHA_DUP_REFUND = {SR: 4, SSR: 8} as const

export type GachaResult =
  | {ok: false; need: number; balance: number}
  | {ok: true; kind: 'relic'; relic: RelicDef; dup: boolean; refund: number; pityCount: number; balance: number}
  | {ok: true; kind: 'tickets'; granted: number; pityCount: number; balance: number}

// ── 评级 / 段位 / 百分位 ──

export type SurfGrade = 'SSS' | 'SS' | 'S' | 'A' | 'B'

export const GRADE_TITLES: Record<SurfGrade, string> = {
  SSS: '海神降临',
  SS: '惊涛传奇',
  S: '破浪宗师',
  A: '逐浪好手',
  B: '初入星潮',
}

export function gradeOfScore(score: number): SurfGrade {
  if (score >= 6800) return 'SSS'
  if (score >= 5000) return 'SS'
  if (score >= 3600) return 'S'
  if (score >= 2200) return 'A'
  return 'B'
}

export const SURF_RANKS = [
  {at: 0, name: '见习浪客'},
  {at: 4000, name: '破浪船长'},
  {at: 14000, name: '火山驯潮者'},
  {at: 32000, name: '南太平洋海神'},
] as const

export interface RankInfo {
  rank: string
  next: string | null
  gap: number
  pct: number
}

export function nextRankInfo(careerScore: number): RankInfo {
  const s = Math.max(0, careerScore)
  let i = 0
  for (let k = 0; k < SURF_RANKS.length; k++) if (s >= SURF_RANKS[k]!.at) i = k
  const cur = SURF_RANKS[i]!
  const nxt = SURF_RANKS[i + 1]
  if (!nxt) return {rank: cur.name, next: null, gap: 0, pct: 1}
  return {
    rank: cur.name,
    next: nxt.name,
    gap: nxt.at - s,
    pct: Math.min(1, Math.max(0, (s - cur.at) / (nxt.at - cur.at))),
  }
}

/** 分数 → 超越全园游客百分比的确定性映射：[分数下限, 分数上限, 百分位下限, 百分位上限]。 */
const PERCENTILE_BANDS: readonly (readonly [number, number, number, number])[] = [
  [0, 2200, 42, 65],
  [2200, 3600, 66, 81],
  [3600, 5000, 82, 92],
  [5000, 6800, 93, 97.5],
  [6800, 10000, 98.2, 99.9],
]

export function percentileOfScore(score: number): number {
  const s = Math.max(0, score)
  for (const [lo, hi, pLo, pHi] of PERCENTILE_BANDS) {
    if (s < hi || hi === 10000) {
      const u = Math.min(1, Math.max(0, (s - lo) / (hi - lo)))
      return Math.round((pLo + (pHi - pLo) * u) * 10) / 10
    }
  }
  return 99.9
}

// ── 七大成就 ──

export const SURF_ACH = {
  haul: {id: 'merryland.surf.haul', reward: 4},
  perfectDrop: {id: 'merryland.surf.perfect_drop', reward: 2},
  comboKing: {id: 'merryland.surf.combo_king', reward: 4},
  fullClear: {id: 'merryland.surf.full_clear', reward: 6},
  sss: {id: 'merryland.surf.sss', reward: 8},
  nightRider: {id: 'merryland.surf.night_rider', reward: 4},
  collector: {id: 'merryland.surf.collector', reward: 5},
} as const

type AchKey = keyof typeof SURF_ACH

// ── 结算 ──

export interface RunSettleInput {
  readonly score: number
  readonly totalPearls: number
  readonly minePearls: number
  readonly totalTarget: number
  readonly haulAchieved: boolean
  readonly perfectDrop: boolean
  readonly maxCombo: number
  readonly ringsPassed: number
  readonly fullClear: boolean
  readonly isNight: boolean
  readonly charms: readonly CharmId[]
  readonly craftId: CraftId
  /** 入参分已在局内实时乘过 craft.scoreMult（haul.ts），true 时结算不再二次叠乘。 */
  readonly alreadyCraftScaled?: boolean
}

export interface RunSettlement {
  grade: SurfGrade
  gradeTitle: string
  /** 计入涂装 / 涡轮加成后的本局有效评分。 */
  score: number
  prevBest: number
  isNewRecord: boolean
  percentile: number
  ticketsEarned: number
  achEarned: number
  newAchievements: readonly string[]
  rank: string
  nextRank: string | null
  /** 真实生涯分在当前段位区间的进度（0..100）。 */
  readonly rankPct: number
  /** 距下一段位还差的生涯分，满级为 0。 */
  readonly rankGap: number
  streak: number
  streakPct: number
  balance: number
}

export interface LoadoutResult {
  craft: CraftDef
  charms: CharmId[]
  spent: number
  insufficientCharms: CharmId[]
  trailHex: number | null
  crestId: RelicId | null
}

export interface SurfSnapshot {
  balance: number
  equippedCraft: CraftId
  ownedCrafts: readonly CraftId[]
  rentedCraft: CraftId | null
  activeCraft: CraftDef
  armedCharms: readonly CharmId[]
  ownedRelics: readonly RelicId[]
  equippedTrail: RelicId | null
  equippedCrest: RelicId | null
  pityCount: number
  bestScore: number
  bestCombo: number
  careerScore: number
  ridesCount: number
  streak: number
  sStreak: number
  dailyClaimed: boolean
}

export interface SurfEconomy {
  state(): SurfSnapshot
  activeCraft(): CraftDef
  claimDailyBonus(todayKey?: string): {ok: boolean; granted: number; balance: number}
  selectCraft(id: CraftId): {ok: true; mode: 'equip'} | {ok: false}
  rentCraft(id: CraftId): {ok: true; spent: number; balance: number} | {ok: false; need: number; balance: number}
  buyCraft(
    id: CraftId,
  ):
    | {ok: true; spent: number; balance: number; newAchievements: readonly string[]; achEarned: number}
    | {ok: false; need: number; balance: number}
  /** 勾选 / 取消本局加持，不扣钱；返回勾选后的状态。 */
  toggleCharm(id: CharmId): boolean
  previewLoadoutCost(): number
  consumeLoadout(): LoadoutResult
  equipRelic(id: RelicId | null, kind: 'trail' | 'crest'): boolean
  drawGacha(seed?: number): GachaResult
  settleRun(input: RunSettleInput): RunSettlement
}

// ── 持久化状态 ──

interface ProState {
  ownedCrafts: CraftId[]
  equippedCraft: CraftId
  ownedRelics: RelicId[]
  equippedTrail: RelicId | null
  equippedCrest: RelicId | null
  pityCount: number
  bestScore: number
  bestCombo: number
  careerScore: number
  ridesCount: number
  streak: number
  sStreak: number
  dailyKey: string | null
}

const CRAFT_IDS = new Set<string>(SURF_CRAFTS.map(c => c.id))
const RELIC_IDS = new Set<string>(SURF_RELICS.map(r => r.id))

const fresh = (): ProState => ({
  ownedCrafts: ['reef'],
  equippedCraft: 'reef',
  ownedRelics: [],
  equippedTrail: null,
  equippedCrest: null,
  pityCount: 0,
  bestScore: 0,
  bestCombo: 0,
  careerScore: 0,
  ridesCount: 0,
  streak: 0,
  sStreak: 0,
  dailyKey: null,
})

const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? Math.floor(v) : 0)

function load(storage: LinkStorage | null): ProState {
  const s = fresh()
  let raw: string | null = null
  try {
    raw = storage ? storage.getItem(SURF_PRO_KEY) : null
  } catch {
    return s
  }
  if (!raw) return s
  let o: Record<string, unknown>
  try {
    const v: unknown = JSON.parse(raw)
    if (!v || typeof v !== 'object') return s
    o = v as Record<string, unknown>
  } catch {
    return s
  }
  const crafts = Array.isArray(o.ownedCrafts)
    ? (o.ownedCrafts.filter((x): x is CraftId => typeof x === 'string' && CRAFT_IDS.has(x)) as CraftId[])
    : []
  s.ownedCrafts = [...new Set<CraftId>(['reef', ...crafts])]
  const eq = o.equippedCraft
  s.equippedCraft = typeof eq === 'string' && s.ownedCrafts.includes(eq as CraftId) ? (eq as CraftId) : 'reef'
  s.ownedRelics = Array.isArray(o.ownedRelics)
    ? [...new Set(o.ownedRelics.filter((x): x is RelicId => typeof x === 'string' && RELIC_IDS.has(x)) as RelicId[])]
    : []
  const slot = (v: unknown, kind: 'trail' | 'crest'): RelicId | null =>
    typeof v === 'string' && s.ownedRelics.includes(v as RelicId) && relicById(v as RelicId).kind === kind
      ? (v as RelicId)
      : null
  s.equippedTrail = slot(o.equippedTrail, 'trail')
  s.equippedCrest = slot(o.equippedCrest, 'crest')
  s.pityCount = Math.min(GACHA_PITY, num(o.pityCount))
  s.bestScore = num(o.bestScore)
  s.bestCombo = num(o.bestCombo)
  s.careerScore = num(o.careerScore)
  s.ridesCount = num(o.ridesCount)
  s.streak = num(o.streak)
  s.sStreak = num(o.sStreak)
  s.dailyKey = typeof o.dailyKey === 'string' ? o.dailyKey : null
  return s
}

const defaultToday = (): string => new Date().toISOString().slice(0, 10)

/** 确定性小 RNG（mulberry32）：同一 seed 同一抽结果，供单测与回放。 */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

export function createSurfEconomy(link: GlolPlayLink, storage: LinkStorage | null): SurfEconomy {
  const pro = load(storage)
  /** 本局临时装备（租用的飞艇 / 勾选的加持），不落盘。 */
  let rented: CraftId | null = null
  let armed: CharmId[] = []

  const save = () => {
    try {
      storage?.setItem(SURF_PRO_KEY, JSON.stringify(pro))
    } catch {
      /* 存不下只记内存 */
    }
  }

  const unlock = (key: AchKey, out: {newAchievements: string[]; achEarned: number}) => {
    const a = SURF_ACH[key]
    if (link.achievement(a.id)) {
      link.grantTickets(a.reward, a.id)
      out.newAchievements.push(a.id)
      out.achEarned += a.reward
    }
  }

  const collectorReady = () => pro.ownedCrafts.length >= 2 || pro.ownedRelics.length >= 2

  /** S 级连胜 ≥ 3 时皇冠 7 折。 */
  const crownDeal = (id: CraftId, base: number): number =>
    id === 'crown' && pro.sStreak >= 3 ? Math.round(base * 0.7) : base

  const activeCraft = (): CraftDef => craftById(rented ?? pro.equippedCraft)

  return {
    state: () => ({
      balance: link.balance(),
      equippedCraft: pro.equippedCraft,
      ownedCrafts: [...pro.ownedCrafts],
      rentedCraft: rented,
      activeCraft: activeCraft(),
      armedCharms: [...armed],
      ownedRelics: [...pro.ownedRelics],
      equippedTrail: pro.equippedTrail,
      equippedCrest: pro.equippedCrest,
      pityCount: pro.pityCount,
      bestScore: pro.bestScore,
      bestCombo: pro.bestCombo,
      careerScore: pro.careerScore,
      ridesCount: pro.ridesCount,
      streak: pro.streak,
      sStreak: pro.sStreak,
      dailyClaimed: pro.dailyKey === defaultToday(),
    }),
    activeCraft,

    claimDailyBonus(todayKey) {
      const key = todayKey ?? defaultToday()
      if (pro.dailyKey === key) return {ok: false, granted: 0, balance: link.balance()}
      link.grantTickets(6, 'pacific.surf.daily')
      pro.dailyKey = key
      save()
      return {ok: true, granted: 6, balance: link.balance()}
    },

    selectCraft(id) {
      if (!pro.ownedCrafts.includes(id)) return {ok: false}
      pro.equippedCraft = id
      rented = null
      save()
      return {ok: true, mode: 'equip'}
    },

    rentCraft(id) {
      const def = craftById(id)
      if (pro.ownedCrafts.includes(id)) {
        pro.equippedCraft = id
        save()
        return {ok: true, spent: 0, balance: link.balance()}
      }
      const cost = crownDeal(id, def.rentCost)
      if (cost > 0 && link.spendTickets(cost, 'pacific.surf.rent') === null)
        return {ok: false, need: cost, balance: link.balance()}
      rented = id
      return {ok: true, spent: cost, balance: link.balance()}
    },

    buyCraft(id) {
      const def = craftById(id)
      const out = {newAchievements: [] as string[], achEarned: 0}
      if (pro.ownedCrafts.includes(id)) {
        pro.equippedCraft = id
        rented = null
        save()
        return {ok: true, spent: 0, balance: link.balance(), ...out}
      }
      const cost = crownDeal(id, def.buyCost)
      if (cost > 0 && link.spendTickets(cost, 'pacific.surf.buy') === null)
        return {ok: false, need: cost, balance: link.balance()}
      pro.ownedCrafts.push(id)
      pro.equippedCraft = id
      rented = null
      if (collectorReady()) unlock('collector', out)
      save()
      return {ok: true, spent: cost, balance: link.balance(), ...out}
    },

    toggleCharm(id) {
      if (armed.includes(id)) {
        armed = armed.filter(c => c !== id)
        return false
      }
      armed.push(id)
      return true
    },

    previewLoadoutCost: () => armed.reduce((s, id) => s + charmById(id).cost, 0),

    consumeLoadout() {
      const craft = activeCraft()
      rented = null
      const charms: CharmId[] = []
      const insufficientCharms: CharmId[] = []
      let spent = 0
      for (const id of armed) {
        const c = charmById(id)
        if (link.spendTickets(c.cost, `pacific.surf.charm.${id}`) === null) insufficientCharms.push(id)
        else {
          charms.push(id)
          spent += c.cost
        }
      }
      armed = []
      return {
        craft,
        charms,
        spent,
        insufficientCharms,
        trailHex: pro.equippedTrail ? relicById(pro.equippedTrail).hex : null,
        crestId: pro.equippedCrest,
      }
    },

    equipRelic(id, kind) {
      if (id === null) {
        if (kind === 'trail') pro.equippedTrail = null
        else pro.equippedCrest = null
        save()
        return true
      }
      if (!pro.ownedRelics.includes(id) || relicById(id).kind !== kind) return false
      if (kind === 'trail') pro.equippedTrail = id
      else pro.equippedCrest = id
      save()
      return true
    },

    drawGacha(seed) {
      if (link.spendTickets(GACHA_COST, 'pacific.surf.gacha') === null)
        return {ok: false, need: GACHA_COST, balance: link.balance()}
      pro.pityCount++
      const rng = mulberry32(seed ?? Math.floor(Math.random() * 0x100000000)) // rng:module
      let rarity: 'SR' | 'SSR' | null
      if (pro.pityCount >= GACHA_PITY) rarity = 'SSR'
      else {
        const r = rng()
        rarity = r < 0.12 ? 'SSR' : r < 0.4 ? 'SR' : null
      }
      if (rarity === null) {
        const granted = 1 + Math.floor(rng() * 5)
        link.grantTickets(granted, 'pacific.surf.gacha.refund')
        save()
        return {ok: true, kind: 'tickets', granted, pityCount: pro.pityCount, balance: link.balance()}
      }
      pro.pityCount = 0
      const pool = SURF_RELICS.filter(r => r.rarity === rarity)
      const relic = pool[Math.floor(rng() * pool.length)]!
      const dup = pro.ownedRelics.includes(relic.id)
      let refund = 0
      if (dup) {
        refund = GACHA_DUP_REFUND[rarity]
        link.grantTickets(refund, 'pacific.surf.gacha.dup')
      } else {
        pro.ownedRelics.push(relic.id)
        if (relic.kind === 'trail') pro.equippedTrail = relic.id
        else pro.equippedCrest = relic.id
      }
      save()
      return {ok: true, kind: 'relic', relic, dup, refund, pityCount: 0, balance: link.balance()}
    },

    settleRun(input) {
      const craft = craftById(input.craftId)
      const turbo = input.charms.includes('turbo')
      const craftMult = input.alreadyCraftScaled ? 1 : craft.scoreMult
      const score = Math.max(0, Math.round(input.score * craftMult * (turbo ? 1.2 : 1)))
      const grade = gradeOfScore(score)
      const prevBest = pro.bestScore
      const isNewRecord = score > prevBest
      const out = {newAchievements: [] as string[], achEarned: 0}
      // 零打舵低分空局：不发券、不动成就，绝不写 mld.tickets.v1（route.test.mjs 的「不打舵」断言）。
      const idle = input.totalPearls < input.totalTarget && score < 500 && !input.perfectDrop && input.maxCombo < 2
      const newStreak = input.haulAchieved ? pro.streak + 1 : 0
      let ticketsEarned = 0
      let streakPct = 0
      if (!idle) {
        let base = 0
        if (input.haulAchieved) base += 2
        if (grade === 'S') base += 3
        else if (grade === 'SS') base += 5
        else if (grade === 'SSS') base += 8
        if (input.fullClear) base += 3
        if (pro.ridesCount === 0) base = Math.max(base, 2)
        if (input.charms.includes('double') && input.totalPearls >= input.totalTarget) {
          base *= 2
          if (input.minePearls >= 15) base += 6
        }
        streakPct = newStreak >= 3 ? 0.5 : newStreak >= 2 ? 0.2 : 0
        ticketsEarned = Math.ceil(base * (1 + streakPct))
        if (ticketsEarned > 0) link.grantTickets(ticketsEarned, 'pacific.surf.run')
        if (input.haulAchieved) unlock('haul', out)
        if (input.perfectDrop) unlock('perfectDrop', out)
        if (input.maxCombo >= 10) unlock('comboKing', out)
        if (input.fullClear) unlock('fullClear', out)
        if (grade === 'SSS') unlock('sss', out)
        if (input.isNight && (grade === 'S' || grade === 'SS' || grade === 'SSS')) unlock('nightRider', out)
        if (collectorReady()) unlock('collector', out)
      }
      pro.bestScore = Math.max(pro.bestScore, score)
      pro.bestCombo = Math.max(pro.bestCombo, input.maxCombo)
      pro.careerScore += score
      pro.ridesCount++
      pro.streak = newStreak
      pro.sStreak = grade === 'S' || grade === 'SS' || grade === 'SSS' ? pro.sStreak + 1 : 0
      save()
      const rk = nextRankInfo(pro.careerScore)
      return {
        grade,
        gradeTitle: GRADE_TITLES[grade],
        score,
        prevBest,
        isNewRecord,
        percentile: percentileOfScore(score),
        ticketsEarned,
        achEarned: out.achEarned,
        newAchievements: out.newAchievements,
        rank: rk.rank,
        nextRank: rk.next,
        rankPct: Math.round(rk.pct * 1000) / 10,
        rankGap: rk.gap,
        streak: newStreak,
        streakPct,
        balance: link.balance(),
      }
    },
  }
}
