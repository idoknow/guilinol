/**
 * 富甲天下市场模块：无人买地时的拍卖、玩家间换地换钱交易与对应 AI 决策。
 */
import {TILES} from './contract'
import {GROUPS, buildCost, buy, groupComplete, redeemCost, type Game} from './rules'

const round10 = (n: number) => Math.round(n / 10) * 10

// ───────── 拍卖 ─────────

export interface Auction {
  tile: number
  /** 当前最高价，0 = 还没人出价 */
  price: number
  /** 当前最高价是谁，-1 = 没人 */
  leader: number
  /** 还在场的人，按出价顺序 */
  open: number[]
  /** 下一个轮到 open 里第几个 */
  at: number
  /** 本场拍卖缓存的各座位心里价 */
  limits?: Record<number, number>
}

export const auctionFloor = (price: number) => Math.max(10, round10(price * 0.3))
export const bidStep = (price: number) => Math.max(10, round10(price * 0.1))

/** 开拍：没破产且现钱够底价的座位入场，从当前回合下一家开始，当前座位排最后 */
export function auctionStart(g: Game, tile: number): Auction {
  const floor = auctionFloor(g.tiles[tile]?.price ?? 0)
  const n = g.seats.length
  const open: number[] = []
  for (let k = 1; k <= n; k++) {
    const seat = (g.turn + k) % n
    const s = g.seats[seat]
    if (s && !s.out && s.cash >= floor) open.push(seat)
  }
  return {tile, price: 0, leader: -1, open, at: 0, limits: {}}
}

export function auctionDone(a: Auction): boolean {
  return a.open.length === 0 || (a.open.length === 1 && a.open[0] === a.leader)
}

/** 当前轮到谁出价；-1 表示拍卖结束 */
export function auctionTurn(a: Auction): number {
  return auctionDone(a) ? -1 : a.open[a.at]
}

export function auctionBid(a: Auction, seat: number, amount: number): void {
  if (auctionDone(a) || a.leader === seat) return
  const idx = a.open.indexOf(seat)
  if (idx < 0) return
  const tilePrice = TILES[a.tile]?.price ?? 0
  const min = a.price > 0 ? a.price + bidStep(tilePrice) : auctionFloor(tilePrice)
  if (amount < min) return
  a.price = amount
  a.leader = seat
  a.at = (idx + 1) % a.open.length
}

export function auctionPass(a: Auction, seat: number): void {
  const idx = a.open.indexOf(seat)
  if (idx < 0) return
  a.open.splice(idx, 1)
  if (a.open.length === 0) {
    a.at = 0
  } else if (idx < a.at) {
    a.at--
  } else if (a.at >= a.open.length) {
    a.at = 0
  }
}

/** AI 心里价：按地块对该座位估值浮动，不超过现钱留 80 底钱 */
export function aiBidLimit(g: Game, seat: number, tile: number): number {
  const s = g.seats[seat]
  if (!s || s.out) return 0
  const raw = Math.round(tileValue(g, seat, tile) * (0.85 + g.rng() * 0.3))
  return Math.max(0, Math.min(raw, s.cash - 80))
}

/** AI 这一口出价；不超心里价就加一手，否则返回 null 放弃 */
export function aiBid(g: Game, a: Auction, seat: number): number | null {
  const s = g.seats[seat]
  if (!s || s.out || auctionDone(a)) return null
  if (!a.limits) a.limits = {}
  let limit = a.limits[seat]
  if (limit === undefined) {
    limit = aiBidLimit(g, seat, a.tile)
    a.limits[seat] = limit
  }
  const tilePrice = g.tiles[a.tile]?.price ?? 0
  const next = a.price > 0 ? a.price + bidStep(tilePrice) : auctionFloor(tilePrice)
  if (next > limit || next > s.cash) return null
  return next
}

/** 拍卖结算：有人出价则落到最高出价人名下，不改 g.turn */
export function auctionSettle(g: Game, a: Auction): {winner: number; price: number} | null {
  if (a.leader < 0 || a.price <= 0) return null
  if (!buy(g, a.tile, a.price, a.leader)) return null
  return {winner: a.leader, price: a.price}
}

// ───────── 交易 ─────────

export interface TradeOffer {
  from: number
  to: number
  /** from 给 to 的地 */
  give: number[]
  /** to 给 from 的地 */
  take: number[]
  /** 正数：from 另付 to；负数：to 另付 from */
  cash: number
}

/** 该地能否拿出来交易：归 seat，地块则同片区不能有 3 级以上楼 */
export function tradable(g: Game, seat: number, tile: number): boolean {
  const t = g.tiles[tile],
    o = g.owners[tile],
    s = g.seats[seat]
  if (!t || !o || !s || s.out || o.owner !== seat) return false
  if (t.kind === 'land' && t.group) {
    return !g.tiles.some((x, i) => x.group === t.group && (g.owners[i]?.level ?? 0) >= 3)
  }
  return true
}

function tileBase(g: Game, tile: number): number {
  const t = g.tiles[tile]
  if (!t?.price) return 0
  const o = g.owners[tile]
  let base = t.price
  if (t.kind === 'land' && o && o.level > 1) base += (o.level - 1) * buildCost(g, tile)
  if (o?.mortgaged) base -= redeemCost(g, tile) * 0.5
  return base
}

/** 这块地对 seat 值多少（按片区收齐潜力、码头车站数、老字号联动加权） */
export function tileValue(g: Game, seat: number, tile: number): number {
  const t = g.tiles[tile]
  if (!t?.price) return 0
  const base = tileBase(g, tile)
  if (t.kind === 'land' && t.group) {
    let m = 0,
      k = 0
    for (let i = 0; i < g.tiles.length; i++) {
      if (g.tiles[i].group !== t.group) continue
      m++
      if (i !== tile && g.owners[i]?.owner === seat) k++
    }
    const mult = m > 0 && k === m - 1 ? 2.6 : k >= 1 ? 1.4 : 1
    return Math.round(base * mult)
  }
  if (t.kind === 'station') {
    const n = g.tiles.filter((x, i) => i !== tile && x.kind === 'station' && g.owners[i]?.owner === seat).length
    return Math.round(base * (1 + 0.5 * n))
  }
  if (t.kind === 'industry') {
    const hasOther = g.tiles.some((x, i) => i !== tile && x.kind === 'industry' && g.owners[i]?.owner === seat)
    return Math.round(base * (hasOther ? 1.6 : 1))
  }
  return Math.round(base)
}

/** 这笔交易对 seat（from 或 to）的净值变化 */
export function tradeGain(g: Game, seat: number, offer: TradeOffer): number {
  const sum = (tiles: readonly number[]) => tiles.reduce((n, t) => n + tileValue(g, seat, t), 0)
  if (seat === offer.from) return sum(offer.take) - sum(offer.give) - offer.cash
  if (seat === offer.to) return sum(offer.give) - sum(offer.take) + offer.cash
  return 0
}

export function validTrade(g: Game, offer: TradeOffer): boolean {
  const from = g.seats[offer.from],
    to = g.seats[offer.to]
  if (!from || !to || offer.from === offer.to || from.out || to.out) return false
  if (!Number.isFinite(offer.cash)) return false
  if (offer.give.length === 0 && offer.take.length === 0 && offer.cash === 0) return false
  if (new Set(offer.give).size !== offer.give.length || new Set(offer.take).size !== offer.take.length) return false
  if (!offer.give.every(t => tradable(g, offer.from, t))) return false
  if (!offer.take.every(t => tradable(g, offer.to, t))) return false
  if (offer.cash > 0 && from.cash < offer.cash) return false
  if (offer.cash < 0 && to.cash < -offer.cash) return false
  return true
}

/** 交易后 from 是否因此新收齐了至少一个片区 */
function completesForFrom(g: Game, offer: TradeOffer): boolean {
  const giveSet = new Set(offer.give),
    takeSet = new Set(offer.take),
    checked = new Set<string>()
  for (const tile of offer.take) {
    const group = g.tiles[tile]?.group
    if (!group || checked.has(group)) continue
    checked.add(group)
    if (g.tiles.every((t, i) => t.group !== group || g.owners[i]?.owner === offer.from)) continue
    const done = g.tiles.every((t, i) => {
      if (t.group !== group) return true
      if (takeSet.has(i)) return true
      if (giveSet.has(i)) return false
      return g.owners[i]?.owner === offer.from
    })
    if (done) return true
  }
  return false
}

/** 从 offer.to 角度判断是否接受这笔交易 */
export function aiAccepts(g: Game, offer: TradeOffer): boolean {
  if (!validTrade(g, offer)) return false
  const givenVal = offer.take.reduce((n, t) => n + tileValue(g, offer.to, t), 0)
  const toGain = tradeGain(g, offer.to, offer)
  if (toGain < 30 + 0.05 * givenVal) return false
  if (completesForFrom(g, offer) && toGain < 0.5 * tradeGain(g, offer.from, offer)) return false
  return true
}

/** 成交：换主人（保留等级与抵押）、现钱转手；返回新收齐的片区 id，不改 g.turn */
export function applyTrade(g: Game, offer: TradeOffer): {completed: string[]} {
  if (!validTrade(g, offer)) return {completed: []}
  const before = new Map<string, number>()
  for (let i = 0; i < g.tiles.length; i++) {
    const group = g.tiles[i].group,
      o = g.owners[i]
    if (group && o && !before.has(group) && groupComplete(g, i)) before.set(group, o.owner)
  }
  for (const tile of offer.give) {
    const o = g.owners[tile]
    if (o) o.owner = offer.to
  }
  for (const tile of offer.take) {
    const o = g.owners[tile]
    if (o) o.owner = offer.from
  }
  g.seats[offer.from].cash -= offer.cash
  g.seats[offer.to].cash += offer.cash
  const completed: string[] = [],
    seen = new Set<string>()
  for (const tile of [...offer.give, ...offer.take]) {
    const group = g.tiles[tile]?.group,
      o = g.owners[tile]
    if (!group || !o || seen.has(group)) continue
    if (groupComplete(g, tile) && before.get(group) !== o.owner) {
      seen.add(group)
      completed.push(group)
    }
  }
  return {completed}
}

/** 为 AI 寻找可凑齐片区的交易提案；满足冷却与预算时返回提案并更新 lastTrade */
export function aiProposal(g: Game, seat: number): TradeOffer | null {
  const me = g.seats[seat]
  if (!me || me.out || g.round - me.lastTrade < 3) return null
  const maxCash = Math.max(0, me.cash - 150)
  for (const group of GROUPS) {
    const tiles: number[] = []
    for (let i = 0; i < g.tiles.length; i++) if (g.tiles[i].group === group) tiles.push(i)
    const mine = tiles.filter(i => g.owners[i]?.owner === seat)
    if (mine.length === 0 || mine.length === tiles.length) continue
    const missing = tiles.filter(i => g.owners[i]?.owner !== seat)
    if (missing.length > 2) continue
    const target = g.owners[missing[0]]?.owner
    if (target === undefined || target === seat || g.seats[target]?.out) continue
    if (!missing.every(i => g.owners[i]?.owner === target && tradable(g, target, i))) continue

    const takeVal = missing.reduce((n, i) => n + tileValue(g, seat, i), 0)
    let giveTile = -1,
      bestEdge = 0
    for (let i = 0; i < g.tiles.length; i++) {
      if (g.tiles[i].group === group || !tradable(g, seat, i) || groupComplete(g, i)) continue
      const base = tileBase(g, i)
      const valToB = tileValue(g, target, i)
      const valToMe = tileValue(g, seat, i)
      if (base > 0 && valToB >= base * 1.4 && valToMe < takeVal) {
        const edge = valToB - valToMe
        if (edge > bestEdge) {
          bestEdge = edge
          giveTile = i
        }
      }
    }

    const missingPrice = missing.reduce((n, i) => n + (g.tiles[i].price ?? 0), 0)
    const step = bidStep(missingPrice)
    const giveOptions = giveTile >= 0 ? [[giveTile], []] : [[]]
    for (const give of giveOptions) {
      for (let cash = 0; cash <= maxCash; cash += step) {
        const offer: TradeOffer = {from: seat, to: target, give, take: missing, cash}
        if (validTrade(g, offer) && aiAccepts(g, offer) && tradeGain(g, seat, offer) > 0) {
          me.lastTrade = g.round
          return offer
        }
      }
    }
  }
  return null
}
