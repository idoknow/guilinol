import assert from 'node:assert/strict'
import test from 'node:test'
import { Matrix4, Vector3 } from 'three'
import { MLD_CRUISE_BOAT, MLD_DECKS, MLD_SITES, mldCruiseToLocal } from '../../../contract.ts'
import { deckAt, floorAt } from '../../../collision.ts'
import { signedLand } from '../../terrain.ts'
import { rideDuration } from '../../play/ride-flow.ts'
import { boatMatrix, cruiseSession, seatLocal } from './seat.ts'
import { seatLookYaw } from './crew.ts'
import flow from './flow.ts'

test('24 个独立座位同船，按舱排坐，重复采样船位一致', () => {
  const run = cruiseSession(),
    seats = new Set(),
    p = new Vector3(),
    f = new Vector3()
  for (let slot = 0; slot < 24; slot++) {
    run.seat(1020, p, f, { stage: 'ride', rideT: slot === 0 ? 20 : 19.8, slot })
    const matrix = boatMatrix(run.elapsed(1020), new Matrix4())
    assert.ok(p.distanceTo(seatLocal(slot, new Vector3()).applyMatrix4(matrix)) < 0.001)
    const look = seatLookYaw(slot)
    assert.ok(f.distanceTo(new Vector3(Math.sin(look), 0, Math.cos(look)).transformDirection(matrix)) < 0.001)
    seats.add(p.toArray().join(','))
  }
  assert.equal(seats.size, 24)
})

test('整圈回泊，船体离岸及岛岸至少 2 m，不压桥梁', () => {
  const m = new Matrix4(),
    p = new Vector3(),
    dock = boatMatrix(0, new Matrix4())
  assert.ok(boatMatrix(6, m).equals(dock))
  assert.ok(boatMatrix(33, m).equals(dock))
  assert.ok(p.setFromMatrixPosition(boatMatrix(21, m)).distanceTo(new Vector3().setFromMatrixPosition(dock)) > 50)
  const bridges = MLD_DECKS.filter((d) => d.kind === 'line' && d.group !== 'mantuoluo')
  const radius = Math.hypot(MLD_CRUISE_BOAT.hw, MLD_CRUISE_BOAT.hd)
  for (let i = 0; i <= 540; i++) {
    boatMatrix(6 + i / 20, m)
    for (const x of [-3.04, 0, 3.04])
      for (let j = -10; j <= 10; j++) {
        p.set(x, 0, j * 1.16).applyMatrix4(m)
        assert.ok(signedLand(p.x, p.z, 6) < -2)
        assert.ok(!deckAt(p.x, p.z), JSON.stringify([i, x, j, p.x, p.z]))
      }
    // 航线整段在所有桥梁最北边界以北；保守按整条桥面和船体外接圆。
    p.setFromMatrixPosition(m)
    for (const bridge of bridges) assert.ok(bridge.axis.every((q) => q[1] - bridge.halfWidth - p.z > radius + 2))
  }
})

test('上下客点在实栈台，跳板中线进站，远端座位走完再离泊、回泊后走到出口', () => {
  const run = cruiseSession(),
    p = new Vector3(),
    previous = new Vector3(),
    f = new Vector3()
  for (const at of [flow.load, flow.unload]) assert.equal(deckAt(...at)?.deck.id, 'cruise-pier')
  assert.ok(Math.abs(mldCruiseToLocal(...flow.load)[0]) < 0.03)
  assert.ok(Math.abs(mldCruiseToLocal(...flow.unload)[1]) <= MLD_SITES.cruisePier.hd)
  const duration = rideDuration(240)
  for (const slot of [0, 23]) {
    run.seat(0, previous, f, { stage: 'seating', rideT: 0, slot })
    assert.ok(previous.distanceTo(new Vector3(flow.load[0], floorAt(...flow.load) + 1.6, flow.load[1])) < 0.01)
    for (let i = 0; i <= duration * 30; i++) {
      run.seat(i / 30, p, f, { stage: 'ride', rideT: i / 30, slot })
      assert.ok(p.distanceTo(previous) < 0.75, '相邻帧不可跳位')
      previous.copy(p)
    }
    run.seat(duration, p, f, { stage: 'landed', rideT: duration, slot })
    assert.ok(p.distanceTo(previous) < 0.001)
    assert.ok(p.distanceTo(new Vector3(flow.unload[0], floorAt(...flow.unload) + 1.6, flow.unload[1])) < 0.01)
  }
})
