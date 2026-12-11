/**
 * 月老阁（mantuoluo.yuelao）专属色板 / 坐标 / 预算（L0 纯数据 + 一个纯函数，零 THREE / DOM，Node 可直接引用）。
 *
 * 艺术总监按实机审美微调只改本文件：色值一律 sRGB 十六进制，坐标一律世界系（米）。
 * 堤线避让不另抄折线：直接读 terrain.yuelaoCauseLine()（与碰撞 / 地表分类同一份中线）。
 */
import { CAUSE_WALK_HALF, yuelaoCauseLine } from '../../terrain.ts'
import { distToPolyline } from '../../survey.ts'

// ── 场地 ────────────────────────────────────────────────────────────────

/** 湖心岛场地：岛心 / 台面高 / 岛半径 / 内湖半径 / 水面高（与 terrain.YUELAO、flow.stationBox 同口径）。 */
export const YUELAO_SITE = {
  x: -80.3,
  z: -165.2,
  groundY: 0,
  plinthY: 0.75,
  isleR: 8.0,
  pondR: 17.5,
  waterY: -0.75,
} as const

/** 互动点位：红绳架 / 合影像架 / 殿内神龛中心 / 队列油纸伞横坐标（两档）。 */
export const YUELAO_SPOTS = {
  pavilion: { x: -71.6, z: -131.8 },
  mirror: { x: -76.8, z: -158.1, yaw: -0.55 },
  shrineCenter: { x: YUELAO_SITE.x, z: YUELAO_SITE.z - 1.2 },
  parasolXsDesktop: [-68, -62],
  parasolXsMobile: [-65],
} as const

// ── 色彩 ────────────────────────────────────────────────────────────────

export const YUELAO_COLORS = {
  /** 建筑：深木 / 朱漆 / 汉白玉 / 黛瓦 / 鎏金 / 宣纸。 */
  architecture: {
    wood: 0x5a3a26,
    lacquer: 0xa8322a,
    marble: 0xe8e4dc,
    tile: 0x3b444c,
    gilt: 0xd9ae57,
    paper: 0xf4ecd9,
  },
  /** 月轮：白昼玉金 / 夜景清辉 / 红鸾炽金。 */
  moon: {
    dayJade: 0xead9a8,
    nightGlow: 0xcfe0ee,
    phoenixGold: 0xf25a30,
  },
  /** 红绳：红绫朱砂 / 金边流光。 */
  ribbon: {
    cinnabar: 0xc92a2a,
    goldEdge: 0xe8c268,
  },
  /** 莲灯：莲瓣粉玉 / 莲叶黛青 / 蕊心金焰。 */
  lotus: {
    petal: 0xf2a8bc,
    leaf: 0x2f5a4a,
    core: 0xf2b23a,
  },
  /** 花瓣雨：绯粉 / 樱白 / 浅金。 */
  petals: {
    blush: 0xf08aa0,
    cherry: 0xf7e8ea,
    paleGold: 0xeed9a0,
  },
  /** 界面：宣纸底 / 珐琅蓝 / 朱砂印 / 鎏金描边。 */
  ui: {
    paperBase: 0xf6efdd,
    enamel: 0x1f3f8f,
    seal: 0xb3231e,
    giltEdge: 0xd9a53f,
  },
} as const

// ── 预算 ────────────────────────────────────────────────────────────────

export const YUELAO_BUDGET = {
  /** 超距隐藏（米）。 */
  hideDist: { desktop: 70, mobile: 40 },
  /** draw call 上限。 */
  maxDc: { desktop: 5, mobile: 3 },
  /** 三角形上限（含 3 层精雕实体 + 多通道东方神韵 Shader）。 */
  maxTri: { desktop: 5600, mobile: 3400 },
  /** 莲灯数量（双档左右对称）。 */
  lotusCount: { desktop: 24, mobile: 12 },
  /** 红绫数量（双档左右对称）。 */
  ribbonCount: { desktop: 6, mobile: 4 },
  /** 花瓣 / 粒子数量。 */
  particleCount: { desktop: 380, mobile: 160 },
} as const

// ── 堤线避让 ────────────────────────────────────────────────────────────

/** 世界坐标 (wx, wz) 是否安全避开月老堤：离 CAUSE 折线中线 > 堤半宽 2.8 m + margin。 */
export function isClearOfCauseway(wx: number, wz: number, margin = 0): boolean {
  return distToPolyline(yuelaoCauseLine(), wx, wz) > CAUSE_WALK_HALF + margin
}