/**
 * 街拍局规则（纯函数，可单测）：出题（桂林地点 + 时段 + 风格 + 色调 + 附加要求）、出候选、判每件、算一张照片的分。
 * 题目和候选只从漓尚在售货架里取，且每个部位保证至少有一件全对。
 */
import {REWARD_RULES} from '../../../../lib/economy'
import {BOTTOM_CRAFT, SHOE_CRAFT, TOP_CRAFT, type OutfitItemDef, type ShoeKind} from '../../game/catalog'
import {lumaOfHex} from '../../game/fashion/palette'
import {OUTFIT_STYLES, outfitStyleOf, type OutfitStyleId} from '../../ui/shop/outfit-craft'
import {CUTS, shadeOf} from '../stock'

export type SnapSlot = 'top' | 'bottom' | 'shoes'
export const SNAP_SLOTS: readonly SnapSlot[] = ['top', 'bottom', 'shoes']
export const SLOT_NAME: Record<SnapSlot, string> = {top: '上衣', bottom: '下装', shoes: '鞋'}

export type ToneRule = 'mono' | 'earth' | 'warm' | 'cool' | 'light' | 'dark'
export const TONE_RULES: Record<ToneRule, {label: string; dots: readonly string[]}> = {
  mono: {label: '黑白灰', dots: ['#f1efea', '#8d9096', '#1d1f23']},
  earth: {label: '大地色', dots: ['#c8a77a', '#8a6242', '#6f6a3e']},
  warm: {label: '暖色', dots: ['#e0583f', '#eaa13a', '#c9415d']},
  cool: {label: '冷色', dots: ['#3f7fb8', '#3aa59a', '#6a5fb0']},
  light: {label: '浅色', dots: ['#f4f1ea', '#dfe9ef', '#f2e3d3']},
  dark: {label: '深色', dots: ['#1c1e22', '#24324a', '#3a2a22']},
}

export function toneOk(item: OutfitItemDef, rule: ToneRule): boolean {
  const shade = shadeOf(item.colorHex)
  switch (rule) {
    case 'light':
      return lumaOfHex(item.colorHex) >= 0.62
    case 'dark':
      return lumaOfHex(item.colorHex) <= 0.2
    default:
      return shade.tone === rule
  }
}

const NEAR: Readonly<Record<OutfitStyleId, readonly OutfitStyleId[]>> = {
  street: ['sport', 'tech'],
  casual: ['retro', 'commute'],
  retro: ['casual', 'guochao'],
  tech: ['street', 'sport'],
  guochao: ['retro'],
  commute: ['casual'],
  sport: ['street', 'tech'],
}
export type StyleFit = 'exact' | 'near' | 'off'
export function styleFit(item: OutfitItemDef, style: OutfitStyleId): StyleFit {
  const own = outfitStyleOf(item)
  if (own === style) return 'exact'
  return own && NEAR[style].includes(own) ? 'near' : 'off'
}

const SNEAKERS: ReadonlySet<ShoeKind> = new Set(['court', 'hightop', 'hoop', 'runner', 'chunky', 'trail', 'slipon'])
export interface Twist {
  readonly id: string
  readonly label: string
  readonly slot: SnapSlot
  test(item: OutfitItemDef): boolean
}
export const TWISTS: readonly Twist[] = [
  {id: 'short', label: '短袖', slot: 'top', test: i => TOP_CRAFT[i.id]?.sleeve === 'short'},
  {id: 'long', label: '长袖', slot: 'top', test: i => Boolean(TOP_CRAFT[i.id]) && TOP_CRAFT[i.id].sleeve !== 'short'},
  {
    id: 'bareknee',
    label: '露膝',
    slot: 'bottom',
    test: i => ['short', 'knee'].includes(BOTTOM_CRAFT[i.id]?.length ?? ''),
  },
  {
    id: 'wide',
    label: '阔腿',
    slot: 'bottom',
    test: i => (BOTTOM_CRAFT[i.id]?.cut?.flare ?? 0) >= 0.12 && !BOTTOM_CRAFT[i.id]?.length,
  },
  {id: 'denim', label: '牛仔', slot: 'bottom', test: i => BOTTOM_CRAFT[i.id]?.fabric === 'denim'},
  {
    id: 'boots',
    label: '靴子',
    slot: 'shoes',
    test: i => ['chelsea', 'workboot'].includes(SHOE_CRAFT[i.id]?.kind ?? ''),
  },
  {
    id: 'white',
    label: '小白鞋',
    slot: 'shoes',
    test: i => lumaOfHex(i.colorHex) >= 0.78 && SNEAKERS.has(SHOE_CRAFT[i.id]?.kind ?? 'sandal'),
  },
  {id: 'sneaker', label: '运动鞋', slot: 'shoes', test: i => SNEAKERS.has(SHOE_CRAFT[i.id]?.kind ?? 'sandal')},
  {
    id: 'leather',
    label: '皮鞋',
    slot: 'shoes',
    test: i => ['derby', 'loafer', 'chelsea'].includes(SHOE_CRAFT[i.id]?.kind ?? ''),
  },
]

/** 拍摄地：桂林的街景与时段，决定棚景的调色。 */
export interface Spot {
  readonly place: string
  readonly hour: string
  /** 棚景乘色 / 补光色（FittingMood） */
  readonly tint: string
  readonly wash: string
  /** 界面强调色 */
  readonly accent: string
}
export const SPOTS: readonly Spot[] = [
  {place: '东西巷', hour: '午后', tint: '#f2dfc2', wash: '#ffcf8f', accent: '#e0a458'},
  {place: '象鼻山', hour: '清晨', tint: '#cfe0e6', wash: '#bfe3f2', accent: '#7fb7cf'},
  {place: '阳朔西街', hour: '夜', tint: '#5f4d63', wash: '#ff8a5c', accent: '#ff8a5c'},
  {place: '遇龙河', hour: '雨后', tint: '#c6dccb', wash: '#a6dcb8', accent: '#79bf91'},
  {place: '两江四湖', hour: '夜', tint: '#4b5a86', wash: '#ffc66e', accent: '#ffc66e'},
  {place: '正阳步行街', hour: '正午', tint: '#f6efe2', wash: '#fff3d6', accent: '#e8c46a'},
  {place: '漓江', hour: '黄昏', tint: '#e6b49c', wash: '#ff9d66', accent: '#ff9d66'},
  {place: '龙脊梯田', hour: '晨雾', tint: '#dde5d6', wash: '#eef3dd', accent: '#a9c48a'},
  {place: '靖江王城', hour: '午后', tint: '#e8b6a4', wash: '#ff8f70', accent: '#e46f55'},
  {place: '七星岩', hour: '洞中', tint: '#8db2ae', wash: '#7fe0d0', accent: '#5fcfbe'},
]

export interface Brief {
  readonly spot: Spot
  readonly style: OutfitStyleId
  readonly rule: ToneRule
  readonly twist: Twist | null
}

export type Rng = () => number
const pick = <T>(rng: Rng, list: readonly T[]): T => list[Math.floor(rng() * list.length) % list.length]
function shuffle<T>(rng: Rng, list: T[]): T[] {
  for (let i = list.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1))
    ;[list[i], list[j]] = [list[j], list[i]]
  }
  return list
}

const POOL: Record<SnapSlot, readonly OutfitItemDef[]> = {
  top: CUTS.top.flatMap(c => c.items),
  bottom: CUTS.bottom.flatMap(c => c.items),
  shoes: CUTS.shoes.flatMap(c => c.items),
}

export interface PickVerdict {
  readonly style: StyleFit
  readonly tone: boolean
  /** 本部位有附加要求时是否满足；没有则 null */
  readonly twist: boolean | null
}
export function judge(item: OutfitItemDef, slot: SnapSlot, brief: Brief): PickVerdict {
  return {
    style: styleFit(item, brief.style),
    tone: toneOk(item, brief.rule),
    twist: brief.twist?.slot === slot ? brief.twist.test(item) : null,
  }
}
export const perfect = (v: PickVerdict) => v.style === 'exact' && v.tone && v.twist !== false

/** 第 n 局（0 起）每个部位的候选数：3 → 6。 */
export const candidateCount = (round: number) => [3, 3, 4, 4, 5, 5, 6][Math.min(round, 6)]

export interface SnapRound {
  readonly brief: Brief
  readonly candidates: Readonly<Record<SnapSlot, readonly OutfitItemDef[]>>
}

export function makeRound(rng: Rng, round: number, lastSpot?: Spot): SnapRound {
  for (let attempt = 0; attempt < 120; attempt++) {
    const spots = SPOTS.filter(s => s !== lastSpot)
    const brief: Brief = {
      spot: pick(rng, spots),
      style: pick(rng, OUTFIT_STYLES).id,
      rule: pick(rng, Object.keys(TONE_RULES) as ToneRule[]),
      twist: round >= 2 ? pick(rng, TWISTS) : null,
    }
    const candidates = {} as Record<SnapSlot, OutfitItemDef[]>
    let ok = true
    for (const slot of SNAP_SLOTS) {
      const list = slate(rng, brief, slot, candidateCount(round))
      if (!list) {
        ok = false
        break
      }
      candidates[slot] = list
    }
    if (ok) return {brief, candidates}
  }
  throw new Error('街拍局出题失败：货架里没有能满足的组合')
}

function slate(rng: Rng, brief: Brief, slot: SnapSlot, count: number): OutfitItemDef[] | null {
  const judged = POOL[slot].map(item => ({item, v: judge(item, slot, brief)}))
  const winners = judged.filter(j => perfect(j.v))
  if (!winners.length) return null
  const chosen = [pick(rng, winners).item]
  const used = new Set(chosen.map(i => i.id))
  const tiers = [
    judged.filter(j => j.v.style === 'exact' && j.v.tone && j.v.twist === false),
    judged.filter(j => j.v.style === 'exact' && !j.v.tone),
    judged.filter(j => j.v.style === 'near' && j.v.tone),
    judged.filter(j => j.v.style === 'off' && j.v.tone),
    judged.filter(j => !perfect(j.v)),
  ]
  for (const tier of tiers) {
    if (chosen.length >= count) break
    if (!tier.length) continue
    const j = pick(rng, tier)
    if (used.has(j.item.id)) continue
    used.add(j.item.id)
    chosen.push(j.item)
  }
  const rest = tiers[4]
  for (let guard = 0; chosen.length < count && guard < 50; guard++) {
    const j = pick(rng, rest)
    if (used.has(j.item.id)) continue
    used.add(j.item.id)
    chosen.push(j.item)
  }
  return shuffle(rng, chosen)
}

// ───────────────────────────── 计分 ─────────────────────────────

export type Grade = 'S' | 'A' | 'B' | 'C'
export interface ShotScore {
  readonly style: number
  readonly tone: number
  /** 附加要求（有题时）或整体协调（无题时），0..14 */
  readonly extra: number
  /** 整体协调 0..6：颜色不超过两种高饱和、上下有明暗层次 */
  readonly harmony: number
  readonly speed: number
  readonly total: number
  readonly grade: Grade
}

export const SPEED_FULL_S = 3.5
export const SPEED_ZERO_S = 9

export function harmonyOf(picks: Readonly<Record<SnapSlot, OutfitItemDef>>, rule: ToneRule): number {
  const loud = SNAP_SLOTS.filter(s => {
    const sh = shadeOf(picks[s].colorHex)
    return sh.tone !== 'mono' && sh.s > 0.42
  }).length
  const layered =
    rule === 'mono' ||
    rule === 'light' ||
    rule === 'dark' ||
    Math.abs(lumaOfHex(picks.top.colorHex) - lumaOfHex(picks.bottom.colorHex)) >= 0.08
  return Number(loud <= 2) + Number(layered)
}

export function gradeOf(total: number): Grade {
  return total >= 92 ? 'S' : total >= 75 ? 'A' : total >= 50 ? 'B' : 'C'
}

export function scoreShot(picks: Readonly<Record<SnapSlot, OutfitItemDef>>, brief: Brief, seconds: number): ShotScore {
  let style = 0
  let tone = 0
  let twistOk: boolean | null = null
  for (const slot of SNAP_SLOTS) {
    const v = judge(picks[slot], slot, brief)
    style += v.style === 'exact' ? 10 : v.style === 'near' ? 4 : 0
    tone += v.tone ? 10 : 0
    if (v.twist !== null) twistOk = v.twist
  }
  const h = harmonyOf(picks, brief.rule)
  // 搭配和速度分按「风格 + 色调」的命中率折算：乱点得快不值钱
  const hit = (style + tone) / 60
  const extra = Math.round((brief.twist ? (twistOk ? 12 : 0) : h * 6) * hit)
  const harmony = Math.round(h * 4 * hit)
  const speed = Math.round(
    20 * hit * Math.min(1, Math.max(0, (SPEED_ZERO_S - seconds) / (SPEED_ZERO_S - SPEED_FULL_S))),
  )
  const total = style + tone + extra + harmony + speed
  return {style, tone, extra, harmony, speed, total, grade: gradeOf(total)}
}

/** 一张照片入账的比例：B、C 只算一部分，乱点刷张数不划算。 */
export const GRADE_KEEP: Record<Grade, number> = {S: 1, A: 0.8, B: 0.5, C: 0.2}
/** 连拍倍率：连续 A 以上第 1..5+ 张。 */
export const COMBO = [1, 1.2, 1.4, 1.6, 2] as const
export const comboMult = (streak: number) => (streak <= 0 ? 1 : COMBO[Math.min(streak, COMBO.length) - 1])
/** 评级换秒数：S 前 5 张 +3、之后每 5 张少 1 秒；A 只在前 5 张 +1；B 扣 1 秒，C 扣 3 秒。拍得准才拍得久，乱点很快收工。 */
export function timeBonus(grade: Grade, index: number): number {
  if (grade === 'S') return Math.max(0, 3 - Math.floor(index / 5))
  if (grade === 'C') return -3
  if (grade === 'B') return -1
  return index < 5 ? 1 : 0
}
export const ROUND_SECONDS = 60
export const CLOCK_CAP = 99
/** 酬劳：每 10 分 ¥1。 */
/** 一组酬劳封顶，与服务端 `REWARD_RULES['mission_errand:lishang_street_snap'].maxPerTx` 一致。 */
export const PAY_CAP = REWARD_RULES['mission_errand:lishang_street_snap'].maxPerTx
export const payFor = (score: number) => Math.max(0, Math.min(PAY_CAP, Math.floor(score / 10)))
