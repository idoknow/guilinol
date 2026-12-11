/** 漓尚服饰目录生成的共用小件：价格档、金属色、对比色、中文工艺描述。纯函数。 */
import type {BottomCraft, TopCraft} from '../catalog'

export type Metal = 'brass' | 'silver' | 'gold' | 'reflect'

export interface FashionCutMeta {
  /** 款 id（t001 / b001 / s001），同款不同配色共用 */
  readonly cut: string
  /** 款名（不含色名） */
  readonly cutName: string
  /** palette.ts 的色键 */
  readonly color: string
  /** 款式族（tee / jeans / court …），界面平铺图与街拍局约束用 */
  readonly family: string
}

/** 浅底配的深对比色 / 深底配的浅对比色（藏青、酒红、墨绿、乌黑 / 奶白、雪白、桂花金、天青）。 */
export const CONTRAST_DARK = ['#2c3a5c', '#5a2f36', '#2f4a3f', '#26292d'] as const
export const CONTRAST_LIGHT = ['#e8dfc8', '#f1eee6', '#d9a85b', '#a9c4d6'] as const

export function metalOf(metal: Metal): string {
  return metal === 'brass' ? '#c9a45a' : metal === 'silver' ? '#cfd3d6' : metal === 'gold' ? '#d8b46a' : '#e6ecef'
}

/** 末位 9 的整价；最低 ¥29。 */
export function roundPrice(p: number): number {
  return Math.max(29, Math.round(p / 10) * 10 - 1)
}

export function priceTier(price: number): 1 | 2 | 3 {
  return price < 150 ? 1 : price < 400 ? 2 : 3
}

export function nameSeries(list: readonly string[], i: number): string {
  return list[i % list.length]
}

/**
 * 在容量上限内把 total 件尽量平均分给各款（轮转补一），确定性。
 * 返回每款件数；容量总和不够时抛错（目录生成期就该发现，不静默少件）。
 */
export function spread(total: number, caps: readonly number[]): number[] {
  const n = caps.map(() => 0)
  let left = total
  while (left > 0) {
    let moved = false
    for (let i = 0; i < caps.length && left > 0; i++) {
      if (n[i] < caps[i]) {
        n[i]++
        left--
        moved = true
      }
    }
    if (!moved) throw new Error(`fashion catalog: capacity ${caps.reduce((a, b) => a + b, 0)} < ${total}`)
  }
  return n
}

const FABRIC_CN: Record<TopCraft['fabric'], string> = {
  jersey: '纯棉针织',
  fleece: '重磅毛圈',
  linen: '透气亚麻',
  twill: '斜纹棉',
  denim: '牛仔布',
  rib: '罗纹针织',
  corduroy: '灯芯绒',
  ripstop: '格子防撕布',
  ballistic: '高密耐磨尼龙',
  suiting: '精纺面料',
  crepe: '垂感绉布',
  softshell: '弹力软壳',
  canvas: '水洗帆布',
  check: '格纹棉',
  pique: '珠地网眼',
}
const NECK_CN: Record<TopCraft['neck'], string> = {
  none: '',
  rib: '罗纹圆领',
  shirt: '衬衫领',
  mandarin: '立领',
  funnel: '高立领',
  camp: '古巴领',
  boat: '宽船领',
  polo: '翻领',
  varsity: '罗纹棒球领',
  layered: '领口叠出衬衫尖领',
}
const PLACKET_CN: Record<TopCraft['placket'], string> = {
  none: '',
  buttons: '纽扣门襟',
  zip: '拉链门襟',
  pankou: '盘扣门襟',
  openButtons: '开襟',
  snaps: '金属按扣',
  halfzip: '半拉链',
  henley: '短门襟',
  cross: '斜襟布结扣',
}
const POCKET_CN: Record<TopCraft['pocket'], string> = {
  none: '',
  chest: '胸前贴袋',
  flaps: '双盖袋',
  zipchest: '胸前拉链袋',
  kangaroo: '袋鼠兜',
  cargo: '立体工装袋',
  utility: '四只工装袋',
  welt: '嵌线袋',
}
const SHOULDER_CN: Partial<Record<TopCraft['shoulder'], string>> = {
  drop: '落肩',
  raglan: '插肩',
  yokeSeam: '育克拼缝',
  yokePanel: '拼色肩片',
  armor: '护肩拼接',
  sleevePanel: '撞色袖',
}
const STRIPE_CN: Partial<Record<TopCraft['stripes'], string>> = {
  vestband: '反光带',
  geo: '几何反光条',
  sleeve2: '袖身双条',
  side: '侧缝条',
  breton: '横条纹',
  tipping: '撞色滚边',
}
const MOTIF_CN: Partial<Record<TopCraft['motif'], string>> = {
  cloud: '暗云纹',
  emblem: '桂花徽标',
  karst: '山水印花',
  cable: '绞花',
  badge: '胸前徽章',
  graphic: '大幅印花',
  patch: '毛绒贴布',
}
const FRONT_CN: Partial<Record<BottomCraft['front'], string>> = {
  fly: '门襟明线',
  crease: '烫线',
  pleats: '前片褶裥',
  drawcord: '抽绳松紧腰',
  sash: '同料系带',
}
const BPOCKET_CN: Partial<Record<BottomCraft['pocket'], string>> = {
  slant: '斜插袋',
  cargo: '立体侧袋',
  cargoFront: '前侧工装袋',
  zip: '拉链腿袋',
  jeans: '五袋款',
  welt: '嵌线袋',
  slantzip: '斜插拉链袋',
}
const KNEE_CN: Partial<Record<BottomCraft['knee'], string>> = {
  darts: '膝部省道',
  armor: '绗缝护膝',
  panel: '拼接膝片',
  fade: '磨白做旧',
  accordion: '风琴褶护膝',
}
const HEM_CN: Partial<Record<BottomCraft['hem'], string>> = {
  rib: '罗纹束脚',
  zipvent: '裤脚风口',
  turnup: '卷边',
  elastic: '松紧裤脚',
  deep: '宽折边',
  selvedge: '赤耳卷边',
  fray: '毛边',
  split: '侧开衩',
}
const SIDE_CN: Partial<Record<BottomCraft['side'], string>> = {
  piping: '侧缝嵌条',
  reflect: '反光条',
  stripe2: '侧边双条',
  pipingReflect: '嵌条配反光滚边',
}

const join = (parts: (string | undefined)[]) => parts.filter(Boolean).join('、')

export const describe = {
  top(c: TopCraft): string {
    const head = (c.sleeve === 'short' ? '短袖' : '') + FABRIC_CN[c.fabric]
    return (
      head +
      '，' +
      join([
        NECK_CN[c.neck],
        PLACKET_CN[c.placket],
        POCKET_CN[c.pocket],
        SHOULDER_CN[c.shoulder],
        STRIPE_CN[c.stripes],
        MOTIF_CN[c.motif],
      ])
    )
  },
  bottom(c: BottomCraft, skirt?: string): string {
    const len = c.length === 'short' ? '短裤' : c.length === 'knee' ? '五分' : c.length === 'crop' ? '九分' : ''
    const leg = (c.cut?.flare ?? 0) >= 0.12 ? '阔腿' : (c.cut?.taper ?? 0) > 0 ? '锥形' : ''
    const text =
      FABRIC_CN[c.fabric] +
      (len || leg ? `，${len}${leg}` : '') +
      '，' +
      join([FRONT_CN[c.front], BPOCKET_CN[c.pocket], KNEE_CN[c.knee], HEM_CN[c.hem], SIDE_CN[c.side]])
    return skirt ? `${text}（女款为同料${skirt}半身裙）` : text
  },
}
