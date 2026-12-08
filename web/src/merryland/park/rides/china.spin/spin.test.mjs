// 极限旋转（china.spin）V1：分座不撞座、座位逐帧连续（贴车盘不跳）、上座走位不穿站台、彩蛋曲线有界。
import assert from 'node:assert/strict'
import test from 'node:test'
import * as THREE from 'three'
import { SPIN_CYCLE_S, SPIN_RIG, spinState } from '../../lands/china/spec.ts'
import { spinBoardLocal, spinFirstSeat, spinRestPsi, spinSeat, spinSeatFor } from './seat.ts'
import { DIZZY_S, dizzy, pushTilt } from './layout.ts'

const { R, hOff, seatR } = SPIN_RIG
const CY = SPIN_RIG.bottomY + R
const pose = (t, out) => {
  const s = spinState(t)
  const tmp = new THREE.Matrix4()
  out.makeRotationZ(s.phi).multiply(tmp.makeTranslation(0, -(R - hOff), 0)).multiply(tmp.makeRotationY(s.psi))
  return out.premultiply(new THREE.Matrix4().makeTranslation(0, CY, 0))
}
const DECK = SPIN_RIG.bottomY + hOff + 0.2
const deck = { deck: DECK, pz0: 3.95, pz: 4.6, pw: 9.2, run: 2.72, gin: 8, fz: 5.4 }

test('同批 24 人各占一座，首座在路侧站台正对', () => {
  for (const n of [24, 12]) {
    for (const psi of [0, 1, 2.5, 4]) {
      const f = spinFirstSeat(n, psi)
      const a = (f / n) * Math.PI * 2 + psi
      assert.ok(Math.cos(a) < -0.95, `首座朝 −z：n ${n} psi ${psi}`)
      const set = new Set()
      for (let s = 0; s < n; s++) set.add(spinSeatFor(n, f, s))
      assert.equal(set.size, n)
    }
  }
})

test('乘坐中座位逐帧连续（60 fps 位移 < 0.25 m，贴车盘半径）', () => {
  const fn = spinSeat(pose, new THREE.Matrix4(), deck, { n: 24, seatR, seatY: 0.3 }, spinRestPsi, null)
  const p = new THREE.Vector3()
  const f = new THREE.Vector3()
  const prev = new THREE.Vector3()
  let max = 0
  for (let k = 0; k < 60 * 60; k++) {
    const t = 300 + k / 60
    assert.ok(fn(t, p, f, { stage: 'ride', rideT: k / 60, slot: 3 }))
    if (k) max = Math.max(max, p.distanceTo(prev))
    prev.copy(p)
    assert.ok(Math.abs(f.length() - 1) < 1e-3)
  }
  assert.ok(max < 0.25, `max ${max}`)
})

test('上座走位：上客梯上到台面高、终点贴座', () => {
  const path = spinBoardLocal(deck, 4.35, -7.98, 1.2)
  assert.ok(path.some(p => Math.abs(p[1] - DECK) < 1e-6))
  for (const p of path) assert.ok(p[2] < -deck.pz0 + 1e-6, '走位都在路侧（−z）站台一侧')
  const fn = spinSeat(pose, new THREE.Matrix4(), deck, { n: 24, seatR, seatY: 0.3 }, spinRestPsi, [4.35, -7.98])
  const p = new THREE.Vector3()
  const f = new THREE.Vector3()
  const t0 = 2 * SPIN_CYCLE_S + 1
  fn(t0, p, f, { stage: 'seating', rideT: 0, slot: 0 })
  assert.ok(Math.hypot(p.x - 4.35, p.z + 7.98) < 0.2, '起点 = 上座点')
  // 框架：非大设施 0.8 s 混合完就切 ride；走位要接着走完，逐帧不跳
  const prev = p.clone()
  let max = 0
  for (let k = 1; k < 600; k++) {
    fn(t0 + k / 60, p, f, { stage: k < 48 ? 'seating' : 'ride', rideT: 0, slot: 0 })
    max = Math.max(max, p.distanceTo(prev))
    prev.copy(p)
  }
  assert.ok(max < 0.25, `走位逐帧最大 ${max}`)
  const live = new THREE.Vector3()
  fn(t0 + 10, live, f, { stage: 'ride', rideT: 0, slot: 0 })
  assert.ok(p.distanceTo(live) < 0.3)
})

test('不倒翁曲线有界、无 NaN', () => {
  for (const s of [-1, 0, 0.05, 1, 5, 9, Infinity]) assert.ok(Number.isFinite(pushTilt(s)) && Math.abs(pushTilt(s)) <= 0.6)
  for (const s of [-Infinity, 0, 1, DIZZY_S, Infinity]) { const d = dizzy(s); assert.ok(Number.isFinite(d.spin) && Number.isFinite(d.wob)) }
})
