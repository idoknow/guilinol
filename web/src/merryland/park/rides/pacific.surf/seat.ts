import * as THREE from 'three'
import type { SeatFn } from '../../life/seats.ts'
import { SURF_BOATS, SURF_SEAT_EYE } from '../../lands/pacific/boats.ts'

type PoseFn = (t: number, boat: number, out: THREE.Matrix4) => void

const ROWS = 4
const COLS = 4
const SEAT_X = [-0.67, -0.22, 0.23, 0.68] as const
const SEAT_Z = [1.4, 0.35, -0.7, -1.75] as const
const DOCK: readonly [number, number] = [108.6, 21.6]

/** Assign one 16-person dispatch to the boat nearest its physical dock, then split across its 4×4 seats. */
export function surfSeats(pose: PoseFn): SeatFn {
  const m = new THREE.Matrix4()
  const targetF = new THREE.Vector3()
  let boat = 0
  let seatedAt = -1
  let previousT = -1
  let previousStage = ''

  return (t, seat, fwd, ctx) => {
    const slot = Math.max(0, Math.floor(ctx?.slot ?? 0)) % (ROWS * COLS)
    if (ctx?.stage === 'seating' && (previousStage !== 'seating' || seatedAt < 0 || t - seatedAt > 1.5)) {
      let nearest = Infinity
      for (let i = 0; i < SURF_BOATS; i++) {
        pose(t, i, m)
        const d = (m.elements[12] - DOCK[0]) ** 2 + (m.elements[14] - DOCK[1]) ** 2
        if (d < nearest) { nearest = d; boat = i }
      }
      seatedAt = t
    }
    const row = Math.floor(slot / COLS)
    const col = slot % COLS
    pose(t, boat, m)
    const eyeX = SEAT_X[col]
    const eyeZ = SEAT_Z[row]
    seat.set(eyeX, SURF_SEAT_EYE.eye[1], eyeZ).applyMatrix4(m)
    targetF.set(...SURF_SEAT_EYE.look).transformDirection(m)

    // Low-pass only the ride heading; boat position stays exact while sharp turns stop snapping the camera.
    if (previousT < 0 || t < previousT || t - previousT > 0.25 || previousStage !== ctx?.stage) fwd.copy(targetF)
    else fwd.lerp(targetF, 1 - Math.exp(-Math.max(0.001, t - previousT) / 0.13)).normalize()
    previousT = t
    previousStage = ctx?.stage ?? ''
    return true
  }
}
