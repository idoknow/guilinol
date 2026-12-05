import * as THREE from 'three'
import { rideDuration } from '../../play/ride-flow.ts'
import type { SeatFn } from '../../life/seats.ts'

export const LASER_CAPACITY = 8
export const LASER_RADIUS = 9.25
export const LASER_RUN = rideDuration(60)
export const berthAngle = (slot: number) => -Math.PI / 2 + (slot - 3.5) * 0.25

/** 环池班次共用一条时钟，出站和靠岸时角速度均为零。 */
export function laserSeat(
  pose: (t: number, i: number, out: THREE.Matrix4) => void,
  fleet: { departedAt: number },
): SeatFn {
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
