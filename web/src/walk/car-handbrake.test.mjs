import assert from 'node:assert/strict'
import test from 'node:test'
import {createCarControl} from './car.ts'

// IDOK-1089: a handbrake turn must never gain speed or exceed the drive-mode cap.
test('handbrake drift does not add speed', () => {
  const car = createCarControl()
  car.mount(0, 0, {mode: 'street', gtaPhysics: true})
  for (let i = 0; i < 60 * 12; i++) car.steer(1, 0, 1 / 60, true, {handbrake: false})
  const cap = 75 / 3.6
  let prev = Math.hypot(car.velX, car.velZ)
  assert.ok(prev > 8, `warm-up speed ${prev}`)
  let peak = prev
  for (let i = 0; i < 60 * 3; i++) {
    car.steer(i < 90 ? 0 : 1, i % 120 < 60 ? 1 : -1, 1 / 60, true, {handbrake: true})
    peak = Math.max(peak, Math.hypot(car.velX, car.velZ))
  }
  assert.ok(peak <= Math.max(prev, 0) + 0.05, `peak ${peak} > entry ${prev}`)
  assert.ok(peak <= cap * 1.02 + 0.05, `peak ${peak} > cap ${cap}`)
})
