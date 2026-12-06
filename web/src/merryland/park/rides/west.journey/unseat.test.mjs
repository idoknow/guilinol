// 梦幻旅程（west.journey）V2 离座走线 unseatPath 验收单测（24 座全检 + 馆墙 / 出口门洞几何断言）。
import assert from 'node:assert/strict'
import test from 'node:test'
import * as THREE from 'three'
import { checkUnseat, samplePath } from '../../play/unseat-check.mjs'
import { bindJourney, CART_SEATS, JOURNEY_CARS, JOURNEY_UNSEAT_EXIT, journeyUnseatPath } from './seat.ts'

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
