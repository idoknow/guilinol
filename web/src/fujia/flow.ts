/**
 * 一局的回合流程：开回合 → 芦笛岩 → 掷骰前（经营 / 交易 / 手牌 / 绝技）→ 掷骰走格 → 落地结算 → 对手来谈 → 下一家。
 * 人和 AI 走同一条路，只是决定从面板来还是从 ai.ts 来。规则在 rules / market / skills，画面在场景。
 */
import {aiItem, aiManage, aiSkill, aiTurn, aiWants, cardScore} from './ai'
import {CARDS, DECK_NAME, ITEM_NAME, ITEM_TARGET, ITEM_TIP, type Item} from './cards'
import {LUDI, TILES} from './contract'
import {auction, debt, manage, propose, trade} from './flow-market'
import type {HandCard, MenuPick, RivalLand, SkillView} from './panels'
import {ROLES} from './roles'
import {
  BAIL,
  CLOSE_ROUND,
  type Beat,
  type Landing,
  advance,
  applyCard,
  bail,
  build,
  buy,
  canPlay,
  endTurn,
  gain,
  hasItem,
  hourOf,
  inflation,
  landing,
  payRent,
  playItem,
  redeem,
  redraw,
  rollDice,
  startTurn,
  stepsOf,
  waterCatch,
} from './rules'
import {GROUP_NAME} from './sheets'
import {
  ballTargets,
  beamCost,
  beamTargets,
  canSkill,
  cormorantTargets,
  keeperTargets,
  nearestCave,
  oracleView,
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
} from './skills'
import {type Table, LEVEL_NAME, aheadOf, deedOf, groupTiles, handOver, lightUp, num, paymentFx, raiseFx} from './table'

const WEATHER_SAY = {rain: '漓江落雨，水路格顺流多走一步', mist: '起雾了', clear: '天晴了'} as const

/** 一整局。人出局后选离桌返回 'leave'，否则打到分出胜负 */
export async function playGame(t: Table, human: number): Promise<'over' | 'leave'> {
  const {g, s, h} = t
  s.setSeason(groupTiles(g.season))
  let told = false
  while (!g.over) {
    await turn(t)
    if (g.over) break
    await nextTurn(t)
    // 人破产了：离桌、快进、接着看
    if (!told && g.seats[human].out && !g.over) {
      told = true
      const place = g.seats.length - g.seats[human].outOrder + 1
      const pick = await t.step(t.p.out(place, g.round, !t.online))
      if (pick === 'leave') return 'leave'
      if (pick === 'skip') {
        for (let i = 0; !g.over && i < g.seats.length * (CLOSE_ROUND + 2); i++) aiTurn(g)
        t.refresh()
        break
      }
    }
  }
  h.wait('')
  const w = g.winner
  if (w >= 0) {
    h.say(g.closed ? `打烊 · ${g.seats[w].name}身家最高` : `${g.seats[w].name} 富甲天下`)
    await t.step(s.victory(w))
  } else h.say('散局')
  return 'over'
}

async function turn(t: Table): Promise<void> {
  const {g, s, h} = t
  const seat = g.turn,
    me = g.seats[seat]
  if (me.out) return
  if (me.ai) await t.mark(seat)
  startTurn(g)
  s.setActive(seat)
  t.refresh()
  if (me.stuck > 0 && (await stuck(t, seat))) return
  const warped = me.ai ? await aiBefore(t, seat) : await humanBefore(t, seat)
  if (g.over || me.out) return
  const dice = warped ? 7 : await rollMove(t, seat)
  await land(t, dice, 0)
  t.show()
  if (!g.over && !me.out && me.ai) await propose(t, seat)
  h.wait('')
}

async function nextTurn(t: Table): Promise<void> {
  const {g, s, h} = t
  const before = inflation(g.round)
  const r = endTurn(g)
  t.refresh()
  if (g.over || !r.newRound) return
  const lines = [`第 ${g.round} 回`]
  const tasks: Promise<void>[] = [s.setClock(hourOf(g.round), t.calm ? 500 : 2200)]
  if (r.weatherChanged) {
    s.setWeather(g.weather)
    lines.push(WEATHER_SAY[g.weather])
  }
  if (r.seasonChanged) {
    s.setSeason(groupTiles(g.season))
    lines.push(`旺季到${GROUP_NAME[g.season]}，过路钱 ×1.5`)
  }
  const inf = inflation(g.round)
  if (inf > before) lines.push(`物价涨到 ×${inf}`)
  const left = CLOSE_ROUND - g.round + 1
  if (left === 5 || left === 1) lines.push(left === 1 ? '最后一回，打完就打烊' : '还有 5 回打烊')
  h.say(lines.join(' · '))
  await t.step(Promise.all(tasks))
}

// ───────── 芦笛岩 ─────────

/** 被困：出洞符、付钱或等一回合。返回 true 表示这回合就这样过了 */
async function stuck(t: Table, seat: number): Promise<boolean> {
  const {g, s, h, p} = t
  const me = g.seats[seat]
  const has = hasItem(g, seat, 'escape')
  const herb = me.role === 'doctor' && canSkill(g, seat, 'before')
  type Out = 'herb' | 'escape' | 'bail' | 'wait'
  const pick = await t.ask<Out>(
    seat,
    'jail',
    () => {
      h.say(me.stuck > 1 ? `困在芦笛岩里，还要停 ${me.stuck} 回合` : '困在芦笛岩里')
      return p.choose<Out>([
        ...(me.role === 'doctor' ? [{label: '抓药出洞', value: 'herb' as const, off: !herb, main: herb}] : []),
        {label: '出洞符', value: 'escape', off: !has, main: has && !herb},
        {label: `付 ${BAIL} 出洞`, value: 'bail', off: me.cash < BAIL, main: !has && !herb},
        {label: '等一回合', value: 'wait'},
      ])
    },
    () => (herb ? 'herb' : has ? 'escape' : me.cash >= BAIL + 200 ? 'bail' : 'wait'),
  )
  if (pick === 'herb' && herb) {
    h.say(`${me.name} · ${ROLES.doctor.skill.name}`)
    const r = skillHerb(g)
    await t.step(s.skill(seat, 'doctor'))
    for (const b of r.beats) await beat(t, seat, b)
    t.refresh()
    return false
  }
  if (pick === 'escape' && has) {
    await playCard(t, seat, 'escape')
    h.say(`${me.name}亮出出洞符，钻出芦笛岩`)
    return false
  }
  if (pick === 'bail' && bail(g)) {
    h.say(`${me.name}付 ${BAIL} 出洞`)
    await t.step(s.coins(seat, -1, BAIL))
    t.show()
    return false
  }
  me.stuck--
  h.say(`${me.name}还在芦笛岩里转悠`)
  await t.sleep(me.ai ? 900 : 1200)
  return true
}

// ───────── 掷骰前 ─────────

/** 真人的掷骰前：行动栏转一圈，直到点掷骰。穿洞不掷骰，返回 true。中途被托管就交给 AI */
async function humanBefore(t: Table, seat: number): Promise<boolean> {
  const {g, s, h, p} = t
  const me = g.seats[seat]
  const role = ROLES[me.role]
  for (;;) {
    if (g.over || me.out) return false
    const pick = await t.ask<MenuPick | 'ai'>(
      seat,
      'menu',
      () => {
        const tips = [g.fx.freeRent ? '免单金牌在手' : '', g.fx.halfRent ? '半价帖在手' : ''].filter(Boolean)
        h.say(tips.length ? `到你了 · ${tips.join(' · ')}` : '到你了')
        // 前方几格各要掏多少、能买什么，掷之前心里有数
        h.cheer.ahead(aheadOf(g, seat))
        s.peek(true)
        return p.menu({
          main: g.fx.triple ? '掷两颗' : g.fx.fixed ? `掷骰 · 定 ${g.fx.fixed}` : '掷骰',
          dice: g.fx.triple ? 2 : 1,
          fixed: g.fx.fixed,
          manage: g.owners.some(o => o?.owner === seat),
          trade: g.owners.some(o => !!o && !g.seats[o.owner].out),
          hand: me.items.length,
          skill: {name: role.skill.name, ready: skillBlock(g, seat) === null, note: skillBlock(g, seat) ?? undefined},
        })
      },
      () => 'ai',
    )
    // 掷骰的话镜头等开走再收回（不来回甩），别的选择当场收
    if (pick !== 'roll') {
      s.peek(false)
      h.cheer.clearAhead()
    }
    if (pick === 'ai') return aiBefore(t, seat)
    if (pick === 'roll') return false
    if (pick === 'manage') await manage(t, seat)
    else if (pick === 'trade') await trade(t, seat)
    else if (pick === 'hand') await hand(t, seat)
    else if (pick === 'skill' && (await skillSheet(t, seat))) return true
    t.refresh()
  }
}

/** AI 的掷骰前：赎地盖楼、打手牌、放绝技 */
async function aiBefore(t: Table, seat: number): Promise<boolean> {
  const {g, s, h} = t
  const me = g.seats[seat]
  h.wait(`${me.name}盘算中`)
  const plan = aiManage(g, seat)
  for (const tile of plan.redeem)
    if (redeem(g, seat, tile)) {
      h.say(`${me.name}赎回${TILES[tile].name}`)
      t.show()
      await t.step(s.mortgage(tile, false))
    }
  for (const tile of plan.build)
    if (build(g, tile)) {
      const lv = g.owners[tile]?.level ?? 1
      h.say(`${me.name}在${TILES[tile].name}盖起${LEVEL_NAME[lv]}`)
      t.show()
      await t.step(s.build(tile, seat, lv))
    }
  const it = aiItem(g, seat)
  if (it) await playCard(t, seat, it.item, it.arg)
  if (g.over) return false
  const k = aiSkill(g, seat, 'before')
  return k.use ? useSkill(t, seat, k.arg) : false
}

async function hand(t: Table, seat: number): Promise<void> {
  const {g, s, p} = t
  const me = g.seats[seat]
  const r = await t.ask(
    seat,
    'hand',
    async () => {
      const cards: HandCard[] = me.items.map(item => ({
        item,
        name: ITEM_NAME[item],
        tip: ITEM_TIP[item],
        can: canPlay(g, seat, item),
        target: ITEM_TARGET[item],
      }))
      const lands: RivalLand[] = g.owners.flatMap((o, i) =>
        o && o.owner !== seat && !g.seats[o.owner].out && TILES[i].kind === 'land' && o.level >= 2
          ? [{tile: i, name: TILES[i].name, owner: o.owner, level: LEVEL_NAME[o.level]}]
          : [],
      )
      const r = await p.hand(cards, lands, tile => s.look(tile))
      s.look(null)
      return r
    },
    () => null,
  )
  const item = r ? me.items[r.index] : undefined
  if (item && canPlay(g, seat, item)) await playCard(t, seat, item, r?.arg)
}

async function playCard(t: Table, seat: number, item: Item, arg?: number): Promise<void> {
  const beats = playItem(t.g, seat, item, arg)
  for (const b of beats) await beat(t, seat, b)
  t.refresh()
}

/** 绝技弹层：掷骰前用的直接施展；撑一篙、对山歌到时候再问 */
async function skillSheet(t: Table, seat: number): Promise<boolean> {
  const {g} = t
  const r = await t.ask(
    seat,
    'skill',
    () => skillPanel(t, seat),
    () => null,
  )
  return r && skillBlock(g, seat) === null ? useSkill(t, seat, r.arg) : false
}

async function skillPanel(t: Table, seat: number): Promise<{arg?: number} | null> {
  const {g, s, p} = t
  const me = g.seats[seat]
  const role = ROLES[me.role]
  const now = role.skill.when === 'before'
  const block = skillBlock(g, seat)
  const v: SkillView = {
    role: `${role.name} · ${role.gear}`,
    passives: role.passives,
    skill: role.skill,
    ready: block === null,
    note: block ?? undefined,
    later: now ? undefined : role.skill.when === 'afterRoll' ? '掷完骰会问你' : '要付过路钱时会问你',
  }
  if (block === null && now) {
    if (me.role === 'keeper') v.seats = keeperTargets(g, seat)
    else if (me.role === 'ball') v.seats = ballTargets(g, seat)
    else if (me.role === 'cormorant') v.seats = cormorantTargets(g, seat)
    else if (me.role === 'carpenter')
      v.lands = beamTargets(g, seat).map(tile => ({
        tile,
        name: TILES[tile].name,
        note: `盖${LEVEL_NAME[(g.owners[tile]?.level ?? 0) + 1]} · ${num(beamCost(g, tile))}`,
      }))
    else if (me.role === 'cave') {
      const tile = nearestCave(g, seat)
      v.cave = {tile, name: TILES[tile].name, note: caveNote(t, seat, tile)}
    } else if (me.role === 'oracle') {
      const view = oracleView(g)
      v.decks = (['chance', 'venture'] as const).map(d => ({
        name: DECK_NAME[d],
        cards: view[d].map(i => ({title: CARDS[i].title, text: CARDS[i].text})),
      }))
    }
  }
  const r = await p.skill(v, tile => s.look(tile))
  s.look(null)
  return r
}

/** 穿洞去的那个洞是什么情况 */
function caveNote(t: Table, seat: number, tile: number): string {
  const {g} = t
  const o = g.owners[tile],
    price = TILES[tile].price
  if (tile === LUDI) return '熟门熟路，不停'
  if (!price) return '景点'
  if (!o) return `无主 · ${num(price)}`
  return o.owner === seat ? '自家的' : `${g.seats[o.owner].name}的`
}

/** 掷骰前的绝技。穿洞返回 true（这回合不掷骰） */
async function useSkill(t: Table, seat: number, arg?: number): Promise<boolean> {
  const {g, s, h} = t
  const me = g.seats[seat]
  const role = me.role
  const who = (i: number) => g.seats[i].name
  let beats: Beat[] = []
  const cast = async (target?: number) => {
    h.say(`${me.name} · ${ROLES[role].skill.name}`)
    await t.step(s.skill(seat, role, target))
  }
  switch (role) {
    case 'mifen':
      await cast()
      beats = skillTreat(g)
      break
    case 'cave': {
      const tile = nearestCave(g, seat)
      await cast(tile)
      beats = skillCave(g).beats
      break
    }
    case 'keeper':
      if (arg === undefined) return false
      beats = skillKeeper(g, arg)
      if (!beats.length) return false
      await cast(arg)
      break
    case 'ball': {
      if (arg === undefined) return false
      const r = skillBall(g, arg)
      if (!r.mine) return false
      await cast(arg)
      await t.step(s.rollDice(seat, [r.mine]))
      await t.step(s.rollDice(arg, [r.theirs]))
      h.say(`${me.name} ${r.mine} 点 · ${who(arg)} ${r.theirs} 点`)
      await t.sleep(500)
      beats = r.beats
      break
    }
    case 'carpenter': {
      if (arg === undefined) return false
      const r = skillBeam(g, arg)
      if (!r.level) return false
      await cast(arg)
      for (const b of r.beats) await beat(t, seat, b)
      h.say(`${me.name}抬梁：${TILES[arg].name}盖起${LEVEL_NAME[r.level]}，只花 ${num(r.cost)}`)
      await t.step(s.build(arg, seat, r.level))
      t.refresh()
      return false
    }
    case 'doctor':
      await cast()
      beats = skillHerb(g).beats
      break
    case 'cormorant':
      if (arg === undefined) return false
      beats = skillCormorant(g, arg)
      if (!beats.length) return false
      await cast(arg)
      h.say(`${me.name}放鸬鹚，从${who(arg)}手里叼来一张牌`)
      break
    case 'oracle':
      if (arg === undefined) return false
      beats = skillOracle(g, arg < 3 ? 'chance' : 'venture', arg % 3)
      if (!beats.length) return false
      await cast()
      break
    default:
      return false
  }
  for (const b of beats) await beat(t, seat, b)
  t.refresh()
  return role === 'cave' && beats.length > 0
}

// ───────── 掷骰走格 ─────────

async function rollMove(t: Table, seat: number): Promise<number> {
  const {g, s, h, p} = t
  const me = g.seats[seat]
  if (me.ai) {
    h.wait(`${me.name}掷骰`)
    await t.sleep(t.calm ? 200 : 500)
  } else h.wait('')
  const dice = rollDice(g)
  await t.step(s.rollDice(seat, dice))
  h.wait('')
  const sum = dice.reduce((a, b) => a + b, 0)
  h.cheer.dice(seat, sum, !me.ai, dice)
  let steps = stepsOf(g, dice)
  h.say(`${me.name}掷出 ${dice.join(' + ')}${dice.length > 2 ? ` = ${sum}` : ''}`)
  // 竹筏艄公：撑一篙，多走或少走一步
  if (canSkill(g, seat, 'afterRoll') && (poleOk(g, seat, steps, -1) || poleOk(g, seat, steps, 1))) {
    const len = TILES.length
    const at = (d: number) => TILES[(me.pos + steps + d + len) % len].name
    const d = await t.ask(
      seat,
      'pole',
      () =>
        p.choose<number>([
          {label: '少一篙', hint: at(-1), value: -1, off: !poleOk(g, seat, steps, -1)},
          {label: '照走', hint: at(0), value: 0, main: true},
          {label: '多一篙', hint: at(1), value: 1, off: !poleOk(g, seat, steps, 1)},
        ]),
      () => {
        const k = aiSkill(g, seat, 'afterRoll', {dice: steps})
        return k.use ? (k.arg ?? 0) : 0
      },
    )
    if ((d === 1 || d === -1) && poleOk(g, seat, steps, d) && skillPole(g, d, steps)) {
      h.say(`${me.name}撑一篙，${d > 0 ? '多' : '少'}走一步`)
      await t.step(s.skill(seat, 'raft'))
      steps += d
    }
  }
  const adv = advance(g, steps)
  await t.step(s.move(seat, adv.path))
  h.cheer.land(me.pos)
  if (adv.passedStart) {
    h.say(`${me.name}路过十字街，领工资 ${adv.salary}`)
    h.cheer.money(seat, adv.salary, '工资')
    if (seat === t.me) h.cheer.edge('gain')
    await t.step(s.coins(-1, seat, adv.salary))
    t.show()
  }
  return sum
}

// ───────── 落地 ─────────

async function land(t: Table, dice: number, depth: number): Promise<void> {
  const {g, s} = t
  const seat = g.turn
  await t.step(s.arrive(seat, g.seats[seat].pos))
  for (const b of waterCatch(g)) await beat(t, seat, b)
  await resolve(t, landing(g, dice), dice, depth)
}

async function resolve(t: Table, l: Landing, dice: number, depth: number): Promise<void> {
  const {g, s, h, p} = t
  const seat = g.turn,
    me = g.seats[seat]
  switch (l.type) {
    case 'buy': {
      const name = TILES[l.tile].name
      const can = me.cash >= l.price
      const want =
        can &&
        (await t.ask(
          seat,
          'buy',
          () => h.offer(deedOf(g, l.tile, seat, 1), l.price, '买下', seat),
          () => aiWants(g, l),
        )) === true
      if (!want) {
        if (!can) h.say(`${me.name}买不起${name}`)
        await auction(t, l.tile)
        return
      }
      buy(g, l.tile)
      h.say(`${me.name}买下${name}`)
      h.cheer.money(seat, -l.price)
      await t.step(s.coins(seat, -1, l.price))
      // 牌子和格子变色一起出来（本机的地契卡这时正飞回胸像栏）
      h.cheer.claim(l.tile, seat, '买下')
      t.show()
      await t.step(s.build(l.tile, seat, g.owners[l.tile]?.level ?? 1))
      await lightUp(t)
      await t.sleep(me.ai ? 200 : 500)
      return
    }
    case 'upgrade': {
      if (me.cash < l.cost) return
      const want =
        (await t.ask(
          seat,
          'build',
          () => h.offer(deedOf(g, l.tile, seat, l.level), l.cost, `加盖${LEVEL_NAME[l.level]}`, seat),
          () => aiWants(g, l),
        )) === true
      if (!want || !build(g, l.tile)) return
      h.say(`${me.name}在${TILES[l.tile].name}盖起${LEVEL_NAME[l.level]}`)
      h.cheer.money(seat, -l.cost)
      await t.step(s.coins(seat, -1, l.cost))
      h.cheer.claim(l.tile, seat, `加盖${LEVEL_NAME[l.level]}`)
      t.show()
      await t.step(s.build(l.tile, seat, l.level))
      await t.sleep(me.ai ? 200 : 500)
      return
    }
    case 'rent':
      await rent(t, l)
      return
    case 'mortgaged':
      h.say(`${TILES[l.tile].name}押在钱庄，${g.seats[l.to].name}收不了过路钱`)
      await t.sleep(700)
      return
    case 'bonus':
      gain(g, seat, l.amount)
      h.say(`${TILES[l.tile].name}：${me.name}领 ${num(l.amount)}`)
      h.cheer.money(seat, l.amount)
      await t.step(s.coins(-1, seat, l.amount))
      t.show()
      return
    case 'none':
      if (l.tile === LUDI) h.say(`${me.name}逛芦笛岩`)
      return
    case 'card': {
      let c = l.card
      await t.step(s.card(seat, c))
      // 解签先生：改签再抽一张，两张挑一张用
      if (me.role === 'oracle') {
        const again = await t.ask(
          seat,
          'redraw',
          () =>
            p.choose<boolean>([
              {label: '改签', hint: '再抽一张，两张挑一张', value: true, main: true},
              {label: '就这张', value: false},
            ]),
          () => true,
        )
        const next = again === true ? redraw(g, c) : null
        if (next) {
          await t.step(s.card(seat, next))
          const first = c
          const keep = await t.ask(
            seat,
            'keep',
            () =>
              p.choose<boolean>([
                {label: `用「${next.title}」`, value: true, main: true},
                {label: `用「${first.title}」`, value: false},
              ]),
            () => cardScore(next) > cardScore(first),
          )
          if (keep === true) c = next
          h.say(`${me.name}改签，留下「${c.title}」`)
          if (keep !== true) await t.step(s.card(seat, c))
        }
      }
      h.say(`${c.title}：${c.text}`)
      await t.step(s.drama(seat, c.id))
      const r = applyCard(g, c)
      for (const b of r.beats) await beat(t, seat, b)
      t.refresh()
      if (r.reland && depth < 1 && !me.out) await land(t, dice, depth + 1)
      return
    }
  }
}

async function rent(t: Table, l: Extract<Landing, {type: 'rent'}>): Promise<void> {
  const {g, s, h, p} = t
  const seat = g.turn,
    me = g.seats[seat],
    owner = g.seats[l.to]
  if (l.amount <= 0) {
    h.say(`${me.name}亮出免单金牌，${owner.name}的过路钱免了`)
    await t.sleep(800)
    return
  }
  // 山歌阿妹：对山歌，掷到 6 免付
  if (canSkill(g, seat, 'rent')) {
    const sing = await t.ask(
      seat,
      'sing',
      () =>
        p.choose<boolean>([
          {label: '对山歌', hint: '掷到 6 免付', value: true, main: true},
          {label: `照付 ${num(l.amount)}`, value: false},
        ]),
      () => aiSkill(g, seat, 'rent', {rent: l.amount}).use,
    )
    if (sing === true) {
      h.say(`${me.name}跟${owner.name}对山歌`)
      await t.step(s.skill(seat, 'singer'))
      const r = skillSong(g)
      await t.step(s.rollDice(seat, [r.die]))
      if (r.won) {
        h.say(`${r.die} 点，唱赢了，${num(l.amount)} 过路钱免了`)
        await t.sleep(900)
        return
      }
      h.say(`${r.die} 点，唱输了，照付`)
      await t.sleep(600)
    }
  }
  const tags = l.tags.filter(x => !x.startsWith('涨价'))
  h.say(`${me.name}付${owner.name} ${num(l.amount)} 过路钱${tags.length ? `（${tags.join(' · ')}）` : ''}`)
  await debt(t, seat, l.amount, l.to)
  await paymentFx(t, seat, l.to, payRent(g, l.tile, l.amount))
}

/** 卡结算、手牌、绝技推出来的一拍 */
async function beat(t: Table, seat: number, b: Beat): Promise<void> {
  const {g, s, h} = t
  switch (b.t) {
    case 'coins':
      if (b.amount > 0) await t.step(s.coins(b.from, b.to, Math.max(5, b.amount)))
      break
    case 'houseCoins':
      await t.step(s.houseCoins(b.seat, b.toSeat, b.amount))
      break
    case 'move':
      await t.step(s.move(seat, b.path, b.back))
      break
    case 'fly':
      await t.step(s.fly(seat, b.path))
      break
    case 'warp':
      await t.step(s.warp(b.seat ?? seat, b.tile, b.by))
      break
    case 'demolish':
      h.say(`${g.seats[b.owner].name}在${TILES[b.tile].name}的楼矮了一层`)
      await t.step(s.demolish(b.tile, b.level))
      break
    case 'item':
      t.refresh()
      if (b.use && b.seat === g.turn) h.say(`${g.seats[b.seat].name}打出${ITEM_NAME[b.item]}`)
      await t.step(s.item(b.seat, b.item, b.use))
      break
    case 'weather':
      s.setWeather(b.weather)
      break
    case 'raise':
      await raiseFx(t, b.seat, b.acts)
      break
    case 'bankrupt':
      h.say(`${g.seats[b.seat].name}破产了${b.to >= 0 && b.given.length ? `，地归${g.seats[b.to].name}` : ''}`)
      await t.step(s.bankrupt(b.seat, b.tiles))
      if (b.to >= 0) await handOver(t, b.given, b.to)
      await lightUp(t)
      break
    case 'say':
      h.say(b.text)
      await t.sleep(900)
      break
  }
  t.show(b.cash)
}
