/**
 * 金龍寨的钱匣：客人付的钱先进钱匣，够间隔了再一笔入主钱包（creditReward → 服务端按 REWARD_RULES 裁定）。
 * 服务端同一来源两笔至少隔 YOUCHA_RULE.minGapMs、每天有上限：这里按同样的数先在本地排好，免得被拒。
 * 本地只记今天入了多少、上一笔什么时候（localStorage，不进存档）；钱包余额仍以服务端为准。
 */

export const YOUCHA_REF_ID = 'youcha_jinlongzhai'
/** 与 lib/economy.ts REWARD_RULES['mission_errand:youcha_jinlongzhai'] 保持一致 */
export const YOUCHA_RULE = {maxPerTx: 300, maxPerDay: 8_000, minGapMs: 15_000} as const

const KEY = 'glol.youcha.till.v1'

export type Creditor = (amount: number, key: string) => {ok: boolean; credited: number}

interface Ledger {
  day: string
  total: number
  lastAt: number
}

/** 北京时间的自然日（与服务端日上限同口径） */
export function beijingDay(ms: number): string {
  return new Date(ms + 8 * 3600_000).toISOString().slice(0, 10)
}

export interface TillStore {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
}

function load(store: TillStore | null, now: number): Ledger {
  const day = beijingDay(now)
  try {
    const raw = store?.getItem(KEY)
    if (raw) {
      const v = JSON.parse(raw) as Ledger
      if (v && typeof v.total === 'number' && typeof v.lastAt === 'number')
        return v.day === day ? v : {day, total: 0, lastAt: v.lastAt}
    }
  } catch {
    // 坏数据当没有
  }
  return {day, total: 0, lastAt: 0}
}

export function createTill(opts: {credit: Creditor; store?: TillStore | null; now?: () => number}) {
  const now = opts.now ?? (() => Date.now())
  const store = opts.store === undefined ? (typeof localStorage === 'undefined' ? null : localStorage) : opts.store
  /** 已收、还没入主钱包的钱 */
  let pending = 0
  /** 这一趟进店一共入了多少 */
  let banked = 0
  let seq = 0
  const session = `${now().toString(36)}${Math.floor(Math.random() * 1e6).toString(36)}` // rng:id

  function save(l: Ledger): void {
    try {
      store?.setItem(KEY, JSON.stringify(l))
    } catch {
      // 存不下就算了，服务端照样裁定
    }
  }

  return {
    get pending() {
      return pending
    },
    get banked() {
      return banked
    },
    /** 今天还能入多少 */
    roomToday(): number {
      return Math.max(0, YOUCHA_RULE.maxPerDay - load(store, now()).total)
    },
    add(amount: number): void {
      if (amount > 0 && Number.isFinite(amount)) pending += Math.round(amount)
    },
    /** 到了间隔就把钱匣里的钱入一笔；返回入了多少（0 = 这次没入） */
    flush(): number {
      if (pending <= 0) return 0
      const t = now()
      const l = load(store, t)
      if (t - l.lastAt < YOUCHA_RULE.minGapMs) return 0
      const room = YOUCHA_RULE.maxPerDay - l.total
      if (room <= 0) {
        pending = 0
        return 0
      }
      const amount = Math.min(pending, YOUCHA_RULE.maxPerTx, room)
      const res = opts.credit(amount, `${YOUCHA_REF_ID}:${session}:${seq++}`)
      if (!res.ok) return 0
      pending -= amount
      if (room - amount <= 0) pending = 0
      banked += res.credited
      save({day: l.day, total: l.total + amount, lastAt: t})
      return res.credited
    },
    /** 离店时还没到间隔的那一笔还要等多久（毫秒） */
    waitMs(): number {
      if (pending <= 0) return 0
      const l = load(store, now())
      return Math.max(0, YOUCHA_RULE.minGapMs - (now() - l.lastAt))
    },
  }
}

export type Till = ReturnType<typeof createTill>
