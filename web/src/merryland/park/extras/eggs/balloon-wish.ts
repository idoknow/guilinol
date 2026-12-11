/**
 * 气球放飞事件（L0 纯逻辑 · 零 THREE / DOM，可 Node 单测）：多人同园的同步单位、校验、限频、事件总线、票根记录、放飞闸。
 *
 * 状态划分：
 *   每个玩家自己的 —— 图鉴收藏、游园券、手里牵着的那束（balloon-catalog / glol-link，本机存）；
 *   大家都看得到的 —— 放飞事件 BalloonWishEvent（谁、在哪、什么时候、哪些款、什么档、哪句愿望、随机种子）。
 * 本机按 G 也走同一条路：makeWishEvent → wishBus().publishLocal → 订阅端（eggs/index.ts）按事件渲染；
 * 联网层（待接主城 net.ts，见 merryland/HANDOFF.md）只需 onOutgoing 外发、收到别人的调 receiveRemote。
 * 放飞不发券、不发物品（没有可刷的奖励）；远端事件只认图鉴里有的款、档位由本机按款重算，不信发送方。
 */
import {
  BALLOON_BY_ID,
  MAX_BOUQUET,
  TIER_INFO,
  WISH_LINES,
  leadBalloon,
  type BalloonCatalogItem,
  type BalloonTier,
} from './balloon-catalog.ts'
import type { TicketRequest } from '../../../photo/ticket-api.ts'

export interface BalloonWishEvent {
  readonly v: 1
  /** 唯一 id（`玩家:时刻:序号`），各端去重用。 */
  readonly id: string
  readonly player: string
  /** epoch ms。 */
  readonly at: number
  /** 放飞的款式 id（单款，套装已展开；≤ 7）。 */
  readonly items: readonly string[]
  /** 整套还在手里的套装 id（档位按套装算）；接收端核对成员都在 items 里才认。 */
  readonly bundle: string | null
  /** 最高档（收尾礼花档）；接收端按 items + bundle 重算，不信发送方。 */
  readonly tier: BalloonTier
  /** WISH_LINES 下标。 */
  readonly wish: number
  /** 放手点，园区局部系（米）。 */
  readonly x: number
  readonly y: number
  readonly z: number
  /** 飘动 / 炸花随机种子（各端画面一致）。 */
  readonly seed: number
}

/** 套装 id 合法且成员都在 items 里 → 返回套装 id，否则 null。 */
export function bundleOf(items: readonly string[], bundle: unknown): string | null {
  if (typeof bundle !== 'string') return null
  const b = BALLOON_BY_ID.get(bundle)
  if (!b?.bundle || b.bundle.length === 0) return null
  return b.bundle.every(id => items.includes(id)) ? b.id : null
}

export function tierOf(items: readonly string[], bundle: string | null = null): BalloonTier {
  let t: BalloonTier = 1
  for (const id of items) {
    const it = BALLOON_BY_ID.get(id)
    if (it && it.tier > t) t = it.tier
  }
  const b = bundle ? BALLOON_BY_ID.get(bundle) : undefined
  if (b && bundleOf(items, bundle) && b.tier > t) t = b.tier
  return t
}

export function makeWishEvent(o: {
  readonly player: string
  readonly at: number
  readonly seq: number
  readonly items: readonly string[]
  readonly bundle?: string | null
  readonly wishText: string
  readonly x: number
  readonly y: number
  readonly z: number
}): BalloonWishEvent {
  const items = o.items.filter(id => BALLOON_BY_ID.has(id) && !BALLOON_BY_ID.get(id)!.bundle).slice(0, MAX_BOUQUET)
  const bundle = bundleOf(items, o.bundle ?? null)
  const w = WISH_LINES.indexOf(o.wishText)
  return {
    v: 1,
    id: `${o.player}:${Math.round(o.at)}:${o.seq}`,
    player: o.player,
    at: Math.round(o.at),
    items,
    bundle,
    tier: tierOf(items, bundle),
    wish: w < 0 ? 0 : w,
    x: o.x,
    y: o.y,
    z: o.z,
    seed: (Math.imul(Math.round(o.at) ^ (o.seq * 0x9e3779b1), 0x85ebca6b) >>> 1) & 0x7fffffff,
  }
}

const fin = (n: unknown, lo: number, hi: number): n is number => typeof n === 'number' && Number.isFinite(n) && n >= lo && n <= hi

/** 远端来的事件：结构 / 范围全查，档位按款重算；不合格返回 null。 */
export function sanitizeWishEvent(raw: unknown): BalloonWishEvent | null {
  if (!raw || typeof raw !== 'object') return null
  const r = raw as Record<string, unknown>
  if (r.v !== 1) return null
  if (typeof r.id !== 'string' || r.id.length === 0 || r.id.length > 96) return null
  if (typeof r.player !== 'string' || r.player.length === 0 || r.player.length > 48) return null
  if (!fin(r.at, 0, 1e14)) return null
  if (!Array.isArray(r.items) || r.items.length === 0 || r.items.length > MAX_BOUQUET) return null
  const items: string[] = []
  for (const id of r.items) {
    const it = typeof id === 'string' ? BALLOON_BY_ID.get(id) : undefined
    if (!it || it.bundle) return null
    items.push(it.id)
  }
  if (!fin(r.wish, 0, WISH_LINES.length - 1) || !Number.isInteger(r.wish)) return null
  if (!fin(r.x, -2000, 2000) || !fin(r.y, -50, 400) || !fin(r.z, -2000, 2000)) return null
  if (!fin(r.seed, 0, 0x7fffffff)) return null
  if (r.bundle != null && bundleOf(items, r.bundle) === null) return null
  const bundle = bundleOf(items, r.bundle)
  return { v: 1, id: r.id, player: r.player, at: r.at, items, bundle, tier: tierOf(items, bundle), wish: r.wish, x: r.x, y: r.y, z: r.z, seed: Math.floor(r.seed) }
}

/** 每个玩家的放飞限频：两次至少隔 gapMs，一分钟最多 perMin 次（防刷屏）。 */
export function createWishGate(gapMs = 2500, perMin = 10): { allow(player: string, now: number): boolean } {
  const log = new Map<string, number[]>()
  return {
    allow(player, now) {
      const arr = log.get(player) ?? []
      const fresh = arr.filter(t => now - t < 60_000)
      const last = fresh[fresh.length - 1]
      if ((last !== undefined && now - last < gapMs) || fresh.length >= perMin) {
        log.set(player, fresh)
        return false
      }
      fresh.push(now)
      log.set(player, fresh)
      if (log.size > 256) log.delete(log.keys().next().value as string)
      return true
    },
  }
}

export type WishOrigin = 'local' | 'remote'

export interface WishBus {
  /** 本机放飞：先给渲染端，再给联网层外发。 */
  publishLocal(ev: BalloonWishEvent): void
  /** 联网层收到别人的：校验 + 限频 + 去重后给渲染端；返回实际收下的事件。 */
  receiveRemote(raw: unknown, now?: number): BalloonWishEvent | null
  /** 渲染端订阅（本机与远端同一条路）。 */
  onWish(fn: (ev: BalloonWishEvent, origin: WishOrigin) => void): () => void
  /** 联网层订阅外发。 */
  onOutgoing(fn: (ev: BalloonWishEvent) => void): () => void
}

export function createWishBus(gate = createWishGate()): WishBus {
  const listeners = new Set<(ev: BalloonWishEvent, origin: WishOrigin) => void>()
  const outgoing = new Set<(ev: BalloonWishEvent) => void>()
  const seen: string[] = []
  const mark = (id: string): boolean => {
    if (seen.includes(id)) return false
    seen.push(id)
    if (seen.length > 64) seen.shift()
    return true
  }
  const emit = (ev: BalloonWishEvent, origin: WishOrigin) => {
    for (const fn of listeners) {
      try {
        fn(ev, origin)
      } catch {
        // 单个订阅者出错不影响别人
      }
    }
  }
  return {
    publishLocal(ev) {
      if (!mark(ev.id)) return
      emit(ev, 'local')
      for (const fn of outgoing) {
        try {
          fn(ev)
        } catch {
          // 外发失败不影响本机画面
        }
      }
    },
    receiveRemote(raw, now = Date.now()) {
      const ev = sanitizeWishEvent(raw)
      if (!ev || seen.includes(ev.id) || !gate.allow(ev.player, now)) return null
      mark(ev.id)
      emit(ev, 'remote')
      return ev
    },
    onWish(fn) {
      listeners.add(fn)
      return () => listeners.delete(fn)
    },
    onOutgoing(fn) {
      outgoing.add(fn)
      return () => outgoing.delete(fn)
    },
  }
}

const BUS_KEY = '__mldBalloonWishBus'

/** 全局单例（挂 globalThis：热更新载两份模块也只有一条总线；联网层从这里取）。 */
export function wishBus(): WishBus {
  const g = globalThis as { [BUS_KEY]?: WishBus }
  return (g[BUS_KEY] ??= createWishBus())
}

// ── 放飞闸 ────────────────────────────────────────────────────────────────

/** 乘坐中 G 是设施自己的键（画舫航行中 G 放湖心礼花）：这些项目乘坐段 G 让给设施，触屏「放飞」键照常。 */
export const G_KEY_RIDES: ReadonlySet<string> = new Set(['mantuoluo.cruise'])

export type WishBlock = 'empty' | 'typing' | 'ride-key' | 'shop'

export interface WishBlockInput {
  readonly count: number
  readonly via: 'key' | 'touch'
  /** 焦点在输入框（聊天等）。 */
  readonly typing: boolean
  readonly shopOpen: boolean
  readonly rideId: string | null
  readonly rideStage: string
}

/**
 * 全园可放：园路、排队、乘坐、拍照、小游戏中都行；只在以下情况不放：
 *   empty    手里没气球；
 *   typing   键盘在输入框里打字；
 *   ride-key 乘坐的设施自己用 G（只拦键盘，触屏键照常）；
 *   shop     触屏下气球店开着（店里有自己的「放飞许愿」按钮，店窗盖住情境键）；键盘 G 在店里照放，用店里选的愿望。
 */
export function wishBlock(i: WishBlockInput): WishBlock | null {
  if (i.count <= 0) return 'empty'
  if (i.via === 'key' && i.typing) return 'typing'
  if (i.via === 'key' && i.rideId && G_KEY_RIDES.has(i.rideId) && i.rideStage === 'ride') return 'ride-key'
  if (i.via === 'touch' && i.shopOpen) return 'shop'
  return null
}

// ── 特效预算 ──────────────────────────────────────────────────────────────

/** 同时有几场放飞以内按满额出粒子；更多时按比例摊薄（十几个人同时放，总粒子数封顶不掉帧）。 */
export const FX_FULL_EVENTS = 3
/** 同时在天上飞的气球实体上限（超出的远端放飞只出炸花，不建模型）。 */
export const FLYING_CAP = { desktop: 28, mobile: 14 } as const
/** 放飞粒子池容量（一个 Points、一次 DC）：满了顶掉最老的，成本封顶不随人数涨。 */
export const FX_POOL = { desktop: 640, mobile: 320 } as const
/** 远端放飞：多远内建模型、多远内只出炸花（米）。 */
export const REMOTE_MESH_M = 90
export const REMOTE_FX_M = 220

export function fxShare(activeEvents: number): number {
  return activeEvents <= FX_FULL_EVENTS ? 1 : FX_FULL_EVENTS / activeEvents
}

/** 一次炸花实际粒子数：档位额度 × 手机减半 × 同屏摊薄，至少 4 颗。 */
export function fxCount(base: number, mobile: boolean, share: number): number {
  if (base <= 0) return 0
  return Math.max(4, Math.round(base * (mobile ? 0.5 : 1) * share))
}

export type RemoteDetail = 'full' | 'fx' | 'none'

export function remoteDetail(distM: number, flyingNow: number, cap: number): RemoteDetail {
  if (distM <= REMOTE_MESH_M && flyingNow < cap) return 'full'
  return distM <= REMOTE_FX_M ? 'fx' : 'none'
}

// ── 票根记录 ──────────────────────────────────────────────────────────────

/** 放飞后记一张票根的请求（photo/ticket-api.ts 的 TicketRequest，不含回调）。 */
export type WishTicketRequest = Omit<TicketRequest, 'onDone'>

/** 等气球飞进画面再按快门（ms）：档越高飞得越慢越大，晚一点拍。 */
export const TICKET_DELAY_MS: Readonly<Record<BalloonTier, number>> = { 1: 650, 2: 750, 3: 850, 4: 1000 }

/**
 * 放飞 → 票根请求：主题 = 领头那款名，一句话 = 愿望，邮戳 = 「档名放飞」，tag 带档位 / 颗数 / 领头款 / 事件 id。
 * open=false 时只记进票根册（乘坐中、小游戏中不弹预览打断）。
 */
export function wishTicketRequest(ev: BalloonWishEvent, open: boolean): WishTicketRequest {
  const items = ev.items.map(id => BALLOON_BY_ID.get(id)).filter((b): b is BalloonCatalogItem => !!b)
  const lead = (ev.bundle ? BALLOON_BY_ID.get(ev.bundle) : undefined) ?? leadBalloon(items)
  const name = lead?.name ?? '心愿气球'
  const tierName = TIER_INFO[ev.tier].name
  return {
    source: 'balloon',
    title: items.length > 1 ? `${name}等${items.length}球` : name,
    line: WISH_LINES[ev.wish] ?? WISH_LINES[0]!,
    stamp: `${tierName}放飞`,
    tag: { tier: ev.tier, count: items.length, lead: lead?.id ?? '', wish: ev.id },
    delayMs: TICKET_DELAY_MS[ev.tier],
    open,
  }
}
