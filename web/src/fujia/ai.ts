/**
 * 富甲天下 AI 策略与整回合无画面快进执行。
 */
import {CARDS, type CardDef, type Item} from './cards'
import {
  aiAccepts,
  aiBid,
  aiProposal,
  applyTrade,
  auctionBid,
  auctionDone,
  auctionPass,
  auctionSettle,
  auctionStart,
  auctionTurn,
  tileValue,
} from './market'
import type {SkillWhen} from './roles'
import {
  BAIL,
  MAX_LEVEL,
  advance,
  alive,
  applyCard,
  bail,
  build,
  buildCost,
  buy,
  canBuild,
  canPlay,
  fengshuiOk,
  endTurn,
  gain,
  groupComplete,
  landing,
  netWorth,
  payRent,
  playItem,
  redraw,
  redeem,
  redeemCost,
  rentOf,
  rollDice,
  salaryOf,
  startTurn,
  stepsOf,
  waterCatch,
  type Game,
  type Landing,
} from './rules'
import {
  HERB_COST,
  applyBefore,
  ballTargets,
  beamCost,
  beamTargets,
  canSkill,
  cormorantTargets,
  keeperTargets,
  nearestCave,
  oracleView,
  poleOk,
  skillHerb,
  skillPole,
  skillSong,
} from './skills'

/** 一张卡对抽到的人大概值多少（解签先生挑签用） */
export function cardScore(c: CardDef): number {
  const e = c.effect
  switch (e.kind) {
    case 'gain':
    case 'everyone':
      return e.amount
    case 'collect':
      return e.amount * 2
    case 'perTile':
      return e.amount * 3
    case 'item':
      return 80
    case 'goto':
    case 'gotoUnowned':
      return 40
    case 'step':
      return e.n > 0 ? 20 : -10
    case 'pay':
      return -e.amount
    case 'payEach':
      return -e.amount * 2
    case 'repairs':
      return -e.perLevel * 3
    case 'ludi':
      return -100
    default:
      return 0
  }
}

export interface AiPlan {
  build: number[]
  redeem: number[]
}

/** 落地买地或加盖的意愿：按留底钱区间随机判定 */
export function aiWants(g: Game, l: Landing): boolean {
  const cash = g.seats[g.turn].cash
  if (l.type === 'buy') {
    const reserve = 120 + g.rng() * 120
    return cash - l.price >= reserve
  }
  if (l.type === 'upgrade') {
    const reserve = 200 + g.rng() * 160
    return cash - l.cost >= reserve
  }
  return false
}

/** 估算 seat 落在对手地上的应付过路钱 */
function estRivalRent(g: Game, seat: number, tile: number): number {
  const o = g.owners[tile],
    s = g.seats[seat]
  if (!o || o.owner === seat || o.mortgaged || g.seats[o.owner].out) return 0
  let rent = rentOf(g, tile, 7)
  if (s.role === 'raft' && g.tiles[tile].water) rent *= 0.5
  if (seat === g.turn && g.fx.halfRent) rent *= 0.5
  if (seat === g.turn && g.fx.freeRent) rent = 0
  return rent
}

/** 掷骰前经营规划：现钱宽裕时先赎回（收齐片区优先），再在收齐片区里平均盖楼 */
export function aiManage(g: Game, seat: number): AiPlan {
  const s = g.seats[seat]
  const plan: AiPlan = {build: [], redeem: []}
  if (!s || s.out || s.stuck > 0) return plan
  const reserve = 250 + Math.round((50 * g.round) / 4)
  let cash = s.cash

  const mortgaged: number[] = []
  g.owners.forEach((o, i) => {
    if (o?.owner === seat && o.mortgaged) mortgaged.push(i)
  })
  mortgaged.sort((a, b) => {
    const ca = groupComplete(g, a) ? 1 : 0,
      cb = groupComplete(g, b) ? 1 : 0
    if (ca !== cb) return cb - ca
    return (g.tiles[b].price ?? 0) - (g.tiles[a].price ?? 0)
  })
  const redeemed = new Set<number>()
  for (const tile of mortgaged) {
    const cost = redeemCost(g, tile)
    if (cash - cost >= reserve) {
      cash -= cost
      plan.redeem.push(tile)
      redeemed.add(tile)
    }
  }

  const lv = new Map<number, number>()
  const buildable: number[] = []
  g.owners.forEach((o, i) => {
    if (o?.owner !== seat || g.tiles[i].kind !== 'land') return
    if (o.mortgaged && !redeemed.has(i)) return
    if (!groupComplete(g, i)) return
    lv.set(i, o.level)
    buildable.push(i)
  })
  while (buildable.length > 0) {
    let best = -1,
      bestLv = MAX_LEVEL,
      bestScore = -1
    for (const tile of buildable) {
      const cur = lv.get(tile) ?? MAX_LEVEL
      if (cur >= MAX_LEVEL) continue
      const cost = buildCost(g, tile)
      if (cash - cost < reserve) continue
      const score = (g.tiles[tile].group === g.season ? 1000 : 0) + (g.tiles[tile].price ?? 0)
      if (cur < bestLv || (cur === bestLv && score > bestScore)) {
        best = tile
        bestLv = cur
        bestScore = score
      }
    }
    if (best < 0) break
    cash -= buildCost(g, best)
    lv.set(best, (lv.get(best) ?? 1) + 1)
    plan.build.push(best)
  }
  return plan
}

/** 掷骰前决定要不要打出一张手牌 */
export function aiItem(g: Game, seat: number): {item: Item; arg?: number} | null {
  const s = g.seats[seat]
  if (!s || s.out || s.items.length === 0) return null
  if (s.stuck > 0) return canPlay(g, seat, 'escape') ? {item: 'escape'} : null

  if (canPlay(g, seat, 'fengshui')) {
    let best = -1,
      bestPrice = -1,
      bestLv = 0
    g.owners.forEach((o, i) => {
      if (!o || o.owner === seat || !fengshuiOk(g, i) || o.level < 3) return
      const price = g.tiles[i].price ?? 0
      if (price > bestPrice || (price === bestPrice && o.level > bestLv)) {
        best = i
        bestPrice = price
        bestLv = o.level
      }
    })
    if (best >= 0) return {item: 'fengshui', arg: best}
  }

  const len = g.tiles.length
  let maxAheadRent = 0
  for (let d = 2; d <= 12; d++) {
    const r = estRivalRent(g, seat, (s.pos + d) % len)
    if (r > maxAheadRent) maxAheadRent = r
  }
  if (maxAheadRent >= 200) {
    if (canPlay(g, seat, 'freeRent') && !(seat === g.turn && g.fx.freeRent)) return {item: 'freeRent'}
    if (canPlay(g, seat, 'halfRent') && !(seat === g.turn && (g.fx.halfRent || g.fx.freeRent))) {
      return {item: 'halfRent'}
    }
  }

  if (canPlay(g, seat, 'fixedDie') && !(seat === g.turn && g.fx.fixed > 0)) {
    let bestPip = 0,
      bestScore = 0
    for (let pip = 1; pip <= 6; pip++) {
      const est = Math.round(pip + 3.5)
      let tile = (s.pos + est) % len
      if (g.weather === 'rain' && g.tiles[tile].water) tile = (tile + 1) % len
      const t = g.tiles[tile],
        o = g.owners[tile]
      let score = 0
      if (t.price && !o && s.cash >= t.price) score = 100 + tileValue(g, seat, tile)
      else if (o?.owner === seat) score = canBuild(g, seat, tile) ? 60 : 20
      if (score > bestScore) {
        bestScore = score
        bestPip = pip
      }
    }
    if (bestPip > 0) return {item: 'fixedDie', arg: bestPip}
  }

  if (canPlay(g, seat, 'tripleDice') && !(seat === g.turn && g.fx.triple) && s.cash > 400) {
    return {item: 'tripleDice'}
  }
  return null
}

/** 决定要不要在当前时机发动角色绝技及参数 */
export function aiSkill(
  g: Game,
  seat: number,
  when: SkillWhen,
  ctx?: {rent?: number; dice?: number},
): {use: boolean; arg?: number} {
  if (!canSkill(g, seat, when)) return {use: false}
  const s = g.seats[seat]
  const role = s.role

  if (role === 'mifen' || role === 'ball' || role === 'keeper' || role === 'cormorant') {
    if (role === 'mifen') return {use: true}
    const pool =
      role === 'ball' ? ballTargets(g, seat) : role === 'keeper' ? keeperTargets(g, seat) : cormorantTargets(g, seat)
    if (pool.length === 0) return {use: false}
    const score = (i: number) => (role === 'cormorant' ? g.seats[i].items.length * 1e5 : 0) + netWorth(g, i)
    return {use: true, arg: pool.reduce((best, i) => (score(i) > score(best) ? i : best), pool[0])}
  }
  if (role === 'cave') {
    const tile = nearestCave(g, seat)
    if (tile < 0 || estRivalRent(g, seat, tile) > 0) return {use: false}
    const t = g.tiles[tile],
      o = g.owners[tile]
    const passSalary = tile < s.pos ? salaryOf(g, seat) : 0
    const good =
      (t.price && !o && s.cash + passSalary >= t.price) ||
      t.id === 'yinziyan' ||
      (o?.owner === seat && canBuild(g, seat, tile)) ||
      passSalary > 0
    return {use: Boolean(good)}
  }
  if (role === 'carpenter') {
    const lands = beamTargets(g, seat).filter(i => s.cash - beamCost(g, i) >= 150)
    if (lands.length === 0) return {use: false}
    const price = (i: number) => g.tiles[i].price ?? 0
    return {use: true, arg: lands.reduce((best, i) => (price(i) > price(best) ? i : best), lands[0])}
  }
  if (role === 'doctor') {
    return {use: s.stuck > 0 || s.cash >= HERB_COST + 300}
  }
  if (role === 'oracle') {
    // 自己这回合踩到那副牌的机会，减去下家先踩到的机会：自己踩得到就挑好签，下家更近就塞坏签
    const view = oracleView(g)
    const len = g.tiles.length
    const live = alive(g)
    const next = live.length > 1 ? live[(live.indexOf(seat) + 1) % live.length] : -1
    const chance = (who: number, deck: 'chance' | 'venture') => {
      let p = 0
      for (let d = 2; d <= 12; d++)
        if (g.tiles[(g.seats[who].pos + d) % len].deck === deck) p += (6 - Math.abs(d - 7)) / 36
      return p
    }
    let pick = -1,
      gainBest = 0
    ;(['chance', 'venture'] as const).forEach((deck, di) => {
      const cards = view[deck]
      if (cards.length === 0) return
      const mine = chance(seat, deck)
      const w = mine - (next >= 0 ? chance(next, deck) * (1 - mine) : 0)
      const top = cardScore(CARDS[cards[0]]) * w
      cards.forEach((c, k) => {
        const gain = cardScore(CARDS[c]) * w - top
        if (gain > gainBest) {
          gainBest = gain
          pick = di * 3 + k
        }
      })
    })
    if (pick < 0) {
      // 换不出更好的签也要挂上：抽中的人付签钱。挂在下家更可能先抽的那副
      const di = chance(next, 'venture') > chance(next, 'chance') ? 1 : 0
      if (view[di ? 'venture' : 'chance'].length) pick = di * 3
    }
    return pick >= 0 ? {use: true, arg: pick} : {use: false}
  }
  if (role === 'singer') {
    return {use: (ctx?.rent ?? 0) >= 60}
  }
  if (role === 'raft') {
    const baseSteps = ctx?.dice ?? 0
    const len = g.tiles.length
    type Choice = {delta: number; danger: boolean; rent: number; canBuy: boolean; val: number}
    const choices: Choice[] = []
    for (const delta of [0, -1, 1]) {
      if (delta && !poleOk(g, seat, baseSteps, delta)) continue
      const steps = baseSteps + delta
      if (steps <= 0) continue
      let pos = (s.pos + steps) % len
      if (g.weather === 'rain' && g.tiles[pos].water) pos = (pos + 1) % len
      const t = g.tiles[pos],
        o = g.owners[pos]
      const rent = estRivalRent(g, seat, pos)
      const canBuy = Boolean(t.price && !o && s.cash >= t.price)
      choices.push({delta, danger: rent >= 80, rent, canBuy, val: canBuy ? tileValue(g, seat, pos) : 0})
    }
    choices.sort((a, b) => {
      if (a.danger !== b.danger) return a.danger ? 1 : -1
      if (a.danger && b.danger && a.rent !== b.rent) return a.rent - b.rent
      if (a.canBuy !== b.canBuy) return a.canBuy ? -1 : 1
      if ((a.delta === 0) !== (b.delta === 0)) return a.delta === 0 ? -1 : 1
      if (a.val !== b.val) return b.val - a.val
      return a.rent - b.rent
    })
    const pick = choices[0]
    return pick && pick.delta !== 0 ? {use: true, arg: pick.delta} : {use: false}
  }
  return {use: false}
}

function runAuction(g: Game, tile: number, log: string[]): void {
  const a = auctionStart(g, tile)
  let guard = 0
  while (!auctionDone(a) && guard++ < 500) {
    const seat = auctionTurn(a)
    if (seat < 0) break
    const bid = aiBid(g, a, seat)
    if (bid === null) auctionPass(a, seat)
    else auctionBid(a, seat, bid)
  }
  const res = auctionSettle(g, a)
  if (res) log.push(`${g.seats[res.winner].name}以${res.price}拍下${g.tiles[tile].name}`)
  else log.push(`${g.tiles[tile].name}流拍`)
}

/** 整回合不播画面直接打完（测试与出局快进用），返回简要中文记录 */
export function aiTurn(g: Game): string[] {
  if (g.over) return []
  const log: string[] = []
  const seat = g.turn,
    me = g.seats[seat]
  if (!me || me.out) {
    endTurn(g)
    return log
  }

  startTurn(g)

  if (me.stuck > 0) {
    if (me.role === 'doctor' && canSkill(g, seat, 'before') && skillHerb(g).freed) {
      log.push(`${me.name}抓药出洞`)
    } else if (canPlay(g, seat, 'escape')) {
      playItem(g, seat, 'escape')
      log.push(`${me.name}打出出洞符离开芦笛岩`)
    } else if (me.cash >= BAIL + 200 && bail(g)) {
      log.push(`${me.name}付${BAIL}离开芦笛岩`)
    } else {
      me.stuck--
      log.push(`${me.name}在芦笛岩停留一回合`)
      endTurn(g)
      return log
    }
  }

  const plan = aiManage(g, seat)
  for (const tile of plan.redeem) {
    if (redeem(g, seat, tile)) log.push(`${me.name}赎回${g.tiles[tile].name}`)
  }
  for (const tile of plan.build) {
    if (build(g, tile)) log.push(`${me.name}将${g.tiles[tile].name}加盖到${g.owners[tile]?.level}级`)
  }

  const itemAct = aiItem(g, seat)
  if (itemAct) {
    playItem(g, seat, itemAct.item, itemAct.arg)
    log.push(`${me.name}打出道具${itemAct.item}`)
  }

  let skippedRoll = false
  const beforeSk = aiSkill(g, seat, 'before')
  if (beforeSk.use) {
    const r = applyBefore(g, beforeSk.arg)
    if (r.used) log.push(`${me.name}施展绝技${beforeSk.arg !== undefined ? ` → ${beforeSk.arg}` : ''}`)
    skippedRoll = r.warped
    if (g.over) return log
  }

  let diceSum = 7
  if (!skippedRoll) {
    const dice = rollDice(g)
    diceSum = dice.reduce((a, b) => a + b, 0)
    let steps = stepsOf(g, dice)
    const afterSk = aiSkill(g, seat, 'afterRoll', {dice: steps})
    if (afterSk.use && afterSk.arg && skillPole(g, afterSk.arg, steps)) {
      steps += afterSk.arg
      log.push(`${me.name}撑一篙${afterSk.arg > 0 ? '+1' : '-1'}`)
    }
    const adv = advance(g, steps)
    log.push(`${me.name}走到${g.tiles[me.pos].name}${adv.passedStart ? `并领工资${adv.salary}` : ''}`)
  }

  waterCatch(g)
  let l = landing(g, diceSum)
  for (let depth = 0; depth < 2; depth++) {
    if (l.type === 'buy') {
      if (me.cash >= l.price && aiWants(g, l)) {
        buy(g, l.tile)
        log.push(`${me.name}买下${g.tiles[l.tile].name}`)
      } else {
        runAuction(g, l.tile, log)
      }
    } else if (l.type === 'upgrade') {
      if (aiWants(g, l)) {
        build(g, l.tile)
        log.push(`${me.name}将${g.tiles[l.tile].name}加盖到${l.level}级`)
      }
    } else if (l.type === 'rent') {
      let waived = false
      if (l.amount > 0) {
        const rentSk = aiSkill(g, seat, 'rent', {rent: l.amount})
        if (rentSk.use) {
          const song = skillSong(g)
          waived = song.won
          log.push(`${me.name}对山歌掷出${song.die}，${song.won ? '免付' : '照付'}`)
        }
      }
      if (!waived && l.amount > 0) {
        const p = payRent(g, l.tile, l.amount)
        log.push(
          p.bankrupt
            ? `${me.name}付不起${g.tiles[l.tile].name}过路钱破产`
            : `${me.name}付${g.seats[l.to].name}过路钱${p.paid}`,
        )
        if (g.over) return log
      } else if (l.amount === 0) {
        log.push(`${me.name}在${g.tiles[l.tile].name}免付过路钱`)
      }
    } else if (l.type === 'bonus') {
      gain(g, seat, l.amount)
      log.push(`${me.name}在${g.tiles[l.tile].name}领奖${l.amount}`)
    } else if (l.type === 'card') {
      log.push(`${me.name}抽到「${l.card.title}」`)
      const re = redraw(g, l.card)
      const card = re && cardScore(re) > cardScore(l.card) ? re : l.card
      const res = applyCard(g, card)
      if (g.over) return log
      if (res.reland && !me.out) {
        waterCatch(g)
        l = landing(g, diceSum)
        continue
      }
    }
    break
  }

  if (g.over) return log

  if (!me.out) {
    const offer = aiProposal(g, seat)
    if (offer && g.seats[offer.to].ai && aiAccepts(g, offer)) {
      const {completed} = applyTrade(g, offer)
      const tail = completed.length ? `，收齐${completed.join('、')}` : ''
      log.push(`${me.name}与${g.seats[offer.to].name}交易成功${tail}`)
    }
  }

  endTurn(g)
  return log
}
