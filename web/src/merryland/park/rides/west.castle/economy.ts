// 魔术城堡奖券：五个计分项（藏鸽三轮 + 飞牌喊停 + 悬浮穿环）每成一项当场发 1 券，五项全成终场再发 3 券
// （stage.ts HIT_TICKETS / PERFECT_BONUS，program.ts TOTAL_ITEMS）。券走 link.grantTickets，不是钱。
// 防刷：每个自然日本项目最多发 DAILY_CAP 券，到顶照常演、照常判对错，只是不再发券。
// 档案存 localStorage（key = mld.west.castle.v3）：当日已发、场次、最好成绩、全中次数；storage 为 null 或读写抛错时只记内存。
import type { GlolPlayLink } from '../../play/glol-link.ts'
import { TOTAL_ITEMS } from './program.ts'
import { HIT_TICKETS, PERFECT_BONUS } from './stage.ts'

export const CASTLE_PROFILE_KEY = 'mld.west.castle.v3'
/** 每日本项目发券上限（3 场全中）。 */
export const DAILY_CAP = 24
/** 首次五项全成的成就（主城成就表「笑满天」分类；id 沿用旧版）。 */
export const CASTLE_ACHIEVEMENT = 'merryland:west.castle:dove-perfect'
export const GRANT_REASON = 'merryland:west.castle:guess'

export interface CastleProfile {
  /** 当日键（本地日期 YYYY-MM-DD）。 */
  day: string
  /** 当日已发券。 */
  earned: number
  /** 累计看完的场次。 */
  shows: number
  /** 最好成绩（成功项数 0..5）。 */
  best: number
  /** 五项全成次数。 */
  perfects: number
}

export interface CastleGrant {
  /** 实发券数（到日上限会少于应发）。 */
  readonly tickets: number
  /** 这次被日上限截了。 */
  readonly capped: boolean
  /** 发完后的余额。 */
  readonly balance: number
}

export interface CastleFinish {
  readonly hits: number
  /** 打破个人最好成绩。 */
  readonly best: boolean
  /** 第一次五项全成（成就刚解锁）。 */
  readonly firstPerfect: boolean
}

const dayKey = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
const int = (v: unknown, lo: number, hi: number) => (typeof v === 'number' && Number.isFinite(v) ? Math.max(lo, Math.min(hi, Math.floor(v))) : lo)

export function parseProfile(raw: string | null, today: string): CastleProfile {
  let o: Record<string, unknown> = {}
  try {
    const v = raw ? JSON.parse(raw) : null
    if (v && typeof v === 'object') o = v as Record<string, unknown>
  } catch {
    o = {}
  }
  const sameDay = o.day === today
  return {
    day: today,
    earned: sameDay ? int(o.earned, 0, DAILY_CAP) : 0,
    shows: int(o.shows, 0, 1e9),
    best: int(o.best, 0, TOTAL_ITEMS),
    perfects: int(o.perfects, 0, 1e9),
  }
}

export interface CastleEconomy {
  profile(): Readonly<CastleProfile>
  /** 当日还能发多少券。 */
  left(): number
  /** 揭晓猜中一轮：发 HIT_TICKETS。 */
  hit(): CastleGrant
  /** 终场：记场次 / 最好成绩；五项全成再发 PERFECT_BONUS 并点成就。 */
  finish(hits: number): CastleFinish & { grant: CastleGrant | null }
}

interface Store {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
}

export function createCastleEconomy(link: GlolPlayLink, storage: Store | null, now: () => Date = () => new Date()): CastleEconomy {
  let mem: CastleProfile | null = null
  const load = (): CastleProfile => {
    const today = dayKey(now())
    if (mem && mem.day === today) return mem
    let raw: string | null = null
    try {
      raw = storage ? storage.getItem(CASTLE_PROFILE_KEY) : null
    } catch {
      raw = null
    }
    mem = parseProfile(raw, today)
    return mem
  }
  const save = () => {
    try {
      storage?.setItem(CASTLE_PROFILE_KEY, JSON.stringify(mem))
    } catch {
      /* 只记内存 */
    }
  }
  const grant = (n: number): CastleGrant => {
    const p = load()
    const k = Math.max(0, Math.min(n, DAILY_CAP - p.earned))
    const balance = k > 0 ? link.grantTickets(k, GRANT_REASON) : link.balance()
    p.earned += k
    save()
    return { tickets: k, capped: k < n, balance }
  }
  return {
    profile: () => load(),
    left: () => DAILY_CAP - load().earned,
    hit: () => grant(HIT_TICKETS),
    finish(hits) {
      const h = int(hits, 0, TOTAL_ITEMS)
      const p = load()
      p.shows++
      const best = h > p.best
      if (best) p.best = h
      const perfect = h === TOTAL_ITEMS
      if (perfect) p.perfects++
      save()
      const firstPerfect = perfect && link.achievement(CASTLE_ACHIEVEMENT)
      return { hits: h, best, firstPerfect, grant: perfect ? grant(PERFECT_BONUS) : null }
    },
  }
}
