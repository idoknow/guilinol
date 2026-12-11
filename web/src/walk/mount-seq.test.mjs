import test from 'node:test'
import assert from 'node:assert/strict'
import vehicles from '../drive/vehicles.json' with {type: 'json'}
import {
  CAR_DISMOUNT,
  CAR_DISMOUNT_LOCK,
  CAR_DISMOUNT_TOTAL,
  CAR_MOUNT,
  DISMOUNT_MAX_SPEED,
  TWO_WHEEL_DISMOUNT,
  TWO_WHEEL_DISMOUNT_LOCK,
  TWO_WHEEL_MOUNT,
  canDismount,
  carApproachSeconds,
  carDismountPhase,
  carMountPhase,
  carMountSeated,
  carMountTotal,
  createDismountLock,
} from './mount-seq.ts'

test('下车速度门槛 0.3 m/s，倒车一样', () => {
  assert.equal(DISMOUNT_MAX_SPEED, 0.3)
  for (const v of [0, 0.1, 0.299, -0.299]) assert.equal(canDismount(v), true, String(v))
  for (const v of [0.3, 0.5, 4, -0.3, -2]) assert.equal(canDismount(v), false, String(v))
  assert.equal(canDismount(Number.NaN), true)
})

test('汽车上车四段依次出现，门先开后关', () => {
  const approach = carApproachSeconds(1.2)
  assert.ok(approach >= 0.18 && approach <= 0.85)
  const seen = []
  let maxDoor = 0
  for (let t = 0; t <= carMountTotal(approach) + 0.05; t += 1 / 60) {
    const s = carMountPhase(t, approach)
    if (seen.at(-1) !== s.phase) seen.push(s.phase)
    maxDoor = Math.max(maxDoor, s.door)
    if (s.phase === 'approach') assert.equal(s.door, 0)
    if (s.phase === 'enter') assert.equal(s.door, 1)
    assert.ok(s.u >= 0 && s.u <= 1)
  }
  assert.deepEqual(seen, ['approach', 'open', 'enter', 'close', 'done'])
  assert.ok(maxDoor >= 1)
  assert.equal(carMountPhase(carMountTotal(approach) + 1, approach).door, 0)
  assert.ok(carMountSeated(approach) < carMountTotal(approach))
  assert.ok(Math.abs(carMountTotal(approach) - carMountSeated(approach) - CAR_MOUNT.close) < 1e-9)
})

test('汽车下车：推门 → 出车 → 关门，只锁前两段', () => {
  const seen = []
  for (let t = 0; t <= CAR_DISMOUNT_TOTAL + 0.05; t += 1 / 60) {
    const s = carDismountPhase(t)
    if (seen.at(-1) !== s.phase) seen.push(s.phase)
  }
  assert.deepEqual(seen, ['open', 'exit', 'close', 'done'])
  assert.equal(carDismountPhase(0).door, 0)
  assert.equal(CAR_DISMOUNT_LOCK, CAR_DISMOUNT.open + CAR_DISMOUNT.exit)
  assert.ok(CAR_DISMOUNT_LOCK < CAR_DISMOUNT_TOTAL)
})

test('车门开度连续，没有跳变', () => {
  const approach = 0.5
  let prev = 0
  for (let t = 0; t <= carMountTotal(approach); t += 1 / 120) {
    const door = carMountPhase(t, approach).door
    assert.ok(Math.abs(door - prev) < 0.12, `mount t=${t.toFixed(3)} ${prev}→${door}`)
    prev = door
  }
  prev = 0
  for (let t = 0; t <= CAR_DISMOUNT_TOTAL + 0.02; t += 1 / 120) {
    const door = carDismountPhase(t).door
    assert.ok(Math.abs(door - prev) < 0.12, `dismount t=${t.toFixed(3)} ${prev}→${door}`)
    prev = door
  }
})

test('两轮时长与 vehicles.json 一致，跨下锁短于动画', () => {
  for (const kind of ['ebike', 'bike']) {
    assert.equal(vehicles[kind].mountDuration, TWO_WHEEL_MOUNT, kind)
    assert.equal(vehicles[kind].dismountDuration, TWO_WHEEL_DISMOUNT, kind)
  }
  assert.ok(TWO_WHEEL_DISMOUNT_LOCK <= TWO_WHEEL_DISMOUNT)
})

test('下车锁按固定步长推进，取较长的一次', () => {
  const lock = createDismountLock()
  assert.equal(lock.busy, false)
  lock.start(0.82)
  lock.start(0.4)
  let steps = 0
  while (lock.busy) {
    lock.advance(1 / 60)
    steps++
  }
  assert.equal(steps, Math.ceil(0.82 * 60 - 1e-6))
  lock.start(1)
  lock.reset()
  assert.equal(lock.busy, false)
  assert.equal(lock.remaining, 0)
})
