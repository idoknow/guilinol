/**
 * 金龍寨一楼室内布局（米）。地面 y = 0，+Z 朝镜头（灶台这头），-Z 往里是堂屋和临街的门。
 * 镜头固定在灶台后上方：锅在前景，四张矮桌在中景，门在最里面，客人从门口进、落座、喝完从门口走。
 */

export const ROOM = {x0: -4.8, x1: 4.8, z0: -8.6, z1: 2.8, h: 3.45} as const

/** 灶台：中心、宽深高（台面高 h） */
export const STOVE = {x: 0, z: 0.34, w: 3.0, d: 1.02, h: 0.82} as const

/** 油茶锅：锅口圆心在台面上 */
export const POT = {x: -0.08, y: 0.97, z: 0.3, r: 0.29, depth: 0.15} as const

/** 左边托盘上的空碗（最多 3 只），从左到右 */
export const TRAY = {x: -0.98, y: STOVE.h, z: 0.4} as const
export const TRAY_BOWLS: readonly (readonly [number, number])[] = [
  [-1.24, 0.42],
  [-0.98, 0.32],
  [-0.72, 0.44],
]
export const BOWL_R = 0.1

/** 右边配料台：四只料碗 + 一碟粑粑（米花、花生、葱花、香菜、粑粑） */
export const TOPPING_BOWLS: readonly (readonly [number, number])[] = [
  [0.48, 0.1],
  [0.74, 0.04],
  [1.0, 0.1],
  [1.24, 0.2],
  [0.86, 0.5],
]
/** 水壶、柴堆 */
export const KETTLE = {x: -0.62, z: -0.02} as const
export const WOOD = {x: 1.28, z: 0.62} as const

export interface CamPreset {
  pos: readonly [number, number, number]
  at: readonly [number, number, number]
  fov: number
}

/** 镜头：看堂屋（接单、上茶）、看锅（炒捶煮）、看碗（滤）、看料（配） */
export const CAMS = {
  room: {pos: [0, 2.15, 2.3], at: [0, 0.7, -2.2], fov: 52},
  pot: {pos: [0, 1.62, 1.35], at: [-0.05, 0.78, -0.2], fov: 50},
  strain: {pos: [-0.82, 1.92, 1.72], at: [-0.9, 0.84, 0.05], fov: 46},
  top: {pos: [0, 1.85, 1.75], at: [0, 0.76, -0.45], fov: 52},
} satisfies Record<string, CamPreset>
export type CamName = keyof typeof CAMS

/** 竖屏：往后拉、视角放宽 */
/** 竖屏大堂：更高更俯，地面填满下半屏；左右靠横移跟桌 */
export const TALL_ROOM: CamPreset = {pos: [0, 2.9, 3.4], at: [0, 0.45, -2.5], fov: 62}

export function tallPreset(p: CamPreset, k = 1.38): CamPreset {
  return {
    pos: [p.at[0] + (p.pos[0] - p.at[0]) * k, p.at[1] + (p.pos[1] - p.at[1]) * k, p.at[2] + (p.pos[2] - p.at[2]) * k],
    at: p.at,
    fov: p.fov + 14,
  }
}

/** 四张矮桌（中心），桌高、桌面边长、凳高、凳离桌心 */
export const TABLES: readonly (readonly [number, number])[] = [
  [-2.0, -2.75],
  [2.0, -2.75],
  [-2.0, -5.5],
  [2.0, -5.5],
]
export const TABLE_H = 0.56
export const TABLE_W = 0.96
export const BENCH_H = 0.38
export const BENCH_OFF = 0.64

export interface Seat {
  table: number
  x: number
  z: number
  /** 坐下后面朝哪（绕 Y，0 = 朝 +Z） */
  yaw: number
}

/** 每桌四个座：先坐对面（脸朝镜头），再坐这边 */
export function seatsOf(table: number): Seat[] {
  const [tx, tz] = TABLES[table]
  return [
    {table, x: tx - 0.24, z: tz - BENCH_OFF, yaw: 0},
    {table, x: tx + 0.24, z: tz - BENCH_OFF, yaw: 0},
    {table, x: tx, z: tz + BENCH_OFF, yaw: Math.PI},
  ]
}

/** 门：后墙正中 */
export const DOOR = {x: 0, z: ROOM.z0, w: 1.5, h: 2.35} as const
/** 客人进门第一步站的地方 / 门外起步的地方 */
export const ENTRY = {x: 0, z: ROOM.z0 + 0.8} as const
export const OUTSIDE = {x: 0, z: ROOM.z0 - 1.2} as const

/** 碗端上桌后摆的位置：桌面上，靠各自座位那边 */
export function tableBowlSpot(seat: Seat): [number, number, number] {
  const [, tz] = TABLES[seat.table]
  const toward = seat.z < tz ? -1 : 1
  return [seat.x, TABLE_H + 0.03, tz + toward * 0.24]
}

/** 客人走路速度（米/秒）：模拟按它算进门要多久，人物按它走 */
export const GUEST_SPEED = 1.15

/** 客人走到座位的路线：门外 → 进门 → 中间过道 → 凳子外侧 → 侧身坐进去 */
export function routeTo(seat: Seat): [number, number][] {
  const [tx] = TABLES[seat.table]
  const side = Math.sign(tx)
  const out = seat.yaw === 0 ? -0.42 : 0.42
  return [
    [OUTSIDE.x, OUTSIDE.z],
    [ENTRY.x, ENTRY.z],
    [side * 0.6, seat.z + out],
    [seat.x, seat.z + out],
    [seat.x, seat.z],
  ]
}

export function routeLength(points: readonly (readonly [number, number])[]): number {
  let d = 0
  for (let i = 1; i < points.length; i++)
    d += Math.hypot(points[i][0] - points[i - 1][0], points[i][1] - points[i - 1][1])
  return d
}
