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

/** 本地钱包：storage 为 null 或读写抛错时只记内存。 */
export function createLocalLink(storage: StampStorage | null, key: string = MLD_TICKET_STORAGE_KEY): GlolPlayLink {
  const read = (): Wallet => {
    try {
      return parse(storage ? storage.getItem(key) : null)
    } catch {
      return { tickets: 0, ach: [] }
    }
  }
  let mem = read()
  const write = () => {
    try {
      storage?.setItem(key, JSON.stringify(mem))
    } catch {
      /* 存不下就只记内存 */
    }
  }
  return {
    grantTickets(n) {
      // 写前合并别的标签页的余额（取大，不丢奖）。
      const disk = read()
      mem = { tickets: Math.max(mem.tickets, disk.tickets) + Math.max(0, Math.floor(n)), ach: [...new Set([...disk.ach, ...mem.ach])] }
      write()
      return mem.tickets
    },
    balance: () => mem.tickets,
    achievement(id) {
      if (mem.ach.includes(id)) return false
      mem = { ...mem, ach: [...mem.ach, id] }
      write()
      return true
    },
    friends: () => [],
  }
}
