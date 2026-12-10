// 全城玩法地图图标（IDOK-1106）：32 枚 24×24 原创矢量小像 + 三明治底托 + 同步离屏位图缓存。
// 每枚图标只有一份结构化矢量数据（path / circle / rect / polygon），同一份数据既出 SVG 字符串（筛选条、浮卡、单测），
// 也在离屏 canvas 上用 Path2D 画成 2× 位图（地图画布每帧只 drawImage，不等 Image.onload，首帧即清晰）。
// 约定：不出现文字节点、不用 Emoji、矢量数据里没有连续两个减号。
import type {GameplayIconId, FamilyColors, GameplayTier} from '../gameplay-map-pins'

/** fill = 剪影色实填；stroke = 剪影色描线；cut = 底托色实填（镂空）；cutStroke = 底托色描线（刻线 / 分隔缝） */
export type IconPaint = 'fill' | 'stroke' | 'cut' | 'cutStroke'
interface ShapeBase {
  mode?: IconPaint /** 描线宽（24 网格单位） */
  sw?: number
  evenodd?: boolean
}
export type IconShape =
  | (ShapeBase & {t: 'path'; d: string})
  | (ShapeBase & {t: 'circle'; cx: number; cy: number; r: number})
  | (ShapeBase & {t: 'rect'; x: number; y: number; w: number; h: number; rx?: number})
  | (ShapeBase & {t: 'polygon'; points: string})
export interface IconDef {
  viewBox: '0 0 24 24'
  shapes: readonly IconShape[]
}

const P = (d: string, o: ShapeBase = {}): IconShape => ({t: 'path', d, ...o})
const S = (d: string, sw = 1.8): IconShape => ({t: 'path', d, mode: 'stroke', sw})
const O = (cx: number, cy: number, r: number, o: ShapeBase = {}): IconShape => ({t: 'circle', cx, cy, r, ...o})
const R = (x: number, y: number, w: number, h: number, rx = 0, o: ShapeBase = {}): IconShape => ({
  t: 'rect',
  x,
  y,
  w,
  h,
  rx,
  ...o,
})
const G = (points: string, o: ShapeBase = {}): IconShape => ({t: 'polygon', points, ...o})
const CUT: ShapeBase = {mode: 'cut'}

// 侧身踏板电驴：后座罩 → 低踏板凹口 → 前斜立柱，车把、两只大轮（轮毂镂空）
const SCOOTER: readonly IconShape[] = [
  P('M3 14.8c0-2.8 2-4.6 4.8-4.6h3.4c.7 0 1.1.6.9 1.2l-.8 2.2h4.6l.9 1.2Z'),
  S('M16.2 6.4 18.4 18.2', 2.2),
  S('M14 5.8h4', 2),
  O(6.2, 18.2, 2.8),
  O(18.4, 18.2, 2.8),
  P('M5.2 18.2a1 1 0 1 0 2 0a1 1 0 1 0-2 0ZM17.4 18.2a1 1 0 1 0 2 0a1 1 0 1 0-2 0Z', CUT),
]

const def = (...shapes: IconShape[]): IconDef => ({viewBox: '0 0 24 24', shapes})

export const GAMEPLAY_ICONS: Readonly<Record<GameplayIconId, IconDef>> = {
  // 饮食打工：热气米粉碗 + 双筷 + 两缕热气
  mifen: def(
    P('M3.2 12.2h17.6c0 4.6-3.6 8.3-8.8 8.3S3.2 16.8 3.2 12.2Z'),
    S('M12.4 12.2 16.4 4', 1.9),
    S('M15.8 12.2 20.2 6.2', 1.9),
    S('M6.6 10.2c-1.3-1.4 1.3-2.6 0-4.4', 2),
    S('M10 10.2c-1.3-1.4 1.3-2.6 0-4.4', 2),
  ),
  // 珍珠奶茶：圆顶盖 + 杯沿 + 线框杯身 + 杯底三粒珍珠 + 斜出吸管
  drinks: def(
    S('M12.6 5.4 17.2 1.6', 2),
    P('M6.6 9a5.4 4.2 0 0 1 10.8 0Z'),
    R(5.2, 9, 13.6, 2.2, 1.1),
    P('M7.2 12.6h9.6l-1.2 7.3a1.4 1.4 0 0 1-1.4 1.2H9.8a1.4 1.4 0 0 1-1.4-1.2Z', {mode: 'stroke', sw: 1.8}),
    O(10.6, 18.4, 1.15),
    O(13.4, 18.4, 1.15),
    O(12, 16.1, 1.15),
  ),
  // 螺蛳粉摊：深口碗，碗沿斜靠一只螺（尖螺壳 + 两道镂空螺纹 + 壳口）
  stall_luosifen: def(
    P('M3 12.6h18c0 4.4-3.8 7.8-9 7.8s-9-3.4-9-7.8Z'),
    R(9, 20.2, 6, 1.6, 0.8),
    P('M5.2 10.2a3.6 3.6 0 0 1 1.9-4.7L18 2.2 11.6 11.4a3.6 3.6 0 0 1-6.4-1.2Z'),
    P('M10.2 5.4c.9.7 1.5 1.8 1.6 3.1M13.4 3.9c.6.6 1 1.4 1 2.3', {mode: 'cutStroke', sw: 1}),
    P('M6.2 9.9a1.4 1.2 0 1 0 2.8 0a1.4 1.2 0 1 0-2.8 0Z', CUT),
  ),
  // 烧烤摊：炭槽上斜搭三串（每串两块肉），槽身镂空三点炭火，两条槽腿
  stall_bbq: def(
    S('M7 13.4 9.6 2.6M11.6 13.4 14.2 2.6M16.2 13.4 18.8 2.6', 1.2),
    O(8.05, 9.1, 1.5),
    O(8.8, 6, 1.5),
    O(12.65, 9.1, 1.5),
    O(13.4, 6, 1.5),
    O(17.25, 9.1, 1.5),
    O(18, 6, 1.5),
    P('M3 13.8h18l-1.6 4.6H4.6Z'),
    P(
      'M7.1 16.1a.9 .9 0 1 0 1.8 0a.9 .9 0 1 0-1.8 0ZM11.1 16.1a.9 .9 0 1 0 1.8 0a.9 .9 0 1 0-1.8 0ZM15.1 16.1a.9 .9 0 1 0 1.8 0a.9 .9 0 1 0-1.8 0Z',
      CUT,
    ),
    S('M6 18.4 5 21.6M18 18.4 19 21.6', 1.6),
  ),
  // 酸嘢摊：鱼缸玻璃坛（描线坛身、实心盖），坛里一块菠萝角、一颗青梅、一块芒果丁，腰上一道泡水线
  stall_suanye: def(
    R(6.2, 3.6, 11.6, 2.6, 1.3),
    P(
      'M7.4 7.6h9.2v1.3c1.9 1 2.9 2.8 2.9 4.9v4.8a2.4 2.4 0 0 1-2.4 2.4H6.9a2.4 2.4 0 0 1-2.4-2.4v-4.8c0-2.1 1-3.9 2.9-4.9Z',
      {
        mode: 'stroke',
        sw: 1.8,
      },
    ),
    S('M5.8 12.4h12.4', 1),
    G('7.6,18.6 11.6,18.6 9.4,14.2'),
    O(14.6, 17.2, 1.9),
    R(12.2, 13.2, 2.6, 2.6, 0.5),
  ),
  // 三轮车行：侧看货三轮——前轮、斜叉与车把、坐垫、长车架，后面一只方后斗（两道镂空栏板），后轮在斗下
  trike_rental: def(
    R(10.6, 6.6, 11.2, 7.4, 1),
    P('M14.2 8.4v3.8M17.8 8.4v3.8', {mode: 'cutStroke', sw: 1}),
    S('M5.4 17.6 7.8 6.4', 2),
    S('M6 6.2h3.6', 2),
    R(8.2, 10.2, 2.8, 1.5, 0.75),
    S('M6.4 15.2h15', 1.8),
    O(5.4, 17.6, 2.7),
    O(17.6, 17.6, 2.7),
    P('M4.4 17.6a1 1 0 1 0 2 0a1 1 0 1 0-2 0ZM16.6 17.6a1 1 0 1 0 2 0a1 1 0 1 0-2 0Z', CUT),
  ),
  // 市井休闲：电驴 + 闪电
  ebike_shop: def(...SCOOTER, G('9.4,1.8 5.4,6.2 7.8,6.2 6.6,8.6 10.6,4.4 8.2,4.4 9.4,1.8')),
  // 改装炸街：锻造轮毂（五辐刻线）+ 斜搭扳手 + 一道火花
  mod_garage: def(
    O(8.6, 15.2, 6.4),
    O(8.6, 15.2, 3.6, CUT),
    O(8.6, 15.2, 1.3),
    S('M8.6 11.6v2.2M5.2 14.1l2 .6M6.5 18.2l1.3-1.7M10.7 18.2l-1.3-1.7M12 14.1l-2 .6', 1.1),
    S('M13.4 10.4 18.6 5.2', 2.6),
    O(19.6, 4.2, 2.8),
    G('19.8,4 22.9,1.6 22.9,5.4', CUT),
    G('15.6,13.6 22.4,12.2 17.8,15.2 21.6,18.8 15.4,16.4', {}),
  ),
  // 挺括衬衣：V 领刻线 + 两粒扣
  clothing_shop: def(
    P('M8.6 4 12 6.2 15.4 4 20.6 7.4 18.6 11.4 16.6 10.4V20.4H7.4V10.4L5.4 11.4 3.4 7.4Z'),
    P('M9.4 4.3 12 9 14.6 4.3', {mode: 'cutStroke', sw: 1.6}),
    P(
      'M10.95 13a1.05 1.05 0 1 0 2.1 0a1.05 1.05 0 1 0-2.1 0ZM10.95 16.8a1.05 1.05 0 1 0 2.1 0a1.05 1.05 0 1 0-2.1 0Z',
      CUT,
    ),
  ),
  // 烟酒铺：横置香烟（左段滤嘴刻线）+ 右端烟头火星 + 两缕上升烟雾
  smoke_shop: def(
    R(2.6, 13.4, 15.6, 4.2, 1),
    P('M6.8 13.4v4.2', {mode: 'cutStroke', sw: 1.4}),
    O(19.6, 15.5, 1.6),
    S('M19.6 10.6c-1.3-1.4 1.3-2.6 0-4.4', 1.9),
    S('M15.6 10.2c-1-1.1 1-2.2 0-3.6', 1.6),
  ),
  // 市井休闲：门急诊楼 + 屋檐，医疗十字挖成底托色（矿物底托暖白楼身，非白底红十字）
  hospital: def(
    R(4.4, 7.8, 15.2, 12.6, 1),
    R(3.2, 5.6, 17.6, 2.4, 0.9),
    P('M10.6 10.3h2.8v2.4h2.4v2.8h-2.4v2.4h-2.8v-2.4H8.2v-2.8h2.4Z', CUT),
  ),
  // 侧视下行台阶 + 斜扶手（两根立柱）+ 右上向下箭头
  shizijie_b1: def(
    G('2.6,10.6 6.4,10.6 6.4,13.4 10.2,13.4 10.2,16.2 14,16.2 14,19 17.8,19 17.8,21.4 2.6,21.4'),
    S('M3 3.9 15 12.7', 2),
    S('M6.4 6.4v4.2M14 12v4.2', 1.6),
    S('M19.6 2.8v7.6M16.6 7.6l3 3 3-3', 2.2),
  ),
  // 集市灯笼：挂绳、宽灯帽、实心扁圆灯身刻三道竹骨、流苏
  xiaoxianggang: def(
    S('M12 1.8v4', 1.6),
    R(7.6, 5.8, 8.8, 2.2, 0.6),
    P('M12 8c5.2 0 7.6 2.3 7.6 5s-2.4 5-7.6 5-7.6-2.3-7.6-5 2.4-5 7.6-5Z'),
    P('M9.3 8.6c-1.1 1.2-1.6 2.8-1.6 4.4s.5 3.2 1.6 4.4M14.7 8.6c1.1 1.2 1.6 2.8 1.6 4.4s-.5 3.2-1.6 4.4M12 8.4v9.2', {
      mode: 'cutStroke',
      sw: 1.1,
    }),
    R(7.6, 17.8, 8.8, 2.2, 0.6),
    S('M12 20v2.4', 1.8),
  ),
  // 两级台阶底座 + 旗杆 + 杆顶圆珠 + 飘扬旗面
  flag_raise: def(
    P('M3.6 21.4h16.8v-2.2h-3v-2H6.6v2h-3Z'),
    R(7.4, 3.4, 1.7, 14),
    O(8.25, 2.8, 1.15),
    P('M10.6 4.4c2.4-1.1 4.3.9 6.7 0 1.3-.5 2.4-.6 3.2-.4v6.6c-.8-.2-1.9-.1-3.2.4-2.4.9-4.3-1.1-6.7 0Z'),
  ),
  // 宽幅巨幕 + 播放三角 + 双立柱 + 底梁
  square_screen: def(
    R(2.6, 4.4, 18.8, 11.8, 1.4),
    G('10.2,7.4 10.2,13.2 15.2,10.3', CUT),
    S('M7.6 16.2v3.4M16.4 16.2v3.4'),
    R(4.6, 19.4, 14.8, 1.8, 0.9),
  ),
  // 扇形双牌：后牌左倾、前牌右倾放大，前牌留分隔缝，牌面一枚大方块花色 + 对角两粒角标
  cards: def(
    G('3.4,7 11.8,4.6 15.4,17.6 7,20'),
    G('9.4,3.8 20,5.2 18.2,20 7.6,18.6', {mode: 'cutStroke', sw: 1.8}),
    G('9.4,3.8 20,5.2 18.2,20 7.6,18.6'),
    G('13.9,7.9 16.7,11.9 13.9,15.9 11.1,11.9', CUT),
    O(11.2, 6.9, 1.05, CUT),
    O(16.5, 17, 1.05, CUT),
  ),
  // 打油茶：浅口油茶锅（锅沿一道镂空线），木槌斜插锅里、槌头横在右上，左边一缕热气
  youcha: def(
    S('M6.4 10.4c-1.3-1.4 1.3-2.7 0-4.6', 2),
    S('M10.5 12.3 16.6 4.4', 1.9),
    G('20.21,5.3 18.37,7.67 12.99,3.5 14.83,1.13'),
    R(1.6, 11.6, 20.8, 1.9, 0.95),
    P('M2.6 13.5h18.8l-1.7 5a2.2 2.2 0 0 1-2.1 1.5H6.4a2.2 2.2 0 0 1-2.1-1.5Z'),
    P('M5 15.6h14', {mode: 'cutStroke', sw: 1}),
  ),
  // 笑满天：摩天轮——描线轮辋、三根细辐条、六只吊厢挂在轮辋外（底下一只悬在两腿之间）、镂空轮毂、A 字支腿与底座
  merryland: def(
    O(12, 9.8, 6.2, {mode: 'stroke', sw: 1.6}),
    S('M12 3.6v12.4M6.63 6.7l10.74 6.2M6.63 12.9l10.74-6.2', 0.9),
    S('M12 9.8 7.4 20.6M12 9.8l4.6 10.8', 2),
    R(4.8, 20.3, 14.4, 1.9, 0.95),
    O(12, 2.4, 1.6),
    O(18.41, 6.1, 1.6),
    O(18.41, 13.5, 1.6),
    O(12, 17.2, 1.6),
    O(5.59, 13.5, 1.6),
    O(5.59, 6.1, 1.6),
    O(12, 9.8, 2),
    O(12, 9.8, 0.8, CUT),
  ),
  // 桌游：左一枚棋子（圆头、领圈、钟形身、底座），右一颗等轴骰子，三面以刻缝分开，顶 1 点、左 2 点、右 3 点
  fujia_board: def(
    O(5.3, 6.6, 2.5),
    R(2.7, 9.2, 5.2, 1.4, 0.7),
    P('M4 10.4h2.6c.3 2.9 1.4 6 2.5 8.6H1.5c1.1-2.6 2.2-5.7 2.5-8.6Z'),
    R(1.1, 18.9, 8.4, 2.1, 1.05),
    G('15.9,6.2 22.2,9.84 22.2,17.11 15.9,20.75 9.6,17.11 9.6,9.84'),
    P('M9.6 9.84 15.9 13.48 22.2 9.84M15.9 13.48V20.75', {mode: 'cutStroke', sw: 1.4}),
    O(15.9, 9.84, 1.4, CUT),
    O(11.36, 13.04, 1.05, CUT),
    O(14.14, 17.55, 1.05, CUT),
    O(17.29, 18.35, 1, CUT),
    O(19.05, 15.3, 1, CUT),
    O(20.81, 12.24, 1, CUT),
  ),
  // 山水舟渔：漓江竹筏篷顶 + 两根篷柱 + 船身 + 水波
  boat_dock: def(
    P('M6.8 6.4h10.4l1.8 3.4H5Z'),
    S('M7.6 9.8v3.6M16.4 9.8v3.6', 1.7),
    P('M2.8 13.6h18.4l-2.4 3.8a1.8 1.8 0 0 1-1.5.8H6.7a1.8 1.8 0 0 1-1.5-.8Z'),
    S('M2.8 21.2c1.5-1.1 3-1.1 4.6 0s3 1.1 4.6 0 3-1.1 4.6 0 3 1.1 4.6 0', 1.9),
  ),
  // 弯弧鱼竿 + 钓线 + 跃水鲤鱼（鱼眼镂空）
  fishing: def(
    S('M3.2 21.2Q5.6 8.6 19.8 3.4', 2.2),
    S('M19.8 3.4v6', 1.3),
    P('M7.4 15.6c2.7-3.7 7.4-4.4 10.6-1.7l3-2.5v8.4l-3-2.5c-3.2 2.7-7.9 2-10.6-1.7Z'),
    O(10.4, 15, 1, CUT),
  ),
  // 取景相机：顶棱镜机身 + 镜头圆环 + 闪灯窗
  scenic_photo: def(
    P(
      'M2.8 9.2c0-1.2.9-2.1 2.1-2.1h2.7l1.7-2.5h5.4l1.7 2.5h2.7c1.2 0 2.1.9 2.1 2.1v9.1c0 1.2-.9 2.1-2.1 2.1H4.9c-1.2 0-2.1-.9-2.1-2.1Z',
    ),
    O(12, 13.5, 4.6, CUT),
    O(12, 13.5, 2.7),
    R(16.6, 9, 2.2, 1.5, 0.4, CUT),
  ),
  // 出行低空：侧视直升机——长主旋翼 + 桨毂立柱、机头朝右的舱体（座舱窗镂空）、细尾梁、竖尾桨、两脚滑橇
  helicopter: def(
    S('M2.6 4.2h18.8', 2.2),
    S('M13.6 4.2v3.6', 2),
    P('M9.4 7.8h5.6c3 0 5.6 2.4 5.6 5.4 0 1.2-.9 2.2-2.1 2.2H10.6c-.7 0-1.2-.5-1.2-1.2Z'),
    P('M15.4 9.4h.2c1.7 0 3.1 1.2 3.5 2.8h-3.7Z', CUT),
    S('M3.4 10.2 9.6 11.8', 2.2),
    S('M3 7.4v5.8', 1.8),
    S('M11.6 15.4v3.4M17.4 15.4v3.4', 1.7),
    S('M8.2 18.8h11.2c.9 0 1.6-.5 1.9-1.3', 1.9),
  ),
  // 昂首起飞的客机 + 跑道
  airport_hall: def(
    G(
      '19.92,4.08 19.7,6.13 16.03,9.81 18.5,18.23 17.23,19.5 13.48,12.36 10.23,15.61 10.72,18.93 9.73,19.92 7.61,16.39 4.08,14.27 5.07,13.28 8.39,13.77 11.64,10.52 4.5,6.77 5.78,5.5 14.19,7.97 17.87,4.3',
    ),
    S('M2.8 21.6h6.6', 1.7),
  ),
  // 公交车头：前窗、双灯、两只轮
  bus_stop: def(
    P('M7.6 3.4h8.8c1.5 0 2.6 1.1 2.6 2.6v11.6H5V6c0-1.5 1.1-2.6 2.6-2.6Z'),
    R(7, 6.4, 10, 5.6, 1, CUT),
    P(
      'M7.15 14.8a1.25 1.25 0 1 0 2.5 0a1.25 1.25 0 1 0-2.5 0ZM14.35 14.8a1.25 1.25 0 1 0 2.5 0a1.25 1.25 0 1 0-2.5 0Z',
      CUT,
    ),
    P('M6.4 17h3v2.6a.8 .8 0 0 1-.8.8H7.2a.8 .8 0 0 1-.8-.8ZM14.6 17h3v2.6a.8 .8 0 0 1-.8.8h-1.4a.8 .8 0 0 1-.8-.8Z'),
  ),
  // X 型四旋翼：机臂、机身、四个桨护圈
  drone: def(
    S('M6.2 6.2 17.8 17.8M17.8 6.2 6.2 17.8', 2.1),
    R(9, 9, 6, 6, 1.5),
    P(
      'M3 6.2a3.2 3.2 0 1 0 6.4 0a3.2 3.2 0 1 0-6.4 0ZM14.6 6.2a3.2 3.2 0 1 0 6.4 0a3.2 3.2 0 1 0-6.4 0ZM3 17.8a3.2 3.2 0 1 0 6.4 0a3.2 3.2 0 1 0-6.4 0ZM14.6 17.8a3.2 3.2 0 1 0 6.4 0a3.2 3.2 0 1 0-6.4 0Z',
      {mode: 'stroke', sw: 1.9},
    ),
  ),
  // 顶灯出租车正面：顶灯、车身、前窗、双灯、两只轮
  taxi_ride: def(
    R(9.8, 2.4, 4.4, 2.2, 0.7),
    P(
      'M4.4 18.6V13.2c0-.9.5-1.7 1.2-2.1l1.6-3.7A2 2 0 0 1 9 6.2h6a2 2 0 0 1 1.8 1.2l1.6 3.7c.7.4 1.2 1.2 1.2 2.1v5.4Z',
    ),
    G('8.1,11 9.5,8.2 14.5,8.2 15.9,11', CUT),
    P('M6.4 14.5a1.2 1.2 0 1 0 2.4 0a1.2 1.2 0 1 0-2.4 0ZM15.2 14.5a1.2 1.2 0 1 0 2.4 0a1.2 1.2 0 1 0-2.4 0Z', CUT),
    P('M5 18h3.2v2.6H5ZM15.8 18H19v2.6h-3.2Z'),
  ),
  // 执勤任务：交通锥 + 两道反光带（反光带挖成底托色），宽底座；不画任何徽章
  traffic_duty: def(
    P('M10.2 3.4h3.6l4.7 14.8H5.5Z'),
    R(3.2, 18.2, 17.6, 2.9, 1),
    G('8.4,9.2 15.6,9.2 16.42,11.8 7.58,11.8', CUT),
    G('7.01,13.6 16.99,13.6 17.69,15.8 6.31,15.8', CUT),
  ),
  // 米粉外卖：放大的满口碗 + 碗脚，三缕粗热气，左侧三道速度线表示在路上
  mission_noodle: def(
    P('M6 11.4h16c0 4.7-3.6 8.3-8 8.3s-8-3.6-8-8.3Z'),
    R(10.8, 19.2, 6.4, 2.2, 0.8),
    S('M10.2 9.2c-1.4-1.5 1.4-2.9 0-4.8M14 9.2c-1.4-1.5 1.4-2.9 0-4.8M17.8 9.2c-1.4-1.5 1.4-2.9 0-4.8', 2.4),
    S('M1.6 12.4h2.8M2.2 15.4h2.6M3.2 18.4h2', 2),
  ),
  // 折叠快递盒：三个面留缝 + 封箱胶带
  mission_errand: def(
    G('12,2.8 20.4,7 12,11.2 3.6,7'),
    P('M7.8 4.9 16.2 9.1', {mode: 'cutStroke', sw: 1.6}),
    G('3.6,8.8 11.1,12.6 11.1,21.2 3.6,17.2'),
    G('12.9,12.6 20.4,8.8 20.4,17.2 12.9,21.2'),
  ),
  // 方格竞速旗：粗旗杆 + 3 × 2 大棋盘格（三格挖空），外框重描一圈保住旗形
  mission_race: def(
    R(3.2, 2.6, 2.2, 19, 0.8),
    R(6.2, 3.2, 14.6, 10.4, 0.8),
    R(11.07, 3.2, 4.86, 5.2, 0, CUT),
    R(6.2, 8.4, 4.87, 5.2, 0, CUT),
    R(15.93, 8.4, 4.87, 5.2, 0, CUT),
    R(6.2, 3.2, 14.6, 10.4, 0.8, {mode: 'stroke', sw: 1.4}),
  ),
  // 方向盘
  mission_taxi: def(O(12, 12, 8, {mode: 'stroke', sw: 2.4}), O(12, 12, 2.6), S('M4 12h5.4M14.6 12H20M12 14.6V20', 2.2)),
  // 亲水游泳：侧身自由泳——圆头、出水划臂弧线、肩背，下方两道水波
  swim: def(
    O(17.6, 7.6, 2.6),
    S('M3.8 12.2C5 7.8 8.8 5.4 12.8 6.6', 2.4),
    S('M8.8 12.4 13.4 9.8l3.4 1.8', 2.2),
    S('M2.4 16.2c1.6-1.2 3.2-1.2 4.8 0s3.2 1.2 4.8 0 3.2-1.2 4.8 0 3.2 1.2 4.8 0', 2.1),
    S('M2.4 20.4c1.6-1.2 3.2-1.2 4.8 0s3.2 1.2 4.8 0 3.2-1.2 4.8 0 3.2 1.2 4.8 0', 2.1),
  ),
  // 七星公园：上方驼峰双丘剪影，下方单孔石拱桥（拱洞镂空）
  qixing_park: def(
    P('M2.4 12.6c1.2-3.8 3-6.8 5.4-6.8 2 0 2.8 2.6 4.1 2.6 1.3 0 2.2-4.6 5-4.6 2.4 0 3.8 4.4 4.7 8.8Z'),
    P('M2.2 15h19.6v6.2h-3.4a6.4 4.6 0 0 0-12.8 0H2.2Z'),
    S('M2.2 14.9h19.6', 1.2),
  ),
  // 七彩溶洞：孤峰剪影，山脚镂空一道拱形洞口，拱顶垂两根钟乳石，洞里一颗菱形晶光
  rongdong: def(
    P('M2 21.6c.6-6 2.1-10.6 4.4-13.7C8.3 5.4 10.1 3.6 12 3.6s3.7 1.8 5.6 4.3c2.3 3.1 3.8 7.7 4.4 13.7Z'),
    P('M7 21.6v-4.4a5 5 0 0 1 10 0v4.4Z', CUT),
    G('9.4,13.6 11,12.4 10.5,15.4'),
    G('12.8,12.3 14.6,13.4 13.4,14.9'),
    G('12,16.2 13.7,18.6 12,21 10.3,18.6'),
  ),
  // 个人电驴停放点
  owned_ebike: def(...SCOOTER),
  // 区域地标几何微徽：交通枢纽菱环、双峰剪影、亭檐三柱、展卷书页
  lm_hub: def(P('M12 2.8 21.2 12 12 21.2 2.8 12ZM12 7.6 7.6 12 12 16.4 16.4 12Z', {evenodd: true}), O(12, 12, 1.9)),
  lm_scenic: def(
    P('M2.6 18.6C4.8 18.6 5.4 7.4 8.6 5.6c3 1.4 3.4 6.4 3.9 8.4.9-3.8 1.9-6.2 4-6.6 2.6.9 3 11.2 4.9 11.2Z'),
    S('M3 21.4h18', 2.4),
  ),
  lm_civic: def(
    P('M2.4 9.8C6.2 9.2 9.6 6.8 12 3.2c2.4 3.6 5.8 6 9.6 6.6v1.6H2.4Z'),
    S('M6.2 12.8v6.8M12 12.8v6.8M17.8 12.8v6.8', 2.4),
    R(3.6, 19.4, 16.8, 1.8, 0.5),
  ),
  lm_campus: def(
    P('M11.2 6.6C9 5 6 4.4 2.8 4.9v13.4c3.2-.5 6.2.1 8.4 1.7Z'),
    P('M12.8 6.6c2.2-1.6 5.2-2.2 8.4-1.7v13.4c-3.2-.5-6.2.1-8.4 1.7Z'),
  ),
}
export const GAMEPLAY_ICON_IDS = Object.keys(GAMEPLAY_ICONS) as GameplayIconId[]

// --- 底托样式

export type PlateShape = 'octagon' | 'circle' | 'square' | 'soft'
export interface BadgeStyle {
  plate: PlateShape
  fill: string
  glyph: string
  /** 底托边缘锁边 */ ring?: string
  ringWidth?: number
  /** 外护盾（暖白描边） */ shield?: string
  shieldWidth?: number
  /** 护盾外再锁一道深炭细线（街头底图） */ lock?: string
  /** 极轻投影 */ shadow?: boolean
  /** 切角方徽的内框线 */ frame?: string
  /** 右上角已打卡角标底色（勾用 glyph 色） */ check?: string
}
export type MapPaletteName = 'ink' | 'street'

/** 三级权重的尺寸（CSS px）；小地图乘 MINI_SCALE。 */
export const TIER_SIZE: Readonly<Record<GameplayTier, number>> = {1: 28, 2: 23, 3: 18}
export const MINI_SCALE = 0.72
const PLATE_BY_TIER: Readonly<Record<GameplayTier, PlateShape>> = {1: 'octagon', 2: 'circle', 3: 'square'}
const shieldFor = (palette: MapPaletteName) =>
  palette === 'street'
    ? {shield: 'rgba(244,239,226,.92)', shieldWidth: 1.8, lock: '#101418', shadow: false}
    : {shield: '#fbf8f0', shieldWidth: 1.8, shadow: true}

export function gameplayBadgeStyle(colors: FamilyColors, tier: GameplayTier, palette: MapPaletteName): BadgeStyle {
  return {
    plate: PLATE_BY_TIER[tier],
    fill: colors.fill,
    glyph: colors.glyph,
    ring: colors.ring,
    ringWidth: 1,
    ...(tier === 1 ? {frame: colors.glyph} : {}),
    ...shieldFor(palette),
  }
}
/** 已打卡角标：深赭实心圆 + 暖白勾 + 暖白护边，比底托更深更大，缩到小地图也认得出。 */
const CHECK_INK = '#4a170d'
const checkGeom = (half: number) => ({x: half * 0.74, y: -half * 0.74, r: Math.max(4, half * 0.4)})
/** 景册打卡：已打卡 = 实心朱砂 + 暖白相机 + 右上深色打勾角标；未打卡 = 宣纸底 + 朱砂边线 + 朱砂相机。 */
export function scenicBadgeStyle(done: boolean, palette: MapPaletteName): BadgeStyle {
  return done
    ? {
        plate: 'circle',
        fill: '#a9503c',
        glyph: '#fbf8f0',
        ring: '#6e2a1c',
        ringWidth: 1,
        check: CHECK_INK,
        ...shieldFor(palette),
      }
    : {plate: 'circle', fill: '#fbf8f0', glyph: '#a9503c', ring: '#a9503c', ringWidth: 2, ...shieldFor(palette)}
}
/** 个人电驴：青玉底托 + 暖白电驴。 */
export function ownedEbikeStyle(palette: MapPaletteName): BadgeStyle {
  return {plate: 'circle', fill: '#20a89a', glyph: '#fbf8f0', ring: '#0b5149', ringWidth: 1.2, ...shieldFor(palette)}
}
/** 区域地标：柔和八角浅底托 + 地标色几何微徽，权重低于玩法图标。 */
export function landmarkBadgeStyle(color: string, fill: string, tier: 1 | 2): BadgeStyle {
  return {plate: 'soft', fill, glyph: color, ring: color, ringWidth: tier === 1 ? 1.6 : 1.3}
}

// --- 几何

const GLYPH_RATIO: Readonly<Record<PlateShape, number>> = {octagon: 0.64, circle: 0.68, square: 0.7, soft: 0.7}
function octagonPoints(half: number, cut: number): number[] {
  const c = half * cut
  return [
    -half + c,
    -half,
    half - c,
    -half,
    half,
    -half + c,
    half,
    half - c,
    half - c,
    half,
    -half + c,
    half,
    -half,
    half - c,
    -half,
    -half + c,
  ]
}
function platePath(plate: PlateShape, half: number): Path2D {
  const p = new Path2D()
  if (plate === 'circle') p.arc(0, 0, half, 0, Math.PI * 2)
  else if (plate === 'square') p.roundRect(-half, -half, half * 2, half * 2, half * 0.56)
  else {
    const pts = octagonPoints(half, plate === 'soft' ? 0.52 : 0.3)
    p.moveTo(pts[0], pts[1])
    for (let i = 2; i < pts.length; i += 2) p.lineTo(pts[i], pts[i + 1])
    p.closePath()
  }
  return p
}
const num = (v: number) => String(Math.round(v * 100) / 100)
function plateSvg(plate: PlateShape, cx: number, cy: number, half: number, attrs: string): string {
  if (plate === 'circle') return `<circle cx="${num(cx)}" cy="${num(cy)}" r="${num(half)}" ${attrs}/>`
  if (plate === 'square')
    return `<rect x="${num(cx - half)}" y="${num(cy - half)}" width="${num(half * 2)}" height="${num(half * 2)}" rx="${num(half * 0.56)}" ${attrs}/>`
  const pts = octagonPoints(half, plate === 'soft' ? 0.52 : 0.3)
  const list: string[] = []
  for (let i = 0; i < pts.length; i += 2) list.push(`${num(cx + pts[i])},${num(cy + pts[i + 1])}`)
  return `<polygon points="${list.join(' ')}" ${attrs}/>`
}

// --- SVG 字符串

function shapeSvg(s: IconShape, paint: string): string {
  const stroke = s.mode === 'stroke' || s.mode === 'cutStroke'
  const a = stroke
    ? `fill="none" stroke="${paint}" stroke-width="${num(s.sw ?? 1.8)}" stroke-linecap="round" stroke-linejoin="round"`
    : `fill="${paint}"${s.evenodd ? ' fill-rule="evenodd"' : ''}`
  switch (s.t) {
    case 'path':
      return `<path d="${s.d}" ${a}/>`
    case 'circle':
      return `<circle cx="${num(s.cx)}" cy="${num(s.cy)}" r="${num(s.r)}" ${a}/>`
    case 'rect':
      return `<rect x="${num(s.x)}" y="${num(s.y)}" width="${num(s.w)}" height="${num(s.h)}"${s.rx ? ` rx="${num(s.rx)}"` : ''} ${a}/>`
    case 'polygon':
      return `<polygon points="${s.points}" ${a}/>`
  }
}
const isCut = (s: IconShape) => s.mode === 'cut' || s.mode === 'cutStroke'
let svgUid = 0

/** 只有剪影：镂空用逐级遮罩真正挖透（透明），颜色默认 currentColor，给按钮、筛选条用。 */
function glyphSvgBody(icon: IconDef, color: string): string {
  let body = '',
    defs = ''
  for (const s of icon.shapes) {
    if (!isCut(s)) {
      body += shapeSvg(s, color)
      continue
    }
    svgUid = (svgUid + 1) % 1e9
    const id = `gmi${svgUid}`
    defs += `<mask id="${id}" maskUnits="userSpaceOnUse" x="0" y="0" width="24" height="24"><rect width="24" height="24" fill="#fff"/>${shapeSvg(s, '#000')}</mask>`
    body = `<g mask="url(#${id})">${body}</g>`
  }
  return (defs ? `<defs>${defs}</defs>` : '') + body
}

export interface IconSvgOptions {
  /** 输出边长（CSS px）。带底托时是底托边长，护盾另外外扩。 */ size?: number
  /** 只画剪影时的颜色，默认 currentColor */ color?: string
  /** 给了就画整枚三明治徽章 */ badge?: BadgeStyle
  className?: string
}

/** 纯 SVG 字符串（无文字节点、无 Emoji）。 */
export function renderIconSvg(iconId: GameplayIconId, opts: IconSvgOptions = {}): string {
  const icon = GAMEPLAY_ICONS[iconId],
    size = opts.size ?? 24
  const cls = opts.className ? ` class="${opts.className}"` : ''
  if (!opts.badge) {
    return `<svg${cls} viewBox="0 0 24 24" width="${num(size)}" height="${num(size)}" aria-hidden="true" focusable="false">${glyphSvgBody(icon, opts.color ?? 'currentColor')}</svg>`
  }
  const b = opts.badge,
    half = size / 2,
    sw = b.shield ? (b.shieldWidth ?? 1.8) : 0,
    pad = sw + (b.lock ? 1 : 0) + 1 + (b.check ? 1.6 : 0)
  const total = size + pad * 2,
    c = total / 2
  let out = ''
  if (b.lock) out += plateSvg(b.plate, c, c, half + sw + 0.5, `fill="${b.lock}"`)
  if (b.shield) out += plateSvg(b.plate, c, c, half + sw, `fill="${b.shield}"`)
  out += plateSvg(b.plate, c, c, half, `fill="${b.fill}"`)
  if (b.ring)
    out += plateSvg(
      b.plate,
      c,
      c,
      half - (b.ringWidth ?? 1) / 2,
      `fill="none" stroke="${b.ring}" stroke-width="${num(b.ringWidth ?? 1)}"`,
    )
  if (b.frame && size >= 20)
    out += plateSvg(b.plate, c, c, half - 2.4, `fill="none" stroke="${b.frame}" stroke-opacity=".42" stroke-width=".9"`)
  const gs = size * GLYPH_RATIO[b.plate],
    k = gs / 24
  let glyph = ''
  for (const s of icon.shapes) glyph += shapeSvg(s, isCut(s) ? b.fill : b.glyph)
  out += `<g transform="translate(${num(c - gs / 2)} ${num(c - gs / 2)}) scale(${Math.round(k * 10000) / 10000})">${glyph}</g>`
  if (b.check) out += checkSvg(b, c, half)
  return `<svg${cls} viewBox="0 0 ${num(total)} ${num(total)}" width="${num(total)}" height="${num(total)}" aria-hidden="true" focusable="false">${out}</svg>`
}
function checkSvg(b: BadgeStyle, c: number, half: number): string {
  const k = checkGeom(half),
    x = c + k.x,
    y = c + k.y,
    r = k.r
  return (
    `<circle cx="${num(x)}" cy="${num(y)}" r="${num(r + 1.3)}" fill="${b.shield ?? '#fbf8f0'}"/><circle cx="${num(x)}" cy="${num(y)}" r="${num(r)}" fill="${b.check}"/>` +
    `<path d="M${num(x - r * 0.5)} ${num(y)}L${num(x - r * 0.12)} ${num(y + r * 0.4)}L${num(x + r * 0.5)} ${num(y - r * 0.36)}" fill="none" stroke="${b.glyph}" stroke-width="${num(Math.max(1.3, r * 0.36))}" stroke-linecap="round" stroke-linejoin="round"/>`
  )
}

// --- 离屏位图（同步绘制 + LRU）

export interface BadgeSprite {
  canvas: HTMLCanvasElement /** CSS px */
  w: number
  h: number
}
const SPRITE_MAX = 320
const sprites = new Map<string, BadgeSprite>()
const shapePaths = new Map<IconShape, Path2D>()

function shapePath(s: IconShape): Path2D {
  let p = shapePaths.get(s)
  if (p) return p
  if (s.t === 'path') p = new Path2D(s.d)
  else {
    p = new Path2D()
    if (s.t === 'circle') p.arc(s.cx, s.cy, s.r, 0, Math.PI * 2)
    else if (s.t === 'rect') {
      if (s.rx) p.roundRect(s.x, s.y, s.w, s.h, s.rx)
      else p.rect(s.x, s.y, s.w, s.h)
    } else {
      const v = s.points
        .trim()
        .split(/[\s,]+/)
        .map(Number)
      p.moveTo(v[0], v[1])
      for (let i = 2; i + 1 < v.length; i += 2) p.lineTo(v[i], v[i + 1])
      p.closePath()
    }
  }
  shapePaths.set(s, p)
  return p
}
function cacheGet(key: string): BadgeSprite | undefined {
  const hit = sprites.get(key)
  if (hit) {
    sprites.delete(key)
    sprites.set(key, hit)
  }
  return hit
}
function cachePut(key: string, sprite: BadgeSprite) {
  sprites.set(key, sprite)
  if (sprites.size > SPRITE_MAX) sprites.delete(sprites.keys().next().value as string)
}
function makeCanvas(w: number, h: number, scale: number) {
  const canvas = document.createElement('canvas')
  canvas.width = Math.ceil(w * scale)
  canvas.height = Math.ceil(h * scale)
  const g = canvas.getContext('2d')
  if (!g) throw new Error('2d canvas context unavailable')
  g.setTransform(scale, 0, 0, scale, 0, 0)
  return {canvas, g}
}
/** 位图倍率：至少 2×，高 DPR 屏跟到 3×。 */
export const spriteScale = (dpr: number) => Math.max(2, Math.min(3, Math.ceil(dpr)))

function paintGlyph(g: CanvasRenderingContext2D, icon: IconDef, size: number, b: BadgeStyle) {
  const gs = size * GLYPH_RATIO[b.plate]
  g.save()
  g.translate(-gs / 2, -gs / 2)
  g.scale(gs / 24, gs / 24)
  g.lineCap = 'round'
  g.lineJoin = 'round'
  for (const s of icon.shapes) {
    const color = isCut(s) ? b.fill : b.glyph,
      path = shapePath(s)
    if (s.mode === 'stroke' || s.mode === 'cutStroke') {
      g.strokeStyle = color
      g.lineWidth = s.sw ?? 1.8
      g.stroke(path)
    } else {
      g.fillStyle = color
      g.fill(path, s.evenodd ? 'evenodd' : 'nonzero')
    }
  }
  g.restore()
}

/** 同步取（或现画）一枚徽章位图。key 由图标、尺寸、样式、倍率拼成。 */
export function getBadgeSprite(iconId: GameplayIconId, size: number, b: BadgeStyle, dpr: number): BadgeSprite {
  const scale = spriteScale(dpr)
  const key = `${iconId}|${size}|${scale}|${b.plate}|${b.fill}|${b.glyph}|${b.ring ?? ''}|${b.ringWidth ?? ''}|${b.shield ?? ''}|${b.lock ?? ''}|${b.shadow ? 1 : 0}|${b.frame ?? ''}|${b.check ?? ''}`
  const hit = cacheGet(key)
  if (hit) return hit
  const half = size / 2,
    sw = b.shield ? (b.shieldWidth ?? 1.8) : 0,
    pad = Math.ceil(sw + (b.lock ? 1 : 0) + (b.shadow ? 3 : 1) + (b.check ? 1.6 : 0))
  const w = size + pad * 2,
    {canvas, g} = makeCanvas(w, w, scale)
  g.translate(w / 2, w / 2)
  if (b.lock) {
    g.fillStyle = b.lock
    g.fill(platePath(b.plate, half + sw + 0.6))
  }
  if (b.shield) {
    g.save()
    if (b.shadow) {
      g.shadowColor = 'rgba(40,30,16,.3)'
      g.shadowBlur = 2.6 * scale
      g.shadowOffsetY = 0.8 * scale
    }
    g.fillStyle = b.shield
    g.fill(platePath(b.plate, half + sw))
    g.restore()
  }
  g.fillStyle = b.fill
  g.fill(platePath(b.plate, half))
  if (b.ring) {
    g.strokeStyle = b.ring
    g.lineWidth = b.ringWidth ?? 1
    g.stroke(platePath(b.plate, half - (b.ringWidth ?? 1) / 2))
  }
  if (b.frame && size >= 20) {
    g.save()
    g.globalAlpha = 0.42
    g.strokeStyle = b.frame
    g.lineWidth = 0.9
    g.stroke(platePath(b.plate, half - 2.4))
    g.restore()
  }
  paintGlyph(g, GAMEPLAY_ICONS[iconId], size, b)
  if (b.check) {
    const {x, y, r} = checkGeom(half)
    g.fillStyle = b.shield ?? '#fbf8f0'
    g.beginPath()
    g.arc(x, y, r + 1.3, 0, Math.PI * 2)
    g.fill()
    if (b.lock) {
      g.strokeStyle = b.lock
      g.lineWidth = 0.7
      g.stroke()
    }
    g.fillStyle = b.check
    g.beginPath()
    g.arc(x, y, r, 0, Math.PI * 2)
    g.fill()
    g.strokeStyle = b.glyph
    g.lineWidth = Math.max(1.3, r * 0.36)
    g.lineCap = g.lineJoin = 'round'
    g.beginPath()
    g.moveTo(x - r * 0.5, y)
    g.lineTo(x - r * 0.12, y + r * 0.4)
    g.lineTo(x + r * 0.5, y - r * 0.36)
    g.stroke()
  }
  const sprite = {canvas, w, h: w}
  cachePut(key, sprite)
  return sprite
}

/** 以 (x, y) 为中心画一枚徽章；g 当前变换应为「CSS px × dpr」。 */
export function drawBadge(
  g: CanvasRenderingContext2D,
  x: number,
  y: number,
  iconId: GameplayIconId,
  size: number,
  b: BadgeStyle,
  dpr: number,
  alpha = 1,
) {
  const s = getBadgeSprite(iconId, size, b, dpr)
  if (alpha < 1) {
    const a = g.globalAlpha
    g.globalAlpha = a * alpha
    g.drawImage(s.canvas, x - s.w / 2, y - s.h / 2, s.w, s.h)
    g.globalAlpha = a
  } else g.drawImage(s.canvas, x - s.w / 2, y - s.h / 2, s.w, s.h)
}

/** 远景轻点（公交站缩远时）：暖白护边小圆点。 */
export function drawDot(
  g: CanvasRenderingContext2D,
  x: number,
  y: number,
  size: number,
  fill: string,
  edge: string,
  dpr: number,
) {
  const scale = spriteScale(dpr),
    key = `dot|${size}|${scale}|${fill}|${edge}`
  let s = cacheGet(key)
  if (!s) {
    const w = size + 4,
      {canvas, g: sg} = makeCanvas(w, w, scale)
    sg.translate(w / 2, w / 2)
    sg.fillStyle = edge
    sg.beginPath()
    sg.arc(0, 0, size / 2 + 1.1, 0, Math.PI * 2)
    sg.fill()
    sg.fillStyle = fill
    sg.beginPath()
    sg.arc(0, 0, size / 2, 0, Math.PI * 2)
    sg.fill()
    s = {canvas, w, h: w}
    cachePut(key, s)
  }
  g.drawImage(s.canvas, x - s.w / 2, y - s.h / 2, s.w, s.h)
}

/**
 * 聚合章：墨青圆角方匾 + 暖白护边 + 内衬印框 + 白色数字；底边一道细色带按家族占比分段，一眼看出这一团里是什么玩法。
 * segments 已按家族固定顺序给出。
 */
export function drawClusterBadge(
  g: CanvasRenderingContext2D,
  x: number,
  y: number,
  count: number,
  segments: readonly {color: string; n: number}[],
  dpr: number,
  font: string,
  palette: MapPaletteName,
) {
  const scale = spriteScale(dpr),
    label = count > 99 ? '99+' : String(count)
  const key = `cluster|${label}|${scale}|${palette}|${segments.map(s => `${s.color}:${s.n}`).join(',')}`
  let s = cacheGet(key)
  if (!s) {
    const bw = label.length >= 3 ? 34 : label.length === 2 ? 30 : 27,
      bh = 27,
      pad = 4
    const w = bw + pad * 2,
      h = bh + pad * 2,
      {canvas, g: sg} = makeCanvas(w, h, scale)
    sg.translate(w / 2, h / 2)
    const box = (inset: number) => {
      const p = new Path2D()
      p.roundRect(-bw / 2 + inset, -bh / 2 + inset, bw - inset * 2, bh - inset * 2, Math.max(2, 7 - inset))
      return p
    }
    if (palette === 'street') {
      sg.fillStyle = '#101418'
      sg.fill(box(-2.4))
    }
    sg.save()
    if (palette !== 'street') {
      sg.shadowColor = 'rgba(40,30,16,.32)'
      sg.shadowBlur = 3 * scale
      sg.shadowOffsetY = scale
    }
    sg.fillStyle = palette === 'street' ? 'rgba(244,239,226,.92)' : '#fbf8f0'
    sg.fill(box(-1.8))
    sg.restore()
    sg.fillStyle = '#22302b'
    sg.fill(box(0))
    sg.strokeStyle = 'rgba(244,239,226,.34)'
    sg.lineWidth = 0.9
    sg.stroke(box(2.4))
    sg.fillStyle = '#fbf8f0'
    sg.font = `600 13px ${font}`
    sg.textAlign = 'center'
    sg.textBaseline = 'middle'
    sg.fillText(label, 0, -1.6)
    const total = segments.reduce((a, b) => a + b.n, 0) || 1,
      x0 = -bw / 2 + 5,
      span = bw - 10
    let at = x0
    for (const seg of segments) {
      const len = (span * seg.n) / total
      sg.fillStyle = seg.color
      sg.fillRect(at, bh / 2 - 6.2, Math.max(1.2, len - 0.6), 2.4)
      at += len
    }
    s = {canvas, w, h}
    cachePut(key, s)
  }
  g.drawImage(s.canvas, x - s.w / 2, y - s.h / 2, s.w, s.h)
  return s
}
