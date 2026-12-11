/**
 * 漓尚服饰色库：程序化目录（fashion/*.ts）与街拍局评分共用。纯数据，无依赖，Node 单测可直接导入。
 * 色名取传统色与桂林风物，色值按画面里的布料实测调过（太亮的白/太黑的黑在衣服着色器里会糊）。
 */

export type ColorFamily = 'warm' | 'cool' | 'neutral' | 'earth'

export interface FashionColor {
  readonly key: string
  readonly name: string
  readonly hex: string
  readonly family: ColorFamily
}

const c = (key: string, name: string, hex: string, family: ColorFamily): FashionColor =>
  Object.freeze({key, name, hex, family})

export const FASHION_COLORS: readonly FashionColor[] = Object.freeze([
  // 中性
  c('snow', '雪白', '#efeee8', 'neutral'),
  c('rice', '米白', '#e8e1d0', 'neutral'),
  c('ivory', '象牙', '#ece3cc', 'neutral'),
  c('oat', '燕麦', '#d5c8ae', 'neutral'),
  c('silver', '银灰', '#c0c3c2', 'neutral'),
  c('mist', '雾灰', '#a4a8aa', 'neutral'),
  c('smoke', '烟灰', '#75787a', 'neutral'),
  c('char', '炭灰', '#4a4e53', 'neutral'),
  c('graphite', '石墨', '#35383c', 'neutral'),
  c('ink', '乌黑', '#222427', 'neutral'),
  // 大地
  c('khaki', '卡其', '#b19c75', 'earth'),
  c('sand', '沙岩', '#c4ae88', 'earth'),
  c('camel', '驼色', '#a8814f', 'earth'),
  c('caramel', '焦糖', '#985d34', 'earth'),
  c('cocoa', '可可', '#5d4334', 'earth'),
  c('ochre', '赭石', '#9e6c40', 'earth'),
  c('tea', '茶褐', '#6e5742', 'earth'),
  c('olive', '橄榄', '#6c6b40', 'earth'),
  c('army', '军绿', '#555b40', 'earth'),
  c('moss', '苔绿', '#74805f', 'earth'),
  // 暖
  c('brick', '砖红', '#a2483b', 'warm'),
  c('cinnabar', '朱砂', '#bd4231', 'warm'),
  c('wine', '酒红', '#6c2c34', 'warm'),
  c('rouge', '胭脂', '#b14a5b', 'warm'),
  c('persimmon', '柿橙', '#d0703b', 'warm'),
  c('coral', '珊瑚', '#dd826c', 'warm'),
  c('lotus', '藕粉', '#cfa49c', 'warm'),
  c('apricot', '杏色', '#e6c49f', 'warm'),
  c('turmeric', '姜黄', '#d4a03e', 'warm'),
  c('osmanthus', '桂花金', '#e0b445', 'warm'),
  c('mustard', '芥末', '#b79a3a', 'warm'),
  c('cream', '奶油黄', '#ecdba3', 'warm'),
  // 冷
  c('navy', '藏青', '#27334d', 'cool'),
  c('indigo', '靛蓝', '#35497a', 'cool'),
  c('dai', '黛蓝', '#3e5169', 'cool'),
  c('haze', '雾霾蓝', '#7d93aa', 'cool'),
  c('sky', '天青', '#9fc0d2', 'cool'),
  c('lake', '湖蓝', '#2f7e98', 'cool'),
  c('lijiang', '漓江青', '#21998c', 'cool'),
  c('bamboo', '竹青', '#87a293', 'cool'),
  c('mint', '薄荷', '#b6d5c3', 'cool'),
  c('forest', '墨绿', '#2e4a3f', 'cool'),
  c('pine', '松绿', '#3f6b56', 'cool'),
  c('celadon', '青瓷', '#a9c4b3', 'cool'),
  c('lilac', '丁香', '#a99bb7', 'cool'),
  c('dusk', '暮紫', '#6f6380', 'cool'),
  // 牛仔洗水（下装专用）
  c('raw', '原色', '#2b3a5e', 'cool'),
  c('midwash', '中蓝', '#4b6690', 'cool'),
  c('lightwash', '浅蓝', '#86a0c3', 'cool'),
  c('icewash', '冰蓝', '#aec2da', 'cool'),
  c('blackwash', '灰黑', '#3b3d42', 'neutral'),
  c('greywash', '雪花灰', '#7b8088', 'neutral'),
])

export const FASHION_COLORS_BY_KEY: Readonly<Record<string, FashionColor>> = Object.freeze(
  Object.fromEntries(FASHION_COLORS.map(color => [color.key, color])),
)

/** 款式色盘：每款从对应色盘里按种子抽配色。 */
export const COLOR_POOLS = Object.freeze({
  basic: ['snow', 'rice', 'oat', 'mist', 'char', 'ink', 'navy', 'olive', 'khaki', 'wine', 'haze', 'camel'],
  soft: ['snow', 'rice', 'apricot', 'lotus', 'sky', 'mint', 'cream', 'haze', 'oat', 'coral', 'lilac', 'celadon'],
  earth: ['caramel', 'cocoa', 'ochre', 'mustard', 'wine', 'forest', 'olive', 'camel', 'rice', 'brick', 'tea', 'navy'],
  tech: [
    'ink',
    'graphite',
    'char',
    'army',
    'lijiang',
    'lake',
    'persimmon',
    'mist',
    'silver',
    'moss',
    'navy',
    'turmeric',
  ],
  guochao: [
    'ink',
    'navy',
    'cinnabar',
    'wine',
    'bamboo',
    'forest',
    'osmanthus',
    'dai',
    'rice',
    'rouge',
    'celadon',
    'pine',
  ],
  street: [
    'ink',
    'snow',
    'char',
    'persimmon',
    'osmanthus',
    'lijiang',
    'army',
    'wine',
    'lake',
    'brick',
    'sand',
    'coral',
  ],
  commute: ['snow', 'rice', 'haze', 'sky', 'mist', 'char', 'navy', 'camel', 'oat', 'graphite', 'dai', 'celadon'],
  sport: [
    'ink',
    'snow',
    'mist',
    'navy',
    'lake',
    'persimmon',
    'cinnabar',
    'lijiang',
    'mint',
    'char',
    'turmeric',
    'forest',
  ],
  denim: ['raw', 'midwash', 'lightwash', 'icewash', 'blackwash', 'greywash', 'indigo'],
  trouser: ['ink', 'char', 'graphite', 'navy', 'khaki', 'sand', 'olive', 'camel', 'oat', 'mist', 'rice', 'cocoa'],
  suiting: ['char', 'graphite', 'mist', 'navy', 'camel', 'ivory', 'ink', 'tea', 'dai', 'oat'],
  linen: ['oat', 'sand', 'moss', 'rice', 'ochre', 'celadon', 'snow', 'khaki', 'bamboo', 'lotus'],
  cord: ['caramel', 'cocoa', 'olive', 'mustard', 'navy', 'wine', 'oat', 'forest', 'ochre'],
  // 市井系列：街坊长辈的沉稳色、校园的浅亮色、菜市口的鲜亮色
  elder: ['oat', 'tea', 'dai', 'haze', 'char', 'camel', 'wine', 'khaki', 'smoke', 'ivory', 'pine', 'cocoa'],
  campus: ['snow', 'sky', 'mint', 'cream', 'navy', 'coral', 'lilac', 'mist', 'celadon', 'apricot', 'lake', 'osmanthus'],
  market: [
    'cinnabar',
    'lake',
    'mustard',
    'rouge',
    'persimmon',
    'lijiang',
    'indigo',
    'olive',
    'rice',
    'snow',
    'ink',
    'brick',
  ],
} as const)
export type ColorPoolKey = keyof typeof COLOR_POOLS

/** sRGB hex → [h 0..360, s 0..1, l 0..1]。 */
export function hexToHsl(hex: string): [number, number, number] {
  const n = parseInt(hex.slice(1), 16)
  const r = ((n >> 16) & 255) / 255,
    g = ((n >> 8) & 255) / 255,
    b = (n & 255) / 255
  const max = Math.max(r, g, b),
    min = Math.min(r, g, b)
  const l = (max + min) / 2
  if (max === min) return [0, 0, l]
  const d = max - min
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min)
  const h = max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4
  return [h * 60, s, l]
}

/** 感知明度 0..1（Rec.709 系数）。 */
export function lumaOfHex(hex: string): number {
  const n = parseInt(hex.slice(1), 16)
  return (0.2126 * ((n >> 16) & 255) + 0.7152 * ((n >> 8) & 255) + 0.0722 * (n & 255)) / 255
}

/** 按 k 缩放 sRGB 分量（与 catalog 的 '~k' 色调写法一致，界面预览用）。 */
export function scaleHex(hex: string, k: number): string {
  const n = parseInt(hex.slice(1), 16)
  const ch = (shift: number) => Math.max(0, Math.min(255, Math.round(((n >> shift) & 255) * k)))
  return `#${((ch(16) << 16) | (ch(8) << 8) | ch(0)).toString(16).padStart(6, '0')}`
}

/** 确定性 PRNG（mulberry32）。目录必须逐字节可复现：服务端按同一份目录核价。 */
export function seeded(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

export function hashString(s: string): number {
  let h = 2166136261
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619)
  return h >>> 0
}

/** 从数组里按种子不放回地取 n 个（保持确定性）。 */
export function pickN<T>(list: readonly T[], n: number, rnd: () => number): T[] {
  const pool = [...list]
  const out: T[] = []
  while (out.length < n && pool.length) out.push(pool.splice(Math.floor(rnd() * pool.length), 1)[0])
  return out
}
