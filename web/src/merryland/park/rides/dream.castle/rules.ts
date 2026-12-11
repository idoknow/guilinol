/**
 * 笑满天 · 梦幻城堡（dream.castle）商业与玩法纯逻辑（L0 · 零 THREE / DOM，Node 单测）。
 *
 * - 钱包一律走 GlolPlayLink（契约见 play/glol-link.ts：不足 → null 不扣）；本文件只拥有城堡档案
 *   （巡游纪录、徽章、里程碑、立体书、主题权、明信片编号与自定义祝福），持久化在 storage[CASTLE_STORAGE_KEY]。
 * - storage 为 null 或读写抛错只记内存；坏数据逐字段兜底；写盘前先与存储现值合并（计数取大、集合取并集），
 *   多页签同开不互相覆盖。
 * - 会话态（当前档位、立体书页码、本局音游状态、事件队列）离园 resetSession() 复位，档案与钱包保留。
 * - 事件经 drainEvents() 交给 3D / 粒子 / 音效层；本模块不碰任何渲染资源。
 */
import {
  BOOK_CHAPTERS,
  CASTLE_ANCHORS,
  CASTLE_STORAGE_KEY,
  CASTLE_THEMES,
  CUE_WINDOW,
  EMBLEM_MILESTONES,
  PASS_TIERS,
  STAR_CUES,
  STAR_EMBLEMS,
  TOUR_ACTS,
  type ActId,
  type EmblemId,
  type PassTierId,
  type PassTierSpec,
  type ThemeId,
} from './contract.ts'
import type { GlolPlayLink, LinkStorage } from '../../play/glol-link.ts'

export type CastleGrade = 'B' | 'A' | 'S' | 'SS' | 'SSS'

const GRADE_ORDER: readonly CastleGrade[] = ['B', 'A', 'S', 'SS', 'SSS']
const gradeRank = (g: CastleGrade | null): number => (g ? GRADE_ORDER.indexOf(g) : -1)

export const DEFAULT_WISH = '星辉落满桂林夜，梦幻永不散场'
/** 首通完赛 / 首通立体书各送这么多张体验金（引流消费闭环）。 */
export const FIRST_CLEAR_BONUS = 3
export const BOOK_COMPLETE_BONUS = 3
/** 二层高潮演出触发时刻（与首枚 climax 星轨节点对齐）。 */
const CLIMAX_S = STAR_CUES[6].timeS
/** 四幕降阶在 35 s 收完（29~35 s 走完 12 级右梯）。 */
const STAIR_DOWN_END_S = 35
const STAIR_COUNT = CASTLE_ANCHORS.stairs.count

export interface CastleProfile {
  visits: number
  bestScore: number
  bestGrade: CastleGrade | null
  emblems: EmblemId[]
  claimedMilestones: number[]
  bookSeen: number[]
  activeTheme: ThemeId
  sovereignUnlocked: boolean
  serialSeq: number
  customWish: string
}

export function defaultCastleProfile(): CastleProfile {
  return {
    visits: 0,
    bestScore: 0,
    bestGrade: null,
    emblems: [],
    claimedMilestones: [],
    bookSeen: [],
    activeTheme: 'champagne',
    sovereignUnlocked: false,
    serialSeq: 0,
    customWish: DEFAULT_WISH,
  }
}

const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0)
const nat = (v: unknown): number => Math.max(0, Math.floor(num(v)))
const clamp01 = (v: number): number => Math.min(1, Math.max(0, v))
const union = <T>(a: readonly T[], b: readonly T[]): T[] => [...new Set([...a, ...b])]

const THEME_IDS = CASTLE_THEMES.map(t => t.id)
const EMBLEM_IDS = STAR_EMBLEMS.map(e => e.id)
const MILESTONE_COUNTS = EMBLEM_MILESTONES.map(m => m.count)
const isTheme = (v: unknown): v is ThemeId => THEME_IDS.includes(v as ThemeId)
const isEmblem = (v: unknown): v is EmblemId => EMBLEM_IDS.includes(v as EmblemId)
const isGrade = (v: unknown): v is CastleGrade => GRADE_ORDER.includes(v as CastleGrade)
const isTier = (v: unknown): v is PassTierId => PASS_TIERS.some(t => t.id === v)
const themeSpec = (id: ThemeId) => CASTLE_THEMES.find(t => t.id === id)!
const tierSpec = (id: PassTierId): PassTierSpec => PASS_TIERS.find(t => t.id === id) ?? PASS_TIERS[0]

/** 稀世主题必须已加冕才允许保留（脏数据 / 降级版本兜底回香槟金）。 */
const gatedTheme = (theme: ThemeId, sovereignUnlocked: boolean): ThemeId =>
  themeSpec(theme).sovereignOnly && !sovereignUnlocked ? 'champagne' : theme

/** 坏数据逐字段兜底：不认识的 id 丢弃、计数取非负整数、主题按加冕权门禁。 */
export function parseCastleProfile(raw: string | null): CastleProfile {
  const d = defaultCastleProfile()
  let o: Record<string, unknown>
  try {
    const v: unknown = raw ? JSON.parse(raw) : null
    if (!v || typeof v !== 'object') return d
    o = v as Record<string, unknown>
  } catch {
    return d
  }
  const sovereignUnlocked = o.sovereignUnlocked === true
  const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : [])
  return {
    visits: nat(o.visits),
    bestScore: nat(o.bestScore),
    bestGrade: isGrade(o.bestGrade) ? o.bestGrade : null,
    emblems: [...new Set(arr(o.emblems).filter(isEmblem))],
    claimedMilestones: [...new Set(arr(o.claimedMilestones).filter((c): c is number => MILESTONE_COUNTS.includes(c as number)))],
    bookSeen: [...new Set(arr(o.bookSeen).filter((c): c is number => Number.isInteger(c) && (c as number) >= 0 && (c as number) < BOOK_CHAPTERS.length))],
    activeTheme: gatedTheme(isTheme(o.activeTheme) ? o.activeTheme : 'champagne', sovereignUnlocked),
    sovereignUnlocked,
    serialSeq: nat(o.serialSeq),
    customWish: typeof o.customWish === 'string' && o.customWish.trim() ? o.customWish : DEFAULT_WISH,
  }
}

/** 两份档案合并：计数取大、集合取并集、加冕权取或；主题 / 祝福优先保留非默认一侧。 */
const mergeProfile = (a: CastleProfile, b: CastleProfile): CastleProfile => {
  const sovereignUnlocked = a.sovereignUnlocked || b.sovereignUnlocked
  const theme = a.activeTheme !== 'champagne' ? a.activeTheme : b.activeTheme
  return {
    visits: Math.max(a.visits, b.visits),
    bestScore: Math.max(a.bestScore, b.bestScore),
    bestGrade: gradeRank(a.bestGrade) >= gradeRank(b.bestGrade) ? a.bestGrade : b.bestGrade,
    emblems: union(a.emblems, b.emblems),
    claimedMilestones: union(a.claimedMilestones, b.claimedMilestones),
    bookSeen: union(a.bookSeen, b.bookSeen),
    activeTheme: gatedTheme(theme, sovereignUnlocked),
    sovereignUnlocked,
    serialSeq: Math.max(a.serialSeq, b.serialSeq),
    customWish: a.customWish !== DEFAULT_WISH ? a.customWish : b.customWish,
  }
}

export interface PassResult {
  ok: boolean
  balance: number
  tier: PassTierId
  reason?: 'insufficient' | 'unknown'
}

export interface BookTurn {
  chapter: number
  bonusTickets: number
  newlyCompleted: boolean
}

export type CueState = 'pending' | 'perfect' | 'good' | 'miss'

export type StarHitResult =
  | { hit: false; ripple: true }
  | { hit: true; ripple: false; judgement: 'perfect' | 'good'; cueId: number; gained: number; combo: number; score: number }

export interface HitTally {
  perfect: number
  good: number
  miss: number
}

export interface MilestoneGrant {
  count: number
  reward: number
  title: string
}

export interface TourSummary {
  grade: CastleGrade
  score: number
  hits: HitTally
  maxCombo: number
  reward: number
  firstClearBonus: number
  visits: number
  isNewBest: boolean
  newEmblems: EmblemId[]
  milestones: MilestoneGrant[]
  toasts: string[]
  balance: number
}

/** 交给 3D / 粒子 / 音效层的一次性事件（drainEvents 消费即清空）。 */
export type CastleRuleEvent =
  | { type: 'sovereign-burst'; count: number }
  | { type: 'coin-upgrade'; tier: PassTierId }
  | { type: 'theme-change'; theme: ThemeId }
  | { type: 'firework-volley'; count: number }
  | { type: 'step-chime'; step: number; ascending: boolean }
  | { type: 'climax'; intense: boolean }

export interface CastleSession {
  activePass: PassTierId
  bookChapter: number
  touring: boolean
  act: ActId | null
  combo: number
  maxCombo: number
  score: number
  hits: HitTally
  cueStates: CueState[]
  climaxTriggered: boolean
}

export interface CastleRules {
  profile(): CastleProfile
  session(): CastleSession
  balance(): number
  selectPass(tier: PassTierId): PassResult
  selectTheme(theme: ThemeId): boolean
  demoVaultGrant(amount: number): number
  turnBook(): BookTurn
  beginTour(night: number): void
  stepTour(rideT: number, dt: number, night: number): void
  triggerStarHit(rideT: number): StarHitResult
  finishTour(night: number): TourSummary | null
  recordPostcard(wish?: string): { serial: string; unlocked: boolean }
  drainEvents(): CastleRuleEvent[]
  resetSession(): void
}

const readDisk = (storage: LinkStorage | null): string | null => {
  try {
    return storage ? storage.getItem(CASTLE_STORAGE_KEY) : null
  } catch {
    return null
  }
}

export function createCastleRules(link: GlolPlayLink, storage: LinkStorage | null = null): CastleRules {
  let p = parseCastleProfile(readDisk(storage))

  let activePass: PassTierId = 'standard'
  let bookChapter = 0
  let touring = false
  let tourNight = 0
  let act: ActId | null = null
  let cueStates: CueState[] = STAR_CUES.map(() => 'pending')
  let combo = 0
  let maxCombo = 0
  let score = 0
  let hits: HitTally = { perfect: 0, good: 0, miss: 0 }
  let climaxTriggered = false
  const stepTriggered = new Set<string>()
  const events: CastleRuleEvent[] = []
  let toasts: string[] = []
  let newEmblems: EmblemId[] = []
  let newMilestones: MilestoneGrant[] = []

  const save = () => {
    if (!storage) return
    const disk = parseCastleProfile(readDisk(storage))
    p = mergeProfile(p, disk)
    try {
      storage.setItem(CASTLE_STORAGE_KEY, JSON.stringify(p))
    } catch {
      /* 存不下只记内存 */
    }
  }

  const checkMilestones = () => {
    for (const m of EMBLEM_MILESTONES) {
      if (p.emblems.length < m.count || p.claimedMilestones.includes(m.count)) continue
      p.claimedMilestones.push(m.count)
      link.grantTickets(m.reward, `dream.castle:milestone-${m.count}`)
      newMilestones.push({ count: m.count, reward: m.reward, title: m.title })
      toasts.push(`图鉴里程碑「${m.title}」达成，+${m.reward} 券`)
    }
  }

  /** 解锁徽章（幂等）；顺带检查里程碑。调用方负责 save()。 */
  const unlockEmblem = (id: EmblemId): boolean => {
    if (p.emblems.includes(id)) return false
    p.emblems.push(id)
    link.achievement(`merryland.dreamCastle.emblem.${id}`)
    newEmblems.push(id)
    toasts.push(`解锁星辰徽章「${STAR_EMBLEMS.find(e => e.id === id)?.name ?? id}」`)
    checkMilestones()
    return true
  }

  const markSeen = (chapter: number) => {
    if (!p.bookSeen.includes(chapter)) p.bookSeen.push(chapter)
  }

  const fireStep = (step: number, ascending: boolean) => {
    const key = `${ascending ? 'u' : 'd'}${step}`
    if (stepTriggered.has(key)) return
    stepTriggered.add(key)
    events.push({ type: 'step-chime', step, ascending })
  }

  const clearTour = () => {
    touring = false
    act = null
    cueStates = STAR_CUES.map(() => 'pending')
    combo = 0
    maxCombo = 0
    score = 0
    hits = { perfect: 0, good: 0, miss: 0 }
    climaxTriggered = false
    stepTriggered.clear()
  }

  return {
    profile: () => JSON.parse(JSON.stringify(p)) as CastleProfile,
    session: () => ({
      activePass,
      bookChapter,
      touring,
      act,
      combo,
      maxCombo,
      score,
      hits: { ...hits },
      cueStates: [...cueStates],
      climaxTriggered,
    }),
    balance: () => link.balance(),

    selectPass(tier) {
      if (!isTier(tier)) return { ok: false, balance: link.balance(), tier: activePass, reason: 'unknown' }
      const spec = tierSpec(tier)
      if (spec.cost === 0 || activePass === tier) {
        activePass = tier
        return { ok: true, balance: link.balance(), tier }
      }
      const after = link.spendTickets(spec.cost, `dream.castle:${tier}`)
      if (after === null) return { ok: false, balance: link.balance(), tier: activePass, reason: 'insufficient' }
      activePass = tier
      if (tier === 'royal') unlockEmblem('royal_guest')
      if (tier === 'sovereign') {
        p.sovereignUnlocked = true
        unlockEmblem('castle_sovereign')
        events.push({ type: 'sovereign-burst', count: spec.fireworkCount })
        events.push({ type: 'coin-upgrade', tier })
      }
      save()
      return { ok: true, balance: after, tier }
    },

    selectTheme(theme) {
      if (!isTheme(theme)) return false
      if (themeSpec(theme).sovereignOnly && activePass !== 'sovereign' && !p.sovereignUnlocked) return false
      p.activeTheme = theme
      save()
      events.push({ type: 'theme-change', theme })
      return true
    },

    demoVaultGrant: amount => link.grantTickets(amount, 'dream.castle:demo-vault'),

    turnBook() {
      markSeen(bookChapter)
      bookChapter = (bookChapter + 1) % BOOK_CHAPTERS.length
      markSeen(bookChapter)
      let bonusTickets = 0
      let newlyCompleted = false
      if (p.bookSeen.length >= BOOK_CHAPTERS.length && !p.emblems.includes('book_scholar')) {
        newlyCompleted = true
        unlockEmblem('book_scholar')
        bonusTickets = BOOK_COMPLETE_BONUS
        link.grantTickets(BOOK_COMPLETE_BONUS, 'dream.castle:book-bonus')
        toasts.push(`四章读星完成，体验金 +${BOOK_COMPLETE_BONUS} 券`)
      }
      save()
      return { chapter: bookChapter, bonusTickets, newlyCompleted }
    },

    beginTour(night) {
      clearTour()
      touring = true
      tourNight = clamp01(num(night))
      act = 'courtyard'
      newEmblems = []
      newMilestones = []
      const spec = tierSpec(activePass)
      if (spec.cost > 0) events.push({ type: 'firework-volley', count: spec.fireworkCount })
    },

    stepTour(rideT, dt, night) {
      if (!touring) return
      tourNight = clamp01(num(night))
      act = TOUR_ACTS.filter(a => rideT >= a.startS).at(-1)?.id ?? 'courtyard'
      const ascent = TOUR_ACTS[1]
      const finale = TOUR_ACTS[3]
      if (rideT >= ascent.startS && rideT < ascent.endS) {
        fireStep(Math.min(STAIR_COUNT - 1, Math.floor(((rideT - ascent.startS) / (ascent.endS - ascent.startS)) * STAIR_COUNT)), true)
      } else if (rideT >= finale.startS && rideT < STAIR_DOWN_END_S) {
        fireStep(STAIR_COUNT - 1 - Math.min(STAIR_COUNT - 1, Math.floor(((rideT - finale.startS) / (STAIR_DOWN_END_S - finale.startS)) * STAIR_COUNT)), false)
      }
      STAR_CUES.forEach((cue, i) => {
        if (cueStates[i] === 'pending' && rideT > cue.timeS + CUE_WINDOW.goodS) {
          cueStates[i] = 'miss'
          hits.miss++
          combo = 0
        }
      })
      // 到达二层高潮节点（22.8 s）即保证触发一次；连击 ≥ 3 是同刻的另一条充分路径。
      if (!climaxTriggered && rideT >= CLIMAX_S) {
        climaxTriggered = true
        events.push({ type: 'climax', intense: activePass === 'sovereign' || tourNight >= 0.5 })
      }
    },

    triggerStarHit(rideT) {
      const ripple = { hit: false, ripple: true } as const
      if (!touring) return ripple
      let best = -1
      let bestD = Infinity
      cueStates.forEach((s, i) => {
        if (s !== 'pending') return
        const d = Math.abs(rideT - STAR_CUES[i].timeS)
        if (d < bestD) {
          bestD = d
          best = i
        }
      })
      if (best < 0 || bestD > CUE_WINDOW.goodS) return ripple
      const cue = STAR_CUES[best]
      const mul = tierSpec(activePass).scoreMul
      const judgement = bestD <= CUE_WINDOW.perfectS ? 'perfect' : 'good'
      const gained = judgement === 'perfect' ? Math.round(150 * mul * (1 + combo * 0.1)) : Math.round(90 * mul)
      score += gained
      combo++
      maxCombo = Math.max(maxCombo, combo)
      cueStates[best] = judgement
      hits[judgement]++
      let dirty = false
      if (best <= 2) dirty = unlockEmblem('fountain_wish') || dirty
      if (combo >= 6) dirty = unlockEmblem('combo_maestro') || dirty
      if (cue.climax) events.push({ type: 'firework-volley', count: tierSpec(activePass).fireworkCount })
      if (dirty) save()
      return { hit: true, ripple: false, judgement, cueId: cue.id, gained, combo, score }
    },

    finishTour(night) {
      if (!touring) return null
      const n = clamp01(num(night))
      const spec = tierSpec(activePass)
      const hitCount = hits.perfect + hits.good
      const grade: CastleGrade =
        hitCount >= STAR_CUES.length && hits.perfect >= 7 ? 'SSS' : hitCount >= 8 ? 'SS' : hitCount >= 6 ? 'S' : hitCount >= 3 ? 'A' : 'B'
      const firstClear = p.visits === 0
      const reward = grade === 'SSS' ? spec.rewardSss : spec.rewardClear
      link.grantTickets(reward, 'dream.castle:tour-reward')
      toasts.push(`巡游结算「${grade}」+${reward} 券`)
      let firstClearBonus = 0
      if (firstClear) {
        firstClearBonus = FIRST_CLEAR_BONUS
        link.grantTickets(FIRST_CLEAR_BONUS, 'dream.castle:first-clear')
        toasts.push(`首次完赛体验金 +${FIRST_CLEAR_BONUS} 券`)
      }
      p.visits++
      const isNewBest = score > p.bestScore
      p.bestScore = Math.max(p.bestScore, score)
      if (gradeRank(grade) > gradeRank(p.bestGrade)) p.bestGrade = grade
      unlockEmblem('first_star')
      unlockEmblem(n >= 0.5 ? 'night_aurora' : 'day_radiance')
      if (gradeRank(grade) >= gradeRank('S')) unlockEmblem('grade_s')
      if (grade === 'SSS') unlockEmblem('grade_sss')
      if (p.visits >= 3) unlockEmblem('triple_return')
      const summary: TourSummary = {
        grade,
        score,
        hits: { ...hits },
        maxCombo,
        reward,
        firstClearBonus,
        visits: p.visits,
        isNewBest,
        newEmblems: [...newEmblems],
        milestones: [...newMilestones],
        toasts: [...toasts],
        balance: link.balance(),
      }
      toasts = []
      newEmblems = []
      newMilestones = []
      clearTour()
      // 防误连扣：下一局预选回免费档；加冕换来的主题权保留。
      activePass = 'standard'
      save()
      return summary
    },

    recordPostcard(wish) {
      p.serialSeq++
      const serial = `MLD-DC-${String(p.serialSeq).padStart(4, '0')}`
      if (typeof wish === 'string' && wish.trim()) p.customWish = wish.trim()
      const unlocked = unlockEmblem('postcard_artist')
      save()
      return { serial, unlocked }
    },

    drainEvents: () => events.splice(0, events.length),

    resetSession() {
      activePass = 'standard'
      bookChapter = 0
      tourNight = 0
      clearTour()
      events.length = 0
      toasts = []
      newEmblems = []
      newMilestones = []
    },
  }
}