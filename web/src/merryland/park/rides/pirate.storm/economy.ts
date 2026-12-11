/**
 * 惊涛骇浪（pirate.storm）商业化与留存纯逻辑（L0 · 零 THREE / DOM，Node 单测）。
 *
 * - 3 档出征（免费水手 / 2 券金翼 / 5 券海神金潮）：真实走 glol-link 钱包扣券与返利，余额不足给差额提示不卡游玩。
 * - 首航金翼体验券：每个玩家默认 1 张，首次选金翼自动免扣，零门槛尝鲜。
 * - 深海秘宝图鉴 6 枚：按评级概率掉落，连续 2 局未出必保底；集齐解锁「怒海龙王」称号 + 15 券大奖。
 * - 船长军衔 / 每日运势签 / 本园荣耀榜（5 位 NPC 传奇船长 + 玩家动态排位）持久化在 mld.pirate.storm.v1，
 *   损坏 JSON / 存储抛错一律兜底默认值，绝不抛异常。
 */
import {createLocalLink, type GlolPlayLink} from '../../play/glol-link.ts'
import type {StampStorage} from '../../play/stamps.ts'

export type StormTierId = 'free' | 'gilded' | 'poseidon'
export type StormGrade = 'C' | 'B' | 'A' | 'S' | 'SS' | 'SSS'
export type FortuneGrade = 'N' | 'R' | 'SR' | 'SSR'
export type RelicRarity = 'R' | 'SR' | 'SSR'

export interface StormTier {
  readonly cost: number
  readonly label: string
  readonly scoreMult: number
  readonly rewardMult: number
  readonly windowBonus: number
  readonly relicDropBonus: number
  readonly aura: 'sea' | 'gold' | 'storm'
}

export const STORM_TIERS: Readonly<Record<StormTierId, StormTier>> = {
  free: {cost: 0, label: '水手航行', scoreMult: 1.0, rewardMult: 1.0, windowBonus: 0, relicDropBonus: 0, aura: 'sea'},
  gilded: {
    cost: 2,
    label: '金翼破浪',
    scoreMult: 1.35,
    rewardMult: 1.6,
    windowBonus: 0.14,
    relicDropBonus: 0.25,
    aura: 'gold',
  },
  poseidon: {
    cost: 5,
    label: '海神金潮',
    scoreMult: 1.75,
    rewardMult: 2.5,
    windowBonus: 0.22,
    relicDropBonus: 0.55,
    aura: 'storm',
  },
}

/** 出口影像珍藏升级价：鎏金珍藏纪念框 + 成就返利。 */
export const PHOTO_UPGRADE_COST = 3

export interface StormRelic {
  readonly id: string
  readonly name: string
  readonly rarity: RelicRarity
}

export const STORM_RELICS: readonly StormRelic[] = [
  {id: 'compass', name: '铜制飓风罗盘', rarity: 'R'},
  {id: 'kraken_tooth', name: '巨妖白骨牙', rarity: 'R'},
  {id: 'amber_lantern', name: '幽灵旗舰琥珀灯', rarity: 'SR'},
  {id: 'emerald_helm', name: '翡翠海神舵轮', rarity: 'SR'},
  {id: 'thunder_trident', name: '裂空雷鸣三叉戟', rarity: 'SSR'},
  {id: 'crown_of_tides', name: '怒海龙王冠冕', rarity: 'SSR'},
]

export interface CaptainRank {
  readonly id: string
  readonly label: string
  readonly minScore: number
  readonly minRuns: number
}

export const CAPTAIN_RANKS: readonly CaptainRank[] = [
  {id: 'deckhand', label: '见习水手', minScore: 0, minRuns: 0},
  {id: 'helmsman', label: '破浪舵手', minScore: 4000, minRuns: 2},
  {id: 'mate', label: '狂涛大副', minScore: 15000, minRuns: 5},
  {id: 'captain', label: '黑潮船长', minScore: 40000, minRuns: 10},
  {id: 'dragonking', label: '怒海龙王', minScore: 100000, minRuns: 20},
]

export const STORM_STORAGE_KEY = 'mld.pirate.storm.v1'

export interface StormFortune {
  readonly day: string
  readonly grade: FortuneGrade
  /** SSR 给本局分数 +15% 彩蛋加成，其余 0。 */
  readonly bonus: number
  readonly text: string
}

export interface BoardEntry {
  readonly name: string
  readonly score: number
  readonly isPlayer: boolean
  readonly rank: number
}

export interface StormState {
  readonly balance: number
  readonly freeTrialLeft: number
  readonly relics: readonly string[]
  readonly runs: number
  readonly bestScore: number
  readonly bestCombo: number
  readonly streak: number
  readonly rank: CaptainRank
  readonly gildedPhoto: boolean
  readonly fortune: StormFortune | null
  readonly board: readonly BoardEntry[]
}

export interface ActivateOk {
  readonly ok: true
  readonly tier: StormTierId
  readonly spent: number
  readonly usedTrial: boolean
  readonly balance: number
  readonly shortfall: 0
}

/** 余额不足：含差额与退回免费体验的提示，绝不卡死正常游玩。 */
export interface InsufficientResult {
  readonly ok: false
  readonly tier: StormTierId
  readonly spent: 0
  readonly usedTrial: false
  readonly balance: number
  readonly shortfall: number
  readonly hint: string
}

export type ActivateResult = ActivateOk | InsufficientResult

/** 结算输入：gameplay 的 StormRunSummary 结构兼容此接口。 */
export interface StormSettleSummary {
  readonly score: number
  readonly maxCombo: number
  readonly grade: StormGrade
  readonly tier: StormTierId
  readonly bossesCleared?: number
  readonly chestsOpened?: number
}

export interface SettlementReceipt {
  readonly ticketsEarned: number
  readonly collectionBonus: number
  readonly balance: number
  readonly streak: number
  readonly newRelic: StormRelic | null
  readonly collectionCompleted: boolean
  readonly newBest: boolean
  readonly bestScore: number
  readonly rank: CaptainRank
  readonly rankUp: boolean
  readonly rankInBoard: number
  readonly beatRival: string | null
  readonly achievements: readonly string[]
}

export interface PhotoResult {
  readonly ok: boolean
  readonly already: boolean
  readonly spent: number
  readonly rebate: number
  readonly balance: number
  readonly shortfall: number
}

export interface StormEconomy {
  state(): StormState
  rollFortune(seed: number, day?: string): StormFortune
  activateTier(tier: StormTierId, useTrial?: boolean): ActivateResult
  settleRun(summary: StormSettleSummary): SettlementReceipt
  unlockGildedPhoto(): PhotoResult
}

/** 决定性 PRNG（mulberry32）：同 seed 可复现，掉落 / 运势不依赖非确定性随机。 */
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

const LEGEND_CAPTAINS: readonly {name: string; score: number}[] = [
  {name: '独眼阿彪', score: 5200},
  {name: '红帆十三娘', score: 9800},
  {name: '黑潮船长', score: 16500},
  {name: '南海浪王', score: 24800},
  {name: '桂江龙爷', score: 36000},
]

const GRADE_TICKETS: Readonly<Record<StormGrade, number>> = {C: 1, B: 2, A: 3, S: 5, SS: 8, SSS: 12}
const GRADE_DROP: Readonly<Record<StormGrade, number>> = {C: 0.16, B: 0.24, A: 0.34, S: 0.48, SS: 0.62, SSS: 0.78}
const GRADE_ORDER: readonly StormGrade[] = ['C', 'B', 'A', 'S', 'SS', 'SSS']
const COLLECTION_BONUS = 15

const FORTUNE_TEXTS: Readonly<Record<FortuneGrade, readonly string[]>> = {
  N: ['风平浪静，海鸥都懒得理你——稳扎稳打也是航海。', '今日宜擦甲板，忌跟浪头较劲。', '罗盘指向食堂：先吃饱再破浪。'],
  R: [
    '东南风起，帆角微扬，今天的手感比昨天咸一点。',
    '浪不大，但每一道都认识你的舵。',
    '海图边缘有鱼群：顺手捞一把再出征。',
  ],
  SR: [
    '潮水替你数连击，浪峰为你让路——大吉航向！',
    '桅顶金光三丈，今日破浪如有神助。',
    '老水手说：这种天色，闭着眼都能满连击。',
  ],
  SSR: [
    '海神亲自掌灯！金潮开路，本局分数 +15%！',
    '怒海龙王托梦：今天的浪，都是你的垫脚石。',
    '千年一遇的金潮天象——全园都会看见你的航迹！',
  ],
}

interface StormSave {
  freeTrialLeft: number
  relics: string[]
  runs: number
  totalScore: number
  bestScore: number
  bestCombo: number
  streak: number
  dryRuns: number
  gildedPhoto: boolean
  fortune: StormFortune | null
}

const defaultSave = (): StormSave => ({
  freeTrialLeft: 1,
  relics: [],
  runs: 0,
  totalScore: 0,
  bestScore: 0,
  bestCombo: 0,
  streak: 0,
  dryRuns: 0,
  gildedPhoto: false,
  fortune: null,
})

const num = (v: unknown, cap = Number.MAX_SAFE_INTEGER): number =>
  typeof v === 'number' && Number.isFinite(v) && v >= 0 ? Math.min(Math.floor(v), cap) : 0

const RELIC_IDS = new Set(STORM_RELICS.map(r => r.id))
const FORTUNE_GRADES: readonly FortuneGrade[] = ['N', 'R', 'SR', 'SSR']

/** 损坏 JSON / 脏字段一律兜底默认值，绝不抛异常。 */
function parseSave(raw: string | null): StormSave {
  const out = defaultSave()
  if (!raw) return out
  let v: unknown
  try {
    v = JSON.parse(raw)
  } catch {
    return out
  }
  if (!v || typeof v !== 'object') return out
  const o = v as Record<string, unknown>
  out.freeTrialLeft = 'freeTrialLeft' in o ? num(o.freeTrialLeft, 1) : 1
  out.relics = Array.isArray(o.relics)
    ? [...new Set(o.relics.filter((x): x is string => typeof x === 'string' && RELIC_IDS.has(x)))]
    : []
  out.runs = num(o.runs)
  out.totalScore = num(o.totalScore)
  out.bestScore = num(o.bestScore)
  out.bestCombo = num(o.bestCombo)
  out.streak = num(o.streak)
  out.dryRuns = num(o.dryRuns, 2)
  out.gildedPhoto = o.gildedPhoto === true
  const f = o.fortune as Record<string, unknown> | null | undefined
  if (f && typeof f === 'object' && typeof f.day === 'string' && FORTUNE_GRADES.includes(f.grade as FortuneGrade)) {
    const grade = f.grade as FortuneGrade
    out.fortune = {
      day: f.day,
      grade,
      bonus: grade === 'SSR' ? 0.15 : 0,
      text: typeof f.text === 'string' ? f.text : FORTUNE_TEXTS[grade][0]!,
    }
  }
  return out
}

function rankOf(save: StormSave): CaptainRank {
  if (save.relics.length >= STORM_RELICS.length) return CAPTAIN_RANKS[CAPTAIN_RANKS.length - 1]!
  let rank = CAPTAIN_RANKS[0]!
  for (const r of CAPTAIN_RANKS) if (save.totalScore >= r.minScore && save.runs >= r.minRuns) rank = r
  return rank
}

function boardOf(bestScore: number): BoardEntry[] {
  const rows = [
    ...LEGEND_CAPTAINS.map(l => ({name: l.name, score: l.score, isPlayer: false})),
    {name: '你', score: bestScore, isPlayer: true},
  ]
  rows.sort((a, b) => b.score - a.score || Number(a.isPlayer) - Number(b.isPlayer))
  return rows.map((r, i) => ({...r, rank: i + 1}))
}

const todayKey = (): string => new Date().toISOString().slice(0, 10)

export function createStormEconomy(link?: GlolPlayLink | null, storage: StampStorage | null = null): StormEconomy {
  const wallet = link ?? createLocalLink(storage)
  const readDisk = (): StormSave | null => {
    try {
      return storage ? parseSave(storage.getItem(STORM_STORAGE_KEY)) : null
    } catch {
      return null
    }
  }
  const save = readDisk() ?? defaultSave()
  const persist = () => {
    if (!storage) return
    try {
      storage.setItem(STORM_STORAGE_KEY, JSON.stringify(save))
    } catch {
      /* 配额满 / 被禁用：内存里已记上 */
    }
  }

  return {
    state() {
      const board = boardOf(save.bestScore)
      return {
        balance: wallet.balance(),
        freeTrialLeft: save.freeTrialLeft,
        relics: save.relics.slice(),
        runs: save.runs,
        bestScore: save.bestScore,
        bestCombo: save.bestCombo,
        streak: save.streak,
        rank: rankOf(save),
        gildedPhoto: save.gildedPhoto,
        fortune: save.fortune,
        board,
      }
    },

    rollFortune(seed: number, day = todayKey()) {
      // 同一天 / 单次出海前只摇一次：未消费的签直接返回，settleRun 后才可再摇。
      if (save.fortune && save.fortune.day === day) return save.fortune
      const rng = mulberry32(seed)
      const r = rng()
      const grade: FortuneGrade = r < 0.45 ? 'N' : r < 0.8 ? 'R' : r < 0.95 ? 'SR' : 'SSR'
      const texts = FORTUNE_TEXTS[grade]
      const fortune: StormFortune = {
        day,
        grade,
        bonus: grade === 'SSR' ? 0.15 : 0,
        text: texts[Math.floor(rng() * texts.length)]!,
      }
      save.fortune = fortune
      persist()
      return fortune
    },

    activateTier(tier: StormTierId, useTrial = true): ActivateResult {
      const cfg = STORM_TIERS[tier]
      if (cfg.cost === 0) {
        return {ok: true, tier, spent: 0, usedTrial: false, balance: wallet.balance(), shortfall: 0}
      }
      if (tier === 'gilded' && useTrial && save.freeTrialLeft > 0) {
        save.freeTrialLeft--
        persist()
        return {ok: true, tier, spent: 0, usedTrial: true, balance: wallet.balance(), shortfall: 0}
      }
      const after = wallet.spendTickets(cfg.cost, `mld.pirate.storm.tier.${tier}`)
      if (after === null) {
        const balance = wallet.balance()
        return {
          ok: false,
          tier,
          spent: 0,
          usedTrial: false,
          balance,
          shortfall: cfg.cost - balance,
          hint: `还差 ${cfg.cost - balance} 张奖券；可退回免费「水手航行」照常出海，或先玩园区小游戏攒券。`,
        }
      }
      return {ok: true, tier, spent: cfg.cost, usedTrial: false, balance: after, shortfall: 0}
    },

    settleRun(summary: StormSettleSummary): SettlementReceipt {
      const tier = STORM_TIERS[summary.tier] ?? STORM_TIERS.free
      const grade = GRADE_ORDER.includes(summary.grade) ? summary.grade : 'C'
      const score = num(summary.score)
      const maxCombo = num(summary.maxCombo)
      const prevBest = save.bestScore
      const prevRank = rankOf(save)

      save.runs++
      save.totalScore += score
      save.bestScore = Math.max(save.bestScore, score)
      save.bestCombo = Math.max(save.bestCombo, maxCombo)
      save.streak = GRADE_ORDER.indexOf(grade) >= GRADE_ORDER.indexOf('A') ? save.streak + 1 : 0
      save.fortune = null

      const streakMult = 1 + Math.min(save.streak, 5) * 0.06
      let ticketsEarned = Math.max(1, Math.round(GRADE_TICKETS[grade] * tier.rewardMult * streakMult))

      const achievements: string[] = []
      const unlock = (id: string) => {
        if (wallet.achievement(id)) achievements.push(id)
      }
      if (save.runs === 1) unlock('merryland.storm.first_voyage')
      if (GRADE_ORDER.indexOf(grade) >= GRADE_ORDER.indexOf('S')) unlock('merryland.storm.storm_s')
      if (grade === 'SSS') unlock('merryland.storm.storm_sss')
      if (maxCombo >= 12) unlock('merryland.storm.combo_12')
      if ((summary.bossesCleared ?? 0) >= 3) unlock('merryland.storm.boss_slayer')

      // 深海秘宝：评级概率 + 档位加成掉落未拥有的；连续 2 局未出必保底出新。
      let newRelic: StormRelic | null = null
      const unowned = STORM_RELICS.filter(r => !save.relics.includes(r.id))
      if (unowned.length > 0) {
        const rng = mulberry32(
          (Math.imul(save.runs, 2654435761) ^ Math.imul(score, 97) ^ Math.imul(maxCombo, 131)) >>> 0,
        )
        const chance = Math.min(0.95, GRADE_DROP[grade] + tier.relicDropBonus)
        if (save.dryRuns >= 2 || rng() < chance) {
          const weight = (r: StormRelic) => (r.rarity === 'R' ? 3 : r.rarity === 'SR' ? 2 : 1)
          const total = unowned.reduce((s, r) => s + weight(r), 0)
          let pick = rng() * total
          let chosen = unowned[unowned.length - 1]!
          for (const r of unowned) {
            pick -= weight(r)
            if (pick < 0) {
              chosen = r
              break
            }
          }
          newRelic = chosen
          save.relics.push(chosen.id)
          save.dryRuns = 0
        } else {
          save.dryRuns++
        }
      }
      const collectionCompleted = newRelic !== null && save.relics.length >= STORM_RELICS.length
      let collectionBonus = 0
      if (collectionCompleted) {
        collectionBonus = COLLECTION_BONUS
        ticketsEarned += COLLECTION_BONUS
        unlock('merryland.storm.relic_master')
      }

      const rank = rankOf(save)
      const rankUp = rank.id !== prevRank.id
      if (rank.id === 'dragonking') unlock('merryland.storm.dragon_king')

      const board = boardOf(save.bestScore)
      const rankInBoard = board.find(b => b.isPlayer)?.rank ?? board.length
      let beatRival: string | null = null
      if (save.bestScore > prevBest) {
        for (const l of LEGEND_CAPTAINS) {
          if (l.score > prevBest && l.score <= save.bestScore) beatRival = l.name
        }
      }

      const balance = wallet.grantTickets(ticketsEarned, 'mld.pirate.storm.settle')
      persist()
      return {
        ticketsEarned,
        collectionBonus,
        balance,
        streak: save.streak,
        newRelic,
        collectionCompleted,
        newBest: score > prevBest,
        bestScore: save.bestScore,
        rank,
        rankUp,
        rankInBoard,
        beatRival,
        achievements,
      }
    },

    unlockGildedPhoto(): PhotoResult {
      if (save.gildedPhoto) {
        return {ok: true, already: true, spent: 0, rebate: 0, balance: wallet.balance(), shortfall: 0}
      }
      const after = wallet.spendTickets(PHOTO_UPGRADE_COST, 'mld.pirate.storm.photo')
      if (after === null) {
        const balance = wallet.balance()
        return {
          ok: false,
          already: false,
          spent: 0,
          rebate: 0,
          balance,
          shortfall: PHOTO_UPGRADE_COST - balance,
        }
      }
      save.gildedPhoto = true
      persist()
      wallet.achievement('merryland.storm.gilded_photo')
      const balance = wallet.grantTickets(1, 'mld.pirate.storm.photo.rebate')
      return {ok: true, already: false, spent: PHOTO_UPGRADE_COST, rebate: 1, balance, shortfall: 0}
    },
  }
}
