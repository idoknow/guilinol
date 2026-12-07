import type {WheelStyle} from './vehicle-parts'

// IDOK-1042 汽车目录：33 款原创车型（30 款民用 / 商用 + 3 款桂林官方车队）的元数据与每款专属 10 色加权
// 调色板。车型名称全部是原创描述，不出现任何真实品牌、车系或车标文字。
//
// 调色板贴合中国真实街景「黑白灰银占大头」，且同一车型的 10 色两两肉眼可分（不会出现三个白或两个黑）：
// - 中性色固定槽位：冷珍珠白 #DFE4EC + 暖象牙白 #ECE5D8；曜石黑 #1A1D22 + 深炭墨灰 #2E3540；液态银 #C4CBD2 +
//   水泥灰 #889098 + 深钛灰 #575B62 / 暖摩卡灰 #7A7267 三选一（按车型冷暖）。
// - 普通家用 / 商务 / SUV / MPV：7 个中性色合计 76–77 %（白 34–36 %、深色 20–22 %、银灰 20–21 %），后 3 色
//   是车型专属的克制金属色（深海蓝、墨绿、酒红、香槟金、沙漠卡其等）。
// - 个性小车与跑车：中性 6 色合计 64 %，后 4 色是竞速色或柔和但不发粉的车型色。
// - 货车、微卡、厢式车、中巴：中性 6 色合计 83 %，配少量货运蓝、砖红、工程黄。
// - 官方涂装（出租车、警车）：`fixedLivery`，车流按白乘数渲染保留官方涂装；10 个条目是车况乘数
//   （新车到微尘），只用于目录结构统一。
// 不用纯白纯黑，避免死白和黑洞。取色只接受调用方传入的 0..1 值（模拟里用 simRandom 流），本文件不产生随机数。

/** All 33 car kinds, grouped: sedans / coupes / hatches, micro EVs, SUVs, MPVs and vans, utility, official fleet. */
export const CAR_KINDS = [
  'sedan',
  'sedan_exec',
  'sedan_lux',
  'sedan_sport',
  'sedan_ev_fast',
  'hatch_compact',
  'wagon_gt',
  'coupe_sports',
  'retro_mini',
  'micro_box',
  'micro_round',
  'micro_pod',
  'suv',
  'suv_flagship',
  'suv_coupe',
  'suv_offroad',
  'suv_boxy_lite',
  'suv_subcompact',
  'suv_lux_full',
  'suv_ev_tech',
  'suv_classic',
  'mpv',
  'mpv_exec',
  'mpv_family',
  'van_cargo',
  'pickup_crew',
  'pickup_util',
  'truck',
  'truck_flatbed',
  'minibus_tour',
  'taxi_ev',
  'taxi_ice',
  'police',
] as const
export type CarKind = (typeof CAR_KINDS)[number]

export type CarGroup = 'sedan' | 'micro' | 'suv' | 'mpv' | 'utility' | 'fleet'
export type CarPlate = 'blue' | 'green' | 'yellow' | 'police'

/** One paint choice: colour (linear multiplier of the white PAINT body), relative weight (%), Chinese name. */
export interface CarPaintSwatch {
  readonly hex: number
  readonly weight: number
  readonly name: string
}

export interface CarCatalogEntry {
  readonly kind: CarKind
  /** Original Chinese descriptor (no brand or model names). */
  readonly label: string
  readonly group: CarGroup
  /** Overall length in metres before CAR_SCALE. */
  readonly length: number
  readonly wheel: WheelStyle
  /** Brake caliper colour on static wheels. */
  readonly caliper: number
  readonly plate: CarPlate
  /** Official livery baked into the model; traffic must render it with a white instance colour. */
  readonly fixedLivery: boolean
  /** Relative share of Guilin street traffic (weights, not normalised). */
  readonly street: number
  /** Exactly ten weighted paints, neutrals first. */
  readonly paints: readonly CarPaintSwatch[]
}

const sw = (hex: number, weight: number, name: string): CarPaintSwatch => ({hex, weight, name})

/** Neutral slots, each clearly apart in lightness or warmth: two whites, two darks, silver and three greys. */
const N = {
  pearl: [0xdfe4ec, '冷珍珠白'],
  ivory: [0xece5d8, '暖象牙白'],
  obsidian: [0x1a1d22, '曜石黑'],
  charcoal: [0x2e3540, '深炭墨灰'],
  silver: [0xc4cbd2, '液态银'],
  cement: [0x889098, '水泥灰'],
  titanium: [0x575b62, '深钛灰'],
  mocha: [0x7a7267, '暖摩卡灰'],
} as const
type NeutralKey = keyof typeof N
/** Third grey of a palette: cool deep titanium or warm mocha. */
type Tone3 = 'titanium' | 'mocha'
type Accent = readonly [number, string]

/** Neutrals then accents, each with its weight (%). */
function mix(keys: readonly NeutralKey[], nw: readonly number[], accents: readonly Accent[], aw: readonly number[]) {
  return [...keys.map((k, i) => sw(N[k][0], nw[i], N[k][1])), ...accents.map(([hex, name], i) => sw(hex, aw[i], name))]
}

/** Family / business / SUV / MPV: 7 neutrals 77 % (white 36, dark 20, silver-grey 21) + 3 accents 23 %. */
function civil(grey: Tone3, accents: readonly [Accent, Accent, Accent]): CarPaintSwatch[] {
  const keys: NeutralKey[] = ['pearl', 'ivory', 'obsidian', 'charcoal', 'silver', 'cement', grey]
  return mix(keys, [20, 16, 12, 8, 9, 7, 5], accents, [10, 8, 5])
}

/** Executive / luxury: 76 % neutrals with black leading (white 34, dark 22, silver-grey 20), deep quiet accents. */
function stately(grey: Tone3, accents: readonly [Accent, Accent, Accent]): CarPaintSwatch[] {
  const keys: NeutralKey[] = ['pearl', 'ivory', 'obsidian', 'charcoal', 'silver', grey, 'cement']
  return mix(keys, [19, 15, 14, 8, 9, 6, 5], accents, [10, 8, 6])
}

/** Character cars (micro EVs, retro hatch, sports coupe): 6 neutrals 64 % + 4 signature colours 36 %. */
function playful(grey: Tone3, accents: readonly [Accent, Accent, Accent, Accent]): CarPaintSwatch[] {
  const keys: NeutralKey[] = ['pearl', 'ivory', 'obsidian', 'silver', 'cement', grey]
  return mix(keys, [17, 14, 10, 10, 7, 6], accents, [12, 10, 8, 6])
}

/** Commercial (vans, trucks, minibus): 6 neutrals 83 % (white-led) + 4 working colours 17 %. */
function commercial(accents: readonly [Accent, Accent, Accent, Accent]): CarPaintSwatch[] {
  const keys: NeutralKey[] = ['pearl', 'ivory', 'silver', 'cement', 'titanium', 'charcoal']
  return mix(keys, [26, 18, 14, 11, 8, 6], accents, [7, 5, 3, 2])
}

/** Official liveries: ten fleet-condition multipliers on the baked colours (fresh off the line .. dusty). */
function livery(): CarPaintSwatch[] {
  const tones: readonly [number, string][] = [
    [0xffffff, '标准涂装'],
    [0xfcfcfb, '日常'],
    [0xfafaf8, '轻尘'],
    [0xf8f9fa, '雨后'],
    [0xf6f6f3, '微尘'],
    [0xf9f8f4, '暖阳'],
    [0xf4f5f6, '阴天'],
    [0xf7f6f2, '老车'],
    [0xf3f3f0, '路尘'],
    [0xfbfbfa, '新车'],
  ]
  return tones.map(([hex, name], i) => sw(hex, i === 0 ? 28 : 8, name))
}

// Accent colours (Chinese market favourites, all original names).
const A = {
  deepSea: [0x24436e, '深海蓝'],
  jujube: [0x8e292b, '枣红'],
  hazeTeal: [0x5e7f86, '雾霾青'],
  navy: [0x1f3350, '藏青蓝'],
  amberBrown: [0x5a4434, '琥珀棕'],
  forest: [0x2f4a40, '墨绿'],
  royal: [0x1e2b44, '曜石蓝'],
  garnet: [0x6e1e26, '宝石红'],
  emerald: [0x23443a, '祖母绿'],
  bay: [0x3a7fb5, '海湾蓝'],
  olive: [0x6e7a4e, '橄榄绿'],
  lava: [0xd0632b, '熔岩橙'],
  stellar: [0x2a4f86, '星际蓝'],
  aurora: [0x4f7c6c, '极光绿'],
  magma: [0xa7302c, '熔岩红'],
  iceBlue: [0x8fb4c8, '冰川蓝'],
  polar: [0x22344f, '极夜蓝'],
  celadon: [0x58776e, '青瓷绿'],
  sandGold: [0xa88f6a, '砂岩金'],
  racingRed: [0xb8262a, '竞速红'],
  racingYellow: [0xe0b23a, '竞速黄'],
  racingGreen: [0x284a3c, '赛道墨绿'],
  avocado: [0xa9b98a, '牛油果绿'],
  cheese: [0xe8cf8a, '奶酪黄'],
  britishGreen: [0x2e4a3a, '英伦绿'],
  avocadoBright: [0xb5c98f, '嫩芽绿'],
  lemon: [0xe9d77f, '柠檬黄'],
  skyTeal: [0x9cc6dd, '天青蓝'],
  milkTea: [0xd8c2a3, '奶茶色'],
  mintRound: [0xa8d3c1, '青柠绿'],
  peach: [0xe59c7c, '蜜桃橙'],
  hazeBlue: [0x8fa9c4, '雾霾蓝'],
  lime: [0xc6d88a, '青提绿'],
  sky: [0x8ec3e6, '晴空蓝'],
  butter: [0xf0dda0, '奶油黄'],
  lavaRed: [0x8c2a2a, '熔岩红'],
  sage: [0x5f6b57, '橄榄灰绿'],
  galaxy: [0x2d3f5c, '银河蓝'],
  jade: [0x2e5548, '翡翠绿'],
  champagne: [0xb9a47e, '香槟金'],
  coolBlue: [0x3a6fa3, '冷光蓝'],
  clearTeal: [0x6f8f9a, '霁青'],
  orangeSuv: [0xc2602f, '落日橙'],
  army: [0x4e5a43, '军绿'],
  desert: [0xb39a6b, '沙漠黄'],
  moss: [0x6b6e4c, '苔藓绿'],
  fogBlue: [0x6e8798, '雾蓝'],
  tundra: [0x6a7a5c, '苔原绿'],
  canyon: [0xb6743f, '峡谷橙'],
  vivid: [0x3d75b0, '活力蓝'],
  tangerine: [0xd8743a, '活力橙'],
  seaMint: [0x8dbfa8, '海盐绿'],
  deepForest: [0x26392f, '深林绿'],
  burgundy: [0x5a1f27, '勃艮第红'],
  midnight: [0x1c2a40, '午夜蓝'],
  techBlue: [0x456e95, '星云蓝'],
  spruce: [0x48675c, '云杉绿'],
  stardust: [0xa89878, '星砂金'],
  oceanDeep: [0x26405f, '深洋蓝'],
  wine: [0x6b2228, '酒红'],
  coffee: [0x5b4636, '咖啡棕'],
  sapphire: [0x2d5590, '宝石蓝'],
  chinaRed: [0xa3262a, '中国红'],
  sandal: [0x4a3a30, '檀木棕'],
  mocha: [0x6c5646, '摩卡棕'],
  freightBlue: [0x2f5c94, '货运蓝'],
  brick: [0x9a3b2e, '砖红'],
  workYellow: [0xd7a833, '工程黄'],
  workOrange: [0xd9772b, '工程橙'],
  lijiang: [0x2e6f9e, '漓江蓝'],
  hill: [0x3f7a5e, '青山绿'],
  osmanthus: [0xd9b04a, '金桂黄'],
  appleGreen: [0x5d9a4a, '苹果绿'],
} as const satisfies Record<string, Accent>

const RED = 0xc42a22

/** [label, group, length (m), wheel, plate, street share, caliper colour (default grey)] */
type Meta = readonly [string, CarGroup, number, WheelStyle, CarPlate, number, number?]

const META: Record<CarKind, Meta> = {
  sedan: ['国民紧凑三厢家轿', 'sedan', 4.46, 'twin5', 'blue', 14],
  sedan_exec: ['中大型行政商务三厢', 'sedan', 5.05, 'multi', 'blue', 5],
  sedan_lux: ['经典豪华三厢', 'sedan', 4.9, 'multi', 'blue', 3],
  sedan_sport: ['宽体纯电运动轿跑', 'sedan', 4.98, 'twin5', 'green', 3, RED],
  sedan_ev_fast: ['极简新能源溜背轿跑', 'sedan', 4.72, 'aero', 'green', 4],
  hatch_compact: ['灵动城市两厢纯电', 'sedan', 4.12, 'aero', 'green', 5],
  wagon_gt: ['猎装旅行轿跑', 'sedan', 4.95, 'twin5', 'green', 1.5, RED],
  coupe_sports: ['经典双门低趴跑车', 'sedan', 4.52, 'twin5', 'blue', 0.6, RED],
  retro_mini: ['经典复古圆灯两厢', 'micro', 3.67, 'dish', 'green', 1.5],
  micro_box: ['方盒子微型纯电', 'micro', 2.94, 'aero', 'green', 6],
  micro_round: ['圆润复古小型纯电', 'micro', 3.95, 'dish', 'green', 4],
  micro_pod: ['极简双座科技微电', 'micro', 2.88, 'aero', 'green', 2],
  suv: ['紧凑家用城市 SUV', 'suv', 4.5, 'twin5', 'green', 9],
  suv_flagship: ['星环灯全尺寸奶爸 SUV', 'suv', 5.18, 'multi', 'green', 3],
  suv_coupe: ['穹顶溜背轿跑 SUV', 'suv', 4.76, 'aero', 'green', 3],
  suv_offroad: ['方盒子硬派越野', 'suv', 4.72, 'offroad', 'blue', 1.5],
  suv_boxy_lite: ['轻越野都市方盒子', 'suv', 4.75, 'offroad', 'blue', 2],
  suv_subcompact: ['小型都市跨界 SUV', 'suv', 4.32, 'twin5', 'green', 4],
  suv_lux_full: ['全尺寸旗舰方正豪华 SUV', 'suv', 5.12, 'multi', 'blue', 1],
  suv_ev_tech: ['新能源科技分体灯 SUV', 'suv', 4.85, 'aero', 'green', 2.5],
  suv_classic: ['经典合资中级 SUV', 'suv', 4.82, 'multi', 'blue', 3],
  mpv: ['广西国民家用微面', 'mpv', 4.3, 'steel', 'blue', 6],
  mpv_exec: ['大嘴豪华商务 MPV', 'mpv', 5.22, 'multi', 'blue', 2.5],
  mpv_family: ['流线大七座家用 MPV', 'mpv', 5.08, 'aero', 'blue', 2],
  van_cargo: ['城市封闭厢式物流车', 'utility', 4.88, 'steel', 'blue', 3],
  pickup_crew: ['双排硬派乘用皮卡', 'utility', 5.28, 'offroad', 'blue', 1.5],
  pickup_util: ['市政工程工具皮卡', 'utility', 5.2, 'steel', 'blue', 0.8],
  truck: ['城配厢式轻卡', 'utility', 5.25, 'steel', 'yellow', 2],
  truck_flatbed: ['广西栏板微卡', 'utility', 4.6, 'steel', 'yellow', 2.5],
  minibus_tour: ['桂林景区观光中巴', 'utility', 5.85, 'steel', 'yellow', 1],
  taxi_ev: ['桂林新能源出租车', 'fleet', 4.46, 'aero', 'green', 6],
  taxi_ice: ['桂林燃油出租车', 'fleet', 4.46, 'twin5', 'blue', 3],
  police: ['桂林警车', 'fleet', 4.46, 'multi', 'police', 0.6],
}

const PAINTS: Record<CarKind, CarPaintSwatch[]> = {
  sedan: civil('titanium', [A.deepSea, A.jujube, A.hazeTeal]),
  sedan_exec: stately('titanium', [A.navy, A.amberBrown, A.forest]),
  sedan_lux: stately('mocha', [A.royal, A.garnet, A.emerald]),
  sedan_sport: civil('titanium', [A.bay, A.olive, A.lava]),
  sedan_ev_fast: civil('titanium', [A.stellar, A.aurora, A.magma]),
  hatch_compact: civil('mocha', [A.iceBlue, A.avocado, A.sandGold]),
  wagon_gt: civil('titanium', [A.polar, A.celadon, A.champagne]),
  coupe_sports: playful('titanium', [A.racingRed, A.bay, A.racingYellow, A.racingGreen]),
  retro_mini: playful('mocha', [A.avocado, A.cheese, A.britishGreen, A.iceBlue]),
  micro_box: playful('mocha', [A.avocadoBright, A.lemon, A.skyTeal, A.milkTea]),
  micro_round: playful('mocha', [A.milkTea, A.mintRound, A.peach, A.hazeBlue]),
  micro_pod: playful('titanium', [A.lime, A.sky, A.butter, A.tangerine]),
  suv: civil('titanium', [A.deepSea, A.lavaRed, A.sage]),
  suv_flagship: stately('mocha', [A.galaxy, A.jade, A.champagne]),
  suv_coupe: civil('titanium', [A.coolBlue, A.clearTeal, A.orangeSuv]),
  suv_offroad: civil('mocha', [A.army, A.desert, A.moss]),
  suv_boxy_lite: civil('mocha', [A.fogBlue, A.tundra, A.canyon]),
  suv_subcompact: civil('titanium', [A.vivid, A.tangerine, A.seaMint]),
  suv_lux_full: stately('titanium', [A.deepForest, A.burgundy, A.midnight]),
  suv_ev_tech: civil('titanium', [A.techBlue, A.spruce, A.stardust]),
  suv_classic: civil('mocha', [A.oceanDeep, A.wine, A.coffee]),
  mpv: civil('titanium', [A.sapphire, A.chinaRed, A.champagne]),
  mpv_exec: stately('mocha', [A.sandal, A.midnight, A.champagne]),
  // Bright, mild family tones (no dark brown on the big seven-seater).
  mpv_family: civil('mocha', [A.iceBlue, A.sandGold, A.celadon]),
  van_cargo: commercial([A.freightBlue, A.brick, A.workYellow, A.fogBlue]),
  pickup_crew: civil('titanium', [A.army, A.lava, A.deepSea]),
  pickup_util: commercial([A.workYellow, A.workOrange, A.freightBlue, A.brick]),
  truck: commercial([A.freightBlue, A.brick, A.workYellow, A.sapphire]),
  truck_flatbed: commercial([A.freightBlue, A.brick, A.workYellow, A.appleGreen]),
  minibus_tour: commercial([A.lijiang, A.hill, A.brick, A.osmanthus]),
  taxi_ev: livery(),
  taxi_ice: livery(),
  police: livery(),
}

export const CAR_CATALOG: Readonly<Record<CarKind, CarCatalogEntry>> = Object.fromEntries(
  CAR_KINDS.map(kind => {
    const [label, group, length, wheel, plate, street, caliper = 0x5b6067] = META[kind]
    const fixedLivery = group === 'fleet'
    return [kind, {kind, label, group, length, wheel, caliper, plate, fixedLivery, street, paints: PAINTS[kind]}]
  }),
) as unknown as Record<CarKind, CarCatalogEntry>

export const CAR_PALETTES: Readonly<Record<CarKind, readonly CarPaintSwatch[]>> = PAINTS

/** Fixed (never instance-tinted) tones of the car models: trims, glass, lamps, plates, fleet liveries, cargo. */
export const CAR_TONES = {
  tire: 0x1d1f22,
  liner: 0x101113,
  under: 0x16181b,
  trim: 0x26292e,
  gloss: 0x15181c,
  chrome: 0xcdd2d8,
  smoke: 0x1a1d21,
  steel: 0x8e959c,
  glassF: 0x1e2a32,
  glassS: 0x12171d,
  privacy: 0x0a0d11,
  mirror: 0xa9bfcb,
  led: 0xebf4ff,
  halogen: 0xffe8ba,
  tail: 0xc8161d,
  brake: 0xe41f1a,
  amber: 0xff8c1a,
  reverse: 0xefeee8,
  plateBlue: 0x1f4f9e,
  plateGreenTop: 0xd0e0d4,
  plateGreenMid: 0x8bc09a,
  plateGreen: 0x2ba45b,
  plateYellow: 0xd4a634,
  plateWhite: 0xf3f3f0,
  plateFrame: 0xe8eaec,
  plateBlack: 0x15171a,
  plateInk: 0xf4f6f8,
  plateInkDark: 0x2a2e33,
  plateRed: 0xc22a25,
  taxiBlue: 0x1f5db8,
  taxiSilver: 0xc2c7cc,
  taxiYellow: 0xf2b632,
  taxiRed: 0x842225,
  cream: 0xe8e0cc,
  roofCream: 0xebe5d5,
  signShell: 0xf4f4f0,
  signGreen: 0x16e266,
  signRed: 0xf2321e,
  policeWhite: 0xf2f2ee,
  policeBlue: 0x1f4f9c,
  policeRed: 0xe8342e,
  policeLamp: 0x2f62e8,
  cargo: 0xd9dcdc,
  cargoRib: 0xb3b8bb,
  jade: 0x2f7d6e,
  stripeBlue: 0x2357a8,
  bedLiner: 0x2b2e32,
  guard: 0x1b1e22,
  skid: 0xb8bdc2,
  toolGrey: 0x4a4f55,
  acWhite: 0xe7e9e8,
  beacon: 0xffa21a,
  tarp: 0x2f6a8a,
  rope: 0xd8cfa8,
}

/** Plate text per plate kind (original stroke font, `PLATE_GLYPHS`): 桂C, separator dot, then the serial. */
export const PLATE_TEXT: Readonly<Record<CarPlate, string>> = {
  blue: '桂C·D3851',
  green: '桂C·D38561',
  yellow: '桂C·T3681',
  police: '桂C·1381警',
}

/** Weighted pick from a list by a caller-supplied u in [0, 1). */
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

/** Paint for one car of `kind` from its 10-colour palette; `u` is a 0..1 draw from the caller's random stream. */
export function pickCarPaint(kind: CarKind, u: number): CarPaintSwatch {
  return weighted(CAR_PALETTES[kind], s => s.weight, u)
}

/** Instance colour for traffic: fixed liveries always render with the white multiplier. */
export function carPaintHex(kind: CarKind, u: number): number {
  return CAR_CATALOG[kind].fixedLivery ? 0xffffff : pickCarPaint(kind, u).hex
}

/** Street mix pick (weights from `street`); `only` restricts the candidates (e.g. civilian kinds). */
export function pickCarKind(u: number, only?: (e: CarCatalogEntry) => boolean): CarKind {
  const list = CAR_KINDS.map(k => CAR_CATALOG[k]).filter(e => !only || only(e))
  return weighted(list, e => e.street, u).kind
}
