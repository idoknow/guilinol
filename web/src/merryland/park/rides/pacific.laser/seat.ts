import * as THREE from 'three'
import { rideDuration } from '../../play/ride-flow.ts'
import type { SeatFn } from '../../life/seats.ts'

export const LASER_CAPACITY = 8
export const LASER_RADIUS = 9.25
export const LASER_RUN = rideDuration(60)
/** 池里船总数（前 LASER_CAPACITY 艘载客，其余是内圈背景艇）；片区 laserPool 与 V2 对战共用。 */
export const LASER_FLEET = { desktop: 12, mobile: 10 } as const

/**
 * V2 对战接管船体位姿：片区 laserPose 每艘船（客船 + 背景艇）先问 pose(i, out)，写了矩阵返回 true 就用它，
 * 返回 false / 没挂 = 照旧绕岛。座位（laserSeat）、乘客与船体网格读的是同一个 laserPose，所以人跟船走。
 * 插件只在玩家本班乘坐段挂上，landed 前已开回泊位（与绕岛终点同一位姿），摘下时不跳。
 */
export const laserHelm: { pose: ((i: number, out: THREE.Matrix4) => boolean) | null } = { pose: null }
/** 只读桥：片区 rides.ts 注册座位时顺带交出同源船体 pose 与 fleet 时钟，供高精装甲舰队零偏差同步非对战期位姿。 */
export const laserRigBridge: {
  pose: ((t: number, i: number, out: THREE.Matrix4) => void) | null
  fleet: { departedAt: number } | null
} = { pose: null, fleet: null }
export const berthAngle = (slot: number) => -Math.PI / 2 + (slot - 3.5) * 0.25

/** 环池班次共用一条时钟，出站和靠岸时角速度均为零。 */
export function laserSeat(
  pose: (t: number, i: number, out: THREE.Matrix4) => void,
  fleet: { departedAt: number },
): SeatFn {
  laserRigBridge.pose = pose
  laserRigBridge.fleet = fleet
  const matrix = new THREE.Matrix4()
  return (t, eye, forward, ctx) => {
    const slot = ctx?.slot ?? 0
    if (!Number.isInteger(slot) || slot < 0 || slot >= LASER_CAPACITY) return false
    if (ctx?.stage === 'ride' && t >= fleet.departedAt + LASER_RUN && ctx.rideT < LASER_RUN) {
      fleet.departedAt = t - ctx.rideT
    }
    pose(t, slot, matrix)
    eye.set(0, 1.3, -0.3).applyMatrix4(matrix)
    forward.set(0, -0.12, 1).transformDirection(matrix)
    return true
  }
}
