/**
 * 蹦极跳 `pacific.bungee` V2 玩法常量（L0 · 纯数据 / 纯数学，零 THREE / DOM，Node 可直接单测）。
 *
 * 塔体几何镜像 `lands/pacific/rides.ts` 的 bungeeTower（BG_RY 67.5° / BG_EL 64° / L = 50·K），
 * 保证玩法层挂点 / 落差 / 码头与渲染层毫米级对齐；towerToWorld 与 THREE
 * `Matrix4().makeTranslation(fx, baseY, fz).multiply(makeRotationY(BG_RY))` 完全一致。
 * 色板只取 `MLD_LAND_PALETTE.pacific`（C3）与 `merryland-ui.css` 令牌，禁止紫蓝霓虹与肤色值。
 */
import { MLD_SITES } from '../../../contract.ts'
import { rideHeightK } from '../../life/ride-phase.ts'
import { MLD_LAND_PALETTE } from '../../style/palette.ts'
import { WATER_Y } from '../../terrain.ts'
import type { Hex } from '../../core/types.ts'

// ── 塔体几何（镜像 lands/pacific/rides.ts bungeeTower） ─────────────────────

/** 塔朝向：东偏南 22.5°（塔顶悬在开阔湖面）。 */
export const BG_RY = (3 * Math.PI) / 8
/** 主弦仰角 64°。 */
export const BG_EL = (64 * Math.PI) / 180
/** L1 高度夸张系数（与渲染层同源）。 */
export const K = rideHeightK('bungee')
/** 主弦长（m）。 */
export const L = 50 * K

const SIN_RY = Math.sin(BG_RY)
const COS_RY = Math.cos(BG_RY)
/** 塔基中心（place 中心，与渲染层 fx/fz 同式）。 */
export const TOWER_FX = MLD_SITES.bungee.x + SIN_RY * 1.2
export const TOWER_FZ = MLD_SITES.bungee.z + COS_RY * 1.2

export interface TowerGeom {
  /** 塔基世界高（调用方传入的地面高）。 */
  readonly baseY: number
  readonly fx: number
  readonly fz: number
  /** 塔顶局部高 / 前伸（m）。 */
  readonly ty: number
  readonly tz: number
  /** 主绳挂点（塔局部）。 */
  readonly hangY: number
  readonly hangZ: number
  /** 跳台面（塔局部）。 */
  readonly deckY: number
}

/** 由塔基地面高算全套塔体几何（纯函数，与渲染层逐式一致）。 */
export function computeTowerGeom(baseGroundY: number): TowerGeom {
  const ty = L * Math.sin(BG_EL)
  const tz = L * Math.cos(BG_EL)
  return {
    baseY: baseGroundY,
    fx: TOWER_FX,
    fz: TOWER_FZ,
    ty,
    tz,
    hangY: ty - 0.6,
    hangZ: tz + 5.0,
    deckY: ty + 0.15,
  }
}

/** 塔局部 → 世界（translate(fx, baseY, fz) · rotateY(BG_RY)，与 THREE Matrix4 完全一致）。 */
export function towerToWorld(baseY: number, lx: number, ly: number, lz: number): [number, number, number] {
  return [TOWER_FX + lx * COS_RY + lz * SIN_RY, baseY + ly, TOWER_FZ - lx * SIN_RY + lz * COS_RY]
}

export interface DropAnchor {
  /** 挂点世界坐标。 */
  readonly anchor: readonly [number, number, number]
  /** 挂点正下方水面高。 */
  readonly waterY: number
  /** 挂点离水面落差（m）。 */
  readonly dropHeightM: number
  /** 回收艇码头停泊点（世界 xz，pierX 99.6 + 7.1）。 */
  readonly pierWait: readonly [number, number]
  /** 码头下客点（世界 xz，与 flow.ts unload 一致）。 */
  readonly pierUnload: readonly [number, number]
}

/** 挂点正下方世界坐标 + 水面落差 + 码头关键点。 */
export function dropAnchorWorld(baseY: number): DropAnchor {
  const g = computeTowerGeom(baseY)
  const [wx, , wz] = towerToWorld(baseY, 0, g.hangY, g.hangZ)
  return {
    anchor: [wx, baseY + g.hangY, wz],
    waterY: WATER_Y,
    dropHeightM: baseY + g.hangY - WATER_Y,
    pierWait: [99.6 + 7.1, wz],
    pierUnload: [100.4, 58.3],
  }
}

// ── 升降笼 / 回收艇 / 码头（镜像 lands/pacific/rides.ts，玩家自己那趟按它们对位） ─────

/** 升降笼中心离主弦平面（向湖一侧）、笼高（m）。 */
export const BG_CAGE_OFF = 1.75
export const BG_CAGE_H = 2.2
/** 码头：岸端 x、长、台面高（园区 root 局部 y，lands bungeeStation 的 dy 0.2 + 半板厚）。 */
export const BUNGEE_PIER = { x0: 99.6, len: 5.0, deckY: 0.29 } as const
/** 回收艇座位相对艇心（艇局部：x 右、z 船头）与坐姿眼高（m）。 */
export const BOAT_SEAT: readonly [number, number, number] = [0.3, 0.3, 0.4]
export const BOAT_EYE_M = 1.15

const CAGE_CN = Math.cos(BG_EL)
const CAGE_SN = Math.sin(BG_EL)

/** 笼位 k（0 = 塔底候客、1 = 塔顶出笼）→ 主弦参数 u（同 lands cageT 的 tBot / tTop）。 */
export function cageU(k: number): number {
  const ty = L * Math.sin(BG_EL)
  const tTop = (ty + 0.15 + BG_CAGE_H / 2 + BG_CAGE_OFF * CAGE_CN) / ty
  const tBot = (0.45 + BG_CAGE_H / 2 + BG_CAGE_OFF * CAGE_CN) / ty
  return tBot + (tTop - tBot) * Math.min(1, Math.max(0, k))
}

/** 升降笼中心（塔局部 [x, y, z]），k 同 cageU。 */
export function cageLocal(k: number): [number, number, number] {
  const u = cageU(k)
  return [0, L * Math.sin(BG_EL) * u - BG_CAGE_OFF * CAGE_CN, L * Math.cos(BG_EL) * u + BG_CAGE_OFF * CAGE_SN]
}

const sm = (x: number): number => {
  const u = Math.min(1, Math.max(0, x))
  return u * u * (3 - 2 * u)
}

/** 演示 30 s 周期的笼位 k：0–4 顶 → 4–12 下 → 12–22.5 底 → 22.5–28 上 → 顶。 */
export function cageDemoK(t: number): number {
  const c = ((t % 30) + 30) % 30
  if (c < 4 || c >= 28) return 1
  if (c < 12) return 1 - sm((c - 4) / 8)
  if (c < 22.5) return 0
  return sm((c - 22.5) / 5.5)
}

// ── 4 档消费 / 挑战规格 ────────────────────────────────────────────────────

export type BungeeTierId = 'free' | 'ember' | 'abyss' | 'sovereign'

export interface BungeeTier {
  readonly id: BungeeTierId
  readonly name: string
  /** 入场券费（张）。 */
  readonly cost: number
  /** 结算倍率。 */
  readonly rewardMult: number
  /** 完美卡点可达的最小贴水距离（m）。 */
  readonly waterClearMinM: number
  readonly ringCount: number
  /** 火环呼吸摆幅（m）。 */
  readonly ringMoveAmp: number
  /** 跳台玻璃应力裂纹特效。 */
  readonly glassCrack: boolean
  /** 至尊全湖礼花秀。 */
  readonly vipShow: boolean
  readonly tag: string
  readonly accent: string
}

export const BUNGEE_TIERS: readonly BungeeTier[] = [
  { id: 'free', name: '体验跳', cost: 0, rewardMult: 1.0, waterClearMinM: 1.8, ringCount: 5, ringMoveAmp: 0, glassCrack: false, vipShow: false, tag: '免费', accent: '#2fa58a' },
  { id: 'ember', name: '赤金火环', cost: 2, rewardMult: 1.8, waterClearMinM: 1.1, ringCount: 5, ringMoveAmp: 0.55, glassCrack: false, vipShow: false, tag: '2 券 · 1.8×', accent: '#e8662a' },
  { id: 'abyss', name: '极限贴水', cost: 5, rewardMult: 3.0, waterClearMinM: 0.18, ringCount: 5, ringMoveAmp: 0.95, glassCrack: true, vipShow: false, tag: '5 券 · 3.0×', accent: '#cf3a2b' },
  { id: 'sovereign', name: '至尊天降', cost: 10, rewardMult: 4.2, waterClearMinM: 0.12, ringCount: 5, ringMoveAmp: 0.8, glassCrack: true, vipShow: true, tag: '10 券 · 全湖礼花', accent: '#e8aa36' },
] as const

export function bungeeTier(id: BungeeTierId): BungeeTier {
  return BUNGEE_TIERS.find(t => t.id === id) ?? BUNGEE_TIERS[0]
}

// ── 4 款空中尾焰拖尾 ───────────────────────────────────────────────────────

export type BungeeTrailId = 'ember' | 'phosphor' | 'phoenix' | 'crane'

export interface BungeeTrail {
  readonly id: BungeeTrailId
  readonly name: string
  /** 券价（达到段位可免费解锁）。 */
  readonly cost: number
  /** 免费解锁所需段位序号（BUNGEE_RANKS 下标）。 */
  readonly unlockRank: number
  readonly colors: readonly [Hex, Hex, Hex]
}

export const BUNGEE_TRAILS: readonly BungeeTrail[] = [
  { id: 'ember', name: '熔岩金羽', cost: 0, unlockRank: 0, colors: [0xff9a3a, 0xffd26a, 0xe84a20] },
  { id: 'phosphor', name: '碧海磷光', cost: 4, unlockRank: 1, colors: [0x2fa58a, 0x4fc3e8, 0xcff8ff] },
  { id: 'phoenix', name: '凤鸣霞光', cost: 8, unlockRank: 3, colors: [0xe84a2a, 0xf5b841, 0xfff0c2] },
  { id: 'crane', name: '金鹤漫天', cost: 15, unlockRank: 5, colors: [0xf7edd5, 0xe8aa36, 0xcf3a2b] },
] as const

// ── 3 款高清海报典藏版式 ───────────────────────────────────────────────────

export type BungeeFrameId = 'postcard' | 'enamel' | 'blackgold'

export interface BungeeFrame {
  readonly id: BungeeFrameId
  readonly name: string
  readonly cost: number
}

export const BUNGEE_FRAMES: readonly BungeeFrame[] = [
  { id: 'postcard', name: '南洋明信片', cost: 0 },
  { id: 'enamel', name: '桂林珐琅邮票', cost: 2 },
  { id: 'blackgold', name: '黑金战神典藏', cost: 5 },
] as const

// ── 6 阶勇者勋章阶梯 ───────────────────────────────────────────────────────

export interface BungeeRank {
  readonly name: string
  /** 晋升所需累计勇者积分。 */
  readonly xp: number
}

export const BUNGEE_RANKS: readonly BungeeRank[] = [
  { name: '初探云端', xp: 0 },
  { name: '破风行者', xp: 1200 },
  { name: '穿环猎手', xp: 3200 },
  { name: '贴水狂人', xp: 6500 },
  { name: '南洋飞鹰', xp: 11000 },
  { name: '笑满天天降战神', xp: 18000 },
] as const

// ── 6 张高光图鉴 ───────────────────────────────────────────────────────────

export interface BungeeAlbumEntry {
  readonly id: string
  readonly title: string
  readonly condText: string
  readonly rewardTickets: number
}

export const BUNGEE_ALBUM: readonly BungeeAlbumEntry[] = [
  { id: 'first-leap', title: '首次云端跃下', condText: '完成第一次蹦极跳', rewardTickets: 2 },
  { id: 'night-flare', title: '夜场火光一跃', condText: '夜间完成一次跳跃', rewardTickets: 3 },
  { id: 'kiss-water', title: '蜻蜓点水', condText: '贴水距离 ≤ 0.5 m', rewardTickets: 4 },
  { id: 'five-rings', title: '五环全穿', condText: '单跳穿过全部 5 座火环', rewardTickets: 4 },
  { id: 'sovereign-sky', title: '至尊天降全湖礼花', condText: '至尊档打出 S 级以上', rewardTickets: 6 },
  { id: 'bell-echo', title: '战鼓铜铃祈福', condText: '敲响回弹绳铃每日首敲', rewardTickets: 2 },
] as const

// ── 南太平洋手工艺色板（C3 pacific + merryland-ui.css 令牌） ─────────────────

const PAC = MLD_LAND_PALETTE.pacific

export const BUNGEE_PALETTE = {
  /** 图腾白 / 火山礁 / 薄荷（C3 primary）。 */
  totemWhite: PAC.primary[0],
  reef: PAC.primary[1],
  mint: PAC.primary[2],
  /** 茅草两色（C3 roof）。 */
  thatchLight: PAC.roof[0],
  thatchDark: PAC.roof[1],
  /** 图腾橙 / 图腾红 / 锈棕（C3 accent）。 */
  ember: PAC.accent[1],
  lava: PAC.accent[2],
  driftwood: PAC.accent[3],
  /** 碧绿 / 池蓝（C3 accent，湖面与磷光）。 */
  lagoon: PAC.accent[7],
  poolBlue: PAC.accent[8],
  /** 夜暖橙（C3 nightWarm）。 */
  nightWarm: PAC.nightWarm,
  /** 红褐石板 / 沙色（C3 ground）。 */
  slab: PAC.ground[0],
  sand: PAC.ground[1],
  /** UI 令牌：藏青底 / 奶油字 / 正红 / 芥末金 / 黄铜 / 灯泡暖白 / 深青。 */
  navy: 0x1c2b55,
  navyDeep: 0x101934,
  cream: 0xf7edd5,
  red: 0xcf3a2b,
  mustard: 0xe8aa36,
  brass: 0xcfa14a,
  bulb: 0xffe6a0,
  teal: 0x1e8b80,
} as const

// ── 园区英雄榜种子高手 ─────────────────────────────────────────────────────

export interface BungeeRival {
  readonly name: string
  readonly score: number
  /** 历史最佳贴水距离（m）。 */
  readonly clearanceM: number
  readonly title: string
}

export const BUNGEE_RIVALS: readonly BungeeRival[] = [
  { name: '塔努酋长·长风', score: 5680, clearanceM: 0.16, title: '天降战神' },
  { name: '珊瑚礁阿岚', score: 4620, clearanceM: 0.24, title: '贴水传说' },
  { name: '火环舞者梅拉', score: 3680, clearanceM: 0.38, title: '穿环宗师' },
  { name: '独木舟卡伊', score: 2840, clearanceM: 0.62, title: '赤金勇者' },
  { name: '潟湖少年托阿', score: 2120, clearanceM: 0.95, title: '破风好手' },
  { name: '新手跳客娜娜', score: 1450, clearanceM: 1.42, title: '云端新芽' },
] as const