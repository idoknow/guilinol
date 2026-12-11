// 魔术城堡大厅：座位、阶梯、舞台、魔术桌、礼帽尺寸等场地常量 + 共用小工具（纯逻辑，无 three，单测直接跑）。
// 演出总时间轴在 program.ts；五幕各自的规则在 act-*.ts。

/** 从侧门走进大厅落座 / 散场走出的时长（秒）。 */
export const walkSeconds = 5.5
export const rows = 8
export const columns = 5
/** 魔术桌中心 z；台面前沿 / 后沿 z、台面高（大厅局部系，地面 y = 0）。 */
export const stageZ = -4.55
export const stageFront = -3.85
export const stageBack = -5.85
export const stageTop = 0.49

/** 观众席物理座位（排 0 = 最前排，列 0 = 观众看去最左）。 */
export function seatAt(row: number, column: number) {
  return { x: (column - 2) * 0.75, z: -2.85 + row * 0.87, y: 0.48 + row * 0.18 }
}

/** 座号 → 列：本排先坐正中，再向两侧（0 号座 = 前排正中，前面没人挡视线）。 */
const COL_ORDER = [2, 1, 3, 0, 4] as const

/** 第 row 批第 column 个座（座号 slot = row × columns + column）对应的物理座位。 */
export function chair(row: number, column: number) {
  return seatAt(((row % rows) + rows) % rows, COL_ORDER[((column % columns) + columns) % columns])
}

export type P3 = readonly [number, number, number]

/** 舞台台口正中两级木阶（局部 x、宽、每级高、台口 z、总进深）。 */
export const stairs = { x: 0, w: 0.7, step: 0.165, front: stageFront, depth: 0.3 }

/** 第 k 排阶梯台面高（排 0 前地面 = 0）。 */
const tier = (k: number) => (k < 0 ? 0 : seatAt(Math.min(k, rows - 1), 0).y - 0.35)
/**
 * 两侧墙门（进左出右）：开在第 4 排（row 3）台面高度，门槛 = 该排台面，人从门口平进走道再沿阶梯上下，不穿台阶。
 * z = 门中心，w = 门宽，h = 门高（离门槛），sill = 门槛高。
 */
export const hallDoor = { z: seatAt(3, 0).z, w: 1.1, h: 2.1, sill: tier(3) }
/** 侧走道中心 |x|（座区台面铺满到墙，走道在最外列座位与墙之间）。 */
export const aisleX = 2.15
/** 走道 z 处的阶梯台面高：每级台阶前后 0.1 m 内缓接，人脚不陷进台阶、也不悬空。 */
export function floorAt(z: number): number {
  const f = (z - (seatAt(0, 0).z - 0.435)) / 0.87
  const edge = Math.round(f)
  return tier(edge - 1) + (tier(edge) - tier(edge - 1)) * smooth((f - edge + 0.1) / 0.2)
}
/** 魔术桌：中心 z、台面离地高（比前排眼位低近 0.3 m，前排也看得见台面和帽位金圈）、宽、深。 */
export const table = { x: 0, z: stageZ, top: 1.02, w: 2.5, d: 1.0 }
/** 礼帽：帽筒半径、帽高（帽口到帽顶）、帽檐半径。五顶并排时帽檐间还留 7 cm。 */
export const hatSize = { crown: 0.145, h: 0.4, brim: 0.205 }
/** 魔术师站桌后正中，面朝观众（+z）。 */
export const magician = { x: 0, z: -5.3, yaw: 0 }
/** 观众视线落点：桌面与帽子之上、魔术师胸口之下。 */
export const focus = { x: 0, y: 1.42, z: stageZ - 0.1 }
/** 助手候场位（台右、桌后侧），面朝观众略侧向桌子。 */
export const helperHome = { x: 1.75, z: stageZ - 0.45, yaw: -0.45 }
/** 大变活人柜（台左、桌后）：中心、朝向（柜门法线 = (sin yaw, cos yaw)，斜对台中）、宽 / 深 / 高。 */
export const cabinet = { x: -1.6, z: -5.4, yaw: 0.6, w: 0.6, d: 0.6, h: 1.95 }

export const clamp01 = (v: number) => Math.max(0, Math.min(1, v))
export const smooth = (u: number) => {
  const k = clamp01(u)
  return k * k * (3 - 2 * k)
}
export const lerp = (a: number, b: number, u: number) => a + (b - a) * u

/** mulberry32：同 seed 同序列。 */
export function rng(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** 每成一关 1 券；五关全中再加 3 券（攻略「券来源」直接读这两个常量）。 */
export const HIT_TICKETS = 1
export const PERFECT_BONUS = 3

