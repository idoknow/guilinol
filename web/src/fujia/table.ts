/**
 * 对局流程共用的一张桌子：规则局面、场景、界面、面板，外加几样换算（地产清单、交易筹码、凑钱和过户的画面）。
 * flow.ts（回合）和 flow-market.ts（拍卖、交易、周转）都拿它干活。
 */
import type {Item} from './cards'
import {BIG_RENT, TILES, type FujiaScene} from './contract'
import type {DeedView, Hud} from './hud'
import type {EstateAct, EstateRow, EstateState, Panels, TradeSide, TradeTile} from './panels'
import {
  GROUPS,
  type Game,
  type Payment,
  type RaiseAct,
  boostOf,
  boostedNow,
  build,
  buildCost,
  canMortgage,
  canSell,
  groupComplete,
  maxLevel,
  mortgage,
  mortgageValue,
  redeem,
  redeemCost,
  rentDue,
  rentOf,
  rentTable,
  savedLine,
  salaryOf,
  sellLevel,
  sellValue,
} from './rules'
import type {Seats} from './net/sync'
import {GROUP_NAME, bandOf} from './sheets'

export const LEVEL_NAME = ['空地', '吊脚楼', '骑楼', '客栈', '地标']
export const KIND_NAME: Record<string, string> = {
  land: '地块',
  station: '码头车站',
  industry: '老字号',
  card: '抽签',
  corner: '景点',
  start: '起点',
}
export const ITEM_SHORT: Record<Item, string> = {
  escape: '符',
  freeRent: '免单',
  tripleDice: '双骰',
  fixedDie: '定骰',
  halfRent: '半价',
  fengshui: '罗盘',
}
export const num = (n: number) => Math.round(n).toLocaleString('zh-CN')

/** 对局流程共用的桌子；ask / live / mine 是真人拿主意的通道（单机、联机各一套，见 net/sync.ts） */
export interface Table extends Seats {
  g: Game
  s: FujiaScene
  h: Hud
  p: Panels
  calm: boolean
  /** 每个 await 都过一下：模块退出了就停掉整条流程 */
  step<T>(x: Promise<T>): Promise<T>
  sleep(ms: number): Promise<void>
  /** 现钱跳到 cash（默认当前真实值），每家旁边浮 +/− */
  show(cash?: readonly number[]): void
  refresh(): void
  /** 已经亮过灯的片区 */
  lit: Set<string>
}

export const levelText = (g: Game, tile: number) => {
  const t = TILES[tile],
    o = g.owners[tile]
  if (o?.mortgaged) return '抵押中'
  return t.kind === 'land' ? LEVEL_NAME[o?.level ?? 0] : (KIND_NAME[t.kind] ?? '')
}

/** 这一格所在片区的所有格 */
export const groupTiles = (group: string | undefined) =>
  group ? TILES.flatMap((t, i) => (t.group === group ? [i] : [])) : []

const ORDER = [...GROUPS, 'station', 'industry'] as string[]
const keyOf = (tile: number) => TILES[tile].group ?? TILES[tile].kind

/** 经营 / 周转面板的地产清单：按片区排，带每块能做的事和价码 */
export function estateOf(g: Game, seat: number): EstateState {
  const owned = g.owners.flatMap((o, i) => (o?.owner === seat ? [i] : []))
  owned.sort((a, b) => ORDER.indexOf(keyOf(a)) - ORDER.indexOf(keyOf(b)) || a - b)
  const rows = owned.map((i): EstateRow => {
    const t = TILES[i]
    const o = g.owners[i] as NonNullable<Game['owners'][number]>
    const land = t.kind === 'land'
    const peers = land ? groupTiles(t.group) : TILES.flatMap((x, j) => (x.kind === t.kind ? [j] : []))
    const mine = peers.filter(j => g.owners[j]?.owner === seat).length
    const full = land && groupComplete(g, i)
    const max = land ? maxLevel(g, i) : 0
    return {
      tile: i,
      name: t.name,
      band: bandOf(t.group, t.kind),
      group: (t.group && GROUP_NAME[t.group]) || (KIND_NAME[t.kind] ?? ''),
      groupNote: land ? (full ? '收齐 · 过路钱翻倍' : `${mine} / ${peers.length} 块`) : `有 ${mine} 家`,
      level: o.level,
      max,
      levelName: levelText(g, i),
      rent: rentOf(g, i, 7),
      mortgaged: o.mortgaged,
      boosted: boostedNow(g, t.id) || (!!t.group && t.group === g.season),
      build: land && !o.mortgaged && o.level < max && g.turn === seat ? buildCost(g, i) : undefined,
      sell: canSell(g, seat, i) ? sellValue(g, i) : undefined,
      mortgage: canMortgage(g, seat, i) ? mortgageValue(g, i) : undefined,
      redeem: o.mortgaged ? redeemCost(g, i) : undefined,
    }
  })
  return {rows, cash: g.seats[seat].cash}
}

/** 交易面板上的一块筹码 */
export const tradeTileOf = (g: Game, tile: number): TradeTile => ({
  tile,
  name: TILES[tile].name,
  band: bandOf(TILES[tile].group, TILES[tile].kind),
  level: levelText(g, tile),
  mortgaged: !!g.owners[tile]?.mortgaged,
})

export function sideOf(g: Game, seat: number, ok: (tile: number) => boolean): TradeSide {
  const s = g.seats[seat]
  return {
    seat,
    name: s.name,
    cash: s.cash,
    tiles: g.owners.flatMap((o, i) => (o?.owner === seat && ok(i) ? [tradeTileOf(g, i)] : [])),
  }
}

/** 经营面板里的一次操作：改规则、播画面、刷数 */
export async function estateAct(t: Table, seat: number, tile: number, a: EstateAct): Promise<EstateState> {
  const {g, s} = t
  if (a === 'build') {
    const cost = buildCost(g, tile)
    if (build(g, tile)) {
      t.show()
      const lv = g.owners[tile]?.level ?? 1
      t.h.say(`${g.seats[seat].name}在${TILES[tile].name}盖起${LEVEL_NAME[lv]}（${num(cost)}）`)
      await t.step(s.build(tile, seat, lv))
    }
  } else if (a === 'sell') {
    if (sellLevel(g, seat, tile)) {
      t.show()
      await t.step(s.demolish(tile, g.owners[tile]?.level ?? 1))
    }
  } else if (a === 'mortgage') {
    if (mortgage(g, seat, tile)) {
      t.show()
      await t.step(s.mortgage(tile, true))
    }
  } else if (redeem(g, seat, tile)) {
    t.show()
    await t.step(s.mortgage(tile, false))
  }
  t.refresh()
  return estateOf(g, seat)
}

/** 自动凑钱的画面：卖楼一层层拆，押地贴当票 */
export async function raiseFx(t: Table, seat: number, acts: readonly RaiseAct[]): Promise<void> {
  if (!acts.length) return
  const sold = acts.filter(a => a.kind === 'sell').length,
    pawned = acts.length - sold
  const sum = acts.reduce((n, a) => n + a.amount, 0)
  const what = [sold ? `卖了 ${sold} 层楼` : '', pawned ? `押了 ${pawned} 块地` : ''].filter(Boolean).join('、')
  t.h.say(`${t.g.seats[seat].name}${what}，凑出 ${num(sum)}`)
  const done = new Set<number>()
  for (const a of acts) {
    if (done.has(a.tile)) continue
    done.add(a.tile)
    const o = t.g.owners[a.tile]
    if (a.kind === 'sell') await t.step(t.s.demolish(a.tile, o?.level ?? 1))
    else await t.step(t.s.mortgage(a.tile, true))
  }
}

/** 换了主人的地：旗子、房子按新主人的颜色重起 */
export async function handOver(t: Table, tiles: readonly number[], to: number): Promise<void> {
  for (const tile of tiles) {
    const o = t.g.owners[tile]
    if (!o) continue
    await t.step(t.s.build(tile, to, o.level))
    if (o.mortgaged) await t.step(t.s.mortgage(tile, true))
  }
  t.refresh()
}

/** 片区刚收齐的整条街亮灯；不再收齐的记下来，下次收齐再亮 */
export async function lightUp(t: Table): Promise<void> {
  const {g} = t
  for (const group of GROUPS) {
    const tiles = groupTiles(group)
    const first = tiles[0]
    const full = first !== undefined && groupComplete(g, first)
    if (!full) {
      t.lit.delete(group)
      continue
    }
    if (t.lit.has(group)) continue
    t.lit.add(group)
    const owner = g.owners[first]?.owner ?? -1
    if (owner < 0) continue
    t.h.say(`${g.seats[owner].name}收齐${GROUP_NAME[group]}：过路钱翻倍，能盖到地标`)
    await t.step(t.s.groupLit(tiles, owner))
  }
}

/** 一笔付钱的画面：先凑钱，再飞钱，付不起就破产、过户 */
export async function paymentFx(t: Table, from: number, to: number, p: Payment): Promise<void> {
  const {g, s, h} = t
  await raiseFx(t, from, p.raised)
  if (p.paid > 0) {
    // 掏钱那家头顶冒红字（本机这家四周闪一圈红），钱落袋那家冒绿字
    const big = to >= 0 && p.paid >= BIG_RENT
    h.cheer.money(from, -p.paid, undefined, big)
    if (from === t.me) h.cheer.edge('loss')
    await t.step(s.coins(from, to, Math.max(5, p.paid)))
    if (to >= 0) h.cheer.money(to, p.paid, undefined, big)
    if (to >= 0 && to === t.me) h.cheer.edge('gain')
  }
  t.show()
  if (p.bank) h.say(savedLine(g, from, p.bank))
  if (!p.bankrupt) return
  h.say(`${g.seats[from].name}破产了${to >= 0 && p.given.length ? `，地归${g.seats[to].name}` : ''}`)
  await t.step(s.bankrupt(from, p.freed))
  if (to >= 0) await handOver(t, p.given, to)
  await lightUp(t)
  t.refresh()
}

/** 地契：buyer 给了就是买下 / 加盖前的预览（亮出那一档），没给就是点地看底细 */
export function deedOf(g: Game, tile: number, buyer = -1, level = 0): DeedView {
  const t = TILES[tile],
    o = g.owners[tile]
  const owner = o ? g.seats[o.owner] : null
  const who = buyer >= 0 ? buyer : (o?.owner ?? -1)
  const count = (kind: string) =>
    TILES.filter((x, i) => x.kind === kind && g.owners[i]?.owner === who && who >= 0).length +
    (buyer >= 0 && !o ? 1 : 0)
  const rows: {k: string; v: string; on?: boolean}[] = []
  const tips: string[] = []
  if (t.kind === 'land' && t.price) {
    const lv = buyer >= 0 ? level : (o?.level ?? 0)
    for (const [i, v] of rentTable(t.price).entries()) rows.push({k: LEVEL_NAME[i + 1], v: num(v), on: lv === i + 1})
    const b = boostOf(t.id)
    if (b) tips.push(`${b === 'day' ? '白天' : '夜里'} ×2`)
    if (t.group === g.season) tips.push('旺季 ×1.5')
    if (o && groupComplete(g, tile)) tips.push('收齐 ×2')
    else if (o && o.level >= 2) tips.push('没收齐只能盖到骑楼')
    if (buyer < 0 && o && !o.mortgaged && o.level < maxLevel(g, tile)) tips.push(`加盖 ${num(buildCost(g, tile))}`)
  } else if (t.kind === 'industry') {
    const n = count('industry')
    rows.push({k: '一家', v: '点数 × 4', on: n === 1}, {k: '两家都有', v: '点数 × 10', on: n === 2})
  } else if (t.kind === 'station') {
    const n = count('station')
    for (const [i, v] of [25, 50, 100].entries()) rows.push({k: `有${'一两三'[i]}座`, v: String(v), on: n === i + 1})
  }
  if (o?.mortgaged) tips.unshift('抵押中，不收过路钱')
  return {
    name: t.name,
    kind: (t.group && GROUP_NAME[t.group]) || (KIND_NAME[t.kind] ?? ''),
    band: bandOf(t.group, t.kind),
    price: buyer >= 0 ? undefined : t.price,
    owner: buyer >= 0 ? undefined : owner?.name,
    ownerColor: owner?.color,
    rows,
    note: tips.join(' · ') || undefined,
  }
}

/** 掷骰前的前方预告：一格一张签 */
export interface AheadTag {
  tile: number
  /** 掷几点落到这格（定骰只有那一个数，两颗骰 2–12） */
  steps: number
  /** rent 要付过路钱、buy 空地能买、bonus 落地有赏、card 抽签、salary 路过十字街领工资 */
  kind: 'rent' | 'buy' | 'bonus' | 'card' | 'salary'
  text: string
  /** 过路钱给谁：那家的座位色 */
  color?: string
}

/** seat 掷骰前看前面：每个点数落到哪格、要掏多少过路钱、空地多少钱，路过十字街领多少（下雨落在水路格顺流多走一步也算进去） */
export function aheadOf(g: Game, seat: number): AheadTag[] {
  const me = g.seats[seat],
    len = TILES.length
  const range = g.fx.fixed ? [g.fx.fixed] : g.fx.triple ? [2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12] : [1, 2, 3, 4, 5, 6]
  const out: AheadTag[] = []
  const seen = new Set<number>()
  let salary = false
  for (const n of range) {
    let tile = (me.pos + n) % len
    if (me.pos + n >= len) salary = true
    if (g.weather === 'rain' && TILES[tile].water) {
      tile = (tile + 1) % len
      if (tile === 0) salary = true
    }
    if (seen.has(tile)) continue
    seen.add(tile)
    const t = TILES[tile],
      o = g.owners[tile]
    if (o && o.owner !== seat && !o.mortgaged && !g.seats[o.owner].out) {
      const {amount} = rentDue(g, tile, n)
      if (amount > 0) out.push({tile, steps: n, kind: 'rent', text: `−${num(amount)}`, color: g.seats[o.owner].color})
    } else if (!o && t.price) out.push({tile, steps: n, kind: 'buy', text: num(t.price)})
    else if (t.kind === 'card') out.push({tile, steps: n, kind: 'card', text: '签'})
    else if (t.id === 'yinziyan') out.push({tile, steps: n, kind: 'bonus', text: '有赏'})
  }
  // 十字街本身不收不卖，只挂工资
  if (salary) out.push({tile: 0, steps: len - me.pos, kind: 'salary', text: `+${num(salaryOf(g, seat))}`})
  return out
}
