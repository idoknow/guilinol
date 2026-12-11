// IDOK-644 旋转木马「御马图鉴」L0 纯逻辑：九驹图鉴 / 盲盒祈愿保底 / 觉醒镀金 / 盛典包场 / 奖券结算。
// 零 THREE / DOM，Node 22 原生可跑；钱包 / 成就一律走 GlolPlayLink，本模块只记图鉴与运营状态。
import type { GlolPlayLink, LinkStorage } from '../../play/glol-link.ts'

export const STABLES_STORAGE_KEY = 'mld.carousel.stables.v1'

export type SteedRarity = 'R' | 'SR' | 'SSR' | 'UR'
export type SteedId =
  | 'snow-steed'
  | 'jade-steed'
  | 'danxia-chitu'
  | 'porcelain-steed'
  | 'ink-qilin'
  | 'gilded-pegasus'
  | 'peacock-deer'
  | 'nine-color-deer'
  | 'guilin-dragon'

export interface SteedDef {
  id: SteedId
  name: string
  rarity: SteedRarity
  /** 4 字雅号。 */
  title: string
  bodyHex: number
  accentHex: number
  trailHex: number
  /** 结算奖券收益倍率。 */
  bonusMult: number
  hasWings?: boolean
  hasAntlers?: boolean
  hasHalo?: boolean
  /** ≤12 字东方诗意吉签。 */
  fortune: string
}

export const STEEDS: readonly SteedDef[] = [
  { id: 'snow-steed', name: '雪影白驹', rarity: 'R', title: '踏雪无痕', bodyHex: 0xf6f0e4, accentHex: 0xffe4a0, trailHex: 0xfff0c8, bonusMult: 1.0, fortune: '雪落无声，前路自明' },
  { id: 'jade-steed', name: '碧玉青骢', rarity: 'R', title: '青骢踏翠', bodyHex: 0x2b8f7a, accentHex: 0x9cebd8, trailHex: 0x6cd8c2, bonusMult: 1.05, fortune: '春风过处，草木知心' },
  { id: 'danxia-chitu', name: '丹霞赤兔', rarity: 'SR', title: '赤霞逐日', bodyHex: 0xc83a2b, accentHex: 0xffb36b, trailHex: 0xff7b42, bonusMult: 1.15, fortune: '霞光引路，一往无前' },
  { id: 'porcelain-steed', name: '青花瓷驹', rarity: 'SR', title: '瓷影天青', bodyHex: 0x2856a8, accentHex: 0xd8ecff, trailHex: 0x7cb6ff, bonusMult: 1.15, fortune: '天青烟雨，好事将近' },
  { id: 'ink-qilin', name: '墨玉麒麟', rarity: 'SR', title: '墨玉含章', bodyHex: 0x2a3542, accentHex: 0xe8b954, trailHex: 0xf2cf72, bonusMult: 1.2, fortune: '静水深流，福泽自临' },
  { id: 'gilded-pegasus', name: '鎏金飞翼天马', rarity: 'SSR', title: '鎏金振翼', bodyHex: 0xe5b142, accentHex: 0xfff3be, trailHex: 0xffd25a, bonusMult: 1.35, hasWings: true, fortune: '风起云开，扶摇直上' },
  { id: 'peacock-deer', name: '孔雀仙鹿', rarity: 'SSR', title: '雀羽衔芝', bodyHex: 0x1c7d74, accentHex: 0x70f0d8, trailHex: 0xf2c95d, bonusMult: 1.35, hasAntlers: true, fortune: '屏开见喜，鹿鸣迎祥' },
  { id: 'nine-color-deer', name: '星海九色鹿', rarity: 'UR', title: '九色映星', bodyHex: 0xf2e4c8, accentHex: 0xffd97d, trailHex: 0xf59eb8, bonusMult: 1.6, hasAntlers: true, hasHalo: true, fortune: '星河入梦，所愿皆成' },
  { id: 'guilin-dragon', name: '漓江玄龙驹', rarity: 'UR', title: '玄龙渡江', bodyHex: 0x1e4d6b, accentHex: 0xffdf78, trailHex: 0x5de6cf, bonusMult: 1.7, hasWings: true, hasHalo: true, fortune: '江流不尽，云程发轫' },
]

const BY_ID = new Map<string, SteedDef>(STEEDS.map(s => [s.id, s]))
export const steedById = (id: string): SteedDef | null => BY_ID.get(id) ?? null

export const PRICES = {
  WISH_SINGLE: 5,
  WISH_TRIPLE: 13,
  TRIAL_UR: 15,
  GALA_LANTERN: 10,
  GALA_ROYAL: 28,
  POSTCARD_GOLD: 3,
} as const

/** 重复神驹返还星运奖券。 */
export const DUP_REFUND: Readonly<Record<SteedRarity, number>> = { R: 2, SR: 4, SSR: 8, UR: 15 }

export type RideGrade = 'NONE' | 'B' | 'A' | 'S' | 'SS' | 'SSS'
const GRADES: readonly RideGrade[] = ['NONE', 'B', 'A', 'S', 'SS', 'SSS']
export const GRADE_BASE: Readonly<Record<RideGrade, number>> = { NONE: 0, B: 2, A: 3, S: 5, SS: 7, SSS: 10 }

export type GalaKind = 'none' | 'lantern' | 'royal'
export const GALA_DURATION_S: Readonly<Record<'lantern' | 'royal', number>> = { lantern: 60, royal: 90 }
export const GALA_MULT: Readonly<Record<GalaKind, number>> = { none: 1, lantern: 2, royal: 2.5 }

/** 第 5 抽必出 SR+，第 10 抽必出 SSR/UR；保底池里 UR 占 35%。 */
export const PITY_SR = 5
export const PITY_SSR = 10
export const PITY_UR_SHARE = 0.35
export const STREAK_MAX = 5
/** 骑满 3 次或单局 S 及以上觉醒镀金。 */
export const GILD_RIDES = 3

export interface OwnedEntry {
  rides: number
  bestScore: number
  gilded: boolean
  obtainedAt: number
}

export interface GalaState {
  kind: GalaKind
  remainS: number
  hostCount: number
}

export interface WishResult {
  id: SteedId
  rarity: SteedRarity
  isNew: boolean
  /** 重复返还的奖券（新驹为 0）。 */
  refund: number
  /** 是否由保底触发。 */
  viaPity: boolean
}

export type WishOutcome =
  | { ok: true; results: WishResult[]; spent: number; balance: number }
  | { ok: false; reason: 'insufficient_tickets'; need: number; balance: number }

export type TrialOutcome =
  | { ok: true; spent: number; balance: number; trial: boolean }
  | { ok: false; reason: 'insufficient_tickets' | 'invalid_steed'; need: number; balance: number }

export type GalaOutcome =
  | { ok: true; spent: number; balance: number; gala: GalaState }
  | { ok: false; reason: 'insufficient_tickets'; need: number; balance: number }

export type PostcardOutcome =
  | { ok: true; spent: number; balance: number }
  | { ok: false; reason: 'insufficient_tickets'; need: number; balance: number }

export interface RideOutcome {
  steedId: SteedId
  reward: number
  balance: number
  streak: number
  newlyGilded: boolean
  /** 本次新解锁的成就 id。 */
  achievements: string[]
}

export interface StablesSnapshot {
  balance: number
  ownedCount: number
  totalSteeds: number
  owned: Partial<Record<SteedId, OwnedEntry>>
  equipped: SteedId
  trialSteed: SteedId | null
  active: { id: SteedId; gilded: boolean; isTrial: boolean }
  pitySr: number
  pitySsr: number
  totalPulls: number
  totalRides: number
  streak: number
  bestCombo: number
  bestGrade: RideGrade
  postcardsUnlocked: readonly string[]
  galaHosted: number
  galaKind: GalaKind
  galaUntilS: number
}

export interface CarouselStables {
  getSnapshot(): StablesSnapshot
  equip(id: SteedId): boolean
  wish(count: 1 | 3): WishOutcome
  rentTrial(id: SteedId): TrialOutcome
  triggerGala(kind: 'lantern' | 'royal', nowS: number): GalaOutcome
  unlockPostcardStyle(style: 'gilded' | 'deer'): PostcardOutcome
  recordRideResult(score: number, maxCombo: number, grade: RideGrade, activeGala: GalaKind): RideOutcome
  grantPreviewBonus(amount: number): number
  activeGala(nowS: number): GalaState
  activeSteed(): { def: SteedDef; gilded: boolean; isTrial: boolean }
}

interface State {
  owned: Partial<Record<SteedId, OwnedEntry>>
  equipped: SteedId
  trialSteed: SteedId | null
  pitySr: number
  pitySsr: number
  totalPulls: number
  totalRides: number
  streak: number
  /** 最近一次乘车的 UTC 日序号；-1 表示从未骑过。 */
  lastRideDay: number
  bestCombo: number
  bestGrade: RideGrade
  postcardsUnlocked: string[]
  galaHosted: number
  galaKind: GalaKind
  galaUntilS: number
}

const DEFAULT_POSTCARDS = ['classic', 'film2005']

const defaults = (): State => ({
  owned: { 'snow-steed': { rides: 0, bestScore: 0, gilded: false, obtainedAt: 0 } },
  equipped: 'snow-steed',
  trialSteed: null,
  pitySr: 0,
  pitySsr: 0,
  totalPulls: 0,
  totalRides: 0,
  streak: 0,
  lastRideDay: -1,
  bestCombo: 0,
  bestGrade: 'NONE',
  postcardsUnlocked: [...DEFAULT_POSTCARDS],
  galaHosted: 0,
  galaKind: 'none',
  galaUntilS: 0,
})

const num = (v: unknown, fallback: number, min = 0): number =>
  typeof v === 'number' && Number.isFinite(v) && v >= min ? Math.floor(v) : fallback

/** 坏 JSON / 隐私模式 / 字段缺失一律兜底成可玩状态；雪影白驹永远免费在厩。 */
function sanitize(v: unknown): State {
  const d = defaults()
  if (!v || typeof v !== 'object') return d
  const o = v as Record<string, unknown>
  const ownedRaw = o.owned && typeof o.owned === 'object' ? (o.owned as Record<string, unknown>) : {}
  for (const s of STEEDS) {
    const e = ownedRaw[s.id]
    if (!e || typeof e !== 'object') continue
    const r = e as Record<string, unknown>
    d.owned[s.id] = {
      rides: num(r.rides, 0),
      bestScore: num(r.bestScore, 0),
      gilded: r.gilded === true,
      obtainedAt: num(r.obtainedAt, 0),
    }
  }
  if (!d.owned['snow-steed']) d.owned['snow-steed'] = { rides: 0, bestScore: 0, gilded: false, obtainedAt: 0 }
  const eq = typeof o.equipped === 'string' ? steedById(o.equipped) : null
  d.equipped = eq && d.owned[eq.id] ? eq.id : 'snow-steed'
  const tr = typeof o.trialSteed === 'string' ? steedById(o.trialSteed) : null
  d.trialSteed = tr && (tr.rarity === 'SSR' || tr.rarity === 'UR') && !d.owned[tr.id] ? tr.id : null
  d.pitySr = Math.min(PITY_SR - 1, num(o.pitySr, 0))
  d.pitySsr = Math.min(PITY_SSR - 1, num(o.pitySsr, 0))
  d.totalPulls = num(o.totalPulls, 0)
  d.totalRides = num(o.totalRides, 0)
  d.streak = Math.min(STREAK_MAX, num(o.streak, 0))
  d.lastRideDay = num(o.lastRideDay, -1, -1)
  d.bestCombo = num(o.bestCombo, 0)
  d.bestGrade = GRADES.includes(o.bestGrade as RideGrade) ? (o.bestGrade as RideGrade) : 'NONE'
  const cards = Array.isArray(o.postcardsUnlocked) ? o.postcardsUnlocked.filter((x): x is string => typeof x === 'string') : []
  d.postcardsUnlocked = [...new Set([...DEFAULT_POSTCARDS, ...cards])]
  d.galaHosted = num(o.galaHosted, 0)
  // 盛典倒计时绑定当次游园园区时钟（atmo.uTime 每次进园归零），跨刷新不延续避免错乱
  d.galaKind = 'none'
  d.galaUntilS = 0
  return d
}

function readState(storage: LinkStorage | null): State {
  try {
    const raw = storage ? storage.getItem(STABLES_STORAGE_KEY) : null
    return sanitize(raw ? JSON.parse(raw) : null)
  } catch {
    return defaults()
  }
}

export function createCarouselStables(link: GlolPlayLink, storage: LinkStorage | null, rng?: () => number): CarouselStables {
  const roll = rng ?? Math.random // rng:module
  let st = readState(storage)
  const save = () => {
    if (!storage) return
    try {
      storage.setItem(STABLES_STORAGE_KEY, JSON.stringify(st))
    } catch {
      /* 隐私模式 / 配额满：只记内存 */
    }
  }
  const unlock = (id: string, out?: string[]) => {
    if (link.achievement(id)) out?.push(id)
  }
  const checkCollector = (out?: string[]) => {
    const n = Object.keys(st.owned).length
    if (n >= 3) unlock('merryland.carousel.collector3', out)
    if (n >= STEEDS.length) unlock('merryland.carousel.collector9', out)
  }
  const gild = (id: SteedId, out?: string[]): boolean => {
    const e = st.owned[id]
    if (!e || e.gilded) return false
    e.gilded = true
    unlock('merryland.carousel.gilded', out)
    return true
  }
  const activeSteed = () => {
    if (st.trialSteed) {
      const def = steedById(st.trialSteed)
      if (def) return { def, gilded: false, isTrial: true }
    }
    const def = steedById(st.equipped) ?? STEEDS[0]
    return { def, gilded: st.owned[def.id]?.gilded === true, isTrial: false }
  }
  const galaAt = (nowS: number): GalaState => {
    const remain = st.galaKind === 'none' ? 0 : Math.max(0, st.galaUntilS - nowS)
    return { kind: remain > 0 ? st.galaKind : 'none', remainS: remain, hostCount: st.galaHosted }
  }

  /** 单抽：先判硬保底，再按权重抽稀有度；同稀有度优先未拥有，全拥有则随机（重复返券）。 */
  const pullOnce = (): WishResult => {
    let rarity: SteedRarity
    let viaPity = false
    if (st.pitySsr >= PITY_SSR - 1) {
      rarity = roll() < PITY_UR_SHARE ? 'UR' : 'SSR'
      viaPity = true
    } else if (st.pitySr >= PITY_SR - 1) {
      const r = roll()
      rarity = r < 0.7 ? 'SR' : r < 0.925 ? 'SSR' : 'UR'
      viaPity = true
    } else {
      const r = roll()
      rarity = r < 0.6 ? 'R' : r < 0.88 ? 'SR' : r < 0.97 ? 'SSR' : 'UR'
    }
    st.pitySr = rarity === 'R' ? st.pitySr + 1 : 0
    st.pitySsr = rarity === 'SSR' || rarity === 'UR' ? 0 : st.pitySsr + 1
    st.totalPulls += 1
    const pool = STEEDS.filter(s => s.rarity === rarity)
    const fresh = pool.filter(s => !st.owned[s.id])
    const from = fresh.length > 0 ? fresh : pool
    const def = from[Math.min(from.length - 1, Math.floor(roll() * from.length))]
    if (!st.owned[def.id]) {
      st.owned[def.id] = { rides: 0, bestScore: 0, gilded: false, obtainedAt: Date.now() }
      checkCollector()
      return { id: def.id, rarity, isNew: true, refund: 0, viaPity }
    }
    const refund = DUP_REFUND[rarity]
    link.grantTickets(refund, 'carousel:wish-dup')
    const e = st.owned[def.id]!
    e.rides += 1
    if (e.rides >= GILD_RIDES) gild(def.id)
    return { id: def.id, rarity, isNew: false, refund, viaPity }
  }

  return {
    getSnapshot() {
      const owned: Partial<Record<SteedId, OwnedEntry>> = {}
      for (const [id, e] of Object.entries(st.owned)) if (e) owned[id as SteedId] = { ...e }
      const a = activeSteed()
      return {
        balance: link.balance(),
        ownedCount: Object.keys(st.owned).length,
        totalSteeds: STEEDS.length,
        owned,
        equipped: st.equipped,
        trialSteed: st.trialSteed,
        active: { id: a.def.id, gilded: a.gilded, isTrial: a.isTrial },
        pitySr: st.pitySr,
        pitySsr: st.pitySsr,
        totalPulls: st.totalPulls,
        totalRides: st.totalRides,
        streak: st.streak,
        bestCombo: st.bestCombo,
        bestGrade: st.bestGrade,
        postcardsUnlocked: [...st.postcardsUnlocked],
        galaHosted: st.galaHosted,
        galaKind: st.galaKind,
        galaUntilS: st.galaUntilS,
      }
    },
    equip(id) {
      if (!st.owned[id]) return false
      st.equipped = id
      save()
      return true
    },
    wish(count) {
      const need = count === 3 ? PRICES.WISH_TRIPLE : PRICES.WISH_SINGLE
      const after = link.spendTickets(need, count === 3 ? 'carousel:wish-triple' : 'carousel:wish-single')
      if (after === null) return { ok: false, reason: 'insufficient_tickets', need, balance: link.balance() }
      const results: WishResult[] = []
      for (let i = 0; i < count; i++) results.push(pullOnce())
      save()
      return { ok: true, results, spent: need, balance: link.balance() }
    },
    rentTrial(id) {
      const def = steedById(id)
      if (!def) return { ok: false, reason: 'invalid_steed', need: 0, balance: link.balance() }
      if (st.owned[id]) {
        st.equipped = id
        save()
        return { ok: true, spent: 0, balance: link.balance(), trial: false }
      }
      if (def.rarity !== 'SSR' && def.rarity !== 'UR') return { ok: false, reason: 'invalid_steed', need: 0, balance: link.balance() }
      const after = link.spendTickets(PRICES.TRIAL_UR, 'carousel:trial')
      if (after === null) return { ok: false, reason: 'insufficient_tickets', need: PRICES.TRIAL_UR, balance: link.balance() }
      st.trialSteed = id
      save()
      return { ok: true, spent: PRICES.TRIAL_UR, balance: after, trial: true }
    },
    triggerGala(kind, nowS) {
      const need = kind === 'royal' ? PRICES.GALA_ROYAL : PRICES.GALA_LANTERN
      const after = link.spendTickets(need, `carousel:gala-${kind}`)
      if (after === null) return { ok: false, reason: 'insufficient_tickets', need, balance: link.balance() }
      st.galaKind = kind
      st.galaUntilS = nowS + GALA_DURATION_S[kind]
      st.galaHosted += 1
      if (kind === 'royal') {
        if (!st.postcardsUnlocked.includes('gilded')) st.postcardsUnlocked.push('gilded')
        unlock('merryland.carousel.gala')
      }
      save()
      return { ok: true, spent: need, balance: after, gala: galaAt(nowS) }
    },
    unlockPostcardStyle(style) {
      if (st.postcardsUnlocked.includes(style)) return { ok: true, spent: 0, balance: link.balance() }
      const after = link.spendTickets(PRICES.POSTCARD_GOLD, 'carousel:postcard')
      if (after === null) return { ok: false, reason: 'insufficient_tickets', need: PRICES.POSTCARD_GOLD, balance: link.balance() }
      st.postcardsUnlocked.push(style)
      save()
      return { ok: true, spent: PRICES.POSTCARD_GOLD, balance: after }
    },
    recordRideResult(score, maxCombo, grade, activeGalaKind) {
      const a = activeSteed()
      const achievements: string[] = []
      const base = GRADE_BASE[grade] ?? 0
      const reward = Math.floor(base * a.def.bonusMult * (1 + st.streak * 0.1) * GALA_MULT[activeGalaKind])
      if (reward > 0) link.grantTickets(reward, 'carousel:ride')
      const day = Math.floor(Date.now() / 86400000)
      st.streak = st.lastRideDay === day || st.lastRideDay === day - 1 ? Math.min(STREAK_MAX, st.streak + 1) : 1
      st.lastRideDay = day
      st.totalRides += 1
      st.bestCombo = Math.max(st.bestCombo, num(maxCombo, 0))
      if (GRADES.indexOf(grade) > GRADES.indexOf(st.bestGrade)) st.bestGrade = grade
      let newlyGilded = false
      const e = st.owned[a.def.id]
      if (e) {
        e.rides += 1
        e.bestScore = Math.max(e.bestScore, num(score, 0))
        if (e.rides >= GILD_RIDES || GRADES.indexOf(grade) >= GRADES.indexOf('S')) newlyGilded = gild(a.def.id, achievements)
      }
      st.trialSteed = null
      if (grade === 'SSS') unlock('merryland.carousel.sss', achievements)
      checkCollector(achievements)
      save()
      return { steedId: a.def.id, reward, balance: link.balance(), streak: st.streak, newlyGilded, achievements }
    },
    grantPreviewBonus(amount) {
      return link.grantTickets(amount, 'carousel:preview-topup')
    },
    activeGala: galaAt,
    activeSteed,
  }
}