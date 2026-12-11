import assert from 'node:assert/strict'
import test from 'node:test'
import {createFixedTickClock} from '../lib/sim/clock.mjs'

test('25ms scheduling becomes 50ms fixed ticks without becoming 40Hz', () => {
  const clock = createFixedTickClock({now: 0})
  assert.deepEqual(clock.advance(0).ticks, [])
  assert.deepEqual(clock.advance(25).ticks, [])
  assert.deepEqual(clock.advance(50).ticks, [1])
  assert.deepEqual(clock.advance(75).ticks, [])
  assert.deepEqual(clock.advance(100).ticks, [2])
})

test('catch-up is bounded to four ticks and excess backlog is observable', () => {
  const clock = createFixedTickClock({now: 100, maxCatchUp: 4})
  const result = clock.advance(5000)
  assert.deepEqual(result.ticks, [3, 4, 5, 6])
  assert.equal(result.skipped, 94)
  assert.equal(result.backlogMs, 0)
  assert.deepEqual(clock.advance(5025).ticks, [])
  assert.deepEqual(clock.advance(5050).ticks, [101])
  assert.equal(clock.advance(5050).skipped, 0)
})

test('a normal four-tick catch-up does not drop work or accumulate drift', () => {
  const clock = createFixedTickClock({now: 0})
  assert.deepEqual(clock.advance(200).ticks, [1, 2, 3, 4])
  assert.deepEqual(clock.advance(201).ticks, [])
  assert.deepEqual(clock.advance(250).ticks, [5])
})

test('backward time and invalid configuration cannot corrupt the clock', () => {
  const clock = createFixedTickClock({now: 1000})
  assert.deepEqual(clock.advance(1000).ticks, [])
  assert.deepEqual(clock.advance(900).ticks, [])
  assert.deepEqual(clock.advance(1050).ticks, [21])
  assert.throws(() => createFixedTickClock({tickMs: 0}), /tickMs/)
  assert.throws(() => createFixedTickClock({maxCatchUp: 0}), /maxCatchUp/)
  assert.throws(() => createFixedTickClock({now: NaN}), /now/)
  assert.throws(() => clock.advance(Infinity), /now/)
})
