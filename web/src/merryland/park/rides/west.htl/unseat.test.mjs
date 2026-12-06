// 轰天雷离座走线（rides/west.htl/seat.ts htlUnseatPath）：双档 16 座、真围合碰撞与状态机实跑、左前口下台与 loadY 互锁。
import assert from 'node:assert/strict'
import test from 'node:test'
import * as THREE from 'three'
import { checkUnseat, samplePath } from '../../play/unseat-check.mjs'
import flow from './flow.ts'
import { HTL_DECK, HTL_UNSEAT_EXIT, htlSeat, htlUnseatPath } from './seat.ts'

const REST = new THREE.Matrix4().makeRotationY(1.8063).setPosition(208.3, 0, -27.9)
const INV_REST = REST.clone().invert()
const LIFT_STOP = (_t, m) => m.makeTranslation(0, 0, 0)
const SLOTS = Array.from({ length: 16 }, (_, i) => i)
const DECKS = [{ kind: 'circle', x: 208.3, z: -27.9, r: 4.8 }]
const CROSS = [{ label: 'flow:west.htl', zone: { kind: 'circle', x: 213.5, z: -24.85, r: 1.1 } }]

test('未绑定前返回 null，且 flow.loadY 与 HTL_DECK 互锁', () => {
  assert.equal(htlUnseatPath(0), null)
  assert.equal(flow.loadY, HTL_DECK)
})

test('两档 16 座离座走线：checkUnseat、不穿站台栏、高度与确定性', { timeout: 180000 }, async () => {
  const v = new THREE.Vector3()
  const f = new THREE.Vector3()
  const loc = new THREE.Vector3()
  for (const desk of [true, false]) {
    const fn = htlSeat(REST, LIFT_STOP, desk, flow.load)
    assert.equal(htlUnseatPath(0), null)
    const tStop = 0
    const seats = SLOTS.map(slot => {
      assert.ok(fn(tStop, v, f, { stage: 'landed', rideT: 9, slot }))
      return { x: v.x, y: v.y, z: v.z, yaw: Math.atan2(f.x, f.z) }
    })
    await checkUnseat('west.htl', htlUnseatPath, {
      slots: SLOTS,
      seatAt: slot => seats[slot],
      decks: DECKS,
      cross: CROSS,
    })
    for (const slot of SLOTS) {
      const p = htlUnseatPath(slot)
      assert.ok(Array.isArray(p) && p.length >= 2, `desk=${desk} slot ${slot} 无走线`)
      assert.deepEqual(htlUnseatPath(slot), p)
      assert.ok(Math.hypot(p[0][0] - seats[slot].x, p[0][1] - seats[slot].z) < 1e-6, `desk=${desk} slot ${slot} 首点偏离眼位`)
      assert.equal(p[0][2], HTL_DECK)
      const last = p[p.length - 1]
      assert.equal(last[2], 0)
      assert.equal(last[0], HTL_UNSEAT_EXIT[0])
      assert.equal(last[1], HTL_UNSEAT_EXIT[1])
      for (let i = 0; i < p.length; i++) {
        const h = p[i].length > 2 ? p[i][2] : 0
        assert.ok(Number.isFinite(h) && h >= 0)
        if (i > 0) assert.ok(Math.hypot(p[i][0] - p[i - 1][0], p[i][1] - p[i - 1][1]) >= 1e-3)
      }
      // 不穿站台栏：半径 ∈ [4.65, 5.15] 的采样点只许落在左前出站口 −π/4 ± 0.3
      let sawEdge = false
      for (const [x, z] of samplePath(p, 0.05)) {
        if (Math.hypot(x - p[0][0], z - p[0][1]) <= 0.7) continue
        loc.set(x, 0, z).applyMatrix4(INV_REST)
        const r = Math.hypot(loc.x, loc.z)
        if (r >= 4.65 && r <= 5.15) {
          sawEdge = true
          const dAng = Math.atan2(Math.sin(Math.atan2(loc.x, loc.z) + Math.PI / 4), Math.cos(Math.atan2(loc.x, loc.z) + Math.PI / 4))
          assert.ok(Math.abs(dAng) <= 0.3, `desk=${desk} slot ${slot} 穿栏方位偏角 ${dAng.toFixed(3)}`)
        }
      }
      assert.ok(sawEdge, `desk=${desk} slot ${slot} 未过站台沿`)
    }
  }
})

test('unseatPath(slot, t)：按宿主时钟现算，不靠渲染侧陈旧读座', () => {
  const v = new THREE.Vector3()
  const f = new THREE.Vector3()
  const slot = 0
  const t0 = 0
  const t1 = 15
  const lift = (t, m) => m.makeTranslation(t === t0 ? 0 : 5, t === t0 ? 0 : 20, 0)

  const fn = htlSeat(REST, lift, true, flow.load)
  assert.ok(fn(t0, v, f, { stage: 'landed', rideT: 9, slot }))
  const ref = htlUnseatPath(slot)
  assert.ok(ref)
  assert.deepEqual(htlUnseatPath(slot, t0), ref)

  assert.ok(fn(t1, v, f, { stage: 'ride', rideT: 15, slot }))
  assert.notDeepEqual(htlUnseatPath(slot), ref)
  assert.deepEqual(htlUnseatPath(slot, t0), ref)

  // 工厂重建后不调 SeatFn（lastT = NaN）
  htlSeat(REST, lift, true, flow.load)
  assert.equal(htlUnseatPath(slot), null)
  assert.deepEqual(htlUnseatPath(slot, t0), ref)
})
