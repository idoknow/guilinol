/**
 * 梦幻水世界 `dream.water` 专属色板与空间锚点常量（纯数据，零副作用）。
 *
 * 严格与 lands/dream/rides.ts waterWorld(b) 的原始占位尺寸同源，
 * 以便本插件在不修改共享底图的前提下，毫米级精准外包覆美化、杜绝穿模与 Z-fighting。
 */
import { MLD_SITES } from '../../../contract.ts'
import { rideHeightK } from '../../life/ride-phase.ts'

export const WATER_SITE = MLD_SITES.waterWorld

/** 原水寨核心局部锚点（相对 WATER_SITE，yaw = 0，与 rides.ts 逐位一致）。 */
export const WATER_ANCHORS = {
  /** 树干中心局部 z。 */
  treeZ: -2,
  /** 大水桶门架转轴高度与局部 z（与 rides.ts AX / BZ 同式）。 */
  bucketY: 17 * (rideHeightK('waterWorld') / 1.3),
  bucketZ: 1.2,
  /** 主戏水池圆心与原始半径（rides.ts: (1.5, 0, 6), r = 4.8 / 水面 r = 4.5, y = 0.45）。 */
  poolX: 1.5,
  poolZ: 6.0,
  poolR: 4.8,
  poolWaterY: 0.505,
  /** 整片浅水戏水坪（rides.ts: r = 9.8, y = 0.04）。 */
  plazaR: 9.85,
  plazaWaterY: 0.088,
  /** 原版 4 颗球形冰雪假山（局部 x, z, r），用于外包覆晶簇珊瑚叠瀑礁石群。 */
  iceRocks: [
    [8.6, -8.6, 2.4],
    [9.0, -4.0, 1.8],
    [8.4, 7.6, 2.0],
    [6.2, 10.2, 1.6],
  ] as readonly (readonly [number, number, number])[],
  /** 三层树屋平台 [y, r]。 */
  decks: [
    [3.0, 3.4],
    [6.0, 3.8],
    [9.0, 4.2],
  ] as readonly (readonly [number, number])[],
  /** 东侧排队迷宫遮阳帆支点（世界坐标，同旧版）。 */
  awning: { x: 269.76, z: -46.12, yaw: -Math.PI / 45 },
  /** 出口海贝珍珠纪念亭（世界坐标，photo exitHook）。 */
  photo: { x: 271, z: -58, yaw: 0, kind: 'photo' as const },
  /** 北栏外潮汐神坛互动圆台（世界坐标，bucket-splash easterEgg）。 */
  wetPad: { x: MLD_SITES.waterWorld.x, z: -40 },
} as const

/**
 * 梦幻水世界 · 琉璃潮汐水宫色板（宫崎骏夏日奇幻水寨 × 暖阳手绘泻湖，拒绝赛博脏紫霓虹）。
 * 若后续 Opus 5.5 审定微调色值，仅需在此单点同步，全模块自动生效。
 */
export const WATER_PALETTE = {
  // 水体光学色系
  waterShallow: 0x5be0d8, // 日间浅滩孔雀青绿
  waterDeep: 0x1678a8, // 池心深邃宝石海蓝
  waterFoam: 0xf4fbfd, // 瓷白浪花泡沫
  waterCaustic: 0xdcfbff, // 阳光折射焦散亮纹
  waterNightGlow: 0x2cc8c2, // 夜间温润翡翠水光
  waterGoldGlow: 0xffd778, // 香槟金流光与黄金潮汐秀

  // 建筑与材质色系（与笑满天 MldToon 暖阳手绘调性一致）
  porcelainWhite: 0xf6f0e2, // 瓷白（贝壳/帆面/栏顶）
  ceruleanBlue: 0x227fb5, // 釉海蓝（波浪池沿/彩帆条纹）
  turquoiseTile: 0x2ca8a4, // 青瓷釉砖（马赛克池边）
  coralWarm: 0xea7a88, // 珊瑚暖粉（热带珊瑚丛/海贝内缘）
  coralPeach: 0xf29f7e, // 珊瑚蜜桃橙（海星/礁石暖点缀）
  teakWood: 0x8f5d36, // 暖柚木（帆篷弧梁/栈桥雕栏）
  barkRich: 0x5e3d26, // 深树皮（藤蔓根脉）
  palmLight: 0x58a84e, // 阳面热带棕榈叶
  palmDeep: 0x2f7539, // 阴面芭蕉/龟背竹叶
  crystalPale: 0xd9f1fa, // 浅冰晶柱
  crystalMid: 0x94d2ea, // 冰青棱柱
  crystalDeep: 0x4ca3cc, // 晶体暗棱面
  brassGold: 0xd9a74a, // 复古鎏金黄铜（海豚雕塑/水炮/铆钉）
  pearlCream: 0xfff8e6, // 珍珠暖白
  lanternWarm: 0xffe49e, // 树屋与贝壳风铃暖黄灯珠
  jellyCyan: 0x62efe8, // 夜间琉璃水母主体
  jellyGold: 0xffdf8c, // 夜间水母触须暖金
} as const
