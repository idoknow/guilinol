/**
 * 神马影院 `china.shenma` 2.0 剧目 / 灵马皮肤 / 商业纯逻辑（L0 · 零 THREE / DOM，Node 单测）。
 *
 * - 钱包一律走 GlolPlayLink（契约见 play/glol-link.ts：不足 → null 不扣）；本文件只拥有玩家档案
 *   （选片解锁、至尊包场、皮肤盲盒与保底、票根与最佳纪录），持久化在 storage[PROFILE_KEY]。
 * - storage 为 null 或读写抛错只记内存；坏数据逐字段兜底成默认档案，绝不抛。
 * - 每日免费 +3 券解决新玩家 0 券冷启动；盲盒 10 抽保底传说「九霄圣马」；重复皮肤返 1 券升星。
 */
import type { GlolPlayLink, LinkStorage } from '../../play/glol-link.ts'

export type ShowId = 'lijiang' | 'chiyan' | 'yueye'

export interface ShowMeta {
  id: ShowId
  title: string
  subtitle: string
  seal: string
  cost: number
  rewardMult: number
  poem: string
  tag: string
}

export const SHOWS: readonly ShowMeta[] = [
  {
    id: 'lijiang',
    title: '漓江天马行',
    subtitle: '青峰倒影 · 白马踏云',
    seal: '江',
    cost: 0,
    rewardMult: 1,
    poem: '青峰倒影入江天，白马踏云破画来',
    tag: '常映',
  },
  {
    id: 'chiyan',
    title: '赤焰星河录',
    subtitle: '赤羽惊霄 · 流金万点',
    seal: '焰',
    cost: 5,
    rewardMult: 1.5,
    poem: '赤羽惊霄开玉宇，流金万点照仙途',
    tag: '典藏',
  },
  {
    id: 'yueye',
    title: '月下漓江梦',
    subtitle: '桂月千灯 · 乘风夜澜',
    seal: '月',
    cost: 5,
    rewardMult: 1.5,
    poem: '一轮桂月照千灯，神马乘风归夜澜',
    tag: '夜映',
  },
]

export type SkinId = 'jade' | 'flame' | 'verdant' | 'astral' | 'imperial'
export type SkinRarity = 'classic' | 'rare' | 'epic' | 'legend'

export interface SkinMeta {
  id: SkinId
  name: string
  seal: string
  rarity: SkinRarity
  rarityLabel: string
  /** 盲盒权重（jade 初始拥有不参与抽取）。 */
  weight: number
  tagline: string
}

export const SKINS: readonly SkinMeta[] = [
  { id: 'jade', name: '玉麟白马', seal: '玉', rarity: 'classic', rarityLabel: '经典', weight: 0, tagline: '玉麟初雪，漓江旧友' },
  { id: 'flame', name: '赤焰天马', seal: '焰', rarity: 'rare', rarityLabel: '稀有', weight: 32, tagline: '赤羽燎原，一骑绝尘' },
  { id: 'verdant', name: '青绿山水马', seal: '青', rarity: 'rare', rarityLabel: '稀有', weight: 32, tagline: '千里江山，踏青而来' },
  { id: 'astral', name: '星穹玄马', seal: '星', rarity: 'epic', rarityLabel: '史诗', weight: 26, tagline: '玄鬃垂夜，蹄落星穹' },
  { id: 'imperial', name: '九霄圣马', seal: '霄', rarity: 'legend', rarityLabel: '传说', weight: 10, tagline: '金满地传说 · 圣光满堂' },
]

/** 商业常量（单位：奖券张）。 */
export const GACHA_COST = 3
export const GACHA_PITY = 10
export const CHARTER_COST = 15
export const DAILY_BONUS = 3
export const DUP_REFUND = 1
export const PROFILE_KEY = 'mld.shenma.profile.v1'

export type ShowGrade = 'SSR' | 'S' | 'A' | 'B'

/** 评级基础回馈（张），再乘剧目 rewardMult 与包场 ×2。 */
export const GRADE_REWARD: Record<ShowGrade, number> = { SSR: 6, S: 4, A: 2, B: 1 }
export const GRADE_MOTTO: Record<ShowGrade, string> = {
  SSR: '天马行空，满座皆惊',
  S: '御风而行，喝彩如潮',
  A: '云间小试，渐入佳境',
  B: '初识天马，来日方长',
}

export interface TicketMemento {
  code: string
  showId: ShowId
  skinId: SkinId
  grade: ShowGrade
  score: number
  housePct: number
  hits: number
  totalBeats: number
  rings: number
  totalRings: number
  maxCombo: number
  charter: boolean
  reward: number
  dateStr: string
  motto: string
}

export interface ShenmaProfile {
  selectedShow: ShowId
  unlockedShows: ShowId[]
  charterActive: boolean
  equippedSkin: SkinId
  ownedSkins: SkinId[]
  skinStars: Record<SkinId, number>
  pity: number
  draws: number
  totalShows: number
  bestScore: number
  bestGrade: ShowGrade | null
  bestCombo: number
  dailyBonusDay: string | null
  lastTicket: TicketMemento | null
  /** 最近 6 条票根（新在前）。 */
  history: TicketMemento[]
}

const SHOW_IDS: readonly ShowId[] = SHOWS.map(s => s.id)
const SKIN_IDS: readonly SkinId[] = SKINS.map(s => s.id)
const GRADES: readonly ShowGrade[] = ['SSR', 'S', 'A', 'B']
const SHOW_MAP = new Map<ShowId, ShowMeta>(SHOWS.map(s => [s.id, s]))
const SKIN_MAP = new Map<SkinId, SkinMeta>(SKINS.map(s => [s.id, s]))
/** 盲盒池：4 款非默认皮肤（权重 32/32/26/10）。 */
const GACHA_POOL = SKINS.filter(s => s.weight > 0)
const HISTORY_MAX = 6

const clamp01 = (v: number): number => Math.min(1, Math.max(0, v))
const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0)
const nat = (v: unknown): number => Math.max(0, Math.floor(num(v)))
const rate = (hits: number, total: number): number => (total > 0 ? clamp01(hits / total) : 0)

export function defaultProfile(): ShenmaProfile {
  return {
    selectedShow: 'lijiang',
    unlockedShows: ['lijiang'],
    charterActive: false,
    equippedSkin: 'jade',
    ownedSkins: ['jade'],
    skinStars: { jade: 0, flame: 0, verdant: 0, astral: 0, imperial: 0 },
    pity: 0,
    draws: 0,
    totalShows: 0,
    bestScore: 0,
    bestGrade: null,
    bestCombo: 0,
    dailyBonusDay: null,
    lastTicket: null,
    history: [],
  }
}

const isShow = (v: unknown): v is ShowId => SHOW_IDS.includes(v as ShowId)
const isSkin = (v: unknown): v is SkinId => SKIN_IDS.includes(v as SkinId)
const isGrade = (v: unknown): v is ShowGrade => GRADES.includes(v as ShowGrade)

function parseTicket(v: unknown): TicketMemento | null {
  if (!v || typeof v !== 'object') return null
  const o = v as Record<string, unknown>
  if (typeof o.code !== 'string' || !isShow(o.showId) || !isSkin(o.skinId) || !isGrade(o.grade)) return null
  return {
    code: o.code,
    showId: o.showId,
    skinId: o.skinId,
    grade: o.grade,
    score: nat(o.score),
    housePct: Math.min(100, nat(o.housePct)),
    hits: nat(o.hits),
    totalBeats: nat(o.totalBeats),
    rings: nat(o.rings),
    totalRings: nat(o.totalRings),
    maxCombo: nat(o.maxCombo),
    charter: o.charter === true,
    reward: nat(o.reward),
    dateStr: typeof o.dateStr === 'string' ? o.dateStr : '',
    motto: typeof o.motto === 'string' ? o.motto : GRADE_MOTTO[o.grade],
  }
}

/** 坏数据逐字段兜底：不认识的 id 丢弃、免费片与默认皮肤永远在、选片必须已解锁、装备必须已拥有。 */
export function parseProfile(raw: string | null): ShenmaProfile {
  const d = defaultProfile()
  let o: Record<string, unknown>
  try {
    const v: unknown = raw ? JSON.parse(raw) : null
    if (!v || typeof v !== 'object') return d
    o = v as Record<string, unknown>
  } catch {
    return d
  }
  const unlocked = [...new Set((Array.isArray(o.unlockedShows) ? o.unlockedShows : []).filter(isShow))]
  if (!unlocked.includes('lijiang')) unlocked.unshift('lijiang')
  const owned = [...new Set((Array.isArray(o.ownedSkins) ? o.ownedSkins : []).filter(isSkin))]
  if (!owned.includes('jade')) owned.unshift('jade')
  const stars = { ...d.skinStars }
  if (o.skinStars && typeof o.skinStars === 'object') {
    const s = o.skinStars as Record<string, unknown>
    for (const id of SKIN_IDS) stars[id] = nat(s[id])
  }
  const history = (Array.isArray(o.history) ? o.history : []).map(parseTicket).filter((t): t is TicketMemento => t !== null).slice(0, HISTORY_MAX)
  const lastTicket = parseTicket(o.lastTicket) ?? history[0] ?? null
  return {
    selectedShow: isShow(o.selectedShow) && unlocked.includes(o.selectedShow) ? o.selectedShow : 'lijiang',
    unlockedShows: unlocked,
    charterActive: o.charterActive === true,
    equippedSkin: isSkin(o.equippedSkin) && owned.includes(o.equippedSkin) ? o.equippedSkin : 'jade',
    ownedSkins: owned,
    skinStars: stars,
    pity: Math.min(GACHA_PITY - 1, nat(o.pity)),
    draws: nat(o.draws),
    totalShows: nat(o.totalShows),
    bestScore: nat(o.bestScore),
    bestGrade: isGrade(o.bestGrade) ? o.bestGrade : null,
    bestCombo: nat(o.bestCombo),
    dailyBonusDay: typeof o.dailyBonusDay === 'string' ? o.dailyBonusDay : null,
    lastTicket,
    history,
  }
}

export interface ShowOutcomeInput {
  showId: ShowId
  /** 全场合拍率 0..1。 */
  house: number
  hits: number
  totalBeats: number
  rings: number
  totalRings: number
  maxCombo: number
  charter: boolean
}

export interface ShowOutcome {
  score: number
  grade: ShowGrade
  housePct: number
  reward: number
}

/**
 * 纯结算：score = 55×自己命中率 + 20×全场合拍率 + 15×穿环率 + min(10, 最大连击)，满分 100。
 * SSR 要 90 分且自己 ≥ 90%；回馈 = 评级基础 × 剧目倍率 × 包场 ×2，至少 1 张。
 */
export function computeShowOutcome(input: ShowOutcomeInput): ShowOutcome {
  const show = SHOW_MAP.get(input.showId) ?? SHOW_MAP.get('lijiang')!
  const self = rate(num(input.hits), num(input.totalBeats))
  const ring = rate(num(input.rings), num(input.totalRings))
  const house = clamp01(num(input.house))
  const combo = nat(input.maxCombo)
  const score = Math.round(55 * self + 20 * house + 15 * ring + Math.min(10, combo))
  const grade: ShowGrade = score >= 90 && self >= 0.9 - 1e-9 ? 'SSR' : score >= 75 ? 'S' : score >= 55 ? 'A' : 'B'
  const reward = Math.max(1, Math.round(GRADE_REWARD[grade] * show.rewardMult * (input.charter ? 2 : 1)))
  return { score, grade, housePct: Math.round(house * 100), reward }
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

export interface ShenmaStore {
  profile(): ShenmaProfile
  balance(): number
  canClaimDaily(): boolean
  claimDaily(): { ok: boolean; gained: number; balance: number }
  selectOrBuyShow(id: ShowId): { ok: boolean; bought: boolean; need?: number; balance: number }
  buyCharter(): { ok: boolean; already?: boolean; need?: number; balance: number }
  consumeCharter(): boolean
  drawSkin(): DrawResult
  equipSkin(id: SkinId): boolean
  recordShow(input: Omit<ShowOutcomeInput, 'showId'> & { showId: ShowId }): { ticket: TicketMemento; reward: number; isNewBest: boolean }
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
export function createShenmaStore(
  link: GlolPlayLink,
  storage: LinkStorage | null,
  rngFn: () => number = () => Math.random(), // rng:ui
  dayFn: () => string = defaultDay,
): ShenmaStore {
  let p = parseProfile(readDisk(storage))
  const save = () => {
    if (!storage) return
    try {
      storage.setItem(PROFILE_KEY, JSON.stringify(p))
    } catch {
      /* 存不下只记内存 */
    }
  }
  const snapshot = (): ShenmaProfile => JSON.parse(JSON.stringify(p)) as ShenmaProfile
  /** 余额不足时还差几张。 */
  const need = (cost: number): number => Math.max(0, cost - link.balance())

  const pickSkin = (): SkinMeta => {
    const r = clamp01(rngFn())
    const total = GACHA_POOL.reduce((s, k) => s + k.weight, 0)
    let acc = 0
    for (const s of GACHA_POOL) {
      acc += s.weight / total
      if (r < acc) return s
    }
    return GACHA_POOL[GACHA_POOL.length - 1]!
  }

  return {
    profile: snapshot,
    balance: () => link.balance(),
    canClaimDaily: () => p.dailyBonusDay !== dayFn(),
    claimDaily() {
      const today = dayFn()
      if (p.dailyBonusDay === today) return { ok: false, gained: 0, balance: link.balance() }
      const balance = link.grantTickets(DAILY_BONUS, 'shenma.daily')
      p = { ...p, dailyBonusDay: today }
      save()
      return { ok: true, gained: DAILY_BONUS, balance }
    },
    selectOrBuyShow(id) {
      const show = SHOW_MAP.get(id)
      if (!show) return { ok: false, bought: false, balance: link.balance() }
      if (p.unlockedShows.includes(id)) {
        p = { ...p, selectedShow: id }
        save()
        return { ok: true, bought: false, balance: link.balance() }
      }
      const after = link.spendTickets(show.cost, `shenma.show.${id}`)
      if (after === null) return { ok: false, bought: false, need: need(show.cost), balance: link.balance() }
      p = { ...p, unlockedShows: [...p.unlockedShows, id], selectedShow: id }
      save()
      link.achievement(`merryland.shenma.show.${id}`)
      return { ok: true, bought: true, balance: after }
    },
    buyCharter() {
      if (p.charterActive) return { ok: true, already: true, balance: link.balance() }
      const after = link.spendTickets(CHARTER_COST, 'shenma.charter')
      if (after === null) return { ok: false, need: need(CHARTER_COST), balance: link.balance() }
      p = { ...p, charterActive: true }
      save()
      return { ok: true, balance: after }
    },
    consumeCharter() {
      const was = p.charterActive
      if (was) {
        p = { ...p, charterActive: false }
        save()
      }
      return was
    },
    drawSkin(): DrawResult {
      const after = link.spendTickets(GACHA_COST, 'shenma.gacha')
      if (after === null) return { ok: false, need: need(GACHA_COST), pity: p.pity, balance: link.balance() }
      const pityTriggered = p.pity >= GACHA_PITY - 1 && !p.ownedSkins.includes('imperial')
      const skin = pityTriggered ? SKIN_MAP.get('imperial')! : pickSkin()
      const isNew = !p.ownedSkins.includes(skin.id)
      const pity = skin.id === 'imperial' ? 0 : Math.min(GACHA_PITY - 1, p.pity + 1)
      let balance = after
      let duplicateRefund = 0
      const stars = { ...p.skinStars }
      if (isNew) {
        p = { ...p, ownedSkins: [...p.ownedSkins, skin.id], equippedSkin: skin.id, pity, draws: p.draws + 1, skinStars: stars }
        link.achievement(`merryland.shenma.skin.${skin.id}`)
      } else {
        stars[skin.id] += 1
        duplicateRefund = DUP_REFUND
        balance = link.grantTickets(DUP_REFUND, 'shenma.gacha.dup')
        p = { ...p, pity, draws: p.draws + 1, skinStars: stars }
      }
      save()
      return { ok: true, skin, isNew, duplicateRefund, star: stars[skin.id], pityTriggered, pity, balance }
    },
    equipSkin(id) {
      if (!p.ownedSkins.includes(id)) return false
      p = { ...p, equippedSkin: id }
      save()
      return true
    },
    recordShow(input) {
      const out = computeShowOutcome(input)
      const totalShows = p.totalShows + 1
      const dateStr = dayFn()
      const ticket: TicketMemento = {
        code: `SM-${dateStr.replace(/-/g, '')}-${String(totalShows).padStart(4, '0')}`,
        showId: input.showId,
        skinId: p.equippedSkin,
        grade: out.grade,
        score: out.score,
        housePct: out.housePct,
        hits: nat(input.hits),
        totalBeats: nat(input.totalBeats),
        rings: nat(input.rings),
        totalRings: nat(input.totalRings),
        maxCombo: nat(input.maxCombo),
        charter: input.charter === true,
        reward: out.reward,
        dateStr,
        motto: GRADE_MOTTO[out.grade],
      }
      const isNewBest = out.score > p.bestScore
      link.grantTickets(out.reward, 'shenma.show.reward')
      p = {
        ...p,
        totalShows,
        bestScore: Math.max(p.bestScore, out.score),
        bestGrade: isNewBest ? out.grade : p.bestGrade,
        bestCombo: Math.max(p.bestCombo, ticket.maxCombo),
        lastTicket: ticket,
        history: [ticket, ...p.history].slice(0, HISTORY_MAX),
      }
      save()
      if (out.grade === 'SSR') link.achievement('merryland.shenma.ssr')
      return { ticket, reward: out.reward, isNewBest }
    },
  }
}