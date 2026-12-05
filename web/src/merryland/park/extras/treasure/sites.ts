/**
 * IDOK-644 V1 海盗寻宝落点（L0 · 纯数据 · 零 THREE / DOM，Node 单测 rules.test.mjs 校验）。
 *
 * 坐标是 PLAN 压缩系（与 MLD_SITES / 园路同系）。骷髅岩（51.7, 2.1）南脚下的一片沙地：
 * 西边是卡丁车馆外的空草地，东边 4 m 外是南北向园路；不压园路、不进海盗船 / 惊涛骇浪的围合与排队迷宫（都在 30 m 外）、
 * 不压设施占地、不贴既有陈设。核对脚本：/Users/pan-work/z-rubbish/mld-x-treasure/grid.mjs。
 * - 告示牌（领线索卷轴）立在沙地东沿，面朝园路；牌前就是排队位。
 * - 沙地里 13 个沙堆，同时埋着 3–4 箱真宝（挖走一箱就另埋一箱）；线索按地标写（骷髅岩 / 椰树 / 旗杆 / 破舢板 / 铁锚）。
 */

export type XZ = readonly [number, number]

export interface Mound {
  readonly at: XZ
  /** 卷轴上的线索（按地标写，13 条互不相同）。 */
  readonly clue: string
}

/** 沙地：圆心、半径（铺沙 + 显示）。 */
export const FIELD = { at: [48, 15.2] as XZ, r: 6.9 }

/** 告示牌：沙地东沿，面朝园路（heading：atan2(dx, dz)）。 */
export const BOARD = { at: [56.2, 12.4] as XZ, yaw: Math.PI / 2, joinR: 3.2 }

/** 地标（陈设 + 碰撞圆）。 */
export const PALM = { at: [43.4, 11.6] as XZ, r: 0.45 }
export const FLAG = { at: [48.4, 15.2] as XZ, r: 0.3 }
export const BOAT = { at: [44.1, 19.6] as XZ, yaw: 0.35, hw: 1.5, hd: 0.62 }
export const ANCHOR = { at: [52.9, 19.6] as XZ, r: 0.65 }

export const MOUNDS: readonly Mound[] = [
  { at: [50.4, 10.6], clue: '骷髅岩正下方' },
  { at: [46.4, 10.2], clue: '骷髅岩西脚' },
  { at: [42.1, 13.9], clue: '椰树影子里' },
  { at: [45.5, 13.2], clue: '椰树东边' },
  { at: [51.2, 13.9], clue: '旗杆东北' },
  { at: [46.2, 17.0], clue: '旗杆西南' },
  { at: [41.6, 17.6], clue: '破舢板船头' },
  { at: [47.6, 20.4], clue: '破舢板船尾' },
  { at: [53.9, 16.6], clue: '铁锚北边' },
  { at: [49.0, 12.3], clue: '旗杆正北' },
  { at: [50.6, 18.3], clue: '铁锚西边' },
  { at: [43.3, 16.0], clue: '椰树和破船中间' },
  { at: [53.4, 12.0], clue: '骷髅岩东脚' },
]

/** 走出沙地这么远（离沙地圆心）= 离开本局。 */
export const LEAVE_M = 16
/** 离沙堆中心多近能挖。 */
export const DIG_REACH = 1.5
/** 显示半径（超出整组隐藏）。 */
export const SHOW_M = { desktop: 70, mobile: 40 } as const

/** 告示牌前排队站位（大厅 / 倒数时 NPC 站这里，面朝牌子）。 */
export function lobbySpot(i: number, n: number): [number, number] {
  const span = Math.min(2.2, 0.45 * Math.max(1, n - 1) + 0.5)
  const a = BOARD.yaw + (n <= 1 ? 0 : -span / 2 + (span * i) / (n - 1))
  const d = 2.1 + (i % 2) * 0.55
  return [BOARD.at[0] + Math.sin(a) * d, BOARD.at[1] + Math.cos(a) * d]
}

/** 告示牌正前方 d 米（玩家入队判定 / 截图机位）。 */
export function boardFront(d: number): [number, number] {
  return [BOARD.at[0] + Math.sin(BOARD.yaw) * d, BOARD.at[1] + Math.cos(BOARD.yaw) * d]
}
