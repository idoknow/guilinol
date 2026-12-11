/**
 * 海盗船 · 奖励与战绩（12-10 重做：删四档付费航线 / 战帆皮肤 / 奇珍图鉴 / 悬赏令升级，坐船不收券）。
 *
 * - 停稳结算一次：按「举手过顶」定档（gameplay.ts GRADES）发 0–2 张奖券，原因沿用 'pirate.ship.reward'；每天至多 DAILY_CAP 张。
 * - 战绩只记本机（趟数 / 最多过顶 / 全数松手次数），给成就用。
 * - ROUTES 只剩一条免费航次：园区导览（guide/data.ts）按 cost 列价，0 = 免费。
 */
import type {GlolPlayLink} from '../../play/glol-link.ts'
import type {StampStorage} from '../../play/stamps.ts'
import {GRADES, type DareSummary} from './gameplay.ts'

export const PIRATE_PROFILE_KEY = 'mld.pirate.ship.v2'
/** 每天最多发这么多张（防反复刷）。 */
export const DAILY_CAP = 6

export interface RouteSpec {
  readonly id: 'standard'
  readonly name: string
  readonly cost: number
}

export const ROUTES: readonly RouteSpec[] = [{id: 'standard', name: '海盗船', cost: 0}]

export interface PirateProfile {
  rides: number
  bestDared: number
  braveRides: number
  day: string
  dayTickets: number
}

export interface SettleResult {
  readonly tickets: number
  readonly balance: number
  readonly newBest: boolean
}

export interface PirateEconomy {
  settle(s: DareSummary, today?: string): SettleResult
  profile(): Readonly<PirateProfile>
}

const fresh = (): PirateProfile => ({rides: 0, bestDared: 0, braveRides: 0, day: '', dayTickets: 0})

const nat = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? Math.floor(v) : 0)

export function parsePirateProfile(raw: string | null): PirateProfile {
  if (!raw) return fresh()
  try {
    const o = JSON.parse(raw) as Partial<PirateProfile>
    return {
      rides: nat(o.rides),
      bestDared: nat(o.bestDared),
      braveRides: nat(o.braveRides),
      day: typeof o.day === 'string' ? o.day.slice(0, 10) : '',
      dayTickets: nat(o.dayTickets),
    }
  } catch {
    return fresh()
  }
}

const localDay = (): string => {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

export function createPirateEconomy(link: GlolPlayLink, storage: StampStorage | null): PirateEconomy {
  const p = parsePirateProfile(storage?.getItem(PIRATE_PROFILE_KEY) ?? null)
  const save = () => storage?.setItem(PIRATE_PROFILE_KEY, JSON.stringify(p))
  return {
    settle(s, today = localDay()) {
      if (p.day !== today) {
        p.day = today
        p.dayTickets = 0
      }
      p.rides++
      const newBest = s.dared > p.bestDared
      if (newBest) p.bestDared = s.dared
      if (s.grade === 'brave') p.braveRides++
      const want = GRADES[s.grade].tickets
      const n = Math.max(0, Math.min(want, DAILY_CAP - p.dayTickets))
      p.dayTickets += n
      const balance = n > 0 ? link.grantTickets(n, 'pirate.ship.reward') : link.balance()
      if (s.dared > 0) link.achievement('merryland.pirate.hands-up')
      if (s.grade === 'brave') link.achievement('merryland.pirate.brave')
      save()
      return {tickets: n, balance, newBest}
    },
    profile: () => p,
  }
}
