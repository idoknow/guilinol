import assert from 'node:assert/strict'
import test from 'node:test'
import {createPlayFunnel, MOVE_JUMP_M} from './play-funnel.ts'

const setup = () => {
  const rows = []
  let t = 1000
  const f = createPlayFunnel((kind, fields) => rows.push({kind, ...fields}), () => t)
  return {rows, f, tick: () => { t += 1000 }}
}

test('firstMove needs 5 m of own movement, ignores teleports and passenger rides', () => {
  const {rows, f, tick} = setup()
  f.sample({mode: 'walk', x: 0, z: 0}, false); tick()
  f.sample({mode: 'walk', x: MOVE_JUMP_M + 1, z: 0}, false); tick()   // 传送
  f.sample({mode: 'walk', x: MOVE_JUMP_M + 3, z: 0}, true); tick()    // 公交乘客
  f.sample({mode: 'menu', x: 0, z: 0}, false); tick()
  assert.deepEqual(rows.filter(r => r.step === 'firstMove'), [])
  f.sample({mode: 'walk', x: 0, z: 0}, false); tick()
  f.sample({mode: 'walk', x: 3, z: 0}, false); tick()
  f.sample({mode: 'walk', x: 3, z: 4}, false)
  assert.deepEqual(rows.filter(r => r.step === 'firstMove'), [{kind: 'funnel', step: 'firstMove', ms: 7000}])
})

test('firstBoard on vehicle or passenger seat, once per session', () => {
  const {rows, f} = setup()
  f.sample({mode: 'walk', x: 0, z: 0}, true)
  f.sample({mode: 'drive', x: 0, z: 0}, false)
  assert.equal(rows.filter(r => r.step === 'firstBoard').length, 1)
})

test('job, mission done and spend from game events; fines are not spending', () => {
  const {rows, f} = setup()
  f.event({type: 'mission:start', id: 'taxi-01', title: 'x'})
  f.event({type: 'mission:start', id: 'taxi-02', title: 'y'})
  f.event({type: 'mission:done', id: 'taxi-01', reward: 30})
  f.event({type: 'money:change', delta: 50, balance: 100, reason: 'reward', txId: 'a'})
  f.settle()
  f.event({type: 'money:change', delta: -20, balance: 80, reason: 'speeding', txId: 'b'})
  f.event({type: 'fine', amount: 20, reason: 'speeding'})
  f.settle()
  assert.deepEqual(rows.map(r => r.step), ['firstJob', 'firstMissionDone'])
  f.event({type: 'money:change', delta: -2, balance: 78, reason: 'shared_ebike_ride', txId: 'c'})
  f.settle()
  assert.deepEqual(rows.map(r => r.step), ['firstJob', 'firstMissionDone', 'firstSpend'])
  assert.ok(rows.every(r => Object.keys(r).sort().join() === 'kind,ms,step'))
})
