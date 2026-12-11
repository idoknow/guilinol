/**
 * 酸嘢摊纯逻辑（docs/stall.md「酸嘢摊」）：果子、蘸粉、斤两、订单、做得好不好。不引 three.js，node 单测直接 import。
 *
 * 一单五步：夹果切块 → 撒粉 → 扣盖摇匀 → 上秤称 → 打包。按斤卖，¥12 一斤，三两 / 半斤 / 一斤三档；
 * 称得在 ±5% 内算「刚好」，质量满分，底座据此给小费；少称了按实称收钱，多称了算送的。
 */
import type {StallMenuItem, StallOrderCtx, StallOrderDraft, StallServe} from '../../contract'

export type FruitId = 'qingmang' | 'boluo' | 'mugua' | 'huanggua' | 'lizi'
export type SeasonId = 'chili' | 'plum' | 'salt'

export interface Fruit {
  id: FruitId
  name: string
  /** 果肉色、果皮色（0xRRGGBB）。 */
  flesh: number
  skin: number
  /** 夹出来一大块，切三刀后是几小块。 */
  pieces: number
  /** 夹一大块切完有多少克（一斤要夹三块左右）。 */
  grams: number
}

/** 坛子从左到右的顺序（键 1–5）。 */
export const FRUITS: readonly Fruit[] = [
  {id: 'qingmang', name: '青芒', flesh: 0xd9e86a, skin: 0x7cbf3a, pieces: 8, grams: 190},
  {id: 'boluo', name: '菠萝', flesh: 0xf7cf3c, skin: 0xc68a2a, pieces: 8, grams: 210},
  {id: 'mugua', name: '木瓜', flesh: 0xf28a3a, skin: 0x8fb840, pieces: 8, grams: 200},
  {id: 'huanggua', name: '黄瓜', flesh: 0xd6eaa0, skin: 0x3f8f2e, pieces: 8, grams: 170},
  {id: 'lizi', name: '李子', flesh: 0xe9c24c, skin: 0x9c2340, pieces: 6, grams: 180},
]
export const FRUIT_BY_ID: Readonly<Record<FruitId, Fruit>> = Object.fromEntries(FRUITS.map(f => [f.id, f])) as Record<
  FruitId,
  Fruit
>

/** 蘸粉瓶从左到右（键 Z X C）。 */
export const SEASONS: readonly {id: SeasonId; name: string; color: number}[] = [
  {id: 'chili', name: '辣椒粉', color: 0xc8321e},
  {id: 'plum', name: '酸梅粉', color: 0x7a3a3c},
  {id: 'salt', name: '盐', color: 0xf2efe6},
]

/** 一斤多少钱（元）。 */
export const PRICE_PER_JIN = 12
/** 三档斤两（克）。 */
export const WEIGHTS = [
  {grams: 150, name: '三两'},
  {grams: 250, name: '半斤'},
  {grams: 500, name: '一斤'},
] as const
/** 称得在这个比例内算「刚好」。 */
export const EXACT = 0.05
/** 摇几下算拌匀。 */
export const SHAKES = 6
/** 一只果切几刀。 */
export const CHOPS = 3

export const MENU: readonly StallMenuItem[] = FRUITS.map(f => ({
  id: f.id,
  name: f.name,
  price: PRICE_PER_JIN,
  unit: '斤',
}))

export interface SuanyeSpec {
  /** 要哪几样果（1–2 样，按坛子顺序）。 */
  fruits: FruitId[]
  /** 要哪几种粉（至少一种）。 */
  season: SeasonId[]
  /** 要多少克。 */
  grams: number
}

/** 做出来的这一袋。 */
export interface SuanyeMade {
  fruits: readonly FruitId[]
  season: readonly SeasonId[]
  /** 摇匀程度 0–1。 */
  shake: number
  /** 秤上实称（克）。 */
  grams: number
}

export const priceOf = (grams: number) => Math.max(1, Math.round((PRICE_PER_JIN * grams) / 500))
export const weightName = (grams: number) => WEIGHTS.find(w => w.grams === grams)?.name ?? `${grams}克`

/** 粉的说法：顾客嘴里怎么讲。 */
export function seasonWords(s: readonly SeasonId[]): string {
  const has = (id: SeasonId) => s.includes(id)
  if (has('chili') && has('plum') && has('salt')) return '三样粉都要'
  if (has('chili') && has('plum')) return '辣加酸梅'
  if (has('chili') && has('salt')) return '辣椒盐'
  if (has('plum') && has('salt')) return '酸梅加盐'
  if (has('chili')) return '加辣'
  if (has('plum')) return '酸梅粉'
  return '只放盐'
}

export const labelOf = (spec: SuanyeSpec) =>
  `${spec.fruits.map(f => FRUIT_BY_ID[f].name).join('')}，${seasonWords(spec.season)}，${weightName(spec.grams)}`

const pick = <T>(rng: () => number, list: readonly T[]): T =>
  list[Math.min(list.length - 1, Math.floor(rng() * list.length))]

/** 粉的口味分布：辣椒盐最常见，其次加辣、酸梅。 */
const SEASON_MIX: readonly [readonly SeasonId[], number][] = [
  [['chili', 'salt'], 0.3],
  [['chili'], 0.2],
  [['plum'], 0.16],
  [['chili', 'plum'], 0.14],
  [['plum', 'salt'], 0.08],
  [['salt'], 0.07],
  [['chili', 'plum', 'salt'], 0.05],
]

/** 生成一单：1–2 样果（四分之一的人要拼两样）、一种口味组合、三档斤两（口碑高的人更敢要一斤）。 */
export function makeOrder(ctx: StallOrderCtx): StallOrderDraft<SuanyeSpec> {
  const {rng} = ctx
  const first = pick(rng, FRUITS).id
  const fruits: FruitId[] = [first]
  if (rng() < 0.25) {
    const second = pick(
      rng,
      FRUITS.filter(f => f.id !== first),
    ).id
    fruits.push(second)
    fruits.sort((a, b) => FRUITS.findIndex(f => f.id === a) - FRUITS.findIndex(f => f.id === b))
  }
  let r = rng()
  let season: readonly SeasonId[] = SEASON_MIX[0][0]
  for (const [s, w] of SEASON_MIX) {
    if (r < w) {
      season = s
      break
    }
    r -= w
  }
  const rep = Math.min(1, Math.max(0, Number.isFinite(ctx.rep) ? ctx.rep : 0.5))
  const big = 0.12 + rep * 0.14
  const w = rng()
  const grams = w < big ? 500 : w < big + 0.44 ? 250 : 150
  const spec: SuanyeSpec = {fruits, season: [...season], grams}
  return {
    price: priceOf(grams),
    label: labelOf(spec),
    makeSeconds: 9 + 4 * fruits.length + 1.5 * season.length + (grams >= 500 ? 3 : 1.5),
    spec,
  }
}

export interface SuanyeScore extends StallServe {
  /** 称得在 ±5% 内。 */
  exact: boolean
}

/** 打分：果子、粉、摇匀、斤两。少称了按实称收钱（至少 ¥1），多称了照单价收（算送的）。 */
export function scoreServe(spec: SuanyeSpec, made: SuanyeMade): SuanyeScore {
  const want = new Set(spec.fruits)
  const got = new Set(made.fruits)
  const missFruit = [...want].filter(f => !got.has(f)).length
  const extraFruit = [...got].filter(f => !want.has(f)).length
  const wantS = new Set(spec.season)
  const gotS = new Set(made.season)
  const missS = [...wantS].filter(s => !gotS.has(s)).length
  const extraS = [...gotS].filter(s => !wantS.has(s)).length
  const shake = Math.min(1, Math.max(0, Number.isFinite(made.shake) ? made.shake : 0))
  const grams = Math.max(0, Number.isFinite(made.grams) ? made.grams : 0)
  const e = (grams - spec.grams) / spec.grams
  const exact = Math.abs(e) <= EXACT
  const weight = exact ? 1 : Math.abs(e) <= 0.12 ? 0.85 : Math.abs(e) <= 0.25 ? 0.65 : e < 0 ? 0.35 : 0.45
  const quality = Math.min(
    1,
    Math.max(0, weight - 0.35 * missFruit - 0.2 * extraFruit - 0.2 * missS - 0.12 * extraS - 0.25 * (1 - shake)),
  )
  const price = priceOf(spec.grams)
  const charge = e < -EXACT ? Math.max(1, Math.min(price, priceOf(grams))) : price
  let remark: string
  if (missFruit) remark = '我要的不是这个啊'
  else if (missS || extraS) remark = '味道不太对'
  else if (shake < 1) remark = '粉都没拌匀'
  else if (exact) remark = '刚刚好，老板手准'
  else if (e > 0) remark = '给得好足，下次还来'
  else remark = '怎么少了点'
  return {quality, charge, remark, exact}
}

/**
 * 倒进袋里的速度（克/秒）。`held` 按住了几秒：刚按下 25 克/秒，按满 1.5 s 到 150 克/秒，点一下只下去几克，方便补秤。
 * `left` 离要的斤两还差几克：差 80 克以内盒子自己端稳、越倒越慢（24 + 1.6 × 差），到了以后只剩 24 克/秒，
 * 手跟得上秤上的数字。
 */
export const pourRate = (held: number, left = Number.POSITIVE_INFINITY) => {
  const k = Math.min(1, Math.max(0, held) / 1.5)
  return Math.min(25 + 125 * k * k * (3 - 2 * k), 24 + 1.6 * Math.max(0, left))
}
/** 松手后盒子在秤上停这么久（秒），这段时间再按就接着倒，不用重新端。 */
export const POUR_LINGER_S = 0.7
/** 松手后盒沿上还会滑下去一点：按松手那一刻的速度再倒这么多秒。 */
export const POUR_TAIL_S = 0.06
/** 这个斤两大概要夹几块。 */
export const grabsFor = (grams: number) => Math.max(1, Math.ceil(grams / 195))
