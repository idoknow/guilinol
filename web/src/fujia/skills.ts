/**
 * 富甲天下角色绝技结算：一圈（过一次十字街）限用一次，外加天气、被困、目标这些能不能用的条件。
 * 只改规则状态、返回画面要播的拍；怎么演在 flow.ts + scene/skills.ts。
 */
import {CARDS, DECK_NAME, HAND_MAX, type CardDeck} from './cards'
import {LUDI} from './contract'
import {CAVES, ROLES, type RoleId, type SkillWhen} from './roles'
import {Beats, alive, buildCost, giveItem, maxLevel, round5, sendToLudi, type Beat, type Game} from './rules'

/** 抓药没困住时摸牌要花的钱 */
export const HERB_COST = 20
/** 请嗦粉每位对手付多少 */
export const TREAT = 10
/** 对山歌掷到几点免付 */
export const SONG_WIN = 6
/** 穿洞最远钻几格 */
export const CAVE_REACH = 8
/** 关洞门够得着前后几格 */
export const KEEPER_REACH = 3
/** 抛绣球点数差每点赔多少 */
export const BALL_PER = 30

/** 两格在环上的距离（前后取近的） */
const ring = (g: Game, a: number, b: number) => {
  const len = g.tiles.length,
    d = Math.abs(a - b) % len
  return Math.min(d, len - d)
}

/** 关洞门能关谁：前后两格内、没破产、没被困的对手 */
export const keeperTargets = (g: Game, seat: number) =>
  alive(g).filter(
    i => i !== seat && g.seats[i].stuck === 0 && ring(g, g.seats[i].pos, g.seats[seat].pos) <= KEEPER_REACH,
  )

/** 抛绣球能点谁：没破产的对手 */
export const ballTargets = (g: Game, seat: number) => alive(g).filter(i => i !== seat)

/** 放鸬鹚能叼谁：手里有牌的对手 */
export const cormorantTargets = (g: Game, seat: number) =>
  alive(g).filter(i => i !== seat && g.seats[i].items.length > 0)

/** 抬梁的半价 */
export const beamCost = (g: Game, tile: number) => round5(buildCost(g, tile) / 2)

/** 抬梁能加盖哪块：自己的、没抵押、还能往上盖、付得起半价 */
export const beamTargets = (g: Game, seat: number) =>
  g.owners.flatMap((o, i) =>
    o &&
    o.owner === seat &&
    !o.mortgaged &&
    g.tiles[i].kind === 'land' &&
    o.level < maxLevel(g, i) &&
    g.seats[seat].cash >= beamCost(g, i)
      ? [i]
      : [],
  )

/** 穿洞去哪：前方最近的溶洞（不算脚下这格） */
export function nearestCave(g: Game, seat: number): number {
  const len = g.tiles.length,
    from = g.seats[seat].pos
  for (let i = 1; i <= CAVE_REACH; i++) {
    const k = (from + i) % len
    if ((CAVES as readonly string[]).includes(g.tiles[k].id)) return k
  }
  return -1
}

/** 求签看到的两副牌顶各三张（CARDS 下标） */
export const oracleView = (g: Game): Record<CardDeck, number[]> => ({
  chance: g.decks.chance.slice(0, 3),
  venture: g.decks.venture.slice(0, 3),
})

/** 绝技这一圈用过了：过了十字街才能再用（开局那一圈也能先用一次） */
export function skillSpent(g: Game, seat: number): boolean {
  const s = g.seats[seat]
  return !!s && s.usedLap === s.laps
}

/** 绝技现在为什么用不了；能用返回 null。不看时机，只看这一圈用没用过、天气、被困和有没有目标 */
export function skillBlock(g: Game, seat: number): string | null {
  const s = g.seats[seat]
  if (!s || s.out) return '已出局'
  if (skillSpent(g, seat)) return '这一圈用过了，过十字街再用'
  const role: RoleId = s.role
  if (role === 'cave' && g.weather === 'rain') return '下雨天洞里涨水'
  if (role === 'cormorant' && g.weather === 'mist') return '起雾了，鸬鹚找不着路'
  if (s.stuck > 0 && role !== 'doctor' && ROLES[role].skill.when !== 'rent') return '困在芦笛岩里'
  switch (role) {
    case 'keeper':
      return keeperTargets(g, seat).length ? null : `前后 ${KEEPER_REACH} 格内没有能关的对手`
    case 'carpenter':
      return beamTargets(g, seat).length ? null : '没有能加盖的地，或钱不够半价'
    case 'doctor':
      if (s.stuck > 0) return null
      if (s.items.length >= HAND_MAX) return '手牌满了'
      return s.cash < HERB_COST ? `不够 ${HERB_COST} 抓药` : null
    case 'cormorant':
      if (s.items.length >= HAND_MAX) return '手牌满了'
      return cormorantTargets(g, seat).length ? null : '对手手里都没牌'
    case 'cave':
      return nearestCave(g, seat) >= 0 ? null : '前面没有溶洞'
    case 'ball':
    case 'mifen':
      return alive(g).length > 1 ? null : '桌上没对手了'
    default:
      return null
  }
}

/** 当前时机能否发动角色绝技 */
export function canSkill(g: Game, seat: number, when: SkillWhen): boolean {
  const s = g.seats[seat]
  if (!s || ROLES[s.role].skill.when !== when) return false
  return skillBlock(g, seat) === null
}

/** 记下这一圈用过了 */
export function spendSkill(g: Game, seat: number): void {
  const s = g.seats[seat]
  if (s) s.usedLap = s.laps
}

const can = (g: Game, role: RoleId, when: SkillWhen = 'before') =>
  g.seats[g.turn]?.role === role && canSkill(g, g.turn, when)

/** 米粉阿姐：开张请嗦粉，每位对手付 TREAT */
export function skillTreat(g: Game): Beat[] {
  const seat = g.turn
  if (!can(g, 'mifen')) return []
  spendSkill(g, seat)
  const b = new Beats(g)
  for (const rival of alive(g)) if (rival !== seat) b.pay(rival, seat, TREAT)
  return b.list
}

/** 撑一篙撑得动吗：多撑或少撑一步之后要停在漓江水路格上，竹筏只往水里撑 */
export function poleOk(g: Game, seat: number, steps: number, d: number): boolean {
  if (Math.abs(d) !== 1 || steps + d < 1) return false
  return g.tiles[(g.seats[seat].pos + steps + d) % g.tiles.length].water === true
}

/** 竹筏艄公：撑一篙，d 为 ±1，steps 是掷出来要走的步数 */
export function skillPole(g: Game, d: number, steps: number): boolean {
  if (!can(g, 'raft', 'afterRoll') || !poleOk(g, g.turn, steps, d)) return false
  spendSkill(g, g.turn)
  return true
}

/** 溶洞向导：不掷骰钻到前方最近的溶洞；从地底下过，不领十字街的工资；落地由流程层处理 */
export function skillCave(g: Game): {beats: Beat[]; tile: number} {
  const seat = g.turn
  const tile = nearestCave(g, seat)
  if (!can(g, 'cave') || tile < 0) return {beats: [], tile: -1}
  const me = g.seats[seat]
  spendSkill(g, seat)
  me.pos = tile
  const b = new Beats(g)
  b.push({t: 'warp', tile, by: 'cave'})
  return {beats: b.list, tile}
}

/** 芦笛岩守洞人：把前后 KEEPER_REACH 格内一位对手关进芦笛岩 */
export function skillKeeper(g: Game, target: number): Beat[] {
  const seat = g.turn
  if (!can(g, 'keeper') || !keeperTargets(g, seat).includes(target)) return []
  spendSkill(g, seat)
  const b = new Beats(g)
  b.push({t: 'warp', tile: LUDI, by: 'cave', seat: target})
  const who = g.seats[target].name
  if (sendToLudi(g, target) === 'role') b.push({t: 'say', text: `${who}熟门熟路，转一圈就出来了`})
  else b.push({t: 'say', text: `${g.seats[seat].name}关上洞门，${who}停一回合`})
  return b.list
}

/** 壮家绣球手：和一位对手各掷一颗骰，点大收差数 × BALL_PER，点小不赔 */
export function skillBall(g: Game, target: number): {beats: Beat[]; mine: number; theirs: number} {
  const seat = g.turn
  if (!can(g, 'ball') || !ballTargets(g, seat).includes(target)) return {beats: [], mine: 0, theirs: 0}
  spendSkill(g, seat)
  const mine = 1 + Math.floor(g.rng() * 6),
    theirs = 1 + Math.floor(g.rng() * 6)
  const b = new Beats(g)
  if (mine > theirs) b.pay(target, seat, (mine - theirs) * BALL_PER)
  else b.push({t: 'say', text: mine === theirs ? '同点，绣球落了空' : '点小了，绣球被接走，不赔'})
  return {beats: b.list, mine, theirs}
}

/** 侗寨木匠：给自己一块地半价加盖一层 */
export function skillBeam(g: Game, tile: number): {beats: Beat[]; cost: number; level: number} {
  const seat = g.turn
  if (!can(g, 'carpenter') || !beamTargets(g, seat).includes(tile)) return {beats: [], cost: 0, level: 0}
  const o = g.owners[tile]
  if (!o) return {beats: [], cost: 0, level: 0}
  spendSkill(g, seat)
  const cost = beamCost(g, tile)
  g.seats[seat].cash -= cost
  o.level++
  const b = new Beats(g)
  b.push({t: 'coins', from: seat, to: -1, amount: cost})
  return {beats: b.list, cost, level: o.level}
}

/** 罗汉果郎中：困着就直接出洞；没困住花 HERB_COST 摸一张手牌 */
export function skillHerb(g: Game): {beats: Beat[]; freed: boolean} {
  const seat = g.turn,
    me = g.seats[seat]
  if (!can(g, 'doctor')) return {beats: [], freed: false}
  spendSkill(g, seat)
  const b = new Beats(g)
  if (me.stuck > 0) {
    me.stuck = 0
    b.push({t: 'say', text: `${me.name}抓了一副药，提神出洞`})
    return {beats: b.list, freed: true}
  }
  b.pay(seat, -1, HERB_COST)
  giveItem(g, seat, b)
  return {beats: b.list, freed: false}
}

/** 山歌阿妹：对山歌，掷一颗骰 5–6 免付过路钱 */
export function skillSong(g: Game): {die: number; won: boolean} {
  if (!can(g, 'singer', 'rent')) return {die: 0, won: false}
  spendSkill(g, g.turn)
  const die = 1 + Math.floor(g.rng() * 6)
  return {die, won: die >= SONG_WIN}
}

/** 鸬鹚渔翁：从一位对手手里随机叼走一张手牌 */
export function skillCormorant(g: Game, target: number): Beat[] {
  const seat = g.turn
  if (!can(g, 'cormorant') || !cormorantTargets(g, seat).includes(target)) return []
  spendSkill(g, seat)
  const from = g.seats[target].items
  const [item] = from.splice(Math.floor(g.rng() * from.length), 1)
  g.seats[seat].items.push(item)
  const b = new Beats(g)
  b.push({t: 'item', seat: target, item, use: true})
  b.push({t: 'item', seat, item, use: false})
  return b.list
}

/** 解签先生：把某副牌顶三张里的第 k 张换到最上面（换成哪张只有自己知道） */
export function skillOracle(g: Game, deck: CardDeck, k: number): Beat[] {
  const seat = g.turn,
    d = g.decks[deck]
  if (!can(g, 'oracle') || k < 0 || k > 2 || k >= d.length) return []
  spendSkill(g, seat)
  const [card] = d.splice(k, 1)
  d.unshift(card)
  g.signs[deck] = {card: CARDS[card].id, seat}
  const b = new Beats(g)
  b.push({t: 'say', text: `${g.seats[seat].name}求得一签，${DECK_NAME[deck]}牌堆顶换了一张`})
  return b.list
}

/** 掷骰前的绝技一步结算（AI 模拟用，不播画面）；穿洞时 warped 为 true，这回合不掷骰 */
export function applyBefore(g: Game, arg?: number): {used: boolean; warped: boolean} {
  const role = g.seats[g.turn].role
  const has = arg !== undefined
  const a = arg ?? -1
  const used = (() => {
    switch (role) {
      case 'mifen':
        return skillTreat(g).length > 0
      case 'cave':
        return skillCave(g).tile >= 0
      case 'keeper':
        return has && skillKeeper(g, a).length > 0
      case 'ball':
        return has && skillBall(g, a).mine > 0
      case 'carpenter':
        return has && skillBeam(g, a).level > 0
      case 'doctor':
        return skillHerb(g).beats.length > 0
      case 'cormorant':
        return has && skillCormorant(g, a).length > 0
      case 'oracle':
        return has && skillOracle(g, a < 3 ? 'chance' : 'venture', a % 3).length > 0
      default:
        return false
    }
  })()
  return {used, warped: used && role === 'cave'}
}
