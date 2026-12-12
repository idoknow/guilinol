import assert from 'node:assert/strict'
import test from 'node:test'
import {BUTTON_NONE, createSimulation} from '../lib/sim/index.mjs'

export function fixtureWorld() {
  return {
    colliders: [
      {type: 'cuboid', kind: 'road', translation: [0, -0.25, 0], halfExtents: [40, 0.25, 40]},
    ],
  }
}

export const idleInput = seq => ({seq, ax: 0, az: 0, yaw: 0, buttons: BUTTON_NONE})

test('authoritative walker uses production movement and Rapier grounding', async t => {
  const sim = await createSimulation({
    ...fixtureWorld(),
    spawn: {x: 0, y: 0.03, z: 0, yaw: 0},
  })
  t.after(() => sim.dispose())
  let state
  for (let seq = 1; seq <= 20; seq++) {
    state = sim.step({seq, ax: 0, az: 1, yaw: 0, buttons: BUTTON_NONE})
  }
  assert.equal(state.tick, 20)
  assert.equal(state.grounded, true)
  assert.ok(Math.abs(state.v - 1.65) < 1e-9, `walk speed ${state.v}`)
  assert.ok(state.y >= 0 && state.y < 0.04, `foot height ${state.y}`)
  assert.ok(state.z < -1.5 && state.z > -1.7, `walked distance ${-state.z}`)
})

test('client world fields are rejected before they can move authoritative state', async t => {
  const sim = await createSimulation({...fixtureWorld(), spawn: {x: 2, y: 0.03, z: -3, yaw: 0}})
  t.after(() => sim.dispose())
  sim.step(idleInput(1))
  assert.throws(() => sim.step({
    ...idleInput(2), x: 999, y: 999, z: 999, v: 999, grounded: false,
  }), /world fields.*x.*y.*z/)
  const state = sim.step(idleInput(2))
  assert.equal(state.tick, 2)
  assert.ok(Math.hypot(state.x - 2, state.z + 3) < 0.001, `unexpected teleport to ${state.x},${state.z}`)
})

test('snapshot and restore reproduce identical authoritative state and replay', async t => {
  const first = await createSimulation({...fixtureWorld(), spawn: {x: 0, y: 0.03, z: 0, yaw: 0}})
  const second = await createSimulation({...fixtureWorld(), spawn: {x: 99, y: 5, z: 99, yaw: 1}})
  t.after(() => { first.dispose(); second.dispose() })
  for (let seq = 1; seq <= 20; seq++) first.step({seq, ax: 0, az: 1, yaw: 0, buttons: BUTTON_NONE})
  const saved = first.snapshot()
  assert.equal(saved.tick, 20)
  assert.equal(saved.seq, 20)
  for (let seq = 21; seq <= 30; seq++) first.step({seq, ax: 1, az: 0, yaw: 1, buttons: BUTTON_NONE})
  assert.notDeepEqual(first.snapshot(), saved)
  first.restore(saved)
  second.restore(saved)
  assert.deepEqual(first.snapshot(), saved)
  assert.deepEqual(second.snapshot(), saved)
  saved.x = 999
  assert.notEqual(first.snapshot().x, 999)
  const input = {seq: 21, ax: 0, az: 1, yaw: 0, buttons: BUTTON_NONE}
  assert.deepEqual(first.step(input), second.step(input))
  assert.deepEqual(first.snapshot(), second.snapshot())
})

test('replayed and stale sequence numbers cannot advance the simulation twice', async t => {
  const sim = await createSimulation({...fixtureWorld(), spawn: {x: 0, y: 0.03, z: 0, yaw: 0}})
  t.after(() => sim.dispose())
  const before = sim.step({seq: 65535, ax: 0, az: 1, yaw: 0, buttons: BUTTON_NONE})
  assert.throws(() => sim.step({seq: 65535, ax: 0, az: 1, yaw: 0, buttons: BUTTON_NONE}), /stale|duplicate/)
  assert.equal(sim.snapshot().tick, before.tick)
  assert.deepEqual(sim.state(), before)
  const wrapped = sim.step({seq: 0, ax: 0, az: 1, yaw: 0, buttons: BUTTON_NONE})
  assert.equal(wrapped.seq, 0)
  assert.throws(() => sim.step({seq: 65535, ax: 0, az: 1, yaw: 0, buttons: BUTTON_NONE}), /stale|duplicate/)
  assert.deepEqual(sim.state(), wrapped)
})

test('restore rejects a different world version without corrupting the current state', async t => {
  const sim = await createSimulation({...fixtureWorld(), worldId: 'world-a', spawn: {x: 0, y: 0.03, z: 0, yaw: 0}})
  const other = await createSimulation({...fixtureWorld(), worldId: 'world-b', spawn: {x: 0, y: 0.03, z: 0, yaw: 0}})
  t.after(() => { sim.dispose(); other.dispose() })
  const before = sim.step(idleInput(1))
  assert.throws(() => other.restore(before), /world.*version|worldId/)
  assert.equal(other.snapshot().tick, 0)
})

