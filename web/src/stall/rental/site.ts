/**
 * 三多路三轮车行选址（docs/tricycle-rental.md）。田源米粉东边约 55 m、大楼东端和南向支路之间的转角空地上
 * （世界包里这块没有路面类型；北边是 5 m 人行道 + 盲道，再外是非机动车道），不挡米粉店门面，不占盲道。
 * 局部坐标：原点在棚子前沿中点地面，+Z 朝三多路，+X 顺街往东；`yaw` 是 three.js `rotation.y`。
 */

/** 棚子原点（世界 x, z）与朝向。 */
export const RENTAL = {x: -1081.9, z: -24.1, yaw: -0.37} as const

/** 棚子尺寸：宽（沿街）、深、前檐高、后檐高。 */
export const SHED = {halfW: 5.2, depth: 5.0, front: 3.2, back: 2.75} as const

/** 集装箱收银（局部）：x 范围、z 范围、高。窗口在 +Z 面。 */
export const BOX = {x0: 1.9, x1: 4.9, z0: -2.79, z1: -0.35, h: 2.59} as const

/** 交车位（棚下最东一格，局部）：车模原点（车头朝 +Z 马路）、地上黄框中心与尺寸。 */
export const BAY = {x: -0.2, z: -0.85, cx: -0.2, cz: -1.42, w: 1.34, d: 3.1} as const

/** 柜台站位（局部）：玩家站这里按 F 租车 / 还车。 */
export const COUNTER = {x: 3.15, z: 0.55, reach: 1.9} as const

/** 车停进交车位多少米内算还回来了。 */
export const RETURN_RADIUS = 4.2

/** 车行离玩家多远就整组隐藏 / 第一次走近多远才建。 */
export const SHOW_M = 260
export const BUILD_M = 320

const c = Math.cos(RENTAL.yaw)
const s = Math.sin(RENTAL.yaw)

/** 局部 → 世界（水平）。 */
export function toWorld(lx: number, lz: number): {x: number; z: number} {
  return {x: RENTAL.x + lx * c + lz * s, z: RENTAL.z - lx * s + lz * c}
}

/** 世界 → 局部（水平）。 */
export function toLocal(wx: number, wz: number): {x: number; z: number} {
  const dx = wx - RENTAL.x
  const dz = wz - RENTAL.z
  return {x: dx * c - dz * s, z: dx * s + dz * c}
}

/** 城市生成的路边电驴不摆进车行棚下和门前人行道（web/src/batch.ts `isExcludedParkedBike`）。 */
export function inRentalFrontage(wx: number, wz: number): boolean {
  if (Math.abs(wx - RENTAL.x) > 16 || Math.abs(wz - RENTAL.z) > 16) return false
  const p = toLocal(wx, wz)
  return Math.abs(p.x) < SHED.halfW + 3.5 && p.z > -SHED.depth - 0.5 && p.z < 5
}

/** 交车位上三轮车的世界位置与 `rotation.y`（车头 −Z 朝局部 +Z）。 */
export function bayPose(): {x: number; z: number; yaw: number} {
  const p = toWorld(BAY.x, BAY.z)
  return {...p, yaw: RENTAL.yaw + Math.PI}
}
