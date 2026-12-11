/**
 * 彩蛋领奖账本（防薅 · L0 纯逻辑 · 零 THREE / DOM，Node 单测 claims.test.mjs）。
 *
 * 表现人人看得到，奖励按人限：摇树 / 接绣球的花瓣雨、绣球飞行谁都看得见，游园券只按「谁」记账。
 * 账本按玩家 id 分开存（同一台设备换账号各算各的），只留当天（北京时间日界）的领取记录，不会越堆越大。
 *
 * 规则（EGG_RULES）：
 * - 古树：每棵每天第 1 次全额，≥ 30 分钟后第 2 次半额，再 ≥ 30 分钟第 3 次 1/4，之后只看花不给券；树类每日封顶 160 券。
 * - 绣球：冷却 40 s，每天最多接 10 次。
 * - 彩蛋合计每日封顶 200 券；任意两次领奖至少隔 2 s（连点 / 脚本瞬移挨棵摇拿不到）。
 * - 时钟回拨：记「见过的最晚时间」，回拨超过 5 分钟按最晚时间算（改回昨天不会再开一天）。
 *   往前拨能提前进新的一天——纯客户端拦不住，接主城后服务端按 {who, src, at} 复核。
 * - 多页签：每次读写都先取存储里的最新账再合并（同一天的记录取并集、跨天取较新的一天、最晚时间取大），
 *   两个页签各摇一次只算一次已领。
 *
 * 每次领奖产出一条可同步记录 EggClaim {who, src, at, day, amount, base, nth}，进 outbox（内存，最多 32 条），
 * 主城对接后整条发给服务端裁定；本地只是占位，行为契约以服务端为准。
 */
import type { StampStorage } from '../../../play/stamps.ts'

export const EGG_CLAIM_KEY = 'mld.eggs.claims.v1'

export const EGG_RULES = {
  /** 北京时间 = UTC+8。 */
  tzMs: 8 * 3_600_000,
  /** 任意两次领奖最短间隔。 */
  minGapMs: 2_000,
  /** 时钟回拨容忍。 */
  skewMs: 5 * 60_000,
  /** 彩蛋合计每日封顶（券）。 */
  dailyCap: 200,
  tree: {
    /** 第 n 次（0 起）的倍率；超出 = 只看花。 */
    decay: [1, 0.5, 0.25] as readonly number[],
    /** 同一棵树两次领奖最短间隔。 */
    gapMs: 30 * 60_000,
    /** 树类每日封顶（券）。 */
    dailyCap: 160,
  },
  xiuqiu: {
    coolMs: 40_000,
    dailyCount: 10,
  },
} as const

export type EggSrc = `tree.${string}` | 'xiuqiu'

/** 拿不到全额的原因：ok 全额 / repeat 递减后 / wait 同树间隔未到 / cool 冷却 / spent 今日次数用完 / cap 封顶 / rate 连点。 */
export type EggReason = 'ok' | 'repeat' | 'wait' | 'cool' | 'spent' | 'cap' | 'rate'

export interface EggQuote {
  readonly src: EggSrc
  /** 现在领能拿的券数（0 = 只看表现）。 */
  readonly amount: number
  readonly base: number
  /** 这是今天第几次领这个来源（0 起）。 */
  readonly nth: number
  readonly reason: EggReason
  /** wait / cool：还要等多少毫秒。 */
  readonly waitMs: number
}

/** 一条领奖记录（可同步：谁、什么来源、什么时候、发了多少）。 */
export interface EggClaim {
  readonly who: string
  readonly src: EggSrc
  readonly at: number
  readonly day: string
  readonly amount: number
  readonly base: number
  readonly nth: number
}

export interface EggTally {
  readonly day: string
  readonly total: number
  readonly tree: number
  readonly xiuqiu: number
  readonly claims: readonly EggClaim[]
}

export interface EggLedger {
  readonly who: string
  /** 预判（HUD 提示用），不记账。 */
  quote(src: EggSrc, base: number, now?: number): EggQuote
  /** 领：amount > 0 才记账；返回本次结果（amount 为实发）。 */
  claim(src: EggSrc, base: number, now?: number): EggQuote & { readonly record: EggClaim | null }
  /** 今日汇总。 */
  today(now?: number): EggTally
  /** 取走待同步记录（主城对接后发服务端）。 */
  drain(): EggClaim[]
}

/** 存盘：[src, at, amount, nth, base]，按 src|at 去重。 */
type Row = readonly [string, number, number, number, number]
interface Book {
  day: string
  /** 见过的最晚时间（回拨保护）。 */
  seen: number
  rows: Row[]
}
type Disk = Record<string, Book>

/** 北京时间日期 YYYY-MM-DD。 */
export function bjDay(ms: number): string {
  return new Date(ms + EGG_RULES.tzMs).toISOString().slice(0, 10)
}

const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)

const parseRow = (v: unknown): Row | null => {
  if (!Array.isArray(v) || v.length !== 5 || typeof v[0] !== 'string') return null
  const n = v.slice(1) as unknown[]
  if (!n.every(x => finite(x) && x >= 0)) return null
  const [at, amount, nth, base] = n as number[]
  return [v[0], at!, Math.floor(amount!), Math.floor(nth!), Math.floor(base!)]
}

const parseBook = (v: unknown): Book | null => {
  if (!v || typeof v !== 'object') return null
  const o = v as Record<string, unknown>
  if (typeof o.day !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(o.day) || !finite(o.seen)) return null
  const rows = Array.isArray(o.rows) ? o.rows.map(parseRow).filter((r): r is Row => r !== null) : []
  return { day: o.day, seen: o.seen, rows }
}

const parseDisk = (raw: string | null): Disk => {
  try {
    const v: unknown = raw ? JSON.parse(raw) : null
    if (!v || typeof v !== 'object' || Array.isArray(v)) return {}
    const out: Disk = {}
    for (const [k, b] of Object.entries(v as Record<string, unknown>)) {
      const book = parseBook(b)
      if (book) out[k] = book
    }
    return out
  } catch {
    return {}
  }
}

/** 两份同一玩家的账合并：跨天取较新的一天；同一天记录按 src|at 取并集；最晚时间取大。 */
export function mergeBook(a: Book | null, b: Book | null): Book | null {
  if (!a) return b
  if (!b) return a
  const seen = Math.max(a.seen, b.seen)
  if (a.day !== b.day) {
    const pick = a.day > b.day ? a : b
    return { day: pick.day, seen, rows: [...pick.rows] }
  }
  const map = new Map<string, Row>()
  for (const r of [...a.rows, ...b.rows]) map.set(`${r[0]}|${r[1]}`, r)
  return { day: a.day, seen, rows: [...map.values()].sort((x, y) => x[1] - y[1]) }
}

const sum = (rows: readonly Row[], pred: (r: Row) => boolean) => rows.reduce((s, r) => (pred(r) ? s + r[2] : s), 0)

export function createEggLedger(
  storage: StampStorage | null,
  who: string,
  opts: { readonly key?: string; readonly now?: () => number } = {},
): EggLedger {
  const key = opts.key ?? EGG_CLAIM_KEY
  const clock = opts.now ?? (() => Date.now())
  const id = who && who.length <= 64 ? who : 'guest'
  let mem: Book | null = null
  const outbox: EggClaim[] = []

  const readDisk = (): Disk | null => {
    try {
      return storage ? parseDisk(storage.getItem(key)) : null
    } catch {
      return null
    }
  }
  const writeDisk = (book: Book) => {
    if (!storage) return
    try {
      const disk = readDisk() ?? {}
      disk[id] = book
      storage.setItem(key, JSON.stringify(disk))
    } catch {
      /* 存不下就只记内存 */
    }
  }

  /** 读最新账、算有效时间（回拨保护）、换天清账。 */
  const sync = (nowRaw: number): { book: Book; now: number } => {
    const disk = readDisk()
    mem = mergeBook(mem, disk?.[id] ?? null)
    const prevSeen = mem?.seen ?? -Infinity
    const now = nowRaw < prevSeen - EGG_RULES.skewMs ? prevSeen : nowRaw
    const day = bjDay(now)
    let book: Book = mem ?? { day, seen: now, rows: [] }
    if (book.day < day) book = { day, seen: Math.max(book.seen, now), rows: [] }
    else book = { ...book, seen: Math.max(book.seen, now) }
    mem = book
    return { book, now }
  }

  const quoteIn = (book: Book, now: number, src: EggSrc, baseRaw: number): EggQuote => {
    const base = finite(baseRaw) && baseRaw > 0 ? Math.floor(baseRaw) : 0
    const mine = book.rows.filter(r => r[0] === src)
    const nth = mine.length
    const last = mine.length ? mine[mine.length - 1]![1] : -Infinity
    const lastAny = book.rows.length ? book.rows[book.rows.length - 1]![1] : -Infinity
    const q = (amount: number, reason: EggReason, waitMs = 0): EggQuote => ({ src, amount, base, nth, reason, waitMs: Math.max(0, Math.ceil(waitMs)) })
    if (base <= 0) return q(0, 'spent')
    let amount: number
    let reason: EggReason
    if (src === 'xiuqiu') {
      if (nth >= EGG_RULES.xiuqiu.dailyCount) return q(0, 'spent')
      if (now - last < EGG_RULES.xiuqiu.coolMs) return q(0, 'cool', EGG_RULES.xiuqiu.coolMs - (now - last))
      amount = base
      reason = 'ok'
    } else {
      const decay = EGG_RULES.tree.decay
      if (nth >= decay.length) return q(0, 'spent')
      if (nth > 0 && now - last < EGG_RULES.tree.gapMs) return q(0, 'wait', EGG_RULES.tree.gapMs - (now - last))
      amount = Math.max(1, Math.floor(base * decay[nth]!))
      reason = nth === 0 ? 'ok' : 'repeat'
      const treeLeft = EGG_RULES.tree.dailyCap - sum(book.rows, r => r[0].startsWith('tree.'))
      if (treeLeft <= 0) return q(0, 'cap')
      if (amount > treeLeft) amount = treeLeft
    }
    const allLeft = EGG_RULES.dailyCap - sum(book.rows, () => true)
    if (allLeft <= 0) return q(0, 'cap')
    if (amount > allLeft) amount = allLeft
    if (now - lastAny < EGG_RULES.minGapMs) return q(0, 'rate', EGG_RULES.minGapMs - (now - lastAny))
    return q(amount, reason)
  }

  const tally = (book: Book): EggTally => ({
    day: book.day,
    total: sum(book.rows, () => true),
    tree: sum(book.rows, r => r[0].startsWith('tree.')),
    xiuqiu: sum(book.rows, r => r[0] === 'xiuqiu'),
    claims: book.rows.map(r => ({ who: id, src: r[0] as EggSrc, at: r[1], day: book.day, amount: r[2], nth: r[3], base: r[4] })),
  })

  return {
    who: id,
    quote(src, base, nowArg) {
      const { book, now } = sync(nowArg ?? clock())
      return quoteIn(book, now, src, base)
    },
    claim(src, base, nowArg) {
      const { book, now } = sync(nowArg ?? clock())
      const q = quoteIn(book, now, src, base)
      if (q.amount <= 0) return { ...q, record: null }
      const row: Row = [src, now, q.amount, q.nth, q.base]
      mem = { ...book, rows: [...book.rows, row] }
      writeDisk(mem)
      const record: EggClaim = { who: id, src, at: now, day: book.day, amount: q.amount, base: q.base, nth: q.nth }
      outbox.push(record)
      if (outbox.length > 32) outbox.shift()
      return { ...q, record }
    },
    today(nowArg) {
      return tally(sync(nowArg ?? clock()).book)
    },
    drain() {
      return outbox.splice(0, outbox.length)
    },
  }
}

/** HUD / 提示文案用：等待时间写成「X 分钟」或「X 秒」。 */
export function waitText(ms: number): string {
  if (ms >= 60_000) return `${Math.ceil(ms / 60_000)} 分钟`
  return `${Math.max(1, Math.ceil(ms / 1000))} 秒`
}
