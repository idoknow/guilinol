/**
 * IDOK-644 V1 欢乐剧场落点（L0 · 纯数据 · 零 THREE / DOM，Node 单测 rules.test.mjs 校验）。
 *
 * 坐标是 PLAN 压缩系（与 MLD_SITES / 园路同系）。剧场 joyTheatre 中心 (132.4, −95.35)，正面墙 z = −88.35，
 * 红雨棚两柱 x = 128.6 / 136.2（z −86.25），门洞 5 m 宽（x 129.9…134.9）。不另起建筑、不改 lands：
 * - 舞台：雨棚下贴墙一块低木台（不抬脚底，园区脚底只认地形 / 实桥），前沿半圆伸台；门洞前挂独立幕框 + 两扇幕布。
 * - 后台入口：正面墙东段一扇小侧门（x 139.4），门前按 F = 上台。
 * - 观众席：以台口为圆心两排站位（r 4.4 / 6.2），中间支路当过道；站位离既有陈设（长椅 / 花坛 / 糖果灯 / 太阳伞）≥ 1.2 m。
 * - 梦幻世界的乘坐围合（高空飞翔）在 18 m 外，小游戏落点（跟彩车主路、套圈、水枪）都在 25 m 外。
 */

export type XZ = readonly [number, number]

/** 台口圆心（观众席弧心、显示 / 离场判定圆心）。 */
export const STAGE_C: XZ = [132.4, -85.9]

/** 舞台木台：x 范围、z 范围（后沿贴墙），前沿半圆伸台。 */
export const DECK = { x0: 128.1, x1: 136.7, z0: -88.3, z1: -85.6, apronR: 2.4, apronD: 1.1, y: 0.05 } as const

/** 墙面 z（幕框 / 幕布 / 侧门贴在它前面）。 */
export const WALL_Z = -88.35

/** 门洞（幕布罩住它）。 */
export const DOOR = { x: 132.4, w: 5, h: 4.42 } as const

/** 后台小侧门：墙上门板中心 x、门前入队点。 */
export const BACKDOOR = { x: 139.4, at: [139.4, -86.7] as XZ, joinR: 2.4 } as const

/** 台上三个站位（面朝观众 +z）与谢幕前沿。 */
export const MARKS: readonly XZ[] = [
  [130.3, -86.8],
  [132.4, -87.1],
  [134.5, -86.8],
]
export const BOW_Z = -85.5

const ring = (r: number, deg: number): XZ => [STAGE_C[0] + Math.sin((deg * Math.PI) / 180) * r, STAGE_C[1] + Math.cos((deg * Math.PI) / 180) * r]

/** 观众站位（面朝台口）：前排 4、后排 4；中间支路留过道。 */
export const SEATS: readonly XZ[] = [ring(4.4, -48), ring(4.4, -16), ring(4.4, 16), ring(4.4, 48), ring(6.2, -60), ring(6.2, -8), ring(6.2, 8), ring(6.2, 44)]

/** 观众区（玩家在这里按 F = 入座看戏）：离台口圆心 3–8.5 m、台前。 */
export const CROWD_ZONE = { r0: 3, r1: 8.5, zMin: -85.2 } as const

/** 台侧候场（大厅 / 倒数时上台的 NPC 等在后台门口）。 */
export function waitSpot(i: number): [number, number] {
  return [BACKDOOR.at[0] - 0.9 + (i % 3) * 0.9, BACKDOOR.at[1] + 0.5 + Math.floor(i / 3) * 0.7]
}

/** 在观众区里（玩家入座判定）。 */
export function inCrowdZone(x: number, z: number): boolean {
  const d = Math.hypot(x - STAGE_C[0], z - STAGE_C[1])
  return d >= CROWD_ZONE.r0 && d <= CROWD_ZONE.r1 && z >= CROWD_ZONE.zMin
}

/** 离台口这么远 = 离开本场。 */
export const LEAVE_M = 16
/** 显示半径（超出整组隐藏）。 */
export const SHOW_M = { desktop: 70, mobile: 40 } as const
