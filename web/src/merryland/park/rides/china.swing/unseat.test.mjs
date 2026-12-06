// 疯狂秋千（china.swing）V2 离座走线 unseatPath 验收单测（双档 × 双停角全座）。
import assert from 'node:assert/strict'
import test from 'node:test'
import * as THREE from 'three'
import { SWING_CYCLE } from '../../life/ride-phase.ts'
import { checkUnseat, samplePath } from '../../play/unseat-check.mjs'
import flow from './flow.ts'
import { swingLayout } from './kin.ts'
import { SWING_C } from './layout.ts'
import { SWING_AISLE_R, SWING_UNSEAT_EXIT, swingSeat, swingUnseatPath } from './seat.ts'

const DESK = swingLayout(true)
const MOB = swingLayout(false)
const ORIGIN = { x: SWING_C[0], y: 0, z: SWING_C[1] }
const bearing = (x, z) => Math.atan2(x - ORIGIN.x, z - ORIGIN.z)
const wrapPi = a => Math.atan2(Math.sin(a), Math.cos(a))
const aGate = bearing(flow.load[0], flow.load[1])
const aE = bearing(SWING_UNSEAT_EXIT[0], SWING_UNSEAT_EXIT[1])
// 停稳窗里两个不同停角（周期起点后 1 s，在上客段内）：跟 spec 周期走，改周期不用改这里
const STOPS = [SWING_CYCLE * 2 + 1, SWING_CYCLE * 3 + 1]

test('未绑定时 swingUnseatPath 返回 null', () => {
  assert.equal(swingUnseatPath(0), null)
})

test('绑定后尚未调用 SeatFn 时 swingUnseatPath 返回 null', () => {
  swingSeat({ origin: ORIGIN, lay: DESK, load: flow.load, aGate, aIn: aGate, fr: 10.1, pr: 7.9, plat: 0.6 })
  assert.equal(swingUnseatPath(0), null)
})

async function verifyTier(lay) {
  const n = lay.nOut + lay.nIn
  const slots = Array.from({ length: n }, (_, i) => i)
  const seat = new THREE.Vector3()
  const fwd = new THREE.Vector3()
  for (const tStop of STOPS) {
    const fn = swingSeat({ origin: ORIGIN, lay, load: flow.load, aGate, aIn: aGate, fr: 10.1, pr: 7.9, plat: 0.6 })
    const poses = slots.map(slot => {
      assert.equal(fn(tStop, seat, fwd, { stage: 'landed', rideT: 9, slot }), true)
      return { x: seat.x, y: seat.y, z: seat.z, yaw: Math.atan2(fwd.x, fwd.z) }
    })
    for (const slot of slots) {
      const path = swingUnseatPath(slot)
      assert.ok(Array.isArray(path) && path.length >= 6, `slot ${slot} 点数不足`)
      assert.deepEqual(swingUnseatPath(slot), path, `slot ${slot} 两次调用不等`)
      assert.ok(Math.hypot(path[0][0] - poses[slot].x, path[0][1] - poses[slot].z) < 1e-6, `slot ${slot} 首点未贴眼位`)
      for (const p of path) {
        const h = p.length > 2 ? p[2] : 0
        assert.ok(Number.isFinite(h) && h >= 0, `slot ${slot} 非法高度 ${h}`)
      }
      assert.ok(Math.abs(path[0][2] - 0.6) < 1e-6, `slot ${slot} 首点 h ≠ 0.6`)
      assert.equal(path[path.length - 1][2] ?? 0, 0, `slot ${slot} 末点 h ≠ 0`)
      const aisle = path.slice(2, -3)
      assert.ok(aisle.length >= 1, `slot ${slot} 缺外环走道点`)
      for (const p of aisle) {
        const r = Math.hypot(p[0] - ORIGIN.x, p[1] - ORIGIN.z)
        assert.ok(Math.abs(r - SWING_AISLE_R) <= 0.01, `slot ${slot} 走道半径 ${r.toFixed(4)}`)
      }
      for (const [x, z] of samplePath(path, 0.05)) {
        if (Math.hypot(x - ORIGIN.x, z - ORIGIN.z) > 7.9) {
          const da = Math.abs(wrapPi(bearing(x, z) - aE))
          assert.ok(da < 0.12, `slot ${slot} 出站台方位偏差 ${da.toFixed(4)}`)
        }
      }
    }
    await checkUnseat('china.swing', swingUnseatPath, {
      slots,
      seatAt: slot => poses[slot],
      decks: [{ kind: 'circle', x: SWING_C[0], z: SWING_C[1], r: 7.9 }],
    })
  }
}

test('桌面档 48 座双停角离座走线全检', { timeout: 180000 }, async () => {
  await verifyTier(DESK)
})

test('移动档 16 座双停角离座走线全检', { timeout: 180000 }, async () => {
  await verifyTier(MOB)
})

test('unseatPath(slot, t)：按宿主时钟现算，不靠渲染侧陈旧读座', () => {
  const seat = new THREE.Vector3()
  const fwd = new THREE.Vector3()
  const slot = 0
  const t0 = STOPS[0]
  const t1 = t0 + SWING_CYCLE * 0.5
  const opts = { origin: ORIGIN, lay: DESK, load: flow.load, aGate, aIn: aGate, fr: 10.1, pr: 7.9, plat: 0.6 }

  const fn = swingSeat(opts)
  assert.equal(fn(t0, seat, fwd, { stage: 'landed', rideT: 9, slot }), true)
  const ref = swingUnseatPath(slot)
  assert.ok(ref)
  assert.deepEqual(swingUnseatPath(slot, t0), ref)

  // 另一座在运转中途读座（写脏共享 lastT，不触发被测 slot 的 fresh 重分座）
  assert.equal(fn(t1, seat, fwd, { stage: 'ride', rideT: 15, slot: slot + 1 }), true)
  assert.notDeepEqual(swingUnseatPath(slot), ref)
  assert.deepEqual(swingUnseatPath(slot, t0), ref)

  // 工厂重建后不调 SeatFn（lastT = NaN）
  swingSeat(opts)
  assert.equal(swingUnseatPath(slot), null)
  assert.deepEqual(swingUnseatPath(slot, t0), ref)
})
