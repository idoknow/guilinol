/**
 * 梦幻旅程多档票务与长线收藏档案（L0 · 纯逻辑 · 零 THREE / DOM，Node 单测直跑）。
 *
 * - 票档三档（探险矿车 / 鎏金头等舱 / 皇家龙脉专列）：购票 / 发车前扣币，armedTier 发车时消耗。
 * - 淘金盘三模式（免费 / 秘银金沙盘 / 龙脉原石盘）：龙脉盘 3 次保底出稀有（藏品 / 免费皇家通行证 / 高返币）。
 * - 12 件传世藏品覆盖 5 幕 + 第 6 幕龙脉；4 / 8 / 12 件套装特权；藏宝碎片满 3 自动合成皇家通行证。
 * - 钱全走 GlolPlayLink（服务端权威占位），档案存 'mld.journey.profile.v1'，坏 JSON 兜底默认值。
 */
import type {GlolPlayLink, LinkStorage} from '../../play/glol-link.ts'

export const JOURNEY_PROFILE_KEY = 'mld.journey.profile.v1'

export type RideTierId = 'standard' | 'gilded' | 'royal'
export type Rarity = 'R' | 'SR' | 'SSR' | 'SSS'

export interface RideTier {
  readonly name: string
  readonly cost: number
  /** 探照光束宽度倍率（hunt.ts 判定容差用）。 */
  readonly beamWidth: number
  /** 隐藏金脉显形。 */
  readonly hiddenVeins: boolean
  /** 解锁第 6 幕龙脉（藏品池 actIndex 5）。 */
  readonly unlocksDragonAct: boolean
  readonly minRarity: Rarity
  readonly coinMult: number
  /** 本趟免费冲印黑金典藏明信片。 */
  readonly freeFoilCard: boolean
}

export const RIDE_TIERS: Readonly<Record<RideTierId, RideTier>> = {
  standard: {
    name: '探险矿车',
    cost: 0,
    beamWidth: 1.0,
    hiddenVeins: false,
    unlocksDragonAct: false,
    minRarity: 'R',
    coinMult: 1.0,
    freeFoilCard: false,
  },
  gilded: {
    name: '鎏金头等舱',
    cost: 3,
    beamWidth: 1.65,
    hiddenVeins: true,
    unlocksDragonAct: false,
    minRarity: 'SR',
    coinMult: 2.2,
    freeFoilCard: false,
  },
  royal: {
    name: '皇家龙脉专列',
    cost: 10,
    beamWidth: 2.0,
    hiddenVeins: true,
    unlocksDragonAct: true,
    minRarity: 'SSR',
    coinMult: 3.6,
    freeFoilCard: true,
  },
}

export type PanModeId = 'free' | 'silver' | 'dragon'

export interface PanMode {
  readonly name: string
  readonly cost: number
  readonly desc: string
  /** 盲盒概率公示文本（与 panOnce 分支严格一致，接真实充值前合规必备）。 */
  readonly odds: string
}

export const PAN_MODES: Readonly<Record<PanModeId, PanMode>> = {
  free: {
    name: '免费淘金盘',
    cost: 0,
    desc: '排队解闷，细沙小尘',
    odds: '概率公示：55% 细沙 · 35% 金沙(+1币) · 10% 狗头金(+3币)；新手第 5 盘必出狗头金(+4币)',
  },
  silver: {
    name: '秘银金沙盘',
    cost: 2,
    desc: '金沙更足，偶出藏品',
    odds: '概率公示：25% 细沙(+1币) · 35% 金沙(+2币) · 25% 狗头金(+5币) · 15% 传世藏品(集齐折+8币)',
  },
  dragon: {
    name: '龙脉原石盘',
    cost: 5,
    desc: '3 次保底：藏品 / 皇家通行证 / 高返币',
    odds: '概率公示：18% 含沙(+2) · 27% 金沙(+3) · 27% 狗头金(+6) · 16% 藏宝碎片 · 12% SR+藏品；第 3 盘保底(40% 藏品 / 30% 皇家通票 / 30% +12币)',
  },
}

export type RelicIconKey =
  | 'crystal'
  | 'lamp'
  | 'stalag'
  | 'scale'
  | 'star'
  | 'gate'
  | 'ember'
  | 'gear'
  | 'chalice'
  | 'coin'
  | 'crown'
  | 'dragon'

export interface Relic {
  readonly id: string
  readonly name: string
  /** 0..5；5 = 第 6 幕龙脉（仅觉醒 / 皇家可抽）。 */
  readonly actIndex: number
  readonly rarity: Rarity
  /** 短句 ≤ 18 字。 */
  readonly lore: string
  readonly iconKey: RelicIconKey
  readonly color: number
}

export const RELICS: readonly Relic[] = [
  {
    id: 'r01',
    name: '萤晶簇',
    actIndex: 0,
    rarity: 'R',
    lore: '矿洞深处第一簇荧光',
    iconKey: 'crystal',
    color: 0x00d2d3,
  },
  {
    id: 'r02',
    name: '矿工的头灯',
    actIndex: 0,
    rarity: 'SR',
    lore: '老矿工留下的暖光',
    iconKey: 'lamp',
    color: 0xffe2a8,
  },
  {id: 'r03', name: '峡谷石笋', actIndex: 1, rarity: 'R', lore: '峡谷亿年长一寸', iconKey: 'stalag', color: 0xff6b35},
  {id: 'r04', name: '龙鳞壁饰', actIndex: 1, rarity: 'SR', lore: '壁上鳞影是谁刻的', iconKey: 'scale', color: 0x8f9cff},
  {id: 'r05', name: '漩涡星屑', actIndex: 2, rarity: 'R', lore: '星河漩涡溅出的光', iconKey: 'star', color: 0x8f9cff},
  {id: 'r06', name: '星门罗盘', actIndex: 2, rarity: 'SSR', lore: '指向下一道星门', iconKey: 'gate', color: 0x6ee7ff},
  {id: 'r07', name: '蒸汽余烬', actIndex: 3, rarity: 'SR', lore: '火车头喘出的火星', iconKey: 'ember', color: 0xff6b35},
  {id: 'r08', name: '黄铜汽阀', actIndex: 3, rarity: 'SSR', lore: '拧开它蒸汽会唱歌', iconKey: 'gear', color: 0xffe2a8},
  {
    id: 'r09',
    name: '鎏金圣盏',
    actIndex: 4,
    rarity: 'SR',
    lore: '归途举起的那一盏',
    iconKey: 'chalice',
    color: 0xffb84d,
  },
  {id: 'r10', name: '传世金币', actIndex: 4, rarity: 'SSS', lore: '黄金归途的压箱底', iconKey: 'coin', color: 0xffd700},
  {
    id: 'r11',
    name: '龙脉王冠',
    actIndex: 5,
    rarity: 'SSR',
    lore: '龙脉只认戴冠的人',
    iconKey: 'crown',
    color: 0xff5d8f,
  },
  {id: 'r12', name: '觉醒龙髓', actIndex: 5, rarity: 'SSS', lore: '第六幕的心跳', iconKey: 'dragon', color: 0xff3b3b},
]

export const PERK_THRESHOLDS = [4, 8, 12] as const

export const ACH_GOLD_RUSH = 'merryland.journey.goldrush'
export const ACH_DRAGON = 'merryland.journey.dragon'
export const ACH_RELIC_ALL = 'merryland.journey.relics12'

/** 每日探险体验金。 */
export const DAILY_AMOUNT = 6
/** 黑金典藏明信片冲印费。 */
export const FOIL_COST = 2
/** 藏宝碎片合成通行证所需张数。 */
export const SHARDS_PER_PASS = 3
/** 龙脉盘保底次数（第 3 次必出稀有）。 */
export const DRAGON_PITY_MAX = 2

const RARITY_RANK: Readonly<Record<Rarity, number>> = {R: 0, SR: 1, SSR: 2, SSS: 3}
const RELIC_IDS = new Set(RELICS.map(r => r.id))
const TIERS: readonly RideTierId[] = ['standard', 'gilded', 'royal']

export interface JourneyProfile {
  rides: number
  /** 连续游玩热度 0..5，每趟 +1。 */
  streak: number
  selectedTier: RideTierId
  /** 已购待发车的票档。 */
  armedTier: RideTierId | null
  freeRoyalPasses: number
  /** 龙脉淘金保底计数 0..2。 */
  dragonPity: number
  /** 藏宝碎片 0..3，满 3 自动合成通行证。 */
  mapShards: number
  relics: string[]
  bestScore: number
  /** 当前 / 历史是否已解锁典藏冲印。 */
  foilUnlocked: boolean
  /** YYYY-MM-DD，每日体验金防刷。 */
  dailyClaimDate: string
}

const DEFAULT_PROFILE: JourneyProfile = {
  rides: 0,
  streak: 0,
  selectedTier: 'standard',
  armedTier: null,
  freeRoyalPasses: 0,
  dragonPity: 0,
  mapShards: 0,
  relics: [],
  bestScore: 0,
  foilUnlocked: false,
  dailyClaimDate: '',
}

const clampInt = (v: unknown, lo: number, hi: number): number =>
  typeof v === 'number' && Number.isFinite(v) ? Math.max(lo, Math.min(hi, Math.floor(v))) : lo
const isTier = (v: unknown): v is RideTierId => typeof v === 'string' && (TIERS as readonly string[]).includes(v)

/** 坏数据兜底：逐字段校验夹取，未知藏品 id 丢弃，碎片满 3 直接合成。 */
function sanitize(raw: unknown): JourneyProfile {
  if (!raw || typeof raw !== 'object') return {...DEFAULT_PROFILE, relics: []}
  const o = raw as Record<string, unknown>
  const p: JourneyProfile = {
    rides: clampInt(o.rides, 0, Number.MAX_SAFE_INTEGER),
    streak: clampInt(o.streak, 0, 5),
    selectedTier: isTier(o.selectedTier) ? o.selectedTier : 'standard',
    armedTier: isTier(o.armedTier) ? o.armedTier : null,
    freeRoyalPasses: clampInt(o.freeRoyalPasses, 0, 999),
    dragonPity: clampInt(o.dragonPity, 0, DRAGON_PITY_MAX),
    mapShards: clampInt(o.mapShards, 0, SHARDS_PER_PASS),
    relics: Array.isArray(o.relics)
      ? [...new Set(o.relics.filter((x): x is string => typeof x === 'string' && RELIC_IDS.has(x)))]
      : [],
    bestScore: clampInt(o.bestScore, 0, Number.MAX_SAFE_INTEGER),
    foilUnlocked: o.foilUnlocked === true,
    dailyClaimDate:
      typeof o.dailyClaimDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(o.dailyClaimDate) ? o.dailyClaimDate : '',
  }
  if (p.mapShards >= SHARDS_PER_PASS) {
    p.mapShards = 0
    p.freeRoyalPasses += 1
  }
  return p
}

function loadProfile(storage: LinkStorage | null): JourneyProfile {
  try {
    const raw = storage ? storage.getItem(JOURNEY_PROFILE_KEY) : null
    return sanitize(raw ? JSON.parse(raw) : null)
  } catch {
    return {...DEFAULT_PROFILE, relics: []}
  }
}

export interface Perks {
  /** 4 件套装：每趟结算额外 +2 币。 */
  bonusCoins: number
  /** 8 件套装：过载充能 ×1.5。 */
  chargeMult: number
  /** 12 件套装：皇家龙气特效免费 + 皇家票 5 折。 */
  royalAuraFree: boolean
  unlockedCount: number
  totalCount: number
}

export interface DailyResult {
  ok: boolean
  amount: number
  balance: number
}

export interface TicketResult {
  ok: boolean
  usedPass: boolean
  cost: number
  balance: number
  reason?: 'insufficient' | 'already_armed'
}

export type PanRewardTier = 'sand' | 'dust' | 'nugget' | 'relic'

export interface PanResult {
  ok: boolean
  cost: number
  rewardCoins: number
  rewardTier: PanRewardTier
  gainedPass: boolean
  gainedShard: boolean
  relicId: string | null
  message: string
  balance: number
  /** 距龙脉保底还差几盘（0 = 下一盘必出）。 */
  pityLeft: number
}

export interface RideSettleInput {
  tier: RideTierId
  score: number
  maxCombo: number
  stampHits: number
  stampTotal: number
  targetsHit: number
  dragonAwakened: boolean
  seed: number
}

export interface RideSettlement {
  coins: number
  balance: number
  relicId: string | null
  isNewRelic: boolean
  streak: number
  rides: number
  bestScore: number
  achievements: string[]
  /** 本趟皇家免费冲印资格。 */
  foilFree: boolean
}

export interface FoilResult {
  ok: boolean
  cost: number
  balance: number
}

/** 小 PRNG（mulberry32，同 stamp.ts，免交叉依赖）。 */
function rng(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const localDate = (): string => {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

export function createJourneyEconomy(
  link: GlolPlayLink,
  storage: LinkStorage | null,
  nowDate: () => string = localDate,
) {
  const p = loadProfile(storage)
  /** 皇家本趟免费冲印资格（内存态，冲印后清）。 */
  let foilFreePending = false

  const save = () => {
    if (!storage) return
    try {
      storage.setItem(JOURNEY_PROFILE_KEY, JSON.stringify(p))
    } catch {
      /* 存不下只记内存 */
    }
  }

  const perks = (): Perks => {
    const n = p.relics.length
    return {
      bonusCoins: n >= PERK_THRESHOLDS[0] ? 2 : 0,
      chargeMult: n >= PERK_THRESHOLDS[1] ? 1.5 : 1,
      royalAuraFree: n >= PERK_THRESHOLDS[2],
      unlockedCount: n,
      totalCount: RELICS.length,
    }
  }

  /** 抽一件藏品：优先未拥有；dragonAct = 是否放开第 6 幕池。池里全有了就重复抽（折算币）。 */
  const drawRelic = (minRarity: Rarity, dragonAct: boolean, r: () => number): Relic | null => {
    const pool = RELICS.filter(x => RARITY_RANK[x.rarity] >= RARITY_RANK[minRarity] && (x.actIndex < 5 || dragonAct))
    if (!pool.length) return null
    const fresh = pool.filter(x => !p.relics.includes(x.id))
    const from = fresh.length ? fresh : pool
    return from[Math.floor(r() * from.length)] ?? null
  }

  const addShard = (): {gainedPass: boolean} => {
    p.mapShards += 1
    if (p.mapShards >= SHARDS_PER_PASS) {
      p.mapShards = 0
      p.freeRoyalPasses += 1
      return {gainedPass: true}
    }
    return {gainedPass: false}
  }

  const pityLeft = () => DRAGON_PITY_MAX - p.dragonPity

  return {
    profile: (): JourneyProfile => ({...p, relics: [...p.relics]}),
    balance: () => link.balance(),
    perks,

    canClaimDaily: () => p.dailyClaimDate !== nowDate(),
    claimDaily(): DailyResult {
      if (p.dailyClaimDate === nowDate()) return {ok: false, amount: 0, balance: link.balance()}
      p.dailyClaimDate = nowDate()
      const balance = link.grantTickets(DAILY_AMOUNT, 'merryland:journey.daily')
      save()
      return {ok: true, amount: DAILY_AMOUNT, balance}
    },

    buyTicket(tier: RideTierId): TicketResult {
      if (p.armedTier !== null)
        return {ok: false, usedPass: false, cost: 0, balance: link.balance(), reason: 'already_armed'}
      const def = RIDE_TIERS[tier]
      // 皇家票优先消免费通行证；12 件集齐大亨享 5 折
      const usePass = tier === 'royal' && p.freeRoyalPasses > 0
      const cost = usePass
        ? 0
        : tier === 'royal' && p.relics.length >= PERK_THRESHOLDS[2]
          ? Math.ceil(def.cost / 2)
          : def.cost
      if (cost > 0 && link.spendTickets(cost, `merryland:journey.ticket.${tier}`) === null)
        return {ok: false, usedPass: false, cost, balance: link.balance(), reason: 'insufficient'}
      if (usePass) p.freeRoyalPasses -= 1
      p.selectedTier = tier
      p.armedTier = tier
      save()
      return {ok: true, usedPass: usePass, cost, balance: link.balance()}
    },

    consumeArmedTier(): RideTierId {
      const t = p.armedTier ?? 'standard'
      p.armedTier = null
      save()
      return t
    },

    panOnce(mode: PanModeId, seed: number, legacyFreeCount: number): PanResult {
      const r = rng(seed)
      const base = {ok: true, gainedPass: false, gainedShard: false, relicId: null as string | null}
      const finish = (
        cost: number,
        rewardCoins: number,
        rewardTier: PanRewardTier,
        message: string,
        extra?: Partial<PanResult>,
      ): PanResult => {
        const balance = rewardCoins > 0 ? link.grantTickets(rewardCoins, `merryland:journey.pan.${mode}`) : link.balance()
        if (rewardTier === 'nugget') link.achievement(ACH_GOLD_RUSH)
        save()
        return {...base, cost, rewardCoins, rewardTier, message, balance, pityLeft: pityLeft(), ...extra}
      }

      // 兼容 V1 前 5 盘免费：第 5 盘必出狗头金 + 4 币启动金
      if (legacyFreeCount === 5) return finish(0, 4, 'nugget', '新手五盘 · 狗头金！+4 启动金')

      const cost = PAN_MODES[mode].cost
      if (cost > 0 && link.spendTickets(cost, `merryland:journey.pan.${mode}`) === null)
        return {
          ...base,
          ok: false,
          cost: 0,
          rewardCoins: 0,
          rewardTier: 'sand',
          message: '奖券不足',
          balance: link.balance(),
          pityLeft: pityLeft(),
        }

      const roll = r()
      if (mode === 'free') {
        if (roll < 0.55) return finish(cost, 0, 'sand', '一捧细沙，下次再来')
        if (roll < 0.9) return finish(cost, 1, 'dust', '金沙一撮 +1 币')
        return finish(cost, 3, 'nugget', '狗头金！+3 币')
      }
      if (mode === 'silver') {
        if (roll < 0.25) return finish(cost, 1, 'sand', '秘银细沙 +1 币')
        if (roll < 0.6) return finish(cost, 2, 'dust', '金沙成色不错 +2 币')
        if (roll < 0.85) return finish(cost, 5, 'nugget', '狗头金！+5 币')
        const relic = drawRelic('R', false, r)
        if (relic && !p.relics.includes(relic.id)) {
          p.relics.push(relic.id)
          if (p.relics.length === RELICS.length) link.achievement(ACH_RELIC_ALL)
          return finish(cost, 0, 'relic', `淘出传世藏品 · ${relic.name}`, {relicId: relic.id})
        }
        return finish(cost, 8, 'nugget', '藏品已集齐，折算 +8 币')
      }
      // 龙脉原石盘：保底 3 次必出稀有
      if (p.dragonPity >= DRAGON_PITY_MAX) {
        p.dragonPity = 0
        const g = r()
        if (g < 0.4) {
          const relic = drawRelic('SR', false, r)
          if (relic && !p.relics.includes(relic.id)) {
            p.relics.push(relic.id)
            if (p.relics.length === RELICS.length) link.achievement(ACH_RELIC_ALL)
            return finish(cost, 0, 'relic', `保底显灵 · ${relic.name}`, {relicId: relic.id})
          }
          return finish(cost, 12, 'nugget', '保底显灵 · 藏品折币 +12')
        }
        if (g < 0.7) {
          p.freeRoyalPasses += 1
          return finish(cost, 0, 'nugget', '保底显灵 · 皇家专列通行证！', {gainedPass: true})
        }
        return finish(cost, 12, 'nugget', '保底显灵 · 龙脉大返币 +12')
      }
      if (roll < 0.18) {
        p.dragonPity += 1
        return finish(cost, 2, 'sand', '原石含沙 +2 币')
      }
      if (roll < 0.45) {
        p.dragonPity += 1
        return finish(cost, 3, 'dust', '龙脉金沙 +3 币')
      }
      if (roll < 0.72) {
        p.dragonPity += 1
        return finish(cost, 6, 'nugget', '狗头金！+6 币')
      }
      if (roll < 0.88) {
        p.dragonPity += 1
        const {gainedPass} = addShard()
        return finish(cost, 1, 'dust', gainedPass ? '碎片集齐 · 合成皇家通行证！' : '挖到藏宝碎片！', {
          gainedShard: true,
          gainedPass,
        })
      }
      p.dragonPity = 0
      const relic = drawRelic('SR', false, r)
      if (relic && !p.relics.includes(relic.id)) {
        p.relics.push(relic.id)
        if (p.relics.length === RELICS.length) link.achievement(ACH_RELIC_ALL)
        return finish(cost, 0, 'relic', `龙脉出宝 · ${relic.name}`, {relicId: relic.id})
      }
      return finish(cost, 12, 'nugget', '龙脉出宝 · 藏品折币 +12')
    },

    settleRide(input: RideSettleInput): RideSettlement {
      const def = RIDE_TIERS[input.tier]
      const pk = perks()
      const base = input.score / 100 + input.stampHits * 2 + input.targetsHit + (input.dragonAwakened ? 6 : 0)
      let coins = Math.max(1, Math.round(base * def.coinMult)) + pk.bonusCoins
      const r = rng(input.seed)
      const dragonAct = def.unlocksDragonAct || input.dragonAwakened
      const relic = drawRelic(def.minRarity, dragonAct, r)
      let relicId: string | null = null
      let isNewRelic = false
      if (relic) {
        relicId = relic.id
        isNewRelic = !p.relics.includes(relic.id)
        if (isNewRelic) p.relics.push(relic.id)
        else coins += 2
      }
      p.rides += 1
      p.streak = Math.min(5, p.streak + 1)
      p.bestScore = Math.max(p.bestScore, input.score)
      if (def.freeFoilCard) {
        p.foilUnlocked = true
        foilFreePending = true
      }
      const balance = link.grantTickets(coins, 'merryland:journey.ride')
      const achievements: string[] = []
      if (input.dragonAwakened && link.achievement(ACH_DRAGON)) achievements.push(ACH_DRAGON)
      if (p.relics.length === RELICS.length && link.achievement(ACH_RELIC_ALL)) achievements.push(ACH_RELIC_ALL)
      if (coins >= 25 && link.achievement(ACH_GOLD_RUSH)) achievements.push(ACH_GOLD_RUSH)
      save()
      return {
        coins,
        balance,
        relicId,
        isNewRelic,
        streak: p.streak,
        rides: p.rides,
        bestScore: p.bestScore,
        achievements,
        foilFree: def.freeFoilCard,
      }
    },

    buyFoilPrint(): FoilResult {
      if (foilFreePending) {
        foilFreePending = false
        p.foilUnlocked = true
        save()
        return {ok: true, cost: 0, balance: link.balance()}
      }
      const after = link.spendTickets(FOIL_COST, 'merryland:journey.foil')
      if (after === null) return {ok: false, cost: FOIL_COST, balance: link.balance()}
      p.foilUnlocked = true
      save()
      return {ok: true, cost: FOIL_COST, balance: after}
    },
  }
}

export type JourneyEconomy = ReturnType<typeof createJourneyEconomy>
