import test from 'node:test'
import assert from 'node:assert/strict'
import {poseChannel} from './pose-channel.ts'

function setup() {
  const moves = [],
    sent = []
  let errors = 0
  const worker = {postMessage: b => sent.push(b.byteLength), terminate() {}}
  const channel = poseChannel(
    worker,
    (id, _p, t) => moves.push([id, t]),
    () => errors++,
  )
  const reply = id => worker.onmessage?.({data: id ? {players: [{id}]} : null})
  return {moves, sent, channel, reply, errors: () => errors, worker}
}
test('stale decode failure releases the new queue without fallback', () => {
  const {channel, reply, sent, moves, errors} = setup()
  channel.push(new ArrayBuffer(1), 5)
  channel.push(new ArrayBuffer(2), 6)
  channel.invalidate()
  channel.push(new ArrayBuffer(3), 10)
  reply(null)
  assert.equal(errors(), 0)
  assert.deepEqual(sent, [1, 3])
  reply('new')
  assert.deepEqual(moves, [['new', 10]])
})
test('queued frames keep arrival time rather than decode time', () => {
  const {channel, reply, moves} = setup()
  channel.push(new ArrayBuffer(1), 10)
  channel.push(new ArrayBuffer(2), 20)
  reply('a')
  reply('b')
  assert.deepEqual(moves, [
    ['a', 10],
    ['b', 20],
  ])
})
test('late success, error and pushes after close are inert', () => {
  const {channel, worker, moves, sent, errors} = setup()
  channel.push(new ArrayBuffer(1))
  const late = worker.onmessage,
    fail = worker.onerror
  channel.close()
  late({data: {players: [{id: 'old'}]}})
  fail()
  channel.push(new ArrayBuffer(2))
  assert.deepEqual(moves, [])
  assert.equal(errors(), 0)
  assert.deepEqual(sent, [1])
})
test('current decode failure still requests fallback', () => {
  const {channel, reply, errors} = setup()
  channel.push(new ArrayBuffer(1))
  reply(null)
  assert.equal(errors(), 1)
})
