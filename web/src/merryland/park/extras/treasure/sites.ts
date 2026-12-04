/**
 * IDOK-644 V1 海盗寻宝落点（L0 · 纯数据 · 零 THREE / DOM，Node 单测 sites.test.mjs 校验）。
 *
 * 坐标是 PLAN 压缩系（与 MLD_SITES / 园路同系）。全部在海盗村（zoneAt = pirate）园路旁 0.8–3.5 m 的空地：
 * 不压园路、不进海盗船 / 惊涛骇浪的围合与排队迷宫（离栏 / 迷宫 ≥ 3 m）、不压设施占地、不贴既有陈设。
 * - 告示牌（领任务）在石堡入口广场西侧，面朝石堡支路；船长铁箱（彩蛋：宝箱怪）靠在牌子旁边。
 * - 8 个藏点各摆一组陈设（木桶 / 缆绳 / 铁炮 / 货箱 / 捕虾篓 / 麻袋 / 酒桶 / 倒扣舢板），每局随机 4–6 个藏碎片。
 * - 3 个埋宝点，每局随机 1 个；藏宝图拼齐才显出 X。
 */

export type XZ = readonly [number, number]

export type HideKind = 'barrels' | 'rope' | 'cannon' | 'crates' | 'pots' | 'sacks' | 'cask' | 'boat'

export interface HideSpot {
  readonly id: string
  /** HUD / toast 用名（不上招牌）。 */
  readonly name: string
  readonly kind: HideKind
  /** 陈设中心。 */
  readonly at: XZ
  /** 陈设正面朝向（heading：atan2(dx, dz)，指向最近园路）。 */
  readonly yaw: number
  /** 碰撞半径。 */
  readonly r: number
}

export interface ChestSpot {
  readonly id: string
  readonly name: string
  readonly at: XZ
  /** 宝箱正面朝向（朝最近园路）。 */
  readonly yaw: number
}

export interface BoardSite {
  readonly at: XZ
  readonly yaw: number
  /** 离牌子多近能 F 入队。 */
  readonly joinR: number
  /** 船长铁箱（宝箱怪彩蛋）。 */
  readonly mimic: XZ
  readonly mimicYaw: number
}

/** 告示牌：石堡入口广场西侧，面朝支路（东）。 */
export const TREASURE_BOARD: BoardSite = {
  at: [34.2, -18.2],
  yaw: 1.6,
  joinR: 3,
  mimic: [34.0, -19.8],
  mimicYaw: 1.2,
}

export const HIDE_SPOTS: readonly HideSpot[] = [
  { id: 'harbor-barrels', name: '港口木桶', kind: 'barrels', at: [14, -21], yaw: -2.29, r: 0.95 },
  { id: 'shore-rope', name: '北岸缆绳', kind: 'rope', at: [30, -30.5], yaw: 0.8, r: 0.75 },
  { id: 'plaza-cannon', name: '老铁炮', kind: 'cannon', at: [32, -22], yaw: 2.89, r: 1.0 },
  { id: 'plaza-crates', name: '货箱堆', kind: 'crates', at: [40.8, -16.4], yaw: -1.54, r: 0.9 },
  { id: 'skull-pots', name: '捕虾篓', kind: 'pots', at: [55.5, -8], yaw: -1.75, r: 0.85 },
  { id: 'dock-sacks', name: '麻袋堆', kind: 'sacks', at: [53, -22], yaw: -0.34, r: 0.85 },
  { id: 'north-cask', name: '大酒桶', kind: 'cask', at: [56, -34], yaw: -1.19, r: 0.9 },
  { id: 'east-boat', name: '倒扣舢板', kind: 'boat', at: [65, 8], yaw: -1.51, r: 1.1 },
]

export const CHEST_SPOTS: readonly ChestSpot[] = [
  { id: 'north-reef', name: '北岸礁石', at: [17, -30.5], yaw: -0.24 },
  { id: 'skull-foot', name: '骷髅岩下', at: [48, -6], yaw: 1.54 },
  { id: 'south-palm', name: '南坡椰影', at: [56, 12], yaw: 1.77 },
]

/** 寻宝范围：离村心超过这么远 = 离开海盗村（中止本局）。 */
export const TREASURE_AREA = { at: [40, -12] as XZ, r: 48 }

/** 站位：陈设正面外 r + 0.55 m（NPC 翻找站这里；玩家在 reach 内都能翻）。 */
export function standOf(s: { readonly at: XZ; readonly yaw: number; readonly r: number }): [number, number] {
  const d = s.r + 0.55
  return [s.at[0] + Math.sin(s.yaw) * d, s.at[1] + Math.cos(s.yaw) * d]
}

/** 玩家离陈设中心多近能翻找。 */
export const reachOf = (s: HideSpot) => s.r + 1.4

/** 挖宝：离埋宝点多近能挖。 */
export const DIG_R = 1.8

/** 告示牌前排队站位（大厅 / 倒数时 NPC 站这里，面朝牌子）。 */
export function lobbySpot(i: number, n: number, b: BoardSite = TREASURE_BOARD): [number, number] {
  const span = Math.min(2.4, 0.5 * Math.max(1, n - 1) + 0.6)
  const a = b.yaw + (n <= 1 ? 0 : -span / 2 + (span * i) / (n - 1))
  const d = 2.3 + (i % 2) * 0.5
  return [b.at[0] + Math.sin(a) * d, b.at[1] + Math.cos(a) * d]
}

/** 埋宝点四周的围观位（拼齐后 NPC 走过去等船长挖）。 */
export function chestRing(c: ChestSpot, i: number, n: number): [number, number] {
  const a = c.yaw + Math.PI * 0.35 + (Math.PI * 1.3 * i) / Math.max(1, n - 1)
  return [c.at[0] + Math.sin(a) * 1.9, c.at[1] + Math.cos(a) * 1.9]
}
