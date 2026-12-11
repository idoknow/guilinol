/**
 * 福满云天 · 云天祈福 / 盛世放灯 —— 核心纯逻辑层（L0 · 零 THREE / 零 DOM，完全确定性可单测）。
 *
 * 三块内容：
 * 1. 四大品阶天灯供奉（素雅朱灯 / 鎏金瑞灯 / 九霄金龙御灯）+ 出口续签 + 万福天灯夜盛典，
 *    消费一律走 GlolPlayLink 共用奖券钱包（spendTickets 不足 → null 不扣，拿到非 null 才给东西）。
 * 2. 十二瑞兽百福奇签图鉴（4 档稀有度）+ 持久化成长（连签 / 保底 / 灯号流水 / 图鉴里程碑）。
 *    存储键 mld.fuman.v1，兼容 StampStorage | null，写失败静默降级内存。
 * 3. 乘坐内三幕回合状态机：首层 6 拍「采福共振」→ A/D 驭风充能 → 二楼「击云钟 · 放天灯」，
 *    同阁 NPC 共鸣破 0.80 触发「金顶瑞光」。时钟全取外部 rideT，同输入同输出。
 *
 * 随机全部经传入的 rng（推荐 mulberry32(seed)），不碰 全局随机数，可录制回放、可单测复现。
 */
import type { GlolPlayLink } from '../../play/glol-link.ts'
import type { StampStorage } from '../../play/stamps.ts'

// ---------------------------------------------------------------------------
// 一、天灯品阶与商业消费
// ---------------------------------------------------------------------------

export type LanternTierId = 'plain' | 'gilded' | 'dragon'

export interface LanternOfferingSpec {
  /** 奖券售价（0 = 常驻免费）。 */
  readonly cost: number
  /** 一次供奉放飞的天灯盏数。 */
  readonly count: number
  readonly title: string
  readonly desc: string
  /** 珍 / 绝 / 传基础权重倍率。 */
  readonly rareMult: number
  /** 本档必出的最低稀有度。 */
  readonly guaranteedMinRarity: 0 | 1 | 2 | 3
  /** 每抽累计的保底点数。 */
  readonly pityStep: number
  /** 奖券暴击上限（传说 / 新绝品触发）。 */
  readonly ticketCritMax: number
}

export const LANTERN_OFFERINGS: Readonly<Record<LanternTierId, LanternOfferingSpec>> = {
  plain: {
    cost: 0,
    count: 1,
    title: '素雅朱灯',
    desc: '一盏暖红天灯 · 常驻祈福',
    rareMult: 1,
    guaranteedMinRarity: 0,
    pityStep: 1,
    ticketCritMax: 3,
  },
  gilded: {
    cost: 3,
    count: 5,
    title: '鎏金瑞灯',
    desc: '五盏鎏金连珠灯 · 珍绝率3倍',
    rareMult: 3,
    guaranteedMinRarity: 1,
    pityStep: 2,
    ticketCritMax: 8,
  },
  dragon: {
    cost: 10,
    count: 18,
    title: '九霄金龙御灯',
    desc: '十八盏金龙盘空 · 全湖金雨 · 必出绝品+',
    rareMult: 8,
    guaranteedMinRarity: 2,
    pityStep: 4,
    ticketCritMax: 18,
  },
}

/** 出口印案现场续签再拓一印（免排队）的奖券价。 */
export const RESEAL_COST = 2
/** 万福天灯夜包场盛典价：30 秒全阁百灯齐飞 + 全区致谢播报。 */
export const FESTIVAL_COST = 25
export const FESTIVAL_DURATION_S = 30
/** 累计 8 点保底必出绝品及以上。 */
export const PITY_EPIC = 8
/** 累计 20 点保底必出传说 · 九霄金龙御签（御灯每抽 +4 点，5 次必出）。 */
export const PITY_LEGEND = 20

// ---------------------------------------------------------------------------
// 二、十二瑞兽百福奇签图鉴
// ---------------------------------------------------------------------------

export type SealRarity = 0 | 1 | 2 | 3
export type SealMotif =
  | 'crane'
  | 'rain'
  | 'bamboo'
  | 'camellia'
  | 'bridge'
  | 'lotus'
  | 'koi'
  | 'osmanthus'
  | 'pagoda'
  | 'star'
  | 'mandala'
  | 'dragon'

export const RARITY_LABELS = ['凡品', '珍品', '绝品', '传说'] as const

export interface FumanSeal {
  readonly id: string
  readonly code: string
  readonly name: string
  readonly rarity: SealRarity
  readonly rarityLabel: (typeof RARITY_LABELS)[number]
  readonly motif: SealMotif
  /** 单字篆印。 */
  readonly sealChar: string
  /** 四句桂林 / 灵湖祈福吉诗。 */
  readonly poem: readonly [string, string, string, string]
  readonly accentHex: number
}

export const FUMAN_SEALS: readonly FumanSeal[] = [
  {
    id: 'fuman.seal.crane',
    code: '01',
    name: '清风松鹤印',
    rarity: 0,
    rarityLabel: '凡品',
    motif: 'crane',
    sealChar: '康',
    poem: ['松风拂翠岭', '鹤影渡灵湖', '云开千嶂晓', '福寿满归途'],
    accentHex: 0x7fb069,
  },
  {
    id: 'fuman.seal.rain',
    code: '02',
    name: '灵湖烟雨印',
    rarity: 0,
    rarityLabel: '凡品',
    motif: 'rain',
    sealChar: '宁',
    poem: ['烟雨笼青黛', '轻舟入画屏', '湖光涵万象', '岁岁共安宁'],
    accentHex: 0x6fa8c9,
  },
  {
    id: 'fuman.seal.bamboo',
    code: '03',
    name: '翠竹报安印',
    rarity: 0,
    rarityLabel: '凡品',
    motif: 'bamboo',
    sealChar: '安',
    poem: ['翠竹依窗立', '清声报平安', '节节凌云上', '家家笑语欢'],
    accentHex: 0x4c9a62,
  },
  {
    id: 'fuman.seal.camellia',
    code: '04',
    name: '茶花映日印',
    rarity: 0,
    rarityLabel: '凡品',
    motif: 'camellia',
    sealChar: '禧',
    poem: ['茶花映日红', '春暖小楼东', '一盏清欢里', '祥和万事通'],
    accentHex: 0xd94f4f,
  },
  {
    id: 'fuman.seal.bridge',
    code: '05',
    name: '侗桥瑞彩印',
    rarity: 1,
    rarityLabel: '珍品',
    motif: 'bridge',
    sealChar: '瑞',
    poem: ['侗桥横碧水', '瑞彩落长虹', '鼓乐迎嘉客', '福缘处处同'],
    accentHex: 0xc98a3d,
  },
  {
    id: 'fuman.seal.lotus',
    code: '06',
    name: '漓水青莲印',
    rarity: 1,
    rarityLabel: '珍品',
    motif: 'lotus',
    sealChar: '吉',
    poem: ['漓水漾青莲', '香风过远川', '心随流水静', '好运自年年'],
    accentHex: 0x5fb8a5,
  },
  {
    id: 'fuman.seal.koi',
    code: '07',
    name: '锦鲤跃波印',
    rarity: 1,
    rarityLabel: '珍品',
    motif: 'koi',
    sealChar: '顺',
    poem: ['锦鲤跃清波', '金光逐浪多', '龙门今一跃', '前路尽欢歌'],
    accentHex: 0xe07a3f,
  },
  {
    id: 'fuman.seal.osmanthus',
    code: '08',
    name: '丹桂金秋印',
    rarity: 1,
    rarityLabel: '珍品',
    motif: 'osmanthus',
    sealChar: '祥',
    poem: ['丹桂满城香', '金秋月正长', '蟾宫折桂去', '喜乐伴君旁'],
    accentHex: 0xd9a62e,
  },
  {
    id: 'fuman.seal.pagoda',
    code: '09',
    name: '云天宝顶印',
    rarity: 2,
    rarityLabel: '绝品',
    motif: 'pagoda',
    sealChar: '福',
    poem: ['宝顶倚云天', '飞檐揽翠烟', '登临舒望眼', '福泽满山川'],
    accentHex: 0xc0392b,
  },
  {
    id: 'fuman.seal.star',
    code: '10',
    name: '紫微星晖印',
    rarity: 2,
    rarityLabel: '绝品',
    motif: 'star',
    sealChar: '天',
    poem: ['紫微垂星晖', '夜色映湖辉', '万点银光里', '祥云逐梦飞'],
    accentHex: 0x8e6fc9,
  },
  {
    id: 'fuman.seal.mandala',
    code: '11',
    name: '百福金藻印',
    rarity: 2,
    rarityLabel: '绝品',
    motif: 'mandala',
    sealChar: '盛',
    poem: ['金藻绘千祥', '百福聚华堂', '藻井旋星斗', '盛世乐未央'],
    accentHex: 0xd4af37,
  },
  {
    id: 'fuman.seal.dragon',
    code: '12',
    name: '九霄金龙御印',
    rarity: 3,
    rarityLabel: '传说',
    motif: 'dragon',
    sealChar: '龙',
    poem: ['金龙上九霄', '御气挟云潮', '万灯朝凤舞', '盛世看今朝'],
    accentHex: 0xf2c14e,
  },
]

export const FUMAN_SEAL_BY_ID: Readonly<Record<string, FumanSeal>> = Object.fromEntries(FUMAN_SEALS.map(s => [s.id, s]))

/** 成就 id 汇总（drawSeal / buyFestival 只产出 id，由调用方经 link.achievement 解锁）。 */
export const FUMAN_ACH = {
  album3: 'merryland.fuman.album3',
  album6: 'merryland.fuman.album6',
  album12: 'merryland.fuman.album12',
  epic: 'merryland.fuman.epic',
  legend: 'merryland.fuman.legend',
  festival: 'merryland.fuman.festival',
} as const

export interface FumanMilestones {
  readonly albumCount: number
  /** 集满 3 印：青玉仙鹤灯纹。 */
  readonly cranePattern: boolean
  /** 集满 6 印：金钟齐鸣仪仗（击钟加分）。 */
  readonly grandChime: boolean
  /** 集满 12 印：云天福主 · 万灯朝凤（结算奖券 +1）。 */
  readonly phoenixRain: boolean
}

export function unlockedMilestones(profile: FumanProfile): FumanMilestones {
  const albumCount = albumSize(profile.seals)
  return {
    albumCount,
    cranePattern: albumCount >= 3,
    grandChime: albumCount >= 6,
    phoenixRain: albumCount >= 12,
  }
}

const albumSize = (seals: Readonly<Record<string, number>>): number => {
  let n = 0
  for (const s of FUMAN_SEALS) if ((seals[s.id] ?? 0) > 0) n++
  return n
}

// ---------------------------------------------------------------------------
// 三、持久化成长
// ---------------------------------------------------------------------------

export const FUMAN_STORAGE_KEY = 'mld.fuman.v1'

export interface FumanProfile {
  /** 各印收集次数（id → 次数）。 */
  seals: Record<string, number>
  totalDraws: number
  totalLanterns: number
  /** 专属灯号流水，从 1001 递增。 */
  serial: number
  pityEpic: number
  pityLegend: number
  bestScore: number
  /** 下一趟乘坐已供奉的天灯品阶。 */
  armedTier: LanternTierId
  /** 每日连签赠送的免费鎏金瑞灯券。 */
  freeGildedVouchers: number
  streakDays: number
  lastVisitDay: string | null
  festivalCount: number
}

export function defaultFumanProfile(): FumanProfile {
  return {
    seals: {},
    totalDraws: 0,
    totalLanterns: 0,
    serial: 1001,
    pityEpic: 0,
    pityLegend: 0,
    bestScore: 0,
    armedTier: 'plain',
    freeGildedVouchers: 0,
    streakDays: 0,
    lastVisitDay: null,
    festivalCount: 0,
  }
}

const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v))
const clamp01 = (v: number): number => clamp(v, 0, 1)
const nat = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? Math.floor(v) : 0)
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/

/** 本地时区 YYYY-MM-DD。 */
export function todayKey(date: Date = new Date()): string {
  const y = date.getFullYear()
  const m = `${date.getMonth() + 1}`.padStart(2, '0')
  const d = `${date.getDate()}`.padStart(2, '0')
  return `${y}-${m}-${d}`
}

/** dayKey 的前一天（按 UTC 日界推算，避免本地时区夏令时跳变）。 */
const prevDayKey = (dayKey: string): string => {
  const t = Date.parse(`${dayKey}T00:00:00Z`)
  if (!Number.isFinite(t)) return ''
  return new Date(t - 86400000).toISOString().slice(0, 10)
}

const sanitizeProfile = (raw: unknown): FumanProfile => {
  const base = defaultFumanProfile()
  if (!raw || typeof raw !== 'object') return base
  const o = raw as Record<string, unknown>
  const seals: Record<string, number> = {}
  if (o.seals && typeof o.seals === 'object') {
    for (const [k, v] of Object.entries(o.seals as Record<string, unknown>)) {
      const n = nat(v)
      if (typeof k === 'string' && k && n > 0) seals[k] = n
    }
  }
  const tier = o.armedTier
  return {
    seals,
    totalDraws: nat(o.totalDraws),
    totalLanterns: nat(o.totalLanterns),
    serial: Math.max(1001, nat(o.serial) || 1001),
    pityEpic: nat(o.pityEpic),
    pityLegend: nat(o.pityLegend),
    bestScore: nat(o.bestScore),
    armedTier: tier === 'gilded' || tier === 'dragon' ? tier : 'plain',
    freeGildedVouchers: nat(o.freeGildedVouchers),
    streakDays: nat(o.streakDays),
    lastVisitDay: typeof o.lastVisitDay === 'string' && DAY_RE.test(o.lastVisitDay) ? o.lastVisitDay : null,
    festivalCount: nat(o.festivalCount),
  }
}

export interface FumanStore {
  get(): FumanProfile
  save(profile: FumanProfile): void
}

/** 持久化册：storage 为 null 或读写抛错时只记内存（本次会话有效）。 */
export function createFumanStore(storage: StampStorage | null, key: string = FUMAN_STORAGE_KEY): FumanStore {
  let mem: FumanProfile = defaultFumanProfile()
  if (storage) {
    try {
      const raw = storage.getItem(key)
      if (raw) mem = sanitizeProfile(JSON.parse(raw))
    } catch {
      // 读失败 / 脏数据：从空册开始。
    }
  }
  return {
    get: () => mem,
    save(profile) {
      mem = sanitizeProfile(profile)
      if (!storage) return
      try {
        storage.setItem(key, JSON.stringify(mem))
      } catch {
        // 配额满 / 被禁用：内存里已记上。
      }
    },
  }
}

export interface DailyStreakResult {
  readonly profile: FumanProfile
  readonly isNewDay: boolean
  /** 本次赠出的免费鎏金瑞灯券数（0 或 1）。 */
  readonly streakReward: number
  readonly milestoneText: string | null
}

/** 每日连签：次日 +1，断签归 1；第 1 / 3 / 7 天自动赠免费鎏金瑞灯券。纯函数，不改入参。 */
export function touchDailyStreak(profile: FumanProfile, dayKey: string): DailyStreakResult {
  if (profile.lastVisitDay === dayKey) {
    return { profile, isNewDay: false, streakReward: 0, milestoneText: null }
  }
  const streakDays = profile.lastVisitDay !== null && prevDayKey(dayKey) === profile.lastVisitDay ? profile.streakDays + 1 : 1
  const reward = streakDays === 1 || streakDays === 3 || streakDays === 7 ? 1 : 0
  return {
    profile: {
      ...profile,
      streakDays,
      lastVisitDay: dayKey,
      freeGildedVouchers: profile.freeGildedVouchers + reward,
    },
    isNewDay: true,
    streakReward: reward,
    milestoneText: reward > 0 ? `连续祈福第${streakDays}天 · 获赠鎏金瑞灯券×1` : null,
  }
}

// ---------------------------------------------------------------------------
// 拓印（抽签）
// ---------------------------------------------------------------------------

/** 凡 / 珍 / 绝 / 传基础权重（合计 100）。 */
export const BASE_RARITY_WEIGHTS: readonly [number, number, number, number] = [64, 24, 9, 3]
/** 未收集印的倾向倍率（减少挫败感）。 */
export const UNCOLLECTED_BIAS = 3

export interface DrawSealOptions {
  readonly tier: LanternTierId
  /** 夜场：绝品 / 传说基础权重 ×2。 */
  readonly night: boolean
  /** 乘坐共鸣加成 0..1（绝品 +8、传说 +3 权重）。 */
  readonly comboBonus: number
  readonly rng: () => number
}

export interface DrawSealResult {
  readonly profile: FumanProfile
  readonly seal: FumanSeal
  readonly isNew: boolean
  /** 本次专属灯号（从 1001 递增）。 */
  readonly serial: number
  /** 奖券暴击（传说 1..ticketCritMax；新绝品 1..半额；其余 0），由调用方经 link.grantTickets 入账。 */
  readonly bonusTickets: number
  /** 本次应解锁的成就 id（传说 / 新绝品 / 图鉴里程碑），由调用方经 link.achievement 解锁。 */
  readonly achievements: readonly string[]
}

const pickWeighted = <T>(items: readonly T[], weights: readonly number[], rng: () => number): T => {
  let total = 0
  for (const w of weights) total += w
  let r = clamp01(rng()) * total
  for (let i = 0; i < items.length; i++) {
    r -= weights[i]
    if (r < 0) return items[i]
  }
  return items[items.length - 1]
}

/**
 * 拓一印。rng 调用顺序固定：稀有度 → 印位 → 暴击，同输入同输出。
 * 硬保底：pityLegend + pityStep ≥ 20 必出传说；否则 pityEpic + pityStep ≥ 8 必出绝品及以上。
 */
export function drawSeal(profile: FumanProfile, opts: DrawSealOptions): DrawSealResult {
  const spec = LANTERN_OFFERINGS[opts.tier]
  const comboBonus = clamp01(opts.comboBonus)
  const weights: [number, number, number, number] = [...BASE_RARITY_WEIGHTS]
  for (let r = 1; r < 4; r++) weights[r] *= spec.rareMult
  if (opts.night) {
    weights[2] *= 2
    weights[3] *= 2
  }
  weights[2] += 8 * comboBonus
  weights[3] += 3 * comboBonus
  for (let r = 0; r < spec.guaranteedMinRarity; r++) weights[r] = 0

  let rarity: SealRarity
  if (profile.pityLegend + spec.pityStep >= PITY_LEGEND) rarity = 3
  else if (profile.pityEpic + spec.pityStep >= PITY_EPIC) rarity = 2
  else {
    const pool: SealRarity[] = [0, 1, 2, 3]
    rarity = pickWeighted(pool, weights, opts.rng)
    if (rarity < spec.guaranteedMinRarity) rarity = spec.guaranteedMinRarity
  }

  const candidates = FUMAN_SEALS.filter(s => s.rarity === rarity)
  const bias = candidates.map(s => ((profile.seals[s.id] ?? 0) > 0 ? 1 : UNCOLLECTED_BIAS))
  const seal = pickWeighted(candidates, bias, opts.rng)

  const isNew = (profile.seals[seal.id] ?? 0) === 0
  const oldAlbum = albumSize(profile.seals)
  const seals = { ...profile.seals, [seal.id]: (profile.seals[seal.id] ?? 0) + 1 }
  const newAlbum = albumSize(seals)

  let bonusTickets = 0
  if (rarity === 3) bonusTickets = 1 + Math.floor(clamp01(opts.rng()) * spec.ticketCritMax)
  else if (rarity === 2 && isNew) bonusTickets = 1 + Math.floor(clamp01(opts.rng()) * Math.ceil(spec.ticketCritMax / 2))

  const achievements: string[] = []
  if (rarity === 3) achievements.push(FUMAN_ACH.legend)
  if (rarity === 2 && isNew) achievements.push(FUMAN_ACH.epic)
  if (oldAlbum < 3 && newAlbum >= 3) achievements.push(FUMAN_ACH.album3)
  if (oldAlbum < 6 && newAlbum >= 6) achievements.push(FUMAN_ACH.album6)
  if (oldAlbum < 12 && newAlbum >= 12) achievements.push(FUMAN_ACH.album12)

  const serial = profile.serial
  return {
    profile: {
      ...profile,
      seals,
      totalDraws: profile.totalDraws + 1,
      totalLanterns: profile.totalLanterns + spec.count,
      serial: serial + 1,
      pityEpic: rarity >= 2 ? 0 : profile.pityEpic + spec.pityStep,
      pityLegend: rarity === 3 ? 0 : profile.pityLegend + spec.pityStep,
    },
    seal,
    isNew,
    serial,
    bonusTickets,
    achievements,
  }
}

// ---------------------------------------------------------------------------
// 消费入口（对接共用奖券钱包）
// ---------------------------------------------------------------------------

export interface ArmOfferingResult {
  readonly ok: boolean
  readonly usedVoucher: boolean
  readonly cost: number
  readonly balance: number
  readonly reason?: 'insufficient' | 'already-armed' | 'already-higher'
}

const TIER_RANK: Readonly<Record<LanternTierId, number>> = { plain: 0, gilded: 1, dragon: 2 }

/** 供奉天灯：同档已供奉不重复扣，高档付费后不允许降档白亏；优先抵扣免费鎏金券，否则扣奖券。 */
export function armLanternOffering(store: FumanStore, link: GlolPlayLink, tier: LanternTierId): ArmOfferingResult {
  const profile = store.get()
  const spec = LANTERN_OFFERINGS[tier]
  if (profile.armedTier === tier) {
    return { ok: false, usedVoucher: false, cost: 0, balance: link.balance(), reason: 'already-armed' }
  }
  if (TIER_RANK[tier] < TIER_RANK[profile.armedTier]) {
    return { ok: false, usedVoucher: false, cost: 0, balance: link.balance(), reason: 'already-higher' }
  }
  if (tier === 'gilded' && profile.freeGildedVouchers > 0) {
    store.save({ ...profile, freeGildedVouchers: profile.freeGildedVouchers - 1, armedTier: tier })
    return { ok: true, usedVoucher: true, cost: 0, balance: link.balance() }
  }
  if (spec.cost > 0) {
    const balance = link.spendTickets(spec.cost, `merryland.fuman.lantern.${tier}`)
    if (balance === null) return { ok: false, usedVoucher: false, cost: spec.cost, balance: link.balance(), reason: 'insufficient' }
    store.save({ ...profile, armedTier: tier })
    return { ok: true, usedVoucher: false, cost: spec.cost, balance }
  }
  store.save({ ...profile, armedTier: tier })
  return { ok: true, usedVoucher: false, cost: 0, balance: link.balance() }
}

export interface ResealOptions {
  readonly night: boolean
  readonly rng: () => number
  readonly comboBonus?: number
}

export interface ResealResult {
  readonly ok: boolean
  readonly cost: number
  readonly balance: number
  readonly result?: DrawSealResult
  readonly reason?: 'insufficient'
}

/** 出口印案现场续签：扣 RESEAL_COST 再拓一印（素雅档），免排队。暴击奖券与成就当场入账。 */
export function buyReseal(store: FumanStore, link: GlolPlayLink, opts: ResealOptions): ResealResult {
  const balance = link.spendTickets(RESEAL_COST, 'merryland.fuman.reseal')
  if (balance === null) return { ok: false, cost: RESEAL_COST, balance: link.balance(), reason: 'insufficient' }
  const result = drawSeal(store.get(), { tier: 'plain', night: opts.night, comboBonus: opts.comboBonus ?? 0, rng: opts.rng })
  store.save(result.profile)
  if (result.bonusTickets > 0) link.grantTickets(result.bonusTickets, 'merryland.fuman.crit')
  for (const id of result.achievements) link.achievement(id)
  return { ok: true, cost: RESEAL_COST, balance: link.balance(), result }
}

export interface FestivalResult {
  readonly ok: boolean
  readonly cost: number
  readonly balance: number
  readonly reason?: 'insufficient'
}

/** 万福天灯夜包场盛典：扣 FESTIVAL_COST，festivalCount +1，首次解锁成就。 */
export function buyFestival(store: FumanStore, link: GlolPlayLink): FestivalResult {
  const balance = link.spendTickets(FESTIVAL_COST, 'merryland.fuman.festival')
  if (balance === null) return { ok: false, cost: FESTIVAL_COST, balance: link.balance(), reason: 'insufficient' }
  const profile = store.get()
  store.save({ ...profile, festivalCount: profile.festivalCount + 1 })
  link.achievement(FUMAN_ACH.festival)
  return { ok: true, cost: FESTIVAL_COST, balance }
}

// ---------------------------------------------------------------------------
// 四、乘坐内三幕回合状态机
// ---------------------------------------------------------------------------

/** 整趟导览时长（s）。 */
export const FUMAN_RIDE_S = 36
/** 首层「采福共振」6 拍时刻（s）。 */
export const FUMAN_BEAT_TIMES: readonly number[] = [2.6, 5.2, 7.8, 10.4, 13.0, 15.8]
export const FUMAN_PERFECT_WINDOW = 0.22
export const FUMAN_GOOD_WINDOW = 0.58
/** 二楼「击云钟 · 放天灯」高潮窗（s）。 */
export const FUMAN_BELL_START = 19.5
export const FUMAN_BELL_END = 27.5
/** 到点未按自动优雅替放（绝不冷场）。 */
export const FUMAN_AUTO_LAUNCH_T = 26.8
/** 同阁共鸣破此值触发「金顶瑞光」。 */
export const FUMAN_GOLDEN_QI = 0.8
/** 驭风轻脉冲冷却（s）。 */
export const FUMAN_WIND_PULSE_CD = 0.9

const TIER_SCORE_MULT: Readonly<Record<LanternTierId, number>> = { plain: 1, gilded: 1.2, dragon: 1.5 }

export type FumanPressType = 'perfect' | 'good' | 'miss' | 'bell-launch' | 'wind-pulse' | 'noop'

export interface FumanPressResult {
  readonly kind: FumanPressType
  readonly scoreDelta: number
  readonly combo: number
}

export interface FumanRoundEvents {
  /** 本步错过（超窗未击）的节拍索引。 */
  readonly beatMissed: readonly number[]
  /** 本步触发自动替放。 */
  readonly autoLaunch: boolean
  /** 本步「金顶瑞光」点亮。 */
  readonly goldenAuraTriggered: boolean
  /** 本步整趟结束。 */
  readonly finished: boolean
  /** 本步天灯离手（手动或自动）。 */
  readonly launched: boolean
}

export interface FumanRoundSnapshot {
  readonly score: number
  readonly combo: number
  readonly maxCombo: number
  readonly hits: number
  readonly totalBeats: number
  readonly houseQi: number
  readonly goldenAura: boolean
  readonly bellStruck: boolean
  readonly launched: boolean
  /** 下一未结算节拍距今（s，可为负 = 窗内已过中心）；没有则 Infinity。 */
  readonly nextBeatDt: number
  readonly inBeatWindow: boolean
  readonly inBellWindow: boolean
  readonly windBias: number
  readonly finished: boolean
}

export interface FumanRoundOptions {
  readonly tier: LanternTierId
  /** 同阁 NPC 数 0..19。 */
  readonly npcCount: number
  readonly seed: number
  readonly milestones: FumanMilestones
}

export interface FumanRound {
  step(rideT: number, dt: number, steerX: number): FumanRoundEvents
  press(rideT: number): FumanPressResult
  snapshot(rideT: number): FumanRoundSnapshot
  /** 本趟免费共鸣奖券回馈 0..3（金顶瑞光 +1..+3，万灯朝凤再 +1，封顶 3）。 */
  settleTickets(): number
}

/** 确定性伪随机（mulberry32），便于单测复现。 */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

type BeatState = 'pending' | 'hit' | 'missed'

export function createFumanRound(opts: FumanRoundOptions): FumanRound {
  const rng = mulberry32(opts.seed)
  const npc = clamp(Math.floor(opts.npcCount), 0, 19)
  const mult = TIER_SCORE_MULT[opts.tier]
  const beats: BeatState[] = FUMAN_BEAT_TIMES.map(() => 'pending')

  let score = 0
  let combo = 0
  let maxCombo = 0
  let hits = 0
  let windBias = 0
  let windQi = 0
  let houseQi = 0
  let goldenAura = false
  let auraTickets = 0
  let bellStruck = false
  let launched = false
  let finished = false
  let lastWindPulseT = Number.NEGATIVE_INFINITY

  const bumpCombo = (): void => {
    combo++
    if (combo > maxCombo) maxCombo = combo
  }

  const launch = (manual: boolean): number => {
    launched = true
    if (manual) {
      bellStruck = true
      bumpCombo()
      houseQi = clamp01(houseQi + 0.03)
      const gain = Math.round((200 + combo * 10 + windQi * 80 + (opts.milestones.grandChime ? 60 : 0)) * mult)
      score += gain
      return gain
    }
    const gain = Math.round(80 * mult)
    score += gain
    return gain
  }

  return {
    step(rideT, dt, steerX) {
      const beatMissed: number[] = []
      let autoLaunch = false
      let goldenAuraTriggered = false
      let finishedNow = false
      let launchedNow = false
      if (finished) return { beatMissed, autoLaunch, goldenAuraTriggered, finished: false, launched: false }
      const d = Math.max(0, dt)

      // A/D 驭风：风向平滑趋近输入，灵丝充能并持续给共鸣加分。
      const target = clamp(steerX, -1, 1)
      windBias += (target - windBias) * Math.min(1, d * 3.2)
      if (rideT < FUMAN_BELL_END) {
        windQi = clamp01(windQi + Math.abs(windBias) * d * 0.1)
        score += Math.abs(windBias) * d * 3
      }

      // 同阁 NPC 共鸣随时间平稳叠加。
      houseQi = clamp01(houseQi + d * (0.008 + npc * 0.0035))
      if (!goldenAura && houseQi >= FUMAN_GOLDEN_QI) {
        goldenAura = true
        auraTickets = 1 + Math.floor(clamp01(rng()) * 3)
        goldenAuraTriggered = true
      }

      for (let i = 0; i < beats.length; i++) {
        if (beats[i] === 'pending' && rideT > FUMAN_BEAT_TIMES[i] + FUMAN_GOOD_WINDOW) {
          beats[i] = 'missed'
          combo = 0
          beatMissed.push(i)
        }
      }

      if (!launched && rideT >= FUMAN_AUTO_LAUNCH_T) {
        launch(false)
        autoLaunch = true
        launchedNow = true
      }
      if (rideT >= FUMAN_RIDE_S) {
        finished = true
        finishedNow = true
      }
      return { beatMissed, autoLaunch, goldenAuraTriggered, finished: finishedNow, launched: launchedNow }
    },

    press(rideT) {
      if (finished) return { kind: 'noop', scoreDelta: 0, combo }
      if (!launched && rideT >= FUMAN_BELL_START && rideT <= FUMAN_BELL_END) {
        const gain = launch(true)
        return { kind: 'bell-launch', scoreDelta: gain, combo }
      }
      let best = -1
      let bestDt = Number.POSITIVE_INFINITY
      for (let i = 0; i < beats.length; i++) {
        if (beats[i] !== 'pending') continue
        const dt = Math.abs(rideT - FUMAN_BEAT_TIMES[i])
        if (dt <= FUMAN_GOOD_WINDOW && dt < bestDt) {
          best = i
          bestDt = dt
        }
      }
      if (best >= 0) {
        beats[best] = 'hit'
        hits++
        bumpCombo()
        houseQi = clamp01(houseQi + 0.02)
        const perfect = bestDt <= FUMAN_PERFECT_WINDOW
        const gain = Math.round(((perfect ? 100 : 50) + combo * (perfect ? 8 : 4)) * mult)
        score += gain
        return { kind: perfect ? 'perfect' : 'good', scoreDelta: gain, combo }
      }
      if (rideT < FUMAN_BELL_START - 2.5) {
        if (rideT - lastWindPulseT >= FUMAN_WIND_PULSE_CD) {
          lastWindPulseT = rideT
          const gain = Math.round(8 + windQi * 20)
          score += gain
          return { kind: 'wind-pulse', scoreDelta: gain, combo }
        }
        return { kind: 'noop', scoreDelta: 0, combo }
      }
      combo = 0
      return { kind: 'miss', scoreDelta: 0, combo }
    },

    snapshot(rideT) {
      let nextBeatDt = Number.POSITIVE_INFINITY
      let inBeatWindow = false
      for (let i = 0; i < beats.length; i++) {
        if (beats[i] !== 'pending') continue
        const dt = FUMAN_BEAT_TIMES[i] - rideT
        if (dt + FUMAN_GOOD_WINDOW < 0) continue
        if (dt < nextBeatDt) nextBeatDt = dt
        if (Math.abs(dt) <= FUMAN_GOOD_WINDOW) inBeatWindow = true
      }
      return {
        score: Math.round(score),
        combo,
        maxCombo,
        hits,
        totalBeats: FUMAN_BEAT_TIMES.length,
        houseQi,
        goldenAura,
        bellStruck,
        launched,
        nextBeatDt,
        inBeatWindow,
        inBellWindow: !launched && rideT >= FUMAN_BELL_START && rideT <= FUMAN_BELL_END,
        windBias,
        finished,
      }
    },

    settleTickets() {
      let n = 0
      if (score >= 500) n++
      if (maxCombo >= 4) n++
      n += auraTickets
      if (opts.milestones.phoenixRain && launched) n++
      return clamp(n, 0, 3)
    },
  }
}