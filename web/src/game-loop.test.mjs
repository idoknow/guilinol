import test from 'node:test'
import assert from 'node:assert/strict'
import {createGameLoop, fixedStep, maxSteps} from './game-loop.ts'

test('simulates in registry order before one presentation pass and sums CPU time', () => {
  let clock = 0
  const events = []
  const loop = createGameLoop({
    render: {update: (dt, alpha) => events.push(['render', dt, alpha])},
    physics: {fixedUpdate: dt => events.push(['physics', dt])},
    control: {fixedUpdate: dt => events.push(['control', dt])},
  }, () => clock++)
  loop.frame(fixedStep * 2.5)
  assert.deepEqual(events.map(([name]) => name), ['control','physics','control','physics','render'])
  assert.equal(events[0][1], fixedStep)
  assert.ok(Math.abs(events.at(-1)[2] - 0.5) < 1e-9)
  assert.deepEqual(loop.systems(), {control:2, physics:2, render:1})
})

test('30 and 120 Hz both advance 600 ticks in ten seconds', () => {
  for (const hz of [30,120]) {
    let count = 0
    const loop = createGameLoop({physics:{fixedUpdate: () => count++}})
    for (let frame = 0; frame < hz * 10; frame++) loop.frame(1 / hz)
    assert.equal(count, 600)
  }
})

test('caps catchup without replaying dropped time; reset discards remainder', () => {
  let count = 0
  const loop = createGameLoop({physics:{fixedUpdate: () => count++}})
  loop.frame(80); loop.frame(0); loop.frame(fixedStep / 2)
  loop.reset(); loop.frame(fixedStep / 2)
  assert.equal(count, maxSteps)
})
