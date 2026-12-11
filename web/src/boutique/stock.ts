/**
 * 漓尚服饰的货架数据：把目录里在售的 2000 件上衣 / 500 条下装 / 100 双鞋按「款」归组（同款多色合成一张卡），
 * 加上配饰与成套。只读 `game/catalog.ts`，不改目录；价格以目录为准（服务端同样按目录核价）。
 */
import {
  FASHION_META,
  OUTFIT_ITEMS,
  OUTFIT_PRESETS,
  isBoutiqueStock,
  type OutfitItemDef,
  type OutfitPresetDef,
  type OutfitSlot,
} from '../game/catalog'
import {hexToHsl} from '../game/fashion/palette'
import {outfitStyleOf, type OutfitStyleId, type StyleFilter} from '../ui/shop/outfit-craft'

export type Aisle = 'top' | 'bottom' | 'shoes' | 'acc' | 'sets'
export const AISLES: readonly {id: Aisle; label: string}[] = [
  {id: 'top', label: '上衣'},
  {id: 'bottom', label: '下装'},
  {id: 'shoes', label: '鞋履'},
  {id: 'acc', label: '配饰'},
  {id: 'sets', label: '成套'},
]

export type Tone = 'mono' | 'earth' | 'warm' | 'cool'
export const TONES: readonly {id: Tone; label: string; dot: string}[] = [
  {id: 'mono', label: '黑白灰', dot: '#9a9ea6'},
  {id: 'earth', label: '大地', dot: '#a4825c'},
  {id: 'warm', label: '暖调', dot: '#d2654b'},
  {id: 'cool', label: '冷调', dot: '#4f7fa8'},
]

export interface Shade {
  /** 色相 0..360 */ readonly h: number
  /** 饱和度 0..1 */ readonly s: number
  /** 明度 0..1 */ readonly l: number
  readonly tone: Tone
}

const shadeCache = new Map<string, Shade>()

/** 一件衣服主色的色系：低饱和、极暗极亮与米白象牙归黑白灰；中低饱和的黄褐与橄榄归大地；其余按冷暖色相分。 */
export function shadeOf(hex: string): Shade {
  const hit = shadeCache.get(hex)
  if (hit) return hit
  const [h, s, l] = hexToHsl(hex)
  let tone: Tone
  if (s < 0.1 || l < 0.13 || l > 0.9 || (l >= 0.84 && s < 0.5 && h >= 20 && h < 60)) tone = 'mono'
  else if ((h >= 14 && h < 60 && s < 0.55 && l < 0.8) || (h >= 58 && h < 105 && s < 0.38)) tone = 'earth'
  else if (h >= 330 || h < 70) tone = 'warm'
  else tone = 'cool'
  const shade = {h, s, l, tone}
  shadeCache.set(hex, shade)
  return shade
}

export interface Cut {
  readonly key: string
  readonly aisle: Exclude<Aisle, 'sets'>
  readonly slot: OutfitSlot
  /** 款名（不带色名） */ readonly name: string
  readonly style: OutfitStyleId | null
  /** 同款各色，按目录顺序 */ readonly items: readonly OutfitItemDef[]
  readonly price: number
  readonly tones: ReadonlySet<Tone>
  /** 手作招牌款（漓尚原有的几套）排在最前 */ readonly signature: boolean
}

const aisleOf = (slot: OutfitSlot): Exclude<Aisle, 'sets'> =>
  slot === 'top' || slot === 'bottom' || slot === 'shoes' ? slot : 'acc'

function buildCuts(): Record<Exclude<Aisle, 'sets'>, Cut[]> {
  const groups = new Map<string, OutfitItemDef[]>()
  for (const item of OUTFIT_ITEMS) {
    if (!isBoutiqueStock(item)) continue
    const key = FASHION_META[item.id]?.cut ?? `hand:${item.id}`
    const list = groups.get(key)
    if (list) list.push(item)
    else groups.set(key, [item])
  }
  const out: Record<Exclude<Aisle, 'sets'>, Cut[]> = {top: [], bottom: [], shoes: [], acc: []}
  for (const [key, items] of groups) {
    const first = items[0]
    const meta = FASHION_META[first.id]
    const cut: Cut = {
      key,
      aisle: aisleOf(first.slot),
      slot: first.slot,
      name: meta?.cutName ?? first.name,
      style: outfitStyleOf(first),
      items,
      price: Math.min(...items.map(i => i.price)),
      tones: new Set(items.map(i => shadeOf(i.colorHex).tone)),
      signature: !meta,
    }
    out[cut.aisle].push(cut)
  }
  for (const list of Object.values(out)) list.sort((a, b) => Number(b.signature) - Number(a.signature))
  return out
}

export const CUTS: Readonly<Record<Exclude<Aisle, 'sets'>, readonly Cut[]>> = buildCuts()
export const CUT_OF: ReadonlyMap<string, Cut> = new Map(
  Object.values(CUTS).flatMap(list => list.flatMap(cut => cut.items.map(item => [item.id, cut] as const))),
)
/** 在售件数（不按款）：上衣 2000、下装 500、鞋 100 加上手作招牌款。 */
export const PIECE_COUNT: Readonly<Record<Exclude<Aisle, 'sets'>, number>> = Object.freeze({
  top: CUTS.top.reduce((n, c) => n + c.items.length, 0),
  bottom: CUTS.bottom.reduce((n, c) => n + c.items.length, 0),
  shoes: CUTS.shoes.reduce((n, c) => n + c.items.length, 0),
  acc: CUTS.acc.reduce((n, c) => n + c.items.length, 0),
})
export const SETS: readonly OutfitPresetDef[] = OUTFIT_PRESETS.filter(p => p.price > 0)

export type ToneFilter = Tone | 'all'

export function filterCuts(aisle: Exclude<Aisle, 'sets'>, style: StyleFilter, tone: ToneFilter): Cut[] {
  return CUTS[aisle].filter(cut => (style === 'all' || cut.style === style) && (tone === 'all' || cut.tones.has(tone)))
}

/** 选色：筛了色系就先给那个色系里的第一件。 */
export function pickColorway(cut: Cut, tone: ToneFilter): OutfitItemDef {
  if (tone === 'all') return cut.items[0]
  return cut.items.find(i => shadeOf(i.colorHex).tone === tone) ?? cut.items[0]
}

/** 款名之外的色名（生成款名字是「色名 · 款名」）。 */
export function colorName(item: OutfitItemDef): string {
  const dot = item.name.indexOf(' · ')
  return dot > 0 ? item.name.slice(0, dot) : ''
}
