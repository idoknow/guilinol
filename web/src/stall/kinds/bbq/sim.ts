import type {StallMenuItem, StallOrderCtx, StallOrderDraft} from '../../contract'
import {BBQ, ITEM, ITEMS, type ItemId} from './layout'

/**
 * 烧烤摊的纯逻辑（不碰 three、DOM，node 单测直接跑）：炭火、两面火候、点单、一盘打分。
 *
 * 串搭在炭槽上只烤朝下那一面；点一下翻面。炭火自然回落，扇一扇升温；槽中间比两头旺。
 * 刷油让那一面烤得快一点、亮一点，滴到炭上窜一下火；孜然、辣椒面按单撒。
 */

// ───────────────────────── 火候 ─────────────────────────

/**
 * 一面的熟度档：生 / 欠一点 / 刚好 / 过一点 / 焦。熟度 1 = 烤了一个 cookSeconds。
 * 「刚好」放得宽（0.85–1.6），过了还有一大段「过一点」才焦：一面刚好的窗口约 0.75 个 cookSeconds，
 * 羊肉串约 7.5 秒，同时看三四串也来得及翻。
 */
export const DONE = {raw: 0.6, ok0: 0.85, ok1: 1.6, burnt: 2.4} as const
export type SideState = 'raw' | 'under' | 'ok' | 'over' | 'burnt'
export function sideState(d: number): SideState {
  return d < DONE.raw ? 'raw' : d < DONE.ok0 ? 'under' : d <= DONE.ok1 ? 'ok' : d <= DONE.burnt ? 'over' : 'burnt'
}

/** 熟度换成串的着色进度（0 生 → 1 刚好 → 2 焦）：刚好区间里颜色不动，过了才慢慢发黑，到焦档已经很黑。 */
export function cookLook(d: number): number {
  if (d <= 1) return Math.max(0, d)
  if (d <= DONE.ok1) return 1
  if (d <= DONE.burnt) return 1 + ((d - DONE.ok1) / (DONE.burnt - DONE.ok1)) * 0.75
  return Math.min(2, 1.75 + (d - DONE.burnt) * 0.5)
}

/** 一面的得分 0..1：刚好区间满分，往两边掉，焦了几乎没分。 */
export function sideScore(d: number): number {
  if (d < DONE.ok0)
    return d < DONE.raw ? Math.max(0, (d / DONE.raw) * 0.35) : 0.35 + ((d - DONE.raw) / (DONE.ok0 - DONE.raw)) * 0.5
  if (d <= DONE.ok1) return 1
  if (d <= DONE.burnt) return 1 - ((d - DONE.ok1) / (DONE.burnt - DONE.ok1)) * 0.5
  return Math.max(0, 0.5 - (d - DONE.burnt) * 1.2)
}

/** 炭火：自然回落到 1（偏冷时慢慢回温），扇一下升温，最高 1.5。 */
export const HEAT = {rest: 1, min: 0.45, max: 1.5, decay: 0.05, fanGain: 0.9} as const

/** 推进炭火 dt 秒；fan 是这段时间扇的力度 0..1。 */
export function stepHeat(heat: number, fan: number, dt: number): number {
  let h = heat + fan * HEAT.fanGain * dt
  h += (HEAT.rest - h) * Math.min(1, HEAT.decay * dt * (h > HEAT.rest ? 1 : 0.6))
  return Math.min(HEAT.max, Math.max(HEAT.min, h))
}

/** 炭槽第 i 个串位的火力系数：中间 1.12，两头 0.8（真炭槽就是中间旺）。 */
export function slotHeat(i: number): number {
  const u = (i / (BBQ.slots - 1)) * 2 - 1
  return 1.12 - 0.32 * u * u
}

export interface GrillSkewer {
  id: ItemId
  /** 两面熟度：0 是朝下那面。 */
  sides: [number, number]
  /** 哪一面朝下（0 / 1）。 */
  down: 0 | 1
  /** 刷过油的面。 */
  oiled: [boolean, boolean]
  /** 撒的孜然、辣椒面（下数，一下 = 一抖）。 */
  cumin: number
  chili: number
}

export function freshSkewer(id: ItemId): GrillSkewer {
  return {id, sides: [0, 0], down: 0, oiled: [false, false], cumin: 0, chili: 0}
}

/** 烤 dt 秒：只有朝下那面在熟；朝上那面靠余热走一点点。刷过油的面快 12%。 */
export function cookSkewer(s: GrillSkewer, heat: number, slot: number, dt: number): void {
  const rate = (heat * slotHeat(slot)) / ITEM[s.id].cookSeconds
  const d = s.down
  s.sides[d] += rate * dt * (s.oiled[d] ? 1.12 : 1)
  s.sides[1 - d] += rate * dt * 0.06
}

export function flip(s: GrillSkewer): void {
  s.down = s.down === 0 ? 1 : 0
}

/** 整串的火候：两面取差的那面为主。 */
export function skewerScore(s: GrillSkewer): number {
  const a = sideScore(s.sides[0]),
    b = sideScore(s.sides[1])
  return Math.min(a, b) * 0.7 + ((a + b) / 2) * 0.3
}

/** 整串的状态（给顾客和提示用）：任一面焦算焦，任一面生算生。 */
export function skewerState(s: GrillSkewer): SideState {
  const a = sideState(s.sides[0]),
    b = sideState(s.sides[1])
  if (a === 'burnt' || b === 'burnt') return 'burnt'
  if (a === 'raw' || b === 'raw') return 'raw'
  if (a === 'under' || b === 'under') return 'under'
  if (a === 'over' || b === 'over') return 'over'
  return 'ok'
}

// ───────────────────────── 点单 ─────────────────────────

export type Spice = 0 | 1 | 2 | 3
export const SPICE_NAME = ['不辣', '微辣', '中辣', '特辣'] as const

export interface BbqSpec {
  items: {id: ItemId; n: number}[]
  spice: Spice
  /** 要不要孜然。 */
  cumin: boolean
}

export const MENU: readonly StallMenuItem[] = ITEMS.map(id => ({
  id,
  name: ITEM[id].name,
  price: ITEM[id].price,
  unit: ITEM[id].unit,
}))

/** 一单 1–3 样、¥6 起；夜宵点得多，口碑高的点贵的（鸡翅、鱿鱼、茄子）。 */
export function makeOrder(ctx: StallOrderCtx): StallOrderDraft<BbqSpec> {
  const r = ctx.rng
  const late = ctx.hour >= 21 || ctx.hour < 3
  const kinds = r() < 0.3 ? 1 : r() < (late ? 0.55 : 0.75) ? 2 : 3
  const weight: Record<ItemId, number> = {
    yangrou: 5,
    jichi: 2.5,
    jiucai: 2,
    qiezi: 1,
    yumi: 1.2,
    xiangchang: 1.6,
    mantou: 1.4,
    youyu: 1,
  }
  for (const id of ['jichi', 'qiezi', 'youyu'] as const) weight[id] *= 0.7 + ctx.rep * 0.8
  const items: BbqSpec['items'] = []
  const pool: ItemId[] = [...ITEMS]
  for (let k = 0; k < kinds; k++) {
    let sum = 0
    for (const id of pool) sum += weight[id]
    let x = r() * sum
    let pick = pool[pool.length - 1]
    for (const id of pool) {
      x -= weight[id]
      if (x <= 0) {
        pick = id
        break
      }
    }
    pool.splice(pool.indexOf(pick), 1)
    // 羊肉串一点就是几串，其余一两串
    const many = pick === 'yangrou' ? 2 + Math.floor(r() * (late ? 4 : 3)) : 1 + (r() < (late ? 0.45 : 0.25) ? 1 : 0)
    items.push({id: pick, n: many})
  }
  const x = r()
  const spice: Spice = x < 0.15 ? 0 : x < 0.5 ? 1 : x < 0.85 ? 2 : 3
  const cumin = r() > 0.14
  const spec: BbqSpec = {items, spice, cumin}
  // 只点一两串便宜的（一串馒头片 ¥2）不像一单：补到 ¥6 起
  while (priceOf(spec) < 6) items[0].n++
  return {price: priceOf(spec), label: labelOf(spec), makeSeconds: makeSecondsOf(spec), spec}
}

export function priceOf(spec: BbqSpec): number {
  let p = 0
  for (const it of spec.items) p += ITEM[it.id].price * it.n
  return p
}

export function countOf(spec: BbqSpec): number {
  let n = 0
  for (const it of spec.items) n += it.n
  return n
}

/** 正常手速：最慢那样两面烤到刚好中间（每面约 1.2 个 cookSeconds）+ 每串上架、翻面、装盘各一两秒。 */
export function makeSecondsOf(spec: BbqSpec): number {
  let slow = 0
  for (const it of spec.items) slow = Math.max(slow, ITEM[it.id].cookSeconds * 2.4)
  return Math.round(slow + countOf(spec) * 2.5 + 4)
}

const SHORT: Record<ItemId, string> = {
  yangrou: '羊肉',
  jichi: '鸡翅',
  jiucai: '韭菜',
  qiezi: '茄子',
  yumi: '玉米',
  xiangchang: '香肠',
  mantou: '馒头',
  youyu: '鱿鱼',
}

/** 顾客的话（≤16 字）：「3羊肉2鸡翅，微辣，不要孜然」。 */
export function labelOf(spec: BbqSpec): string {
  let s = spec.items.map(it => `${it.n}${SHORT[it.id]}`).join('')
  for (const tail of [SPICE_NAME[spec.spice], spec.cumin ? '' : '不要孜然']) {
    if (!tail) continue
    if (`${s}，${tail}`.length > 16) break
    s += `，${tail}`
  }
  return s
}

// ───────────────────────── 打分 ─────────────────────────

export type Miss = 'missing' | 'extra' | 'raw' | 'burnt' | 'too_hot' | 'too_mild' | 'cumin' | 'no_cumin'

export interface PlateScore {
  quality: number
  /** 按单从盘里挑走的串（下标）。 */
  picked: number[]
  misses: Miss[]
}

/**
 * 按单从盘里挑串打分。每样挑火候最好的；少了按缺扣，口味按每串撒的料比单子的辣度、孜然。
 * 权重：串数 .3、火候 .45、口味 .25。
 */
export function scorePlate(spec: BbqSpec, plate: readonly GrillSkewer[]): PlateScore {
  const picked: number[] = []
  const misses: Miss[] = []
  let want = 0,
    got = 0,
    cook = 0,
    taste = 0
  for (const it of spec.items) {
    want += it.n
    const cands = plate
      .map((s, i) => ({s, i}))
      .filter(c => c.s.id === it.id && !picked.includes(c.i))
      .sort((a, b) => skewerScore(b.s) - skewerScore(a.s))
      .slice(0, it.n)
    for (const c of cands) {
      picked.push(c.i)
      got++
      cook += skewerScore(c.s)
      taste += tasteScore(spec, c.s)
    }
  }
  if (got < want) misses.push('missing')
  if (got === 0) return {quality: 0, picked, misses}
  const counts = got / want
  cook /= got
  taste /= got
  const chosen = picked.map(i => plate[i])
  if (chosen.some(s => skewerState(s) === 'burnt')) misses.push('burnt')
  if (chosen.some(s => skewerState(s) === 'raw')) misses.push('raw')
  const avgChili = chosen.reduce((a, s) => a + s.chili, 0) / got
  if (avgChili - spec.spice > 0.8) misses.push('too_hot')
  else if (spec.spice - avgChili > 0.8) misses.push('too_mild')
  if (!spec.cumin && chosen.some(s => s.cumin > 0)) misses.push('cumin')
  else if (spec.cumin && chosen.every(s => s.cumin === 0)) misses.push('no_cumin')
  const quality = 0.3 * counts + 0.45 * cook + 0.25 * taste
  return {quality: Math.round(quality * 100) / 100, picked, misses}
}

/** 一串的口味分：辣椒面一抖一档，孜然要的撒了、不要的没撒。 */
export function tasteScore(spec: BbqSpec, s: GrillSkewer): number {
  const chili = Math.max(0, 1 - Math.max(0, Math.abs(s.chili - spec.spice) - 0.3) * 0.45)
  const cumin = spec.cumin ? (s.cumin > 0 ? 1 : 0.55) : s.cumin > 0 ? 0.2 : 1
  return chili * 0.55 + cumin * 0.45
}

/** 顾客接过盘子的一句话。 */
export function remarkOf(score: PlateScore): string {
  const m = score.misses[0]
  if (score.quality >= 0.92) return '香！再来十串'
  if (m === 'cumin') return '说了不要孜然'
  if (m === 'burnt') return '烤焦了啊'
  if (m === 'raw') return '里面还是生的'
  if (m === 'missing') return '串数不对吧'
  if (m === 'too_hot') return '辣得受不了'
  if (m === 'too_mild') return '不够辣'
  if (m === 'no_cumin') return '孜然呢？'
  return score.quality >= 0.75 ? '还不错' : '一般般'
}
