import assert from 'node:assert/strict'
import test from 'node:test'
import {aiTurn} from './ai.ts'
import {CARDS, cardById} from './cards.ts'
import {LUDI, TILES} from './contract.ts'
import {
  aiAccepts,
  aiBid,
  applyTrade,
  auctionBid,
  auctionDone,
  auctionFloor,
  auctionPass,
  auctionSettle,
  auctionStart,
  auctionTurn,
  bidStep,
} from './market.ts'
import {ROLE_IDS} from './roles.ts'
import {
  BALL_DOWRY,
  CLOSE_ROUND,
  SIGN_FEE,
  START_CASH,
  advance,
  alive,
  applyCard,
  build,
  buy,
  canBuild,
  canMortgage,
  canPlay,
  endTurn,
  fengshuiOk,
  groupComplete,
  inflation,
  landing,
  maxLevel,
  mortgage,
  newGame,
  pay,
  playItem,
  redeem,
  redeemCost,
  redraw,
  rentDue,
  rentOf,
  rollDice,
  sellValue,
  sendToLudi,
  startTurn,
  waterCatch,
} from './rules.ts'
import {
  beamTargets,
  canSkill,
  cormorantTargets,
  keeperTargets,
  nearestCave,
  poleOk,
  skillBall,
  skillBeam,
  skillBlock,
  skillCave,
  skillCormorant,
  skillHerb,
  skillKeeper,
  skillOracle,
  skillPole,
  skillSong,
  skillTreat,
  HERB_COST,
  TREAT,
} from './skills.ts'

const card = id => {
  const c = cardById(id)
  assert.ok(c, id)
  return c
}

const makeSeats = (roles = ['mifen', 'raft', 'keeper', 'singer']) =>
  roles.map((role, i) => ({name: `p${i}`, color: '#000', ai: true, role}))

/** 全 AI 跑完一局，防死循环上限为 4 * (CLOSE_ROUND + 1) 回合 */
function play(seed, roles) {
  const g = newGame(makeSeats(roles), seed)
  const limit = 4 * (CLOSE_ROUND + 1)
  let turns = 0
  while (!g.over && turns < limit) {
    aiTurn(g)
    turns++
  }
  return {g, turns}
}

test('棋盘与牌堆基础完整性', () => {
  assert.equal(TILES.length, 32)
  assert.deepEqual(
    [0, 8, 16, 24].map(i => TILES[i].kind === 'start' || TILES[i].kind === 'corner'),
    [true, true, true, true],
  )
  assert.equal(CARDS.filter(c => c.deck === 'chance').length, 14)
  assert.equal(CARDS.filter(c => c.deck === 'venture').length, 13)
  assert.equal(new Set(CARDS.map(c => c.id)).size, CARDS.length)
  for (const c of CARDS) {
    if (c.effect.kind === 'goto')
      assert.ok(
        TILES.some(t => t.id === c.effect.tile),
        c.id,
      )
  }
})

test('同种子同局面', () => {
  const a = play(42)
  const b = play(42)
  assert.equal(a.turns, b.turns)
  assert.equal(a.g.round, b.g.round)
  assert.equal(a.g.winner, b.g.winner)
  assert.equal(a.g.closed, b.g.closed)
  assert.deepEqual(
    a.g.seats.map(s => [s.cash, s.pos, s.out]),
    b.g.seats.map(s => [s.cash, s.pos, s.out]),
  )
})

test('200 局全 AI 模拟：必结束、非打烊局仅剩一家并输出分布', () => {
  const rounds = []
  let closedCount = 0
  let totalOut = 0
  for (let seed = 1; seed <= 200; seed++) {
    const roles = [0, 1, 2, 3].map(i => ROLE_IDS[(seed + i) % ROLE_IDS.length])
    const {g} = play(seed, roles)
    assert.ok(g.over, `seed ${seed} 未结束`)
    assert.ok(g.winner >= 0, `seed ${seed} 无赢家`)
    if (g.closed) {
      closedCount++
    } else {
      const left = alive(g)
      assert.equal(left.length, 1, `seed ${seed} 非打烊局应只剩一家`)
      assert.equal(left[0], g.winner)
    }
    rounds.push(g.round)
    totalOut += g.outCount
  }
  rounds.sort((a, b) => a - b)
  const median = (rounds[99] + rounds[100]) / 2
  const p90 = rounds[Math.floor(rounds.length * 0.9) - 1]
  console.log(
    `[200局模拟] 回数中位数=${median}, 90%分位=${p90}, 打烊局数=${closedCount}, 平均破产人数=${(totalOut / 200).toFixed(2)}`,
  )
})

test('收齐片区前最多盖到 2 级，收齐后过路钱翻倍且可盖到 4 级', () => {
  const g = newGame(makeSeats(), 1)
  g.season = 'crown'
  buy(g, 5)
  assert.equal(groupComplete(g, 5), false)
  assert.equal(maxLevel(g, 5), 2)
  assert.equal(build(g, 5), true)
  assert.equal(g.owners[5].level, 2)
  assert.equal(canBuild(g, 0, 5), false)
  assert.equal(build(g, 5), false)
  assert.equal(rentOf(g, 5, 7), 80)

  buy(g, 6)
  assert.equal(groupComplete(g, 5), true)
  assert.equal(maxLevel(g, 5), 4)
  assert.equal(rentOf(g, 5, 7), 160)
  assert.equal(build(g, 5), true)
  assert.equal(build(g, 5), true)
  assert.equal(g.owners[5].level, 4)
  assert.equal(build(g, 5), false)
})

test('抵押后不收过路钱，赎回付 110%', () => {
  const g = newGame(makeSeats(), 1)
  g.season = 'crown'
  buy(g, 5)
  assert.equal(build(g, 5), true)
  assert.equal(canMortgage(g, 0, 5), false)

  const g2 = newGame(makeSeats(), 1)
  g2.season = 'crown'
  buy(g2, 5)
  const beforeCash = g2.seats[0].cash
  assert.equal(mortgage(g2, 0, 5), true)
  assert.equal(g2.seats[0].cash, beforeCash + 50)
  assert.equal(rentOf(g2, 5, 7), 0)
  g2.turn = 1
  g2.seats[1].pos = 5
  assert.deepEqual(landing(g2, 7), {type: 'mortgaged', tile: 5, to: 0})

  assert.equal(redeemCost(g2, 5), 55)
  assert.equal(redeem(g2, 0, 5), true)
  assert.equal(g2.seats[0].cash, beforeCash + 50 - 55)
  assert.equal(rentOf(g2, 5, 7), 25)
})

test('付不起先自动周转，周转后够付不破产', () => {
  const g = newGame(makeSeats(), 1)
  buy(g, 1)
  buy(g, 5)
  build(g, 5)
  g.seats[0].cash = 10
  const p = pay(g, 0, 1, 60)
  assert.equal(p.bankrupt, false)
  assert.equal(p.paid, 60)
  assert.equal(g.seats[0].out, false)
  assert.equal(g.seats[0].cash, 5)
  assert.equal(p.raised.length, 2)
  assert.deepEqual(p.raised[0], {tile: 5, kind: 'sell', amount: 25})
  assert.deepEqual(p.raised[1], {tile: 1, kind: 'mortgage', amount: 30})
})

test('破产给玩家时地转手，破产给钱庄时地收回', () => {
  const g = newGame(makeSeats(), 1)
  buy(g, 5)
  build(g, 5)
  g.seats[0].cash = 10
  const p = pay(g, 0, 1, 200)
  assert.equal(p.bankrupt, true)
  assert.equal(g.seats[0].out, true)
  assert.deepEqual(p.given, [5])
  assert.deepEqual(p.freed, [])
  assert.equal(g.owners[5].owner, 1)
  assert.equal(g.owners[5].level, 1)

  const g2 = newGame(makeSeats(), 1)
  buy(g2, 5)
  g2.seats[0].cash = 10
  const p2 = pay(g2, 0, -1, 200)
  assert.equal(p2.bankrupt, true)
  assert.deepEqual(p2.freed, [5])
  assert.equal(g2.owners[5], null)
})

test('拍卖：出价顺序、最高价成交、流拍与心里价缓存', () => {
  const g = newGame(makeSeats(), 3)
  g.turn = 1
  const a = auctionStart(g, 5)
  assert.equal(auctionFloor(100), 30)
  assert.equal(bidStep(100), 10)
  assert.deepEqual(a.open, [2, 3, 0, 1])
  assert.equal(auctionTurn(a), 2)

  auctionBid(a, 2, 30)
  assert.equal(auctionTurn(a), 3)
  auctionPass(a, 3)
  assert.equal(auctionTurn(a), 0)
  auctionBid(a, 0, 40)
  assert.equal(auctionTurn(a), 1)
  auctionPass(a, 1)
  assert.equal(auctionTurn(a), 2)
  auctionPass(a, 2)
  assert.equal(auctionDone(a), true)
  assert.equal(auctionTurn(a), -1)

  const cashBefore = g.seats[0].cash
  const res = auctionSettle(g, a)
  assert.deepEqual(res, {winner: 0, price: 40})
  assert.equal(g.owners[5].owner, 0)
  assert.equal(g.seats[0].cash, cashBefore - 40)
  assert.equal(g.turn, 1)

  // 流拍与 AI 心里价缓存
  const g2 = newGame(makeSeats(), 5)
  const a2 = auctionStart(g2, 5)
  const b1 = aiBid(g2, a2, 1)
  const cachedLimit = a2.limits[1]
  assert.ok(cachedLimit !== undefined)
  assert.equal(aiBid(g2, a2, 1), b1)
  assert.equal(a2.limits[1], cachedLimit)
  for (const s of [...a2.open]) auctionPass(a2, s)
  assert.equal(auctionDone(a2), true)
  assert.equal(auctionSettle(g2, a2), null)
  assert.equal(g2.owners[5], null)
})

test('交易：aiAccepts 拒绝亏本单，applyTrade 换地换钱并报新收齐片区', () => {
  const g = newGame(makeSeats(), 1)
  buy(g, 5, 100, 0)
  buy(g, 6, 110, 1)
  g.turn = 2

  const badOffer = {from: 0, to: 1, give: [], take: [6], cash: 50}
  assert.equal(aiAccepts(g, badOffer), false)

  const fairOffer = {from: 0, to: 1, give: [], take: [6], cash: 220}
  assert.equal(aiAccepts(g, fairOffer), true)

  const c0 = g.seats[0].cash,
    c1 = g.seats[1].cash
  const res = applyTrade(g, fairOffer)
  assert.deepEqual(res.completed, ['north'])
  assert.equal(g.owners[6].owner, 0)
  assert.equal(g.seats[0].cash, c0 - 220)
  assert.equal(g.seats[1].cash, c1 + 220)
  assert.equal(g.turn, 2)
})

test('角色被动：工资、过路钱、卖楼、保底、配饰相关被动', () => {
  // 工资：米粉阿姐 +20，艄公 −60，郎中 −30，解签先生 −20
  for (const [role, salary] of [
    ['mifen', 220],
    ['raft', 140],
    ['oracle', 180],
    ['doctor', 170],
    ['singer', 200],
  ]) {
    const g = newGame(makeSeats([role, 'cave', 'keeper', 'ball']), 1)
    g.seats[0].pos = 30
    assert.equal(advance(g, 4).salary, salary, role)
  }

  // 竹筏艄公：落在水路格过路钱减半
  const g2 = newGame(makeSeats(['raft', 'mifen', 'keeper', 'singer']), 1)
  g2.season = 'crown'
  buy(g2, 18, 220, 1)
  assert.equal(rentOf(g2, 18, 7), 55)
  assert.equal(rentDue(g2, 18, 7).amount, 30)

  // 米粉阿姐：踩到米粉厂多付一倍
  const g3 = newGame(makeSeats(['mifen', 'raft', 'keeper', 'singer']), 1)
  buy(g3, 11, 150, 1)
  assert.equal(rentDue(g3, 11, 7).amount, rentOf(g3, 11, 7) * 2)

  // 山歌阿妹：抽卡领钱多五成
  const g4 = newGame(makeSeats(['singer', 'mifen', 'raft', 'keeper']), 1)
  const before = g4.seats[0].cash
  applyCard(g4, card('noodle'))
  assert.equal(g4.seats[0].cash, before + 120)

  // 溶洞向导进芦笛岩不停，守洞人多停一回合
  const g5 = newGame(makeSeats(['cave', 'keeper', 'raft', 'mifen']), 1)
  assert.equal(sendToLudi(g5), 'role')
  assert.equal(g5.seats[0].stuck, 0)
  assert.equal(sendToLudi(g5, 1), 'stuck')
  assert.equal(g5.seats[1].stuck, 2)
  assert.equal(sendToLudi(g5, 2), 'stuck')
  assert.equal(g5.seats[2].stuck, 1)

  // 壮家绣球手：开局少 200
  const g6 = newGame(makeSeats(['ball', 'mifen', 'raft', 'keeper']), 1)
  assert.equal(g6.seats[0].cash, START_CASH - BALL_DOWRY)
  assert.equal(g6.seats[1].cash, START_CASH)

  // 侗寨木匠：卖楼只拿三成，风水罗盘拆不动
  const g7 = newGame(makeSeats(['carpenter', 'mifen', 'raft', 'keeper']), 1)
  buy(g7, 5, 100, 0)
  build(g7, 5)
  buy(g7, 6, 110, 1)
  assert.equal(sellValue(g7, 5), 15)
  assert.equal(sellValue(g7, 6), 30)
  assert.equal(fengshuiOk(g7, 5), false)
  g7.seats[1].items.push('fengshui')
  assert.equal(canPlay(g7, 1, 'fengshui'), false)

  // 罗汉果郎中：头一回付不起，钱庄垫上，不出局；第二回照常破产
  const g8 = newGame(makeSeats(['doctor', 'mifen', 'raft', 'keeper']), 1)
  g8.seats[0].cash = 10
  const c1 = g8.seats[1].cash
  const p1 = pay(g8, 0, 1, 500)
  assert.equal(p1.bankrupt, false)
  assert.equal(p1.bank, 490)
  assert.equal(g8.seats[0].cash, 0)
  assert.equal(g8.seats[1].cash, c1 + 500)
  assert.equal(g8.seats[0].saved, true)
  assert.equal(pay(g8, 0, 1, 100).bankrupt, true)

  // 鸬鹚渔翁：停在水路格摸一张手牌，手满了不摸
  const g9 = newGame(makeSeats(['cormorant', 'mifen', 'raft', 'keeper']), 1)
  g9.seats[0].pos = 19
  assert.ok(waterCatch(g9).some(b => b.t === 'item'))
  assert.equal(g9.seats[0].items.length, 1)
  g9.seats[0].pos = 5
  assert.equal(waterCatch(g9).length, 0)

  // 解签先生：改签从同一副牌再摸一张；别的角色不行
  const g10 = newGame(makeSeats(['oracle', 'mifen', 'raft', 'keeper']), 1)
  g10.seats[0].pos = 2
  const drawn = CARDS.find(c => c.deck === 'chance')
  const top = CARDS[g10.decks.chance[0]]
  assert.equal(redraw(g10, drawn), top)
  g10.turn = 1
  g10.seats[1].pos = 2
  assert.equal(redraw(g10, drawn), null)

  // 解签先生挑上去的签：别人抽中付签钱
  g10.turn = 0
  skillOracle(g10, 'chance', 1)
  const signed = CARDS[g10.decks.chance[0]]
  g10.turn = 1
  applyCard(g10, signed)
  assert.equal(g10.signs.chance, undefined)
  const g11 = newGame(makeSeats(['oracle', 'mifen', 'raft', 'keeper']), 4)
  g11.decks.chance.unshift(
    g11.decks.chance.splice(g11.decks.chance.indexOf(CARDS.findIndex(c => c.id === 'noodle')), 1)[0],
  )
  g11.signs.chance = {card: 'noodle', seat: 0}
  g11.turn = 1
  const o0 = g11.seats[0].cash,
    o1 = g11.seats[1].cash
  applyCard(g11, card('noodle'))
  assert.equal(g11.seats[0].cash, o0 + SIGN_FEE)
  assert.equal(g11.seats[1].cash, o1 - SIGN_FEE + 80)
})

test('角色绝技：一圈限一次，十套各验一条', () => {
  // 米粉阿姐：每位对手付 TREAT；没过十字街再用不行（换几回也不行），往前过了十字街又能用
  const g = newGame(makeSeats(['mifen', 'keeper', 'cave', 'ball']), 2)
  assert.equal(canSkill(g, 0, 'before'), true)
  skillTreat(g)
  assert.equal(g.seats[0].cash, START_CASH + 3 * TREAT)
  assert.equal(g.seats[1].cash, START_CASH - TREAT)
  assert.equal(canSkill(g, 0, 'before'), false)
  assert.match(skillBlock(g, 0), /过十字街再用/)
  g.round += 3
  assert.equal(canSkill(g, 0, 'before'), false)
  g.seats[0].pos = TILES.length - 2
  advance(g, 3)
  assert.equal(g.seats[0].laps, 1)
  assert.equal(canSkill(g, 0, 'before'), true)
  // 倒着路过十字街不算一圈
  g.seats[0].pos = 1
  advance(g, -3)
  assert.equal(g.seats[0].laps, 1)

  // 溶洞向导：前方 8 格内最近的溶洞；够不着、下雨都用不了
  g.turn = 2
  g.seats[2].pos = 20
  assert.equal(nearestCave(g, 2), 24)
  g.seats[2].pos = 25
  assert.equal(nearestCave(g, 2), -1)
  g.seats[2].pos = 1
  const c2 = g.seats[2].cash
  const cave = skillCave(g)
  assert.equal(cave.tile, 8)
  assert.equal(g.seats[2].pos, 8)
  assert.equal(g.seats[2].cash, c2)
  g.seats[2].laps++
  g.weather = 'rain'
  assert.equal(canSkill(g, 2, 'before'), false)
  g.weather = 'clear'

  // 守洞人：只能关前后三格内的对手
  g.turn = 1
  g.seats[1].pos = 10
  g.seats[0].pos = 13
  g.seats[2].pos = 4
  g.seats[3].pos = 20
  assert.deepEqual(keeperTargets(g, 1), [0])
  const kb = skillKeeper(g, 0)
  assert.ok(kb.some(b => b.t === 'warp' && b.seat === 0 && b.tile === LUDI))
  assert.equal(g.seats[0].pos, LUDI)
  assert.equal(g.seats[0].stuck, 1)

  // 绣球手：点大收差数 × 30，点小不赔
  g.turn = 3
  const c3 = g.seats[3].cash,
    c1 = g.seats[1].cash
  const ball = skillBall(g, 1)
  const won = Math.max(0, ball.mine - ball.theirs) * 30
  assert.equal(g.seats[3].cash, c3 + won)
  assert.equal(g.seats[1].cash, c1 - won)

  // 木匠：半价加盖一层
  const gc = newGame(makeSeats(['carpenter', 'mifen', 'raft', 'keeper']), 3)
  buy(gc, 5, 100, 0)
  const cc = gc.seats[0].cash
  assert.deepEqual(beamTargets(gc, 0), [5])
  const beam = skillBeam(gc, 5)
  assert.equal(beam.level, 2)
  assert.equal(gc.owners[5].level, 2)
  assert.equal(gc.seats[0].cash, cc - 25)

  // 郎中：困着直接出洞；没困住花 30 摸一张牌
  const gd = newGame(makeSeats(['doctor', 'mifen', 'raft', 'keeper']), 3)
  gd.seats[0].stuck = 1
  assert.equal(skillHerb(gd).freed, true)
  assert.equal(gd.seats[0].stuck, 0)
  gd.seats[0].laps++
  const cd = gd.seats[0].cash
  skillHerb(gd)
  assert.equal(gd.seats[0].cash, cd - HERB_COST)
  assert.equal(gd.seats[0].items.length, 1)

  // 山歌阿妹：掷 6 免付
  const gs = newGame(makeSeats(['singer', 'mifen', 'raft', 'keeper']), 9)
  const song = skillSong(gs)
  assert.ok(song.die >= 1 && song.die <= 6)
  assert.equal(song.won, song.die === 6)
  assert.equal(canSkill(gs, 0, 'rent'), false)

  // 鸬鹚渔翁：叼走一张牌；起雾用不了
  const gk = newGame(makeSeats(['cormorant', 'mifen', 'raft', 'keeper']), 3)
  gk.seats[2].items.push('freeRent')
  assert.deepEqual(cormorantTargets(gk, 0), [2])
  skillCormorant(gk, 2)
  assert.deepEqual(gk.seats[0].items, ['freeRent'])
  assert.equal(gk.seats[2].items.length, 0)
  gk.seats[2].laps++
  gk.seats[1].items.push('escape')
  gk.weather = 'mist'
  assert.equal(canSkill(gk, 0, 'before'), false)

  // 解签先生：把牌顶第 3 张换到最上面
  const go = newGame(makeSeats(['oracle', 'mifen', 'raft', 'keeper']), 3)
  const third = go.decks.venture[2]
  skillOracle(go, 'venture', 2)
  assert.equal(go.decks.venture[0], third)
  assert.equal(go.decks.venture.length, CARDS.filter(c => c.deck === 'venture').length)
  // 求签和别人一样一圈一次：没过十字街摇不了第二签，过了又能摇
  assert.equal(skillOracle(go, 'venture', 1).length, 0)
  go.round += 5
  assert.equal(skillOracle(go, 'chance', 0).length, 0)
  go.seats[0].pos = TILES.length - 1
  advance(go, 1)
  assert.ok(skillOracle(go, 'chance', 0).length > 0)

  // 艄公：撑一篙只能 ±1，撑完要停在漓江水路格（17–22）
  const gr = newGame(makeSeats(['raft', 'mifen', 'cave', 'keeper']), 3)
  gr.seats[0].pos = 10
  assert.equal(poleOk(gr, 0, 6, 1), true)
  assert.equal(poleOk(gr, 0, 6, -1), false)
  assert.equal(poleOk(gr, 0, 12, 1), false)
  assert.equal(poleOk(gr, 0, 12, -1), true)
  assert.equal(poleOk(gr, 0, 3, 1), false)
  assert.equal(skillPole(gr, 2, 6), false)
  assert.equal(skillPole(gr, -1, 6), false)
  assert.equal(skillPole(gr, 1, 6), true)
  assert.equal(skillPole(gr, 1, 12), false)
})

test('手牌：满 3 张改领 50、定点骰、风水罗盘', () => {
  const g = newGame(makeSeats(), 1)
  applyCard(g, card('talisman'))
  applyCard(g, card('chess-tip'))
  applyCard(g, card('compass'))
  assert.equal(g.seats[0].items.length, 3)
  const cashBefore = g.seats[0].cash
  applyCard(g, card('gold-pass'))
  assert.equal(g.seats[0].items.length, 3)
  assert.equal(g.seats[0].cash, cashBefore + 50)

  startTurn(g)
  playItem(g, 0, 'fixedDie', 6)
  assert.equal(g.fx.fixed, 6)
  assert.equal(rollDice(g)[0], 6)

  buy(g, 5, 100, 1)
  g.turn = 1
  build(g, 5)
  g.turn = 0
  const beats = playItem(g, 0, 'fengshui', 5)
  assert.equal(g.owners[5].level, 1)
  assert.ok(beats.some(b => b.t === 'demolish' && b.tile === 5 && b.level === 1))
})

test('后期涨价 inflation 与旺季每 4 回轮换', () => {
  assert.equal(inflation(1), 1)
  assert.equal(inflation(6), 1)
  assert.equal(inflation(7), 1.3)
  assert.equal(inflation(9), 1.3)
  assert.equal(inflation(10), 1.6)
  assert.equal(inflation(13), 1.9)
  assert.equal(inflation(28), 3.4)

  const g = newGame(makeSeats(), 11)
  assert.notEqual(g.season, g.nextSeason)
  buy(g, 31, 400, 0)
  g.season = 'city'
  assert.equal(rentOf(g, 31, 7), 100)
  g.season = 'crown'
  assert.equal(rentOf(g, 31, 7), 150)
  g.season = 'city'
  g.round = 9
  assert.equal(rentOf(g, 31, 7), 130)
  g.round = 13
  assert.equal(rentOf(g, 31, 7), 190)

  const g2 = newGame(makeSeats(), 17)
  const firstSeason = g2.season
  const firstNext = g2.nextSeason
  for (let r = 1; r <= 3; r++) {
    for (let s = 0; s < 4; s++) {
      const res = endTurn(g2)
      assert.equal(res.seasonChanged, false)
    }
  }
  assert.equal(g2.round, 4)
  assert.equal(g2.season, firstSeason)
  let changed = false
  for (let s = 0; s < 4; s++) {
    const res = endTurn(g2)
    if (res.seasonChanged) changed = true
  }
  assert.equal(g2.round, 5)
  assert.equal(changed, true)
  assert.equal(g2.season, firstNext)
  assert.notEqual(g2.nextSeason, g2.season)
})
