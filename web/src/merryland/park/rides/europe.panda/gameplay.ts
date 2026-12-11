/**
 * 熊猫城堡（europe.panda）核心玩法逻辑引擎（L0 · 纯逻辑 · 零 THREE / 零 DOM，Node 可直接单测）。
 *
 * 《幻境星钥大寻宝 & 皇家祈愿大典》：36 秒三幕剧实时互动 + 藏品抽卡保底 + 奖券消费闭环 + 每日叩门连签。
 * 随机全部走传入 seed 的 mulberry32，可复现；奖券 / 成就只经 GlolPlayLink，本模块不碰钱包存储。
 */
import type { GlolPlayLink } from '../../play/glol-link.ts'
import type { StampStorage } from '../../play/stamps.ts'

// ── 消费与返奖配置 ─────────────────────────────────────────────────────────

export const PANDA_ECONOMY = {
  /** 金竹贵宾密匙 · 皇家星耀场（奖券）。 */
  VIP_PASS_COST: 5,
  /** 星运加护签：结算多抽 1 枚藏品且保底 +1（奖券）。 */
  BLESSING_COST: 3,
  /** 永久解锁单款限定烫金画报相框（奖券）。 */
  FRAME_COST: 2,
  /** 每日首次叩响玉竹机关亭赠券。 */
  KNOCK_DAILY_REWARD: 3,
  /** 5 抽保底必出 SSR（或 UR）。 */
  PITY_SSR: 5,
  /** 15 抽保底必出隐藏神话 UR。 */
  PITY_UR: 15,
  /** 单局按表现返券；VIP 额外 +2。 */
  REWARD_BY_GRADE: { B: 2, A: 4, S: 6, SSS: 10 },
  /** 连续打卡第 1/3/7 天阶梯奖（当日首局结算发放）。 */
  STREAK_BONUS: { d1: 1, d3: 4, d7: 10 },
} as const

export type PandaGrade = keyof typeof PANDA_ECONOMY.REWARD_BY_GRADE
export type PandaRarity = 'R' | 'SR' | 'SSR' | 'UR'

// ── 8 款皇家藏品徽章 ───────────────────────────────────────────────────────

export interface PandaRelic {
  readonly id: string
  readonly name: string
  readonly rarity: PandaRarity
  /** 藏品小传（≤18 字诗意短句）。 */
  readonly title: string
  /** 2D Canvas 几何徽章绘制代号。 */
  readonly motif: 'bamboo-bell' | 'brass-key' | 'clock-gear' | 'mirror-moon' | 'lijiang-mist' | 'jade-prince' | 'camellia-princess' | 'astral-sovereign'
  readonly palette: readonly [string, string]
}

export const PANDA_RELICS: readonly PandaRelic[] = [
  { id: 'bamboo-bell', name: '翠竹风铃印', rarity: 'R', title: '一节竹风，摇落满廊星子', motif: 'bamboo-bell', palette: ['#4c8a58', '#d9ecc4'] },
  { id: 'brass-key', name: '黄铜星钥印', rarity: 'R', title: '旧钥齿间，藏着城堡晨光', motif: 'brass-key', palette: ['#b98a3e', '#f4e3b2'] },
  { id: 'clock-gear', name: '四点钟楼印', rarity: 'R', title: '齿轮轻咬，四点整的童话', motif: 'clock-gear', palette: ['#8a6a4f', '#e8d5b5'] },
  { id: 'mirror-moon', name: '三生月轮镜', rarity: 'SR', title: '镜照三生，月轮为你停转', motif: 'mirror-moon', palette: ['#5a6fa8', '#dfe6ff'] },
  { id: 'lijiang-mist', name: '漓江烟雨扇', rarity: 'SR', title: '一扇烟雨，收尽漓江青黛', motif: 'lijiang-mist', palette: ['#4f7d8c', '#d3e9e4'] },
  { id: 'jade-prince', name: '圆宝亲王御玺', rarity: 'SSR', title: '圆宝执玺，竹林皆称殿下', motif: 'jade-prince', palette: ['#2e7d5b', '#ffe9a8'] },
  { id: 'camellia-princess', name: '竹韵公主花冠', rarity: 'SSR', title: '山茶为冠，竹韵作她裙裾', motif: 'camellia-princess', palette: ['#b04a6e', '#ffd9e6'] },
  { id: 'astral-sovereign', name: '极光九霄熊猫神', rarity: 'UR', title: '九霄垂极光，神熊猫俯瞰人间', motif: 'astral-sovereign', palette: ['#3d3a7c', '#8ef0dc'] },
]

const RELIC_BY_ID = new Map(PANDA_RELICS.map(r => [r.id, r]))
const RARITY_RANK: Record<PandaRarity, number> = { R: 0, SR: 1, SSR: 2, UR: 3 }

// ── 限定烫金画报相框 ───────────────────────────────────────────────────────

export interface PandaFrame {
  readonly id: string
  readonly name: string
  readonly cost: number
}

export const PANDA_FRAMES: readonly PandaFrame[] = [
  { id: 'classic', name: '瓷白珐琅经典框', cost: 0 },
  { id: 'royal-gold', name: '帝王鎏金夜宴框', cost: PANDA_ECONOMY.FRAME_COST },
  { id: 'guilin-jade', name: '桂林烟雨竹韵框', cost: PANDA_ECONOMY.FRAME_COST },
  { id: 'aurora-crown', name: '极光九霄星穹框', cost: PANDA_ECONOMY.FRAME_COST },
]

const FRAME_IDS = new Set(PANDA_FRAMES.map(f => f.id))

// ── 12 条熊猫灵签 ──────────────────────────────────────────────────────────

export interface PandaFortune {
  readonly tier: '上上签' | '大吉签' | '福禄签'
  /** 诗句 12–16 字。 */
  readonly verse: string
  /** 俏皮游园小解 12–18 字。 */
  readonly tip: string
}

export const PANDA_FORTUNES: readonly PandaFortune[] = [
  { tier: '上上签', verse: '漓江作带簪青峰，星钥入怀万事通', tip: '今日手气极旺，先去螺旋廊试试金窗' },
  { tier: '上上签', verse: '竹影摇金满画楼，圆宝替你守城头', tip: '亲王罩着你，贵宾场放心开' },
  { tier: '上上签', verse: '三生镜里月重圆，极光垂落在肩前', tip: '魔镜大共鸣别眨眼，完美窗口在等你' },
  { tier: '大吉签', verse: '钟楼四点风正好，铜钥轻转福门开', tip: '共鸣节奏放慢半拍，反而更准' },
  { tier: '大吉签', verse: '烟雨一扇收青黛，半步悠闲半步财', tip: '连击断了别慌，下一枚星钥更亮' },
  { tier: '大吉签', verse: '翠竹风铃报喜来，奖券落袋响叮当', tip: '叩门赠券记得领，过期不候哦' },
  { tier: '大吉签', verse: '城堡红顶映朝阳，星耀场内你称王', tip: '星耀场双倍积分，冲顶级就趁现在' },
  { tier: '福禄签', verse: '竹马绕廊三五圈，福禄悄悄跟身后', tip: '多坐一圈不亏，藏品保底在涨' },
  { tier: '福禄签', verse: '桂花香里许个愿，加护签上星子眠', tip: '星运加护签多抽一枚，稳赚' },
  { tier: '福禄签', verse: '玉竹亭前叩三声，小熊猫探头应你名', tip: '每天首叩有赠券，连签更香' },
  { tier: '福禄签', verse: '山水为凭城为证，此行欢喜不落空', tip: '战绩画报存一张，七日后再看会笑' },
  { tier: '福禄签', verse: '星尘涟漪也是诗，空按一声不算迟', tip: '手滑没关系，涟漪不扣连击' },
]

// ── 可复现随机 ─────────────────────────────────────────────────────────────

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

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v))
const int = (v: unknown, lo: number, hi: number, fallback: number): number =>
  typeof v === 'number' && Number.isFinite(v) ? clamp(Math.floor(v), lo, hi) : fallback

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/
const isDay = (v: unknown): v is string => typeof v === 'string' && DAY_RE.test(v)

function localDay(): string {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

function prevDay(day: string): string {
  const t = Date.parse(`${day}T00:00:00Z`) - 86400000
  return new Date(t).toISOString().slice(0, 10)
}

// ── 持久化档案 ─────────────────────────────────────────────────────────────

export const PANDA_VAULT_KEY = 'mld.panda.vault.v1'

export interface PandaVaultState {
  rides: number
  bestScore: number
  bestCombo: number
  vipShows: number
  pitySsr: number
  pityUr: number
  relics: Record<string, number>
  unlockedFrames: string[]
  selectedFrame: string
  streakDays: number
  lastVisitDay: string | null
  lastKnockDay: string | null
  /** 当日首局连签奖只发一次。 */
  lastSettleDay: string | null
  serialSeq: number
}

export interface PandaVaultSnapshot extends PandaVaultState {
  readonly collectionGot: number
  readonly collectionTotal: number
  readonly nextSsrIn: number
  readonly nextUrIn: number
}

export interface PandaDrawResult {
  readonly relic: PandaRelic
  readonly isNew: boolean
  readonly count: number
  readonly serial: string
}

export interface PandaKnockResult {
  readonly firstToday: boolean
  readonly granted: number
  readonly streakDays: number
  /** 当日首局结算将发放的连签阶梯奖（0 = 非阶梯日）。 */
  readonly streakBonus: number
  readonly fortune: PandaFortune
}

export interface PandaSpendResult {
  readonly ok: boolean
  readonly balance: number
  readonly need?: number
  readonly already?: boolean
}

export interface PandaShowSummary {
  readonly score: number
  readonly maxCombo: number
  readonly hits: number
  readonly perfects: number
  readonly goods: number
  readonly misses: number
  readonly totalNodes: number
  readonly accuracy: number
  readonly feverTriggered: boolean
  readonly grade: PandaGrade
}

export interface PandaRunReceipt {
  readonly score: number
  readonly grade: PandaGrade
  readonly maxCombo: number
  readonly hits: number
  readonly perfects: number
  readonly goods: number
  readonly misses: number
  readonly totalNodes: number
  readonly accuracy: number
  readonly vip: boolean
  readonly blessed: boolean
  readonly tickets: number
  readonly baseTickets: number
  readonly vipBonus: number
  readonly streakBonus: number
  readonly draws: readonly PandaDrawResult[]
  readonly topRelic: PandaRelic
  readonly topSerial: string
  /** 本局新解锁的成就 id。 */
  readonly achievements: readonly string[]
  readonly frameId: string
  readonly streakDays: number
  readonly rides: number
  readonly balance: number
}

export interface PandaVault {
  snapshot(): PandaVaultSnapshot
  canDailyKnock(): boolean
  recordKnock(link: GlolPlayLink, seed: number): PandaKnockResult
  buyVipPass(link: GlolPlayLink): PandaSpendResult
  buyBlessing(link: GlolPlayLink): PandaSpendResult
  unlockFrame(frameId: string, link: GlolPlayLink): PandaSpendResult
  selectFrame(frameId: string): boolean
  drawRelic(vip: boolean, seed: number): PandaDrawResult
  settleRun(summary: PandaShowSummary, opts: { vip: boolean; blessed: boolean; seed: number }, link: GlolPlayLink): PandaRunReceipt
}

const SERIAL_START = 1024
const serialOf = (seq: number) => `PD-${String(seq).padStart(6, '0')}`

function freshState(): PandaVaultState {
  return {
    rides: 0, bestScore: 0, bestCombo: 0, vipShows: 0, pitySsr: 0, pityUr: 0,
    relics: {}, unlockedFrames: ['classic'], selectedFrame: 'classic',
    streakDays: 0, lastVisitDay: null, lastKnockDay: null, lastSettleDay: null,
    serialSeq: SERIAL_START,
  }
}

function parseState(raw: string | null): PandaVaultState {
  const s = freshState()
  if (!raw) return s
  let v: unknown
  try {
    v = JSON.parse(raw)
  } catch {
    return s
  }
  if (!v || typeof v !== 'object') return s
  const o = v as Record<string, unknown>
  s.rides = int(o.rides, 0, Number.MAX_SAFE_INTEGER, 0)
  s.bestScore = int(o.bestScore, 0, Number.MAX_SAFE_INTEGER, 0)
  s.bestCombo = int(o.bestCombo, 0, 1024, 0)
  s.vipShows = int(o.vipShows, 0, Number.MAX_SAFE_INTEGER, 0)
  s.pitySsr = int(o.pitySsr, 0, PANDA_ECONOMY.PITY_SSR - 1, 0)
  s.pityUr = int(o.pityUr, 0, PANDA_ECONOMY.PITY_UR - 1, 0)
  if (o.relics && typeof o.relics === 'object') {
    for (const [id, n] of Object.entries(o.relics as Record<string, unknown>)) {
      if (RELIC_BY_ID.has(id)) {
        const c = int(n, 0, Number.MAX_SAFE_INTEGER, 0)
        if (c > 0) s.relics[id] = c
      }
    }
  }
  if (Array.isArray(o.unlockedFrames)) {
    for (const f of o.unlockedFrames) if (typeof f === 'string' && FRAME_IDS.has(f) && !s.unlockedFrames.includes(f)) s.unlockedFrames.push(f)
  }
  if (typeof o.selectedFrame === 'string' && s.unlockedFrames.includes(o.selectedFrame)) s.selectedFrame = o.selectedFrame
  s.streakDays = int(o.streakDays, 0, 100000, 0)
  s.lastVisitDay = isDay(o.lastVisitDay) ? o.lastVisitDay : null
  s.lastKnockDay = isDay(o.lastKnockDay) ? o.lastKnockDay : null
  s.lastSettleDay = isDay(o.lastSettleDay) ? o.lastSettleDay : null
  s.serialSeq = int(o.serialSeq, SERIAL_START, Number.MAX_SAFE_INTEGER - 1, SERIAL_START)
  return s
}

export function createPandaVault(storage: StampStorage | null, nowDateFn: () => string = localDay): PandaVault {
  let state: PandaVaultState = freshState()
  try {
    state = parseState(storage ? storage.getItem(PANDA_VAULT_KEY) : null)
  } catch {
    /* 读异常静默回落内存 */
  }
  const save = () => {
    if (!storage) return
    try {
      storage.setItem(PANDA_VAULT_KEY, JSON.stringify(state))
    } catch {
      /* 写异常静默回落内存 */
    }
  }

  const streakBonusFor = (days: number): number =>
    days === 1 ? PANDA_ECONOMY.STREAK_BONUS.d1 : days === 3 ? PANDA_ECONOMY.STREAK_BONUS.d3 : days === 7 ? PANDA_ECONOMY.STREAK_BONUS.d7 : 0

  /** 今日首次造访则推进连签；返回当前连签天数。 */
  const touchVisit = (): number => {
    const today = nowDateFn()
    if (state.lastVisitDay !== today) {
      state.streakDays = state.lastVisitDay === prevDay(today) ? state.streakDays + 1 : 1
      state.lastVisitDay = today
    }
    return state.streakDays
  }

  const pickRelic = (rarity: PandaRarity, rng: () => number): PandaRelic => {
    const pool = PANDA_RELICS.filter(r => r.rarity === rarity)
    return pool[Math.min(pool.length - 1, Math.floor(rng() * pool.length))]!
  }

  const drawRelic = (vip: boolean, seed: number): PandaDrawResult => {
    const rng = mulberry32(seed)
    let rarity: PandaRarity
    if (state.pityUr >= PANDA_ECONOMY.PITY_UR - 1) {
      rarity = 'UR'
    } else if (state.pitySsr >= PANDA_ECONOMY.PITY_SSR - 1) {
      rarity = 'SSR'
    } else {
      const roll = rng()
      const urP = vip ? 0.03 : 0.01
      const ssrP = vip ? 0.1 : 0.07
      rarity = roll < urP ? 'UR' : roll < urP + ssrP ? 'SSR' : roll < urP + ssrP + 0.25 ? 'SR' : 'R'
    }
    const relic = pickRelic(rarity, rng)
    if (rarity === 'UR') {
      state.pityUr = 0
      state.pitySsr = 0
    } else if (rarity === 'SSR') {
      state.pitySsr = 0
      state.pityUr = Math.min(PANDA_ECONOMY.PITY_UR - 1, state.pityUr + 1)
    } else {
      state.pitySsr = Math.min(PANDA_ECONOMY.PITY_SSR - 1, state.pitySsr + 1)
      state.pityUr = Math.min(PANDA_ECONOMY.PITY_UR - 1, state.pityUr + 1)
    }
    const isNew = !(state.relics[relic.id] > 0)
    state.relics[relic.id] = (state.relics[relic.id] ?? 0) + 1
    state.serialSeq += 1
    save()
    return { relic, isNew, count: state.relics[relic.id]!, serial: serialOf(state.serialSeq) }
  }

  const spend = (cost: number, reason: string, link: GlolPlayLink): PandaSpendResult => {
    const balance = link.spendTickets(cost, reason)
    return balance === null ? { ok: false, balance: link.balance(), need: cost } : { ok: true, balance }
  }

  return {
    snapshot: () => ({
      ...state,
      relics: { ...state.relics },
      unlockedFrames: [...state.unlockedFrames],
      collectionGot: Object.keys(state.relics).length,
      collectionTotal: PANDA_RELICS.length,
      nextSsrIn: PANDA_ECONOMY.PITY_SSR - state.pitySsr,
      nextUrIn: PANDA_ECONOMY.PITY_UR - state.pityUr,
    }),

    canDailyKnock: () => state.lastKnockDay !== nowDateFn(),

    recordKnock(link, seed) {
      const today = nowDateFn()
      const firstToday = state.lastKnockDay !== today
      let granted = 0
      if (firstToday) {
        granted = PANDA_ECONOMY.KNOCK_DAILY_REWARD
        link.grantTickets(granted, 'panda.knock')
        state.lastKnockDay = today
      }
      const streakDays = touchVisit()
      save()
      const rng = mulberry32(seed)
      const fortune = PANDA_FORTUNES[Math.min(PANDA_FORTUNES.length - 1, Math.floor(rng() * PANDA_FORTUNES.length))]!
      return { firstToday, granted, streakDays, streakBonus: streakBonusFor(streakDays), fortune }
    },

    buyVipPass(link) {
      const r = spend(PANDA_ECONOMY.VIP_PASS_COST, 'panda.vip', link)
      if (r.ok) {
        state.vipShows += 1
        if (!state.unlockedFrames.includes('royal-gold')) state.unlockedFrames.push('royal-gold')
        save()
      }
      return r
    },

    buyBlessing: link => spend(PANDA_ECONOMY.BLESSING_COST, 'panda.blessing', link),

    unlockFrame(frameId, link) {
      if (!FRAME_IDS.has(frameId)) return { ok: false, balance: link.balance(), need: PANDA_ECONOMY.FRAME_COST }
      if (state.unlockedFrames.includes(frameId)) {
        state.selectedFrame = frameId
        save()
        return { ok: true, balance: link.balance(), already: true }
      }
      const r = spend(PANDA_ECONOMY.FRAME_COST, 'panda.frame', link)
      if (r.ok) {
        state.unlockedFrames.push(frameId)
        state.selectedFrame = frameId
        save()
      }
      return r
    },

    selectFrame(frameId) {
      if (!state.unlockedFrames.includes(frameId)) return false
      state.selectedFrame = frameId
      save()
      return true
    },

    drawRelic,

    settleRun(summary, opts, link) {
      const today = nowDateFn()
      const streakDays = touchVisit()
      state.rides += 1
      state.bestScore = Math.max(state.bestScore, summary.score)
      state.bestCombo = Math.max(state.bestCombo, summary.maxCombo)

      const baseTickets = PANDA_ECONOMY.REWARD_BY_GRADE[summary.grade]
      const vipBonus = opts.vip ? 2 : 0
      const firstToday = state.lastSettleDay !== today
      const streakBonus = firstToday ? streakBonusFor(streakDays) : 0
      if (firstToday) state.lastSettleDay = today
      const tickets = baseTickets + vipBonus + streakBonus
      link.grantTickets(tickets, 'panda.run')

      // 加护签：多抽 1 枚，额外那一抽同样推进保底计数（保底 +1）。
      const draws: PandaDrawResult[] = [drawRelic(opts.vip, opts.seed)]
      if (opts.blessed) draws.push(drawRelic(opts.vip, (opts.seed + 0x9e3779b9) | 0))

      const achievements: string[] = []
      const unlock = (id: string) => {
        if (link.achievement(id)) achievements.push(id)
      }
      unlock('merryland.panda.first')
      if (summary.grade === 'SSS') unlock('merryland.panda.sss')
      if (opts.vip) unlock('merryland.panda.vip')
      if (draws.some(d => d.relic.rarity === 'UR')) unlock('merryland.panda.ur')

      if (state.vipShows > 0 && !state.unlockedFrames.includes('royal-gold')) state.unlockedFrames.push('royal-gold')
      save()

      let top = draws[0]!
      for (const d of draws) if (RARITY_RANK[d.relic.rarity] > RARITY_RANK[top.relic.rarity]) top = d
      return {
        score: summary.score, grade: summary.grade, maxCombo: summary.maxCombo,
        hits: summary.hits, perfects: summary.perfects, goods: summary.goods, misses: summary.misses,
        totalNodes: summary.totalNodes, accuracy: summary.accuracy,
        vip: opts.vip, blessed: opts.blessed,
        tickets, baseTickets, vipBonus, streakBonus,
        draws, topRelic: top.relic, topSerial: top.serial,
        achievements, frameId: state.selectedFrame, streakDays, rides: state.rides,
        balance: link.balance(),
      }
    },
  }
}

// ── 36 秒三幕剧实时互动引擎 ────────────────────────────────────────────────

export type StarNodeState = 'pending' | 'active' | 'perfect' | 'good' | 'missed'

export interface StarNode {
  readonly id: string
  readonly kind: 'orb' | 'mirror'
  readonly mirrorIndex?: 0 | 1 | 2
  /** 黄金共鸣时刻（秒）。 */
  readonly hitT: number
  /** 城堡局部坐标：全部收在塔心半径 ≤ 0.95 m 或魔镜墙前，离螺旋坡净空 ≥ 0.6 m。 */
  readonly pos: readonly [number, number, number]
  /** 推荐聚焦相位。 */
  readonly targetAim: number
  state: StarNodeState
  hitAt: number | null
}

export type PandaShowEvent =
  | { type: 'spawn'; node: StarNode }
  | { type: 'miss'; node: StarNode }
  | { type: 'fever' }
  | { type: 'act'; act: number; title: string }
  | { type: 'photo-moment'; rideT: number }

export type PandaTriggerResult =
  | { hit: true; grade: 'perfect' | 'good'; node: StarNode; delta: number; points: number; combo: number; focused: boolean; feverTriggered: boolean }
  | { hit: false; ripple: boolean }

export interface PandaShow {
  readonly nodes: readonly StarNode[]
  readonly duration: number
  readonly vip: boolean
  readonly act: number
  readonly aimX: number
  readonly aimY: number
  readonly combo: number
  readonly score: number
  readonly fever: number
  readonly feverActive: boolean
  readonly auroraIntensity: number
  readonly focused: boolean
  setAim(axisX: number, axisY: number, dt: number): void
  step(rideT: number, dt: number): PandaShowEvent[]
  trigger(rideT: number): PandaTriggerResult
  summary(): PandaShowSummary
}

export const PANDA_ACT_TITLES = ['竹影寻光', '三生魔镜', '沐光凯旋'] as const

const SPAWN_LEAD = 1.8
const HIT_WINDOW = 0.55
const PERFECT_WINDOW = 0.22
const FOCUS_TOLERANCE = 0.35
const EMPTY_COOLDOWN = 0.18
const FEVER_THRESHOLD = 0.65
/** 第二幕三生魔镜巅峰共鸣 + 极光绽放的高潮抓帧时刻（全程仅 1 次）。 */
const PHOTO_T = 21.9

const comboMult = (combo: number): number => (combo >= 12 ? 4 : combo >= 8 ? 3 : combo >= 5 ? 2 : combo >= 3 ? 1.5 : 1)

/** 三幕节点表：hitT / 局部坐标固定（净空核算见接口注释），targetAim 由 seed 决定。 */
function buildNodes(rng: () => number): StarNode[] {
  const nodes: StarNode[] = []
  const orb = (act: number, i: number, hitT: number, y: number, angle: number, radius: number) => {
    nodes.push({
      id: `orb-${act}-${i}`, kind: 'orb', hitT,
      pos: [radius * Math.cos(angle), y, -0.12 + radius * Math.sin(angle)],
      targetAim: rng() * 1.3 - 0.65, state: 'pending', hitAt: null,
    })
  }
  // 第一幕 竹影寻光：4 枚环廊翡翠星钥（塔心低空）。
  const act0 = [3.2, 5.6, 8.0, 10.4]
  act0.forEach((hitT, i) => orb(0, i, hitT, 1.1 + i * 0.24, i * 1.7 + 0.4, 0.85))
  // 第二幕 三生魔镜：5 枚星钥 + 左 / 右 / 中三镜黄金终极共振。
  const act1 = [13.2, 14.6, 17.2, 20.2, 23.0]
  act1.forEach((hitT, i) => orb(1, i, hitT, 2.15 + i * 0.2, i * 2.2 + 1.1, 0.9))
  const mirrors: ReadonlyArray<readonly [number, 0 | 1 | 2, number, number]> = [
    [15.5, 0, -1.15, 2.05], [18.5, 1, 1.15, 2.05], [21.5, 2, 0, 2.35],
  ]
  for (const [hitT, mirrorIndex, x, y] of mirrors) {
    nodes.push({ id: `mirror-${mirrorIndex}`, kind: 'mirror', mirrorIndex, hitT, pos: [x, y, -3.05], targetAim: rng() * 1.3 - 0.65, state: 'pending', hitAt: null })
  }
  // 第三幕 沐光凯旋：3 枚凯旋星钥（顶层横桥视野）。
  const act2 = [26.2, 29.2, 32.0]
  act2.forEach((hitT, i) => orb(2, i, hitT, 3.3 + i * 0.2, i * 2.4 + 2.0, 0.8))
  nodes.sort((a, b) => a.hitT - b.hitT)
  return nodes
}

export function createPandaShow(opts: { vip: boolean; blessed: boolean; seed: number; duration?: number }): PandaShow {
  const duration = opts.duration ?? 36
  const scale = duration / 36
  const nodes = buildNodes(mulberry32(opts.seed))
  if (scale !== 1) {
    for (const n of nodes) (n as { hitT: number }).hitT = n.hitT * scale
  }

  let aimX = 0, aimY = 0
  let combo = 0, maxCombo = 0, score = 0, fever = 0
  let feverActive = false, feverEver = false, feverAnnounced = false
  let auroraIntensity = 0
  let act = -1
  let hits = 0, perfects = 0, goods = 0, misses = 0
  let photoDone = false
  let lastEmptyT = -Infinity
  let focused = false

  const actOf = (rideT: number) => (rideT < 12 * scale ? 0 : rideT < 24 * scale ? 1 : 2)

  const nearestHittable = (rideT: number): StarNode | null => {
    let best: StarNode | null = null
    let bestD = Infinity
    for (const n of nodes) {
      if (n.state !== 'active') continue
      const d = Math.abs(rideT - n.hitT)
      if (d <= HIT_WINDOW && d < bestD) {
        best = n
        bestD = d
      }
    }
    return best
  }

  const igniteFever = (): boolean => {
    if (feverActive) return false
    feverActive = true
    feverEver = true
    return true
  }

  return {
    nodes, duration, vip: opts.vip,
    get act() { return Math.max(0, act) },
    get aimX() { return aimX },
    get aimY() { return aimY },
    get combo() { return combo },
    get score() { return score },
    get fever() { return fever },
    get feverActive() { return feverActive },
    get auroraIntensity() { return auroraIntensity },
    get focused() { return focused },

    setAim(axisX, axisY, dt) {
      aimX = clamp(aimX + clamp(axisX, -1, 1) * 1.7 * dt, -1, 1)
      aimY = clamp(aimY + clamp(axisY, -1, 1) * 1.2 * dt, -1, 1)
    },

    step(rideT, dt) {
      const events: PandaShowEvent[] = []
      const nowAct = actOf(rideT)
      if (nowAct !== act) {
        act = nowAct
        events.push({ type: 'act', act, title: PANDA_ACT_TITLES[act]! })
      }
      for (const n of nodes) {
        if (n.state === 'pending' && rideT >= n.hitT - SPAWN_LEAD && rideT <= n.hitT + HIT_WINDOW) {
          n.state = 'active'
          events.push({ type: 'spawn', node: n })
        }
        if ((n.state === 'active' || n.state === 'pending') && rideT > n.hitT + HIT_WINDOW) {
          n.state = 'missed'
          misses += 1
          combo = 0
          events.push({ type: 'miss', node: n })
        }
      }
      if (!feverActive && (fever >= FEVER_THRESHOLD || (opts.vip && rideT >= 12 * scale))) igniteFever()
      if (feverActive && !feverAnnounced) {
        feverAnnounced = true
        events.push({ type: 'fever' })
      }
      const target = nearestHittable(rideT)
      focused = target !== null && Math.abs(aimX - target.targetAim) <= FOCUS_TOLERANCE
      if (!photoDone && rideT >= PHOTO_T * scale) {
        photoDone = true
        events.push({ type: 'photo-moment', rideT })
      }
      const auroraTarget = feverActive ? 1 : fever * 0.35
      auroraIntensity += (auroraTarget - auroraIntensity) * Math.min(1, dt * 2.5)
      return events
    },

    trigger(rideT) {
      const node = nearestHittable(rideT)
      if (!node) {
        if (rideT - lastEmptyT < EMPTY_COOLDOWN) return { hit: false, ripple: false }
        lastEmptyT = rideT
        return { hit: false, ripple: true }
      }
      const delta = rideT - node.hitT
      const grade = Math.abs(delta) <= PERFECT_WINDOW ? 'perfect' : 'good'
      node.state = grade
      node.hitAt = rideT
      combo += 1
      maxCombo = Math.max(maxCombo, combo)
      hits += 1
      if (grade === 'perfect') perfects += 1
      else goods += 1
      const isFocused = Math.abs(aimX - node.targetAim) <= FOCUS_TOLERANCE
      const base = node.kind === 'mirror' ? 180 : 100
      const points = Math.round(base * (grade === 'perfect' ? 1 : 0.6) * comboMult(combo) * (opts.vip ? 2 : 1) * (isFocused ? 1.5 : 1))
      score += points
      fever = Math.min(1, fever + (grade === 'perfect' ? 0.12 : 0.08))
      const feverTriggered = fever >= FEVER_THRESHOLD && igniteFever()
      focused = isFocused
      return { hit: true, grade, node, delta, points, combo, focused: isFocused, feverTriggered }
    },

    summary() {
      const totalNodes = nodes.length
      const accuracy = totalNodes > 0 ? hits / totalNodes : 0
      const grade: PandaGrade =
        (accuracy >= 0.85 && maxCombo >= 8) || score >= 2600 ? 'SSS'
          : accuracy >= 0.65 || score >= 1600 ? 'S'
            : accuracy >= 0.4 || score >= 800 ? 'A' : 'B'
      return { score, maxCombo, hits, perfects, goods, misses, totalNodes, accuracy, feverTriggered: feverEver, grade }
    },
  }
}

// ── 分享文案 ───────────────────────────────────────────────────────────────

export function formatShareCopy(receipt: PandaRunReceipt, style: 'xhs' | 'douyin' | 'moments'): string {
  const { topRelic, topSerial, score, grade, maxCombo } = receipt
  const pct = Math.round(receipt.accuracy * 100)
  const vipLine = receipt.vip ? '皇家星耀场双倍积分，' : ''
  if (style === 'xhs') {
    return [
      `兴安笑满天这只熊猫城堡，我真的会谢！`,
      `${vipLine}36 秒三幕剧打完 ${score} 分 ${grade} 级，最高 ${maxCombo} 连击，命中率 ${pct}%。`,
      `抽到「${topRelic.name}」（${topRelic.rarity}），典藏编号 ${topSerial}，小传写的是「${topRelic.title}」。`,
      `螺旋步廊绕着水晶球转，魔镜大共鸣那一下全身起鸡皮疙瘩。`,
      `#桂林旅游 #兴安笑满天 #熊猫城堡 #幻境星钥大寻宝`,
    ].join('\n')
  }
  if (style === 'douyin') {
    return [
      `在桂林兴安笑满天，被一只熊猫封了神。`,
      `${vipLine}${grade} 级 ${score} 分、${maxCombo} 连击、${pct}% 命中，极光穹顶直接为我点亮。`,
      `编号 ${topSerial} 的「${topRelic.name}」（${topRelic.rarity}）已入册，谁懂这一抽的含金量！`,
      `#笑满天 #熊猫城堡 #桂林打卡`,
    ].join('\n')
  }
  return [
    `周末去了趟兴安笑满天的熊猫城堡，${vipLine}拿了 ${score} 分 ${grade} 级（${maxCombo} 连击 / ${pct}% 命中）。`,
    `纪念藏品「${topRelic.name}」· ${topRelic.rarity} · 编号 ${topSerial}。`,
    `「${topRelic.title}」——这句小传比战绩更值得存。`,
  ].join('\n')
}