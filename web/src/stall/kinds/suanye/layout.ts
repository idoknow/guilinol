/**
 * 酸嘢摊台面布置（`rig.counter` 局部坐标：x 沿长边，y=0 是台面，z 指向顾客；米）。
 * 道具（booth.ts）和工作台（bench.ts）共用这一张表。
 *
 * 摊主面朝顾客（+z）站着，他的左手边是 +x，所以下面的 x 从大到小 = 摊主视角从左到右。
 * 跟屏幕按键对上：五样果在画面中间（底中 1–5 键），三碗粉在画面右边一列（右侧 Q E R 键）。
 * 顾客一侧（z>0）在玻璃柜里摆五只高坛，就是能点的五样果（1–5 键从左到右），坛盖上各顶一只整果当招牌；
 * 高坛之间朝顾客那面夹着四只矮坛，只摆着好看，不挡摊主看高坛。
 * 摊主一侧（z<0）从左到右：菜墩和菜刀、三只摇盒（绿盖、红盖、蓝盖，可以分开囤货）、电子秤、袋子和竹签，正好是做一单的顺序；
 * 最右边靠车边竖着一列三碗粉（辣椒粉、酸梅粉、盐）。收款码立在顾客那面。柜外搁板上是鲜果摆盘。
 */
export const SY = {
  /** 五只高坛：五样果，顺序同 FRUITS。 */
  jars: {xs: [0.44, 0.22, 0, -0.22, -0.44], z: 0.22, r: 0.09, h: 0.3},
  /** 矮坛（只摆着）：酸萝卜、豆角、莲藕、杨桃，夹在高坛之间靠顾客一侧。 */
  deco: {xs: [-0.33, -0.11, 0.11, 0.33], z: 0.34, r: 0.05, h: 0.15},
  /** 圆菜墩：`r` 半径、`t` 墩面高度；`w` `d` 是点击框。 */
  board: {x: 0.5, z: -0.2, r: 0.125, w: 0.26, d: 0.26, t: 0.05},
  /** 三只摇盒一排（顺序同 `TUB_LIDS`）；盖子打开时翻过来搁在各自盒子后面（顾客那侧，z = `lidZ`）。 */
  tubs: {xs: [0.265, 0.1, -0.065], z: -0.23, r: 0.068, h: 0.08, lidZ: -0.05},
  /** 三碗粉在最右边竖一列（辣椒粉、酸梅粉、盐，从里到外），碗里各插一把小勺。 */
  bowls: {x: -0.63, zs: [0.07, -0.09, -0.25], r: 0.055, h: 0.04},
  scale: {x: -0.27, z: -0.2, w: 0.24, d: 0.22, h: 0.06},
  bags: {x: -0.49, z: -0.3},
  picks: {x: -0.47, z: -0.08},
  /** 收款码立牌：立在顾客那面，朝外。 */
  pay: {x: -0.64, z: 0.33, ry: -0.3},
  /** 柜外搁板（底座的侧板放平后）：台面下一点、玻璃外。 */
  shelf: {y: -0.005, z: 0.67},
  /** 冷白灯条：玻璃柜顶沿内侧。 */
  led: {y: 0.41, z: 0.47},
} as const

/** 三只摇盒的盖子颜色和叫法（顺序同 `SY.tubs.xs`）。 */
export const TUB_LIDS = [
  {name: '绿盖', color: 0x9ad12e},
  {name: '红盖', color: 0xe2483a},
  {name: '蓝盖', color: 0x3f8fe0},
] as const

/** 做单镜头里屏幕往右 = 台面 −x（摊主面朝 +z）。 */
export const SCREEN_X = -1

export const BOARD_TOP = SY.board.t
/** 袋子底在秤盘上的高度。 */
export const BAG_Y = SY.scale.h + 0.004

/**
 * 果块形状（坛里泡的、台面上切的都按它）：青芒切长条、菠萝切三角块、木瓜切方块、黄瓜切圆片、李子整颗。
 * `half` 是形状单位几何体（边长 / 直径都是 2）的缩放，即半尺寸（米）。
 */
export const PIECE_SHAPES = ['strip', 'wedge', 'cube', 'disc', 'ball'] as const
export type PieceShape = (typeof PIECE_SHAPES)[number]
export const FRUIT_SHAPE: readonly PieceShape[] = ['strip', 'wedge', 'cube', 'disc', 'ball']
export const SHAPE_HALF: Readonly<Record<PieceShape, readonly [number, number, number]>> = {
  strip: [0.008, 0.008, 0.028],
  wedge: [0.022, 0.011, 0.022],
  cube: [0.016, 0.013, 0.016],
  disc: [0.02, 0.005, 0.02],
  ball: [0.019, 0.018, 0.019],
}
