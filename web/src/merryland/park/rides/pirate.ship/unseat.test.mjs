// 海盗船 V2 离座走线（shipUnseatPath）：40 座全走船与高台空隙下坡至出口，通用验收 + 几何断言。
import assert from 'node:assert/strict'
import test from 'node:test'
import * as THREE from 'three'
import { PIRATE_CYCLE, pirateAngle, rideHeightK } from '../../life/ride-phase.ts'
import { checkUnseat } from '../../play/unseat-check.mjs'
import flow from './flow.ts'
import { SHIP_ROW_FLOOR, SHIP_UNSEAT_EXIT, shipSeat, shipSeatFor, shipSeatList, shipStopLeft, shipUnseatPath } from './seat.ts'

test('海盗船 unseatPath：工厂未调用前返回 null', () => {
  assert.equal(shipUnseatPath(0), null)
})

test('海盗船 unseatPath：40 座全走空隙下坡至出口，通用验收与几何断言通过', { timeout: 180000 }, async () => {
  const K = rideHeightK('pirateShip')
  const PIVY = 17 * K
  const KEEL = -(PIVY - 1.0)
  const rest = new THREE.Matrix4().makeTranslation(82, 1.2 + PIVY, -28)
  const rz = new THREE.Matrix4()
  const shipPose = (t, out) => {
    out.copy(rest).multiply(rz.makeRotationZ(pirateAngle(t)))
  }
  const plat = rest.clone().multiply(new THREE.Matrix4().makeTranslation(0, -17 * K, 0))
  const inv = plat.clone().invert()
  const fn = shipSeat(shipPose, plat, KEEL, true, flow.load ?? null)

  // 工厂刚登记、尚未采帧（lastT 非有限数）时回落 null
  assert.equal(shipUnseatPath(0), null)

  const tStop = PIRATE_CYCLE.cycle * 3 + 40
  assert.ok(Math.abs(pirateAngle(tStop)) < 1e-9, 'tStop 时船应停稳')
  assert.ok(shipStopLeft(tStop) > 0, 'tStop 应在停稳窗内')

  const list = shipSeatList()
  assert.equal(list.length, 40)
  const slots = Array.from({ length: list.length }, (_, i) => i)
  const seats = slots.map(slot => {
    const seat = new THREE.Vector3()
    const fwd = new THREE.Vector3()
    assert.equal(fn(tStop, seat, fwd, { stage: 'landed', rideT: 9, slot }), true)
    return { x: seat.x, y: seat.y, z: seat.z, yaw: Math.atan2(fwd.x, fwd.z) }
  })

  const pt = new THREE.Vector3()
  for (const slot of slots) {
    const p1 = shipUnseatPath(slot)
    const p2 = shipUnseatPath(slot)
    assert.ok(Array.isArray(p1) && p1.length >= 2, `slot ${slot} 未返回折线`)
    assert.deepEqual(p1, p2)

    for (const p of p1) {
      const h = p.length > 2 ? p[2] : 0
      assert.ok(Number.isFinite(h) && h >= 0, `slot ${slot} 高度异常 ${h}`)
    }
    const s0 = seats[slot]
    assert.ok(Math.hypot(p1[0][0] - s0.x, p1[0][1] - s0.z) < 1e-6, `slot ${slot} 首点未与座位眼位重合`)

    const ref = shipSeatFor(list, slot)
    const hj = 1.0 + SHIP_ROW_FLOOR[ref.j]
    assert.ok(Math.abs((p1[0][2] ?? 0) - hj) <= 0.02, `slot ${slot} 首点高 ${p1[0][2]} 偏离 ${hj}`)

    const last = p1[p1.length - 1]
    assert.equal(last[2] ?? 0, 0, `slot ${slot} 末点高不为 0`)
    assert.ok(Math.hypot(last[0] - SHIP_UNSEAT_EXIT[0], last[1] - SHIP_UNSEAT_EXIT[1]) < 1e-6)

    for (let i = 1; i < p1.length - 1; i++) {
      pt.set(p1[i][0], 0, p1[i][1]).applyMatrix4(inv)
      assert.ok(pt.z >= -3 && pt.z < 3.3, `slot ${slot} 中间点 #${i} 局部 z=${pt.z.toFixed(3)} 越界`)
    }
  }

  await checkUnseat('pirate.ship', shipUnseatPath, {
    slots,
    seatAt: slot => seats[slot],
    decks: [{ kind: 'box', x: 82, z: -23.675, hw: 7.2, hd: 1.025, rot: 0 }],
  })
})

test('unseatPath(slot, t)：按宿主时钟现算，不靠渲染侧陈旧读座', () => {
  const K = rideHeightK('pirateShip')
  const PIVY = 17 * K
  const KEEL = -(PIVY - 1.0)
  const rest = new THREE.Matrix4().makeTranslation(82, 1.2 + PIVY, -28)
  const rz = new THREE.Matrix4()
  const shipPose = (t, out) => {
    out.copy(rest).multiply(rz.makeRotationZ(pirateAngle(t)))
  }
  const plat = rest.clone().multiply(new THREE.Matrix4().makeTranslation(0, -17 * K, 0))
  const seat = new THREE.Vector3()
  const fwd = new THREE.Vector3()
  const slot = 0
  const t0 = PIRATE_CYCLE.cycle * 3 + 40
  let t1 = PIRATE_CYCLE.cycle * 3 + 20
  for (let dt = 0; dt < 10; dt += 0.5) {
    if (Math.abs(pirateAngle(PIRATE_CYCLE.cycle * 3 + 15 + dt)) > 0.2) {
      t1 = PIRATE_CYCLE.cycle * 3 + 15 + dt
      break
    }
  }
  assert.ok(Math.abs(pirateAngle(t1)) > 0.2, 't1 时船应在摆动中')

  const fn = shipSeat(shipPose, plat, KEEL, true, flow.load ?? null)
  assert.equal(fn(t0, seat, fwd, { stage: 'landed', rideT: 9, slot }), true)
  const ref = shipUnseatPath(slot)
  assert.ok(ref)
  assert.deepEqual(shipUnseatPath(slot, t0), ref)

  assert.equal(fn(t1, seat, fwd, { stage: 'ride', rideT: 15, slot }), true)
  assert.notDeepEqual(shipUnseatPath(slot), ref)
  assert.deepEqual(shipUnseatPath(slot, t0), ref)

  // 工厂重建后不调 SeatFn（lastT = NaN）
  shipSeat(shipPose, plat, KEEL, true, flow.load ?? null)
  assert.equal(shipUnseatPath(slot), null)
  assert.deepEqual(shipUnseatPath(slot, t0), ref)
})
