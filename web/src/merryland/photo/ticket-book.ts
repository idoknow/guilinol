/**
 * 票根册（12-09）：每个玩家自己的纪念票根记录。纯逻辑、零 THREE / DOM，Node 单测。
 *
 * - 存 localStorage['mld.postcards.v1']（笑满天自己的键，与 mld.stamps.v1 / mld.tickets.v1 同列；不进 glol.save.v1）。
 *   格式：{ v: 1, owners: { [owner]: { next, list: TicketRecord[] } } }；每人只留最近 TICKET_BOOK_CAP 张，编号只增不减。
 * - 只记数据（≈ 300 B / 张），不存图片：图片只在本页会话里留最近几张（photo/viewer.ts 的相册）。
 * - owner = 玩家 id。园内联机未接、宿主没给账号时为 'local'。同一浏览器换账号各记各的。
 * - 防刷：同一玩家两张间隔 < TICKET_MIN_GAP_MS 拒记；票根不发奖励。
 * - 多标签页：读最新 → 合并（编号取大、按 id 去重）→ 写，在一次同步调用里完成。
 * - 记录是纯 JSON（parseRecord 可校验外来数据），以后园内联机可原样同步给同园玩家展示。
 */
import type {StampStorage} from '../park/play/stamps.ts'
import {TICKET_TEXT_MAX, cleanSource, cleanTag, clipText, type TicketTag} from './ticket-api.ts'

export const MLD_POSTCARD_STORAGE_KEY = 'mld.postcards.v1'
export const TICKET_BOOK_CAP = 40
export const TICKET_MIN_GAP_MS = 1500
export const LOCAL_OWNER = 'local'

export interface TicketRecord {
  /** `${owner}#${no}`，全局唯一。 */
  readonly id: string
  /** 本玩家第几张（1 起，只增不减）：票面编号。 */
  readonly no: number
  readonly owner: string
  /** 拍摄时刻（epoch ms）。 */
  readonly at: number
  readonly source: string
  /** 片区 id（LandId）。 */
  readonly land: string
  /** 机位名（片区名 / 亲水台 / 廊桥…）。 */
  readonly spot: string
  /** 氛围滤镜（golden / bluehour / vintage / off）。 */
  readonly mood: string
  readonly title?: string
  readonly line?: string
  readonly stamp?: string
  /** 皮索同框 Pose 名。 */
  readonly mascot?: string
  /** 拍时集印进度 [已集, 总数]。 */
  readonly stamps?: readonly [number, number]
  readonly tag?: TicketTag
}

/** 记一张时调用方给的内容（编号 / 时刻 / owner 由册子定）。 */
export type TicketDraft = Omit<TicketRecord, 'id' | 'no' | 'owner' | 'at'>

interface OwnerShelf {
  next: number
  list: TicketRecord[]
}
interface Shelf {
  v: 1
  owners: Record<string, OwnerShelf>
}

const OWNER_RE = /^[A-Za-z0-9:_.@-]{1,64}$/
const MAX_NO = 999_999

export function cleanOwner(v: unknown): string {
  return typeof v === 'string' && OWNER_RE.test(v) ? v : LOCAL_OWNER
}

const short = (v: unknown, n: number) => clipText(v, n)

/** 校验 / 规整一条记录（外来数据、存储读回都走这里）；不合法返回 null。 */
export function parseRecord(v: unknown): TicketRecord | null {
  if (!v || typeof v !== 'object') return null
  const r = v as Record<string, unknown>
  const no = r.no
  const at = r.at
  if (typeof no !== 'number' || !Number.isInteger(no) || no < 1 || no > MAX_NO) return null
  if (typeof at !== 'number' || !Number.isFinite(at) || at <= 0) return null
  const owner = cleanOwner(r.owner)
  const rec: {-readonly [K in keyof TicketRecord]: TicketRecord[K]} = {
    id: `${owner}#${no}`,
    no,
    owner,
    at: Math.round(at),
    source: cleanSource(r.source),
    land: short(r.land, 16) ?? 'gate',
    spot: short(r.spot, 16) ?? '兴安笑满天',
    mood: short(r.mood, 12) ?? 'off',
  }
  const title = short(r.title, TICKET_TEXT_MAX.title)
  const line = short(r.line, TICKET_TEXT_MAX.line)
  const stamp = short(r.stamp, TICKET_TEXT_MAX.stamp)
  const mascot = short(r.mascot, 8)
  const tag = cleanTag(r.tag)
  if (title) rec.title = title
  if (line) rec.line = line
  if (stamp) rec.stamp = stamp
  if (mascot) rec.mascot = mascot
  if (tag) rec.tag = tag
  const st = r.stamps
  if (
    Array.isArray(st) &&
    st.length === 2 &&
    st.every(n => typeof n === 'number' && Number.isInteger(n) && n >= 0 && n <= 999) &&
    st[0] <= st[1]
  ) {
    rec.stamps = [st[0], st[1]]
  }
  return rec
}

export function parseShelf(raw: string | null | undefined): Shelf {
  const empty: Shelf = {v: 1, owners: {}}
  if (!raw) return empty
  let v: unknown
  try {
    v = JSON.parse(raw)
  } catch {
    return empty
  }
  if (!v || typeof v !== 'object' || (v as {v?: unknown}).v !== 1) return empty
  const owners = (v as {owners?: unknown}).owners
  if (!owners || typeof owners !== 'object') return empty
  for (const [key, o] of Object.entries(owners as Record<string, unknown>)) {
    if (!OWNER_RE.test(key) || !o || typeof o !== 'object') continue
    const list: TicketRecord[] = []
    const seen = new Set<number>()
    const rawList = (o as {list?: unknown}).list
    for (const item of Array.isArray(rawList) ? rawList : []) {
      const rec = parseRecord(item)
      if (!rec || rec.owner !== key || seen.has(rec.no)) continue
      seen.add(rec.no)
      list.push(rec)
    }
    list.sort((a, b) => a.no - b.no)
    const n = (o as {next?: unknown}).next
    const top = (list.at(-1)?.no ?? 0) + 1
    const next = typeof n === 'number' && Number.isInteger(n) && n >= 1 && n <= MAX_NO + 1 ? Math.max(n, top) : top
    empty.owners[key] = {next, list: list.slice(-TICKET_BOOK_CAP)}
  }
  return empty
}

export interface TicketBook {
  readonly owner: string
  /** 这会儿能不能再记一张（防刷间隔）。 */
  canAdd(now?: number): boolean
  /** 记一张：过频返回 null。 */
  add(draft: TicketDraft, now?: number): TicketRecord | null
  /** 本玩家的记录（旧 → 新，最多 TICKET_BOOK_CAP 张）。 */
  list(): readonly TicketRecord[]
  /** 本玩家累计记过多少张（含已滚出册子的）。 */
  total(): number
}

/** storage 为 null 或读写抛错时只记内存（本次会话有效）。 */
export function createTicketBook(
  storage: StampStorage | null,
  owner: string = LOCAL_OWNER,
  key: string = MLD_POSTCARD_STORAGE_KEY,
): TicketBook {
  const me = cleanOwner(owner)
  let mem: OwnerShelf = {next: 1, list: []}
  let lastAt = -Infinity
  const read = (): Shelf | null => {
    if (!storage) return null
    try {
      return parseShelf(storage.getItem(key))
    } catch {
      return null
    }
  }
  const sync = (): Shelf | null => {
    const shelf = read()
    const disk = shelf?.owners[me]
    if (disk) {
      const byNo = new Map<number, TicketRecord>()
      for (const r of disk.list) byNo.set(r.no, r)
      for (const r of mem.list) byNo.set(r.no, r)
      const list = [...byNo.values()].sort((a, b) => a.no - b.no).slice(-TICKET_BOOK_CAP)
      mem = {next: Math.max(mem.next, disk.next), list}
    }
    return shelf
  }
  sync()
  const canAdd = (now: number) => now - lastAt >= TICKET_MIN_GAP_MS || now < lastAt
  return {
    owner: me,
    canAdd: (now = Date.now()) => canAdd(now),
    add(draft, now = Date.now()) {
      if (!canAdd(now)) return null
      const shelf = sync()
      const no = Math.min(MAX_NO, mem.next)
      const rec = parseRecord({...draft, no, owner: me, at: now})
      if (!rec) return null
      lastAt = now
      mem = {
        next: Math.min(MAX_NO + 1, no + 1),
        list: [...mem.list.filter(r => r.no !== no), rec].slice(-TICKET_BOOK_CAP),
      }
      if (storage) {
        const out: Shelf = shelf ?? {v: 1, owners: {}}
        out.owners[me] = mem
        try {
          storage.setItem(key, JSON.stringify(out))
        } catch {
          // 配额满 / 被禁用：内存里已记上
        }
      }
      return rec
    },
    list() {
      return mem.list.slice()
    },
    total() {
      return mem.next - 1
    },
  }
}
