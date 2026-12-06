// 梦幻旅程（west.journey）V2 离座走线 unseatPath 验收单测（24 座全检 + 馆墙 / 出口门洞几何断言）。
import assert from 'node:assert/strict'
import test from 'node:test'
import * as THREE from 'three'
import { checkUnseat, samplePath } from '../../play/unseat-check.mjs'
import { bindJourney, CART_SEATS, JOURNEY_CARS, JOURNEY_UNSEAT_EXIT, journeyUnseatPath } from './seat.ts'
import { JOURNEY_CYCLE } from '../../life/ride-phase.ts'

const Y = 0.3
const arc = (cx, cz, r, a0, a1, n) => Array.from({ length: n + 1 }, (_, i) => {
  const a = a0 + ((a1 - a0) * i) / n
  return [cx + Math.sin(a) * r, Y, cz + Math.cos(a) * r]
})
const raw = [[9.0, Y, 2.4], ...arc(-10, 1.2, 1.2, 0, -Math.PI, 6), ...arc(8.2, -1.2, 1.2, 0, Math.PI, 6), ...arc(-10, -3.5, 1.1, 0, -Math.PI, 6), ...arc(10.4, -3.8, 0.8, Math.PI, Math.PI / 2, 3), ...arc(10.4, 1.6, 0.8, Math.PI / 2, 0, 3)]
const TRACK = raw.filter((q, i) => i === 0 || Math.hypot(q[0] - raw[i - 1][0], q[2] - raw[i - 1][2]) > 1e-3)
const SITE = new THREE.Matrix4().makeRotationY(Math.PI / 2).setPosition(234.6, 0, -15.6)

test('未绑定时 journeyUnseatPath 返回 null', () => {
  assert.equal(journeyUnseatPath(0), null)
})

test('绑定后尚未调用 SeatFn 时 journeyUnseatPath 返回 null', () => {
  bindJourney(SITE, TRACK)
  assert.equal(journeyUnseatPath(0), null)
})

test('24 座停站离座走线全检：不穿立面与侧墙、必经出口门内、过 checkUnseat', { timeout: 180000 }, async () => {
  const tr = bindJourney(SITE, TRACK)
  const tStop = 1
  const n = JOURNEY_CARS * CART_SEATS
  const slots = Array.from({ length: n }, (_, i) => i)
  const seat = new THREE.Vector3()
  const fwd = new THREE.Vector3()
  const poses = slots.map(slot => {
    assert.equal(tr.seat(tStop, seat, fwd, { stage: 'landed', rideT: 9, slot }), true)
    return { x: seat.x, y: seat.y, z: seat.z, yaw: Math.atan2(fwd.x, fwd.z) }
  })
  const doorIn = new THREE.Vector3(-8.2, 0, 3.22).applyMatrix4(SITE)
  for (const slot of slots) {
    const path = journeyUnseatPath(slot)
    assert.ok(Array.isArray(path) && path.length >= 5, `slot ${slot} 点数不足`)
    assert.deepEqual(journeyUnseatPath(slot), path, `slot ${slot} 两次调用不等`)
    assert.ok(Math.hypot(path[0][0] - poses[slot].x, path[0][1] - poses[slot].z) < 1e-6, `slot ${slot} 首点未贴眼位`)
    for (let i = 0; i < path.length; i++) {
      const h = path[i].length > 2 ? path[i][2] : 0
      assert.ok(Number.isFinite(h) && h >= 0, `slot ${slot} 非法高度 ${h}`)
      if (i === 0) assert.ok(Math.abs(h - 0.3) < 1e-6, `slot ${slot} 首点 h ≠ 0.3`)
      else assert.equal(h, 0, `slot ${slot} 点 ${i} h ≠ 0`)
    }
    assert.ok(path.some(p => Math.hypot(p[0] - doorIn.x, p[1] - doorIn.z) < 1e-6), `slot ${slot} 缺少出口门内点`)
    const last = path[path.length - 1]
    assert.ok(Math.hypot(last[0] - JOURNEY_UNSEAT_EXIT[0], last[1] - JOURNEY_UNSEAT_EXIT[1]) < 1e-6, `slot ${slot} 末点 ≠ E0`)
    const p0 = path[0]
    for (const [x, z] of samplePath(path, 0.05)) {
      if (Math.hypot(x - p0[0], z - p0[1]) <= 0.7) continue
      const lx = -(z + 15.6)
      const lz = x - 234.6
      if (lz > 3.4 && lz < 4.0) {
        assert.ok(lx >= -9.1 && lx <= -7.3, `slot ${slot} 穿立面 local (${lx.toFixed(2)}, ${lz.toFixed(2)})`)
      }
      if (lz <= 3.4) {
        assert.ok(lx >= -12.3 && lx <= 11.7, `slot ${slot} 穿馆侧墙 local (${lx.toFixed(2)}, ${lz.toFixed(2)})`)
      }
    }
  }
  await checkUnseat('west.journey', journeyUnseatPath, {
    slots,
    seatAt: slot => poses[slot],
  })
})

test('unseatPath(slot, t)：按宿主时钟现算，不靠渲染侧陈旧读座', () => {
  const seat = new THREE.Vector3()
  const fwd = new THREE.Vector3()
  const slot = 0
  const t0 = 1
  const t1 = 60

  const tr = bindJourney(SITE, TRACK)
  assert.equal(tr.seat(t0, seat, fwd, { stage: 'landed', rideT: 9, slot }), true)
  const ref = journeyUnseatPath(slot)
  assert.ok(ref)
  assert.deepEqual(journeyUnseatPath(slot, t0), ref)

  assert.equal(tr.seat(t1, seat, fwd, { stage: 'ride', rideT: 20, slot }), true)
  assert.equal(tr.moving(t1), true)
  assert.equal(tr.moving(t0), false)
  assert.notDeepEqual(journeyUnseatPath(slot), ref)
  assert.deepEqual(journeyUnseatPath(slot, t0), ref)

  // 工厂重建后重置模块级 seatT = NaN，不调 SeatFn
  bindJourney(SITE, TRACK)
  assert.equal(journeyUnseatPath(slot), null)
  assert.deepEqual(journeyUnseatPath(slot, t0), ref)
})

function assertBoundedPathOrNull(path, label) {
  if (path === null) return
  assert.ok(Array.isArray(path) && path.length > 0 && path.length <= 32, `${label} 点数异常: ${path?.length}`)
  for (let i = 0; i < path.length; i++) {
    const p = path[i]
    assert.ok(Array.isArray(p) && p.length >= 2, `${label} 点 ${i} 格式异常`)
    const h = p.length > 2 ? p[2] : 0
    assert.ok(Number.isFinite(p[0]) && Number.isFinite(p[1]), `${label} 点 ${i} 坐标非有限`)
    assert.ok(Number.isFinite(h) && h >= 0, `${label} 点 ${i} 高度异常: ${h}`)
  }
}

test('退化时刻：非有限 t 返回 null，零与超大有限 t 有界快速返回', () => {
  const seat = new THREE.Vector3()
  const fwd = new THREE.Vector3()
  const tr = bindJourney(SITE, TRACK)
  assert.equal(tr.seat(1, seat, fwd, { stage: 'landed', rideT: 9, slot: 0 }), true)

  for (const t of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
    assert.equal(journeyUnseatPath(0, t), null, `t=${t} 应返回 null`)
  }
  for (const t of [0, 1e9]) {
    const t0 = performance.now()
    const path = journeyUnseatPath(0, t)
    const dt = performance.now() - t0
    assert.ok(dt < 50, `t=${t} 单次调用耗时过长: ${dt.toFixed(2)} ms`)
    assertBoundedPathOrNull(path, `t=${t}`)
  }
})

test('越界与非整数座位号不抛异常且返回 null 或有限折线', () => {
  bindJourney(SITE, TRACK)
  const total = JOURNEY_CARS * CART_SEATS
  for (const slot of [-1, total, 1e9, 2.5]) {
    const path = journeyUnseatPath(slot, 1)
    assertBoundedPathOrNull(path, `slot=${slot}`)
  }
})

test('多周期同相位停稳时刻全座走线确定、有界且落至出口起点', () => {
  bindJourney(SITE, TRACK)
  const total = JOURNEY_CARS * CART_SEATS
  const tStop = 1
  const times = [tStop, tStop + JOURNEY_CYCLE.cycle, tStop + JOURNEY_CYCLE.cycle * 2]
  for (const t of times) {
    for (let slot = 0; slot < total; slot++) {
      const p1 = journeyUnseatPath(slot, t)
      const p2 = journeyUnseatPath(slot, t)
      assert.ok(Array.isArray(p1) && p1.length > 0 && p1.length <= 32, `t=${t} slot=${slot} 点数异常`)
      assert.deepEqual(p2, p1, `t=${t} slot=${slot} 两次结果不一致`)
      const h0 = p1[0].length > 2 ? p1[0][2] : 0
      assert.ok(
        Number.isFinite(p1[0][0]) && Number.isFinite(p1[0][1]) && Number.isFinite(h0),
        `t=${t} slot=${slot} 首点非有限`,
      )
      const last = p1[p1.length - 1]
      assert.ok(
        Math.hypot(last[0] - JOURNEY_UNSEAT_EXIT[0], last[1] - JOURNEY_UNSEAT_EXIT[1]) <= 1e-3,
        `t=${t} slot=${slot} 末点偏离 JOURNEY_UNSEAT_EXIT`,
      )
    }
  }
})
