/**
 * IDOK-644 V1 桂林ol 对接口（L0 · 纯逻辑 · 零 THREE / DOM，Node 单测）。
 *
 * 乐满地小游戏只认这个接口：奖券（货币）、成就、好友。本轮只有本地实现（奖券记 localStorage），
 * 接主城时换成走主城背包 / 成就 / 好友服务的实现，乐满地侧不改。
 *
 * 设想的主城对接（不在本轮做）：
 * - grantTickets → 主城背包「乐满地奖券」物品堆叠 +n（服务端记账，客户端只发结算行 + 局 seed 供复核）。
 * - achievement  → 主城成就表新增「乐满地」分类（首胜、集满 22 印、连中三环……）。
 * - friends      → 主城好友列表，用于房间「邀请好友入座」与观众席优先。
 */
import type { StampStorage } from './stamps.ts'

export const MLD_TICKET_STORAGE_KEY = 'mld.tickets.v1'

export interface GlolPlayLink {
  /** 发奖券，返回发后余额。 */
  grantTickets(n: number, reason: string): number
  balance(): number
  /** 解锁成就；首次解锁返回 true。 */
  achievement(id: string): boolean
  /** 好友 id（本地实现为空）。 */
  friends(): readonly string[]
}

interface Wallet {
  tickets: number
  ach: string[]
}

const parse = (raw: string | null): Wallet => {
  try {
    const v = raw ? (JSON.parse(raw) as Partial<Wallet>) : null
    const tickets = typeof v?.tickets === 'number' && Number.isFinite(v.tickets) && v.tickets >= 0 ? Math.floor(v.tickets) : 0
    const ach = Array.isArray(v?.ach) ? v.ach.filter((x): x is string => typeof x === 'string') : []
    return { tickets, ach }
  } catch {
    return { tickets: 0, ach: [] }
  }
}

/**
 * 本地钱包：storage 为 null 或读写抛错时只记内存。
 * 同一页里多个小游戏各建一个实例、共用同一个存储键（还可能有别的标签页），所以每次读写都先取存储里的最新值
 * 再与本实例内存合并（奖券只增不减，取大；成就取并集），不拿旧内存覆盖别人刚发的奖。
 */
export function createLocalLink(storage: StampStorage | null, key: string = MLD_TICKET_STORAGE_KEY): GlolPlayLink {
  const read = (): Wallet | null => {
    try {
      return storage ? parse(storage.getItem(key)) : null
    } catch {
      return null
    }
  }
  let mem: Wallet = read() ?? { tickets: 0, ach: [] }
  const sync = (): Wallet => {
    const disk = read()
    if (disk) mem = { tickets: Math.max(mem.tickets, disk.tickets), ach: [...new Set([...disk.ach, ...mem.ach])] }
    return mem
  }
  const write = () => {
    try {
      storage?.setItem(key, JSON.stringify(mem))
    } catch {
      /* 存不下就只记内存 */
    }
  }
  return {
    grantTickets(n) {
      const w = sync()
      mem = { ...w, tickets: w.tickets + Math.max(0, Math.floor(n)) }
      write()
      return mem.tickets
    },
    balance: () => sync().tickets,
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
