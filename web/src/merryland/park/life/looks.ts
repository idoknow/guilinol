/**
 * 园区游客外观表（look 0–255，建园时算一次，不进每帧）：肤色 8 档加权、整套搭配库、身高胖瘦个体差、季节。
 *
 * - 肤色：mesh.ts SKIN_TONES 8 档（0–4 同主城，5 瓷白 / 6 深小麦 / 7 黝黑追加在尾）；按桂林景区人群加权：
 *   大多数东亚常见肤色，一部分晒黑，偶有外国游客（瓷白 + 浅发 / 黝黑）。老人偏晒黑一档。
 * - 搭配库 FITS（69 套）：上衣 + 下装同时抽（不再各自独立随机），按性别 / 年龄段 / 季节过滤；
 *   配色只用「同色系」或「中性色 + 一个点缀色」，深浅对比合理。下装颜色对长裤 / 短裤 / 裙子都成立。
 * - 轮廓愿望（kind：长裤 / 短裤 / 裙；acc：帽 / 包）按季节、年龄、性别抽，供 glol-proto-b matchProtoTemplate 挑同轮廓模板。
 * - 季节同主城 traffic/street-wardrobe.ts streetSeason（北京时间 5–9 月短袖、12–2 月外套、其余长袖）；
 *   只抄规则、不 import 主城模块。?verify 下可用 ?mldSeason=short|long|outer 指定（验收截图用）。
 * - 基线模式（rich = false）上衣下装仍按旧 12 套 OUTFITS 抽（主城同款配色），肤色 / 胖瘦同新表。
 */
import * as THREE from 'three'
import {HAT_TONES, TONE_STRIDE} from './mesh.ts'

export type ParkSeason = 'short' | 'long' | 'outer'
const SEASONS: readonly ParkSeason[] = ['short', 'long', 'outer']

/** 当前季节（同主城 streetSeason）；?verify&mldSeason=… 可覆盖。 */
export function parkSeason(ts = Date.now()): ParkSeason {
  if (typeof location !== 'undefined' && /[?&]verify\b/.test(location.search)) {
    const s = new URLSearchParams(location.search).get('mldSeason')
    if (s === 'short' || s === 'long' || s === 'outer') return s
  }
  const month = new Date(ts + 8 * 3600_000).getUTCMonth() + 1
  return month >= 5 && month <= 9 ? 'short' : month === 12 || month <= 2 ? 'outer' : 'long'
}

/** 下装轮廓：0 长裤 / 1 短裤（含五分） / 2 半裙。 */
export const KIND_PANTS = 0
export const KIND_SHORTS = 1
export const KIND_SKIRT = 2
/** 配饰位：1 帽 / 2 包。 */
export const ACC_HAT = 1
export const ACC_BAG = 2

export interface Looks {
  readonly shirt: Float32Array
  readonly pants: Float32Array
  readonly scale: Float32Array
  /** AGES 下标：0 学生 / 1 青年 / 2 中年 / 3 老人 / 4 儿童。 */
  readonly age: Uint8Array
  /** 性别（0 男 / 1 女）：原型模板按性别 + 年龄匹配用。 */
  readonly sex: Uint8Array
  /** 体型横向系数（实例矩阵 xz 缩放）：年龄基准 × 个体胖瘦。 */
  readonly girth: Float32Array
  /** 想要的下装轮廓（KIND_*）与配饰位（ACC_*）：模板匹配同分时优先。 */
  readonly kind: Uint8Array
  readonly acc: Uint8Array
  /** 肤色档（SKIN_TONES 下标，统计用）。 */
  readonly skin: Uint8Array
  /** 本表所用搭配（FITS 下标；基线模式为 -1）。 */
  readonly fit: Int16Array
  readonly season: ParkSeason
}

// ── 基线（rich = false）：主城 12 套 ──────────────────────────────────────

/**
 * 主城路人穿搭（lib/avatar.ts lookPalette 的上衣 / 下装，按 traffic/crowd.ts 的年龄档抽）。只抄色值。
 * 顺序：basic sport outdoor chinese office campus hoodie shell denim plaid knit track。
 */
const OUTFITS: readonly (readonly [top: number, bottom: number])[] = [
  [0xe9e7e1, 0x2a2c30],
  [0xeeeae0, 0x50545a],
  [0x728795, 0xa89a7d],
  [0xa5bfce, 0x44484c],
  [0xacb8a7, 0x575859],
  [0xe6e6df, 0x536e90],
  [0x9b9d99, 0x66654f],
  [0x3f5a4c, 0x4a4d50],
  [0x6f8fae, 0x26282c],
  [0x9a3f35, 0xb8aa8a],
  [0xd8cab0, 0x4d6a8c],
  [0x28344a, 0x28344a],
]
// 不用 enum：单测走 node --experimental-strip-types，不支持 enum。
const Look = {
  basic: 0,
  sport: 1,
  outdoor: 2,
  chinese: 3,
  office: 4,
  campus: 5,
  hoodie: 6,
  shell: 7,
  denim: 8,
  plaid: 9,
  knit: 10,
  track: 11,
} as const
type Weights = readonly (readonly [number, number])[]
/** 年龄档（traffic/crowd.ts AGE_PROFILES）+ 园区多出的小孩。身高为实例缩放区间。 */
export const AGES: readonly {
  w: number
  looks: Weights
  height: readonly [number, number]
  grey: boolean
  girth: number
}[] = [
  {
    w: 2,
    looks: [
      [Look.campus, 6],
      [Look.track, 3],
      [Look.sport, 3],
      [Look.hoodie, 2],
    ],
    height: [0.86, 0.93],
    grey: false,
    girth: 0.96,
  },
  {
    w: 4,
    looks: [
      [Look.hoodie, 5],
      [Look.shell, 4],
      [Look.denim, 5],
      [Look.plaid, 4],
      [Look.sport, 3],
      [Look.track, 3],
      [Look.basic, 2],
      [Look.knit, 2],
    ],
    height: [0.98, 1.04],
    grey: false,
    girth: 1,
  },
  {
    w: 3,
    looks: [
      [Look.office, 5],
      [Look.basic, 4],
      [Look.knit, 3],
      [Look.plaid, 3],
      [Look.outdoor, 4],
      [Look.chinese, 2],
    ],
    height: [0.96, 1.01],
    grey: false,
    girth: 1.07,
  },
  {
    w: 2,
    looks: [
      [Look.chinese, 5],
      [Look.knit, 4],
      [Look.basic, 3],
      [Look.outdoor, 3],
    ],
    height: [0.92, 0.97],
    grey: true,
    girth: 1.05,
  },
  {
    w: 1.6,
    looks: [
      [Look.sport, 4],
      [Look.track, 3],
      [Look.campus, 2],
      [Look.hoodie, 2],
    ],
    height: [0.6, 0.67],
    grey: false,
    girth: 0.96,
  },
]

// ── 肤色 / 发色 ───────────────────────────────────────────────────────────

/**
 * 肤色档权重（SKIN_TONES 下标，按深浅排：5 瓷白 < 0 白皙 < 1 浅 < 2 自然 < 3 小麦 < 4 健康深 < 6 深小麦 < 7 黝黑）。
 * 合计 100：瓷白 6 / 白皙 16 / 浅 24 / 自然 20 / 小麦 15 / 健康深 10 / 深小麦 6 / 黝黑 3。
 */
export const SKIN_WEIGHTS: Weights = [
  [5, 6],
  [0, 16],
  [1, 24],
  [2, 20],
  [3, 15],
  [4, 10],
  [6, 6],
  [7, 3],
]
/** 深浅顺序（老人晒黑一档用）。 */
const SKIN_ORDER = [5, 0, 1, 2, 3, 4, 6, 7] as const
/** 主城路人发色抽样（randomPasserby）；瓷白档另有四成浅发（HAIR_TONES 7 深金棕）。 */
const HAIR_PICK = [0, 0, 0, 1, 1, 2, 3] as const
const HAIR_LIGHT = 7

// ── 搭配库 ────────────────────────────────────────────────────────────────

/** 中性下装色（对长裤 / 短裤 / 裙都成立）。 */
const B = {
  black: 0x26282c,
  char: 0x3d434c,
  navy: 0x2b344a,
  indigo: 0x34465f,
  denim: 0x4d6a8c,
  light: 0x7f99b5,
  khaki: 0xa89a7d,
  beige: 0xc9b99a,
  cream: 0xe2dac8,
  olive: 0x5a5e45,
  brown: 0x6b5543,
  grey: 0x7c7f83,
  camel: 0xa9825a,
} as const

interface Fit {
  readonly top: number
  readonly bottom: number
  /** 0 男 / 1 女 / 2 不限。 */
  readonly sex: number
  /** 年龄位：1 << AGES 下标。 */
  readonly ages: number
  /** 季节位：1 短袖 / 2 长袖 / 4 外套。 */
  readonly seasons: number
  readonly w: number
}
const AGE_BIT: Record<string, number> = {S: 1, Y: 2, M: 4, E: 8, K: 16}
const SEASON_BIT: Record<string, number> = {s: 1, l: 2, o: 4}
const bits = (s: string, map: Record<string, number>) => [...s].reduce((m, c) => m | (map[c] ?? 0), 0)
/** fit(上衣, 下装, 'm'|'f'|'u', 年龄 'SYMEK', 季节 'slo', 权重)。点缀色权重压低。 */
const fit = (top: number, bottom: number, sex: 'm' | 'f' | 'u', ages: string, seasons: string, w = 1): Fit => ({
  top,
  bottom,
  sex: sex === 'm' ? 0 : sex === 'f' ? 1 : 2,
  ages: bits(ages, AGE_BIT),
  seasons: bits(seasons, SEASON_BIT),
  w,
})

/**
 * 69 套：上衣 + 下装一起抽。外套季（冬）深浅夹克各半：藏青 / 炭灰 / 驼色 / 米白 / 浅灰羽绒 / 冲锋衣蓝绿，红羽绒、芥末黄点缀；
 * 长袖季卫衣 / 针织 / 衬衫；短袖季白灰浅色 T、Polo、亚麻衫。儿童色彩最亮，老人最素。
 */
export const FITS: readonly Fit[] = [
  // 外套季
  fit(0x2f3a52, B.khaki, 'u', 'YME', 'o', 1),
  fit(0x3b3f45, B.light, 'm', 'YM', 'o', 0.9),
  fit(0x232528, B.beige, 'u', 'SY', 'o', 0.8),
  fit(0xa9825a, B.black, 'f', 'YM', 'o', 1.3),
  fit(0x5d6448, B.beige, 'm', 'YM', 'o'),
  fit(0x6e2f35, B.cream, 'f', 'ME', 'o'),
  fit(0xe6dccb, B.denim, 'f', 'SY', 'o', 1.3),
  fit(0xcfc3ad, B.brown, 'f', 'YM', 'o', 1.2),
  fit(0x34503f, B.khaki, 'm', 'ME', 'o'),
  fit(0xb23b34, B.black, 'u', 'YME', 'o', 0.8),
  fit(0xc89b3c, B.indigo, 'u', 'SYK', 'o', 0.7),
  fit(0x8fb3d1, B.navy, 'u', 'SK', 'o', 0.8),
  fit(0xe3a4b4, B.cream, 'f', 'SK', 'o', 0.7),
  fit(0x56739a, B.black, 'u', 'SY', 'o'),
  fit(0x8a8d90, B.black, 'u', 'SYME', 'o'),
  fit(0xc49a9a, B.beige, 'f', 'YM', 'o', 1),
  fit(0x2f6b6a, B.char, 'u', 'YME', 'o', 0.9),
  fit(0x2f5da8, B.black, 'u', 'ME', 'o', 0.6),
  fit(0x5b4031, B.light, 'm', 'ME', 'o', 0.8),
  fit(0xefe9dc, B.camel, 'f', 'YME', 'o', 1.1),
  fit(0xd2753a, B.navy, 'u', 'K', 'o', 0.6),
  fit(0xb5a37f, B.navy, 'm', 'YME', 'o', 1.2),
  fit(0xc9cbcd, B.black, 'u', 'SYM', 'o'),
  fit(0x9fb2c4, B.char, 'f', 'SYM', 'o', 0.8),
  fit(0x232528, B.camel, 'f', 'Y', 'o', 0.8),
  // 长袖季
  fit(0x9b9d99, B.black, 'u', 'SY', 'l', 1.3),
  fit(0xeeeae2, B.denim, 'u', 'SYM', 'l', 1.3),
  fit(0x9aab93, B.cream, 'f', 'YM', 'l'),
  fit(0x34405a, B.khaki, 'm', 'YME', 'l', 1.2),
  fit(0xd8cab0, B.indigo, 'u', 'YM', 'l'),
  fit(0x9a4a3a, B.beige, 'u', 'YM', 'l', 0.6),
  fit(0xa9c0d6, B.navy, 'm', 'ME', 'l'),
  fit(0xd0a447, B.black, 'f', 'SY', 'l', 0.5),
  fit(0x3f5a4c, B.grey, 'm', 'Y', 'l'),
  fit(0xdcaab0, B.light, 'f', 'SYK', 'l', 0.7),
  fit(0x45494f, B.light, 'm', 'SY', 'l'),
  fit(0xe6dccb, B.brown, 'f', 'ME', 'l'),
  fit(0x6c7253, B.black, 'u', 'Y', 'l', 0.8),
  fit(0xe9c24a, B.denim, 'u', 'K', 'l', 0.7),
  fit(0xc9453a, B.navy, 'u', 'K', 'l', 0.6),
  fit(0xb69a76, B.char, 'm', 'ME', 'l'),
  fit(0xb07a6a, B.char, 'f', 'E', 'l', 0.8),
  fit(0x5c86b8, B.khaki, 'u', 'K', 'l', 0.7),
  // 短袖季
  fit(0xf0ece4, B.black, 'u', 'SYM', 's', 1.4),
  fit(0xf0ece4, B.denim, 'u', 'SYMEK', 's', 1.3),
  fit(0x26282c, B.light, 'u', 'SY', 's', 1.1),
  fit(0xb5cbe0, B.beige, 'u', 'YME', 's'),
  fit(0xa7b99f, B.cream, 'f', 'YM', 's'),
  fit(0xeed58a, B.denim, 'f', 'SYK', 's', 0.6),
  fit(0xe0786a, B.cream, 'f', 'YK', 's', 0.5),
  fit(0x2f3a52, B.khaki, 'm', 'ME', 's', 1.1),
  fit(0xa3a5a6, B.black, 'm', 'SY', 's'),
  fit(0xefc4c4, B.light, 'f', 'SYK', 's', 0.7),
  fit(0x7a7f5c, B.beige, 'm', 'Y', 's', 0.8),
  fit(0x8fb3d1, B.navy, 'u', 'SK', 's', 0.8),
  fit(0xd9ccb2, B.brown, 'u', 'ME', 's'),
  fit(0xb6d6c4, B.navy, 'f', 'YK', 's', 0.6),
  fit(0xc0684a, B.cream, 'u', 'Y', 's', 0.5),
  fit(0xf3f1ec, B.navy, 'm', 'ME', 's'),
  fit(0x7a3238, B.khaki, 'm', 'ME', 's', 0.7),
  fit(0xc8433a, B.black, 'u', 'SK', 's', 0.5),
  fit(0xbcb3c6, B.cream, 'f', 'YM', 's', 0.6),
  fit(0x5d8a5a, B.khaki, 'u', 'SK', 's', 0.6),
  fit(0xebe3d2, B.olive, 'm', 'ME', 's'),
  fit(0xc7c9cb, B.indigo, 'f', 'ME', 's'),
  fit(0x6f8fae, B.beige, 'u', 'YM', 's'),
  fit(0xe39445, B.denim, 'u', 'K', 's', 0.5),
  // 四季百搭
  fit(0x8f9194, B.black, 'u', 'SYMEK', 'slo'),
  fit(0x2c3448, B.khaki, 'u', 'SYME', 'slo'),
]

/** 轮廓愿望：下装（短袖季短裤 / 裙多，冬季几乎全长裤）与帽包概率，[年龄][季节]。 */
const KIND_P: Record<ParkSeason, {shorts: number; skirt: number}> = {
  short: {shorts: 0.42, skirt: 0.3},
  long: {shorts: 0.05, skirt: 0.18},
  outer: {shorts: 0, skirt: 0.06},
}

function pickWeighted<T>(table: readonly (readonly [T, number])[], u: number): T {
  let total = 0
  for (const [, w] of table) total += w
  let left = u * total
  for (const [key, w] of table) {
    left -= w
    if (left < 0) return key
  }
  return table[table.length - 1][0]
}

/** 搭配候选（按性别 / 年龄 / 季节过滤，结果缓存）。 */
const fitCache = new Map<string, readonly (readonly [number, number])[]>()
function fitsFor(sex: number, ai: number, season: ParkSeason): readonly (readonly [number, number])[] {
  const key = `${sex}|${ai}|${season}`
  let hit = fitCache.get(key)
  if (!hit) {
    const sb = 1 << SEASONS.indexOf(season)
    const ab = 1 << ai
    hit = FITS.map((f, i) => [i, f.w] as const).filter(([i]) => {
      const f = FITS[i]
      return (f.sex === 2 || f.sex === sex) && (f.ages & ab) !== 0 && (f.seasons & sb) !== 0
    })
    fitCache.set(key, hit)
  }
  return hit
}

/** 逐 look 散列流（同一 look 每次同结果；与年龄 / 性别 / 身高所用的主哈希独立）。 */
function lookRng(look: number): () => number {
  let h = Math.imul(look + 0x2c1b, 0x85ebca6b) >>> 0
  return () => {
    h = (h + 0x6d2b79f5) >>> 0
    let t = Math.imul(h ^ (h >>> 15), 1 | h)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

export function buildLooks(rich = false, season: ParkSeason = parkSeason()): Looks {
  const shirt = new Float32Array(256 * 4)
  const pants = new Float32Array(256 * 4)
  const scale = new Float32Array(256)
  const ageOf = new Uint8Array(256)
  const sexOf = new Uint8Array(256)
  const girthOf = new Float32Array(256)
  const kindOf = new Uint8Array(256)
  const accOf = new Uint8Array(256)
  const skinOf = new Uint8Array(256)
  const fitOf = new Int16Array(256).fill(-1)
  const ageTable = AGES.map((a, i) => [i, a.w] as const)
  const c = new THREE.Color()
  for (let look = 0; look < 256; look++) {
    // 年龄 / 性别 / 身高 / 基线配色沿用原哈希位（talk/pick.ts 复刻了这套哈希给说话人定年龄性别，勿改）
    let h = Math.imul(look + 0x51, 0x9e3779b1) >>> 0
    h ^= h >>> 15
    h = Math.imul(h, 0x85ebca6b) >>> 0
    h ^= h >>> 13
    const u = (b: number, n: number) => ((h >>> b) % n) / n
    const r = lookRng(look)
    const ai = pickWeighted(ageTable, u(0, 997))
    const age = AGES[ai]
    const female = (h >>> 22) & 1
    ageOf[look] = ai
    sexOf[look] = female
    let top: number, bottom: number
    if (rich) {
      const fi = pickWeighted(fitsFor(female, ai, season), r())
      fitOf[look] = fi
      top = FITS[fi].top
      bottom = FITS[fi].bottom
    } else {
      ;[top, bottom] = OUTFITS[pickWeighted(age.looks, u(3, 991))]
    }
    // 同款也略有深浅（±6%），一群人站一起不像复制粘贴。
    const shade = 0.94 + u(7, 13) * 0.12
    let skin = pickWeighted(SKIN_WEIGHTS, r())
    // 老人常年户外：三成晒黑一档。
    if (age.grey && r() < 0.3)
      skin = SKIN_ORDER[Math.min(SKIN_ORDER.length - 1, SKIN_ORDER.indexOf(skin as (typeof SKIN_ORDER)[number]) + 1)]
    skinOf[look] = skin
    const hairU = r()
    const hair = age.grey
      ? 4 + Math.floor(hairU * 3)
      : skin === 5 && hairU < 0.4
        ? HAIR_LIGHT
        : HAIR_PICK[Math.floor(hairU * HAIR_PICK.length)]
    c.setHex(top).multiplyScalar(shade)
    shirt.set([c.r, c.g, c.b, skin + TONE_STRIDE * hair], look * 4)
    // 基线模式中圈色块三成戴遮阳帽（原型模式帽子在模板几何里，色块不画帽）。
    const hat = !rich && (h >>> 16) % 10 < 3 ? (h >>> 19) % HAT_TONES.length : -1
    const hatU = r()
    c.setHex(bottom).multiplyScalar(shade)
    pants.set([c.r, c.g, c.b, hat], look * 4)
    // 轮廓愿望：老人不穿短裤 / 裙（夏天男老人偶尔五分裤）。
    const kp = KIND_P[season]
    const ku = r()
    const shortsP = ai === 3 ? (female ? 0 : kp.shorts * 0.35) : kp.shorts
    const skirtP = female && ai !== 3 ? kp.skirt : 0
    kindOf[look] = ku < skirtP ? KIND_SKIRT : ku < skirtP + shortsP ? KIND_SHORTS : KIND_PANTS
    const hatP = season === 'short' ? (ai === 2 || ai === 3 ? 0.32 : 0.22) : ai === 2 || ai === 3 ? 0.2 : 0.08
    const bagP = ai === 1 || ai === 2 ? (female ? 0.45 : 0.25) : ai === 3 ? 0.15 : 0.05
    accOf[look] = (hatU < hatP ? ACC_HAT : 0) | (r() < bagP ? ACC_BAG : 0)
    // 个体胖瘦：年龄基准 × 0.93–1.09，一成偏壮（至 1.16）；儿童收窄。
    const gu = r()
    const spread = ai === 4 ? 0.5 : 1
    girthOf[look] = age.girth * (1 + spread * (gu < 0.1 ? 0.09 + gu * 0.7 : -0.07 + ((gu - 0.1) / 0.9) * 0.16))
    scale[look] = (age.height[0] + u(23, 7) * (age.height[1] - age.height[0])) * (female ? 0.96 : 1)
  }
  return {
    shirt,
    pants,
    scale,
    age: ageOf,
    sex: sexOf,
    girth: girthOf,
    kind: kindOf,
    acc: accOf,
    skin: skinOf,
    fit: fitOf,
    season,
  }
}
