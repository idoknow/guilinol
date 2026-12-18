/**
 * 富甲天下：棋盘数据与 3D 场景接口约定。
 * 规则层（rules.ts、index.ts）只认这里的类型；3D 棋盘世界（scene/）实现 FujiaScene。
 * 两边各管各的：规则不碰 three.js，场景不碰钱和回合。
 */
import type {Avatar} from '../../../lib/avatar'
import type {EquippedOutfit} from '../game/catalog'
import type {CardDeck, CardDef, Carrier, Item} from './cards'
import type {RoleId} from './roles'

export type {CardDeck, Carrier}
export type TileKind = 'start' | 'land' | 'card' | 'station' | 'industry' | 'corner'
export type Weather = 'clear' | 'mist' | 'rain'

export interface TileDef {
  /** 稳定 id，测试和存档用 */
  id: string
  name: string
  kind: TileKind
  /** 片区，同片区地块全收齐租金翻倍 */
  group?: string
  price?: number
  /** 漓江水路格：角色换乘竹筏 */
  water?: boolean
  deck?: CardDeck
}

/** 32 格真实游线：十字街出发，穿城、两江四湖、下漓江、到阳朔，经机场和王城回十字街。 */
export const TILES: readonly TileDef[] = [
  {id: 'shizijie', name: '十字街', kind: 'start'},
  {id: 'zhengyang', name: '正阳步行街', kind: 'land', group: 'city', price: 60},
  {id: 'chance-1', name: '机会', kind: 'card', deck: 'chance'},
  {id: 'dongxixiang', name: '东西巷', kind: 'land', group: 'city', price: 70},
  {id: 'guilin-station', name: '桂林站', kind: 'station', price: 200},
  {id: 'diecai', name: '叠彩山', kind: 'land', group: 'north', price: 100},
  {id: 'fubo', name: '伏波山', kind: 'land', group: 'north', price: 110},
  {id: 'venture-1', name: '奇遇', kind: 'card', deck: 'venture'},
  {id: 'ludi', name: '芦笛岩', kind: 'corner'},
  {id: 'qixing', name: '七星岩', kind: 'land', group: 'qixing', price: 140},
  {id: 'camel', name: '骆驼峰', kind: 'land', group: 'qixing', price: 150},
  {id: 'mifen-mill', name: '米粉厂', kind: 'industry', price: 150},
  {id: 'xiangbi', name: '象鼻山', kind: 'land', group: 'lakes', price: 180},
  {id: 'twin-pagodas', name: '日月双塔', kind: 'land', group: 'lakes', price: 200},
  {id: 'chance-2', name: '机会', kind: 'card', deck: 'chance'},
  {id: 'rongshan', name: '榕杉湖', kind: 'land', group: 'lakes', price: 180},
  {id: 'night-cruise', name: '两江四湖夜游', kind: 'corner'},
  {id: 'mopan-pier', name: '磨盘山码头', kind: 'station', price: 200, water: true},
  {id: 'guanyan', name: '冠岩', kind: 'land', group: 'upriver', price: 220, water: true},
  {id: 'yangdi', name: '杨堤', kind: 'land', group: 'upriver', price: 230, water: true},
  {id: 'venture-2', name: '奇遇', kind: 'card', deck: 'venture', water: true},
  {id: 'jiuma', name: '九马画山', kind: 'land', group: 'gallery', price: 260, water: true},
  {id: 'xingping', name: '兴坪', kind: 'land', group: 'gallery', price: 280, water: true},
  {id: 'sanhua', name: '三花酒坊', kind: 'industry', price: 150},
  {id: 'yinziyan', name: '银子岩', kind: 'corner'},
  {id: 'west-street', name: '阳朔西街', kind: 'land', group: 'yangshuo', price: 300},
  {id: 'yulong', name: '遇龙河', kind: 'land', group: 'yangshuo', price: 320},
  {id: 'chance-3', name: '机会', kind: 'card', deck: 'chance'},
  {id: 'moon-hill', name: '月亮山', kind: 'land', group: 'yangshuo', price: 300},
  {id: 'airport', name: '两江机场', kind: 'station', price: 200},
  {id: 'longji', name: '龙脊梯田', kind: 'land', group: 'crown', price: 360},
  {id: 'wangcheng', name: '靖江王城', kind: 'land', group: 'crown', price: 400},
]

export const LUDI = TILES.findIndex(t => t.id === 'ludi')

/** 俯视平面上的点：世界 x（东）、z（南） */
export type MapPt = readonly [number, number]

/** 小地图画的东西：沙盘轮廓、漓江和支流、两江四湖、游线、32 格和各自的地块位置 */
export interface MapShape {
  outline: MapPt[]
  rivers: MapPt[][]
  lakes: {x: number; z: number; rx: number; rz: number; rot: number}[]
  route: MapPt[]
  tiles: MapPt[]
  lots: MapPt[]
}

/** 小地图每帧：每个座位站在哪（隐身或出局为 null）、镜头站在哪看向哪 */
export interface MapLive {
  seats: (MapPt | null)[]
  cam: {x: number; z: number; dx: number; dz: number}
}

/** 角色长相：主城捏的人、穿的衣服；AI 用预设。角色配饰按 SeatDef.role 由场景挂上 */
export interface SeatLook {
  avatar: Avatar
  outfit: EquippedOutfit
}

/** 座位色，按座位号固定：0 红、1 蓝、2 绿、3 黄。旗、房子、格子、脚下光圈、界面头像框都用它，四家一眼分清 */
export const SEAT_COLORS = ['#e2483a', '#2f7de6', '#22a55b', '#f0ac1c'] as const
/** 过路钱到这个数算「大出血」：镜头震、掏钱那家脚下炸红圈、头顶冒大字 */
export const BIG_RENT = 300

export interface SeatDef {
  name: string
  /** 归属色（旗、房子、格子、光圈），十六进制；对局里取 SEAT_COLORS[座位号] */
  color: string
  ai: boolean
  look?: SeatLook
  /** 选的桂林角色；场景按它挂标志配饰（斗笠、鲁班尺、药篓…）；不给就先不挂，等 setRole */
  role?: RoleId
}

/** 场景在动画的准确时刻报声音（音效层接） */
export interface SceneSound {
  /** 跳到下一格落地；left 还剩几格（0 = 到了），water 落在水上 */
  hop(left: number, water: boolean): void
  /** 第 i 颗骰子第 bounce 次砸到桌面（1 起），height 是这次弹起的高度 */
  diceHit(i: number, bounce: number, height: number): void
  /** 第 i 枚铜钱落到（n 枚中），bank 是飞回钱庄 */
  coin(i: number, n: number, bank: boolean): void
  /** 开场大厅的两扇门开始推开 */
  door(): void
}

export interface SceneOptions {
  canvas: HTMLCanvasElement
  tiles: readonly TileDef[]
  seats: readonly SeatDef[]
  /** 0 最高 … 4 最低；不传按设备起档，掉帧自动降档 */
  tier?: number
  /** 系统减少动态效果：开场和镜头飞行缩短，粒子减半 */
  reducedMotion?: boolean
  sound?: SceneSound
}

/**
 * 棋盘小世界。所有返回 Promise 的方法在动画播完后 resolve；规则层按顺序 await。
 * 时间：hour 0–24，6 晨雾、12 正午、18 黄昏、21 夜。
 */
export interface FujiaScene {
  /** 角色模型、贴图、几何体就绪 */
  ready: Promise<void>
  /** 开场 CG：桌游馆大厅里四个人围着桌上的棋盘站好，镜头从门口推到桌边，之后慢慢摇着等入座。
   * quick：人已经在店里（联机开桌后按房间座位重搭一桌），不推门，直接站到桌边 */
  hall(quick?: boolean): Promise<void>
  /** 回到一桌补历史时快放：补间加速，补完放回 */
  rush(on: boolean): void
  /** 入局：镜头升到桌顶俯看棋盘 → 扎进去 → 天地亮起来 → 四个人从天上落到十字街（没放过 hall 先放） */
  intro(): Promise<void>
  /** 昼夜过渡到 hour，ms 为过渡时长 */
  setClock(hour: number, ms?: number): Promise<void>
  setWeather(weather: Weather, ms?: number): void
  /** seat 掷骰：大骰子从身后飞过头顶落在面前，停在 values（2 或 3 颗） */
  rollDice(seat: number, values: readonly number[]): Promise<void>
  /** 角色沿 path（格下标，不含起点）一格一格跳；back 为倒着走 */
  move(seat: number, path: readonly number[], back?: boolean): Promise<void>
  /** 象鼻喷泉：一口气飞过 path，落在最后一格 */
  fly(seat: number, path: readonly number[]): Promise<void>
  /** 直接送到某格 */
  warp(seat: number, tile: number, by: Carrier): Promise<void>
  /** 买地：level 0 插归属旗；1–3 房子折纸弹出再实体化；4 地标亮灯 */
  build(tile: number, seat: number, level: number): Promise<void>
  /** 房子被吹回 level 层（0 = 只剩旗） */
  demolish(tile: number, level: number): Promise<void>
  /** 收租 / 付钱：铜钱从 from 飞到 to；-1 是钱庄（天上） */
  coins(from: number, to: number, amount: number): Promise<void>
  /** 从 seat 名下每栋房子飞钱给 seat（丰收）或从房子飞去钱庄（修缮） */
  houseCoins(seat: number, toSeat: boolean, amount: number): Promise<void>
  /** 抽卡：大卡从天上落到角色面前、翻开、飞到镜头前给人看 */
  card(seat: number, card: CardDef): Promise<void>
  /** 卡的小剧场（按卡 id），结算动画之前播 */
  drama(seat: number, cardId: string): Promise<void>
  /** 得到 / 用掉道具 */
  item(seat: number, item: Item, use: boolean): Promise<void>
  /** 落地小剧场：到了这格的气氛（银子岩闪银光、夜游放灯、芦笛岩彩光） */
  arrive(seat: number, tile: number): Promise<void>
  /** 破产：角色坐地上、地块熄灯、旗子倒下 */
  bankrupt(seat: number, tiles: readonly number[]): Promise<void>
  /** 胜利：胜者地块全城亮灯、日月双塔放光、镜头拉远 */
  victory(seat: number): Promise<void>
  /** 收齐片区：整条街一块接一块亮灯，地块之间牵起灯串，最后一声锣 */
  groupLit(tiles: readonly number[], seat: number): Promise<void>
  /** 抵押（on）/ 赎回：抵押的地房子褪成纸白、贴一张当票封条，赎回时揭掉复原 */
  mortgage(tile: number, on: boolean): Promise<void>
  /** 旺季片区：这几块地挂节庆彩旗、飘桂花；换季时换地方，空数组撤掉 */
  setSeason(tiles: readonly number[]): void
  /**
   * 角色绝技亮相：头顶亮招牌 + 各角色专属一小段特效。target：
   * 穿洞 = 去的溶洞格；关洞门、抛绣球、放鸬鹚 = 对手座位；抬梁 = 加盖的地块；其余不给。
   * 只演施法；结果（被关的人传进芦笛岩、叼来的牌、盖楼、掷骰）由流程层随后用 warp / item / build / rollDice 播
   */
  skill(seat: number, role: RoleId, target?: number): Promise<void>
  /** 给座位挂上（换成）角色配饰，并重拍这一家的头像；开局你选完角色时调用 */
  setRole(seat: number, role: RoleId): Promise<void>
  /** 0 号座位（你）分别戴上十套配饰的半身像 dataURL，选角色卡用 */
  gearShots(): Promise<Partial<Record<RoleId, string>>>
  /** 镜头看一块地（拍卖、交易、选目标时给人看）；null 回到当前行动的人 */
  look(tile: number | null): void
  /** 本机掷骰前：跟拍镜头往前方几格那边转一半、拉远一点（看得见要走的路和预告签；竖屏不动）；开始走格或换人自动收回 */
  peek(on: boolean): void
  /** 当前行动的座位：镜头跟他，他脚下的座位色光圈放大、外扩波纹（四家脚下常亮一圈自己的色）；轮到本机座位时自由视角自动收回 */
  setActive(seat: number): void
  /** 自由视角（true）/ 跟随视角（false，默认）：自由时镜头不再跟人，拖动平移、转向、缩放随便看 */
  freeView(on: boolean): void
  /** 视角变了（含轮到本机自动收回、终局拉远）通知界面 */
  onView(cb: (free: boolean) => void): void
  /** 本机座位：单机是 0，联机是自己坐的那座 */
  setHome(seat: number): void
  /** 某格在画布上的像素坐标（界面标签对位用），格子在背面或屏外返回 null */
  tileScreen(tile: number): {x: number; y: number} | null
  /** 某家头顶在画布上的像素坐标（界面上冒 +/− 钱数用）；人不在画面里返回 null */
  headScreen(seat: number): {x: number; y: number} | null
  /** 格子染主人色：每格的主人座位和是否押出去了（押了褪一半），null 无主。换了主人那格先亮一下 */
  owners(list: readonly ({seat: number; mortgaged: boolean} | null)[]): void
  /** 点格子回调（看地契） */
  onPick(cb: (tile: number) => void): void
  /** 小地图底图（不变） */
  mapShape(): MapShape
  /** 小地图每帧的人和镜头 */
  mapLive(): MapLive
  /** 每个座位的胸像（ready 之后才有，dataURL） */
  portraits(): string[]
  resize(w: number, h: number): void
  /** 每帧推进，dt 秒；由 PlayModule.update 调 */
  frame(dt: number): void
  dispose(): void
}

export type CreateScene = (opts: SceneOptions) => FujiaScene
