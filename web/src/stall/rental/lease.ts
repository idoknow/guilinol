/**
 * 三轮车租约的纯逻辑（docs/tricycle-rental.md）：价目、到期判定、能不能退押金、车丢了怎么算。
 * 时间用真实毫秒（Date.now），不进模拟；不读写存档。
 */
import type {TrikeLease} from '../save-block'

/** 租金（元 / 30 分钟）。 */
export const TRIKE_RENT = 20
/** 押金（元）：按时还车全退，超时或车丢了没收。 */
export const TRIKE_DEPOSIT = 100
/** 一张租约的时长（真实毫秒）。 */
export const LEASE_MS = 30 * 60_000
/** 到点后还能还车退押金的宽限（真实毫秒）。 */
export const GRACE_MS = 5 * 60_000
/** 人离停着的三轮多远开始提醒、多远开始算丢车（m）。 */
export const LOST_WARN_M = 150
export const LOST_M = 300
/** 人离车超过 LOST_M 连续多久算车丢了（秒）。 */
export const LOST_SECONDS = 120

export type LeasePhase = 'none' | 'active' | 'overdue' | 'expired'

/** 进行中的租约处在哪个阶段：active 正常、overdue 过了应还时间但在宽限内、expired 过了宽限（押金没收）。 */
export function leasePhase(lease: TrikeLease | null, now: number): LeasePhase {
  if (lease?.state !== 'active') return 'none'
  if (now <= lease.dueAt) return 'active'
  if (now <= lease.dueAt + GRACE_MS) return 'overdue'
  return 'expired'
}

/** 还车时能退押金：租约进行中且没过宽限。 */
export function canRefund(lease: TrikeLease | null, now: number): boolean {
  const phase = leasePhase(lease, now)
  return phase === 'active' || phase === 'overdue'
}

/** 新租约。id 由调用方给（只含 [a-z0-9]）。 */
export function newLease(id: string, now: number): TrikeLease {
  return {id, startAt: now, dueAt: now + LEASE_MS, rent: TRIKE_RENT, deposit: TRIKE_DEPOSIT, state: 'active', endAt: 0}
}

/** 剩余时间文案：「还剩 12:34」「超时 1:05」。 */
export function leaseClock(lease: TrikeLease | null, now: number): string {
  if (lease?.state !== 'active') return ''
  const left = lease.dueAt - now
  const ms = Math.abs(left)
  const m = Math.floor(ms / 60_000)
  const s = Math.floor((ms % 60_000) / 1000)
  return `${left >= 0 ? '还剩' : '超时'} ${m}:${String(s).padStart(2, '0')}`
}

/**
 * 丢车计时：人离车超过 LOST_M 就累加，回到 LOST_M 以内清零。返回新的计时和是否该没收。
 * 骑在车上时调用方传 dist = 0。
 */
export function lostStep(timer: number, dist: number, dt: number): {timer: number; lost: boolean; warn: boolean} {
  const next = dist > LOST_M ? timer + dt : 0
  return {timer: next, lost: next >= LOST_SECONDS, warn: dist > LOST_WARN_M}
}

/** 租约号：时间戳 base36 + 4 位随机，只含 [a-z0-9]。 */
export function leaseId(now: number, rand: number): string {
  return (
    now.toString(36) +
    Math.floor(rand * 36 ** 4)
      .toString(36)
      .padStart(4, '0')
  )
}
