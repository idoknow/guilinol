/**
 * 对局里的买卖：拍卖台、你找人交易、对手上门谈、付不起时自己凑钱、掷骰前经营。
 * 规则在 market.ts / rules.ts，这里只把规则、面板和场景串起来。
 */
import {TILES} from './contract'
import {
  type TradeOffer,
  aiAccepts,
  aiBid,
  aiProposal,
  applyTrade,
  auctionBid,
  auctionDone,
  auctionFloor,
  auctionPass,
  auctionSettle,
  auctionStart,
  auctionTurn,
  bidStep,
  tradable,
  validTrade,
} from './market'
import type {EstateAct} from './panels'
import {raisable} from './rules'
import {GROUP_NAME, bandOf} from './sheets'
import {type Table, estateAct, estateOf, groupTiles, handOver, lightUp, num, sideOf, tradeTileOf} from './table'

/** 人出价的倒计时 */
const BID_MS = 8000

/** 没人买的地当场拍卖：从下一家起轮流加价，最后一口价成交 */
export async function auction(t: Table, tile: number): Promise<void> {
  const {g, s, h, p} = t
  const def = TILES[tile]
  const list = def.price ?? 0
  const a = auctionStart(g, tile)
  if (!a.open.length) {
    h.say(`${def.name}没人出得起价，流拍`)
    await t.sleep(t.calm ? 300 : 700)
    return
  }
  h.say(`${def.name}拍卖 · 起拍 ${num(auctionFloor(list))}`)
  h.wait('')
  s.look(tile)
  const box = p.auction(def.name, bandOf(def.group, def.kind), list, [...a.open])
  const step = bidStep(list)
  for (;;) {
    const who = auctionTurn(a)
    box.update(a.price, a.leader, a.open, who)
    if (who < 0 || auctionDone(a)) break
    const me = g.seats[who]
    const min = a.price ? a.price + step : auctionFloor(list)
    if (me.ai) await t.sleep(t.calm ? 160 : 560)
    const bid = await t.ask(
      who,
      'bid',
      () => box.ask(min, step, me.cash, BID_MS),
      () => aiBid(g, a, who),
    )
    if (typeof bid !== 'number' || bid < min || bid > me.cash) auctionPass(a, who)
    else auctionBid(a, who, bid)
  }
  const r = auctionSettle(g, a)
  await t.step(box.done(r?.winner ?? -1, r?.price ?? 0))
  if (r) {
    h.say(`${g.seats[r.winner].name} ${num(r.price)} 拍下${def.name}`)
    await t.step(s.coins(r.winner, -1, r.price))
    t.show()
    await t.step(s.build(tile, r.winner, g.owners[tile]?.level ?? 1))
    await lightUp(t)
  } else h.say(`${def.name}没人出价，流拍`)
  s.look(null)
  t.refresh()
}

/** 一笔交易成交后的画面：地换颜色、钱飞过去、新收齐的片区亮灯 */
async function tradeFx(t: Table, o: TradeOffer, completed: readonly string[]): Promise<void> {
  const {g, s, h} = t
  const a = g.seats[o.from].name,
    b = g.seats[o.to].name
  h.say(`${a}和${b}成交${completed.length ? ` · ${completed.map(c => GROUP_NAME[c] ?? c).join('、')}收齐` : ''}`)
  await handOver(t, o.give, o.to)
  await handOver(t, o.take, o.from)
  if (o.cash > 0) await t.step(s.coins(o.from, o.to, o.cash))
  else if (o.cash < 0) await t.step(s.coins(o.to, o.from, -o.cash))
  t.show()
  await lightUp(t)
}

/** 对方还要你再加多少才肯换；加到你掏不出也不肯就是 null */
function haggle(t: Table, o: TradeOffer): number | null {
  const step = 10,
    cash = t.g.seats[o.from].cash
  for (let extra = step; o.cash + extra <= cash; extra += step)
    if (aiAccepts(t.g, {...o, cash: o.cash + extra})) return extra
  return null
}

/** 被问到的一家回话：真人弹来谈面板，AI 当场掂量 */
function answer(t: Table, o: TradeOffer, note: string): Promise<boolean> {
  return t.ask(
    o.to,
    'answer',
    async () => {
      t.s.look(o.take[0] ?? null)
      const yes = await t.p.proposal({
        from: o.from,
        want: o.take.map(i => tradeTileOf(t.g, i)),
        give: o.give.map(i => tradeTileOf(t.g, i)),
        cash: o.cash,
        note,
      })
      t.s.look(null)
      return yes
    },
    () => aiAccepts(t.g, o),
  )
}

/** 一笔开价从递过去到成交：各端一样走 */
async function deal(t: Table, o: TradeOffer): Promise<boolean> {
  const yes = (await answer(t, o, '想跟你换')) === true
  if (yes) {
    const r = applyTrade(t.g, o)
    void tradeFx(t, o, r.completed)
  }
  return yes
}

/** 找人交易：挑人、挑地、找钱，开价后对方掂量（真人对家弹面板回话） */
export async function trade(t: Table, seat: number): Promise<void> {
  const {g, s, p} = t
  const ok = (who: number) => (tile: number) => tradable(g, who, tile)
  const rivals = g.seats.flatMap((x, i) => (i !== seat && !x.out ? [sideOf(g, i, ok(i))] : []))
  if (!rivals.length) return
  await t.live(
    seat,
    async emit => {
      await t.step(
        p.trade(
          sideOf(g, seat, ok(seat)),
          rivals,
          async ask => {
            const o: TradeOffer = {from: seat, to: ask.to, give: ask.give, take: ask.take, cash: ask.cash}
            const name = g.seats[ask.to].name
            if (!validTrade(g, o)) return {ok: false, msg: '这笔换不了'}
            if (!(await emit('offer', o))) return {ok: false, msg: '已由 AI 代打'}
            const ai = g.seats[o.to].ai
            if (ai) await t.sleep(t.calm ? 200 : 700)
            else t.h.wait(`等${name}回话`)
            const yes = await deal(t, o)
            t.h.wait('')
            if (yes) return {ok: true, msg: '成交'}
            if (!ai) return {ok: false, msg: `${name}没答应`}
            const more = haggle(t, o)
            return {ok: false, msg: more === null ? `${name}摇头：怎么都不换` : `${name}：再加 ${num(more)} 就换`}
          },
          tile => s.look(tile),
        ),
      )
      s.look(null)
    },
    async (kind, body) => {
      const o = body as TradeOffer
      if (kind !== 'offer' || o?.from !== seat || !validTrade(g, o)) return
      t.h.say(`${g.seats[seat].name}向${g.seats[o.to].name}开价`)
      await deal(t, o)
    },
  )
  t.refresh()
}

/** 回合末 AI 看要不要找人换地；找到你就弹面板等你回话 */
export async function propose(t: Table, seat: number): Promise<void> {
  const {g, h} = t
  const o = aiProposal(g, seat)
  if (!o) return
  const other = g.seats[o.to]
  if (other.out) return
  const full = o.take
    .map(i => TILES[i].group)
    .find(gr => !!gr && groupTiles(gr).every(j => g.owners[j]?.owner === seat || o.take.includes(j)))
  const yes = (await answer(t, o, full ? `换到手就收齐${GROUP_NAME[full]}` : '想跟你换块地')) === true
  if (!yes) {
    if (!other.ai) h.say(`${other.name}没答应${g.seats[seat].name}`)
    return
  }
  const r = applyTrade(g, o)
  await tradeFx(t, o, r.completed)
}

/** 经营、凑钱里的一下：先记进去再生效；别的端照记录重放 */
const estate =
  (t: Table, seat: number, emit: (kind: string, body?: unknown) => Promise<boolean>) =>
  async (tile: number, a: EstateAct) =>
    (await emit('estate', {tile, a})) ? estateAct(t, seat, tile, a) : estateOf(t.g, seat)

const replayEstate = (t: Table, seat: number) => async (kind: string, body: unknown) => {
  const b = body as {tile?: unknown; a?: unknown} | null
  if (kind === 'estate' && typeof b?.tile === 'number' && ESTATE_ACTS.includes(b.a as EstateAct))
    await estateAct(t, seat, b.tile, b.a as EstateAct)
}
const ESTATE_ACTS: readonly EstateAct[] = ['build', 'sell', 'mortgage', 'redeem']

/** 真人付不起：自己挑卖哪层、押哪块，凑够了才付。凑不够的直接走破产；AI 由规则自动凑 */
export async function debt(t: Table, seat: number, amount: number, to: number): Promise<void> {
  const {g, p, s} = t
  const me = g.seats[seat]
  if (me.ai || me.cash >= amount || raisable(g, seat) < amount) return
  t.h.say(
    t.mine(seat) ? `现钱不够，要先凑 ${num(amount - me.cash)}` : `${me.name}现钱不够，正在凑 ${num(amount - me.cash)}`,
  )
  await t.live(
    seat,
    async emit => {
      await t.step(
        p.debt(amount, to >= 0 ? g.seats[to].name : '钱庄', estateOf(g, seat), estate(t, seat, emit), tile =>
          s.look(tile),
        ),
      )
      s.look(null)
    },
    replayEstate(t, seat),
  )
}

/** 掷骰前经营：盖楼、卖楼、抵押、赎回 */
export async function manage(t: Table, seat: number): Promise<void> {
  const {g, p, s} = t
  await t.live(
    seat,
    async emit => {
      await t.step(p.manage('经营', estateOf(g, seat), estate(t, seat, emit), tile => s.look(tile)))
      s.look(null)
    },
    replayEstate(t, seat),
  )
}
