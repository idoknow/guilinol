import assert from 'node:assert/strict'
import {test} from 'node:test'
import {parkedSolid} from './parked-solid.ts'

const mesh = (name, userData = {}) => ({name, position: {x: 3, y: 0.2, z: -4}, rotation: {y: 1.1}, userData})

test('parked car keeps its contact box', () => {
  const s = parkedSolid(mesh('car'), 1)
  assert.equal(s.halfWidth, 0.9)
  assert.equal(s.halfLength, 2.12)
  assert.equal(s.y, 0.2)
  assert.equal(s.yaw, 1.1)
})

test('upright parked e-bike is solid (IDOK-1226)', () => {
  const s = parkedSolid(mesh('bike'), 1)
  assert.ok(s)
  assert.equal(s.halfWidth, 0.32)
  assert.equal(s.halfLength, 0.85)
})

test('downed / rolling / damaged e-bike stays walkable', () => {
  for (const flag of ['downed', 'rolling', 'damaged']) {
    assert.equal(parkedSolid(mesh('bike', {[flag]: true}), 1), undefined)
  }
})

test('other props are not parked vehicles', () => {
  assert.equal(parkedSolid(mesh('bench'), 1), undefined)
})