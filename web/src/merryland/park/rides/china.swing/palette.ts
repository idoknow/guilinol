/**
 * 疯狂秋千（china.swing）专属国潮釉彩与光效色板（单一真相源）。
 *
 * 对标实拍《笑满天 · 欢乐中国城》青花孔雀飞椅（official_chinatown_10 / baidu_01）
 * 与园区 MldToon / 珐琅灯牌色系：温润玉白胎、苏麻离青钴蓝、湖蓝孔雀翎羽、鎏金回纹、
 * 高雅釉彩糖果贝壳椅与亮银双 V 铁链；严禁荧光赛博霓虹与死黑塑料感。
 */
export const SWING_PALETTE = {
  // ── 青花瓷胎与釉色（景德镇通透白釉 + 提纯苏麻离青）──
  porcWhite: 0xfbfaf6,
  porcWarm: 0xf7eedc,
  porcCool: 0xe3ecf7,
  cobaltDeep: 0x123c8a,
  cobaltMid: 0x2462be,
  cobaltWash: 0x6ba0dd,

  // ── 朱漆与鎏金建筑件 ──
  lacquer: 0xb52b25,
  vermilion: 0xcf3a2b,
  gold: 0xd6a447,
  goldBright: 0xffd76e,
  stone: 0xc9c1b2,
  stoneWarm: 0xdad2c3,
  tealRoof: 0x1c695d,
  jadeBamboo: 0x4e8e38,
  jadeLeaf: 0x38702a,

  // ── 孔雀开屏华盖（宝石级通透釉彩，杜绝暗灰绿 / 土褐枯木）──
  peacockLake: 0x14a4bf,
  peacockJade: 0x1eb38e,
  peacockPlume: 0x5fe0cc,
  peacockAmber: 0xf5b138,
  peacockCrimson: 0xd94232,
  lotusPink: 0xdf8aa0,
  lotusLight: 0xf0bac6,
  waveSky: 0x7bc2e3,
  waveGold: 0xf2d16b,

  // ── 6 款高雅糖果釉面贝壳吊椅（胭脂桃 / 翠玉绿 / 丹橘橙 / 黛紫罗 / 鹅黄釉 / 霁青蓝）──
  chairGlazes: [0xde5c72, 0x3ea170, 0xe58632, 0x775aa3, 0xe5b93c, 0x3a8ec4] as const,
  silverChain: 0xe4e9f0,
  seatCushion: 0xf7f1e3,

  // ── 凉棚藻井与宫灯 ──
  canopyCeiling: 0xf3ead8,
  canopyTileBlue: 0x285694,
  canopyTileWhite: 0xeee9dd,
  lanternGlow: 0xff6e3a,
  lanternSilk: 0xd8362a,
  lampWarm: 0xffdf94,
  lampGold: 0xffc65c,

  // ── 拖鞋彩蛋（柔粉拱桥鞋面 + 奶油金珍珠蝶扣）──
  slipperSole: 0xf07aa5,
  slipperStrap: 0xffc6d9,
  slipperBow: 0xffe48a,

  // ── 空中特效与三档皮肤流光（通透国风宝石光感，拒绝廉价紫蓝霓虹）──
  fxWindSilver: 0xeef6ff,
  fxStarJade: 0x8be0d4,
  fxRingGold: 0xffd266,
  fxCloudCyan: 0x6ec9e2,
  fxPhoenixGold: 0xffba49,
  fxPhoenixFlame: 0xf25236,
  fxNezhaGold: 0xffd85c,
  fxNezhaFire: 0xff7b29,
  fxPetalPink: 0xf7b2c4,
  fxPorcBlue: 0x4b8ae0,
} as const

export function hexCss(c: number): string {
  return `#${c.toString(16).padStart(6, '0')}`
}
