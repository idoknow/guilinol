// 轰天雷分座（rides/west.htl/seat.ts）：空座表与假人摆法一致、座位随座架升降、上座走位从上座点出发走到本座。
import assert from 'node:assert/strict'
import test from 'node:test'
import * as THREE from 'three'
import { htlSeat, htlSeatFor, htlSeatList, htlSeatLocal } from './seat.ts'
import flow from './flow.ts'
import { htlOrbitYaw } from './cam.ts'

test('座表：16 座 = capacity（V2-A 不摆假人），首座 = 前排左二，不重座', () => {
  const m = htlSeatList()
  assert.equal(m.length, 16)
  assert.deepEqual(m[0], { side: 0, i: 1 })
  assert.equal(new Set(m.map(r => `${r.side}:${r.i}`)).size, 16)
  assert.deepEqual(htlSeatFor(m, 16), m[0])
})

test('侧座朝外、眼位在座架外沿；前排朝 +z', () => {
  for (const r of htlSeatList()) {
    const s = htlSeatLocal(r)
    if (r.side === 0) assert.ok(s.look[2] > 0.9 && s.eye[2] > 2)
    else assert.ok(Math.sign(s.look[0]) === r.side && Math.abs(s.eye[0]) > 2)
  }
})

test('座位随座架升降：lift 抬多少眼位就抬多少；上座走位从上座点（站姿）走到座位，没有瞬移', () => {
  const rest = new THREE.Matrix4().makeRotationY(1.8063).setPosition(208.3, 0, -27.9)
  let h = 0
  const lift = (_t, m) => m.makeTranslation(0, h, 0)
  const fn = htlSeat(rest, lift, true, flow.load)
  const a = new THREE.Vector3()
  const f = new THREE.Vector3()
  fn(0, a, f, { stage: 'ride', rideT: 0, slot: 0 })
  const y0 = a.y
  h = 30
  fn(1, a, f, { stage: 'ride', rideT: 1, slot: 0 })
  assert.ok(Math.abs(a.y - y0 - 30) < 1e-6)
  h = 0
  // 侧座（slot 3）走位：第一帧在上座点附近，按时间推进每步 < 1 m，终点 = 座位
  const seat = new THREE.Vector3()
  fn(10, seat, f, { stage: 'ride', rideT: 0, slot: 3 })
  const prev = new THREE.Vector3()
  let first = true
  for (let t = 20; t < 26; t += 0.1) {
    fn(t, a, f, { stage: 'seating', rideT: 0, slot: 3 })
    if (first) {
      assert.ok(Math.hypot(a.x - flow.load[0], a.z - flow.load[1]) < 0.3, '走位不从上座点出发')
      first = false
    } else assert.ok(a.distanceTo(prev) < 1, `走位跳了 ${a.distanceTo(prev).toFixed(2)} m`)
    prev.copy(a)
  }
  assert.ok(a.distanceTo(seat) < 1e-3)
})

test('htlOrbitYaw：16 座有限、确定，且相机在座位前半球（塔外）', () => {
  const rest = new THREE.Matrix4().makeRotationY(1.8063).setPosition(208.3, 0, -27.9)
  const list = htlSeatList()
  const lookW = new THREE.Vector3()
  for (let slot = 0; slot < 16; slot++) {
    const yaw = htlOrbitYaw(slot, 0)
    assert.ok(Number.isFinite(yaw), `slot ${slot} yaw=${yaw}`)
    assert.equal(htlOrbitYaw(slot, 0), yaw)
    assert.equal(htlOrbitYaw(slot, 12.3), yaw)
    const { look } = htlSeatLocal(htlSeatFor(list, slot))
    lookW.set(look[0], look[1], look[2]).transformDirection(rest)
    const dot = Math.sin(yaw) * lookW.x + Math.cos(yaw) * lookW.z
    assert.ok(dot > 0, `slot ${slot} dot=${dot}`)
  }
})
