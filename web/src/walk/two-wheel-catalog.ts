import type {ShieldKey} from './scooter-shield'

// IDOK-1042 广西街头两轮车目录：12 款原创造型（国标电动自行车 2 款 + 踏板电摩 10 款）的元数据、
// 牌照类型、街头占比、每款 10 色加权调色板，以及改装件挂点（ebike-mounts.ts 按车型取用）。
// 只写造型特征，不写任何真实品牌、车型名或商标；车型 ID 只是内部键。
// 牌照：国标电动自行车绿牌、电动轻便摩托车蓝牌、电动摩托车黄牌（号码为原创笔画字，不对应真实号段）。

export type TwoWheelStyle = 'ebike' | 'emoto'
export type TwoWheelPlate = 'green' | 'blue' | 'yellow'

export const TWO_WHEEL_MODELS = [
  'ebike_std',
  'ebike_shared',
  'emoto_commuter',
  'emoto_guiwang',
  'emoto_mecha',
  'emoto_halo',
  'emoto_pebble',
  'emoto_xunying',
  'emoto_guihuo',
  'emoto_cargo',
  'emoto_delivery',
  'emoto_cruiser',
] as const
export type TwoWheelModelId = (typeof TWO_WHEEL_MODELS)[number]

/** One paint choice: colour (multiplier of the white PAINT parts), relative weight (%), Chinese name. */
export interface TwoWheelPaintSwatch {
  readonly hex: number
  readonly weight: number
  readonly name: string
}

/** Where aftermarket parts (ebike-mounts.ts) sit on this body so they never cut into it. */
export interface TwoWheelMountFit {
  /** Footboard half width: underglow strips run along its lower outer edge. */
  readonly boardHalf: number
  /** Spot-lamp pods on the front shield: height y and lateral |u|. */
  readonly spot: readonly [number, number]
  /** Top box base height and centre z; null when the body already carries its own box or trunk. */
  readonly box: readonly [number, number] | null
  /** Tail wing height and z. */
  readonly wing: readonly [number, number]
  /** The body has its own windscreen: the aftermarket screen is skipped. */
  readonly screen: boolean
}

export interface TwoWheelCatalogEntry {
  readonly id: TwoWheelModelId
  readonly base: TwoWheelStyle
  /** Original Chinese descriptor (no brand or model names). */
  readonly label: string
  readonly plate: TwoWheelPlate
  /** Original plate number drawn with the stroke font (second row). */
  readonly plateNo: string
  /** Front shield loft (scooter-shield.ts); null for the open-frame e-bikes. */
  readonly shield: ShieldKey | null
  /** Overall body width in metres. */
  readonly width: number
  /** Relative share of Guilin street two-wheelers (weights, not normalised). */
  readonly street: number
  /** Fleet livery: every pick returns this colour. */
  readonly lockedColor?: number
  /** Exactly ten weighted paints, neutrals first. */
  readonly paints: readonly TwoWheelPaintSwatch[]
  readonly fit: TwoWheelMountFit
}

type Swatch = readonly [number, string]

/** Street neutrals: whites, blacks, cement grey, space grey, liquid silver. */
const N = {
  pearl: [0xeceae4, '珍珠白'],
  cream: [0xe9e2d2, '暖奶白'],
  matte: [0x1c1e21, '哑光曜石黑'],
  gloss: [0x15171a, '亮黑'],
  cement: [0x8f9396, '纳多水泥灰'],
  space: [0x5d6268, '太空灰'],
  silver: [0xb9bec4, '液态金属银'],
} as const satisfies Record<string, Swatch>

/** Retro accents (oat milk tea, avocado, glacier mist blue, sakura pink). */
const RETRO = {
  oat: [0xcdb79a, '燕麦奶茶米'],
  avocado: [0x9cae6b, '牛油果绿'],
  mist: [0x9fb8c8, '冰川雾蓝'],
  sakura: [0xe6b9bf, '樱花粉'],
} as const satisfies Record<string, Swatch>

/** Tech / sport accents (dark mecha green, flame red, electric orange, deep sea blue). */
const SPORT = {
  mecha: [0x2f4a3c, '机甲暗夜绿'],
  flame: [0xb8262b, '烈焰红'],
  volt: [0xe0662a, '电光橙'],
  deep: [0x1f3d66, '深海蓝'],
} as const satisfies Record<string, Swatch>

/** Utility accents (ink navy, brick red, army green). */
const UTIL = {
  ink: [0x23324a, '深墨蓝'],
  brick: [0x8e3b2e, '砖红'],
  army: [0x56603f, '军绿'],
} as const satisfies Record<string, Swatch>

const sw = ([hex, name]: Swatch, weight: number): TwoWheelPaintSwatch => ({hex, weight, name})

/** Retro bodies: six neutrals (66 %) + four retro accents (34 %), accents in the given order. */
function retro(accents: readonly Swatch[]): TwoWheelPaintSwatch[] {
  const keys = [N.pearl, N.cream, N.matte, N.gloss, N.cement, N.silver]
  return [...keys.map((k, i) => sw(k, [15, 13, 11, 9, 9, 9][i])), ...accents.map((a, i) => sw(a, [10, 9, 8, 7][i]))]
}

/** Tech / sport bodies: six neutrals led by black (66 %) + four sport accents (34 %). */
function sport(accents: readonly Swatch[]): TwoWheelPaintSwatch[] {
  const keys = [N.matte, N.pearl, N.gloss, N.cement, N.space, N.silver]
  return [...keys.map((k, i) => sw(k, [14, 13, 10, 10, 9, 10][i])), ...accents.map((a, i) => sw(a, [10, 9, 8, 7][i]))]
}

/** Workhorse bodies: seven neutrals (79 %) + three deep utility accents (21 %). */
function utility(accents: readonly Swatch[]): TwoWheelPaintSwatch[] {
  const keys = [N.pearl, N.matte, N.silver, N.cream, N.gloss, N.cement, N.space]
  return [...keys.map((k, i) => sw(k, [16, 14, 10, 10, 10, 10, 9][i])), ...accents.map((a, i) => sw(a, [9, 7, 5][i]))]
}

const SHARED_COLOR = 0x5e7680

/** Default scooter fit (wide shield, 0.40 m footboard); other bodies override single fields. */
const FIT: TwoWheelMountFit = {
  boardHalf: 0.199,
  spot: [0.55, 0.45],
  box: [0.83, 0.84],
  wing: [0.81, 0.92],
  screen: false,
}
/** National-standard e-bike: rack-mounted box and wing, lamp-side spot pods (fields used by the e-bike branch). */
const BIKE_FIT: TwoWheelMountFit = {
  boardHalf: 0.14,
  spot: [0, 0],
  box: [0.745, 0.76],
  wing: [0.815, 0.87],
  screen: false,
}

type Entry = Omit<TwoWheelCatalogEntry, 'id'>

const ENTRIES: Readonly<Record<TwoWheelModelId, Entry>> = {
  ebike_std: {
    base: 'ebike',
    label: '新国标轻便电动自行车',
    plate: 'green',
    plateNo: '3171',
    shield: null,
    width: 0.33,
    street: 22,
    paints: retro([RETRO.mist, RETRO.avocado, RETRO.oat, RETRO.sakura]),
    fit: BIKE_FIT,
  },
  ebike_shared: {
    base: 'ebike',
    label: '共享电单车',
    plate: 'green',
    plateNo: '6815',
    shield: null,
    width: 0.33,
    street: 8,
    lockedColor: SHARED_COLOR,
    // Fleet livery is locked: all ten slots carry the same colour so every consumer can treat palettes alike.
    paints: Array.from({length: 10}, () => sw([SHARED_COLOR, '共享车灰蓝'], 10)),
    fit: BIKE_FIT,
  },
  emoto_commuter: {
    base: 'emoto',
    label: '宽盾通勤大踏板',
    plate: 'blue',
    plateNo: '18371',
    shield: 'wide',
    width: 0.49,
    street: 18,
    paints: utility([UTIL.ink, UTIL.brick, UTIL.army]),
    fit: FIT,
  },
  emoto_guiwang: {
    base: 'emoto',
    label: '圆润复古大龟壳电摩',
    plate: 'blue',
    plateNo: '36157',
    shield: 'turtle',
    width: 0.6,
    street: 9,
    paints: retro([RETRO.oat, RETRO.avocado, RETRO.mist, RETRO.sakura]),
    fit: {...FIT, boardHalf: 0.219, box: [0.84, 0.86], wing: [0.82, 0.93]},
  },
  emoto_mecha: {
    base: 'emoto',
    label: '锐角机甲智能电摩',
    plate: 'yellow',
    plateNo: 'D8167',
    shield: 'mecha',
    width: 0.47,
    street: 6,
    paints: sport([SPORT.mecha, SPORT.volt, SPORT.deep, SPORT.flame]),
    fit: {...FIT, wing: [0.86, 0.9]},
  },
  emoto_halo: {
    base: 'emoto',
    label: '极简天使眼电摩',
    plate: 'blue',
    plateNo: '75316',
    shield: 'slab',
    width: 0.5,
    street: 5,
    paints: sport([SPORT.deep, SPORT.mecha, SPORT.flame, SPORT.volt]),
    fit: FIT,
  },
  emoto_pebble: {
    base: 'emoto',
    label: '鹅卵石轻奢复古踏板',
    plate: 'blue',
    plateNo: '13D58',
    shield: 'pebble',
    width: 0.46,
    street: 7,
    paints: retro([RETRO.sakura, RETRO.oat, RETRO.mist, RETRO.avocado]),
    fit: {...FIT, boardHalf: 0.189},
  },
  emoto_xunying: {
    base: 'emoto',
    label: '俯冲鹰眼运动踏板',
    plate: 'yellow',
    plateNo: '61735',
    shield: 'beak',
    width: 0.5,
    street: 4,
    paints: sport([SPORT.flame, SPORT.deep, SPORT.volt, SPORT.mecha]),
    fit: {...FIT, box: [0.86, 0.86], wing: [0.87, 0.95]},
  },
  emoto_guihuo: {
    base: 'emoto',
    label: '窄体战斗街车',
    plate: 'yellow',
    plateNo: 'T6815',
    shield: 'dart',
    width: 0.41,
    street: 3,
    paints: sport([SPORT.flame, SPORT.volt, SPORT.mecha, SPORT.deep]),
    fit: {...FIT, boardHalf: 0.169, spot: [0.49, 0.5], box: [0.9, 0.8], wing: [0.92, 0.86]},
  },
  emoto_cargo: {
    base: 'emoto',
    label: '加长载货买菜大平踏',
    plate: 'blue',
    plateNo: '83517',
    shield: 'wide',
    width: 0.52,
    street: 8,
    paints: utility([UTIL.army, UTIL.ink, UTIL.brick]),
    fit: {...FIT, boardHalf: 0.229, box: [0.79, 0.8], wing: [0.86, 0.96]},
  },
  emoto_delivery: {
    base: 'emoto',
    label: '高频换电外卖电摩',
    plate: 'blue',
    plateNo: '57681',
    shield: 'wide',
    width: 0.49,
    street: 7,
    paints: utility([UTIL.ink, UTIL.army, UTIL.brick]),
    fit: {...FIT, box: null, wing: [1.22, 0.86], screen: true},
  },
  emoto_cruiser: {
    base: 'emoto',
    label: '豪华巡航大踏板',
    plate: 'yellow',
    plateNo: '16D37',
    shield: 'fairing',
    width: 0.54,
    street: 3,
    paints: utility([UTIL.ink, UTIL.brick, UTIL.army]),
    fit: {...FIT, boardHalf: 0.209, box: null, wing: [1.03, 0.88], screen: true},
  },
}

export const TWO_WHEEL_CATALOG: Readonly<Record<TwoWheelModelId, TwoWheelCatalogEntry>> = Object.fromEntries(
  TWO_WHEEL_MODELS.map(id => [id, {id, ...ENTRIES[id]}]),
) as Record<TwoWheelModelId, TwoWheelCatalogEntry>

export const TWO_WHEEL_PALETTES: Readonly<Record<TwoWheelModelId, readonly TwoWheelPaintSwatch[]>> = Object.fromEntries(
  TWO_WHEEL_MODELS.map(id => [id, ENTRIES[id].paints]),
) as Record<TwoWheelModelId, readonly TwoWheelPaintSwatch[]>

function weighted<T>(items: readonly T[], weight: (t: T) => number, u: number): T {
  let total = 0
  for (const it of items) total += weight(it)
  let x = Math.min(Math.max(u, 0), 0.999999) * total
  for (const it of items) {
    x -= weight(it)
    if (x < 0) return it
  }
  return items[items.length - 1]
}

/** Weighted paint for a uniform u in [0, 1) (pass a seeded sim random); fleet bikes always get their livery. */
export function pickTwoWheelPaint(id: TwoWheelModelId, u: number): TwoWheelPaintSwatch {
  const entry = TWO_WHEEL_CATALOG[id]
  if (entry.lockedColor !== undefined) return entry.paints[0]
  return weighted(entry.paints, s => s.weight, u)
}

/** Street mix pick for a uniform u in [0, 1); `base` restricts it to e-bikes or scooters. Fleet bikes excluded. */
export function pickTwoWheelModel(u: number, base?: TwoWheelStyle): TwoWheelModelId {
  const list = TWO_WHEEL_MODELS.filter(id => id !== 'ebike_shared' && (!base || ENTRIES[id].base === base))
  return weighted(list, id => ENTRIES[id].street, u)
}

/** Body class a model is built on (`ebike` open frame, `emoto` shielded scooter). */
export function twoWheelBaseStyle(id: TwoWheelModelId): TwoWheelStyle {
  return ENTRIES[id].base
}

/**
 * Model a build resolves to: an explicit id wins; otherwise shared bikes are the fleet e-bike, a plain `ebike`
 * the national-standard e-bike and a plain `emoto` the wide-shield commuter scooter.
 */
export function twoWheelModelFor(style: TwoWheelStyle, shared = false, modelId?: TwoWheelModelId): TwoWheelModelId {
  if (modelId) return modelId
  if (shared) return 'ebike_shared'
  return style === 'ebike' ? 'ebike_std' : 'emoto_commuter'
}
