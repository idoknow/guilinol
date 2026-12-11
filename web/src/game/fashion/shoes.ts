/**
 * 漓尚服饰鞋履：鞋型（ShoeKind）决定布料着色器在鞋面（clothZone 3）画的结构——包头、侧标、鞋带区、
 * 中底带、缝线、松紧布、千层底——全是 uniform，换鞋不重编着色器、不加几何。配色按鞋型给规则，不乱撞。
 */
import type {OutfitStyleTag, ShoeCraft, ShoeKind} from '../catalog'
import {FASHION_COLORS_BY_KEY, hashString, lumaOfHex, pickN, scaleHex, seeded} from './palette'
import {nameSeries, priceTier, roundPrice, spread} from './shared'
import type {GeneratedPiece} from './tops'

interface ShoeFamily {
  readonly key: string
  readonly noun: string
  readonly style: OutfitStyleTag
  readonly kind: ShoeKind
  readonly price: number
  readonly uppers: readonly string[]
  /** 鞋面结构配色：tonal 同色压暗 / contrast 撞色 / white 白色包头与围条 / stitch 黄线 / gore 深色松紧布 */
  readonly trim: 'tonal' | 'contrast' | 'white' | 'stitch' | 'gore'
  readonly soles: readonly string[]
  readonly vars: readonly (readonly [adj: string, lift: number, add: number])[]
  readonly blurb: string
}

const WHITE = '#f1eee6',
  CREAM = '#e4d9c1',
  GUM = '#a8743f',
  BLACK = '#232427',
  LEATHER = '#4a3224',
  CORK = '#c9b08a'
const BRIGHT = ['#21998c', '#c0412f', '#e0b445', '#2c3a5c', '#2f7e98', '#d0703b'] as const

export const SHOE_FAMILIES: readonly ShoeFamily[] = [
  {
    key: 'court',
    noun: '板鞋',
    style: 'street',
    kind: 'court',
    price: 229,
    uppers: ['snow', 'rice', 'ink', 'navy', 'forest', 'osmanthus', 'sky', 'wine', 'lotus'],
    trim: 'contrast',
    soles: [WHITE, GUM, CREAM],
    vars: [
      ['经典', 0.3, 0],
      ['厚底', 0.62, 40],
    ],
    blurb: '翻毛皮面拼接，鞋头包边、侧面漓水波纹标与后跟提片',
  },
  {
    key: 'hightop',
    noun: '高帮帆布鞋',
    style: 'street',
    kind: 'hightop',
    price: 179,
    uppers: ['ink', 'snow', 'rice', 'cinnabar', 'navy', 'army', 'haze', 'mustard'],
    trim: 'white',
    soles: [WHITE, CREAM],
    vars: [['经典', 0.38, 0]],
    blurb: '高帮帆布鞋面，橡胶包头与白色围条、内侧圆标',
  },
  {
    key: 'hoop',
    noun: '篮球鞋',
    style: 'sport',
    kind: 'hoop',
    price: 399,
    uppers: ['snow', 'ink', 'cinnabar', 'lake', 'wine', 'osmanthus', 'lijiang'],
    trim: 'contrast',
    soles: [WHITE, BLACK],
    vars: [['高帮', 0.48, 0]],
    blurb: '高帮皮面，大块侧翼撞色与后跟包覆、加厚气垫中底',
  },
  {
    key: 'runner',
    noun: '跑鞋',
    style: 'sport',
    kind: 'runner',
    price: 329,
    uppers: ['mist', 'navy', 'sand', 'snow', 'forest', 'char', 'persimmon', 'haze'],
    trim: 'contrast',
    soles: [CREAM, WHITE, GUM],
    vars: [
      ['复古', 0.46, 0],
      ['轻量', 0.3, -40],
    ],
    blurb: '透气网面，翻毛皮加固片与反光后跟、缓震中底',
  },
  {
    key: 'chunky',
    noun: '老爹鞋',
    style: 'street',
    kind: 'chunky',
    price: 459,
    uppers: ['snow', 'rice', 'silver', 'oat', 'ink', 'lotus', 'mint'],
    trim: 'contrast',
    soles: [WHITE, CREAM],
    vars: [['增高', 0.95, 0]],
    blurb: '多层拼接鞋面，夸张锯齿厚中底',
  },
  {
    key: 'trail',
    noun: '徒步鞋',
    style: 'tech',
    kind: 'trail',
    price: 429,
    uppers: ['army', 'char', 'ochre', 'lake', 'moss', 'ink', 'sand'],
    trim: 'contrast',
    soles: [BLACK, GUM],
    vars: [['越野', 0.52, 0]],
    blurb: '防泼水鞋面，橡胶护趾与防磨围条、速系鞋带',
  },
  {
    key: 'slipon',
    noun: '一脚蹬',
    style: 'casual',
    kind: 'slipon',
    price: 159,
    uppers: ['ink', 'navy', 'snow', 'army', 'khaki', 'wine', 'haze'],
    trim: 'white',
    soles: [WHITE, GUM],
    vars: [['帆布', 0.36, 0]],
    blurb: '无带帆布鞋面，两侧松紧、白色围条与包头线',
  },
  {
    key: 'derby',
    noun: '德比鞋',
    style: 'commute',
    kind: 'derby',
    price: 499,
    uppers: ['ink', 'cocoa', 'caramel', 'wine', 'camel', 'tea'],
    trim: 'tonal',
    soles: [LEATHER, BLACK],
    vars: [['素面', 0.1, 0]],
    blurb: '光面牛皮，开放式鞋耳与沿条明线',
  },
  {
    key: 'loafer',
    noun: '乐福鞋',
    style: 'commute',
    kind: 'loafer',
    price: 459,
    uppers: ['ink', 'cocoa', 'caramel', 'wine', 'navy', 'oat'],
    trim: 'tonal',
    soles: [LEATHER, BLACK],
    vars: [['马衔', 0.1, 0]],
    blurb: '一脚穿皮鞋，U 型手缝鞋盖与横跨鞋襻',
  },
  {
    key: 'chelsea',
    noun: '切尔西靴',
    style: 'retro',
    kind: 'chelsea',
    price: 599,
    uppers: ['ink', 'cocoa', 'caramel', 'camel', 'tea', 'olive'],
    trim: 'gore',
    soles: [BLACK, GUM],
    vars: [['短靴', 0.18, 0]],
    blurb: '翻毛皮短靴，两侧松紧布与后提环',
  },
  {
    key: 'workboot',
    noun: '工装靴',
    style: 'street',
    kind: 'workboot',
    price: 629,
    uppers: ['camel', 'ochre', 'ink', 'cocoa', 'olive', 'sand'],
    trim: 'stitch',
    soles: [BLACK, GUM],
    vars: [['马丁', 0.28, 0]],
    blurb: '油蜡皮靴面，缝线包头、金属鞋带钩与黄色沿条线',
  },
  {
    key: 'cloth',
    noun: '千层底布鞋',
    style: 'guochao',
    kind: 'cloth',
    price: 199,
    uppers: ['ink', 'navy', 'wine', 'forest', 'dai', 'cinnabar'],
    trim: 'white',
    soles: [WHITE],
    vars: [['老北京', 0.78, 0]],
    blurb: '黑绒布面，手纳千层白底与鞋口滚边',
  },
  {
    key: 'sandal',
    noun: '凉鞋',
    style: 'casual',
    kind: 'sandal',
    price: 139,
    uppers: ['cocoa', 'ink', 'camel', 'olive', 'navy', 'caramel'],
    trim: 'tonal',
    soles: [CORK, BLACK],
    vars: [['交叉带', 0.22, 0]],
    blurb: '软木鞋床，交叉宽带与后跟带',
  },
]

const SHOE_SERIES = [
  '漓江',
  '象山',
  '遇龙',
  '阳朔',
  '龙脊',
  '叠彩',
  '七星',
  '桂花',
  '西街',
  '两江',
  '兴坪',
  '九马',
  '东巷',
  '芦笛',
  '伏波',
] as const

export interface GeneratedShoe extends GeneratedPiece<ShoeCraft> {}

export function generateShoes(total: number): GeneratedShoe[] {
  const cuts = SHOE_FAMILIES.flatMap(fam => fam.vars.map(([adj, lift, add]) => ({fam, adj, lift, add})))
  const counts = spread(
    total,
    cuts.map(cut => cut.fam.uppers.length),
  )
  const out: GeneratedShoe[] = []
  cuts.forEach((cut, ci) => {
    const rnd = seeded(hashString(`shoes:${cut.fam.key}:${cut.adj}`))
    const cutId = `s${String(ci + 1).padStart(3, '0')}`
    const cutName = nameSeries(SHOE_SERIES, ci) + (cut.fam.vars.length > 1 ? cut.adj : '') + cut.fam.noun
    const price = roundPrice(cut.fam.price + cut.add)
    for (const key of pickN(cut.fam.uppers, counts[ci], rnd)) {
      const color = FASHION_COLORS_BY_KEY[key]
      const l = lumaOfHex(color.hex)
      const sole = cut.fam.soles[Math.floor(rnd() * cut.fam.soles.length)]
      const trim =
        cut.fam.trim === 'tonal'
          ? scaleHex(color.hex, 0.72)
          : cut.fam.trim === 'white'
            ? WHITE
            : cut.fam.trim === 'stitch'
              ? '#d9a441'
              : cut.fam.trim === 'gore'
                ? '#2a2b2e'
                : l > 0.55
                  ? BRIGHT[Math.floor(rnd() * BRIGHT.length)]
                  : l < 0.2
                    ? '#e8dfc8'
                    : WHITE
      const lace =
        cut.fam.kind === 'workboot' || cut.fam.kind === 'trail'
          ? '#3b2f27'
          : l > 0.55
            ? '#efece4'
            : scaleHex(color.hex, 0.7)
      const craft: ShoeCraft = Object.freeze({kind: cut.fam.kind, trim, sole, lace, lift: cut.lift})
      const boot =
        cut.fam.kind === 'chelsea' ||
        cut.fam.kind === 'workboot' ||
        cut.fam.kind === 'hightop' ||
        cut.fam.kind === 'hoop'
      const index = out.length + 1
      out.push({
        item: Object.freeze({
          id: `shoes_ls${String(index).padStart(3, '0')}`,
          slot: 'shoes',
          name: `${color.name} · ${cutName}`,
          tier: priceTier(price),
          price,
          colorHex: color.hex,
          // SHOES_ACCENT 区是袜口：高帮 / 靴子染鞋面色读作鞋筒，低帮配干净袜色。
          accentHex: boot ? color.hex : l > 0.55 ? '#ebe8e0' : '#2e3034',
          description: cut.fam.blurb,
          style: cut.fam.style,
        }),
        craft,
        meta: Object.freeze({cut: cutId, cutName, color: key, family: cut.fam.key}),
      })
    }
  })
  return out
}
