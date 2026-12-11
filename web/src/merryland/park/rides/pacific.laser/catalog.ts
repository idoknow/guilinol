/**
 * 镭射战船 `pacific.laser` 商业化成长纯逻辑（L0 · 零 THREE / DOM，Node 单测）。
 *
 * - 钱包一律走 GlolPlayLink（契约见 play/glol-link.ts：不足 → null 不扣）；本文件只拥有玩家档案
 *   （涂装直购与盲盒保底、赏金倍投等战备预设、军衔勋章、海战战报），持久化在 storage[PROFILE_KEY]。
 * - storage 为 null 或读写抛错只记内存；坏数据逐字段兜底成默认档案，绝不抛。
 * - 每日免费 +3 券解决 0 券冷启动；盲盒 8 抽保底传说「皇家海王鎏金号」；重复涂装返券升星（传说返 2）。
 */
import type { GlolPlayLink, LinkStorage } from '../../play/glol-link.ts'

export type SkinId = 'totem' | 'jade' | 'abyss' | 'magma' | 'sovereign'
export type SkinRarity = 'classic' | 'rare' | 'epic' | 'legend'

export interface SkinPalette {
  readonly hull: number
  readonly trim: number
  readonly deck: number
  readonly glow: number
  readonly beam: number
  readonly trail: number
}

export interface SkinMeta {
  readonly id: SkinId
  readonly name: string
  readonly seal: string
  readonly rarity: SkinRarity
  readonly rarityLabel: string
  /** 直购永久解锁价（张）；0 为出厂自带。 */
  readonly cost: number
  /** 盲盒权重（totem 出厂自带，不参与抽取）。 */
  readonly weight: number
  readonly tagline: string
  readonly palette: SkinPalette
}

export const SKINS: readonly SkinMeta[] = [
  {
    id: 'totem',
    name: '图腾黄金号',
    seal: '黄',
    rarity: 'classic',
    rarityLabel: '经典',
    cost: 0,
    weight: 0,
    tagline: '南太平洋原厂黄铜战艇',
    palette: { hull: 0xc9a227, trim: 0x2b2620, deck: 0x8c6b3f, glow: 0xffd35c, beam: 0xffc24a, trail: 0xffe9a8 },
  },
  {
    id: 'jade',
    name: '碧玉海神号',
    seal: '玉',
    rarity: 'rare',
    rarityLabel: '精良',
    cost: 6,
    weight: 34,
    tagline: '翠玉琉璃装甲 · 碧青离子束',
    palette: { hull: 0x1f8a70, trim: 0x0e3b33, deck: 0x2fbf9b, glow: 0x7cf5d5, beam: 0x35e0c8, trail: 0xa8fff0 },
  },
  {
    id: 'abyss',
    name: '深海曜蓝号',
    seal: '澜',
    rarity: 'rare',
    rarityLabel: '精良',
    cost: 8,
    weight: 34,
    tagline: '珐琅深海铁甲 · 冰蓝电弧束',
    palette: { hull: 0x1b3a6b, trim: 0x0b1b33, deck: 0x2e5c9a, glow: 0x6fb6ff, beam: 0x8fd8ff, trail: 0xcfebff },
  },
  {
    id: 'magma',
    name: '火山赤炎号',
    seal: '焰',
    rarity: 'epic',
    rarityLabel: '史诗',
    cost: 16,
    weight: 22,
    tagline: '黑曜熔岩雕甲 · 炽橙高能束',
    palette: { hull: 0x2a1a18, trim: 0x120b0a, deck: 0x4a2320, glow: 0xff6a2a, beam: 0xff8a3d, trail: 0xffc58a },
  },
  {
    id: 'sovereign',
    name: '皇家海王鎏金号',
    seal: '王',
    rarity: 'legend',
    rarityLabel: '传说',
    cost: 36,
    weight: 10,
    tagline: '纯金旗舰雕甲 · 太阳神金光束与王冠顶徽',
    palette: { hull: 0xe8c15a, trim: 0x6b4e12, deck: 0xfff0c0, glow: 0xffe27a, beam: 0xffd84d, trail: 0xfff6d0 },
  },
]

export type LoadoutKey = 'bountyBet' | 'startOverdrive' | 'startTriple'

export interface LoadoutMeta {
  readonly key: LoadoutKey
  readonly name: string
  readonly seal: string
  readonly cost: number
  readonly brief: string
}

export const LOADOUTS: readonly LoadoutMeta[] = [
  { key: 'bountyBet', name: '赏金令', seal: '令', cost: 3, brief: '进前三 +7 券 · 拿第一 +12 券' },
  { key: 'startOverdrive', name: '开局满超载', seal: '核', cost: 2, brief: '出港时超载能量直接满，开局就能放大招' },
  { key: 'startTriple', name: '三连发', seal: '叉', cost: 2, brief: '前 12 秒每一炮打出三束' },
]

export interface RankTier {
  readonly level: number
  readonly name: string
  readonly minScore: number
  readonly seal: string
}

export const RANKS: readonly RankTier[] = [
  { level: 1, name: '实习水手', minScore: 0, seal: '习' },
  { level: 2, name: '破浪炮手', minScore: 600, seal: '炮' },
  { level: 3, name: '甲板大副', minScore: 1800, seal: '副' },
  { level: 4, name: '铁甲舰长', minScore: 3800, seal: '舰' },
  { level: 5, name: '巡洋统领', minScore: 7000, seal: '统' },
  { level: 6, name: '火山猎手', minScore: 12000, seal: '猎' },
  { level: 7, name: '南洋提督', minScore: 20000, seal: '督' },
  { level: 8, name: '传奇海王', minScore: 32000, seal: '王' },
]

export type MedalId = 'captain' | 'combo5' | 'volcano' | 'overdrive' | 'sovereign'

export interface MedalMeta {
  readonly id: MedalId
  readonly achId: string
  readonly name: string
  readonly seal: string
  readonly desc: string
}

export const MEDALS: readonly MedalMeta[] = [
  { id: 'captain', achId: 'merryland.laser.captain', name: '舰长', seal: '舰', desc: '夺下一场对战第一名' },
  { id: 'combo5', achId: 'merryland.laser.combo5', name: '五连炮手', seal: '连', desc: '单局打出 5 连击' },
  { id: 'volcano', achId: 'merryland.laser.volcano', name: '火山猎手', seal: '焰', desc: '单局引爆 3 座火山靶' },
  { id: 'overdrive', achId: 'merryland.laser.overdrive', name: '太阳神怒', seal: '日', desc: '单局超载大招命中 5 发' },
  { id: 'sovereign', achId: 'merryland.laser.sovereign', name: '海王旗舰', seal: '王', desc: '拥有皇家海王鎏金号' },
]

/** 商业常量（单位：奖券张）。 */
export const CHEST_COST = 3
export const CHEST_PITY = 8
export const DUP_REFUND = 1
export const LEGEND_DUP_REFUND = 2
export const DAILY_BONUS = 3
export const PROFILE_KEY = 'mld.laser.profile.v1'

export type Grade = 'S+' | 'S' | 'A' | 'B'

export const GRADE_MOTTO: Record<Grade, string> = {
  'S+': '一炮定南洋，海王亦让旗',
  S: '铁甲破浪，满港皆惊',
  A: '炮火渐熟，来日夺旗',
  B: '初下南洋，磨炮再战',
}

export interface LaserMemento {
  readonly code: string
  readonly dateStr: string
  readonly skinId: SkinId
  readonly skinName: string
  readonly rankName: string
  readonly grade: Grade
  /** 本场名次（1 为夺冠）。 */
  readonly rank: number
  readonly hits: number
  readonly score: number
  readonly maxCombo: number
  readonly overdriveHits: number
  readonly volcanoKills: number
  readonly beatPct: number
  readonly reward: number
  readonly bountyWon: number
  readonly winStreak: number
  readonly newMedals: readonly MedalId[]
  readonly motto: string
}

export interface LaserProfile {
  readonly equippedSkin: SkinId
  readonly ownedSkins: readonly SkinId[]
  readonly skinStars: Readonly<Record<SkinId, number>>
  readonly armed: Readonly<Record<LoadoutKey, boolean>>
  readonly pity: number
  readonly draws: number
  readonly totalBattles: number
  readonly wins: number
  readonly winStreak: number
  readonly bestWinStreak: number
  readonly careerScore: number
  readonly bestScore: number
  readonly bestHits: number
  readonly bestCombo: number
  readonly totalVolcanoKills: number
  readonly medals: readonly MedalId[]
  readonly dailyBonusDay: string | null
  readonly lastMemento: LaserMemento | null
  /** 最近 8 条战报（新在前）。 */
  readonly history: readonly LaserMemento[]
}

export interface SettlementInput {
  readonly hits: number
  readonly score: number
  readonly rank: number
  readonly captain: boolean
  readonly grade: Grade
  readonly maxCombo: number
  readonly overdriveHits: number
  readonly volcanoKills: number
  /** 场上捡到的赏金箱数。 */
  readonly bounties: number
  readonly beatPct: number
  readonly bountyBet: boolean
}

const SKIN_IDS: readonly SkinId[] = SKINS.map(s => s.id)
const LOADOUT_KEYS: readonly LoadoutKey[] = LOADOUTS.map(l => l.key)
const MEDAL_IDS: readonly MedalId[] = MEDALS.map(m => m.id)
const GRADES: readonly Grade[] = ['S+', 'S', 'A', 'B']
const SKIN_MAP = new Map<SkinId, SkinMeta>(SKINS.map(s => [s.id, s]))
const LOADOUT_MAP = new Map<LoadoutKey, LoadoutMeta>(LOADOUTS.map(l => [l.key, l]))
const MEDAL_MAP = new Map<MedalId, MedalMeta>(MEDALS.map(m => [m.id, m]))
/** 盲盒池：4 款非出厂涂装（权重 34/34/22/10）。 */
const CHEST_POOL = SKINS.filter(s => s.weight > 0)
const HISTORY_MAX = 8

const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0)
const nat = (v: unknown): number => Math.max(0, Math.floor(num(v)))
const clamp01 = (v: number): number => Math.min(1, Math.max(0, v))

export function skinById(id: SkinId): SkinMeta {
  return SKIN_MAP.get(id) ?? SKIN_MAP.get('totem')!
}

export function rankOfScore(score: number): RankTier {
  const s = nat(score)
  for (let i = RANKS.length - 1; i >= 0; i--) if (s >= RANKS[i]!.minScore) return RANKS[i]!
  return RANKS[0]!
}

export function nextRankOfScore(score: number): RankTier | null {
  const s = nat(score)
  return RANKS.find(r => r.minScore > s) ?? null
}

export function defaultProfile(): LaserProfile {
  return {
    equippedSkin: 'totem',
    ownedSkins: ['totem'],
    skinStars: { totem: 0, jade: 0, abyss: 0, magma: 0, sovereign: 0 },
    armed: { bountyBet: false, startOverdrive: false, startTriple: false },
    pity: 0,
    draws: 0,
    totalBattles: 0,
    wins: 0,
    winStreak: 0,
    bestWinStreak: 0,
    careerScore: 0,
    bestScore: 0,
    bestHits: 0,
    bestCombo: 0,
    totalVolcanoKills: 0,
    medals: [],
    dailyBonusDay: null,
    lastMemento: null,
    history: [],
  }
}

const isSkin = (v: unknown): v is SkinId => SKIN_IDS.includes(v as SkinId)
const isGrade = (v: unknown): v is Grade => GRADES.includes(v as Grade)
const isMedal = (v: unknown): v is MedalId => MEDAL_IDS.includes(v as MedalId)

function parseMemento(v: unknown): LaserMemento | null {
  if (!v || typeof v !== 'object') return null
  const o = v as Record<string, unknown>
  if (typeof o.code !== 'string' || !isSkin(o.skinId) || !isGrade(o.grade)) return null
  const skin = skinById(o.skinId)
  return {
    code: o.code,
    dateStr: typeof o.dateStr === 'string' ? o.dateStr : '',
    skinId: skin.id,
    skinName: typeof o.skinName === 'string' ? o.skinName : skin.name,
    rankName: typeof o.rankName === 'string' ? o.rankName : RANKS[0]!.name,
    grade: o.grade,
    rank: Math.max(1, nat(o.rank)),
    hits: nat(o.hits),
    score: nat(o.score),
    maxCombo: nat(o.maxCombo),
    overdriveHits: nat(o.overdriveHits),
    volcanoKills: nat(o.volcanoKills),
    beatPct: Math.min(100, nat(o.beatPct)),
    reward: nat(o.reward),
    bountyWon: nat(o.bountyWon),
    winStreak: nat(o.winStreak),
    newMedals: [...new Set((Array.isArray(o.newMedals) ? o.newMedals : []).filter(isMedal))],
    motto: typeof o.motto === 'string' ? o.motto : GRADE_MOTTO[o.grade],
  }
}

/** 坏数据逐字段兜底：不认识的 id 丢弃、出厂涂装永远在、装备必须已拥有、计数负数归零。 */
export function parseProfile(raw: string | null): LaserProfile {
  const d = defaultProfile()
  let o: Record<string, unknown>
  try {
    const v: unknown = raw ? JSON.parse(raw) : null
    if (!v || typeof v !== 'object') return d
    o = v as Record<string, unknown>
  } catch {
    return d
  }
  const owned = [...new Set((Array.isArray(o.ownedSkins) ? o.ownedSkins : []).filter(isSkin))]
  if (!owned.includes('totem')) owned.unshift('totem')
  const stars = { ...d.skinStars }
  if (o.skinStars && typeof o.skinStars === 'object') {
    const s = o.skinStars as Record<string, unknown>
    for (const id of SKIN_IDS) stars[id] = nat(s[id])
  }
  const armed = { ...d.armed }
  if (o.armed && typeof o.armed === 'object') {
    const a = o.armed as Record<string, unknown>
    for (const k of LOADOUT_KEYS) armed[k] = a[k] === true
  }
  const history = (Array.isArray(o.history) ? o.history : [])
    .map(parseMemento)
    .filter((m): m is LaserMemento => m !== null)
    .slice(0, HISTORY_MAX)
  return {
    equippedSkin: isSkin(o.equippedSkin) && owned.includes(o.equippedSkin) ? o.equippedSkin : 'totem',
    ownedSkins: owned,
    skinStars: stars,
    armed,
    pity: Math.min(CHEST_PITY - 1, nat(o.pity)),
    draws: nat(o.draws),
    totalBattles: nat(o.totalBattles),
    wins: nat(o.wins),
    winStreak: nat(o.winStreak),
    bestWinStreak: nat(o.bestWinStreak),
    careerScore: nat(o.careerScore),
    bestScore: nat(o.bestScore),
    bestHits: nat(o.bestHits),
    bestCombo: nat(o.bestCombo),
    totalVolcanoKills: nat(o.totalVolcanoKills),
    medals: [...new Set((Array.isArray(o.medals) ? o.medals : []).filter(isMedal))],
    dailyBonusDay: typeof o.dailyBonusDay === 'string' ? o.dailyBonusDay : null,
    lastMemento: parseMemento(o.lastMemento) ?? history[0] ?? null,
    history,
  }
}

export interface DrawResult {
  ok: boolean
  need?: number
  skin?: SkinMeta
  isNew?: boolean
  duplicateRefund?: number
  star?: number
  pityTriggered?: boolean
  pity: number
  balance: number
}

export interface LoadoutConsumption {
  startOverdrive: boolean
  startTriple: boolean
  bountyBet: boolean
  spent: number
  skipped: LoadoutKey[]
}

export interface LaserStore {
  profile(): LaserProfile
  balance(): number
  canClaimDaily(): boolean
  claimDaily(): { ok: boolean; gained: number; balance: number }
  equipOrBuySkin(id: SkinId): { ok: boolean; bought: boolean; need?: number; balance: number }
  drawChest(): DrawResult
  toggleArm(key: LoadoutKey): { armed: boolean; totalCost: number }
  armedCost(): number
  consumeLoadoutForBattle(): LoadoutConsumption
  settleBattle(input: SettlementInput): LaserMemento
}

const defaultDay = (): string => {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

const readDisk = (storage: LinkStorage | null): string | null => {
  try {
    return storage ? storage.getItem(PROFILE_KEY) : null
  } catch {
    return null
  }
}

/**
 * 玩家档案控制器。rngFn 注入盲盒随机（默认 全局随机数，抽卡属 UI 不进模拟回放）；
 * dayFn 注入「今天」（默认本机日期 YYYY-MM-DD），单测用固定串验每日赠券。
 */
export function createLaserStore(
  link: GlolPlayLink,
  storage: LinkStorage | null,
  rngFn: () => number = () => Math.random(), // rng:ui
  dayFn: () => string = defaultDay,
): LaserStore {
  let p = parseProfile(readDisk(storage))
  const save = () => {
    if (!storage) return
    try {
      storage.setItem(PROFILE_KEY, JSON.stringify(p))
    } catch {
      /* 存不下只记内存 */
    }
  }
  const snapshot = (): LaserProfile => JSON.parse(JSON.stringify(p)) as LaserProfile
  const need = (cost: number): number => Math.max(0, cost - link.balance())
  const armedCost = (): number => LOADOUTS.reduce((s, l) => s + (p.armed[l.key] ? l.cost : 0), 0)

  const unlockMedal = (id: MedalId): boolean => {
    if (p.medals.includes(id)) return false
    p = { ...p, medals: [...p.medals, id] }
    link.achievement(MEDAL_MAP.get(id)!.achId)
    return true
  }

  const pickSkin = (): SkinMeta => {
    const r = clamp01(rngFn())
    const total = CHEST_POOL.reduce((s, k) => s + k.weight, 0)
    let acc = 0
    for (const s of CHEST_POOL) {
      acc += s.weight / total
      if (r < acc) return s
    }
    return CHEST_POOL[CHEST_POOL.length - 1]!
  }

  /** 战报短码：4 位 base36，避开本档案历史里已有的码。 */
  const mementoCode = (): string => {
    for (let i = 0; i < 8; i++) {
      const c = Math.floor(Math.random() * 36 ** 4).toString(36).toUpperCase().padStart(4, '0') // rng:id
      const code = `MLD-LX-${c}`
      if (!p.history.some(m => m.code === code)) return code
    }
    return `MLD-LX-${String(p.totalBattles + 1).padStart(4, '0')}`
  }

  return {
    profile: snapshot,
    balance: () => link.balance(),
    canClaimDaily: () => p.dailyBonusDay !== dayFn(),
    claimDaily() {
      const today = dayFn()
      if (p.dailyBonusDay === today) return { ok: false, gained: 0, balance: link.balance() }
      const balance = link.grantTickets(DAILY_BONUS, 'laser.daily')
      p = { ...p, dailyBonusDay: today }
      save()
      return { ok: true, gained: DAILY_BONUS, balance }
    },
    equipOrBuySkin(id) {
      const skin = SKIN_MAP.get(id)
      if (!skin) return { ok: false, bought: false, balance: link.balance() }
      if (p.ownedSkins.includes(id)) {
        p = { ...p, equippedSkin: id }
        if (id === 'sovereign') unlockMedal('sovereign')
        save()
        return { ok: true, bought: false, balance: link.balance() }
      }
      const after = link.spendTickets(skin.cost, `laser.skin.${id}`)
      if (after === null) return { ok: false, bought: false, need: need(skin.cost), balance: link.balance() }
      p = { ...p, ownedSkins: [...p.ownedSkins, id], equippedSkin: id }
      if (id === 'sovereign') unlockMedal('sovereign')
      save()
      return { ok: true, bought: true, balance: after }
    },
    drawChest(): DrawResult {
      const after = link.spendTickets(CHEST_COST, 'laser.chest')
      if (after === null) return { ok: false, need: need(CHEST_COST), pity: p.pity, balance: link.balance() }
      const pityTriggered = p.pity >= CHEST_PITY - 1
      const forceLegend = pityTriggered && !p.ownedSkins.includes('sovereign')
      const skin = forceLegend ? skinById('sovereign') : pickSkin()
      const isNew = !p.ownedSkins.includes(skin.id)
      const pity = skin.id === 'sovereign' ? 0 : Math.min(CHEST_PITY - 1, p.pity + 1)
      const stars = { ...p.skinStars }
      let balance = after
      let duplicateRefund = 0
      if (isNew) {
        stars[skin.id] = 0
        p = { ...p, ownedSkins: [...p.ownedSkins, skin.id], equippedSkin: skin.id, pity, draws: p.draws + 1, skinStars: stars }
        if (skin.id === 'sovereign') unlockMedal('sovereign')
      } else {
        stars[skin.id] += 1
        duplicateRefund = skin.rarity === 'legend' ? LEGEND_DUP_REFUND : DUP_REFUND
        balance = link.grantTickets(duplicateRefund, 'laser.chest.dup')
        p = { ...p, pity, draws: p.draws + 1, skinStars: stars }
      }
      save()
      return { ok: true, skin, isNew, duplicateRefund, star: stars[skin.id], pityTriggered, pity, balance }
    },
    toggleArm(key) {
      if (!LOADOUT_MAP.has(key)) return { armed: false, totalCost: armedCost() }
      const armed = !p.armed[key]
      p = { ...p, armed: { ...p.armed, [key]: armed } }
      save()
      return { armed, totalCost: armedCost() }
    },
    armedCost,
    consumeLoadoutForBattle(): LoadoutConsumption {
      const out: LoadoutConsumption = { startOverdrive: false, startTriple: false, bountyBet: false, spent: 0, skipped: [] }
      for (const l of LOADOUTS) {
        if (!p.armed[l.key]) continue
        const after = link.spendTickets(l.cost, `laser.loadout.${l.key}`)
        if (after === null) {
          out.skipped.push(l.key)
          continue
        }
        out[l.key] = true
        out.spent += l.cost
      }
      p = { ...p, armed: { bountyBet: false, startOverdrive: false, startTriple: false } }
      save()
      return out
    },
    settleBattle(input) {
      const hits = nat(input.hits)
      const score = nat(input.score)
      const rank = Math.max(1, nat(input.rank))
      const maxCombo = nat(input.maxCombo)
      const overdriveHits = nat(input.overdriveHits)
      const volcanoKills = nat(input.volcanoKills)
      const beatPct = Math.min(100, nat(input.beatPct))
      const grade: Grade = isGrade(input.grade) ? input.grade : 'B'
      const pickupBounty = nat(input.bounties)
      const baseReward = rank === 1 ? 4 : rank <= 3 ? 2 : 1
      const betPayout = input.bountyBet === true ? (rank === 1 ? 12 : rank <= 3 ? 7 : 0) : 0
      const winStreak = rank === 1 ? p.winStreak + 1 : 0
      const streakBonus = winStreak >= 2 ? 1 : 0
      const reward = baseReward + pickupBounty + betPayout + streakBonus
      link.grantTickets(reward, 'merryland:pacific.laser')

      const careerScore = p.careerScore + score
      const earned: MedalId[] = []
      const conditions: Record<MedalId, boolean> = {
        captain: input.captain === true,
        combo5: maxCombo >= 5,
        volcano: volcanoKills >= 3,
        overdrive: overdriveHits >= 5,
        sovereign: p.ownedSkins.includes('sovereign'),
      }
      for (const m of MEDALS) if (conditions[m.id] && unlockMedal(m.id)) earned.push(m.id)

      const skin = skinById(p.equippedSkin)
      const memento: LaserMemento = {
        code: mementoCode(),
        dateStr: dayFn(),
        skinId: skin.id,
        skinName: skin.name,
        rankName: rankOfScore(careerScore).name,
        grade,
        rank,
        hits,
        score,
        maxCombo,
        overdriveHits,
        volcanoKills,
        beatPct,
        reward,
        bountyWon: pickupBounty + betPayout,
        winStreak,
        newMedals: earned,
        motto: GRADE_MOTTO[grade],
      }
      p = {
        ...p,
        totalBattles: p.totalBattles + 1,
        wins: p.wins + (rank === 1 ? 1 : 0),
        winStreak,
        bestWinStreak: Math.max(p.bestWinStreak, winStreak),
        careerScore,
        bestScore: Math.max(p.bestScore, score),
        bestHits: Math.max(p.bestHits, hits),
        bestCombo: Math.max(p.bestCombo, maxCombo),
        totalVolcanoKills: p.totalVolcanoKills + volcanoKills,
        lastMemento: memento,
        history: [memento, ...p.history].slice(0, HISTORY_MAX),
      }
      save()
      return memento
    },
  }
}
