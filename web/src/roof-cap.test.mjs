// Building part vertex ranges in packed tiles with stray geometry (web/src/roof-cap.ts). npm run test:unit
import assert from 'node:assert/strict'
import {test} from 'node:test'
import {roofCapStart} from './roof-cap.ts'

const square = [
  [
    [0, 0],
    [400, 0],
    [400, 400],
  ],
]

test('a part right at the cursor starts there', () => {
  const positions = [0, 10, 0, 400, 10, 0, 400, 10, 400]
  const normals = [0, 127, 0, 0, 127, 0, 0, 127, 0]
  assert.equal(roofCapStart(positions, normals, 0, square), 0)
})

test('stray vertices before a part are skipped', () => {
  const stray = [9, 10, 9, 0, 10, 0, 1, 10, 1]
  const positions = [...stray, 0, 10, 0, 400, 10, 0, 400, 10, 400]
  const normals = [0, 127, 0, 0, 127, 0, 0, 127, 0, 0, 127, 0, 0, 127, 0, 0, 127, 0]
  assert.equal(roofCapStart(positions, normals, 0, square), 3)
})

test('a wall vertex on an outline point is not a roof, and no match keeps the cursor', () => {
  const positions = [0, 10, 0, 400, 10, 0, 400, 10, 400]
  const normals = [127, 0, 0, 0, 127, 0, 0, 127, 0]
  assert.equal(roofCapStart(positions, normals, 0, square), 0)
})
