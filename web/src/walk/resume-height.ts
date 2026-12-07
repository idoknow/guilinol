/**
 * Ground-level landmark apron/plaza tolerance for multiplayer resume height (IDOK-1101).
 * Landmark aprons (e.g. Shizijie ne_apron at +0.49m above raw terrain, Jingjiang plaza at +0.17m)
 * sit slightly above raw terrain; ignoring them drops returning players beneath the slab.
 * Roofs (> 1.8m above terrain) still fall back to terrain unless inside bridge duty bounds.
 */
export const LANDMARK_APRON_MAX_LIFT_M = 1.8

export interface RestoreFloorInput {
  readonly terrainY: number
  readonly support: {readonly y: number; readonly kind: string} | null | undefined
  readonly inBridgeDutyBounds: boolean
  readonly inLandmarkShell: boolean
}

export function resolveRestoreFloorY(input: RestoreFloorInput): number {
  const {terrainY, support, inBridgeDutyBounds, inLandmarkShell} = input
  if (support && !inLandmarkShell) {
    if (support.kind !== 'landmark' || inBridgeDutyBounds) return support.y + 0.055
    const lift = support.y - terrainY
    if (lift >= -0.1 && lift <= LANDMARK_APRON_MAX_LIFT_M) return support.y + 0.055
  }
  return terrainY + 0.055
}
