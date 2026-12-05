// 轰天雷分座（rides/west.htl/seat.ts）：空座表与假人摆法一致、座位随座架升降、上座走位从上座点出发走到本座。
import assert from 'node:assert/strict'
import test from 'node:test'
import * as THREE from 'three'
import { htlHasDummy, htlSeat, htlSeatFor, htlSeatList, htlSeatLocal } from './seat.ts'
import flow from './flow.ts'

test('空座表：桌面 6 座（首座 = 前排左二，都没有假人），移动 16 座全空、首座同一个', () => {
  const d = htlSeatList(true)
  assert.equal(d.length, 6)
  assert.deepEqual(d[0], { side: 0, i: 1 })
  for (const r of d) assert.equal(htlHasDummy(r, true), false)
  const m = htlSeatList(false)
  assert.equal(m.length, 16)
  assert.deepEqual(m[0], { side: 0, i: 1 })
  assert.equal(new Set(m.map(r => `${r.side}:${r.i}`)).size, 16)
  assert.deepEqual(htlSeatFor(d, 6), d[0])
})

test('侧座朝外、眼位在座架外沿；前排朝 +z', () => {
  for (const r of htlSeatList(false)) {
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
