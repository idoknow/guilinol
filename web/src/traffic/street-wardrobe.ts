/**
 * 路人搭配册：每季（短袖 / 长袖 / 外套）1000 套，按年龄段（学生 / 青年 / 中年 / 老人）分册，全部确定性生成。
 * 只从漓尚服饰的程序化在售款里抽（漓尚线 + 市井线），所以玩家的初始装、日常免费款、志愿者装、玩偶服永远不会出现在路人身上。
 * 配色守三条：上下装明暗拉开、两件鲜色不同时上身、有彩色时色相要么相近要么对比，不撞出廉价混搭。
 */
import type {AvatarOutfit} from '../../../lib/avatar'
import {
  BOTTOM_CRAFT,
  DEFAULT_OWNED_OUTFIT_ITEM_IDS,
  FASHION_META,
  FEMALE_SKIRT,
  OUTFIT_ITEMS,
  SHOE_CRAFT,
  TOP_CRAFT,
  isBoutiqueStock,
  type OutfitItemDef,
} from '../game/catalog'
import {FASHION_COLORS_BY_KEY, hexToHsl, lumaOfHex} from '../game/fashion'

export type StreetSeason = 'short' | 'long' | 'outer'
export type StreetAge = 'student' | 'young' | 'middle' | 'elder'
export interface StreetLook {
  readonly age: StreetAge
  readonly outfit: Readonly<AvatarOutfit>
}

export const STREET_LOOKS_PER_SEASON = 1000
/** 每季各年龄段的套数（合计 STREET_LOOKS_PER_SEASON）。 */
export const STREET_AGE_SHARE: Readonly<Record<StreetAge, number>> = Object.freeze({
  student: 200,
  young: 320,
  middle: 280,
  elder: 200,
})
export const STREET_AGES = Object.keys(STREET_AGE_SHARE) as StreetAge[]

/** 北京时间 5–9 月短袖、12–2 月外套、其余长袖。 */
export function streetSeason(timestamp: number): StreetSeason {
  const month = new Date(timestamp + 8 * 3600_000).getUTCMonth() + 1
  return month >= 5 && month <= 9 ? 'short' : month === 12 || month <= 2 ? 'outer' : 'long'
}

/** 行人 ID → 模板槽（FNV-1a），同一个人每次进视距落在同一个槽。 */
export function streetTemplateIndex(id: string, count: number) {
  let hash = 2166136261
  for (let index = 0; index < id.length; index++) hash = Math.imul(hash ^ id.charCodeAt(index), 16777619)
  return (hash >>> 0) % count
}

// 外套季能穿的上衣族（针织、抓绒、夹克、马甲）；其中 WINTER 只在外套季出现。
const WARM = new Set([
  'sweat',
  'zipsweat',
  'fleece',
  'cardigan',
  'layered',
  'crewknit',
  'varsity',
  'work',
  'denimjk',
  'cordjk',
  'coach',
  'track',
  'softshell',
  'shell',
  'windjk',
  'utility',
  'moto',
  'vest',
  'pankou',
  'admin',
  'canvasjk',
  'padded',
  'fleecezip',
  'shellzip',
  'schooltrack',
  'rainjk',
  'crewsweat',
  'turtleneck',
  'auntie',
  'dadknit',
  'knitpolo',
  'fishvest',
  'fleecevest',
  'knitvest',
  'denimvest',
  'knittang',
])
const WINTER = new Set([
  'padded',
  'fleece',
  'fleecezip',
  'fleecevest',
  'turtleneck',
  'moto',
  'shell',
  'varsity',
  'knitvest',
])

type Affinity = {up: readonly string[]; down: readonly string[]; styleDown: readonly string[]}
// 上衣 / 下装 / 鞋按族调权重：up ×4，down ×0.15，styleDown（整类风格）×0.35；没列的 ×1。
const TOP_AFFINITY: Record<StreetAge, Affinity> = {
  student: {
    up: [
      'schooltrack',
      'schoolpolo',
      'crewsweat',
      'printtee',
      'tee',
      'boxtee',
      'sweat',
      'track',
      'oxfordbd',
      'longtee',
      'drytee',
      'rugby',
    ],
    down: [
      'admin',
      'dqlshirt',
      'auntie',
      'dadknit',
      'fishvest',
      'knittang',
      'linentang',
      'pankou',
      'kungfu',
      'moto',
      'suitshirt',
      'undershirt',
    ],
    styleDown: ['commute', 'guochao'],
  },
  young: {
    up: [
      'boxtee',
      'tee',
      'longtee',
      'camp',
      'coach',
      'denimjk',
      'shellzip',
      'boattee',
      'linentee',
      'checkcamp',
      'flannel',
      'oxford',
      'crewsweat',
      'turtleneck',
    ],
    down: ['admin', 'dqlshirt', 'auntie', 'dadknit', 'fishvest', 'schooltrack', 'schoolpolo', 'undershirt', 'knittang'],
    styleDown: [],
  },
  middle: {
    up: [
      'admin',
      'dqlshirt',
      'jerseypolo',
      'oxford',
      'polo',
      'suitshirt',
      'windjk',
      'knitpolo',
      'flannel',
      'checkcamp',
      'icetee',
      'fieldshirt',
      'padded',
      'dadknit',
      'blouse',
    ],
    down: ['boxtee', 'printtee', 'varsity', 'moto', 'schooltrack', 'schoolpolo', 'crewsweat', 'rugby', 'coach'],
    styleDown: ['street'],
  },
  elder: {
    up: [
      'undershirt',
      'icetee',
      'jerseypolo',
      'dqlshirt',
      'auntie',
      'dadknit',
      'knittang',
      'linentang',
      'blouse',
      'fishvest',
      'padded',
      'admin',
      'kungfu',
      'mandarin',
      'cross',
      'cardigan',
      'knitvest',
    ],
    down: [
      'boxtee',
      'printtee',
      'varsity',
      'moto',
      'schooltrack',
      'schoolpolo',
      'crewsweat',
      'coach',
      'shell',
      'track',
      'rugby',
      'denimjk',
      'denimvest',
    ],
    styleDown: ['street', 'tech', 'sport'],
  },
}
const BOTTOM_AFFINITY: Record<StreetAge, Affinity> = {
  student: {
    up: ['trackpant', 'jogger', 'jeans', 'chino', 'sportshort', 'skirtset', 'widejogger'],
    down: ['slacks', 'pleatwide', 'lantern', 'guochao', 'dressshort'],
    styleDown: ['commute'],
  },
  young: {
    up: ['jeans', 'baggyjeans', 'cargo', 'chino', 'widejogger', 'linenwide', 'crop', 'skirtset', 'denimshort'],
    down: ['lantern'],
    styleDown: [],
  },
  middle: {
    up: ['slacks', 'chino', 'jeans', 'crop', 'pleatwide', 'linenwide', 'cord'],
    down: ['baggyjeans', 'parachute', 'widejogger', 'sportshort', 'denimshort', 'cargoshort'],
    styleDown: ['street'],
  },
  elder: {
    up: ['slacks', 'chino', 'lantern', 'guochao', 'linenwide', 'cord', 'trackpant'],
    down: [
      'baggyjeans',
      'parachute',
      'cargo',
      'widejogger',
      'denimshort',
      'cargoshort',
      'sportshort',
      'skirtset',
      'techpant',
      'ridepant',
    ],
    styleDown: ['street', 'tech'],
  },
}
const SHOE_AFFINITY: Record<StreetAge, Affinity> = {
  student: {
    up: ['court', 'hightop', 'runner', 'hoop'],
    down: ['derby', 'loafer', 'chelsea', 'cloth', 'workboot'],
    styleDown: [],
  },
  young: {up: ['court', 'runner', 'chunky', 'hightop', 'slipon', 'loafer'], down: ['cloth'], styleDown: []},
  middle: {up: ['derby', 'loafer', 'runner', 'slipon', 'trail'], down: ['hoop', 'hightop', 'chunky'], styleDown: []},
  elder: {
    up: ['cloth', 'slipon', 'runner', 'loafer'],
    down: ['hoop', 'hightop', 'chunky', 'chelsea', 'workboot', 'trail'],
    styleDown: [],
  },
}

const STREET_BAGS = ['bag_linen_tote', 'bag_lijiang_sling', 'bag_guochao_satchel'] as const

interface Piece {
  readonly id: string
  readonly family: string
  readonly style: string
  readonly hex: string
}

function weightOf(piece: Piece, aff: Affinity) {
  const fam = aff.up.includes(piece.family) ? 4 : aff.down.includes(piece.family) ? 0.15 : 1
  return fam * (aff.styleDown.includes(piece.style) ? 0.35 : 1)
}

/** 按族加权抽（族内各件平分族权重，色多的族不因件多而霸屏）。 */
class Bag {
  private readonly cum: number[] = []
  private readonly items: Piece[] = []
  private total = 0
  constructor(pieces: readonly Piece[], aff: Affinity) {
    const perFamily = new Map<string, number>()
    for (const p of pieces) perFamily.set(p.family, (perFamily.get(p.family) ?? 0) + 1)
    for (const p of pieces) {
      const w = weightOf(p, aff) / (perFamily.get(p.family) ?? 1)
      if (w <= 0) continue
      this.total += w
      this.cum.push(this.total)
      this.items.push(p)
    }
  }
  pick(u: number): Piece {
    const target = u * this.total
    let lo = 0,
      hi = this.cum.length - 1
    while (lo < hi) {
      const mid = (lo + hi) >> 1
      if (this.cum[mid] <= target) lo = mid + 1
      else hi = mid
    }
    return this.items[lo]
  }
}

function pieceOf(item: OutfitItemDef): Piece | undefined {
  const meta = FASHION_META[item.id]
  if (!meta || !isBoutiqueStock(item) || DEFAULT_OWNED_OUTFIT_ITEM_IDS.includes(item.id)) return undefined
  const color = FASHION_COLORS_BY_KEY[meta.color]
  return {id: item.id, family: meta.family, style: item.style ?? 'casual', hex: color?.hex ?? item.colorHex}
}

function seasonPieces(season: StreetSeason) {
  const tops: Piece[] = [],
    bottoms: Piece[] = [],
    shoes: Piece[] = []
  for (const item of OUTFIT_ITEMS) {
    const piece = pieceOf(item)
    if (!piece) continue
    if (item.slot === 'top') {
      const craft = TOP_CRAFT[item.id]
      const sleeveless = craft.layer === 'vest'
      const shortSleeve = craft.sleeve === 'short'
      const ok =
        season === 'short'
          ? shortSleeve && !sleeveless
          : !shortSleeve && (season === 'outer' ? WARM.has(piece.family) : !WINTER.has(piece.family))
      if (ok) tops.push(piece)
    } else if (item.slot === 'bottom') {
      const length = BOTTOM_CRAFT[item.id]?.length
      const skirt = !!FEMALE_SKIRT[item.id]
      const ok = season === 'short' ? true : length === undefined || (length === 'crop' && season === 'long')
      if (ok && !(skirt && season === 'outer')) bottoms.push(piece)
    } else if (item.slot === 'shoes') {
      const kind = SHOE_CRAFT[item.id]?.kind
      if (!kind) continue
      const ok =
        kind === 'sandal' ? season === 'short' : !(season === 'short' && (kind === 'chelsea' || kind === 'workboot'))
      if (ok) shoes.push({...piece, family: kind})
    }
  }
  return {tops, bottoms, shoes}
}

/** 鲜色：饱和度高且不太暗不太亮。 */
const loud = (hex: string) => {
  const [, s, l] = hexToHsl(hex)
  return s > 0.45 && l > 0.25 && l < 0.8
}
const chromatic = (hex: string) => hexToHsl(hex)[1] > 0.22
function hueGap(a: string, b: string) {
  const d = Math.abs(hexToHsl(a)[0] - hexToHsl(b)[0]) % 360
  return d > 180 ? 360 - d : d
}
/** 上下装能不能放一起：明暗拉开 ≥ 0.1，不双鲜色，双彩色时色相相近（≤ 40°）或对比（≥ 140°）。 */
export function streetPairOk(top: string, bottom: string) {
  if (Math.abs(lumaOfHex(top) - lumaOfHex(bottom)) < 0.1) return false
  if (loud(top) && loud(bottom)) return false
  if (chromatic(top) && chromatic(bottom)) {
    const gap = hueGap(top, bottom)
    return gap <= 40 || gap >= 140
  }
  return true
}
/** 鞋：上下装都是彩色时鞋只能是素色。 */
export function streetShoeOk(top: string, bottom: string, shoe: string) {
  return !(chromatic(top) && chromatic(bottom) && loud(shoe))
}

function rng(seed: number) {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}
const SEASON_SEED: Record<StreetSeason, number> = {short: 0x51ee7e, long: 0x10a95ee, outer: 0x0c0a7}

function buildLookbook(season: StreetSeason): Readonly<Record<StreetAge, readonly StreetLook[]>> {
  const {tops, bottoms, shoes} = seasonPieces(season)
  const random = rng(SEASON_SEED[season])
  const seen = new Set<string>()
  const book = {} as Record<StreetAge, StreetLook[]>
  for (const age of STREET_AGES) {
    const topBag = new Bag(tops, TOP_AFFINITY[age]),
      bottomBag = new Bag(bottoms, BOTTOM_AFFINITY[age]),
      shoeBag = new Bag(shoes, SHOE_AFFINITY[age])
    const looks: StreetLook[] = []
    for (let guard = 0; looks.length < STREET_AGE_SHARE[age] && guard < STREET_AGE_SHARE[age] * 40; guard++) {
      const top = topBag.pick(random())
      let bottom = bottomBag.pick(random())
      for (let i = 0; i < 16 && !streetPairOk(top.hex, bottom.hex); i++) bottom = bottomBag.pick(random())
      if (!streetPairOk(top.hex, bottom.hex)) continue
      let shoe = shoeBag.pick(random())
      for (let i = 0; i < 12 && !streetShoeOk(top.hex, bottom.hex, shoe.hex); i++) shoe = shoeBag.pick(random())
      if (!streetShoeOk(top.hex, bottom.hex, shoe.hex)) continue
      const key = `${top.id}|${bottom.id}|${shoe.id}`
      if (seen.has(key)) continue
      seen.add(key)
      const u = random()
      const capOdds = season === 'short' && (age === 'student' || age === 'young') ? 0.08 : 0
      const bagOdds = age === 'young' || age === 'middle' ? 0.16 : age === 'elder' ? 0.06 : 0
      const hat = u < capOdds ? 'hat_guilin_cap' : 'hat_none'
      const v = random()
      const bag =
        v < bagOdds ? STREET_BAGS[Math.floor((v / bagOdds) * (age === 'elder' ? 1 : STREET_BAGS.length))] : 'bag_none'
      looks.push(
        Object.freeze({age, outfit: Object.freeze({top: top.id, bottom: bottom.id, shoes: shoe.id, hat, bag})}),
      )
    }
    if (looks.length < STREET_AGE_SHARE[age]) throw new Error(`street lookbook ${season}/${age}: ${looks.length}`)
    book[age] = looks
  }
  return Object.freeze(book)
}

const books = new Map<StreetSeason, Readonly<Record<StreetAge, readonly StreetLook[]>>>()
/** 一季的搭配册（首次调用时生成并缓存，约 5 ms）。 */
export function streetLookbook(season: StreetSeason) {
  const hit = books.get(season)
  if (hit) return hit
  const book = buildLookbook(season)
  books.set(season, book)
  return book
}

/** 第 n 套（按年龄段册取模）。 */
export function streetLook(age: StreetAge, season: StreetSeason, n: number): Readonly<AvatarOutfit> {
  const list = streetLookbook(season)[age]
  return list[((Math.floor(n) % list.length) + list.length) % list.length].outfit
}
