// 验证 lib/sim 的 adopted 模式（复用真实 Walker 的 world/body/capsule/controller）
// 是否与自建世界产生同样的运动。统一客户端预测前必须先过这一关。
import assert from 'node:assert/strict'
import test from 'node:test'

import R from '@dimforge/rapier3d-compat'

import {createSimulation} from '../lib/sim/index.mjs'
import {WALK_TUNING as tuning} from '../lib/sim/tuning.mjs'

const GROUND = [{type: 'cuboid', halfExtents: [200, 1, 200], translation: [0, -1, 0]}]
const SPAWN = {x: 0, y: 0.05, z: 0, yaw: 0}

function drive(sim, frames, buttons = 0) {
  for (let index = 0; index < frames; index++) {
    sim.step({seq: index & 0xffff, ax: 0, az: 1, yaw: 0, buttons})
  }
  return sim.state()
}

test('adopted physics world produces the same walk as an owned world', async () => {
  const owned = await createSimulation({worldId: 'owned', spawn: SPAWN, colliders: GROUND, swim: false})
  const ownState = drive(owned, 60)
  owned.dispose()

  await R.init()
  const world = new R.World({x: 0, y: tuning.gravity, z: 0})
  world.timestep = 1 / 60
  for (const spec of GROUND) {
    world.createCollider(R.ColliderDesc.cuboid(...spec.halfExtents).setTranslation(...spec.translation))
  }
  const controller = world.createCharacterController(tuning.skin)
  controller.setMaxSlopeClimbAngle(tuning.slope)
  controller.setMinSlopeSlideAngle(tuning.slope)
  controller.enableAutostep(tuning.step, tuning.stepWidth, false)
  controller.enableSnapToGround(tuning.snap)
  const body = world.createRigidBody(R.RigidBodyDesc.kinematicPositionBased()
    .setTranslation(SPAWN.x, SPAWN.y + tuning.height / 2, SPAWN.z))
  const capsule = world.createCollider(
    new R.ColliderDesc(new R.Capsule(tuning.height / 2 - tuning.radius, tuning.radius)), body)

  const adopted = await createSimulation({
    physicsWorld: world, body, capsule, controller,
    worldId: 'adopted', spawn: SPAWN, swim: false,
    groundSurface: (x, z, footY) => {
      const ray = new R.Ray({x, y: footY + 0.18, z}, {x: 0, y: -1, z: 0})
      const hit = world.castRayAndGetNormal(ray, 0.5, false, undefined, undefined, capsule)
      if (!hit) return null
      const slope = Math.acos(Math.min(1, Math.abs(hit.normal.y)))
      return slope > tuning.slope + 0.18 ? null : {y: footY + 0.18 - hit.timeOfImpact, slope, kind: 'ground'}
    },
  })
  const adoptedState = drive(adopted, 60)
  adopted.dispose()
  world.removeCharacterController(controller)
  world.removeRigidBody(body)
  world.free()

  assert.ok(Math.abs(adoptedState.x - ownState.x) < 0.02, `x ${adoptedState.x} vs ${ownState.x}`)
  assert.ok(Math.abs(adoptedState.z - ownState.z) < 0.02, `z ${adoptedState.z} vs ${ownState.z}`)
  assert.ok(Math.abs(adoptedState.y - ownState.y) < 0.02, `y ${adoptedState.y} vs ${ownState.y}`)
})
