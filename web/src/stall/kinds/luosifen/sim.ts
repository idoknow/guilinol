import type {StallMenuItem, StallOrderCtx, StallOrderDraft} from '../../contract'
import {TOPPINGS, TOPPING_NAME, type ToppingId} from './layout'

/**
 * 螺蛳粉摊的纯逻辑（不碰 three、DOM，node 单测直接跑）：点单、煮粉熟度、一碗打分。
 *
 * 一碗的做法：抓一把粉进漏勺 → 烫约 6.5 s（5.5–8 s 刚好，再久就烂）→ 倒进碗 → 舀汤到八九分满 →
 * 按单加料（一点一勺：正常 1 勺、「多」2 勺、「不要」0 勺）→ 按住辣油罐按辣度淋 → 出餐。
 */

export interface BowlContents {
  /** 0 没粉，>0 有粉；数值是熟度 0 生 … 1 刚好 … 2 烂。 */
  noodles: number
  /** 汤量 0..1.2（>1 溢出边沿）。 */
  soup: number
  /** 每样料几勺。 */
  toppings: Partial<Record<ToppingId, number>>
  /** 辣油勺数 0..4（按住罐子连续计）。 */
  chili: number
}

export function emptyBowl(): BowlContents {
  return {noodles: 0, soup: 0, toppings: {}, chili: 0}
}

/** 辣度档：0 不辣 … 3 特辣，对应辣油勺数。 */
export type Spice = 0 | 1 | 2 | 3
export const SPICE_NAME = ['不辣', '微辣', '中辣', '特辣'] as const

export interface LsfSpec {
  spice: Spice
  /** 每样料要几勺：0 不要、1 正常、2 多。 */
  want: Record<ToppingId, 0 | 1 | 2>
}

/** 一碗基础价（元）与加料价（「多」那一勺收的钱）。 */
export const BASE_PRICE = 13
export const EXTRA_PRICE: Record<ToppingId, number> = {suansun: 0, fuzhu: 2, huasheng: 1, muer: 1, qingcai: 1, cong: 0}

export const MENU: readonly StallMenuItem[] = [
  {id: 'luosifen', name: '螺蛳粉', price: BASE_PRICE, unit: '碗', note: '酸笋腐竹花生木耳青菜'},
  {id: 'fuzhu', name: '加腐竹', price: EXTRA_PRICE.fuzhu, unit: '份'},
  {id: 'liao', name: '加花生/木耳/青菜', price: 1, unit: '份'},
]

// ───────────────────────── 煮粉 ─────────────────────────

/** 熟度 1（刚好）要烫几秒。 */
export const COOK_IDEAL = 9
/** 熟度「刚好」区间：约 7–13.5 秒都算好，下着粉还能去舀汤、放料，回头再起锅也来得及。 */
export const COOK_OK: readonly [number, number] = [0.8, 1.6]

/** 烫了 t 秒的熟度。超过 1 之后烂得更快一点（米粉泡久了会糊）。 */
export function noodleDoneness(t: number): number {
  const d = Math.max(0, t) / COOK_IDEAL
  return d <= 1 ? d : 1 + (d - 1) * 1.2
}

export type CookState = 'raw' | 'ok' | 'soft'
export function cookState(d: number): CookState {
  return d < COOK_OK[0] ? 'raw' : d > COOK_OK[1] ? 'soft' : 'ok'
}

// ───────────────────────── 点单 ─────────────────────────

/** 一张单的「要求」最多挑两条说出来，其余按正常做。 */
export function makeOrder(ctx: StallOrderCtx): StallOrderDraft<LsfSpec> {
  const r = ctx.rng
  // 夜里、下雨更多人要辣；口碑高的熟客更敢点「多」
  const hot = (ctx.hour >= 20 || ctx.hour < 3 ? 0.15 : 0) + (ctx.rain ? 0.1 : 0)
  const x = r()
  const spice: Spice = x < 0.12 - hot * 0.5 ? 0 : x < 0.45 - hot ? 1 : x < 0.85 - hot * 0.5 ? 2 : 3
  const want = Object.fromEntries(TOPPINGS.map(t => [t, 1])) as Record<ToppingId, 0 | 1 | 2>
  const asks: string[] = []
  const n = r() < 0.25 ? 0 : r() < 0.7 ? 1 : 2
  const pool = [...TOPPINGS]
  for (let i = 0; i < n && pool.length; i++) {
    const t = pool.splice(Math.floor(r() * pool.length), 1)[0]
    // 葱、木耳多半是「不要」，酸笋腐竹多半是「多」
    const dislike = t === 'cong' || t === 'muer' ? 0.7 : t === 'suansun' || t === 'fuzhu' ? 0.12 : 0.35
    if (r() < dislike) {
      want[t] = 0
      asks.push(`不要${TOPPING_NAME[t]}`)
    } else {
      want[t] = 2
      asks.push(EXTRA_PRICE[t] > 0 || r() < 0.5 ? `加${TOPPING_NAME[t]}` : `多${TOPPING_NAME[t]}`)
    }
  }
  if (ctx.rep > 0.6 && want.fuzhu === 1 && r() < (ctx.rep - 0.6) * 1.5) {
    want.fuzhu = 2
    asks.push('加腐竹')
  }
  const spec: LsfSpec = {spice, want}
  return {price: priceOf(spec), label: labelOf(spec, asks), makeSeconds: 26 + asks.length * 2, spec}
}

export function priceOf(spec: LsfSpec): number {
  let p = BASE_PRICE
  for (const t of TOPPINGS) if (spec.want[t] === 2) p += EXTRA_PRICE[t]
  return p
}

/** 顾客的话（≤16 字）：辣度 + 要求。 */
export function labelOf(spec: LsfSpec, asks: readonly string[]): string {
  let s = SPICE_NAME[spec.spice]
  for (const a of asks) {
    if (`${s}，${a}`.length > 16) break
    s += `，${a}`
  }
  return s
}

// ───────────────────────── 打分 ─────────────────────────

export type Miss =
  | 'no_noodle'
  | 'raw'
  | 'soft'
  | 'thin'
  | 'spill'
  | `no_${ToppingId}`
  | `more_${ToppingId}`
  | `less_${ToppingId}`
  | 'too_hot'
  | 'too_mild'

export interface Score {
  quality: number
  parts: {noodle: number; soup: number; toppings: number; chili: number}
  misses: Miss[]
}

const W = {noodle: 0.25, soup: 0.15, toppings: 0.35, chili: 0.25}

export function scoreBowl(spec: LsfSpec, bowl: BowlContents): Score {
  const misses: Miss[] = []
  if (bowl.noodles <= 0) return {quality: 0, parts: {noodle: 0, soup: 0, toppings: 0, chili: 0}, misses: ['no_noodle']}
  const d = bowl.noodles
  let noodle = 1
  if (d < COOK_OK[0]) {
    noodle = clamp01(1 - (COOK_OK[0] - d) * 2.5)
    misses.push('raw')
  } else if (d > COOK_OK[1]) {
    noodle = clamp01(1 - (d - COOK_OK[1]) * 1.6)
    misses.push('soft')
  }
  let soup = 1
  if (bowl.soup < 0.78) {
    soup = clamp01(1 - (0.78 - bowl.soup) * 2.5)
    misses.push('thin')
  } else if (bowl.soup > 1.05) {
    soup = clamp01(1 - (bowl.soup - 1.05) * 5)
    misses.push('spill')
  }
  let pen = 0
  for (const t of TOPPINGS) {
    const w = spec.want[t],
      g = Math.round(bowl.toppings[t] ?? 0)
    if (g === w) continue
    if (w === 0) {
      pen += 0.45 * g
      misses.push(`no_${t}`)
    } else if (g < w) {
      pen += 0.22 * (w - g) * (w === 2 ? 1.4 : 1)
      misses.push(`more_${t}`)
    } else {
      pen += 0.12 * (g - w)
      misses.push(`less_${t}`)
    }
  }
  const toppings = clamp01(1 - pen)
  const dc = bowl.chili - spec.spice
  const chili = clamp01(1 - Math.max(0, Math.abs(dc) - 0.3) * 0.5)
  if (dc > 0.8) misses.push('too_hot')
  else if (dc < -0.8) misses.push('too_mild')
  const quality = W.noodle * noodle + W.soup * soup + W.toppings * toppings + W.chili * chili
  // 顾客最在意的排前面：说了不要的放了 > 粉没熟/烂 > 辣度 > 其余
  const rank = (m: Miss) =>
    m.startsWith('no_') ? 0 : m === 'raw' || m === 'soft' ? 1 : m === 'too_hot' || m === 'too_mild' ? 2 : 3
  misses.sort((a, b) => rank(a) - rank(b))
  return {
    quality: round2(quality),
    parts: {noodle: round2(noodle), soup: round2(soup), toppings: round2(toppings), chili: round2(chili)},
    misses,
  }
}

/** 顾客接过碗的一句话。 */
export function remarkOf(score: Score): string {
  const m = score.misses[0]
  if (score.quality >= 0.92) return '就是这个味！'
  if (!m) return score.quality >= 0.75 ? '还行，下次再来' : '一般般'
  if (m === 'no_noodle') return '粉呢？'
  if (m.startsWith('no_')) return `说了不要${TOPPING_NAME[m.slice(3) as ToppingId]}的`
  if (m === 'raw') return '粉还夹生'
  if (m === 'soft') return '粉煮糊了'
  if (m === 'too_hot') return '辣死了！'
  if (m === 'too_mild') return '不够辣啊'
  if (m === 'thin') return '汤给少了'
  if (m === 'spill') return '汤都洒出来了'
  if (m.startsWith('more_')) return `${TOPPING_NAME[m.slice(5) as ToppingId]}给少了`
  return '料给多了，谢啦'
}

function clamp01(x: number): number {
  return Math.min(1, Math.max(0, x))
}
function round2(x: number): number {
  return Math.round(x * 100) / 100
}
