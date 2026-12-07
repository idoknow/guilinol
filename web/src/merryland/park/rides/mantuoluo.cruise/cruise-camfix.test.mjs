import assert from 'node:assert/strict'
import test from 'node:test'
import * as THREE from 'three'
import { SEATS, SEAT_X } from './crew.ts'
import { boatMatrix, cruiseSession, seatLocal } from './seat.ts'

const crew = await import('./crew.ts')

test('V2-CAMFIX 2A 游湖画舫 seatLookYaw：靠窗座内偏 ±0.35 rad、过道座为 0 且 slot 回绕一致', () => {
  assert.equal(typeof crew.seatLookYaw, 'function', `crew.ts 应导出 seatLookYaw，实际为 ${typeof crew.seatLookYaw}`)
  assert.deepEqual([...SEAT_X], [-1.78, -0.92, 0.92, 1.78], `SEAT_X 实际为 ${JSON.stringify(SEAT_X)}`)

  for (let slot = 0; slot < SEATS; slot++) {
    const col = slot % 4
    const expected = col === 0 ? 0.35 : col === 3 ? -0.35 : 0
    const actual = crew.seatLookYaw(slot)
    assert.ok(
      Math.abs(actual - expected) < 1e-12,
      `slot=${slot}（col=${col}）seatLookYaw 应为 ${expected}，实际 ${actual}`,
    )
    const wrapped = crew.seatLookYaw(24 + slot)
    assert.equal(wrapped, actual, `slot=${24 + slot} 回绕结果 ${wrapped} 应等于 slot=${slot} 的 ${actual}`)
  }
})

test('V2-CAMFIX 2A 游湖画舫 cruiseSession 局部视线：靠窗座向船中线偏转 0.3~0.4 rad，过道座不偏', () => {
  const run = cruiseSession()
  const p = new THREE.Vector3()
  const f = new THREE.Vector3()
  const m = new THREE.Matrix4()
  const inv = new THREE.Matrix4()
  const localPos = new THREE.Vector3()
  const localF = new THREE.Vector3()

  for (let slot = 0; slot < SEATS; slot++) {
    run.seat(1020, p, f, { stage: 'ride', rideT: 20, slot })
    boatMatrix(run.elapsed(1020), m)
    inv.copy(m).invert()
    localF.copy(f).transformDirection(inv)
    seatLocal(slot, localPos)

    const col = slot % 4
    if (col === 0 || col === 3) {
      assert.ok(
        localF.x * localPos.x < 0,
        `靠窗座 slot=${slot}（x=${localPos.x}）局部视线应朝向船中线，实际 localF.x=${localF.x.toFixed(4)}`,
      )
      const yaw = Math.abs(Math.atan2(localF.x, localF.z))
      assert.ok(
        yaw >= 0.3 && yaw <= 0.4,
        `靠窗座 slot=${slot} 局部内偏角应落在 [0.3, 0.4] rad，实际 ${yaw.toFixed(4)} rad`,
      )
    } else {
      assert.ok(
        Math.abs(localF.x) < 1e-6,
        `过道座 slot=${slot} 局部视线不应侧偏，实际 |localF.x|=${Math.abs(localF.x).toFixed(6)}`,
      )
    }
  }
})
