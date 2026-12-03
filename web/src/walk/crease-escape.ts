import type R from '@dimforge/rapier3d-compat'

// IDOK-550: Rapier's character controller cannot follow a rising crease. When the walker touches a
// climbable slope (for example the kerb edge of a verge strip) and a vertical wall (the hedge beside it)
// at the same time, every horizontal request resolves to zero movement after the iteration cap, even
// straight along the crease. A small upward component lets the controller treat the step as free
// motion again; snap-to-ground and gravity take the lift back on the next tick.
export const CREASE_LIFT = .25
const STUCK_FRACTION = .1
const ACCEPT_FRACTION = .5

type Vec = {x:number;y:number;z:number}

/**
 * Retries a blocked on-foot step with a small lift. Returns the retried movement only when the
 * first attempt was stuck in a multi-contact crease and the retry makes real horizontal progress,
 * so pushing into a plain wall, a wall corner or a too-steep slope stays blocked.
 */
export function escapeCrease(
  controller:R.KinematicCharacterController,
  collider:R.Collider,
  desired:Vec,
  moved:Vec,
  filter?:(coll:R.Collider)=>boolean,
):Vec|null{
  const want=Math.hypot(desired.x,desired.z)
  if(want<1e-3||Math.hypot(moved.x,moved.z)>=want*STUCK_FRACTION)return null
  if(controller.numComputedCollisions()<2)return null
  controller.computeColliderMovement(collider,{x:desired.x,y:Math.max(0,desired.y)+want*CREASE_LIFT,z:desired.z},undefined,undefined,filter)
  const retry=controller.computedMovement()
  const along=(retry.x*desired.x+retry.z*desired.z)/want
  if(along<want*ACCEPT_FRACTION)return null
  return {x:retry.x,y:retry.y,z:retry.z}
}
