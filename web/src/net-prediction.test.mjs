import assert from 'node:assert/strict'
import test from 'node:test'

import {createPrediction} from './net-prediction.ts'

test('predict advances one sequential input through the injected step', () => {
  const prediction = createPrediction({
    session: 'session-a',
    tick: 10,
    state: {x: 0, nested: {count: 0}},
    step: (state, input) => ({
      x: state.x + input.dx,
      nested: {count: state.nested.count + 1},
    }),
  })

  const result = prediction.predict({seq: 1, tick: 11, input: {dx: 2}})

  assert.equal(result.accepted, true)
  assert.deepEqual(result.state, {x: 2, nested: {count: 1}})
  assert.deepEqual(prediction.getState(), {x: 2, nested: {count: 1}})
})

test('predict rejects a duplicate seq without advancing state', () => {
  const prediction = createPrediction({
    session: 'session-a',
    tick: 10,
    state: {x: 0},
    step: (state, input) => ({x: state.x + input.dx}),
  })
  prediction.predict({seq: 1, tick: 11, input: {dx: 2}})

  const result = prediction.predict({seq: 1, tick: 12, input: {dx: 100}})

  assert.deepEqual(result, {accepted: false, reason: 'duplicate_seq'})
  assert.deepEqual(prediction.getState(), {x: 2})
})

test('predict rejects a seq gap and leaves the next expected seq unchanged', () => {
  const prediction = createPrediction({
    session: 'session-a',
    tick: 10,
    state: {x: 0},
    lastSeq: 0,
    step: (state, input) => ({x: state.x + input.dx}),
  })

  const rejected = prediction.predict({seq: 2, tick: 11, input: {dx: 100}})
  const accepted = prediction.predict({seq: 1, tick: 11, input: {dx: 3}})

  assert.deepEqual(rejected, {accepted: false, reason: 'out_of_order_seq'})
  assert.equal(accepted.accepted, true)
  assert.deepEqual(prediction.getState(), {x: 3})
})

test('predict requires the next fixed tick', () => {
  const prediction = createPrediction({
    session: 'session-a',
    tick: 10,
    state: {x: 0},
    step: (state, input) => ({x: state.x + input.dx}),
  })

  const rejected = prediction.predict({seq: 1, tick: 12, input: {dx: 100}})
  const accepted = prediction.predict({seq: 1, tick: 11, input: {dx: 4}})

  assert.deepEqual(rejected, {accepted: false, reason: 'out_of_order_tick'})
  assert.equal(accepted.accepted, true)
  assert.deepEqual(prediction.getState(), {x: 4})
})

test('pending exposes unconfirmed inputs in prediction order', () => {
  const prediction = createPrediction({
    session: 'session-a',
    tick: 10,
    state: {x: 0},
    step: (state, input) => ({x: state.x + input.dx}),
  })
  prediction.predict({seq: 1, tick: 11, input: {dx: 2}})
  prediction.predict({seq: 2, tick: 12, input: {dx: 3}})

  assert.deepEqual(prediction.pending(), [
    {seq: 1, tick: 11, input: {dx: 2}},
    {seq: 2, tick: 12, input: {dx: 3}},
  ])
})

test('predict rejects overflow instead of dropping unconfirmed history', () => {
  const prediction = createPrediction({
    session: 'session-a',
    tick: 10,
    state: {x: 0},
    capacity: 2,
    step: (state, input) => ({x: state.x + input.dx}),
  })
  prediction.predict({seq: 1, tick: 11, input: {dx: 2}})
  prediction.predict({seq: 2, tick: 12, input: {dx: 3}})

  const result = prediction.predict({seq: 3, tick: 13, input: {dx: 100}})

  assert.deepEqual(result, {accepted: false, reason: 'history_full'})
  assert.equal(prediction.pending().length, 2)
  assert.deepEqual(prediction.getState(), {x: 5})
})

test('reconcile restores authority and replays unconfirmed inputs with the shared step', () => {
  const step = (state, input) => ({
    x: state.x * input.scale + input.dx,
    path: [...state.path, input.id],
  })
  const inputs = [
    {seq: 1, tick: 11, input: {id: 'a', dx: 2, scale: 2}},
    {seq: 2, tick: 12, input: {id: 'b', dx: 3, scale: 1}},
    {seq: 3, tick: 13, input: {id: 'c', dx: -1, scale: 2}},
    {seq: 4, tick: 14, input: {id: 'd', dx: 4, scale: 1}},
  ]
  const prediction = createPrediction({session: 'session-a', tick: 10, state: {x: 1, path: []}, step})
  for (const frame of inputs) prediction.predict(frame)
  const authoritative = {x: 100, path: ['server-a', 'server-b']}
  let expected = authoritative
  for (const frame of inputs.slice(2)) expected = step(expected, frame.input)

  const result = prediction.reconcile({
    session: 'session-a',
    tick: 12,
    ackSeq: 2,
    state: authoritative,
  })

  assert.deepEqual(result, {accepted: true, state: expected, replayed: 2})
  assert.deepEqual(prediction.getState(), expected)
  assert.deepEqual(prediction.pending(), inputs.slice(2))
})

test('reconcile rejects a snapshot from an old session without mutation', () => {
  const prediction = createPrediction({
    session: 'session-new',
    tick: 10,
    state: {x: 0},
    step: (state, input) => ({x: state.x + input.dx}),
  })
  prediction.predict({seq: 1, tick: 11, input: {dx: 2}})

  const result = prediction.reconcile({session: 'session-old', tick: 11, ackSeq: 1, state: {x: 100}})

  assert.deepEqual(result, {accepted: false, reason: 'session_mismatch'})
  assert.deepEqual(prediction.getState(), {x: 2})
  assert.equal(prediction.pending().length, 1)
})

test('reconcile rejects a regressed ack and preserves the newer rollback', () => {
  const prediction = createPrediction({
    session: 'session-a',
    tick: 10,
    state: {x: 0},
    step: (state, input) => ({x: state.x + input.dx}),
  })
  prediction.predict({seq: 1, tick: 11, input: {dx: 2}})
  prediction.predict({seq: 2, tick: 12, input: {dx: 3}})
  prediction.predict({seq: 3, tick: 13, input: {dx: 4}})
  prediction.reconcile({session: 'session-a', tick: 12, ackSeq: 2, state: {x: 20}})
  const before = prediction.getState()

  const result = prediction.reconcile({session: 'session-a', tick: 11, ackSeq: 1, state: {x: 100}})

  assert.deepEqual(result, {accepted: false, reason: 'stale_ack'})
  assert.deepEqual(prediction.getState(), before)
  assert.deepEqual(prediction.pending().map(frame => frame.seq), [3])
})

test('reconcile rejects an ack ahead of every sent input', () => {
  const prediction = createPrediction({
    session: 'session-a',
    tick: 10,
    state: {x: 0},
    step: (state, input) => ({x: state.x + input.dx}),
  })
  prediction.predict({seq: 1, tick: 11, input: {dx: 2}})

  const result = prediction.reconcile({session: 'session-a', tick: 12, ackSeq: 2, state: {x: 100}})

  assert.deepEqual(result, {accepted: false, reason: 'ack_ahead'})
  assert.deepEqual(prediction.getState(), {x: 2})
  assert.equal(prediction.pending().length, 1)
})

test('seq wraps from 65535 to zero without admitting a replay', () => {
  const prediction = createPrediction({
    session: 'wrap', tick: 10, lastSeq: 65534, state: {x: 0},
    step: (state, input) => ({x: state.x + input.dx}),
  })
  assert.equal(prediction.predict({seq: 65535, tick: 11, input: {dx: 1}}).accepted, true)
  assert.equal(prediction.predict({seq: 0, tick: 12, input: {dx: 2}}).accepted, true)
  assert.deepEqual(prediction.getState(), {x: 3})
  assert.deepEqual(prediction.predict({seq: 65535, tick: 13, input: {dx: 999}}), {accepted: false, reason: 'out_of_order_seq'})
})

test('reconcile restores only a valid ack and replays unconfirmed inputs through shared hooks', () => {
  const restored = []
  const prediction = createPrediction({
    session: 'rollback', tick: 10, state: {x: 0, n: 0},
    restore: state => { restored.push(structuredClone(state)); return structuredClone(state) },
    step: (state, input) => ({x: state.x + input.dx, n: state.n + 1}),
  })
  for (const [seq, dx] of [[1, 1], [2, 2], [3, 3]]) prediction.predict({seq, tick: 10 + seq, input: {dx}})
  const accepted = prediction.reconcile({session: 'rollback', tick: 12, ackSeq: 2, state: {x: 20, n: 20}})
  assert.deepEqual(accepted, {accepted: true, state: {x: 23, n: 21}, replayed: 1})
  assert.deepEqual(restored, [{x: 20, n: 20}])
  assert.deepEqual(prediction.getState(), {x: 23, n: 21})
  const before = prediction.getState()
  assert.deepEqual(prediction.reconcile({session: 'rollback', tick: 13, ackSeq: 4, state: {x: 999, n: 999}}), {accepted: false, reason: 'ack_ahead'})
  assert.equal(restored.length, 1)
  assert.deepEqual(prediction.getState(), before)
})
