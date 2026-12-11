import assert from 'node:assert/strict'
import test from 'node:test'

import {BUTTON_JUMP, BUTTON_NONE, createSimulation} from '../lib/sim/index.mjs'
import {PHYSICS_DT, PHYSICS_STEPS_PER_TICK, WALK_TUNING} from '../lib/sim/tuning.mjs'

const flatWorld = () => ({
  colliders: [{type: 'cuboid', kind: 'road', translation: [0, -0.25, 0], halfExtents: [40, 0.25, 40]}],
  spawn: {x: 0, y: 0.03, z: 0, yaw: 0},
})

const idle = seq => ({seq, ax: 0, az: 0, yaw: 0, buttons: BUTTON_NONE})

test('real Walker jump rises using the production ballistic impulse and lands through start/air/land stages', async t => {
  const sim = await createSimulation(flatWorld())
  t.after(() => sim.dispose())
  for (let seq = 1; seq <= 4; seq++) sim.step(idle(seq))
  assert.equal(sim.state().grounded, true)

  let peak = sim.state().y
  let sawStart = false
  let sawAir = false
  let state = sim.step({seq: 5, ax: 0, az: 0, yaw: 0, buttons: BUTTON_JUMP})
  sawStart ||= state.jumpStage === 'start'
  const launchVy = Math.sqrt(-2 * WALK_TUNING.gravity * WALK_TUNING.jump)
  const expectedAfterTick = launchVy + PHYSICS_STEPS_PER_TICK * WALK_TUNING.gravity * PHYSICS_DT
  assert.ok(Math.abs(state.vy - expectedAfterTick) < 1e-9, `production jump impulse mismatch: vy=${state.vy}, expected=${expectedAfterTick}`)
  for (let seq = 6; seq <= 80; seq++) {
    state = sim.step(idle(seq))
    peak = Math.max(peak, state.y)
    sawStart ||= state.jumpStage === 'start'
    sawAir ||= state.jumpStage === 'air'
    if (seq > 8 && state.grounded) break
  }
  assert.ok(sawStart, `missing jump start stage: ${state.jumpStage}`)
  assert.ok(sawAir, `missing jump air stage: ${state.jumpStage}`)
  assert.ok(peak > 0.65, `jump must use the production ballistic arc, peak=${peak}`)
  assert.equal(state.grounded, true)
  assert.ok(state.y >= 0 && state.y < 0.05, `landing height=${state.y}`)
})
