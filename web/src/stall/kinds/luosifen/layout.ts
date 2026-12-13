/**
 * 螺蛳粉摊台面布置（`rig.counter` 局部坐标：x 沿长边，y=0 是台面，z 指向顾客；米）。
 * 道具（props.ts）和工作台（bench.ts）共用这一张表：锅在哪、料盆在哪、碗放哪。
 *
 * 摊主一侧（z<0）是两口锅：左边大汤桶，右边烫粉锅；中间一排装碗位；
 * 顾客一侧（z>0）是玻璃料柜，六个不锈钢斗盆一字排开，客人隔着玻璃看得见料。
 */
export const TOPPINGS = ['suansun', 'fuzhu', 'huasheng', 'muer', 'qingcai', 'cong'] as const
export type ToppingId = (typeof TOPPINGS)[number]

export const TOPPING_NAME: Record<ToppingId, string> = {
  suansun: '酸笋',
  fuzhu: '腐竹',
  huasheng: '花生',
  muer: '木耳',
  qingcai: '青菜',
  cong: '葱花',
}

/** 料的颜色（sRGB）：碗里堆料、斗盆里的料、气泡小票色块都用它。 */
export const TOPPING_COLOR: Record<ToppingId, number> = {
  suansun: 0xdcc37a,
  fuzhu: 0xd9952e,
  huasheng: 0x8a2c1c,
  muer: 0x1f1714,
  qingcai: 0x4f8f3a,
  cong: 0x86c24c,
}

export const COUNTER = {w: 1.5, d: 0.78}

export const LSF = {
  /** 大汤桶：骨汤 + 红油，舀汤处。 */
  soup: {x: -0.5, z: -0.17, r: 0.17, h: 0.36, stove: 0.05},
  /** 烫粉锅：两只竹柄漏勺挂在锅里。 */
  boil: {x: -0.1, z: -0.17, r: 0.16, h: 0.2, stove: 0.05},
  /** 两只漏勺在锅里的落点（锅内水面下）。 */
  baskets: [
    {x: -0.17, z: -0.12},
    {x: -0.03, z: -0.22},
  ],
  /** 辣油罐：两只碗正后方（做单机位下不被烫粉锅、汤桶挡住）。 */
  chili: {x: 0.31, z: 0.08, r: 0.055},
  /** 装碗位（同时最多做两碗）。 */
  slots: [
    {x: 0.2, z: -0.1},
    {x: 0.42, z: -0.1},
  ],
  /** 一摞空碗。 */
  bowlStack: {x: 0.64, z: -0.22},
  /** 生米粉筐（点一下抓一份粉放进漏勺）。 */
  noodles: {x: 0.63, z: 0.03},
  /** 斗盆：中心 z、尺寸。 */
  trayZ: 0.26,
  trayW: 0.19,
  trayD: 0.21,
  /** 按键 1–6 的顺序。做单视图里屏幕往右 = 台面 −x，所以从 +x 排起，屏幕上从左到右。 */
  trayX: [0.55, 0.33, 0.11, -0.11, -0.33, -0.55],
  /** 玻璃柜前板 z、高。 */
  glassZ: 0.385,
  glassH: 0.25,
} as const

export function trayX(id: ToppingId): number {
  return LSF.trayX[TOPPINGS.indexOf(id)]
}

/** 碗的几何：口沿半径、高。 */
export const BOWL = {r: 0.092, h: 0.068}
