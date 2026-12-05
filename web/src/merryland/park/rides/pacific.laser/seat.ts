import * as THREE from 'three'
import type { SeatCtx, SeatFn } from '../../life/seats.ts'

/** 分到各船的座位；位姿直接乘运动船矩阵，眼位随船漂移、转向和摇摆。 */
export function laserSeat(
  pose: (t: number, i: number, out: THREE.Matrix4) => void,
  boats: number,
): SeatFn {
  const m = new THREE.Matrix4()
  return (t, seat, fwd, ctx?: SeatCtx) => {
    const slot = Math.max(0, Math.floor(ctx?.slot ?? 0))
    const boat = slot % boats
    const side = Math.floor(slot / boats) % 2 === 0 ? -1 : 1
    pose(t, boat, m)
    seat.set(side * 0.3, 1.3, -0.3).applyMatrix4(m)
    fwd.set(0, -0.15, 1).transformDirection(m)
    return true
  }
}
