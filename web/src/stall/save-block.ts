/**
 * 三轮车摆摊存档块（docs/stall.md、docs/tricycle-rental.md）：当前 / 最近一张租约、各摊种口碑、钱箱、结算记录。
 * 钱本身走主存档的 money + 钱包流水；租车扣款和写租约在同一次 persist 里完成（rental/wallet.ts）。
 */

export type LeaseState = 'active' | 'returned' | 'forfeited'

export interface TrikeLease {
  /** 租约号：只含 [a-z0-9]，进流水 refId（`trike_deposit:<id>`）。 */
  id: string
  startAt: number
  /** 应还时间（startAt + 30 分钟）。 */
  dueAt: number
  rent: number
  deposit: number
  state: LeaseState
  /** 还车或没收的时间；进行中为 0。 */
  endAt: number
}

export interface StallSave {
  version: 1
  lease: TrikeLease | null
  /** 各摊种口碑，千分比 0–1000；没摆过的摊种开张算 500。 */
  rep: Record<string, number>
  /** 累计卖出单数。 */
  served: number
  /** 钱箱里还没结算进钱包的钱。 */
  pending: number
  /** 钱箱的钱属于哪个摊种（结算 refId 用）。 */
  pendingKind: string
  /** 钱箱最后变动的时间（云合并取新的一端）。 */
  boxAt: number
  /** 最后一笔结算的时间。 */
  paidAt: number
  /** `paidToday` 属于哪一天（北京时间日序号）。 */
  paidDay: number
  paidToday: number
  /** 累计租车次数、被没收押金次数。 */
  leases: number
  forfeits: number
}

export function emptyStall(): StallSave {
  return {
    version: 1,
    lease: null,
    rep: {},
    served: 0,
    pending: 0,
    pendingKind: '',
    boxAt: 0,
    paidAt: 0,
    paidDay: 0,
    paidToday: 0,
    leases: 0,
    forfeits: 0,
  }
}

const count = (v: unknown): number => (typeof v === 'number' && Number.isSafeInteger(v) && v >= 0 ? v : 0)
const ID = /^[a-z0-9]{4,32}$/
const KIND = /^[a-z0-9_]{1,24}$/
const STATES: readonly LeaseState[] = ['active', 'returned', 'forfeited']

function readLease(raw: unknown): TrikeLease | null {
  if (!raw || typeof raw !== 'object') return null
  const d = raw as Partial<TrikeLease>
  if (typeof d.id !== 'string' || !ID.test(d.id)) return null
  const state = STATES.includes(d.state as LeaseState) ? (d.state as LeaseState) : null
  if (!state) return null
  const startAt = count(d.startAt)
  const dueAt = count(d.dueAt)
  if (!startAt || dueAt < startAt) return null
  return {id: d.id, startAt, dueAt, rent: count(d.rent), deposit: count(d.deposit), state, endAt: count(d.endAt)}
}

/** 旧存档 / 云档没有这个块时给全零；坏字段逐项清洗。 */
export function readStall(raw: unknown): StallSave {
  const out = emptyStall()
  if (!raw || typeof raw !== 'object') return out
  const d = raw as Partial<StallSave>
  out.lease = readLease(d.lease)
  if (d.rep && typeof d.rep === 'object') {
    for (const [k, v] of Object.entries(d.rep)) if (KIND.test(k)) out.rep[k] = Math.min(1000, count(v))
  }
  out.served = count(d.served)
  out.pending = count(d.pending)
  out.pendingKind = typeof d.pendingKind === 'string' && KIND.test(d.pendingKind) ? d.pendingKind : ''
  if (!out.pendingKind) out.pending = 0
  out.boxAt = count(d.boxAt)
  out.paidAt = count(d.paidAt)
  out.paidDay = count(d.paidDay)
  out.paidToday = count(d.paidToday)
  out.leases = count(d.leases)
  out.forfeits = count(d.forfeits)
  return out
}

const FINAL: Record<LeaseState, number> = {active: 0, returned: 1, forfeited: 1}

/** 两端租约取较新的一张；同一张取已结束的那端（还车 / 没收不能被旧档拉回进行中）。 */
function mergeLease(a: TrikeLease | null, b: TrikeLease | null): TrikeLease | null {
  if (!a || !b) return a ?? b
  if (a.id !== b.id) return a.startAt >= b.startAt ? a : b
  return FINAL[a.state] >= FINAL[b.state] ? a : b
}

/** 云合并：计数只增不减；钱箱整组取后变动的一端（防两端各结一次）；比 `now` 还新的时间先丢掉。 */
export function mergeStall(local: StallSave, cloud: StallSave, now = Date.now()): StallSave {
  const box = (local.boxAt <= now ? local.boxAt : 0) >= (cloud.boxAt <= now ? cloud.boxAt : 0) ? local : cloud
  const repFrom = local.served >= cloud.served ? local : cloud
  const at = (b: StallSave) => (b.paidAt <= now ? b.paidAt : 0)
  const l = local.paidDay,
    c = cloud.paidDay
  return {
    version: 1,
    lease: mergeLease(local.lease, cloud.lease),
    rep: {...(repFrom === local ? cloud.rep : local.rep), ...repFrom.rep},
    served: Math.max(local.served, cloud.served),
    pending: box.pending,
    pendingKind: box.pendingKind,
    boxAt: box.boxAt <= now ? box.boxAt : 0,
    paidAt: Math.max(at(local), at(cloud)),
    paidDay: Math.max(l, c),
    paidToday: Math.max(l >= c ? local.paidToday : 0, c >= l ? cloud.paidToday : 0),
    leases: Math.max(local.leases, cloud.leases),
    forfeits: Math.max(local.forfeits, cloud.forfeits),
  }
}
