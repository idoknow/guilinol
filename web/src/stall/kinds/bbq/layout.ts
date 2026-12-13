/**
 * 烧烤摊台面布置（`rig.counter` 局部坐标：x 沿长边，y=0 是台面，z 指向顾客；米）。
 *
 * 摊主一侧是一条长炭槽，串横搭在槽沿上（签把朝摊主）；顾客一侧是生串冷柜，一格一样；
 * 右头是调料（油刷、孜然、辣椒面）和装盘处。
 */
export const ITEMS = ['yangrou', 'jichi', 'jiucai', 'qiezi', 'yumi', 'xiangchang', 'mantou', 'youyu'] as const
export type ItemId = (typeof ITEMS)[number]

export interface ItemSpec {
  name: string
  /** 价目（元 / 串）。 */
  price: number
  unit: string
  /** 一面烤到刚好要几秒（火力 1、在槽正中）。 */
  cookSeconds: number
  /** 生、熟、焦三档颜色。 */
  raw: number
  done: number
  burnt: number
}

export const ITEM: Record<ItemId, ItemSpec> = {
  yangrou: {name: '羊肉串', price: 3, unit: '串', cookSeconds: 10, raw: 0x9a3b2e, done: 0x6e3418, burnt: 0x2a1610},
  jichi: {name: '鸡翅', price: 6, unit: '只', cookSeconds: 16, raw: 0xe6c5a6, done: 0xc27a2e, burnt: 0x3a2112},
  jiucai: {name: '韭菜', price: 2, unit: '串', cookSeconds: 8, raw: 0x4c8f37, done: 0x3f6f2a, burnt: 0x1f2a14},
  qiezi: {name: '茄子', price: 8, unit: '个', cookSeconds: 17, raw: 0xd8d0a2, done: 0xb08a4a, burnt: 0x3a2a18},
  yumi: {name: '玉米', price: 5, unit: '根', cookSeconds: 13, raw: 0xf1c63c, done: 0xd99a2e, burnt: 0x4a3014},
  xiangchang: {name: '香肠', price: 3, unit: '根', cookSeconds: 9, raw: 0xc45a3c, done: 0xa8361e, burnt: 0x3a1610},
  mantou: {name: '馒头片', price: 2, unit: '串', cookSeconds: 8, raw: 0xf2ead4, done: 0xdca24c, burnt: 0x4a2e14},
  youyu: {name: '鱿鱼', price: 10, unit: '串', cookSeconds: 12, raw: 0xefe3d2, done: 0xcf6a2c, burnt: 0x3a1a10},
}

export const BBQ = {
  /** 炭槽：x 范围、z 中心、槽宽、槽沿离台面高。 */
  grill: {x0: -0.64, x1: 0.42, z: -0.19, d: 0.3, y: 0.2},
  /** 串位数（沿 x 均布）。 */
  slots: 11,
  /** 生串冷柜：x 范围、z 中心、深（4 列 × 2 排，一格一样）。 */
  rack: {x0: -0.72, x1: 0.34, z: 0.25, d: 0.24},
  /** 调料：油碗 + 刷、孜然罐、辣椒面罐（摊主手边）。 */
  /** 屏幕上从左到右是油（E）、孜然（R）、辣椒面（T）（屏幕往右 = 台面 −x）。 */
  oil: {x: 0.69, z: -0.27},
  cumin: {x: 0.595, z: -0.25},
  chili: {x: 0.505, z: -0.25},
  /** 装盘处（做好的串放这里，攒够一单交给顾客）。 */
  plate: {x: 0.62, z: 0.05},
  /** 盘摞。 */
  plates: {x: 0.62, z: 0.27},
  /** 手扇：不用时立在炭槽右头外侧（摊主视角的右手边）。 */
  fan: {x: -0.705, z: -0.19},
} as const

/** 第 i 个串位的 x。 */
export function slotX(i: number): number {
  const {x0, x1} = BBQ.grill
  return x0 + 0.05 + (i / (BBQ.slots - 1)) * (x1 - x0 - 0.1)
}

/** 冷柜里第 k 样（按键 k+1）的格子中心（4 列 × 2 排；第一排靠摊主；从 +x 排起，屏幕上从左到右）。 */
export function rackCell(k: number): {x: number; z: number; w: number; d: number} {
  const {x0, x1, z, d} = BBQ.rack
  const w = (x1 - x0) / 4
  return {x: x1 - ((k % 4) + 0.5) * w, z: z - d / 4 + Math.floor(k / 4) * (d / 2), w, d: d / 2}
}

/** 串长（沿 z），签把伸出槽沿的那头朝摊主。 */
export const SKEWER = {len: 0.34, food: 0.19}
