/**
 * 牛仔打靶馆选址与馆内局部系（L0 · 纯逻辑 · 零 THREE / DOM，Node 单测）。
 *
 * 位置：美国西部区主路东侧、激流勇进站房与魔幻之旅之间的空地，柜台面朝主路，后墙靠丹霞崖脚。
 * 选址脚本扫全园路边（避开设施占地 / 围合 / 迷宫 / 出口通道 / 排队线 / 小游戏 / 彩蛋 / 路边陈设），见 PLAN.md。
 *
 * 局部系（与 kit 的 Kit.at(..., ry = siteRy) 同一套）：
 *   原点 = 柜台前沿中点（地面）；+z = 进馆（朝后墙）；+x = 射手面朝后墙时的左手；y 向上。
 */

export interface ShootSite {
  readonly name: string
  /** 柜台前沿中点（园区局部 xz）。 */
  readonly counter: readonly [number, number]
  /** 园路 → 馆内（单位向量）。 */
  readonly n: readonly [number, number]
  /** 占地半宽（沿路）/ 进深。 */
  readonly halfW: number
  readonly depth: number
  /** 玩家站位离柜台前沿（局部 z，负 = 馆外）。 */
  readonly standZ: number
  /** 入座视角眼位（局部 z / 离地高）。眼位退到柜台 1.2 m 外，近镜头让镜不切柜台与枪。 */
  readonly eyeZ: number
  readonly eyeY: number
  /** 柜台前这么远（米）内可入座。 */
  readonly joinR: number
}

export const SHOOT_SITE: ShootSite = {
  name: '牛仔打靶馆',
  counter: [261.06, 18.14],
  n: [0.98884, 0.14897],
  halfW: 3.7,
  depth: 6.2,
  standZ: -0.8,
  eyeZ: -1.4,
  eyeY: 1.55,
  joinR: 2.6,
}

/** 四个枪位（局部 x）：先坐中间两位，再两边。 */
export const SEAT_X = [-0.8, 0.8, -2.4, 2.4] as const

/** 场景件显示半径（米；移动档收近守预算）。 */
export const SHOOT_SHOW_M = { desktop: 70, mobile: 40 } as const

/** 馆内局部 +z 在世界里的朝向（Kit.at 的 ry / 碰撞盒 rot）。 */
export function siteRy(s: ShootSite = SHOOT_SITE): number {
  return Math.atan2(s.n[0], s.n[1])
}

/** 局部 (lx, lz) → 园区 xz。 */
export function toWorld(s: ShootSite, lx: number, lz: number): [number, number] {
  const [nx, nz] = s.n
  return [s.counter[0] + lx * nz + lz * nx, s.counter[1] - lx * nx + lz * nz]
}

/** 园区 xz → 局部 (lx, lz)。 */
export function toLocal(s: ShootSite, x: number, z: number): [number, number] {
  const [nx, nz] = s.n
  const dx = x - s.counter[0]
  const dz = z - s.counter[1]
  return [dx * nz - dz * nx, dx * nx + dz * nz]
}

/** 第 i 个枪位的站位（园区 xz）与身体朝向（heading：atan2(dx, dz)，朝后墙）。 */
export function seatSpot(s: ShootSite, i: number): { readonly x: number; readonly z: number; readonly face: number } {
  const [x, z] = toWorld(s, SEAT_X[i % SEAT_X.length]!, s.standZ)
  return { x, z, face: Math.atan2(s.n[0], s.n[1]) }
}

/** 相机朝后墙时的 yaw（ParkPlayer 约定：看向 (−sin yaw, −cos yaw)）。 */
export function seatYaw(s: ShootSite = SHOOT_SITE): number {
  return Math.atan2(-s.n[0], -s.n[1])
}

/** 站在柜台前可入座的范围里。 */
export function nearCounter(s: ShootSite, x: number, z: number): boolean {
  const [lx, lz] = toLocal(s, x, z)
  return lz <= 0.1 && lz >= -s.joinR && Math.abs(lx) <= s.halfW
}

/** 整座馆的碰撞盒（柜台前沿到后墙）。 */
export function footprint(s: ShootSite = SHOOT_SITE): { readonly kind: 'box'; readonly x: number; readonly z: number; readonly hw: number; readonly hd: number; readonly rot: number; readonly label: string } {
  const [x, z] = toWorld(s, 0, s.depth / 2)
  return { kind: 'box', x, z, hw: s.halfW, hd: s.depth / 2, rot: siteRy(s), label: 'shooting-gallery' }
}
