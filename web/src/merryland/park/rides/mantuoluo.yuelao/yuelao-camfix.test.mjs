// V2-CAMFIX 月老阁：全程（含沿岸回望阁檐）第一视角仰角 ≤ 0.33 rad（≈ 19°），不正对挑檐底梁。
import assert from 'node:assert/strict'
import test from 'node:test'
import * as THREE from 'three'
import { MANTUOLUO_SPEC } from '../../lands/mantuoluo/spec.ts'
import { rideDuration } from '../../play/ride-flow.ts'
import { CAPACITY, tourSeat } from './seat.ts'

const attraction = MANTUOLUO_SPEC.attractions.find(a => a.id === 'mantuoluo.yuelao')
const run = rideDuration(attraction.cycleS)

test('V2-CAMFIX 月老阁全程所有 slot 视线仰角 asin(fwd.y) ≤ 0.33 rad', () => {
  const eye = new THREE.Vector3()
  const fwd = new THREE.Vector3()
  let maxPitch = -Infinity

  for (let slot = 0; slot < CAPACITY; slot++) {
    for (let i = 0; i * 0.25 <= run + 1e-9; i++) {
      const rideT = Math.min(run, i * 0.25)
      assert.ok(tourSeat(0, eye, fwd, { slot, rideT, stage: 'ride' }))
      fwd.normalize()
      const pitch = Math.asin(Math.max(-1, Math.min(1, fwd.y)))
      if (pitch > maxPitch) maxPitch = pitch
      assert.ok(
        pitch <= 0.33,
        `slot=${slot} rideT=${rideT} 仰角过大：${pitch.toFixed(3)} rad (${((pitch * 180) / Math.PI).toFixed(1)}°)`,
      )
    }
  }
  assert.ok(maxPitch > 0.1, `最大仰角异常偏低：${maxPitch}`)
})
