/**
 * 漓尚服饰下装：款式族 × 变体 = 款，每款按色盘出配色。腿型（LegCut）与长度只取已在 outfits.ts legCutScale
 * 里验过的区间（flare ≤ .24、thigh ≤ .1、taper ≤ .09），保证裤口、袜口与鞋口不穿插。
 */
import type {BottomCraft, OutfitStyleTag, SkirtCut} from '../catalog'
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
  type Metal,
} from './shared'
import type {GeneratedPiece} from './tops'

type BottomShape = Omit<BottomCraft, 'stitch' | 'detail' | 'glint' | 'panel'>
type ToneMode = 'self' | 'ink' | 'contrast' | 'panel' | 'check' | 'gold'

interface BottomFamily {
  readonly key: string
  readonly noun: string
  readonly style: OutfitStyleTag
  readonly pool: ColorPoolKey
  readonly price: number
  readonly base: BottomShape
  readonly tone: ToneMode
  readonly metal: Metal
  /** 女体改穿同料半身裙（FEMALE_SKIRT）；变体可单独覆盖 */
  readonly skirt?: SkirtCut['pattern']
  readonly vars: readonly (readonly [
    adj: string,
    mod: Partial<BottomShape>,
    add: number,
    skirt?: SkirtCut['pattern'],
  ])[]
}

const B = (
  fabric: BottomShape['fabric'],
  front: BottomShape['front'],
  pocket: BottomShape['pocket'],
  knee: BottomShape['knee'],
  hem: BottomShape['hem'],
  side: BottomShape['side'],
  block: BottomShape['block'],
  drape: number,
  extra: Partial<BottomShape> = {},
): BottomShape => ({
  fabric,
  front,
  pocket,
  knee,
  hem,
  side,
  block,
  drape,
  ...extra,
})

export const BOTTOM_FAMILIES: readonly BottomFamily[] = [
  {
    key: 'jeans',
    noun: '牛仔裤',
    style: 'retro',
    pool: 'denim',
    price: 229,
    base: B('denim', 'fly', 'jeans', 'none', 'plain', 'none', 'none', 0),
    tone: 'ink',
    metal: 'brass',
    vars: [
      ['直筒', {}, 0],
      ['锥形', {cut: {taper: 0.05}}, 0],
      ['卷边', {hem: 'turnup'}, 10],
      ['水洗', {knee: 'fade'}, 20],
      ['赤耳', {hem: 'selvedge'}, 40],
      ['阔腿', {cut: {flare: 0.2, thigh: 0.03}}, 20],
    ],
  },
  {
    key: 'baggyjeans',
    noun: '宽松牛仔裤',
    style: 'street',
    pool: 'denim',
    price: 259,
    base: B('denim', 'fly', 'jeans', 'fade', 'plain', 'none', 'none', 0.1, {cut: {thigh: 0.08, flare: 0.1}}),
    tone: 'ink',
    metal: 'brass',
    vars: [
      ['做旧', {}, 0],
      ['原色', {knee: 'none'}, 0],
    ],
  },
  {
    key: 'denimshort',
    noun: '牛仔短裤',
    style: 'casual',
    pool: 'denim',
    price: 139,
    base: B('denim', 'fly', 'jeans', 'fade', 'fray', 'none', 'none', 0, {length: 'short'}),
    tone: 'ink',
    metal: 'brass',
    vars: [
      ['毛边', {}, 0],
      ['卷边', {hem: 'turnup', knee: 'none'}, 0],
      ['及膝', {length: 'knee', hem: 'turnup'}, 10],
    ],
  },
  {
    key: 'cargo',
    noun: '工装裤',
    style: 'street',
    pool: 'trouser',
    price: 239,
    base: B('ripstop', 'fly', 'cargo', 'darts', 'rib', 'none', 'none', 0.05, {
      cut: {thigh: 0.08, knee: 0.02, taper: 0.09},
      weave: 0.9,
    }),
    tone: 'self',
    metal: 'brass',
    vars: [
      ['束脚', {}, 0],
      ['直筒', {hem: 'turnup', cut: {thigh: 0.05}}, 0],
      ['帆布', {fabric: 'canvas', hem: 'turnup', knee: 'none', cut: {thigh: 0.06}}, 10],
      ['宽松', {cut: {thigh: 0.1, flare: 0.12}, hem: 'plain'}, 10],
    ],
  },
  {
    key: 'carpenter',
    noun: '木工裤',
    style: 'street',
    pool: 'earth',
    price: 249,
    base: B('canvas', 'fly', 'cargo', 'panel', 'plain', 'none', 'none', 0.05, {cut: {thigh: 0.06}}),
    tone: 'self',
    metal: 'brass',
    vars: [
      ['双膝', {}, 0],
      ['直筒', {knee: 'none'}, -10],
    ],
  },
  {
    key: 'parachute',
    noun: '伞兵裤',
    style: 'street',
    pool: 'tech',
    price: 269,
    base: B('ripstop', 'drawcord', 'cargo', 'none', 'elastic', 'none', 'none', 0.2, {cut: {thigh: 0.1, flare: 0.08}}),
    tone: 'contrast',
    metal: 'silver',
    vars: [
      ['束口', {}, 0],
      ['反光', {side: 'reflect'}, 20],
    ],
  },
  {
    key: 'cargoshort',
    noun: '工装短裤',
    style: 'street',
    pool: 'earth',
    price: 159,
    base: B('canvas', 'fly', 'cargoFront', 'none', 'turnup', 'none', 'none', 0.05, {
      cut: {thigh: 0.05},
      length: 'knee',
    }),
    tone: 'self',
    metal: 'brass',
    vars: [
      ['五分', {}, 0],
      ['短款', {length: 'short', pocket: 'cargo'}, 0],
    ],
  },
  {
    key: 'jogger',
    noun: '卫裤',
    style: 'sport',
    pool: 'sport',
    price: 149,
    base: B('jersey', 'drawcord', 'slant', 'none', 'rib', 'none', 'none', 0.12, {cut: {taper: 0.08}}),
    tone: 'contrast',
    metal: 'silver',
    vars: [
      ['束脚', {}, 0],
      ['侧条', {side: 'stripe2'}, 20],
      ['滚边', {side: 'piping'}, 10],
      ['直筒', {hem: 'plain', cut: undefined}, 0],
    ],
  },
  {
    key: 'widejogger',
    noun: '阔腿卫裤',
    style: 'street',
    pool: 'basic',
    price: 179,
    base: B('jersey', 'drawcord', 'slant', 'none', 'plain', 'none', 'none', 0.3, {cut: {flare: 0.14}}),
    tone: 'contrast',
    metal: 'silver',
    vars: [
      ['阔腿', {}, 0],
      ['侧条', {side: 'stripe2'}, 20],
    ],
  },
  {
    key: 'trackpant',
    noun: '运动长裤',
    style: 'sport',
    pool: 'sport',
    price: 169,
    base: B('softshell', 'drawcord', 'slant', 'none', 'plain', 'stripe2', 'none', 0.05),
    tone: 'contrast',
    metal: 'silver',
    vars: [
      ['直筒', {}, 0],
      ['束脚', {hem: 'rib', cut: {taper: 0.05}}, 0],
      ['滚边', {side: 'piping'}, 0],
    ],
  },
  {
    key: 'sportshort',
    noun: '运动短裤',
    style: 'sport',
    pool: 'sport',
    price: 99,
    base: B('jersey', 'drawcord', 'slant', 'none', 'plain', 'stripe2', 'none', 0.12, {length: 'short'}),
    tone: 'contrast',
    metal: 'silver',
    vars: [
      ['侧条', {}, 0],
      ['纯色', {side: 'none'}, -10],
    ],
  },
  {
    key: 'techpant',
    noun: '机能裤',
    style: 'tech',
    pool: 'tech',
    price: 299,
    base: B('ripstop', 'fly', 'zip', 'panel', 'zipvent', 'none', 'lowerleg', 0, {cut: {thigh: 0.03, taper: 0.04}}),
    tone: 'panel',
    metal: 'reflect',
    vars: [
      ['拼接', {}, 0],
      ['纯色', {block: 'none', knee: 'none'}, -30],
      ['束脚', {hem: 'elastic'}, 0],
    ],
  },
  {
    key: 'ridepant',
    noun: '骑行裤',
    style: 'tech',
    pool: 'tech',
    price: 319,
    base: B('softshell', 'fly', 'slantzip', 'accordion', 'elastic', 'pipingReflect', 'seat', 0.04, {
      cut: {knee: 0.05, taper: 0.05},
    }),
    tone: 'panel',
    metal: 'reflect',
    vars: [
      ['护膝', {}, 0],
      ['反光', {side: 'reflect'}, 0],
    ],
  },
  {
    key: 'slacks',
    noun: '西裤',
    style: 'commute',
    pool: 'suiting',
    price: 259,
    base: B('suiting', 'crease', 'slant', 'none', 'plain', 'none', 'none', 0.15, {cut: {taper: 0.03}}),
    tone: 'self',
    metal: 'silver',
    vars: [
      ['烫线', {}, 0],
      ['卷边', {hem: 'turnup'}, 10],
      ['宽松', {cut: {flare: 0.06}}, 10],
    ],
  },
  {
    key: 'pleatwide',
    noun: '褶裥阔腿裤',
    style: 'commute',
    pool: 'suiting',
    price: 299,
    base: B('suiting', 'pleats', 'slant', 'none', 'deep', 'none', 'none', 0.6, {cut: {flare: 0.22, thigh: 0.05}}),
    tone: 'self',
    metal: 'silver',
    vars: [
      ['西装', {}, 0],
      ['垂感', {fabric: 'crepe', drape: 0.85}, 20],
    ],
  },
  {
    key: 'crop',
    noun: '九分裤',
    style: 'commute',
    pool: 'suiting',
    price: 239,
    base: B('suiting', 'pleats', 'slant', 'none', 'split', 'none', 'none', 0.3, {cut: {flare: 0.02}, length: 'crop'}),
    tone: 'self',
    metal: 'silver',
    vars: [
      ['开衩', {}, 0],
      ['烫线', {front: 'crease', hem: 'plain'}, 0],
    ],
  },
  {
    key: 'dressshort',
    noun: '西装短裤',
    style: 'commute',
    pool: 'suiting',
    price: 179,
    base: B('suiting', 'crease', 'slant', 'none', 'plain', 'none', 'none', 0.1, {length: 'knee'}),
    tone: 'self',
    metal: 'silver',
    vars: [
      ['烫线', {}, 0],
      ['褶裥', {front: 'pleats'}, 10],
    ],
  },
  {
    key: 'linenwide',
    noun: '亚麻阔腿裤',
    style: 'casual',
    pool: 'linen',
    price: 229,
    base: B('linen', 'sash', 'none', 'none', 'deep', 'none', 'none', 0.7, {cut: {flare: 0.22, thigh: 0.04}}),
    tone: 'self',
    metal: 'brass',
    vars: [
      ['系带', {}, 0],
      ['抽绳', {front: 'drawcord', pocket: 'slant'}, 0],
    ],
  },
  {
    key: 'linenshort',
    noun: '亚麻短裤',
    style: 'casual',
    pool: 'linen',
    price: 129,
    base: B('linen', 'drawcord', 'slant', 'none', 'deep', 'none', 'none', 0.5, {length: 'short'}),
    tone: 'self',
    metal: 'brass',
    vars: [
      ['抽绳', {}, 0],
      ['及膝', {length: 'knee'}, 10],
    ],
  },
  {
    key: 'lantern',
    noun: '灯笼裤',
    style: 'guochao',
    pool: 'guochao',
    price: 219,
    base: B('crepe', 'drawcord', 'slant', 'none', 'rib', 'none', 'none', 0.5, {cut: {thigh: 0.08, taper: 0.06}}),
    tone: 'gold',
    metal: 'gold',
    vars: [
      ['垂感', {}, 0],
      ['亚麻', {fabric: 'linen'}, 0],
    ],
  },
  {
    key: 'cord',
    noun: '灯芯绒裤',
    style: 'retro',
    pool: 'cord',
    price: 239,
    base: B('corduroy', 'fly', 'slant', 'none', 'plain', 'none', 'none', 0.05),
    tone: 'self',
    metal: 'brass',
    vars: [
      ['直筒', {}, 0],
      ['阔腿', {front: 'pleats', cut: {flare: 0.24, thigh: 0.05}, drape: 0.5, volume: {crotch: 0.3, knee: 0.85}}, 20],
      ['锥形', {cut: {taper: 0.05}}, 0],
    ],
  },
  {
    key: 'plaid',
    noun: '格纹裤',
    style: 'retro',
    pool: 'earth',
    price: 229,
    base: B('check', 'crease', 'slant', 'none', 'turnup', 'none', 'none', 0.1, {cut: {taper: 0.02}}),
    tone: 'check',
    metal: 'brass',
    skirt: 'check',
    vars: [
      ['学院', {}, 0],
      ['阔腿', {cut: {flare: 0.18}, hem: 'plain'}, 10, 'check'],
    ],
  },
  {
    key: 'skirtset',
    noun: '裙裤',
    style: 'casual',
    pool: 'soft',
    price: 199,
    base: B('twill', 'pleats', 'slant', 'none', 'plain', 'none', 'none', 0.3, {cut: {flare: 0.12}}),
    tone: 'self',
    metal: 'brass',
    vars: [
      ['百褶', {}, 0, 'pleat'],
      ['A字', {front: 'fly'}, 0, 'plain'],
    ],
  },
  {
    key: 'chino',
    noun: '休闲裤',
    style: 'casual',
    pool: 'trouser',
    price: 189,
    base: B('twill', 'fly', 'slant', 'none', 'plain', 'none', 'none', 0.08, {weave: 0.7}),
    tone: 'self',
    metal: 'brass',
    vars: [
      ['直筒', {}, 0],
      ['嵌线袋', {pocket: 'welt'}, 0],
      ['锥形', {cut: {taper: 0.04}}, 0],
      ['卷边', {hem: 'turnup'}, 0],
    ],
  },
  {
    key: 'chinoshort',
    noun: '休闲短裤',
    style: 'casual',
    pool: 'trouser',
    price: 119,
    base: B('twill', 'fly', 'slant', 'none', 'turnup', 'none', 'none', 0.05, {length: 'knee'}),
    tone: 'self',
    metal: 'brass',
    vars: [
      ['及膝', {}, 0],
      ['短款', {length: 'short', hem: 'plain'}, 0],
    ],
  },
  {
    key: 'guochao',
    noun: '新中式长裤',
    style: 'guochao',
    pool: 'guochao',
    price: 329,
    base: B('crepe', 'pleats', 'slant', 'none', 'deep', 'piping', 'none', 0.9, {cut: {flare: 0.22, thigh: 0.06}}),
    tone: 'gold',
    metal: 'gold',
    vars: [
      ['嵌条阔腿', {}, 0],
      ['抽绳阔腿', {front: 'drawcord', side: 'none'}, -30],
      ['束脚', {hem: 'rib', cut: {taper: 0.08, thigh: 0.06}, drape: 0.4}, -10],
    ],
  },
]

const BOTTOM_SERIES = [
  '漓江',
  '榕荫',
  '杉湖',
  '叠翠',
  '伏波',
  '花桥',
  '七星',
  '桂岭',
  '阳朔',
  '遇龙',
  '漓东',
  '东巷',
  '芦笛',
  '尧山',
  '訾洲',
  '月牙',
  '南溪',
  '穿山',
  '桃花江',
  '灵川',
  '兴安',
  '龙胜',
  '大圩',
  '古东',
] as const

function tonesFor(
  mode: ToneMode,
  color: FashionColor,
  metal: Metal,
  rnd: () => number,
): [string, string, string, string] {
  const l = lumaOfHex(color.hex)
  const stitch = l > 0.62 ? '~.8' : l < 0.25 ? '~1.35' : '~1.2'
  const contrast = (l > 0.5 ? CONTRAST_DARK : CONTRAST_LIGHT)[Math.floor(rnd() * 4)]
  const glint = metalOf(metal)
  switch (mode) {
    case 'self':
      return [stitch, '~.85', glint, '~.92']
    case 'ink':
      return ['#c08a4c', '~.86', '#b98a55', l > 0.5 ? '~1.12' : '~1.35']
    case 'contrast':
      return [stitch, contrast, contrast, '~.9']
    case 'panel':
      return [stitch, l > 0.5 ? '#2b3238' : contrast, glint, l > 0.5 ? '~.72' : '#2b3238']
    case 'check':
      return ['~1.3', l > 0.5 ? '#5a2f36' : '#c9a85e', '#d8c49a', contrast]
    case 'gold':
      return ['~1.35', '#b89658', '#d8b46a', '~1.2']
  }
}

export interface GeneratedBottom extends GeneratedPiece<BottomCraft> {
  readonly skirt?: SkirtCut
}

export function generateBottoms(total: number): GeneratedBottom[] {
  const cuts = BOTTOM_FAMILIES.flatMap(fam =>
    fam.vars.map(([adj, mod, add, skirt]) => ({fam, adj, mod, add, skirt: skirt ?? fam.skirt})),
  )
  const counts = spread(
    total,
    cuts.map(cut => COLOR_POOLS[cut.fam.pool].length),
  )
  const out: GeneratedBottom[] = []
  cuts.forEach((cut, ci) => {
    const rnd = seeded(hashString(`bottom:${cut.fam.key}:${cut.adj}`))
    const series = nameSeries(BOTTOM_SERIES, ci)
    const cutId = `b${String(ci + 1).padStart(3, '0')}`
    const shape: BottomShape = {...cut.fam.base, ...cut.mod}
    if (!shape.cut) delete (shape as {cut?: unknown}).cut
    const cutName = series + (cut.adj === '纯色' ? '' : cut.adj) + cut.fam.noun
    const price = roundPrice(cut.fam.price + cut.add)
    for (const key of pickN(COLOR_POOLS[cut.fam.pool], counts[ci], rnd)) {
      const color = FASHION_COLORS_BY_KEY[key]
      const [stitch, detail, glint, panel] = tonesFor(cut.fam.tone, color, cut.fam.metal, rnd)
      const craft: BottomCraft = Object.freeze({
        ...shape,
        ...(shape.cut ? {cut: Object.freeze({...shape.cut})} : {}),
        stitch,
        detail,
        glint,
        panel,
      })
      const skirtLabel =
        cut.skirt === 'pleat' ? '百褶' : cut.skirt === 'check' ? '格纹百褶' : cut.skirt === 'plain' ? 'A 字' : undefined
      const index = out.length + 1
      const accent = detail.startsWith('#') ? detail : panel.startsWith('#') ? panel : glint
      out.push({
        item: Object.freeze({
          id: `bottom_ls${String(index).padStart(4, '0')}`,
          slot: 'bottom',
          name: `${color.name} · ${cutName}`,
          tier: priceTier(price),
          price,
          colorHex: color.hex,
          accentHex: accent,
          description: describe.bottom(craft, skirtLabel),
          style: cut.fam.style,
        }),
        craft,
        meta: Object.freeze({cut: cutId, cutName, color: key, family: cut.fam.key}),
        ...(cut.skirt
          ? {
              skirt: Object.freeze({
                pattern: cut.skirt,
                color: color.hex,
                line: cut.skirt === 'check' ? (detail.startsWith('#') ? detail : '#c9a85e') : l2(color.hex),
                ...(cut.skirt === 'check' ? {band: panel.startsWith('#') ? panel : '#5a2f36'} : {}),
                flare: cut.skirt === 'plain' ? 1 : 1.05,
              }),
            }
          : {}),
      })
    }
  })
  return out
}

/** 裙摆缝线 / 褶痕色：同色压暗。 */
function l2(hex: string): string {
  const n = parseInt(hex.slice(1), 16)
  const ch = (shift: number) => Math.round(((n >> shift) & 255) * 0.78)
  return `#${((ch(16) << 16) | (ch(8) << 8) | ch(0)).toString(16).padStart(6, '0')}`
}
