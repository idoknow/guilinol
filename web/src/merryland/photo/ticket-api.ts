/**
 * 「记一张票根」通用接口（12-09）：任何玩法要出一张笑满天纪念票根，都只调 requestTicket()。
 *
 * - 走 window 事件（MLD_TICKET_EVENT），玩法模块不依赖 runtime；runtime 受理时 preventDefault，
 *   所以 requestTicket() 同步返回「受理了没有」（不在园 / 正在出片 / 过频 = false）。
 * - 受理后：按 delayMs 等一会儿 → 离屏满血出片 → 合成横版票根 → 记进本玩家票根册（ticket-book.ts）→ 默认弹预览。
 *   结果经 onDone 回给调用方（失败给 null）。
 * - 请求里的文字会被裁长度、去控制字符（normalizeRequest），玩法传什么都不会撑破票面；
 *   票根不发奖励，所以不进经济结算（以后要挂奖励，先在 lib/economy.ts 登记上限，由服务端裁定）。
 * 纯逻辑（除 requestTicket 里的 window 事件），Node 单测。
 */
import type {TicketRecord} from './ticket-book.ts'

export const MLD_TICKET_EVENT = 'mld:ticket'

/** 玩法自带的小块数据（如气球档位、颗数）：只收 ≤ 8 个键，值是短字符串 / 有限数 / 布尔。 */
export type TicketTag = Readonly<Record<string, string | number | boolean>>

export interface TicketRequest {
  /** 来源玩法 id（小写字母 / 数字 / . - _，≤ 24）：'snap' 拍票根键、'photo-spot' 合影点、'balloon' 气球放飞… */
  readonly source: string
  /** 票面主题（≤ 10 字），缺省 = 玩家所在片区 / 机位名。 */
  readonly title?: string
  /** 票面一句话（≤ 28 字），如心愿；缺省 = 氛围短句。 */
  readonly line?: string
  /** 限定邮戳字样（≤ 6 字），如「灵湖许愿放飞」。 */
  readonly stamp?: string
  readonly tag?: TicketTag
  /** 出片后弹票根预览，默认 true；false = 只记进票根册、角落提示一句。 */
  readonly open?: boolean
  /** 等多久再按快门（ms，0–4000）：让气球飞进画面之类。默认 0。 */
  readonly delayMs?: number
  /** 玩法指定的固定机位（如合影打卡从木箱相机拍整排人）；缺省 = 人像机位（photo/portrait.ts）。 */
  readonly frame?: TicketFrame
  /** 出片结束回调：成功给这张的记录，失败 / 作废给 null。 */
  readonly onDone?: (rec: TicketRecord | null) => void
}

/** 固定机位：世界坐标眼位、看向点、票面照片竖直视角（度，15–80）。 */
export interface TicketFrame {
  readonly eye: readonly [number, number, number]
  readonly at: readonly [number, number, number]
  readonly fovDeg: number
}

/** 规整后的请求（字段都已裁好）。 */
export interface TicketRequestClean {
  readonly source: string
  readonly title?: string
  readonly line?: string
  readonly stamp?: string
  readonly tag?: TicketTag
  readonly open: boolean
  readonly delayMs: number
  readonly frame?: TicketFrame
}

export const TICKET_TEXT_MAX = {title: 10, line: 28, stamp: 6} as const
const TAG_KEYS = 8
const TAG_KEY_LEN = 16
const TAG_VAL_LEN = 24

/** 去控制字符、合并空白、按字（码点）截断；空串 → undefined。 */
export function clipText(v: unknown, max: number): string | undefined {
  if (typeof v !== 'string') return undefined
  // 控制字符（含 U+2028 / U+2029 行分隔符）一律当空白
  const flat = Array.from(v, ch => {
    const c = ch.codePointAt(0) ?? 0
    return c < 0x20 || c === 0x7f || c === 0x2028 || c === 0x2029 ? ' ' : ch
  }).join('')
  const s = flat.replace(/\s+/g, ' ').trim()
  if (!s) return undefined
  const cps = Array.from(s)
  return cps.length > max ? cps.slice(0, max).join('') : s
}

export function cleanSource(v: unknown): string {
  const s = typeof v === 'string' ? v.trim().toLowerCase() : ''
  return /^[a-z0-9][a-z0-9._-]{0,23}$/.test(s) ? s : 'snap'
}

export function cleanTag(v: unknown): TicketTag | undefined {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return undefined
  const out: Record<string, string | number | boolean> = {}
  let n = 0
  for (const [k, raw] of Object.entries(v as Record<string, unknown>)) {
    if (n >= TAG_KEYS) break
    if (!/^[A-Za-z0-9_]{1,16}$/.test(k) || k.length > TAG_KEY_LEN) continue
    let val: string | number | boolean | undefined
    if (typeof raw === 'boolean') val = raw
    else if (typeof raw === 'number' && Number.isFinite(raw)) val = Math.round(raw * 1000) / 1000
    else val = clipText(raw, TAG_VAL_LEN)
    if (val === undefined) continue
    out[k] = val
    n++
  }
  return n > 0 ? out : undefined
}

const vec3 = (v: unknown): [number, number, number] | null =>
  Array.isArray(v) && v.length === 3 && v.every(n => typeof n === 'number' && Number.isFinite(n) && Math.abs(n) < 1e4) ? [v[0], v[1], v[2]] : null

/** 固定机位：三元有限数、眼位离看向点 0.5–60 m、视角夹到 15–80 度；不合格 = undefined（回落人像机位）。 */
export function cleanFrame(v: unknown): TicketFrame | undefined {
  if (!v || typeof v !== 'object') return undefined
  const f = v as {eye?: unknown; at?: unknown; fovDeg?: unknown}
  const eye = vec3(f.eye)
  const at = vec3(f.at)
  if (!eye || !at || typeof f.fovDeg !== 'number' || !Number.isFinite(f.fovDeg)) return undefined
  const d = Math.hypot(eye[0] - at[0], eye[1] - at[1], eye[2] - at[2])
  if (!(d >= 0.5 && d <= 60)) return undefined
  return {eye, at, fovDeg: Math.max(15, Math.min(80, f.fovDeg))}
}

export function normalizeRequest(req: Partial<TicketRequest> | null | undefined): TicketRequestClean {
  const r = req ?? {}
  const d = typeof r.delayMs === 'number' && Number.isFinite(r.delayMs) ? Math.round(r.delayMs) : 0
  const out: {-readonly [K in keyof TicketRequestClean]: TicketRequestClean[K]} = {
    source: cleanSource(r.source),
    open: r.open !== false,
    delayMs: Math.max(0, Math.min(4000, d)),
  }
  const title = clipText(r.title, TICKET_TEXT_MAX.title)
  const line = clipText(r.line, TICKET_TEXT_MAX.line)
  const stamp = clipText(r.stamp, TICKET_TEXT_MAX.stamp)
  const tag = cleanTag(r.tag)
  const frame = cleanFrame(r.frame)
  if (title) out.title = title
  if (line) out.line = line
  if (stamp) out.stamp = stamp
  if (tag) out.tag = tag
  if (frame) out.frame = frame
  return out
}

/**
 * 请求出一张票根。返回 true = runtime 已受理（之后结果经 onDone 回来）；
 * false = 没受理（不在园 / 正在出片 / 离上一张太近 / 非浏览器），onDone 不会被调用。
 */
export function requestTicket(req: TicketRequest): boolean {
  if (typeof window === 'undefined' || typeof CustomEvent === 'undefined') return false
  const ev = new CustomEvent<TicketRequest>(MLD_TICKET_EVENT, {detail: req, cancelable: true})
  return !window.dispatchEvent(ev)
}

/** runtime 侧：受理函数返回 true 即视为受理。返回注销函数。 */
export function onTicketRequest(accept: (req: TicketRequest) => boolean): () => void {
  if (typeof window === 'undefined') return () => {}
  const h = (ev: Event) => {
    const req = (ev as CustomEvent<TicketRequest>).detail
    if (req && accept(req)) ev.preventDefault()
  }
  window.addEventListener(MLD_TICKET_EVENT, h)
  return () => window.removeEventListener(MLD_TICKET_EVENT, h)
}
