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

function assertFinitePathOrNull(p, label) {
  if (p === null) return
  assert.ok(Array.isArray(p) && p.length >= 1 && p.length <= 32, `${label} 点数越界: ${p?.length}`)
  for (let i = 0; i < p.length; i++) {
    const pt = p[i]
    const h = pt.length > 2 ? pt[2] : 0
    assert.ok(Number.isFinite(pt[0]) && Number.isFinite(pt[1]) && Number.isFinite(h) && h >= 0, `${label} 点 ${i} 非有限或负高`)
  }
}

test('退化时刻：非有限时刻返回 null，0 与 1e9 有界返回且单次耗时 < 50 ms', () => {
  const v = new THREE.Vector3()
  const f = new THREE.Vector3()
  const fn = htlSeat(REST, LIFT_STOP, true, flow.load)
  assert.ok(fn(0, v, f, { stage: 'landed', rideT: 9, slot: 0 }))

  for (const t of [NaN, Infinity, -Infinity]) {
    assert.equal(htlUnseatPath(0, t), null, `t=${t} 应返回 null`)
  }
  for (const t of [0, 1e9]) {
    let p
    const t0 = performance.now()
    assert.doesNotThrow(() => {
      p = htlUnseatPath(0, t)
    }, `t=${t} 不应抛异常`)
    const dt = performance.now() - t0
    assert.ok(dt < 50, `t=${t} 单次耗时 ${dt.toFixed(2)} ms >= 50 ms`)
    assertFinitePathOrNull(p, `htl t=${t}`)
  }
})

test('越界座位号：-1、总数、1e9、2.5 不抛异常且返回 null 或有限折线', () => {
  const v = new THREE.Vector3()
  const f = new THREE.Vector3()
  const fn = htlSeat(REST, LIFT_STOP, true, flow.load)
  assert.ok(fn(0, v, f, { stage: 'landed', rideT: 9, slot: 0 }))

  for (const slot of [-1, SLOTS.length, 1e9, 2.5]) {
    let p
    assert.doesNotThrow(() => {
      p = htlUnseatPath(slot, 0)
    }, `slot=${slot} 不应抛异常`)
    assertFinitePathOrNull(p, `htl slot=${slot}`)
  }
})

test('多个停稳时刻全座确定：基准及后续两周期同相位两次调用逐点一致且有界', () => {
  const v = new THREE.Vector3()
  const f = new THREE.Vector3()
  // 现有用例以 tStop = 0 与常值停稳矩阵 LIFT_STOP 建模（无显式周期常量），按固定周期步长取后续 2 个同相位停稳时刻
  const HTL_PERIOD_S = 60
  const stops = [0, HTL_PERIOD_S, HTL_PERIOD_S * 2]

  for (const desk of [true, false]) {
    for (const tStop of stops) {
      const fn = htlSeat(REST, LIFT_STOP, desk, flow.load)
      for (const slot of SLOTS) {
        assert.ok(fn(tStop, v, f, { stage: 'landed', rideT: 9, slot }))
        const p1 = htlUnseatPath(slot, tStop)
        const p2 = htlUnseatPath(slot, tStop)
        assert.ok(Array.isArray(p1) && p1.length >= 1 && p1.length <= 32, `desk=${desk} t=${tStop} slot=${slot} 点数越界`)
        assert.deepEqual(p2, p1, `desk=${desk} t=${tStop} slot=${slot} 非确定`)
        assert.ok(Number.isFinite(p1[0][0]) && Number.isFinite(p1[0][1]), `desk=${desk} t=${tStop} slot=${slot} 首点非有限`)
        const last = p1[p1.length - 1]
        assert.ok(
          Math.hypot(last[0] - HTL_UNSEAT_EXIT[0], last[1] - HTL_UNSEAT_EXIT[1]) <= 1e-3,
          `desk=${desk} t=${tStop} slot=${slot} 末点偏离 HTL_UNSEAT_EXIT`,
        )
      }
    }
  }
})
