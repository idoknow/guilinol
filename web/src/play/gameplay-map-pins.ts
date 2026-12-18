// 全城玩法地图点位（IDOK-1106）：地图图标、筛选条、浮卡、搜索共用的唯一数据源。
// 纯数据 + 纯函数：不引 three.js、不碰 DOM，Node 单测可以直接 import。
// 坐标是世界 x / z（米，北上，z 向南增大），优先从各玩法自己的布局文件读取；
// 只有源文件会拉起 three.js 的（交通劝导站、walk/boat 的停靠点），在这里抄一份并注明出处。
import {resolveDrinksSite, shouldMountDrinksShop} from '../drinks/site'
import {DRINKS_SHOP_BRAND} from '../drinks/shop/brand'
import {TIANYUAN_SITE} from '../mifen/site'
import {listShops, MOD_GARAGE_SHOP_ID} from '../game/shops'
import {SZJ_ORIGIN, SZJ_WELLS} from '../shizijie/frame'
import {XXG_PORTAL_SPECS, indoorToWorld} from '../xiaoxianggang/frame'
import {POLE} from '../flag/layout'
import {SCREEN} from '../square-screen/layout'
import {helipad} from '../helicopter/site'
import {HALL_DOORS} from '../airport-hall/frame'
import {HOSP_DOORS} from '../hospital/frame'
import {MISSIONS, type MissionLine} from '../missions'
import fishShores from '../fishing/shores.json'
import {FREE_DOCKS} from '../walk/free-docks'
import {spots, waterDocks} from './spots'
import {busMapStops} from './bus-map'
import {QIXING_SITES} from '../qixing/sites'
import {mapLandmarks} from './map-landmarks'
import {YOUCHA_DOOR, YOUCHA_SHOP_NAME} from '../youcha/site'
import {RONGDONG_DOOR, RONGDONG_NAME} from '../rongdong/site'
import {COUNTER as TRIKE_COUNTER, toWorld as trikeRentalWorld} from '../stall/rental/site'
import {FUJIA_DOOR, FUJIA_HALL_NAME} from '../fujia/site'

export type GameplayFamilyId = 'food_work' | 'city_life' | 'scenic_water' | 'transit_air' | 'duty_mission'

export type GameplayCategoryId =
  | 'mifen'
  | 'drinks'
  | 'youcha'
  | 'stall_luosifen'
  | 'stall_bbq'
  | 'stall_suanye'
  | 'trike_rental'
  | 'ebike_shop'
  | 'mod_garage'
  | 'clothing_shop'
  | 'smoke_shop'
  | 'hospital'
  | 'shizijie_b1'
  | 'xiaoxianggang'
  | 'flag_raise'
  | 'square_screen'
  | 'cards'
  | 'merryland'
  | 'fujia_board'
  | 'boat_dock'
  | 'fishing'
  | 'scenic_photo'
  | 'swim'
  | 'qixing_park'
  | 'rongdong'
  | 'helicopter'
  | 'airport_hall'
  | 'bus_stop'
  | 'drone'
  | 'taxi_ride'
  | 'traffic_duty'
  | 'mission_noodle'
  | 'mission_errand'
  | 'mission_race'
  | 'mission_taxi'

/** 27 类玩法 + 个人电驴 + 4 枚区域地标几何微徽 = 32 枚图标。 */
export type GameplayIconId = GameplayCategoryId | 'owned_ebike' | 'lm_hub' | 'lm_scenic' | 'lm_civic' | 'lm_campus'

export type GameplayTier = 1 | 2 | 3
export type GameplayPlacement = 'fixed' | 'anywhere'
/**
 * 大地图上怎么出现：
 * - `badge`：玩法徽章，画布 + 右侧兴趣点列表 + 搜索 + 点选，不受迷雾影响；
 * - `scenic`：景册打卡印，点亮（迷雾散开）后才画，带已 / 未打卡双态；
 * - `bus`：公交图层画（站点车标 + 线路）；
 * - `menu`：不上图，从 `L` 互动菜单进（任务的接单点只用于静态审计）；
 * - `anywhere`：随地可玩，没有点位。
 */
/**
 * 和玩家钱包的关系（只算进出服务端钱包的钱，见 lib/economy.ts）：
 * `earn` 能赚钱（有 REWARD_RULES / 任务表登记的入账来源），`spend` 能消费（purchase / service 扣费）。
 * 米粉店经营用的是店里自己的资金（mifen/state.ts `funds`），不进钱包，所以不标。
 */
export type GameplayMoney = 'earn' | 'spend'
export type GameplayMapLayer = 'badge' | 'scenic' | 'bus' | 'menu' | 'anywhere'

export interface FamilyColors {
  /** 底托（矿物色） */ fill: string
  /** 内剪影 */ glyph: string
  /** 底托锁边 */ ring: string
}
export interface GameplayFamily {
  id: GameplayFamilyId
  label: string
  iconId: GameplayIconId
  palette: {ink: FamilyColors; street: FamilyColors}
}

// 两套底图都用暖白剪影 #fbf8f0：
// 宣纸底图琥珀 3.7:1、其余 ≥ 5:1；街头底图换深饱和矿物色，剪影对底托全部 ≥ 4.5:1，外圈由浅奶油护盾 + 深炭锁边托住。
export const GAMEPLAY_FAMILIES: readonly GameplayFamily[] = [
  {
    id: 'food_work',
    label: '饮食打工',
    iconId: 'mifen',
    palette: {
      ink: {fill: '#b84735', glyph: '#fbf8f0', ring: '#7d281b'},
      street: {fill: '#b23a24', glyph: '#fbf8f0', ring: '#5e1b0f'},
    },
  },
  {
    id: 'city_life',
    label: '市井休闲',
    iconId: 'xiaoxianggang',
    palette: {
      ink: {fill: '#b57214', glyph: '#fbf8f0', ring: '#3b2d18'},
      street: {fill: '#9c5a06', glyph: '#fbf8f0', ring: '#4d2c03'},
    },
  },
  {
    id: 'scenic_water',
    label: '山水舟渔',
    iconId: 'boat_dock',
    palette: {
      ink: {fill: '#1d6f67', glyph: '#fbf8f0', ring: '#0e433d'},
      street: {fill: '#0e7266', glyph: '#fbf8f0', ring: '#063a34'},
    },
  },
  {
    id: 'transit_air',
    label: '出行低空',
    iconId: 'helicopter',
    palette: {
      ink: {fill: '#26558a', glyph: '#fbf8f0', ring: '#153459'},
      street: {fill: '#1e5fa8', glyph: '#fbf8f0', ring: '#0c2d55'},
    },
  },
  {
    id: 'duty_mission',
    label: '执勤任务',
    iconId: 'traffic_duty',
    palette: {
      ink: {fill: '#694a80', glyph: '#fbf8f0', ring: '#3f2852'},
      street: {fill: '#7347a0', glyph: '#fbf8f0', ring: '#38204f'},
    },
  },
]
export const GAMEPLAY_FAMILY_BY_ID = Object.fromEntries(GAMEPLAY_FAMILIES.map(f => [f.id, f])) as Record<
  GameplayFamilyId,
  GameplayFamily
>

export interface GameplayCategory {
  id: GameplayCategoryId
  family: GameplayFamilyId
  iconId: GameplayIconId
  /** 浮卡 / 搜索里的全名 */ label: string
  /** 筛选条与画布短名，2–4 字 */ shortLabel: string
  tier: GameplayTier
  placement: GameplayPlacement
  mapLayer: GameplayMapLayer
  /** 能赚钱 / 能消费，兴趣点列表上标小图标；不标 = 与钱包无关 */
  money?: readonly GameplayMoney[]
  /** 连锁 / 同类多处（分店、钓点）：兴趣点列表合成一行、左右切换，这里是那一行的标题 */
  carousel?: string
  /** 玩法代码所在目录或文件（相对仓库根） */ modulePath: string
  /** 浮卡元数据里的一句状态，2–4 字 */ actionHint: string
  /** 搜索关键字 */ keywords: string
}

const cat = (c: Omit<GameplayCategory, 'mapLayer'> & {mapLayer?: GameplayMapLayer}): GameplayCategory => ({
  ...c,
  mapLayer: c.mapLayer ?? (c.placement === 'anywhere' ? 'anywhere' : 'badge'),
})
export const GAMEPLAY_CATEGORIES: readonly GameplayCategory[] = [
  cat({
    id: 'mifen',
    family: 'food_work',
    iconId: 'mifen',
    label: '田源米粉店',
    shortLabel: '米粉',
    tier: 1,
    placement: 'fixed',
    modulePath: 'web/src/mifen',
    actionHint: '米粉打工',
    keywords: '米粉 田源 粉店 桂林米粉 打工 煮粉',
  }),
  cat({
    id: 'drinks',
    family: 'food_work',
    iconId: 'drinks',
    label: '蜜雪林城',
    shortLabel: '茶饮',
    tier: 1,
    placement: 'fixed',
    money: ['earn', 'spend'], // 当店员入账 mission_errand:mixue_staff_shift；点单买饮品 drinks/hold/payment
    modulePath: 'web/src/drinks',
    actionHint: '茶饮打工',
    keywords: '蜜雪 林城 茶饮 奶茶 饮品 打工 点单',
  }),
  cat({
    id: 'youcha',
    family: 'food_work',
    iconId: 'youcha',
    label: `${YOUCHA_SHOP_NAME}打油茶`,
    shortLabel: '打油茶',
    tier: 1,
    placement: 'fixed',
    money: ['earn'], // 客人付茶钱、打赏 mission_errand:youcha_jinlongzhai
    modulePath: 'web/src/youcha',
    actionHint: '现捶油茶',
    keywords: '油茶 打油茶 恭城油茶 金龙寨 金龍寨 解放西路 捶茶 打工',
  }),
  cat({
    id: 'stall_luosifen',
    family: 'food_work',
    iconId: 'stall_luosifen',
    label: '三轮车螺蛳粉摊',
    shortLabel: '螺蛳粉',
    tier: 2,
    placement: 'anywhere',
    money: ['earn'], // 出餐收钱 mission_errand:stall_luosifen
    modulePath: 'web/src/stall/kinds/luosifen',
    actionHint: '租车摆摊',
    keywords: '螺蛳粉 摆摊 三轮车 夜宵 酸笋 夜市',
  }),
  cat({
    id: 'stall_bbq',
    family: 'food_work',
    iconId: 'stall_bbq',
    label: '三轮车烧烤摊',
    shortLabel: '烧烤',
    tier: 2,
    placement: 'anywhere',
    money: ['earn'], // 出餐收钱 mission_errand:stall_bbq
    modulePath: 'web/src/stall/kinds/bbq',
    actionHint: '租车摆摊',
    keywords: '烧烤 烤串 撸串 羊肉串 摆摊 三轮车 夜宵 夜市',
  }),
  cat({
    id: 'stall_suanye',
    family: 'food_work',
    iconId: 'stall_suanye',
    label: '三轮车酸嘢摊',
    shortLabel: '酸嘢',
    tier: 2,
    placement: 'anywhere',
    money: ['earn'], // 称重收钱 mission_errand:stall_suanye
    modulePath: 'web/src/stall/kinds/suanye',
    actionHint: '租车摆摊',
    keywords: '酸嘢 酸野 腌果 青芒 菠萝 摆摊 三轮车 夜市',
  }),
  cat({
    id: 'trike_rental',
    family: 'food_work',
    iconId: 'trike_rental',
    label: '三多路三轮车行',
    shortLabel: '三轮车行',
    tier: 2,
    placement: 'fixed',
    money: ['spend'], // 租金 + 押金（按时还车押金退回 trike_deposit）
    modulePath: 'web/src/stall',
    actionHint: '租车摆摊',
    keywords: '三轮车 租车 摆摊 出摊 押金 车行 三多路 夜市',
  }),
  cat({
    id: 'ebike_shop',
    family: 'city_life',
    iconId: 'ebike_shop',
    label: '电驴车行',
    shortLabel: '电驴',
    tier: 1,
    placement: 'fixed',
    money: ['spend'], // game/shops 购车 executePurchase
    carousel: '漓行电驴行',
    modulePath: 'web/src/game/shops.ts',
    actionHint: '买车试驾',
    keywords: '电驴 电动车 车行 买车 试驾 充电 分店',
  }),
  cat({
    id: 'mod_garage',
    family: 'city_life',
    iconId: 'mod_garage',
    label: '桂火改装',
    shortLabel: '改装',
    tier: 1,
    placement: 'fixed',
    money: ['earn', 'spend'], // 改装件 executePurchase；炸街战报 mission_errand:street_show
    modulePath: 'web/src/mod-garage',
    actionHint: '改车炸街',
    keywords: '改装 电摩 轮毂 车膜 灯光 喇叭 烧胎 炸街 乐群路 桂火',
  }),
  cat({
    id: 'clothing_shop',
    family: 'city_life',
    iconId: 'clothing_shop',
    label: '服饰店',
    shortLabel: '服饰',
    tier: 1,
    placement: 'fixed',
    money: ['earn', 'spend'], // boutique 买衣服 executePurchase；街拍局酬劳 mission_errand:lishang_street_snap
    carousel: '漓尚服饰',
    modulePath: 'web/src/boutique/index.ts',
    actionHint: '换装 · 街拍局',
    keywords: '服饰 服装 买衣服 换装 衣橱 分店 街拍 搭配 拍照',
  }),
  cat({
    id: 'smoke_shop',
    family: 'city_life',
    iconId: 'smoke_shop',
    label: '烟酒铺',
    shortLabel: '烟酒',
    tier: 1,
    placement: 'fixed',
    money: ['spend'], // game/shops 买烟 executePurchase
    carousel: '桂香烟酒',
    modulePath: 'web/src/game/shops.ts',
    actionHint: '买烟',
    keywords: '香烟 烟酒 买烟 烟铺 桂香 十字街 分店',
  }),
  cat({
    id: 'hospital',
    family: 'city_life',
    iconId: 'hospital',
    label: '桂林市人民医院',
    shortLabel: '医院',
    tier: 1,
    placement: 'fixed',
    modulePath: 'web/src/hospital',
    actionHint: '步入就医',
    keywords: '医院 人民医院 门诊 急诊 120 急救 看病 文明路',
  }),
  cat({
    id: 'shizijie_b1',
    family: 'city_life',
    iconId: 'shizijie_b1',
    label: '十字街地下商业街',
    shortLabel: '地下街',
    tier: 1,
    placement: 'fixed',
    modulePath: 'web/src/shizijie',
    actionHint: '逛地下街',
    keywords: '十字街 地下街 地下商业街 地下通道 商圈',
  }),
  cat({
    id: 'xiaoxianggang',
    family: 'city_life',
    iconId: 'xiaoxianggang',
    label: '小香港地下街',
    shortLabel: '小香港',
    tier: 1,
    placement: 'fixed',
    modulePath: 'web/src/xiaoxianggang',
    actionHint: '逛地下街',
    keywords: '小香港 地下街 地下商场 中心广场 商场',
  }),
  cat({
    id: 'flag_raise',
    family: 'city_life',
    iconId: 'flag_raise',
    label: '中心广场升旗台',
    shortLabel: '升旗',
    tier: 2,
    placement: 'fixed',
    modulePath: 'web/src/flag',
    actionHint: '升旗',
    keywords: '升旗 国旗 旗杆 升旗台 中心广场',
  }),
  cat({
    id: 'square_screen',
    family: 'city_life',
    iconId: 'square_screen',
    label: '中心广场大屏',
    shortLabel: '大屏',
    tier: 2,
    placement: 'fixed',
    modulePath: 'web/src/square-screen',
    actionHint: '看大屏',
    keywords: '大屏 屏幕 巨幕 中心广场 体育馆',
  }),
  cat({
    id: 'cards',
    family: 'city_life',
    iconId: 'cards',
    label: '棋牌室',
    shortLabel: '棋牌室',
    tier: 1,
    placement: 'fixed',
    money: ['earn', 'spend'], // 牌局输赢 cardsTransaction
    carousel: '桂柳棋牌室',
    modulePath: 'web/src/cards',
    actionHint: '打牌麻将',
    keywords: '棋牌室 桂柳棋牌室 牌局 打牌 麻将 字牌 斗地主 棋牌 桂柳 分店',
  }),
  cat({
    id: 'merryland',
    family: 'city_life',
    iconId: 'merryland',
    label: '笑满天主题乐园',
    shortLabel: '笑满天',
    tier: 1,
    placement: 'fixed',
    modulePath: 'web/src/merryland',
    actionHint: '搭专线进园',
    keywords: '笑满天 乐园 游乐园 主题乐园 旅游专线 大巴 兴安 过山车 摩天轮',
  }),
  cat({
    id: 'fujia_board',
    family: 'city_life',
    iconId: 'fujia_board',
    label: FUJIA_HALL_NAME,
    shortLabel: '桌游',
    tier: 1,
    placement: 'fixed',
    money: ['spend'], // 入座费 game/commerce chargeFujiaEntry
    modulePath: 'web/src/fujia',
    actionHint: '进馆开桌',
    keywords: '桌游 桌游馆 富甲天下 大富翁 地产 骰子 棋盘 十字街',
  }),
  cat({
    id: 'fishing',
    family: 'scenic_water',
    iconId: 'fishing',
    label: '钓点',
    shortLabel: '钓鱼',
    tier: 2,
    placement: 'fixed',
    money: ['earn', 'spend'], // 卖鱼 fishing:sale；买鱼饵 fishing/inventory buy
    carousel: '钓点',
    modulePath: 'web/src/fishing',
    actionHint: '钓鱼',
    keywords: '钓鱼 钓点 渔 鱼竿 垂钓',
  }),
  cat({
    id: 'boat_dock',
    family: 'scenic_water',
    iconId: 'boat_dock',
    label: '划船码头',
    shortLabel: '划船',
    tier: 2,
    placement: 'fixed',
    carousel: '码头',
    modulePath: 'web/src/walk/boat.ts',
    actionHint: '划船',
    keywords: '码头 划船 开船 竹筏 游船 小船',
  }),
  cat({
    id: 'scenic_photo',
    family: 'scenic_water',
    iconId: 'scenic_photo',
    label: '景册打卡',
    shortLabel: '打卡',
    tier: 2,
    placement: 'fixed',
    mapLayer: 'scenic',
    money: ['earn'], // 首次找到发观景点赏金 spot_bounty
    modulePath: 'web/src/play/spots.ts',
    actionHint: '拍照盖印',
    keywords: '观景点 景册 打卡 拍照 盖印',
  }),
  cat({
    id: 'swim',
    family: 'scenic_water',
    iconId: 'swim',
    label: '亲水游泳',
    shortLabel: '游泳',
    tier: 2,
    placement: 'fixed',
    modulePath: 'web/src/swim',
    actionHint: '下水游泳',
    keywords: '游泳 亲水 下水 潜水 冬泳 漓江 杉湖',
  }),
  cat({
    id: 'qixing_park',
    family: 'scenic_water',
    iconId: 'qixing_park',
    label: '七星公园游园',
    shortLabel: '七星',
    tier: 2,
    placement: 'fixed',
    modulePath: 'web/src/qixing',
    actionHint: '游园赏景',
    keywords: '七星公园 七星 游园 骆驼山 花桥 碑林 赏景',
  }),
  cat({
    id: 'rongdong',
    family: 'scenic_water',
    iconId: 'rongdong',
    label: RONGDONG_NAME,
    shortLabel: '溶洞',
    tier: 2,
    placement: 'fixed',
    modulePath: 'web/src/rongdong',
    actionHint: '提灯探洞',
    keywords: '溶洞 七彩溶洞 普陀山 七星公园 钟乳石 石幔 探洞 折光 点灯 解谜',
  }),
  cat({
    id: 'helicopter',
    family: 'transit_air',
    iconId: 'helicopter',
    label: '观光直升机',
    shortLabel: '直升机',
    tier: 1,
    placement: 'fixed',
    money: ['spend'], // 观光票 helicopter_tour（server/helicopter.mjs）
    modulePath: 'web/src/helicopter',
    actionHint: '低空观光',
    keywords: '直升机 停机坪 观光 低空 飞行',
  }),
  cat({
    id: 'airport_hall',
    family: 'transit_air',
    iconId: 'airport_hall',
    label: '两江机场 T2',
    shortLabel: '机场',
    tier: 1,
    placement: 'fixed',
    modulePath: 'web/src/airport-hall',
    actionHint: '逛航站楼',
    keywords: '机场 两江 航站楼 T2 飞机 候机',
  }),
  cat({
    id: 'bus_stop',
    family: 'transit_air',
    iconId: 'bus_stop',
    label: '公交站',
    shortLabel: '公交',
    tier: 3,
    placement: 'fixed',
    mapLayer: 'bus',
    money: ['spend'], // 乘车扣费 bus/payment（service）
    modulePath: 'web/src/bus',
    actionHint: '坐公交',
    keywords: '公交 公交站 巴士 车站',
  }),
  cat({
    id: 'drone',
    family: 'transit_air',
    iconId: 'drone',
    label: '无人机',
    shortLabel: '无人机',
    tier: 1,
    placement: 'anywhere',
    modulePath: 'web/src/drone',
    actionHint: '随地放飞',
    keywords: '无人机 航拍 放飞 遥控',
  }),
  cat({
    id: 'taxi_ride',
    family: 'transit_air',
    iconId: 'taxi_ride',
    label: '龟龟打车',
    shortLabel: '打车',
    tier: 1,
    placement: 'anywhere',
    money: ['spend'], // 车费 taxi:ride（service）
    modulePath: 'web/src/taxi-ride',
    actionHint: '随地叫车',
    keywords: '打车 龟龟 出租车 叫车 的士',
  }),
  cat({
    id: 'traffic_duty',
    family: 'duty_mission',
    iconId: 'traffic_duty',
    label: '文明交通劝导站',
    shortLabel: '劝导',
    tier: 1,
    placement: 'fixed',
    money: ['earn'], // 执勤报酬 mission_errand:traffic_duty_jiefang
    modulePath: 'web/src/traffic-duty',
    actionHint: '交通劝导',
    keywords: '交警 劝导 执勤 文明交通 指挥交通 解放桥 哨子',
  }),
  cat({
    id: 'mission_noodle',
    family: 'duty_mission',
    iconId: 'mission_noodle',
    label: '米粉外卖',
    shortLabel: '外卖',
    tier: 2,
    placement: 'fixed',
    mapLayer: 'menu',
    money: ['earn'], // 任务报酬 MISSION_SOURCES
    modulePath: 'web/src/missions',
    actionHint: '送外卖',
    keywords: '外卖 送粉 送餐 米粉外卖 任务',
  }),
  cat({
    id: 'mission_errand',
    family: 'duty_mission',
    iconId: 'mission_errand',
    label: '同城跑腿',
    shortLabel: '跑腿',
    tier: 2,
    placement: 'fixed',
    mapLayer: 'menu',
    money: ['earn'], // 任务报酬 MISSION_SOURCES
    modulePath: 'web/src/missions',
    actionHint: '跑腿',
    keywords: '跑腿 快递 送货 取件 任务',
  }),
  cat({
    id: 'mission_race',
    family: 'duty_mission',
    iconId: 'mission_race',
    label: '街道竞速',
    shortLabel: '竞速',
    tier: 2,
    placement: 'fixed',
    mapLayer: 'menu',
    money: ['earn'], // 任务报酬 MISSION_SOURCES
    modulePath: 'web/src/missions',
    actionHint: '竞速',
    keywords: '竞速 赛车 比赛 计时 任务',
  }),
  cat({
    id: 'mission_taxi',
    family: 'duty_mission',
    iconId: 'mission_taxi',
    label: '专车接单',
    shortLabel: '专车',
    tier: 2,
    placement: 'fixed',
    mapLayer: 'menu',
    money: ['earn'], // 任务报酬 MISSION_SOURCES
    modulePath: 'web/src/missions',
    actionHint: '专车接单',
    keywords: '专车 出租 接单 载客 网约车 任务',
  }),
]
export const GAMEPLAY_CATEGORY_BY_ID = Object.fromEntries(GAMEPLAY_CATEGORIES.map(c => [c.id, c])) as Record<
  GameplayCategoryId,
  GameplayCategory
>

export interface GameplayPin {
  id: string
  category: GameplayCategoryId
  family: GameplayFamilyId
  iconId: GameplayIconId
  name: string
  /** 画布短名，2–6 字（全名超过 6 字时画布写它） */ shortName: string
  sub: string
  x: number
  z: number
  tier: GameplayTier
  keywords: string
  // 原生对象引用：点开后直接走 goSpot / goShop / goDock / goPoint
  spotId?: string
  shopId?: string
  dockId?: string
  missionId?: string
  fishId?: string
  busId?: number
  /** 这个点位在大地图街区层级顶替的区域地标（map-landmarks.ts 的 id）：同一处地方只画玩法徽章。 */
  landmarkId?: string
}

export interface GameplayAnywhereEntry {
  id: 'drone' | 'taxi_ride' | 'stall_luosifen' | 'stall_bbq' | 'stall_suanye'
  category: GameplayCategoryId
  family: GameplayFamilyId
  iconId: GameplayIconId
  name: string
  shortName: string
  keywords: string
}

function pin(
  category: GameplayCategoryId,
  p: Omit<GameplayPin, 'category' | 'family' | 'iconId' | 'tier' | 'keywords'> & {
    tier?: GameplayTier
    keywords?: string
  },
): GameplayPin {
  const c = GAMEPLAY_CATEGORY_BY_ID[category]
  return {
    ...p,
    category,
    family: c.family,
    iconId: c.iconId,
    tier: p.tier ?? c.tier,
    keywords: `${p.name} ${p.keywords ?? ''} ${c.keywords}`.trim(),
  }
}
const round = (v: number) => Math.round(v * 10) / 10

/** 解放桥文明交通劝导站，同 traffic-duty/npc-officer.ts 的 JIEFANG_OFFICER_SPOT（那个文件会拉起 three.js）。 */
const TRAFFIC_DUTY_SPOT = {x: -266.2, z: 26.2}
/** 其余自由划船码头，同 walk/free-docks.ts 的岸点（榕湖、解放桥两处主码头见 spots.ts waterDocks）。 */
const MAIN_DOCKS = new Set(['ronghu', 'jiefang'])
const EXTRA_MOORINGS = FREE_DOCKS.filter(d => !MAIN_DOCKS.has(d.id)).map(d => ({
  id: d.id,
  name: d.name.endsWith('码头') ? d.name : `${d.name}码头`,
  short: d.short,
  x: d.bank[0],
  z: d.bank[1],
}))
/** 亲水游泳下水点：象鼻山漓江岸、杉湖岸同 scripts/verify-swim.mjs 的岸点；桃花江、榕湖借钓点岸线（swim/water-query 会拉起 three.js）。 */
const SWIM_ENTRIES: readonly {id: string; name: string; short: string; sub: string; x: number; z: number}[] = [
  {id: 'xiangbi', name: '象鼻山漓江亲水岸', short: '象山亲水', sub: '漓江缓水岸 · 走进水里游泳', x: -740, z: 868},
  {id: 'shanhu', name: '杉湖亲水岸', short: '杉湖亲水', sub: '两江四湖 · 走进水里游泳', x: -842, z: 542},
  {id: 'taohuajiang', name: '桃花江亲水岸', short: '桃花江', sub: '桃花江缓水 · 走进水里游泳', x: -1172, z: 1052},
  {id: 'ronghu', name: '榕湖亲水岸', short: '榕湖亲水', sub: '两江四湖 · 走进水里游泳', x: -1352, z: 280},
]
/** 七星公园游园点顶替的区域地标：「七星公园·花桥」徽标就落在华夏之光广场上（相距约 2 m）。 */
const QIXING_LANDMARK: Readonly<Record<string, string>> = {'huaxia-plaza': 'qixing-park'}
const MISSION_CATEGORY: Record<MissionLine, GameplayCategoryId> = {
  noodle: 'mission_noodle',
  errand: 'mission_errand',
  race: 'mission_race',
  taxi: 'mission_taxi',
}

/**
 * 现场读一遍各玩法布局，拼出全部固定点位。大地图（画布、兴趣点列表、搜索、点选）只读这里。
 * `search` 是页面的 `location.search`：`?drinksSite=` 换茶饮店落位，`?drinks=0` 下架茶饮店。
 */
export function buildGameplayFixedPins(search = ''): GameplayPin[] {
  const out: GameplayPin[] = []
  out.push(
    pin('mifen', {
      id: 'mifen',
      name: '田源米粉店',
      shortName: '田源米粉',
      sub: '米粉店 · 三多路',
      x: TIANYUAN_SITE.triggerPos[0],
      z: TIANYUAN_SITE.triggerPos[2],
      keywords: '田源米粉 三多路 吃粉 送外卖 桂林米粉 卤菜粉 嗦粉 早餐',
    }),
  )
  if (shouldMountDrinksShop({search})) {
    const site = resolveDrinksSite(search),
      brand = DRINKS_SHOP_BRAND
    out.push(
      pin('drinks', {
        id: 'drinks',
        name: brand.displayName,
        shortName: brand.displayName.slice(0, 5),
        sub: `奶茶店 · ${site.label}`,
        x: site.worldX,
        z: site.worldZ,
        keywords: `奶茶店 饮品店 喝奶茶 做茶 ${brand.nameEn} ${brand.mascot.nameZh} 冰淇淋 柠檬水 圣代 甜筒 ${site.label} ${site.address}`,
      }),
    )
  }
  for (const shop of listShops()) {
    const category =
      shop.shopId === MOD_GARAGE_SHOP_ID
        ? 'mod_garage'
        : shop.kind === 'ebike'
          ? 'ebike_shop'
          : shop.kind === 'clothing'
            ? 'clothing_shop'
            : shop.kind === 'smoke'
              ? 'smoke_shop'
              : shop.kind === 'cards'
                ? 'cards'
                : null
    if (!category) continue
    out.push(
      pin(category, {
        id: shop.shopId,
        name: shop.mapMarker.label,
        shortName: shop.displayName.split(' · ')[0].slice(0, 5),
        // 分店名字里已经带了街道：浮卡第二行写城区，不再把店名重复一遍
        sub:
          shop.shopId === MOD_GARAGE_SHOP_ID
            ? '改装台 · 炸街起点'
            : shop.landmarkId.startsWith('branch:')
              ? `${shop.landmarkId.slice(7)} · ${shop.kind === 'cards' ? '棋牌室' : '分店'}`
              : `${shop.displayName.split(' · ')[1] ?? shop.displayName} · 总店`,
        x: shop.triggerPos[0],
        z: shop.triggerPos[2],
        shopId: shop.shopId,
        keywords: shop.mapMarker.keywords,
      }),
    )
  }
  const hospDoor = HOSP_DOORS[0]
  out.push(
    pin('hospital', {
      id: 'hospital',
      name: '桂林市人民医院',
      shortName: '人民医院',
      sub: '门诊大厅 · 步入室内',
      x: hospDoor.world.x,
      z: hospDoor.world.z,
      landmarkId: 'renmin-hospital',
    }),
  )
  // 笑满天在兴安，主城地图上只有中心广场北沿的旅游专线站台（坐标同 map-landmarks 的 merryland-express 与 merryland/contract.ts 的 MLD_STOP.world）。
  const mldStop = mapLandmarks.find(l => l.id === 'merryland-express')
  if (mldStop)
    out.push(
      pin('merryland', {
        id: 'merryland',
        name: '笑满天旅游专线站台',
        shortName: '笑满天专线',
        sub: '中心广场北沿 · 每日 16:00 发车往兴安笑满天',
        x: mldStop.x,
        z: mldStop.z,
        landmarkId: 'merryland-express',
      }),
    )
  const ne = SZJ_WELLS.find(w => w.id === 'ne') ?? SZJ_WELLS[1]
  out.push(
    pin('shizijie_b1', {
      id: 'shizijie_b1',
      name: '十字街地下商业街',
      shortName: '十字街地下街',
      sub: '东北入口 · 下行进商业街',
      x: round(SZJ_ORIGIN.x + ne.x),
      z: round(SZJ_ORIGIN.z + ne.z),
    }),
  )
  out.push(
    pin('youcha', {
      id: 'youcha',
      name: `${YOUCHA_SHOP_NAME}打油茶`,
      shortName: `${YOUCHA_SHOP_NAME}油茶`,
      sub: '解放西路湖光路口 · 一楼现捶现煮',
      x: round(YOUCHA_DOOR.x),
      z: round(YOUCHA_DOOR.z),
    }),
  )
  out.push(
    pin('rongdong', {
      id: 'rongdong',
      name: RONGDONG_NAME,
      shortName: RONGDONG_NAME,
      sub: '普陀山西壁脚 · 提灯折光',
      x: round(RONGDONG_DOOR.x),
      z: round(RONGDONG_DOOR.z),
    }),
  )
  const trikeDesk = trikeRentalWorld(TRIKE_COUNTER.x, TRIKE_COUNTER.z)
  out.push(
    pin('trike_rental', {
      id: 'trike_rental',
      name: '三多路三轮车行',
      shortName: '三轮车行',
      sub: '田源米粉东边 · 租三轮出摊',
      x: round(trikeDesk.x),
      z: round(trikeDesk.z),
    }),
  )
  out.push(
    pin('fujia_board', {
      id: 'fujia_board',
      name: FUJIA_HALL_NAME,
      shortName: '甲天下桌游',
      sub: '十字街东南角 · 富甲天下',
      x: round(FUJIA_DOOR.x),
      z: round(FUJIA_DOOR.z),
    }),
  )
  const portal = XXG_PORTAL_SPECS[0],
    xxg = indoorToWorld({x: portal.along, z: portal.across})
  out.push(
    pin('xiaoxianggang', {
      id: 'xiaoxianggang',
      name: '小香港地下街',
      shortName: '小香港',
      sub: `${portal.label} · 中心广场地下`,
      x: round(xxg.x),
      z: round(xxg.z),
    }),
  )
  out.push(
    pin('flag_raise', {
      id: 'flag_raise',
      name: '中心广场升旗台',
      shortName: '升旗台',
      sub: '走到旗杆下按键升旗',
      x: round(POLE.x),
      z: round(POLE.z),
    }),
  )
  out.push(
    pin('square_screen', {
      id: 'square_screen',
      name: '中心广场大屏',
      shortName: '广场大屏',
      sub: '体育馆外墙巨幕',
      x: round(SCREEN.x),
      z: round(SCREEN.z),
    }),
  )
  for (const dock of waterDocks)
    out.push(
      pin('boat_dock', {
        id: dock.id,
        name: dock.name,
        shortName: dock.name
          .replace(/划船坞$/, '划船')
          .replace(/竹筏码头$/, '竹筏')
          .slice(0, 5),
        sub: dock.sub,
        x: dock.x,
        z: dock.z,
        tier: 1,
        dockId: dock.id,
        keywords: dock.keywords,
      }),
    )
  for (const m of EXTRA_MOORINGS)
    out.push(
      pin('boat_dock', {
        id: `mooring-${m.id}`,
        name: m.name,
        shortName: m.short,
        sub: '水岸码头 · 走近上船',
        x: m.x,
        z: m.z,
      }),
    )
  for (const f of fishShores)
    out.push(
      pin('fishing', {
        id: `fish-${f.id}`,
        name: `${f.name} 钓点`,
        shortName: f.name.replace(/^(漓江|小东江)·/, '').slice(0, 6),
        sub: '走近按 5 拿鱼竿',
        x: f.spot.x,
        z: f.spot.z,
        fishId: f.id,
      }),
    )
  for (const s of SWIM_ENTRIES)
    out.push(pin('swim', {id: `swim-${s.id}`, name: s.name, shortName: s.short, sub: s.sub, x: s.x, z: s.z}))
  for (const s of QIXING_SITES)
    out.push(
      pin('qixing_park', {
        id: `qixing-${s.id}`,
        name: `七星公园 · ${s.name}`,
        shortName: s.name.slice(0, 6),
        sub: s.note,
        x: s.x,
        z: s.z,
        keywords: s.name,
        landmarkId: QIXING_LANDMARK[s.id],
      }),
    )
  for (const s of spots)
    out.push(
      pin('scenic_photo', {
        id: `spot-${s.id}`,
        name: s.name,
        shortName: s.name.slice(0, 5),
        sub: s.sub,
        x: s.x,
        z: s.z,
        spotId: s.id,
      }),
    )
  out.push(
    pin('helicopter', {
      id: 'helicopter',
      name: '观光直升机',
      shortName: '直升机',
      sub: '中心广场停机坪 · 榕城路',
      x: helipad.x,
      z: helipad.z,
      keywords: '停机坪 中心广场 榕城路 空中观光',
    }),
  )
  const door = HALL_DOORS[2]
  out.push(
    pin('airport_hall', {
      id: 'airport_hall',
      name: '两江国际机场 T2 航站楼',
      shortName: '两江机场',
      sub: `${door.id} 号门 · 出发大厅`,
      x: round(door.world.x),
      z: round(door.world.z),
      landmarkId: 'liangjiang-t2',
    }),
  )
  out.push(
    pin('traffic_duty', {
      id: 'traffic_duty',
      name: '解放桥文明交通劝导站',
      shortName: '劝导站',
      sub: '解放桥西桥头',
      x: TRAFFIC_DUTY_SPOT.x,
      z: TRAFFIC_DUTY_SPOT.z,
    }),
  )
  for (const m of MISSIONS) {
    const category = MISSION_CATEGORY[m.line]
    out.push(
      pin(category, {
        id: `mission-${m.id}`,
        name: m.title,
        shortName: GAMEPLAY_CATEGORY_BY_ID[category].label.slice(0, 4),
        sub: m.summary ?? GAMEPLAY_CATEGORY_BY_ID[category].label,
        x: m.giver[0],
        z: m.giver[1],
        missionId: m.id,
      }),
    )
  }
  for (const b of busMapStops)
    out.push(
      pin('bus_stop', {
        id: `bus-${b.id}`,
        name: `${b.name}公交站`,
        shortName: b.name.slice(0, 5),
        sub: b.routes.map(r => r.code).join(' '),
        x: b.x,
        z: b.z,
        busId: b.id,
      }),
    )
  return out
}

export const GAMEPLAY_FIXED_PINS: readonly GameplayPin[] = buildGameplayFixedPins()
export const GAMEPLAY_PIN_BY_ID: ReadonlyMap<string, GameplayPin> = new Map(GAMEPLAY_FIXED_PINS.map(p => [p.id, p]))

export const GAMEPLAY_ANYWHERE_ENTRIES: readonly GameplayAnywhereEntry[] = (
  ['drone', 'taxi_ride', 'stall_luosifen', 'stall_bbq', 'stall_suanye'] as const
).map(id => {
  const c = GAMEPLAY_CATEGORY_BY_ID[id]
  return {
    id,
    category: id,
    family: c.family,
    iconId: c.iconId,
    name: c.label,
    shortName: c.shortLabel,
    keywords: `${c.label} ${c.keywords}`,
  }
})

/** 画布上写的名字：全名不超过 6 字写全名，否则写短名。 */
export const mapLabelOf = (p: {name: string; shortName: string}) => (p.name.length <= 6 ? p.name : p.shortName)

export const moneyOf = (p: {category: GameplayCategoryId}): readonly GameplayMoney[] =>
  GAMEPLAY_CATEGORY_BY_ID[p.category].money ?? []

/** 合成一行时，当前这一处在行里显示的名字：分店写「凤北路店」，钓点写水域名。 */
export function carouselLabelOf(p: Pick<GameplayPin, 'name' | 'sub' | 'shopId' | 'fishId'>): string {
  if (p.shopId) return p.name.split('·')[1] ?? p.sub.split(' · ')[0]
  if (p.fishId) return p.name.replace(/ 钓点$/, '')
  return p.name
}

/**
 * 选中的点位若属于连锁 / 同类多处类别（`carousel`），给出同类全部点位（含它自己），地图上一起高亮；否则空。
 */
export function carouselGroupOf(id: string | undefined, pins: readonly GameplayPin[]): GameplayPin[] {
  const hit = id ? pins.find(p => p.id === id) : undefined
  if (!hit || !GAMEPLAY_CATEGORY_BY_ID[hit.category].carousel) return []
  return pins.filter(p => p.category === hit.category)
}

/**
 * 兴趣点列表的行：同一 `carousel` 类别的点位合成一行（按离玩家由近到远排，默认显示最近的一处），其余一处一行。
 * 只有一处的连锁类别也是普通行。
 */
export function poiListRows<P extends {category: GameplayCategoryId; x: number; z: number}>(
  items: readonly P[],
  here: {x: number; z: number},
): {category: GameplayCategoryId; items: P[]}[] {
  const rows: {category: GameplayCategoryId; items: P[]}[] = []
  const byCat = new Map<GameplayCategoryId, {category: GameplayCategoryId; items: P[]}>()
  for (const item of items) {
    if (!GAMEPLAY_CATEGORY_BY_ID[item.category].carousel) {
      rows.push({category: item.category, items: [item]})
      continue
    }
    let row = byCat.get(item.category)
    if (!row) {
      row = {category: item.category, items: []}
      byCat.set(item.category, row)
      rows.push(row)
    }
    row.items.push(item)
  }
  const d = (p: P) => Math.hypot(p.x - here.x, p.z - here.z)
  for (const row of byCat.values()) row.items.sort((a, b) => d(a) - d(b))
  return rows
}

export const mapLayerOf = (p: {category: GameplayCategoryId}): GameplayMapLayer =>
  GAMEPLAY_CATEGORY_BY_ID[p.category].mapLayer

/**
 * 大地图兴趣点（画布徽章 + 右侧列表 + 点选共用）：`badge` 层全部，`scenic` 层只取已点亮的；
 * 按家族、再按类别登记顺序排好。`contains` 是可玩区判定，区外点位不出。
 */
export function mapPoiPins(
  pins: readonly GameplayPin[],
  opts: {contains(x: number, z: number): boolean; unlocked(x: number, z: number): boolean},
): GameplayPin[] {
  const famOrder = new Map(GAMEPLAY_FAMILIES.map((f, i) => [f.id, i]))
  const catOrder = new Map(GAMEPLAY_CATEGORIES.map((c, i) => [c.id, i]))
  return pins
    .filter(p => {
      const layer = mapLayerOf(p)
      if (layer !== 'badge' && layer !== 'scenic') return false
      if (!opts.contains(p.x, p.z)) return false
      return layer === 'badge' || opts.unlocked(p.x, p.z)
    })
    .map((p, i) => ({p, i}))
    .sort(
      (a, b) =>
        (famOrder.get(a.p.family) ?? 0) - (famOrder.get(b.p.family) ?? 0) ||
        (catOrder.get(a.p.category) ?? 0) - (catOrder.get(b.p.category) ?? 0) ||
        a.i - b.i,
    )
    .map(o => o.p)
}

/** 玩法徽章顶替的区域地标 id → 顶替它的点位（大地图街区层级不再画这些地标，搜索也指向点位）。 */
export function landmarksReplacedByPins(pins: readonly GameplayPin[]): Map<string, GameplayPin> {
  const out = new Map<string, GameplayPin>()
  for (const p of pins) if (p.landmarkId && mapLayerOf(p) === 'badge') out.set(p.landmarkId, p)
  return out
}

/** 已接入地图的玩法模块（守卫单测拿它对照全仓玩法目录，27 类一个不漏）。 */
export const REGISTERED_GAMEPLAY_MODULES: readonly {path: string; categories: readonly GameplayCategoryId[]}[] =
  (() => {
    const byPath = new Map<string, GameplayCategoryId[]>()
    for (const c of GAMEPLAY_CATEGORIES) {
      const list = byPath.get(c.modulePath) ?? []
      list.push(c.id)
      byPath.set(c.modulePath, list)
    }
    return [...byPath].map(([path, categories]) => ({path, categories}))
  })()

// --- 屏幕空间聚合

export interface ScreenPin<P extends {id: string; tier: number; family: string} = GameplayPin> {
  pin: P
  /** 屏幕坐标（CSS px） */ x: number
  y: number
  worldX: number
  worldZ: number
}
export type ClusteredItem<P extends {id: string; tier: number; family: string} = GameplayPin> =
  | ({kind: 'pin'} & ScreenPin<P>)
  | {kind: 'cluster'; x: number; y: number; worldX: number; worldZ: number; count: number; primary: P; members: P[]}

export interface ClusterOptions {
  /** 两个点屏幕距离小于它就并成一枚聚合章 */ radiusPx: number
  /** 只显示这一家族 */ family?: string | null
  /** 只合并同一家族 */ sameFamily?: boolean
  /** tier ≤ 它的点始终单独显示，也不吞别的点 */ standaloneTier?: number
}

/**
 * 确定性聚合：先按 tier 升序、id 字典序排，逐个落位；离已有组的代表点不到 radiusPx 就并进去，
 * 否则自立一组。只有一个成员的组按原样返回 `kind:'pin'`，多个成员返回聚合章（坐标取成员质心）。
 */
export function clusterGameplayPins<P extends {id: string; tier: number; family: string}>(
  items: readonly ScreenPin<P>[],
  opts: ClusterOptions,
): ClusteredItem<P>[] {
  const r2 = opts.radiusPx * opts.radiusPx,
    standalone = opts.standaloneTier ?? 0
  const sorted = items
    .filter(it => !opts.family || it.pin.family === opts.family)
    .slice()
    .sort((a, b) => a.pin.tier - b.pin.tier || (a.pin.id < b.pin.id ? -1 : a.pin.id > b.pin.id ? 1 : 0))
  const groups: {anchor: ScreenPin<P>; members: ScreenPin<P>[]; locked: boolean}[] = []
  for (const it of sorted) {
    const solo = it.pin.tier <= standalone
    let home: (typeof groups)[number] | undefined
    if (!solo) {
      let best = r2
      for (const g of groups) {
        if (g.locked || (opts.sameFamily && g.anchor.pin.family !== it.pin.family)) continue
        const dx = g.anchor.x - it.x,
          dy = g.anchor.y - it.y,
          d = dx * dx + dy * dy
        if (d < best) {
          best = d
          home = g
        }
      }
    }
    if (home) home.members.push(it)
    else groups.push({anchor: it, members: [it], locked: solo})
  }
  return groups.map(g => {
    if (g.members.length === 1) return {kind: 'pin' as const, ...g.anchor}
    let x = 0,
      y = 0,
      wx = 0,
      wz = 0
    for (const m of g.members) {
      x += m.x
      y += m.y
      wx += m.worldX
      wz += m.worldZ
    }
    const n = g.members.length
    return {
      kind: 'cluster' as const,
      x: x / n,
      y: y / n,
      worldX: wx / n,
      worldZ: wz / n,
      count: n,
      primary: g.anchor.pin,
      members: g.members.map(m => m.pin),
    }
  })
}

/**
 * 近景最小间距求解：按 tier 升序、id 字典序排定先后，多轮成对推开，直到任意两枚中心 ≥ gapPx 或跑满 passes 轮。
 * 只改屏幕坐标，worldX / worldZ 原样保留；完全同点按排序序号定一个固定方向拆开，结果与输入顺序无关。
 * 先落位（tier 小）的点挪得少：每对按 tier 权重分摊位移，同 tier 平分。
 */
export function separateCoincidentPins<P extends {id: string; tier: number; family: string}>(
  items: readonly ScreenPin<P>[],
  gapPx = 32,
  passes = 32,
): ScreenPin<P>[] {
  const out = items
    .map(it => ({...it}))
    .sort((a, b) => a.pin.tier - b.pin.tier || (a.pin.id < b.pin.id ? -1 : a.pin.id > b.pin.id ? 1 : 0))
  const n = out.length,
    gap2 = gapPx * gapPx,
    eps = 0.01
  for (let pass = 0; pass < passes; pass++) {
    let moved = false
    for (let i = 0; i < n; i++) {
      for (let j = i + 1; j < n; j++) {
        const a = out[i],
          b = out[j]
        let dx = b.x - a.x,
          dy = b.y - a.y
        const d2 = dx * dx + dy * dy
        if (d2 >= gap2 - eps) continue
        let d = Math.sqrt(d2)
        if (d < 0.5) {
          // 同点：按后者序号绕圈取固定方向（0°, 180°, 90°, 270°, 45°…），确定可复现
          const k = j - i,
            ang = [
              0,
              Math.PI,
              Math.PI / 2,
              -Math.PI / 2,
              Math.PI / 4,
              (-3 * Math.PI) / 4,
              (3 * Math.PI) / 4,
              -Math.PI / 4,
            ][(k - 1) % 8]
          dx = Math.cos(ang)
          dy = Math.sin(ang)
          d = 0
        } else {
          dx /= d
          dy /= d
        }
        const push = gapPx - d + 0.05
        const wa = a.pin.tier < b.pin.tier ? 0.25 : a.pin.tier > b.pin.tier ? 0.75 : 0.5
        a.x -= dx * push * wa
        a.y -= dy * push * wa
        b.x += dx * push * (1 - wa)
        b.y += dy * push * (1 - wa)
        moved = true
      }
    }
    if (!moved) break
  }
  return out
}

/** 距离文案：320m / 1.2km */
/** 兴趣点列表里的距离：10 m 起步、整十米；1 km 以上一位小数，10 km 以上取整。 */
export function formatDistance(meters: number): string {
  if (!Number.isFinite(meters) || meters < 0) return ''
  if (meters >= 1000) return `${(meters / 1000).toFixed(meters >= 10000 ? 0 : 1)} km`
  return `${Math.max(10, Math.round(meters / 10) * 10)} m`
}

/** 搜索：名字、短名、关键字任一命中；随地玩法另算。 */
export function searchGameplay(q: string, pins: readonly GameplayPin[] = GAMEPLAY_FIXED_PINS): GameplayPin[] {
  const s = q.trim().toLowerCase()
  if (!s) return []
  return pins.filter(p => [p.name, p.shortName, p.sub, p.keywords].some(f => f.toLowerCase().includes(s)))
}
export function searchAnywhere(q: string): GameplayAnywhereEntry[] {
  const s = q.trim()
  return s ? GAMEPLAY_ANYWHERE_ENTRIES.filter(e => e.keywords.includes(s)) : []
}
