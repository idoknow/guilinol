/**
 * 富甲天下规则：纯逻辑，不碰画面和主城钱包；淘汰只剩一家或打满 40 回打烊结算。
 */
import {CARDS, HAND_MAX, ITEM_NAME, type CardDef, type Carrier, type Item} from './cards'
import {LUDI, TILES, type CardDeck, type SeatDef, type TileDef, type Weather} from './contract'
import {ROLE_IDS, type RoleId} from './roles'

export const START_CASH = 1500
/** 壮家绣球手「嫁妆薄」开局少的现金 */
export const BALL_DOWRY = 200
/** 抽中解签先生挑的签付多少签钱 */
export const SIGN_FEE = 30
export const SALARY = 200
export const MAX_LEVEL = 4
export const CLOSE_ROUND = 40
export const BAIL = 50
export const GROUPS = ['city', 'north', 'qixing', 'lakes', 'upriver', 'gallery', 'yangshuo', 'crown'] as const

/** 地租 = 地价 × 倍率[等级]；买地即盖 1 级吊脚楼，收齐片区可加盖到 4 级地标 */
const RENT_MULT = [0, 0.25, 0.8, 1.6, 2.6]
const NIGHT_TILES = new Set(['zhengyang', 'dongxixiang', 'twin-pagodas', 'rongshan', 'west-street'])
const DAY_TILES = new Set([
  'diecai',
  'fubo',
  'qixing',
  'camel',
  'xiangbi',
  'guanyan',
  'yangdi',
  'jiuma',
  'xingping',
  'yulong',
  'moon-hill',
  'longji',
])

export {CARDS}

export const round5 = (n: number) => Math.round(n / 5) * 5

/** 涨价倍率（作用于所有过路钱）：第 1–6 回 1；第 7 回起每 3 回 +0.3。400 局全 AI 模拟中位数 19 回、90% 分位 28 回 */
export const inflation = (round: number) =>
  round < 7 ? 1 : Math.round((1 + 0.3 * Math.floor((round - 4) / 3)) * 10) / 10

/** 地契上的过路钱表：1–4 级（片区收齐、时段、旺季、涨价另算） */
export const rentTable = (price: number) => RENT_MULT.slice(1).map(m => Math.max(5, round5(price * m)))

/** 这格吃哪个时段的翻倍 */
export const boostOf = (id: string): 'day' | 'night' | null =>
  NIGHT_TILES.has(id) ? 'night' : DAY_TILES.has(id) ? 'day' : null

export interface SeatState extends SeatDef {
  cash: number
  pos: number
  /** 还要在芦笛岩停几回合 */
  stuck: number
  out: boolean
  /** 手牌，最多 HAND_MAX 张，可重复 */
  items: Item[]
  role: RoleId
  /** 过了几次十字街（往前走经过或停在十字街、领工资那一下）：一圈攒回一次绝技 */
  laps: number
  /** 绝技在第几圈用的；等于 laps 就是这一圈用过了，过十字街才能再用；-1 = 还没用过 */
  usedLap: number
  /** 罗汉果郎中「妙手回春」用过了（一局一次） */
  saved: boolean
  /** 第几个破产（名次用）；没破产为 0 */
  outOrder: number
  /** 上次主动发起交易是第几回（AI 限频用），没发起过为 0 */
  lastTrade: number
}

export interface Owned {
  owner: number
  /** 地块 1–4；码头车站、老字号恒为 0 */
  level: number
  mortgaged: boolean
}

/** 本回合掷骰前打出的手牌效果；startTurn 清空 */
export interface TurnFx {
  freeRent: boolean
  halfRent: boolean
  triple: boolean
  /** 0 = 没定点；1–6 = 其中一颗骰定为这个点 */
  fixed: number
}

export interface Game {
  tiles: readonly TileDef[]
  seats: SeatState[]
  owners: (Owned | null)[]
  /** 当前座位 */
  turn: number
  /** 第几回（四人各走一次算一回），从 1 起 */
  round: number
  weather: Weather
  over: boolean
  winner: number
  /** 打满 CLOSE_ROUND 回打烊收场 */
  closed: boolean
  rng: () => number
  /** 每副牌下一张的下标（洗过的顺序） */
  decks: Record<CardDeck, number[]>
  /** 解签先生挑上牌顶的那张签：谁抽到付先生 SIGN_FEE */
  signs: Partial<Record<CardDeck, {card: string; seat: number}>>
  fx: TurnFx
  season: string
  nextSeason: string
  /** 已破产几家，给 outOrder 编号 */
  outCount: number
}

const emptyFx = (): TurnFx => ({freeRent: false, halfRent: false, triple: false, fixed: 0})

export function seededRng(seed: number): () => number {
  let s = seed | 0
  return () => {
    s = (s + 0x6d2b79f5) | 0
    let t = Math.imul(s ^ (s >>> 15), 1 | s)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

function shuffled(n: number[], rng: () => number): number[] {
  const a = [...n]
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1))
    ;[a[i], a[j]] = [a[j], a[i]]
  }
  return a
}

function pickSeason(rng: () => number, exclude?: string): string {
  const pool = exclude ? GROUPS.filter(g => g !== exclude) : GROUPS
  return pool[Math.floor(rng() * pool.length)]
}

export function newGame(seats: readonly (SeatDef & {role?: RoleId})[], seed: number): Game {
  const rng = seededRng(seed)
  const ids = (deck: CardDeck) => CARDS.map((c, i) => (c.deck === deck ? i : -1)).filter(i => i >= 0)
  const season = pickSeason(rng)
  const nextSeason = pickSeason(rng, season)
  return {
    tiles: TILES,
    seats: seats.map((s, i) => ({
      ...s,
      role: s.role ?? ROLE_IDS[i % ROLE_IDS.length],
      cash: START_CASH - ((s.role ?? ROLE_IDS[i % ROLE_IDS.length]) === 'ball' ? BALL_DOWRY : 0),
      pos: 0,
      stuck: 0,
      out: false,
      items: [],
      laps: 0,
      usedLap: -1,
      saved: false,
      outOrder: 0,
      lastTrade: 0,
    })),
    owners: TILES.map(() => null),
    turn: 0,
    round: 1,
    weather: 'clear',
    over: false,
    winner: -1,
    closed: false,
    rng,
    decks: {chance: shuffled(ids('chance'), rng), venture: shuffled(ids('venture'), rng)},
    signs: {},
    fx: emptyFx(),
    season,
    nextSeason,
    outCount: 0,
  }
}

/** 钟点：第 1 回 6 点，每回 +1.2 小时，日夜循环 */
export const hourOf = (round: number) => (6 + 1.2 * (round - 1)) % 24
export const isNight = (hour: number) => hour >= 19 || hour < 5
export const isDay = (hour: number) => hour >= 8 && hour <= 16

/** 时段加成落在哪些格，界面标亮用 */
export const boostedNow = (g: Game, id: string) => {
  const h = hourOf(g.round)
  return (isNight(h) && NIGHT_TILES.has(id)) || (isDay(h) && DAY_TILES.has(id))
}

export const hasItem = (g: Game, seat: number, item: Item) => g.seats[seat].items.includes(item)

/** 用掉一张手牌，没有返回 false */
export function useItem(g: Game, seat: number, item: Item): boolean {
  const items = g.seats[seat].items,
    i = items.indexOf(item)
  if (i < 0) return false
  items.splice(i, 1)
  return true
}

/** 回合开始：清本回合手牌效果 */
export function startTurn(g: Game): void {
  g.fx = emptyFx()
}

/** 困在芦笛岩时付 BAIL 出洞 */
export function bail(g: Game): boolean {
  const s = g.seats[g.turn]
  if (s.stuck <= 0 || s.cash < BAIL) return false
  s.cash -= BAIL
  s.stuck = 0
  return true
}

/** 掷骰：平时一颗，两颗骰道具掷 2 颗；定点骰第一颗定为 fixed；不再自己用道具 */
export function rollDice(g: Game): number[] {
  const n = g.fx.triple ? 2 : 1
  const dice: number[] = []
  if (g.fx.fixed > 0) dice.push(g.fx.fixed)
  while (dice.length < n) dice.push(1 + Math.floor(g.rng() * 6))
  return dice
}

/** 点数转步数 */
export function stepsOf(_g: Game, dice: readonly number[]): number {
  return dice.reduce((a, b) => a + b, 0)
}

/** 各角色路过十字街的工资增减：米粉阿姐 +40，艄公、解签先生 −40，郎中 −50 */
const SALARY_ROLE: Partial<Record<RoleId, number>> = {mifen: 20, raft: -60, oracle: -20, doctor: -30}

/** 路过十字街领多少工资 */
export const salaryOf = (g: Game, seat: number) => SALARY + (SALARY_ROLE[g.seats[seat].role] ?? 0)

export interface Advance {
  path: number[]
  passedStart: boolean
  salary: number
}

/** 从当前位置走 n 步（负数倒着走，倒着路过十字街不发工资）；下雨天往前落在水路格顺流多走一步。经过十字街直接发工资。 */
export function advance(g: Game, n: number): Advance {
  const s = g.seats[g.turn],
    len = g.tiles.length,
    path: number[] = []
  if (n === 0) return {path, passedStart: false, salary: 0}
  let pos = s.pos,
    passedStart = false
  const dir = n < 0 ? -1 : 1
  for (let i = 0; i < Math.abs(n); i++) {
    pos = (pos + dir + len) % len
    if (pos === 0 && dir > 0) passedStart = true
    path.push(pos)
  }
  if (dir > 0 && g.weather === 'rain' && g.tiles[pos].water) {
    pos = (pos + 1) % len
    if (pos === 0) passedStart = true
    path.push(pos)
  }
  s.pos = pos
  if (passedStart) s.laps++
  const salary = passedStart ? salaryOf(g, g.turn) : 0
  if (salary) s.cash += salary
  return {path, passedStart, salary}
}

/** 同片区全归同一人（抵押的也算） */
export function groupComplete(g: Game, tile: number): boolean {
  const group = g.tiles[tile].group,
    o = g.owners[tile]
  if (!group || !o) return false
  return g.tiles.every((t, i) => t.group !== group || g.owners[i]?.owner === o.owner)
}

/** 地块最高可盖到几级：收齐片区 4 级，未收齐 2 级 */
export function maxLevel(g: Game, tile: number): number {
  if (g.tiles[tile].kind !== 'land') return 0
  return groupComplete(g, tile) ? MAX_LEVEL : 2
}

/** 地主收的标准过路钱（不含付钱人减免）；抵押中返回 0 */
export function rentOf(g: Game, tile: number, diceSum: number): number {
  const t = g.tiles[tile],
    o = g.owners[tile]
  if (!o || o.mortgaged || !t.price) return 0
  const inf = inflation(g.round)
  if (t.kind === 'station') {
    const n = g.tiles.filter((x, i) => x.kind === 'station' && g.owners[i]?.owner === o.owner).length
    return Math.max(5, round5(25 * 2 ** (n - 1) * inf))
  }
  if (t.kind === 'industry') {
    const n = g.tiles.filter((x, i) => x.kind === 'industry' && g.owners[i]?.owner === o.owner).length
    return Math.max(5, round5(diceSum * (n > 1 ? 20 : 8) * inf))
  }
  let rent = t.price * RENT_MULT[o.level]
  if (groupComplete(g, tile)) rent *= 2
  if (boostedNow(g, t.id)) rent *= 2
  if (t.group && t.group === g.season) rent *= 1.5
  rent *= inf
  return Math.max(5, round5(rent))
}

/** 当前座位落在这格实际要付的过路钱与来源标签 */
export function rentDue(g: Game, tile: number, diceSum: number): {amount: number; tags: string[]} {
  const t = g.tiles[tile],
    o = g.owners[tile]
  if (!o || o.mortgaged || !t.price) return {amount: 0, tags: []}
  const tags: string[] = []
  let amount = rentOf(g, tile, diceSum)
  if (t.kind === 'land') {
    if (groupComplete(g, tile)) tags.push('收齐片区 ×2')
    const hour = hourOf(g.round)
    if (isNight(hour) && NIGHT_TILES.has(t.id)) tags.push('夜里 ×2')
    else if (isDay(hour) && DAY_TILES.has(t.id)) tags.push('白天 ×2')
    if (t.group && t.group === g.season) tags.push('旺季 ×1.5')
  }
  const inf = inflation(g.round)
  if (inf > 1) tags.push(`涨价 ×${inf}`)
  if (g.seats[g.turn].role === 'mifen' && t.id === 'mifen-mill') {
    amount *= 2
    tags.push('同行是冤家 ×2')
  }
  if (g.seats[g.turn].role === 'raft' && t.water) {
    amount *= 0.5
    tags.push('熟水路 半价')
  }
  if (g.fx.halfRent) {
    amount *= 0.5
    tags.push('半价帖')
  }
  if (g.fx.freeRent) {
    amount = 0
    tags.push('免单金牌')
  }
  return {amount: amount > 0 ? Math.max(5, round5(amount)) : 0, tags}
}

/** 盖一层楼的费用 */
export function buildCost(g: Game, tile: number): number {
  return round5((g.tiles[tile].price ?? 0) * 0.5)
}
export const upgradeCost = buildCost

export function canBuild(g: Game, seat: number, tile: number): boolean {
  const t = g.tiles[tile],
    o = g.owners[tile],
    s = g.seats[seat]
  if (t?.kind !== 'land' || !o || o.owner !== seat || o.mortgaged || s.out) return false
  return o.level < maxLevel(g, tile) && s.cash >= buildCost(g, tile)
}

/** 当前座位盖一层 */
export function build(g: Game, tile: number): boolean {
  if (!canBuild(g, g.turn, tile)) return false
  const o = g.owners[tile]
  if (!o) return false
  g.seats[g.turn].cash -= buildCost(g, tile)
  o.level++
  return true
}
export const upgrade = build

/** 卖一层楼拿回多少：盖楼价的一半；侗寨木匠「舍不得」只拿三成 */
export function sellValue(g: Game, tile: number): number {
  const o = g.owners[tile]
  const share = o && g.seats[o.owner].role === 'carpenter' ? 0.3 : 0.5
  return round5((g.tiles[tile].price ?? 0) * 0.5 * share)
}

export function canSell(g: Game, seat: number, tile: number): boolean {
  const t = g.tiles[tile],
    o = g.owners[tile]
  return Boolean(t && t.kind === 'land' && o && o.owner === seat && o.level >= 2)
}

export function sellLevel(g: Game, seat: number, tile: number): boolean {
  if (!canSell(g, seat, tile)) return false
  const o = g.owners[tile]
  if (!o) return false
  o.level--
  g.seats[seat].cash += sellValue(g, tile)
  return true
}

export const mortgageValue = (g: Game, tile: number) => round5((g.tiles[tile].price ?? 0) / 2)
export const redeemCost = (g: Game, tile: number) => round5(((g.tiles[tile].price ?? 0) / 2) * 1.1)

export function canMortgage(g: Game, seat: number, tile: number): boolean {
  const t = g.tiles[tile],
    o = g.owners[tile]
  if (!t || !o || o.owner !== seat || o.mortgaged) return false
  return t.kind !== 'land' || o.level <= 1
}

export function mortgage(g: Game, seat: number, tile: number): boolean {
  if (!canMortgage(g, seat, tile)) return false
  const o = g.owners[tile]
  if (!o) return false
  o.mortgaged = true
  g.seats[seat].cash += mortgageValue(g, tile)
  return true
}

export function canRedeem(g: Game, seat: number, tile: number): boolean {
  const o = g.owners[tile]
  return Boolean(o && o.owner === seat && o.mortgaged && g.seats[seat].cash >= redeemCost(g, tile))
}

export function redeem(g: Game, seat: number, tile: number): boolean {
  if (!canRedeem(g, seat, tile)) return false
  const o = g.owners[tile]
  if (!o) return false
  g.seats[seat].cash -= redeemCost(g, tile)
  o.mortgaged = false
  return true
}

/** 现钱 + 全部能卖的楼 + 全部能抵押的地（卖完楼之后）能凑到的总数 */
export function raisable(g: Game, seat: number): number {
  const s = g.seats[seat]
  if (s.out) return 0
  let total = s.cash
  g.owners.forEach((o, i) => {
    if (o?.owner !== seat) return
    if (g.tiles[i].kind === 'land' && o.level >= 2) total += (o.level - 1) * sellValue(g, i)
    if (!o.mortgaged) total += mortgageValue(g, i)
  })
  return total
}

export interface RaiseAct {
  tile: number
  kind: 'sell' | 'mortgage'
  amount: number
}

/** 自动周转到现钱 >= need 或无可卖：先卖未收齐楼、再卖收齐楼（最高层优先），再抵押（非收齐、低价优先） */
export function autoRaise(g: Game, seat: number, need: number): RaiseAct[] {
  const s = g.seats[seat],
    acts: RaiseAct[] = []
  if (s.out) return acts
  const pickSell = (complete: boolean): number => {
    let best = -1,
      bestLv = 0,
      bestPrice = Infinity
    g.owners.forEach((o, i) => {
      if (!canSell(g, seat, i) || !o || groupComplete(g, i) !== complete) return
      const price = g.tiles[i].price ?? 0
      if (o.level > bestLv || (o.level === bestLv && price < bestPrice)) {
        best = i
        bestLv = o.level
        bestPrice = price
      }
    })
    return best
  }
  for (const complete of [false, true]) {
    while (s.cash < need) {
      const tile = pickSell(complete)
      if (tile < 0) break
      const amount = sellValue(g, tile)
      sellLevel(g, seat, tile)
      acts.push({tile, kind: 'sell', amount})
    }
  }
  while (s.cash < need) {
    let best = -1,
      bestComplete = true,
      bestPrice = Infinity
    g.owners.forEach((o, i) => {
      if (!canMortgage(g, seat, i) || !o) return
      const comp = groupComplete(g, i),
        price = g.tiles[i].price ?? 0
      if (best < 0 || (bestComplete && !comp) || (comp === bestComplete && price < bestPrice)) {
        best = i
        bestComplete = comp
        bestPrice = price
      }
    })
    if (best < 0) break
    const amount = mortgageValue(g, best)
    mortgage(g, seat, best)
    acts.push({tile: best, kind: 'mortgage', amount})
  }
  return acts
}

export type Landing =
  | {type: 'buy'; tile: number; price: number}
  | {type: 'upgrade'; tile: number; cost: number; level: number}
  | {type: 'rent'; tile: number; to: number; amount: number; tags: string[]}
  | {type: 'mortgaged'; tile: number; to: number}
  | {type: 'card'; card: CardDef}
  | {type: 'bonus'; tile: number; amount: number}
  | {type: 'none'; tile: number}

/** 从一副牌顶摸一张，摸过的压回牌底 */
export function drawCard(g: Game, deck: CardDeck): CardDef | undefined {
  const d = g.decks[deck]
  const card = d.shift()
  if (card === undefined) return undefined
  d.push(card)
  return CARDS[card]
}

/** 落地后要发生什么（不改状态，除抽卡顺次移牌尾） */
export function landing(g: Game, diceSum: number): Landing {
  const s = g.seats[g.turn],
    tile = s.pos,
    t = g.tiles[tile],
    o = g.owners[tile]
  if (t.kind === 'card') {
    const card = t.deck ? drawCard(g, t.deck) : undefined
    return card ? {type: 'card', card} : {type: 'none', tile}
  }
  if (t.id === 'yinziyan') return {type: 'bonus', tile, amount: round5(100 * inflation(g.round))}
  if (t.id === 'night-cruise' && isNight(hourOf(g.round))) {
    return {type: 'bonus', tile, amount: round5(80 * inflation(g.round))}
  }
  if (!t.price) return {type: 'none', tile}
  if (!o) return {type: 'buy', tile, price: t.price}
  if (o.owner === g.turn) {
    if (canBuild(g, g.turn, tile)) return {type: 'upgrade', tile, cost: buildCost(g, tile), level: o.level + 1}
    return {type: 'none', tile}
  }
  if (g.seats[o.owner].out) return {type: 'none', tile}
  if (o.mortgaged) return {type: 'mortgaged', tile, to: o.owner}
  const {amount, tags} = rentDue(g, tile, diceSum)
  return {type: 'rent', tile, to: o.owner, amount, tags}
}

export function buy(g: Game, tile: number, price?: number, seat = g.turn): boolean {
  const s = g.seats[seat],
    t = g.tiles[tile],
    cost = price ?? t.price ?? 0
  if (!t.price || g.owners[tile] || s.out || s.cash < cost) return false
  s.cash -= cost
  g.owners[tile] = {owner: seat, level: t.kind === 'land' ? 1 : 0, mortgaged: false}
  return true
}

export interface Payment {
  paid: number
  bankrupt: boolean
  raised: RaiseAct[]
  freed: number[]
  given: number[]
  /** 罗汉果郎中「妙手回春」：钱庄替他垫了这么多，没破产 */
  bank?: number
}

/** from 付给 to（-1 是钱庄）；现钱不够先自动周转，还不够则破产 */
export function pay(g: Game, from: number, to: number, amount: number): Payment {
  const s = g.seats[from]
  if (amount <= 0 || s.out) return {paid: 0, bankrupt: false, raised: [], freed: [], given: []}
  const raised = s.cash < amount ? autoRaise(g, from, amount) : []
  if (s.cash >= amount) {
    s.cash -= amount
    if (to >= 0) g.seats[to].cash += amount
    return {paid: amount, bankrupt: false, raised, freed: [], given: []}
  }
  if (s.role === 'doctor' && !s.saved) {
    const bank = amount - Math.max(0, s.cash)
    s.saved = true
    s.cash = 0
    if (to >= 0) g.seats[to].cash += amount
    return {paid: amount, bankrupt: false, raised, freed: [], given: [], bank}
  }
  const paid = Math.max(0, s.cash)
  if (to >= 0) g.seats[to].cash += paid
  s.cash = 0
  s.out = true
  s.outOrder = ++g.outCount
  s.items = []
  s.stuck = 0
  const freed: number[] = [],
    given: number[] = []
  const toPlayer = to >= 0 && !g.seats[to].out
  g.owners.forEach((o, i) => {
    if (o?.owner !== from) return
    if (toPlayer) {
      o.owner = to
      if (g.tiles[i].kind === 'land') o.level = 1
      given.push(i)
    } else {
      g.owners[i] = null
      freed.push(i)
    }
  })
  checkOver(g)
  return {paid, bankrupt: true, raised, freed, given}
}

/** 付过路钱给地主 */
export function payRent(g: Game, tile: number, amount: number): Payment {
  const o = g.owners[tile]
  if (!o || o.owner === g.turn) return {paid: 0, bankrupt: false, raised: [], freed: [], given: []}
  return pay(g, g.turn, o.owner, amount)
}

export function gain(g: Game, seat: number, amount: number): void {
  g.seats[seat].cash += amount
}

/** 送进芦笛岩（默认当前座位）：溶洞向导不停留，守洞人停两回合，其余停一回合 */
export function sendToLudi(g: Game, seat = g.turn): 'role' | 'stuck' {
  const s = g.seats[seat]
  s.pos = LUDI
  if (s.role === 'cave') {
    s.stuck = 0
    return 'role'
  }
  s.stuck = s.role === 'keeper' ? 2 : 1
  return 'stuck'
}

export const levels = (g: Game, seat: number) => g.owners.reduce((n, o) => n + (o?.owner === seat ? o.level : 0), 0)

export function netWorth(g: Game, seat: number): number {
  const s = g.seats[seat]
  if (s.out) return 0
  return (
    s.cash +
    g.owners.reduce((sum, o, i) => {
      if (o?.owner !== seat) return sum
      const price = g.tiles[i].price ?? 0
      const land = o.mortgaged ? price - redeemCost(g, i) : price
      return sum + land + Math.max(0, o.level - 1) * buildCost(g, i)
    }, 0)
  )
}

export const alive = (g: Game) => g.seats.map((s, i) => (s.out ? -1 : i)).filter(i => i >= 0)

export function checkOver(g: Game): void {
  const left = alive(g)
  if (left.length <= 1) {
    g.over = true
    g.winner = left[0] ?? -1
  }
}

/** 名次：没破产的按身家从高到低在前，破产的按 outOrder 从大到小在后 */
export function standing(g: Game): number[] {
  const up = alive(g).sort((a, b) => netWorth(g, b) - netWorth(g, a))
  const down = g.seats
    .map((s, i) => (s.out ? i : -1))
    .filter(i => i >= 0)
    .sort((a, b) => g.seats[b].outOrder - g.seats[a].outOrder)
  return [...up, ...down]
}

/** 下一个没破产的座位；绕回 0 号座位进下一回、换天气、每 4 回换季，打满 CLOSE_ROUND 回打烊 */
export function endTurn(g: Game): {newRound: boolean; weatherChanged: boolean; seasonChanged: boolean} {
  if (g.over) return {newRound: false, weatherChanged: false, seasonChanged: false}
  if (alive(g).length <= 1) {
    checkOver(g)
    return {newRound: false, weatherChanged: false, seasonChanged: false}
  }
  const n = g.seats.length
  let next = g.turn,
    newRound = false
  do {
    next = (next + 1) % n
    if (next === 0) newRound = true
  } while (g.seats[next].out)
  g.turn = next
  let weatherChanged = false,
    seasonChanged = false
  if (newRound) {
    g.round++
    if (g.round > CLOSE_ROUND) {
      g.over = true
      g.closed = true
      const left = alive(g)
      g.winner = left.reduce((best, i) => (netWorth(g, i) > netWorth(g, best) ? i : best), left[0])
      g.round = CLOSE_ROUND
      return {newRound, weatherChanged, seasonChanged}
    }
    const r = g.rng()
    const w: Weather = r < 0.62 ? 'clear' : r < 0.82 ? 'mist' : 'rain'
    weatherChanged = w !== g.weather
    g.weather = w
    if ((g.round - 1) % 4 === 0) {
      g.season = g.nextSeason
      g.nextSeason = pickSeason(g.rng, g.season)
      seasonChanged = true
    }
  }
  return {newRound, weatherChanged, seasonChanged}
}

// ───────── 节拍、手牌与卡结算 ─────────

export type BeatBody =
  | {t: 'coins'; from: number; to: number; amount: number}
  /** seat 名下的房子飞钱：toSeat 给 seat（丰收），否则飞去钱庄（修缮） */
  | {t: 'houseCoins'; seat: number; toSeat: boolean; amount: number}
  | {t: 'move'; path: number[]; back: boolean}
  | {t: 'fly'; path: number[]}
  /** seat 不给就是当前座位 */
  | {t: 'warp'; tile: number; by: Carrier; seat?: number}
  | {t: 'demolish'; tile: number; level: number; owner: number}
  | {t: 'item'; seat: number; item: Item; use: boolean}
  | {t: 'weather'; weather: Weather}
  | {t: 'raise'; seat: number; acts: RaiseAct[]}
  | {t: 'bankrupt'; seat: number; tiles: number[]; given: number[]; to: number}
  | {t: 'say'; text: string}

/** 一拍画面。cash 是这一拍之后各座位的现钱，界面按拍跳数。 */
export type Beat = BeatBody & {cash: number[]}

export interface CardResult {
  beats: Beat[]
  /** 位置变了，要按新格再落地一次 */
  reland: boolean
}

/** 郎中被钱庄救下的那句话 */
export const savedLine = (g: Game, seat: number, bank: number) =>
  `${g.seats[seat].name}妙手回春：钱庄垫上 ${bank}，人还在桌上`

export class Beats {
  list: Beat[] = []
  constructor(private g: Game) {}
  push(b: BeatBody): void {
    this.list.push({...b, cash: this.g.seats.map(s => s.cash)})
  }
  /** from 付 to；先周转，还付不起接一拍破产 */
  pay(from: number, to: number, amount: number, houses = false): void {
    if (amount <= 0 || this.g.seats[from].out) return
    const p = pay(this.g, from, to, amount)
    if (p.raised.length) {
      const cash = this.g.seats.map(s => s.cash)
      cash[from] += p.paid - (p.bank ?? 0)
      if (to >= 0 && to !== from) cash[to] -= p.paid
      this.list.push({t: 'raise', seat: from, acts: p.raised, cash})
    }
    if (houses) this.push({t: 'houseCoins', seat: from, toSeat: false, amount: p.paid})
    else this.push({t: 'coins', from, to, amount: p.paid})
    if (p.bank) this.push({t: 'say', text: savedLine(this.g, from, p.bank)})
    if (p.bankrupt) this.push({t: 'bankrupt', seat: from, tiles: p.freed, given: p.given, to})
  }
  gain(seat: number, amount: number): void {
    gain(this.g, seat, amount)
    this.push({t: 'coins', from: -1, to: seat, amount})
  }
}

/** 风水罗盘能不能拆这块地：有两层以上的楼，地主没破产，不是侗寨木匠（榫卯） */
export function fengshuiOk(g: Game, tile: number): boolean {
  const o = g.owners[tile]
  if (g.tiles[tile]?.kind !== 'land' || !o || o.level < 2) return false
  const owner = g.seats[o.owner]
  return !owner.out && owner.role !== 'carpenter'
}

/** 随手发一张手牌（郎中抓药、鸬鹚叼鱼）；手满了返回 null */
export function giveItem(g: Game, seat: number, b: Beats): Item | null {
  const s = g.seats[seat]
  if (s.items.length >= HAND_MAX) return null
  const pool = Object.keys(ITEM_NAME) as Item[]
  const item = pool[Math.floor(g.rng() * pool.length)]
  s.items.push(item)
  b.push({t: 'item', seat, item, use: false})
  return item
}

/** 鸬鹚渔翁「江上人家」：停在水路格摸一张手牌；手满了什么也不发生 */
export function waterCatch(g: Game): Beat[] {
  const s = g.seats[g.turn]
  if (s.role !== 'cormorant' || s.out || !g.tiles[s.pos].water || s.items.length >= HAND_MAX) return []
  const b = new Beats(g)
  b.push({t: 'say', text: `${s.name}的鸬鹚下水，叼上来一张牌`})
  giveItem(g, g.turn, b)
  return b.list
}

/** 解签先生「改签」：从同一副牌再摸一张，两张挑一张由调用方定；不是解签先生返回 null */
export function redraw(g: Game, card: CardDef): CardDef | null {
  const s = g.seats[g.turn],
    deck = g.tiles[s.pos].deck
  if (s.role !== 'oracle' || !deck || deck !== card.deck) return null
  return drawCard(g, deck) ?? null
}

/** 能否打出这张手牌 */
export function canPlay(g: Game, seat: number, item: Item): boolean {
  const s = g.seats[seat]
  if (s.out || !hasItem(g, seat, item)) return false
  if (item === 'escape') return s.stuck > 0
  if (s.stuck > 0) return false
  if (item === 'fengshui') {
    return g.owners.some((o, i) => Boolean(o && o.owner !== seat && fengshuiOk(g, i)))
  }
  return true
}

/** 打出一张手牌：先推 item 拍，再改状态与追加效果拍 */
export function playItem(g: Game, seat: number, item: Item, arg?: number): Beat[] {
  if (!canPlay(g, seat, item)) return []
  if (item === 'fixedDie') {
    const pip = arg === undefined ? 0 : Math.trunc(arg)
    if (pip < 1 || pip > 6) return []
    useItem(g, seat, item)
    const b = new Beats(g)
    b.push({t: 'item', seat, item, use: true})
    g.fx.fixed = pip
    return b.list
  }
  if (item === 'fengshui') {
    if (arg === undefined) return []
    const o = g.owners[arg]
    if (!o || o.owner === seat || !fengshuiOk(g, arg)) return []
    useItem(g, seat, item)
    const b = new Beats(g)
    b.push({t: 'item', seat, item, use: true})
    o.level--
    b.push({t: 'demolish', tile: arg, level: o.level, owner: o.owner})
    return b.list
  }
  useItem(g, seat, item)
  const b = new Beats(g)
  b.push({t: 'item', seat, item, use: true})
  if (item === 'escape') g.seats[seat].stuck = 0
  else if (item === 'freeRent') g.fx.freeRent = true
  else if (item === 'halfRent') g.fx.halfRent = true
  else if (item === 'tripleDice') g.fx.triple = true
  return b.list
}

/** 抽到一张卡：改状态，返回画面要播的拍 */
export function applyCard(g: Game, card: CardDef): CardResult {
  const seat = g.turn,
    me = g.seats[seat],
    e = card.effect,
    b = new Beats(g),
    len = g.tiles.length
  // 解签先生挑上去的签：抽中的人付签钱，先生自己抽中就算香火钱
  const mark = g.signs[card.deck]
  if (mark?.card === card.id) {
    delete g.signs[card.deck]
    const master = g.seats[mark.seat]
    if (!master.out && mark.seat !== seat) {
      b.push({t: 'say', text: `抽中${master.name}挑的签，付签钱 ${SIGN_FEE}`})
      b.pay(seat, mark.seat, SIGN_FEE)
      if (me.out) return {beats: b.list, reland: false}
    }
  }
  const singerAmt = (amount: number) => (me.role === 'singer' ? round5(amount * 1.5) : amount)
  let reland = false
  const goTo = (tile: number, by: Carrier) => {
    const passed = tile !== me.pos && (tile === 0 || tile < me.pos)
    me.pos = tile
    b.push({t: 'warp', tile, by})
    if (passed) {
      me.laps++
      b.gain(seat, salaryOf(g, seat))
    }
    reland = tile !== 0
  }
  switch (e.kind) {
    case 'gain':
      b.gain(seat, singerAmt(e.amount))
      break
    case 'pay':
      b.pay(seat, -1, e.amount)
      break
    case 'collect': {
      const amount = singerAmt(e.amount)
      for (const o of alive(g)) if (o !== seat) b.pay(o, seat, amount)
      break
    }
    case 'payEach':
      for (const o of alive(g)) if (o !== seat) b.pay(seat, o, e.amount)
      break
    case 'everyone':
      for (const o of alive(g)) b.gain(o, o === seat ? singerAmt(e.amount) : e.amount)
      break
    case 'perTile': {
      const n = g.owners.filter(o => o?.owner === seat).length
      if (n === 0) b.push({t: 'say', text: '名下还没有地，看了个热闹'})
      else {
        const amount = singerAmt(n * e.amount)
        gain(g, seat, amount)
        b.push({t: 'houseCoins', seat, toSeat: true, amount})
      }
      break
    }
    case 'repairs': {
      const n = levels(g, seat) * e.perLevel
      if (n === 0) b.push({t: 'say', text: '名下没有房子，一分不用出'})
      else b.pay(seat, -1, n, true)
      break
    }
    case 'goto': {
      const tile = g.tiles.findIndex(t => t.id === e.tile)
      if (tile >= 0) goTo(tile, e.by)
      break
    }
    case 'gotoUnowned': {
      let tile = -1
      for (let i = 1; i < len; i++) {
        const k = (me.pos + i) % len
        if (g.tiles[k].price && !g.owners[k]) {
          tile = k
          break
        }
      }
      if (tile < 0) b.push({t: 'say', text: '满城都有主了，纸鹤绕一圈又放你下来'})
      else goTo(tile, e.by)
      break
    }
    case 'ludi': {
      b.push({t: 'warp', tile: LUDI, by: 'cave'})
      if (sendToLudi(g) === 'role') b.push({t: 'say', text: '溶洞向导熟门熟路，转一圈就出来了'})
      break
    }
    case 'step': {
      if (e.rain && g.weather !== 'rain') {
        g.weather = 'rain'
        b.push({t: 'weather', weather: 'rain'})
      }
      const adv = advance(g, e.n)
      if (e.fly) b.push({t: 'fly', path: adv.path})
      else b.push({t: 'move', path: adv.path, back: e.n < 0})
      if (adv.passedStart) b.push({t: 'coins', from: -1, to: seat, amount: adv.salary})
      reland = true
      break
    }
    case 'windRichest': {
      const left = alive(g)
      const rich = left.reduce((best, i) => (netWorth(g, i) > netWorth(g, best) ? i : best), left[0])
      let tile = -1
      g.owners.forEach((o, i) => {
        if (o?.owner === rich && g.tiles[i].kind === 'land' && o.level >= 2) {
          const top = tile >= 0 ? (g.owners[tile]?.level ?? 0) : 0
          if (o.level > top) tile = i
        }
      })
      const o = tile >= 0 ? g.owners[tile] : null
      if (!o) b.push({t: 'say', text: `首富${g.seats[rich].name}名下没楼，妖风扑了个空`})
      else {
        o.level--
        b.push({t: 'demolish', tile, level: o.level, owner: rich})
      }
      break
    }
    case 'item':
      if (me.items.length >= HAND_MAX) {
        b.push({t: 'say', text: '手牌满了，换领 50'})
        b.gain(seat, 50)
      } else {
        me.items.push(e.item)
        b.push({t: 'item', seat, item: e.item, use: false})
      }
      break
  }
  return {beats: b.list, reland: reland && !me.out}
}
