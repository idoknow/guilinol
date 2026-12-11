// IDOK-1227：下车开门期间车留成 Mesh（hold），播完换回批次记录（releaseHeld）；碰撞实体全程只有一个，重新上车后原地不留。
import test from 'node:test'
import assert from 'node:assert/strict'
import * as T from 'three'
import {pickups} from '../traffic/contact.ts'
import {createParkingCells} from './parking-cells.ts'

function makeMesh(kind, paint = 0) {
  const mesh = new T.Mesh(new T.BoxGeometry(1, 1, 1), new T.MeshBasicMaterial())
  mesh.name = kind
  mesh.userData.paint = paint
  return mesh
}

function setup() {
  const group = new T.Group()
  const parking = createParkingCells({
    group,
    isActive: () => true,
    makeMesh,
    bikeStates: new WeakMap(),
    bikeCoordStates: new Map(),
    rebind() {},
    spawnBike() {},
  })
  return {group, parking}
}

/** 刚开完、正要停回路边的车（vehicles 的 car）。 */
function drivenCar(x, z) {
  const mesh = makeMesh('car')
  mesh.userData.parkedModel = 'car:0:false'
  mesh.position.set(x, 0, z)
  mesh.updateMatrix()
  return mesh
}

const solidsAt = (x, z) => {
  let n = 0
  pickups.near(x, z, () => n++)
  return n
}

test('held car stays a drawn Mesh until release, then becomes one batch record with the same solid', () => {
  const {parking} = setup()
  const car = drivenCar(1000, 1000)
  parking.hold(car)
  parking.attachMeshToCell(car)
  const cell = car.parent
  assert.ok(cell, 'held car must stay in its parking cell so the door kit draws')
  assert.ok(cell.parent, 'the cell is shown')
  assert.equal(solidsAt(1000, 1000), 1)

  const released = parking.releaseHeld()
  assert.deepEqual(released, [car])
  assert.equal(car.parent, null)
  const records = cell.children.filter(o => o.name === 'car')
  assert.equal(records.length, 1)
  assert.ok(!(records[0] instanceof T.Mesh), 'released car is a batch record')
  assert.equal(solidsAt(1000, 1000), 1, 'release hands the solid over instead of adding one')
  assert.deepEqual(parking.releaseHeld(), [], 'release is one-shot')

  parking.takeRecord(records[0])
  assert.equal(solidsAt(1000, 1000), 0, 'remounting leaves no invisible wall')
})

test('car not held is batched straight away (unchanged behaviour)', () => {
  const {parking} = setup()
  const car = drivenCar(1100, 1000)
  parking.attachMeshToCell(car)
  assert.equal(car.parent, null)
  assert.equal(solidsAt(1100, 1000), 1)
})

test('remounting the held car before release drops it from the set and removes its solid', () => {
  const {group, parking} = setup()
  const car = drivenCar(1200, 1000)
  parking.hold(car)
  parking.attachMeshToCell(car)
  assert.equal(parking.takeRecord(car), car)
  group.add(car)
  assert.equal(solidsAt(1200, 1000), 0)
  assert.deepEqual(parking.releaseHeld(), [])
  assert.equal(car.parent, group)
  assert.equal(solidsAt(1200, 1000), 0)
})

test('removing the held car (co-ride handover) leaves nothing behind', () => {
  const {parking} = setup()
  const car = drivenCar(1300, 1000)
  parking.hold(car)
  parking.attachMeshToCell(car)
  assert.equal(parking.removeNearest('car', 1300, 1000, 3), car)
  assert.equal(solidsAt(1300, 1000), 0)
  assert.deepEqual(parking.releaseHeld(), [])
})

test('a rolled-away car re-parked during the door animation keeps one solid, at its new spot', () => {
  const {parking} = setup()
  const car = drivenCar(1400, 1000)
  parking.hold(car)
  car.userData.rolling = true
  parking.attachMeshToCell(car)
  assert.equal(solidsAt(1400, 1000), 1)

  parking.detachMeshFromCells(car)
  car.position.set(1400, 0, 1040)
  car.userData.rolling = false
  parking.attachMeshToCell(car)
  assert.equal(solidsAt(1400, 1000), 0, 'no ghost solid where the roll started')
  assert.equal(solidsAt(1400, 1040), 1)
  assert.ok(car.parent, 'still held: drawn as a Mesh while the door closes')

  assert.deepEqual(parking.releaseHeld(), [car])
  assert.equal(solidsAt(1400, 1040), 1)
})
