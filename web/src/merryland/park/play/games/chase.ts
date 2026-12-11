/**
 * IDOK-644 V1 游客追位镜像（L0 · 纯逻辑 · 零 THREE / DOM）。
 *
 * 借来的游客由小游戏摆位：宿主只改 GuestAgent 的 x / z（目标点），画面由 life/crowd.ts 的 draw 追过去。
 * 这里按 crowd.ts 同一套常量与公式算「画面上此刻在哪」，小游戏判定（接没接到绣球）就用这个位置，画面与判定一致。
 *
 * 耦合说明：常量抄自 crowd.ts（CHASE_M / SNAP_M / 速度式 / 近处指数系数 12），那边改了这里要跟着改。
 * V2 应给 CrowdSim 加正式的「托管」接口（hold / release + 回报显示位置），去掉这份镜像。
 */

/** crowd.ts：误差超过它就带步态走过去，以内指数贴近。 */
export const CROWD_CHASE_M = 1.2
/** crowd.ts：误差超过它直接落位。 */
export const CROWD_SNAP_M = 30
/** crowd.ts：近处指数贴近系数（1/s）。 */
export const CROWD_NEAR_K = 12
/** crowd.ts：追位速度上限（m/s）。 */
export const CROWD_MAX_V = 5

export interface Pos {
  x: number
  z: number
}

/** 追位速度（crowd.ts 同式）：agentSpeed = GuestAgent.speed。 */
export const chaseSpeed = (agentSpeed: number, err: number) => Math.min(CROWD_MAX_V, Math.max(1.3, agentSpeed * 1.15 + err * 0.12))

/** 把 p 朝 (gx, gz) 推进 dt 秒（原地改）；返回是否在「走」（带步态）。 */
export function chaseStep(p: Pos, gx: number, gz: number, agentSpeed: number, dt: number): boolean {
  const dx = gx - p.x
  const dz = gz - p.z
  const err = Math.hypot(dx, dz)
  if (err > CROWD_SNAP_M) {
    p.x = gx
    p.z = gz
    return false
  }
  if (err > CROWD_CHASE_M) {
    const s = Math.min(err, chaseSpeed(agentSpeed, err) * dt)
    p.x += (dx / err) * s
    p.z += (dz / err) * s
    return true
  }
  const k = 1 - Math.exp(-dt * CROWD_NEAR_K)
  p.x += dx * k
  p.z += dz * k
  return false
}

/** sim 系朝向（mesh 面朝 atan2(dx, dz) = yaw + π）：让游客面朝 (dx, dz)。 */
export const simYawFacing = (dx: number, dz: number) => Math.atan2(-dx, -dz)
