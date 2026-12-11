/**
 * 漓尚服饰上衣：款式族 × 变体 = 款（cut），每款按色盘出若干配色 = 件。全部确定性生成，服务端按同一份目录核价。
 * 工艺参数直接喂 v7 布料着色器（TopCraft，零新几何、+0 draw），组合都取自手调过的成品款的邻域，不造着色器没见过的结构。
 */
import type {OutfitItemDef, OutfitStyleTag, TopCraft} from '../catalog'
import {
  COLOR_POOLS,
  FASHION_COLORS_BY_KEY,
  hashString,
  lumaOfHex,
  pickN,
  seeded,
  type ColorPoolKey,
  type FashionColor,
} from './palette'
import {
  CONTRAST_DARK,
  CONTRAST_LIGHT,
  describe,
  metalOf,
  nameSeries,
  priceTier,
  roundPrice,
  spread,
  type FashionCutMeta,
  type Metal,
} from './shared'

export type TopShape = Omit<TopCraft, 'stitch' | 'detail' | 'glint' | 'panel'>
type ToneMode = 'self' | 'contrast' | 'stripe' | 'panel' | 'ink'

export interface TopFamily {
  readonly key: string
  readonly noun: string
  readonly style: OutfitStyleTag
  readonly pool: ColorPoolKey
  readonly price: number
  readonly base: TopShape
  readonly tone: ToneMode
  readonly metal: Metal
  readonly vars: readonly (readonly [adj: string, mod: Partial<TopShape>, add: number])[]
}

export const S = (
  fabric: TopShape['fabric'],
  neck: TopShape['neck'],
  placket: TopShape['placket'],
  pocket: TopShape['pocket'],
  shoulder: TopShape['shoulder'],
  cuff: TopShape['cuff'],
  extra: Partial<TopShape> = {},
): TopShape => ({
  fabric,
  neck,
  placket,
  pocket,
  shoulder,
  cuff,
  stripes: 'none',
  layer: 'none',
  motif: 'none',
  ...extra,
})

export const short = {sleeve: 'short'} as const
export const long = {sleeve: undefined}

export const TOP_FAMILIES: readonly TopFamily[] = [
  {
    key: 'tee',
    noun: 'T恤',
    style: 'casual',
    pool: 'soft',
    price: 79,
    base: S('jersey', 'rib', 'none', 'none', 'setin', 'none', short),
    tone: 'contrast',
    metal: 'brass',
    vars: [
      ['纯色', {}, 0],
      ['口袋', {pocket: 'chest'}, 10],
      ['插肩', {shoulder: 'raglan'}, 10],
      ['山水印花', {motif: 'karst'}, 30],
      ['海报', {motif: 'graphic'}, 30],
      ['撞色滚边', {stripes: 'tipping'}, 20],
    ],
  },
  {
    key: 'boxtee',
    noun: '宽松短袖',
    style: 'street',
    pool: 'street',
    price: 99,
    base: S('jersey', 'rib', 'none', 'none', 'drop', 'none', {...short, weave: 1.1}),
    tone: 'contrast',
    metal: 'brass',
    vars: [
      ['重磅', {}, 0],
      ['胸袋', {pocket: 'chest'}, 10],
      ['大印花', {motif: 'graphic'}, 30],
      ['徽章', {motif: 'badge'}, 20],
      ['条纹', {stripes: 'breton', neck: 'boat'}, 20],
    ],
  },
  {
    key: 'breton',
    noun: '海魂衫',
    style: 'casual',
    pool: 'soft',
    price: 109,
    base: S('jersey', 'boat', 'none', 'none', 'setin', 'none', {stripes: 'breton'}),
    tone: 'stripe',
    metal: 'brass',
    vars: [
      ['长袖', {}, 0],
      ['短袖', short, -10],
      ['落肩', {shoulder: 'drop'}, 10],
      ['口袋', {pocket: 'chest'}, 10],
    ],
  },
  {
    key: 'longtee',
    noun: '长袖T恤',
    style: 'street',
    pool: 'street',
    price: 99,
    base: S('jersey', 'rib', 'none', 'none', 'setin', 'rib'),
    tone: 'contrast',
    metal: 'silver',
    vars: [
      ['纯色', {}, 0],
      ['双袖条', {stripes: 'sleeve2'}, 20],
      ['大印花', {motif: 'graphic', shoulder: 'drop'}, 30],
      ['拉格兰', {shoulder: 'raglan'}, 10],
      ['徽章', {motif: 'badge'}, 20],
    ],
  },
  {
    key: 'henley',
    noun: '亨利衫',
    style: 'casual',
    pool: 'basic',
    price: 119,
    base: S('jersey', 'rib', 'henley', 'none', 'setin', 'rib'),
    tone: 'self',
    metal: 'brass',
    vars: [
      ['长袖', {}, 0],
      ['短袖', short, -10],
      ['口袋', {pocket: 'chest'}, 10],
    ],
  },
  {
    key: 'sweat',
    noun: '卫衣',
    style: 'street',
    pool: 'basic',
    price: 169,
    base: S('fleece', 'rib', 'none', 'none', 'drop', 'rib'),
    tone: 'contrast',
    metal: 'gold',
    vars: [
      ['落肩', {}, 0],
      ['袋鼠兜', {pocket: 'kangaroo'}, 20],
      ['桂花徽标', {motif: 'emblem', pocket: 'kangaroo'}, 40],
      ['山水', {motif: 'karst'}, 30],
      ['拉格兰', {shoulder: 'raglan'}, 10],
      ['侧条', {stripes: 'side', shoulder: 'raglan'}, 20],
      ['海报', {motif: 'graphic'}, 30],
    ],
  },
  {
    key: 'zipsweat',
    noun: '拉链卫衣',
    style: 'sport',
    pool: 'sport',
    price: 199,
    base: S('fleece', 'funnel', 'zip', 'kangaroo', 'drop', 'rib'),
    tone: 'panel',
    metal: 'silver',
    vars: [
      ['素面', {}, 0],
      ['徽标', {motif: 'emblem'}, 20],
      ['侧条', {stripes: 'side', shoulder: 'raglan'}, 20],
    ],
  },
  {
    key: 'fleece',
    noun: '抓绒衫',
    style: 'tech',
    pool: 'tech',
    price: 239,
    base: S('fleece', 'funnel', 'halfzip', 'zipchest', 'raglan', 'binding', {pile: true, weave: 1.2}),
    tone: 'panel',
    metal: 'silver',
    vars: [
      ['半拉链', {}, 0],
      ['拼肩半拉链', {shoulder: 'yokePanel'}, 20],
      ['全拉链', {placket: 'zip'}, 20],
      ['简洁', {pocket: 'none'}, -20],
    ],
  },
  {
    key: 'oxford',
    noun: '牛津纺衬衫',
    style: 'commute',
    pool: 'commute',
    price: 159,
    base: S('twill', 'shirt', 'buttons', 'chest', 'setin', 'binding', {weave: 0.6}),
    tone: 'self',
    metal: 'silver',
    vars: [
      ['长袖', {}, 0],
      ['短袖', short, -10],
      ['育克', {shoulder: 'yokeSeam'}, 10],
      ['无袋', {pocket: 'none'}, -10],
      ['双袋', {pocket: 'flaps'}, 20],
    ],
  },
  {
    key: 'suitshirt',
    noun: '正装衬衫',
    style: 'commute',
    pool: 'commute',
    price: 199,
    base: S('suiting', 'shirt', 'buttons', 'none', 'setin', 'binding'),
    tone: 'self',
    metal: 'silver',
    vars: [
      ['修身', {}, 0],
      ['胸袋', {pocket: 'chest'}, 10],
      ['短袖', short, -10],
    ],
  },
  {
    key: 'camp',
    noun: '古巴领衬衫',
    style: 'casual',
    pool: 'linen',
    price: 179,
    base: S('linen', 'camp', 'buttons', 'chest', 'setin', 'binding', short),
    tone: 'self',
    metal: 'brass',
    vars: [
      ['亚麻', {}, 0],
      ['无袋', {pocket: 'none'}, -10],
      ['斜纹', {fabric: 'twill', weave: 0.6}, 0],
      ['绉布', {fabric: 'crepe'}, 20],
    ],
  },
  {
    key: 'check',
    noun: '格纹衬衫',
    style: 'retro',
    pool: 'earth',
    price: 179,
    base: S('check', 'shirt', 'buttons', 'flaps', 'yokeSeam', 'binding', {weave: 0.8}),
    tone: 'contrast',
    metal: 'brass',
    vars: [
      ['长袖', {}, 0],
      ['短袖', short, -10],
      ['单袋', {pocket: 'chest'}, -10],
      ['按扣', {placket: 'snaps'}, 10],
    ],
  },
  {
    key: 'denimshirt',
    noun: '牛仔衬衫',
    style: 'retro',
    pool: 'denim',
    price: 199,
    base: S('denim', 'shirt', 'snaps', 'flaps', 'yokeSeam', 'binding'),
    tone: 'ink',
    metal: 'brass',
    vars: [
      ['西部', {}, 0],
      ['短袖', short, -10],
      ['纽扣', {placket: 'buttons'}, 0],
    ],
  },
  {
    key: 'polo',
    noun: 'Polo衫',
    style: 'commute',
    pool: 'commute',
    price: 149,
    base: S('pique', 'polo', 'henley', 'none', 'setin', 'rib', {...short, stripes: 'tipping'}),
    tone: 'contrast',
    metal: 'silver',
    vars: [
      ['滚边', {}, 0],
      ['纯色', {stripes: 'none'}, -10],
      ['胸袋', {pocket: 'chest', stripes: 'none'}, 0],
      ['长袖', long, 20],
    ],
  },
  {
    key: 'rugby',
    noun: '橄榄球衫',
    style: 'sport',
    pool: 'sport',
    price: 219,
    base: S('jersey', 'polo', 'henley', 'none', 'setin', 'rib', {stripes: 'breton'}),
    tone: 'stripe',
    metal: 'brass',
    vars: [
      ['粗条', {}, 0],
      ['徽章', {motif: 'badge'}, 20],
    ],
  },
  {
    key: 'cardigan',
    noun: '针织开衫',
    style: 'retro',
    pool: 'soft',
    price: 219,
    base: S('rib', 'none', 'openButtons', 'none', 'setin', 'rib', {motif: 'cable'}),
    tone: 'self',
    metal: 'brass',
    vars: [
      ['绞花', {}, 0],
      ['素面', {motif: 'none'}, -20],
      ['口袋', {pocket: 'welt', motif: 'none'}, 0],
    ],
  },
  {
    key: 'layered',
    noun: '叠穿毛衣',
    style: 'retro',
    pool: 'earth',
    price: 239,
    base: S('rib', 'layered', 'none', 'none', 'setin', 'rib', {layer: 'shirt', weave: 0.8}),
    tone: 'self',
    metal: 'brass',
    vars: [
      ['素面', {}, 0],
      ['绞花', {motif: 'cable'}, 30],
    ],
  },
  {
    key: 'crewknit',
    noun: '圆领毛衣',
    style: 'casual',
    pool: 'soft',
    price: 199,
    base: S('rib', 'rib', 'none', 'none', 'setin', 'rib', {weave: 0.8}),
    tone: 'stripe',
    metal: 'brass',
    vars: [
      ['素面', {}, 0],
      ['绞花', {motif: 'cable'}, 30],
      ['条纹', {stripes: 'breton'}, 20],
      ['落肩', {shoulder: 'drop'}, 10],
    ],
  },
  {
    key: 'varsity',
    noun: '棒球夹克',
    style: 'retro',
    pool: 'earth',
    price: 329,
    base: S('fleece', 'varsity', 'snaps', 'welt', 'sleevePanel', 'rib', {stripes: 'tipping', motif: 'patch'}),
    tone: 'panel',
    metal: 'brass',
    vars: [
      ['贴布', {}, 0],
      ['徽章', {motif: 'badge'}, 0],
      ['素面', {motif: 'none'}, -30],
    ],
  },
  {
    key: 'work',
    noun: '工装夹克',
    style: 'street',
    pool: 'earth',
    price: 289,
    base: S('canvas', 'shirt', 'snaps', 'utility', 'setin', 'binding'),
    tone: 'ink',
    metal: 'brass',
    vars: [
      ['四袋', {}, 0],
      ['双袋', {pocket: 'flaps'}, -20],
      ['立体袋', {pocket: 'cargo'}, 10],
    ],
  },
  {
    key: 'denimjk',
    noun: '牛仔夹克',
    style: 'retro',
    pool: 'denim',
    price: 299,
    base: S('denim', 'shirt', 'buttons', 'flaps', 'yokePanel', 'binding'),
    tone: 'ink',
    metal: 'brass',
    vars: [
      ['经典', {}, 0],
      ['落肩', {shoulder: 'drop'}, 10],
      ['按扣', {placket: 'snaps'}, 0],
    ],
  },
  {
    key: 'cordjk',
    noun: '灯芯绒夹克',
    style: 'retro',
    pool: 'cord',
    price: 279,
    base: S('corduroy', 'shirt', 'buttons', 'flaps', 'setin', 'binding'),
    tone: 'self',
    metal: 'brass',
    vars: [
      ['衬衫式', {}, 0],
      ['工装', {pocket: 'utility', placket: 'snaps'}, 20],
    ],
  },
  {
    key: 'linenjk',
    noun: '亚麻外套',
    style: 'casual',
    pool: 'linen',
    price: 259,
    base: S('linen', 'shirt', 'buttons', 'flaps', 'setin', 'binding', {weave: 0.8}),
    tone: 'self',
    metal: 'brass',
    vars: [
      ['双袋', {}, 0],
      ['无袋', {pocket: 'none'}, -20],
    ],
  },
  {
    key: 'coach',
    noun: '教练夹克',
    style: 'street',
    pool: 'street',
    price: 259,
    base: S('softshell', 'shirt', 'snaps', 'welt', 'setin', 'rib'),
    tone: 'contrast',
    metal: 'silver',
    vars: [
      ['素面', {}, 0],
      ['徽章', {motif: 'badge'}, 20],
      ['海报', {motif: 'graphic'}, 30],
    ],
  },
  {
    key: 'track',
    noun: '运动夹克',
    style: 'sport',
    pool: 'sport',
    price: 229,
    base: S('softshell', 'funnel', 'zip', 'none', 'raglan', 'rib', {stripes: 'side'}),
    tone: 'contrast',
    metal: 'silver',
    vars: [
      ['侧条', {}, 0],
      ['袖条', {stripes: 'sleeve2', shoulder: 'setin'}, 0],
      ['徽标', {motif: 'emblem'}, 20],
      ['立领', {neck: 'mandarin'}, 0],
    ],
  },
  {
    key: 'softshell',
    noun: '软壳外套',
    style: 'tech',
    pool: 'tech',
    price: 329,
    base: S('softshell', 'funnel', 'zip', 'zipchest', 'setin', 'rib'),
    tone: 'panel',
    metal: 'reflect',
    vars: [
      ['素面', {}, 0],
      ['拼肩', {shoulder: 'yokePanel'}, 20],
      ['反光', {stripes: 'geo'}, 40],
    ],
  },
  {
    key: 'shell',
    noun: '冲锋衣',
    style: 'tech',
    pool: 'tech',
    price: 429,
    base: S('ripstop', 'funnel', 'zip', 'zipchest', 'yokePanel', 'velcro'),
    tone: 'panel',
    metal: 'reflect',
    vars: [
      ['拼肩', {}, 0],
      ['纯色', {shoulder: 'setin'}, -30],
      ['多袋', {pocket: 'cargo'}, 20],
      ['几何反光', {stripes: 'geo'}, 40],
    ],
  },
  {
    key: 'windjk',
    noun: '风衣夹克',
    style: 'commute',
    pool: 'commute',
    price: 329,
    base: S('ripstop', 'shirt', 'zip', 'flaps', 'setin', 'velcro'),
    tone: 'self',
    metal: 'silver',
    vars: [
      ['翻领', {}, 0],
      ['立领', {neck: 'funnel'}, 0],
    ],
  },
  {
    key: 'utility',
    noun: '机能衬衫',
    style: 'tech',
    pool: 'tech',
    price: 259,
    base: S('ripstop', 'shirt', 'snaps', 'cargo', 'setin', 'binding'),
    tone: 'panel',
    metal: 'silver',
    vars: [
      ['多袋', {}, 0],
      ['拉链', {placket: 'zip', pocket: 'zipchest'}, 10],
    ],
  },
  {
    key: 'moto',
    noun: '机车夹克',
    style: 'tech',
    pool: 'tech',
    price: 559,
    base: S('ballistic', 'funnel', 'zip', 'none', 'armor', 'binding', {stripes: 'geo'}),
    tone: 'panel',
    metal: 'reflect',
    vars: [
      ['护甲', {}, 0],
      ['素面', {stripes: 'none'}, -40],
      ['胸袋', {pocket: 'zipchest'}, 20],
    ],
  },
  {
    key: 'vest',
    noun: '叠穿马甲',
    style: 'tech',
    pool: 'tech',
    price: 359,
    base: S('ballistic', 'none', 'zip', 'cargo', 'setin', 'rib', {stripes: 'vestband', layer: 'vest'}),
    tone: 'panel',
    metal: 'reflect',
    vars: [
      ['反光', {}, 0],
      ['素面', {stripes: 'none'}, -30],
    ],
  },
  {
    key: 'pankou',
    noun: '盘扣夹克',
    style: 'guochao',
    pool: 'guochao',
    price: 589,
    base: S('suiting', 'mandarin', 'pankou', 'none', 'setin', 'binding', {motif: 'cloud', weave: 0.8}),
    tone: 'contrast',
    metal: 'gold',
    vars: [
      ['云纹', {}, 0],
      ['素面', {motif: 'none'}, -60],
      ['山水', {motif: 'karst'}, 0],
    ],
  },
  {
    key: 'kungfu',
    noun: '练功衫',
    style: 'guochao',
    pool: 'guochao',
    price: 299,
    base: S('crepe', 'mandarin', 'pankou', 'none', 'setin', 'binding'),
    tone: 'contrast',
    metal: 'gold',
    vars: [
      ['素面', {}, 0],
      ['云纹', {motif: 'cloud'}, 40],
    ],
  },
  {
    key: 'cross',
    noun: '斜襟衫',
    style: 'guochao',
    pool: 'guochao',
    price: 269,
    base: S('linen', 'mandarin', 'cross', 'none', 'setin', 'binding', {weave: 0.8}),
    tone: 'contrast',
    metal: 'gold',
    vars: [
      ['亚麻', {}, 0],
      ['绉布', {fabric: 'crepe'}, 30],
      ['短袖', short, -20],
      ['云纹', {motif: 'cloud'}, 40],
    ],
  },
  {
    key: 'mandarin',
    noun: '立领衬衫',
    style: 'guochao',
    pool: 'guochao',
    price: 219,
    base: S('linen', 'mandarin', 'buttons', 'none', 'setin', 'binding'),
    tone: 'self',
    metal: 'gold',
    vars: [
      ['亚麻', {}, 0],
      ['斜纹', {fabric: 'twill'}, 0],
      ['短袖', short, -10],
    ],
  },
]

const TOP_SERIES = [
  '漓水',
  '象山',
  '叠彩',
  '伏波',
  '七星',
  '榕湖',
  '杉湖',
  '两江',
  '东西巷',
  '正阳',
  '阳朔',
  '遇龙',
  '兴坪',
  '龙脊',
  '桂花',
  '月牙',
  '訾洲',
  '穿山',
  '南溪',
  '尧山',
  '芦笛',
  '九马',
  '黄布',
  '西街',
  '灵渠',
  '靖江',
  '独秀',
  '木龙',
  '虞山',
  '宝积',
  '大圩',
  '华江',
  '杨堤',
  '冠岩',
  '古东',
  '福利',
] as const

function tonesFor(
  mode: ToneMode,
  color: FashionColor,
  metal: Metal,
  rnd: () => number,
): [string, string, string, string] {
  const l = lumaOfHex(color.hex)
  const stitch = l > 0.62 ? '~.8' : l < 0.25 ? '~1.4' : '~1.2'
  const contrast = (l > 0.5 ? CONTRAST_DARK : CONTRAST_LIGHT)[Math.floor(rnd() * 4)]
  const glint = metalOf(metal)
  switch (mode) {
    case 'self':
      return [stitch, '~.84', glint, '~.9']
    case 'contrast':
      return [stitch, contrast, glint, '~.9']
    case 'stripe':
      return ['~.86', contrast, glint, '~.95']
    case 'panel':
      return [stitch, l > 0.5 ? '~.7' : contrast, glint, l > 0.5 ? '~.72' : contrast]
    case 'ink':
      return ['#c08a4c', '~.86', '#b98a55', '~.9']
  }
}

export interface GeneratedPiece<C> {
  readonly item: OutfitItemDef
  readonly craft: C
  readonly meta: FashionCutMeta
}

/** 一条上衣产品线：款式族表 + 款名前缀 + 编号前缀。各线编号互不相交，新增一条线不挪动旧线的件 id。 */
export interface TopLine {
  readonly families: readonly TopFamily[]
  readonly series: readonly string[]
  readonly seed: string
  readonly cutPrefix: string
  readonly idPrefix: string
}

const LISHANG_LINE: TopLine = {
  families: TOP_FAMILIES,
  series: TOP_SERIES,
  seed: 'top',
  cutPrefix: 't',
  idPrefix: 'top_ls',
}

/** 生成 `total` 件上衣（款按族序铺开，配色数在色盘容量内平均分摊）。 */
export function generateTops(total: number, line: TopLine = LISHANG_LINE): GeneratedPiece<TopCraft>[] {
  const cuts = line.families.flatMap(fam => fam.vars.map(([adj, mod, add]) => ({fam, adj, mod, add})))
  const counts = spread(
    total,
    cuts.map(cut => COLOR_POOLS[cut.fam.pool].length),
  )
  const out: GeneratedPiece<TopCraft>[] = []
  cuts.forEach((cut, ci) => {
    const n = counts[ci]
    const rnd = seeded(hashString(`${line.seed}:${cut.fam.key}:${cut.adj}`))
    const series = nameSeries(line.series, ci)
    const cutId = `${line.cutPrefix}${String(ci + 1).padStart(3, '0')}`
    const shape: TopShape = {...cut.fam.base, ...cut.mod}
    if (shape.sleeve === undefined) delete (shape as {sleeve?: string}).sleeve
    const cutName = series + (cut.adj === '纯色' || cut.adj === '素面' ? '' : cut.adj) + cut.fam.noun
    const price = roundPrice(cut.fam.price + cut.add)
    const colors = pickN(COLOR_POOLS[cut.fam.pool], n, rnd)
    for (const key of colors) {
      const color = FASHION_COLORS_BY_KEY[key]
      const [stitch, detail, glint, panel] = tonesFor(cut.fam.tone, color, cut.fam.metal, rnd)
      const craft: TopCraft = Object.freeze({...shape, stitch, detail, glint, panel})
      const index = out.length + 1
      const accent = detail.startsWith('#') ? detail : panel.startsWith('#') ? panel : glint
      out.push({
        item: Object.freeze({
          id: `${line.idPrefix}${String(index).padStart(4, '0')}`,
          slot: 'top',
          name: `${color.name} · ${cutName}`,
          tier: priceTier(price),
          price,
          colorHex: color.hex,
          accentHex: accent,
          description: describe.top(craft),
          style: cut.fam.style,
        }),
        craft,
        meta: Object.freeze({cut: cutId, cutName, color: key, family: cut.fam.key}),
      })
    }
  })
  return out
}
