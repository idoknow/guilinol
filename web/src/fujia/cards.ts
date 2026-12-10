/**
 * 富甲天下的两副牌：机会卡（锦囊，小事快办）和奇遇卡（大场面，带 3D 小剧场）。
 * 卡的 id 同时是卡面插画的键（scene/card-art.ts）和小剧场的键（scene/drama.ts）。
 * 只放数据，结算在 rules.ts。
 */

export type CardDeck = 'chance' | 'venture'
/** 被卡送走时怎么走：纸鹤驮、鲤鱼驮、穿月洞、掉进溶洞、一阵风卷 */
export type Carrier = 'crane' | 'carp' | 'portal' | 'cave' | 'swirl'
/** 收进手牌、自己挑时机打出的道具 */
export type Item = 'escape' | 'freeRent' | 'tripleDice' | 'fixedDie' | 'halfRent' | 'fengshui'
/** 手牌上限 */
export const HAND_MAX = 3

export type CardEffect =
  | {kind: 'gain'; amount: number}
  | {kind: 'pay'; amount: number}
  /** 每位对手付你 */
  | {kind: 'collect'; amount: number}
  /** 你付每位对手 */
  | {kind: 'payEach'; amount: number}
  /** 所有没破产的人都领 */
  | {kind: 'everyone'; amount: number}
  /** 你名下每块地领 */
  | {kind: 'perTile'; amount: number}
  /** 你名下每层房子付 */
  | {kind: 'repairs'; perLevel: number}
  | {kind: 'goto'; tile: string; by: Carrier}
  /** 前方最近一块没人买的地；没有就原地 */
  | {kind: 'gotoUnowned'; by: Carrier}
  | {kind: 'ludi'}
  /** 正数往前、负数往后；fly 一口气飞过去 */
  | {kind: 'step'; n: number; rain?: boolean; fly?: boolean}
  /** 现在身家最高的对手，他最高的一栋房子降一级 */
  | {kind: 'windRichest'}
  | {kind: 'item'; item: Item}

export interface CardDef {
  id: string
  deck: CardDeck
  title: string
  /** 卡面正文，十几个字讲清楚发生了什么、对你怎样 */
  text: string
  effect: CardEffect
}

export const DECK_NAME: Record<CardDeck, string> = {chance: '机会', venture: '奇遇'}

export const ITEM_NAME: Record<Item, string> = {
  escape: '出洞符',
  freeRent: '免单金牌',
  tripleDice: '三颗骰',
  fixedDie: '定点骰',
  halfRent: '半价帖',
  fengshui: '风水罗盘',
}
export const ITEM_TIP: Record<Item, string> = {
  escape: '困在芦笛岩时打出，马上出洞照常掷骰',
  freeRent: '掷骰前打出：这回合过路钱一分不给',
  tripleDice: '掷骰前打出：这回合掷三颗骰',
  fixedDie: '掷骰前打出：一颗骰由你定点',
  halfRent: '掷骰前打出：这回合过路钱减半',
  fengshui: '掷骰前打出：对手一处房子降一层',
}
/** 打出时要选目标：定点骰选 1–6，风水罗盘选对手的一块地 */
export const ITEM_TARGET: Partial<Record<Item, 'pip' | 'rivalLand'>> = {fixedDie: 'pip', fengshui: 'rivalLand'}

export const CARDS: readonly CardDef[] = [
  // ── 机会：锦囊 ──
  {
    id: 'noodle',
    deck: 'chance',
    title: '米粉免单',
    text: '老友粉店抽中免单，还倒找你 80',
    effect: {kind: 'gain', amount: 80},
  },
  {
    id: 'raft-fare',
    deck: 'chance',
    title: '竹筏涨价',
    text: '漓江水涨，船票贵了，付 60',
    effect: {kind: 'pay', amount: 60},
  },
  {
    id: 'moon-photo',
    deck: 'chance',
    title: '水月走红',
    text: '象山水月一张照片火了，领 150',
    effect: {kind: 'gain', amount: 150},
  },
  {
    id: 'osmanthus-cake',
    deck: 'chance',
    title: '桂花糕卖空',
    text: '一早上卖空三笼，领 100',
    effect: {kind: 'gain', amount: 100},
  },
  {id: 'lost-cave', deck: 'chance', title: '钻错洞', text: '跟丢了导游，困在芦笛岩一回合', effect: {kind: 'ludi'}},
  {
    id: 'ebike-ticket',
    deck: 'chance',
    title: '电驴吃罚单',
    text: '载人还闯红灯，罚 50',
    effect: {kind: 'pay', amount: 50},
  },
  {
    id: 'taro',
    deck: 'chance',
    title: '赶圩卖芋头',
    text: '一筐荔浦芋卖了个好价，领 120',
    effect: {kind: 'gain', amount: 120},
  },
  {
    id: 'old-street',
    deck: 'chance',
    title: '修缮老街',
    text: '名下每层房子付 25 修缮费',
    effect: {kind: 'repairs', perLevel: 25},
  },
  {
    id: 'good-rain',
    deck: 'chance',
    title: '一场好雨',
    text: '头顶飘来一朵雨云，顺水再走 3 步',
    effect: {kind: 'step', n: 3, rain: true},
  },
  {
    id: 'home',
    deck: 'chance',
    title: '回十字街',
    text: '老街坊喊你回去，领一份工资',
    effect: {kind: 'goto', tile: 'shizijie', by: 'swirl'},
  },
  {
    id: 'talisman',
    deck: 'chance',
    title: '出洞符',
    text: '收进手牌：困在芦笛岩时打出，马上出洞',
    effect: {kind: 'item', item: 'escape'},
  },
  {
    id: 'gold-pass',
    deck: 'chance',
    title: '免单金牌',
    text: '收进手牌：打出后这回合过路钱一分不给',
    effect: {kind: 'item', item: 'freeRent'},
  },
  {
    id: 'chess-tip',
    deck: 'chance',
    title: '棋摊指点',
    text: '十字街下棋的老伯教你一手，收进手牌：一颗骰由你定点',
    effect: {kind: 'item', item: 'fixedDie'},
  },
  {
    id: 'half-coupon',
    deck: 'chance',
    title: '半价帖',
    text: '景区派发半价帖，收进手牌：过路钱减半一次',
    effect: {kind: 'item', item: 'halfRent'},
  },
  // ── 奇遇 ──
  {
    id: 'song-duel',
    deck: 'venture',
    title: '对歌夺魁',
    text: '山歌一开口全场叫好，每位对手付你 40',
    effect: {kind: 'collect', amount: 40},
  },
  {
    id: 'xiuqiu',
    deck: 'venture',
    title: '绣球落怀',
    text: '一只绣球从天上落进你怀里，领 200',
    effect: {kind: 'gain', amount: 200},
  },
  {
    id: 'carp',
    deck: 'venture',
    title: '漓江神鱼',
    text: '大鲤鱼跃出江面，驮你去兴坪',
    effect: {kind: 'goto', tile: 'xingping', by: 'carp'},
  },
  {
    id: 'crane',
    deck: 'venture',
    title: '纸鹤送行',
    text: '纸鹤驮你飞到前方第一块空地',
    effect: {kind: 'gotoUnowned', by: 'crane'},
  },
  {
    id: 'moon-gate',
    deck: 'venture',
    title: '穿月而过',
    text: '钻进月亮山的洞，一步跨到阳朔',
    effect: {kind: 'goto', tile: 'moon-hill', by: 'portal'},
  },
  {
    id: 'petal-rain',
    deck: 'venture',
    title: '满城桂花雨',
    text: '桂花落满全城，人人领 50',
    effect: {kind: 'everyone', amount: 50},
  },
  {
    id: 'harvest',
    deck: 'venture',
    title: '龙脊丰收',
    text: '梯田一片金黄，名下每块地领 40',
    effect: {kind: 'perTile', amount: 40},
  },
  {
    id: 'trunk-jet',
    deck: 'venture',
    title: '象鼻喷泉',
    text: '象鼻山吸一口江水，把你喷出 5 格',
    effect: {kind: 'step', n: 5, fly: true},
  },
  {
    id: 'feast',
    deck: 'venture',
    title: '王城夜宴',
    text: '你做东请全场，付每人 30',
    effect: {kind: 'payEach', amount: 30},
  },
  {
    id: 'whirlwind',
    deck: 'venture',
    title: '妖风只吹首富',
    text: '首富最高的那栋房子被吹回一层',
    effect: {kind: 'windRichest'},
  },
  {
    id: 'sanhua',
    deck: 'venture',
    title: '三花酒上头',
    text: '多喝了两杯，晕乎乎倒退 3 步',
    effect: {kind: 'step', n: -3},
  },
  {
    id: 'three-dice',
    deck: 'venture',
    title: '三颗骰',
    text: '收进手牌：打出后这回合掷三颗骰',
    effect: {kind: 'item', item: 'tripleDice'},
  },
  {
    id: 'compass',
    deck: 'venture',
    title: '风水罗盘',
    text: '山里捡到一只罗盘，收进手牌：对手一处房子降一层',
    effect: {kind: 'item', item: 'fengshui'},
  },
]

export const cardById = (id: string) => CARDS.find(c => c.id === id)
