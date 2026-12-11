/**
 * 抓娃娃机选址与摊位局部系（L0 · 纯逻辑 · 零 THREE / DOM，Node 单测）。
 *
 * 位置：欢乐中国城雅趣精舍街南排第 2 间精舍（MLD_CHINA_SHOPS[5]）门脸前，一排 4 台贴门脸，门口 ±1.05 m 让开。
 * 局部系（与 kit 的 Kit.at(..., ry = siteRy) 同一套）：
 *   原点 = 精舍门脸中点（地面）；+z = 朝街（离开门脸）；+x = 背对精舍站在街上时的左手 / 面朝机器时的右手；y 向上。
 */

export interface ClawSite {
  readonly name: string
  /** 精舍门脸中点（园区局部 xz）。 */
  readonly origin: readonly [number, number]
  /** 门脸 → 街（单位向量）。 */
  readonly n: readonly [number, number]
  /** 机身中心离门脸（局部 z）、机身半宽 / 半深 / 总高。 */
  readonly machineZ: number
  readonly halfW: number
  readonly halfD: number
  readonly height: number
  /** 玩家站位（局部 z）。 */
  readonly standZ: number
  /** 站位这么近（米）内可投币。 */
  readonly joinR: number
}

export const CLAW_SITE: ClawSite = {
  name: '抓娃娃机',
  origin: [187, 169.8],
  n: [0, 1],
  machineZ: 0.78,
  halfW: 0.48,
  halfD: 0.45,
  height: 2.2,
  standZ: 1.8,
  joinR: 1.1,
}

/** 四台机器的局部 x（门 ±0.85 让开）。 */
export const MACHINE_X = [-1.55, 1.55, -2.65, 2.65] as const

/** 场景件显示半径（米；移动档收近守预算）。 */
export const CLAW_SHOW_M = { desktop: 70, mobile: 40 } as const

/** 局部 +z 在世界里的朝向（Kit.at 的 ry / 碰撞盒 rot）。 */
export function siteRy(s: ClawSite = CLAW_SITE): number {
  return Math.atan2(s.n[0], s.n[1])
}

/** 局部 (lx, lz) → 园区 xz。 */
export function toWorld(s: ClawSite, lx: number, lz: number): [number, number] {
  const [nx, nz] = s.n
  return [s.origin[0] + lx * nz + lz * nx, s.origin[1] - lx * nx + lz * nz]
}

/** 园区 xz → 局部 (lx, lz)。 */
export function toLocal(s: ClawSite, x: number, z: number): [number, number] {
  const [nx, nz] = s.n
  const dx = x - s.origin[0]
  const dz = z - s.origin[1]
  return [dx * nz - dz * nx, dx * nx + dz * nz]
}

/** 第 i 台机器前的站位（园区 xz）与身体朝向（heading：atan2(dx, dz)，面朝机器）。 */
export function standSpot(s: ClawSite, i: number): { readonly x: number; readonly z: number; readonly face: number } {
  const [x, z] = toWorld(s, MACHINE_X[i % MACHINE_X.length]!, s.standZ)
  return { x, z, face: Math.atan2(-s.n[0], -s.n[1]) }
}

/** 相机面朝机器时的 yaw（ParkPlayer 约定：看向 (−sin yaw, −cos yaw)）。 */
export function machineYaw(s: ClawSite = CLAW_SITE): number {
  return Math.atan2(s.n[0], s.n[1])
}

/** 离 (x, z) 最近、在投币范围里的机器；没有返回 −1。 */
export function nearMachine(s: ClawSite, x: number, z: number): number {
  let best = -1
  let bd = s.joinR
  for (let i = 0; i < MACHINE_X.length; i++) {
    const p = standSpot(s, i)
    const d = Math.hypot(x - p.x, z - p.z)
    if (d <= bd) {
      bd = d
      best = i
    }
  }
  return best
}

/** 碰撞盒：左右各一组两台（门口让开）。 */
export function footprints(s: ClawSite = CLAW_SITE): { readonly kind: 'box'; readonly x: number; readonly z: number; readonly hw: number; readonly hd: number; readonly rot: number; readonly label: string }[] {
  const mid = (MACHINE_X[0] + MACHINE_X[2]) / 2
  const hw = (Math.abs(MACHINE_X[2] - MACHINE_X[0]) / 2) + s.halfW
  return [-1, 1].map(side => {
    const [x, z] = toWorld(s, side * Math.abs(mid), s.machineZ)
    return { kind: 'box' as const, x, z, hw, hd: s.halfD, rot: siteRy(s), label: 'claw-machines' }
  })
}
