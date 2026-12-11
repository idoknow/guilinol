/**
 * 灵湖御舟 · 百灯画舫（mantuoluo.cruise）商业化与航程奇遇引擎（L0 · 纯逻辑 · 零 THREE / DOM，Node 单测）。
 *
 * 三档画舫（清风 / 鎏金 / 星河）扣券升舱、每日翻桨赠券、航行中加燃礼花、
 * 六格奇遇图鉴（昼夜 / 放灯 / 礼花 / 运势加权 + 4 趟保底 SSR+）、5 级官印爵位成长。
 * 奖券一律经 GlolPlayLink 记账（不足 → 不扣），档案持久化到 localStorage，脏 JSON 兜底成默认值。
 * 抽选全部走种子化 mulberry32：传 seed 完全可复现，不传用内部混合种子（航次 + 状态哈希 + 递增计数）。
 */
import type { GlolPlayLink, LinkStorage } from '../../play/glol-link.ts'

/** 画舫档位。 */
export type CruiseTierId = 'standard' | 'royal' | 'celestial'

/** 档位规格：cost 为单次升舱券价，lanternsBonus 为随船赠灯数，rareMult 为稀有奇遇权重倍率，fireworks 为自带礼花轮数。 */
export interface CruiseTierSpec {
  readonly id: CruiseTierId
  readonly name: string
  readonly tag: string
  readonly cost: number
  readonly lanternsBonus: number
  readonly rareMult: number
  readonly fireworks: number
  readonly desc: string
}

export const CRUISE_TIERS: Readonly<Record<CruiseTierId, CruiseTierSpec>> = {
  standard: { id: 'standard', name: '清风画舫', tag: '经典雅游', cost: 0, lanternsBonus: 1, rareMult: 1, fireworks: 0, desc: '雕梁画舫 · 湖心合影 · 放灯祈福' },
  royal: { id: 'royal', name: '鎏金御舟', tag: '尊享升舱', cost: 3, lanternsBonus: 3, rareMult: 2.2, fireworks: 1, desc: '盛唐鎏金变装 · 液金尾迹 · 双倍奇遇 · 烫金画卷' },
  celestial: { id: 'celestial', name: '星河龙舫', tag: '全湖盛宴', cost: 8, lanternsBonus: 6, rareMult: 4.0, fireworks: 3, desc: '绯金龙舫 · 全湖三轮瀑布烟花 · 桂雨锦鲤 · UR御印画卷' },
}

/** 航行中即时加燃一轮湖心礼花的券价。 */
export const FIREWORK_SALVO_COST = 2
/** 每日首次翻动锦鲤船桨的赠券数。 */
export const DAILY_PADDLE_REWARD = 2
/** 连续 3 趟未出 SSR/UR 时，第 4 趟必保底 SSR+（pity 计数达到 PITY_THRESHOLD - 1 即触发）。 */
export const PITY_THRESHOLD = 4

export type EncounterRarity = 'N' | 'R' | 'SSR' | 'UR'
export type EncounterId = 'breeze' | 'lotus' | 'osmanthus' | 'koi_leap' | 'hundred_lamps' | 'dragon_gala'

/** 奇遇规格：timeHint 给出触发倾向提示，accentHex 供 UI 描边 / 光效取色。 */
export interface EncounterSpec {
  readonly id: EncounterId
  readonly name: string
  readonly rarity: EncounterRarity
  readonly rewardTickets: number
  readonly timeHint: string
  readonly poem: string
  readonly accentHex: string
}

export const ENCOUNTERS: readonly EncounterSpec[] = [
  { id: 'breeze', name: '碧波清风', rarity: 'N', rewardTickets: 1, timeHint: '全天皆宜', poem: '青峰入镜水如练，一叶画舫载清风。', accentHex: '#7fd4c1' },
  { id: 'lotus', name: '荷灯初绽', rarity: 'R', rewardTickets: 2, timeHint: '放灯越多越易遇', poem: '轻放一盏祈愿灯，波光揉碎满湖星。', accentHex: '#f2a7c3' },
  { id: 'osmanthus', name: '金桂月影', rarity: 'R', rewardTickets: 2, timeHint: '夜场桂香更浓', poem: '兴安秋色落寒潭，满船桂雨暗生香。', accentHex: '#e8c56a' },
  { id: 'koi_leap', name: '锦鲤跃龙门', rarity: 'SSR', rewardTickets: 5, timeHint: '白昼晨光跃金鳞', poem: '金鳞破浪逐舟来，鸿运当头入画怀。', accentHex: '#ff9d5c' },
  { id: 'hundred_lamps', name: '百灯浮月', rarity: 'SSR', rewardTickets: 5, timeHint: '夜场灯火助缘', poem: '千灯映彻灵湖夜，水天一色照归人。', accentHex: '#ffd98a' },
  { id: 'dragon_gala', name: '龙舫星河夜宴', rarity: 'UR', rewardTickets: 10, timeHint: '夜场礼花助燃', poem: '星河倾泻千重焰，一舟占尽桂林春。', accentHex: '#e86a92' },
]

/** 官印爵位：score = voyages*10 + lanterns*2 + codexCount*25 达到 minScore 即晋升。 */
export interface RankSpec {
  readonly level: number
  readonly name: string
  readonly minScore: number
}

export const CAPTAIN_RANKS: readonly RankSpec[] = [
  { level: 1, name: '初登画舫', minScore: 0 },
  { level: 2, name: '灵湖雅客', minScore: 40 },
  { level: 3, name: '百灯舟主', minScore: 120 },
  { level: 4, name: '鎏金御史', minScore: 260 },
  { level: 5, name: '山水画圣', minScore: 480 },
]

/** 成就 ID（经 link.achievement 解锁，首次返回 true）。 */
export const ACH_ROYAL = 'merryland.cruise.royal'
export const ACH_CELESTIAL = 'merryland.cruise.celestial'
export const ACH_CODEX = 'merryland.cruise.codex'
export const ACH_LANTERN = 'merryland.cruise.lantern10'

/** 档案存储键。 */
export const CRUISE_PROFILE_KEY = 'mld.cruise.profile.v1'

/** 每日翻桨运势文案（按日期哈希确定，当天所有航程共享同一份加持）。 */
const FORTUNES: readonly string[] = [
  '清风拂面 · 今日稀有奇遇更易入画',
  '桂香暗浮 · 夜航灯火格外亲你',
  '锦鲤摆尾 · 鸿运随桨声入怀',
  '月照灵湖 · 百灯为你多留一盏',
]

/** 爵位快照：progress 为当前级到下一级的进度 0..1（已满级恒 1）。 */
export interface RankInfo {
  readonly score: number
  readonly rank: RankSpec
  readonly nextRank: RankSpec | null
  readonly progress: number
}

/** 分数 → 爵位与下一级进度。纯函数，Node 可测。 */
export function rankForScore(score: number): RankInfo {
  const s = Number.isFinite(score) ? Math.max(0, Math.floor(score)) : 0
  let idx = 0
  for (let i = 0; i < CAPTAIN_RANKS.length; i++) {
    if (s >= CAPTAIN_RANKS[i]!.minScore) idx = i
  }
  const rank = CAPTAIN_RANKS[idx]!
  const nextRank = idx + 1 < CAPTAIN_RANKS.length ? CAPTAIN_RANKS[idx + 1]! : null
  const progress = nextRank ? Math.max(0, Math.min(1, (s - rank.minScore) / (nextRank.minScore - rank.minScore))) : 1
  return { score: s, rank, nextRank, progress }
}

/** 奇遇抽选参数：night ∈ [0,1]（≥ 0.45 视为夜场），paddleLucky = 今日已翻桨，pity = 连续未出稀有计数。 */
export interface EncounterRollOpts {
  readonly tier: CruiseTierId
  readonly night: number
  readonly lanterns: number
  readonly salvos: number
  readonly paddleLucky: boolean
  readonly pity: number
  readonly seed: number
}

/** mulberry32 确定性伪随机（纯逻辑本地实现，不进模拟，无需 simRandom）。 */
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

/** 字符串 → 32 位哈希（FNV-1a），用于默认种子与运势挑选。 */
function hashString(s: string): number {
  let h = 0x811c9dc5
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i)
    h = Math.imul(h, 0x01000193)
  }
  return h >>> 0
}

const NIGHT_START = 0.45
const isRare = (r: EncounterRarity): boolean => r === 'SSR' || r === 'UR'

/**
 * 确定性抽选 1 个奇遇。纯函数，Node 可测。
 * 权重 = 基础权重 × 档位稀有倍率 × 昼夜修正 × 放灯 / 礼花 / 运势加成；
 * pity ≥ PITY_THRESHOLD - 1 时清空 N/R 权重，必出 SSR+（保底）。
 */
export function rollEncounter(opts: EncounterRollOpts): EncounterSpec {
  const tier = CRUISE_TIERS[opts.tier] ?? CRUISE_TIERS.standard
  const night = Math.max(0, Math.min(1, Number.isFinite(opts.night) ? opts.night : 0))
  const isNight = night >= NIGHT_START
  const lanterns = Math.max(0, Math.min(10, Math.floor(Number.isFinite(opts.lanterns) ? opts.lanterns : 0)))
  const salvos = Math.max(0, Math.min(5, Math.floor(Number.isFinite(opts.salvos) ? opts.salvos : 0)))
  const pity = Math.max(0, Math.floor(Number.isFinite(opts.pity) ? opts.pity : 0))
  const guaranteed = pity >= PITY_THRESHOLD - 1

  const weights = ENCOUNTERS.map(spec => {
    let w: number
    switch (spec.id) {
      case 'breeze': w = 46; break
      case 'lotus': w = 20; break
      case 'osmanthus': w = 16; break
      case 'koi_leap': w = 9; break
      case 'hundred_lamps': w = 7; break
      case 'dragon_gala': w = 2; break
    }
    if (isRare(spec.rarity)) w *= tier.rareMult
    if (isNight) {
      if (spec.id === 'hundred_lamps') w *= 2.2
      if (spec.id === 'dragon_gala') w *= 1.8
      if (spec.id === 'osmanthus') w *= 1.4
      if (spec.id === 'breeze') w *= 0.7
    } else {
      if (spec.id === 'koi_leap') w *= 1.6
      if (spec.id === 'hundred_lamps') w *= 0.5
    }
    if (spec.id === 'lotus') w += lanterns * 1.2
    if (spec.id === 'hundred_lamps') w += lanterns * 0.8
    if (spec.id === 'dragon_gala') w *= 1 + 0.6 * salvos
    if (opts.paddleLucky && isRare(spec.rarity)) w *= 1.5
    if (guaranteed && !isRare(spec.rarity)) w = 0
    return w
  })

  const total = weights.reduce((a, b) => a + b, 0)
  const rnd = mulberry32(opts.seed)
  let pick = rnd() * total
  for (let i = 0; i < ENCOUNTERS.length; i++) {
    pick -= weights[i]!
    if (pick < 0) return ENCOUNTERS[i]!
  }
  // 浮点兜底：返回最后一个非零权重项（保底池里必为 UR）
  for (let i = ENCOUNTERS.length - 1; i >= 0; i--) {
    if (weights[i]! > 0) return ENCOUNTERS[i]!
  }
  return ENCOUNTERS[0]!
}

/** 档案持久化形状（脏字段逐项兜底）。 */
interface ProfileData {
  voyages: number
  totalLanterns: number
  totalFireworks: number
  codex: EncounterId[]
  pity: number
  lastPaddleDay: string | null
  unlockedTiers: CruiseTierId[]
  freeRoyalPasses: number
}

const TIER_IDS: readonly CruiseTierId[] = ['standard', 'royal', 'celestial']
const ENCOUNTER_IDS: readonly EncounterId[] = ENCOUNTERS.map(e => e.id)

const emptyData = (): ProfileData => ({
  voyages: 0,
  totalLanterns: 0,
  totalFireworks: 0,
  codex: [],
  pity: 0,
  lastPaddleDay: null,
  unlockedTiers: ['standard'],
  freeRoyalPasses: 0,
})

const nat = (v: unknown, cap = Number.MAX_SAFE_INTEGER): number =>
  typeof v === 'number' && Number.isFinite(v) && v >= 0 ? Math.min(cap, Math.floor(v)) : 0

/** 脏 JSON 容错解析：整体坏 → 默认；单字段坏 → 该字段兜底，其余保留。 */
function parseData(raw: string | null): ProfileData {
  const d = emptyData()
  if (!raw) return d
  let v: unknown
  try {
    v = JSON.parse(raw)
  } catch {
    return d
  }
  if (!v || typeof v !== 'object') return d
  const o = v as Record<string, unknown>
  d.voyages = nat(o.voyages)
  d.totalLanterns = nat(o.totalLanterns)
  d.totalFireworks = nat(o.totalFireworks)
  d.pity = nat(o.pity, PITY_THRESHOLD - 1)
  d.freeRoyalPasses = nat(o.freeRoyalPasses)
  d.lastPaddleDay = typeof o.lastPaddleDay === 'string' ? o.lastPaddleDay : null
  if (Array.isArray(o.codex)) {
    d.codex = [...new Set(o.codex.filter((x): x is EncounterId => ENCOUNTER_IDS.includes(x as EncounterId)))]
  }
  if (Array.isArray(o.unlockedTiers)) {
    const tiers = o.unlockedTiers.filter((x): x is CruiseTierId => TIER_IDS.includes(x as CruiseTierId))
    d.unlockedTiers = [...new Set<CruiseTierId>(['standard', ...tiers])]
  }
  return d
}

/** 只读快照。 */
export interface CruiseState {
  readonly voyages: number
  readonly totalLanterns: number
  readonly totalFireworks: number
  readonly codex: readonly EncounterId[]
  readonly pity: number
  readonly lastPaddleDay: string | null
  readonly unlockedTiers: readonly CruiseTierId[]
  readonly freeRoyalPasses: number
  readonly rank: RankSpec
  readonly nextRank: RankSpec | null
  readonly balance: number
}

/** 升舱结果：不足时 ok:false、reason:'insufficient'，且绝不扣币。 */
export interface BookResult {
  readonly ok: boolean
  readonly tier: CruiseTierId
  readonly spent: number
  readonly usedFreePass: boolean
  readonly balance: number
  readonly reason?: 'insufficient'
}

/** 每日翻桨结果。 */
export interface PaddleResult {
  readonly claimed: boolean
  readonly reward: number
  readonly fortune: string
  readonly balance: number
}

/** 加燃礼花结果。 */
export interface SalvoResult {
  readonly ok: boolean
  readonly spent: number
  readonly balance: number
}

/** 单趟航程结算入参。 */
export interface VoyageInput {
  readonly tier: CruiseTierId
  readonly night: number
  readonly lanterns: number
  readonly salvos: number
  readonly shot: boolean
  readonly crewCount: number
  readonly seed?: number
}

/** 单趟航程结算。 */
export interface VoyageSettlement {
  readonly encounter: EncounterSpec
  readonly isNewDiscovery: boolean
  readonly bonusTickets: number
  readonly rank: RankSpec
  readonly rankUp: boolean
  readonly newlyUnlockedAwards: readonly string[]
  readonly poem: string
  readonly totalBlessing: number
  readonly pity: number
  readonly balance: number
}

export interface CruiseProfile {
  state(): CruiseState
  claimDailyPaddle(): PaddleResult
  bookTier(tier: CruiseTierId): BookResult
  buyFireworkSalvo(): SalvoResult
  settleVoyage(input: VoyageInput): VoyageSettlement
}

/** 默认「今天」：本地日期 YYYY-MM-DD。 */
const defaultToday = (): string => {
  const d = new Date()
  const m = `${d.getMonth() + 1}`.padStart(2, '0')
  const day = `${d.getDate()}`.padStart(2, '0')
  return `${d.getFullYear()}-${m}-${day}`
}

/**
 * 游湖档案。storage 为 null 或读写抛错时只记内存；每次变更后写盘。
 * todayFn 可注入（单测跨天）；默认本地日期。
 */
export function createCruiseProfile(
  storage: LinkStorage | null,
  link: GlolPlayLink,
  todayFn: () => string = defaultToday,
): CruiseProfile {
  let data: ProfileData = emptyData()
  try {
    data = parseData(storage ? storage.getItem(CRUISE_PROFILE_KEY) : null)
  } catch {
    data = emptyData()
  }
  /** 内部混合种子计数：不传 seed 时逐趟递增，保证同状态连抽不重复。 */
  let rolls = 0

  const persist = (): void => {
    if (!storage) return
    try {
      storage.setItem(CRUISE_PROFILE_KEY, JSON.stringify(data))
    } catch {
      /* 写盘失败只记内存 */
    }
  }
  const score = (): number => data.voyages * 10 + data.totalLanterns * 2 + data.codex.length * 25
  const today = (): string => {
    try {
      return todayFn()
    } catch {
      return defaultToday()
    }
  }

  return {
    state() {
      const info = rankForScore(score())
      return {
        voyages: data.voyages,
        totalLanterns: data.totalLanterns,
        totalFireworks: data.totalFireworks,
        codex: [...data.codex],
        pity: data.pity,
        lastPaddleDay: data.lastPaddleDay,
        unlockedTiers: [...data.unlockedTiers],
        freeRoyalPasses: data.freeRoyalPasses,
        rank: info.rank,
        nextRank: info.nextRank,
        balance: link.balance(),
      }
    },

    claimDailyPaddle() {
      const day = today()
      if (data.lastPaddleDay === day) {
        return { claimed: false, reward: 0, fortune: '', balance: link.balance() }
      }
      const balance = link.grantTickets(DAILY_PADDLE_REWARD, 'merryland:cruise:daily-paddle')
      data.lastPaddleDay = day
      persist()
      const fortune = FORTUNES[hashString(day) % FORTUNES.length]!
      return { claimed: true, reward: DAILY_PADDLE_REWARD, fortune, balance }
    },

    bookTier(tier) {
      const spec = CRUISE_TIERS[tier] ?? CRUISE_TIERS.standard
      let spent = 0
      let usedFreePass = false
      if (spec.cost > 0) {
        if (tier === 'royal' && data.freeRoyalPasses > 0) {
          data.freeRoyalPasses -= 1
          usedFreePass = true
        } else {
          const after = link.spendTickets(spec.cost, `merryland:cruise:book:${tier}`)
          if (after === null) {
            return { ok: false, tier, spent: 0, usedFreePass: false, balance: link.balance(), reason: 'insufficient' }
          }
          spent = spec.cost
        }
      }
      if (!data.unlockedTiers.includes(tier)) data.unlockedTiers.push(tier)
      if (tier === 'royal') link.achievement(ACH_ROYAL)
      if (tier === 'celestial') link.achievement(ACH_CELESTIAL)
      persist()
      return { ok: true, tier, spent, usedFreePass, balance: link.balance() }
    },

    buyFireworkSalvo() {
      const after = link.spendTickets(FIREWORK_SALVO_COST, 'merryland:cruise:firework')
      if (after === null) return { ok: false, spent: 0, balance: link.balance() }
      return { ok: true, spent: FIREWORK_SALVO_COST, balance: after }
    },

    settleVoyage(input) {
      const spec = CRUISE_TIERS[input.tier] ?? CRUISE_TIERS.standard
      const lanterns = nat(input.lanterns)
      const salvos = nat(input.salvos)
      const crewCount = nat(input.crewCount)
      const before = rankForScore(score())
      const wasComplete = data.codex.length >= ENCOUNTERS.length
      const paddleLucky = data.lastPaddleDay !== null && data.lastPaddleDay === today()

      rolls += 1
      const seed = input.seed !== undefined && Number.isFinite(input.seed)
        ? input.seed >>> 0
        : (hashString(`${spec.id}|${data.voyages}|${lanterns}|${salvos}|${data.pity}`) ^ Math.imul(rolls, 0x9e3779b1)) >>> 0
      const encounter = rollEncounter({
        tier: spec.id,
        night: input.night,
        lanterns,
        salvos,
        paddleLucky,
        pity: data.pity,
        seed,
      })

      const isNewDiscovery = !data.codex.includes(encounter.id)
      let bonusTickets = 0
      if (isNewDiscovery) {
        data.codex.push(encounter.id)
        bonusTickets = encounter.rewardTickets
        link.grantTickets(bonusTickets, `merryland:cruise:encounter:${encounter.id}`)
      }

      // 祈福值 = 实放灯数（含档位赠灯）+ 礼花轮数（含档位自带）×2 + 湖心合影 1 + 船员祈愿（封顶 8）
      const dropped = lanterns + spec.lanternsBonus
      const fireworks = salvos + spec.fireworks
      const totalBlessing = dropped + fireworks * 2 + (input.shot ? 1 : 0) + Math.min(8, crewCount)
      data.voyages += 1
      data.totalLanterns += dropped
      data.totalFireworks += fireworks
      data.pity = isRare(encounter.rarity) ? 0 : Math.min(PITY_THRESHOLD - 1, data.pity + 1)

      const awards: string[] = []
      if (data.totalLanterns >= 10 && link.achievement(ACH_LANTERN)) awards.push(ACH_LANTERN)
      if (!wasComplete && data.codex.length >= ENCOUNTERS.length) {
        data.freeRoyalPasses += 1
        if (link.achievement(ACH_CODEX)) awards.push(ACH_CODEX)
      }

      const after = rankForScore(score())
      persist()
      return {
        encounter,
        isNewDiscovery,
        bonusTickets,
        rank: after.rank,
        rankUp: after.rank.level > before.rank.level,
        newlyUnlockedAwards: awards,
        poem: encounter.poem,
        totalBlessing,
        pity: data.pity,
        balance: link.balance(),
      }
    },
  }
}