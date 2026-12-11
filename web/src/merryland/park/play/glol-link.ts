/**
 * IDOK-644 V1 桂林ol 对接口（L0 · 纯逻辑 · 零 THREE / DOM，Node 单测）。
 *
 * 笑满天小游戏只认这个接口：奖券（货币）、成就、好友。本轮只有本地实现（奖券记 localStorage），
 * 接主城时换成走主城背包 / 成就 / 好友服务的实现，笑满天侧不改。
 *
 * 设想的主城对接（不在本轮做）：
 * - grantTickets → 主城背包「笑满天奖券」物品堆叠 +n（服务端记账，客户端只发结算行 + 局 seed 供复核）。
 * - spendTickets → 服务端扣减（余额校验与扣减同一事务）；客户端拿到「扣后余额」或「不足」再决定开不开局。
 * - achievement  → 主城成就表新增「笑满天」分类（首胜、集满 22 印、连中三环……）。
 * - friends      → 主城好友列表，用于房间「邀请好友入座」与观众席优先。
 *
 * V2（12-05）本地钱包改存两个只增不减的累计数 granted / spent，余额 = max(0, granted − spent)：
 * 跨实例 / 跨页签合并时两个数各自取大，扣减不会再被「奖券取大」吃掉（旧格式只存一个余额，取大 = 扣了也白扣）。
 * 没用操作日志 / 每实例分账（G-Counter）：每次进园都新建实例，日志或分账会只增不减地堆在 localStorage 里；
 * 单页内 JS 单线程，「读最新 → 改 → 写」在一次同步调用里做完就是原子的，本地占位够用。
 * 已知局限：localStorage 没有比较并交换，两个页签同一瞬间各写一次时后写的覆盖先写的（各自内存里还在，
 * 下次读写取大能补回大部分，真同刻并发的那一笔可能丢）。主站对接后由服务端事务解决。
 */
import type { StampStorage } from './stamps.ts'

export const MLD_TICKET_STORAGE_KEY = 'mld.tickets.v1'

export interface GlolPlayLink {
  /** 发奖券，返回发后余额。 */
  grantTickets(n: number, reason: string): number
  /**
   * 扣奖券：余额够就扣 n 张、返回扣后余额；不够返回 null，且什么都不改。n 不是正整数一律拒绝（返回 null）。
   * 主站对接时走服务端扣减，本地实现只是占位；行为契约必须一致：不足 → null、不扣；成功 → 扣后余额。
   * 调用方只在拿到非 null 后才开局 / 给东西。
   */
  spendTickets(n: number, reason: string): number | null
  /** 净余额（已发 − 已花）。全园所有小游戏读到的是同一个数。 */
  balance(): number
  /** 解锁成就；首次解锁返回 true。 */
  achievement(id: string): boolean
  /** 好友 id（本地实现为空）。 */
  friends(): readonly string[]
}

/** 本地存储：removeItem 可选（localStorage 有；单测里的简易存储可以没有）。 */
export type LinkStorage = StampStorage & { removeItem?(key: string): void }

interface Wallet {
  /** 累计发出（只增不减）。 */
  granted: number
  /** 累计花掉（只增不减）。 */
  spent: number
  ach: string[]
  /** 已并入 spent 的旧分账本键（只并一次的标记，取并集）。 */
  absorbed: string[]
}

const EMPTY: Wallet = { granted: 0, spent: 0, ach: [], absorbed: [] }

const MAX = Number.MAX_SAFE_INTEGER
/** 合法累计数：有限、非负、≤ MAX_SAFE_INTEGER（超了浮点失真，扣券会扣不动），向下取整；否则 null。 */
const count = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= MAX ? Math.floor(v) : null)
const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [])

/**
 * 读钱包。新格式 { granted, spent, ach, absorbed }；旧格式 { tickets, ach } 无损迁移：tickets 当 granted、spent 0。
 * 带 granted 或 spent 任一键即按新格式读（旧格式从来没有 spent，不能让缺 granted 的新数据退回旧格式拿 tickets 当已发）。
 * 坏数据兜底成 0：解析失败、负数、非数、超安全整数；新格式里 granted / spent 任一坏了两个一起归零（不知道花了多少，
 * 就不能只留 granted 让余额凭空变多；还开着的实例内存取大会补回来）。
 */
const parse = (raw: string | null): Wallet => {
  try {
    const v: unknown = raw ? JSON.parse(raw) : null
    if (!v || typeof v !== 'object') return { ...EMPTY }
    const o = v as Record<string, unknown>
    const ach = strings(o.ach)
    const absorbed = strings(o.absorbed)
    if ('granted' in o || 'spent' in o) {
      const granted = count(o.granted)
      const spent = count(o.spent)
      return granted === null || spent === null ? { ...EMPTY, ach, absorbed } : { granted, spent, ach, absorbed }
    }
    return { granted: count(o.tickets) ?? 0, spent: 0, ach, absorbed }
  } catch {
    return { ...EMPTY }
  }
}

const union = (a: readonly string[], b: readonly string[]): string[] => [...new Set([...a, ...b])]

/** 两份钱包合并：累计数各自取大，成就 / 标记取并集。 */
const merge = (a: Wallet, b: Wallet): Wallet => ({
  granted: Math.max(a.granted, b.granted),
  spent: Math.max(a.spent, b.spent),
  ach: union(b.ach, a.ach),
  absorbed: union(b.absorbed, a.absorbed),
})

const net = (w: Wallet): number => Math.max(0, w.granted - w.spent)

/** 写盘格式；tickets 是净余额镜像，只给部署窗口里还开着的旧版页签读（旧代码只认 tickets），新代码不读。 */
const encode = (w: Wallet): string =>
  JSON.stringify({ granted: w.granted, spent: w.spent, tickets: net(w), ach: w.ach, absorbed: w.absorbed })

/** 读盘：没有存储或读抛错返回 null（调用方只用内存）。 */
const readDisk = (storage: LinkStorage | null, key: string): Wallet | null => {
  try {
    return storage ? parse(storage.getItem(key)) : null
  } catch {
    return null
  }
}

/** 写盘：成功返回 true；没有存储或写抛错返回 false。 */
const writeDisk = (storage: LinkStorage | null, key: string, w: Wallet): boolean => {
  if (!storage) return false
  try {
    storage.setItem(key, encode(w))
    return true
  } catch {
    return false
  }
}

/** 旧分账本已花：没有该键或读抛错返回 null；有键按数字读，坏数据算 0。 */
const readLegacy = (storage: LinkStorage | null, legacyKey: string): number | null => {
  try {
    const raw = storage ? storage.getItem(legacyKey) : null
    return raw === null ? null : (count(Number(raw)) ?? 0)
  } catch {
    return null
  }
}

/**
 * 本地钱包：storage 为 null 或读写抛错时只记内存（本实例内有效）。
 * 同一页里多个小游戏各建一个实例、共用同一个存储键（还可能有别的标签页），所以每次读写都先取存储里的最新值
 * 再与本实例内存合并（granted / spent 各自取大；成就取并集），不拿旧内存覆盖别人刚发的奖、刚扣的券。
 * legacySpentKeys：本实例负责迁移的旧分账本已花键（只有抓娃娃传 `mld.claw.spent.v1`）。建实例时先 absorbLegacySpent
 * 并进存储；写盘失败（配额满）时旧键还在、钱包里没标记，就只并进本实例内存（同样记标记），免得 V1 花掉的券在这里复活。
 */
export function createLocalLink(
  storage: LinkStorage | null,
  key: string = MLD_TICKET_STORAGE_KEY,
  legacySpentKeys: readonly string[] = [],
): GlolPlayLink {
  for (const lk of legacySpentKeys) absorbLegacySpent(storage, lk, key)
  let mem: Wallet = readDisk(storage, key) ?? { ...EMPTY }
  for (const lk of legacySpentKeys) {
    if (mem.absorbed.includes(lk)) continue
    const n = readLegacy(storage, lk)
    if (n !== null) mem = { ...mem, spent: Math.min(MAX, mem.spent + n), absorbed: [...mem.absorbed, lk] }
  }
  const sync = (): Wallet => {
    const disk = readDisk(storage, key)
    if (disk) mem = merge(mem, disk)
    return mem
  }
  /** 存不下就只记内存。 */
  const write = () => void writeDisk(storage, key, mem)
  return {
    grantTickets(n) {
      const w = sync()
      const k = Number.isFinite(n) && n > 0 ? Math.min(Math.floor(n), MAX - w.granted) : 0
      mem = { ...w, granted: w.granted + k }
      write()
      return net(mem)
    },
    spendTickets(n) {
      if (!Number.isSafeInteger(n) || n <= 0) return null
      const w = sync()
      if (net(w) < n) return null
      mem = { ...w, spent: w.spent + n }
      write()
      return net(mem)
    },
    balance: () => net(sync()),
    achievement(id) {
      const w = sync()
      if (w.ach.includes(id)) return false
      mem = { ...w, ach: [...w.ach, id] }
      write()
      return true
    },
    friends: () => [],
  }
}

/**
 * 本地专用迁移：把旧的本机分账本「已花」（如 V1 抓娃娃 `mld.claw.spent.v1`，存一个数字）并进共用钱包 spent。
 * 只并一次：钱包里记 absorbed 标记（取并集），并完删旧键；标记在就只删键不再并（旧版页签又写回来也不重复扣）。
 * 旧账本可能比已发还多（V1 余额是 max(0, 发 − 花)），照原数并入，余额照旧 max(0, granted − spent)，不凭空多出券。
 * 写钱包失败就不删旧键，下次加载再并（这期间由 createLocalLink 的 legacySpentKeys 只在内存里扣）。返回本次并入的张数。主站对接后没有这一步。
 */
export function absorbLegacySpent(storage: LinkStorage | null, legacyKey: string, key: string = MLD_TICKET_STORAGE_KEY): number {
  if (!storage) return 0
  const n = readLegacy(storage, legacyKey)
  if (n === null) return 0
  const w = readDisk(storage, key)
  if (!w) return 0
  const drop = () => {
    try {
      storage.removeItem?.(legacyKey)
    } catch {
      /* 删不掉也无妨：标记已在钱包里 */
    }
  }
  if (w.absorbed.includes(legacyKey)) {
    drop()
    return 0
  }
  if (!writeDisk(storage, key, { ...w, spent: Math.min(MAX, w.spent + n), absorbed: [...w.absorbed, legacyKey] })) return 0
  drop()
  return n
}
