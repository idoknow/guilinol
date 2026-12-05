import * as THREE from 'three'
import type { SeatFn } from '../../life/seats.ts'
import { rideDuration } from '../../play/ride-flow.ts'
import { SURF_CYCLE, SURF_SEAT_EYE } from '../../lands/pacific/boats.ts'

type PoseFn = (phase: number, boat: number, out: THREE.Matrix4) => void

/** The boarding boat stays at the quay between dispatches. Its mesh and all eyes sample the same clock. */
export function surfDispatch(pose: PoseFn) {
  const duration = rideDuration(50)
  const matrix = new THREE.Matrix4()
  const heading = new THREE.Vector3()
  const target = new THREE.Vector3()
  let start = -Infinity
  let lastTime = -Infinity

  function boatPose(t: number, boat: number, out: THREE.Matrix4) {
    const elapsed = t - start
    const phase = elapsed >= 0 && elapsed < duration ? elapsed * SURF_CYCLE / duration : 0
    // surfPose applies each boat’s offset on the loop. Keep all three on one clock.
    pose(phase, boat, out)
  }

  const seat: SeatFn = (t, out, fwd, ctx) => {
    if (ctx?.stage === 'ride') start = t - ctx.rideT
    boatPose(t, 0, matrix)
    const slot = Math.max(0, Math.floor(ctx?.slot ?? 0)) % 16
    const x = -0.67 + (slot % 4) * 0.45
    const z = SURF_SEAT_EYE.eye[2] - Math.floor(slot / 4) * 1.05
    out.set(x, SURF_SEAT_EYE.eye[1], z).applyMatrix4(matrix)
    target.set(...SURF_SEAT_EYE.look).transformDirection(matrix)
    const dt = t - lastTime
    if (dt < 0 || dt > 0.25) heading.copy(target)
    else if (dt > 0) heading.lerp(target, 1 - Math.exp(-dt / 0.13)).normalize()
    fwd.copy(heading)
    lastTime = t
    return true
  }
  return { boatPose, seat }
}
