import assert from 'node:assert/strict'
import test from 'node:test'

import {createMotionTracks, lerpYaw} from './net-motion.ts'

const row = (id, tick, x, overrides = {}) => ({id, tick, x, y: 0, z: 0, yaw: 0, v: 1, ...overrides})

function tracks(overrides = {}) {
  let clock = 0
  const value = createMotionTracks({
    ttlMs: 500, capacity: 4, tickMs: 50, maxEntities: 3,
    now: () => clock,
    ...overrides,
  })
  return {value, setNow: next => { clock = next }}
}

test('state frame builds tracks and removals drop entities', () => {
  const {value} = tracks()
  value.applyState({tick: 10, bases: [{id: 'a'}, {id: 'b'}], versions: {a: 1, b: 1}})
  assert.equal(value.has('a'), true)
  assert.equal(value.has('b'), true)
  const result = value.applyState({tick: 11, bases: [{id: 'a'}], versions: {a: 1}})
  assert.equal(value.has('b'), false)
  assert.equal(result.removed, 1)
  assert.deepEqual(value.base('a'), {id: 'a'})
})

test('a version change drops old samples instead of interpolating across versions', () => {
  const {value} = tracks()
  value.applyState({tick: 1, bases: [{id: 'a'}], versions: {a: 1}})
  value.applySamples([row('a', 1, 0), row('a', 2, 1)])
  assert.equal(value.sample('a', 50, 0).x, 0)
  value.applyState({tick: 3, bases: [{id: 'a'}], versions: {a: 2}})
  assert.equal(value.sample('a', 200, 0), null, 'new version starts without stale samples')
  assert.equal(value.stats().resets, 1)
})

test('keyframes force a rebuild even when the version is unchanged', () => {
  const {value} = tracks()
  value.applyState({tick: 1, bases: [{id: 'a'}], versions: {a: 7}})
  value.applySamples([row('a', 1, 0), row('a', 2, 4)])
  value.applyState({tick: 3, bases: [{id: 'a'}], versions: {a: 7}, keyframes: ['a']})
  assert.equal(value.stats().keyframes, 1)
  assert.equal(value.sample('a', 200, 0), null)
})

test('late, duplicate and unknown samples are refused', () => {
  const {value, setNow} = tracks()
  value.applyState({tick: 1, bases: [{id: 'a'}]})
  setNow(1000)
  assert.equal(value.applySamples([row('a', 1, 0)]), 0, 'older than ttl')
  assert.equal(value.stats().expired, 1)
  setNow(100)
  assert.equal(value.applySamples([row('a', 2, 5)]), 1)
  assert.equal(value.applySamples([row('a', 2, 9)]), 0, 'duplicate tick')
  assert.equal(value.applySamples([row('ghost', 3, 1)]), 0, 'unknown entity')
  assert.equal(value.stats().rejected, 2)
})

test('playhead interpolates between samples and never extrapolates past the newest', () => {
  const {value} = tracks()
  value.applyState({tick: 1, bases: [{id: 'a'}]})
  value.applySamples([row('a', 10, 0, {yaw: 3}), row('a', 12, 2, {yaw: -3})])
  const middle = value.sample('a', 12 * 50, 50)
  assert.equal(middle.x, 1)
  assert.equal(middle.tick, 12)
  const newest = value.sample('a', 10_000, 0)
  assert.equal(newest.x, 2, 'bounded at the newest sample')
  assert.equal(newest.tick, 12)
})

test('per-entity playheads do not pull each other', () => {
  const {value} = tracks()
  value.applyState({tick: 1, bases: [{id: 'fast'}, {id: 'slow'}]})
  value.applySamples([row('fast', 10, 0), row('fast', 12, 4), row('slow', 4, 0), row('slow', 5, 1)])
  const fast = value.sample('fast', 12 * 50 + 50, 50)
  const slow = value.sample('slow', 12 * 50 + 50, 300)
  assert.equal(fast.x, 4)
  assert.equal(slow.x, 1)
})

test('capacity keeps only the newest samples and maxEntities rejects newcomers', () => {
  const {value} = tracks()
  value.applyState({tick: 1, bases: [{id: 'a'}, {id: 'b'}, {id: 'c'}]})
  value.applySamples([row('a', 1, 1), row('a', 2, 2), row('a', 3, 3), row('a', 4, 4), row('a', 5, 5)])
  assert.equal(value.sample('a', 0, 0).x, 2, 'oldest sample trimmed')
  value.applyState({tick: 2, bases: [{id: 'a'}, {id: 'b'}, {id: 'c'}, {id: 'd'}]})
  assert.equal(value.has('d'), false)
  assert.equal(value.stats().rejected, 1)
})

test('yaw interpolation takes the short arc', () => {
  assert.ok(Math.abs(lerpYaw(3, -3, 0.5)) - Math.PI < 1e-6)
  assert.equal(lerpYaw(0, Math.PI / 2, 0.5), Math.PI / 4)
})
