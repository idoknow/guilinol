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

function assertPathNear(actual, expected, eps, label) {
  assert.ok(Array.isArray(actual) && Array.isArray(expected), `${label} 折线类型异常`)
  assert.equal(actual.length, expected.length, `${label} 点数不一致: ${actual.length} vs ${expected.length}`)
  for (let i = 0; i < expected.length; i++) {
    const a = actual[i]
    const b = expected[i]
    const ha = a.length > 2 ? a[2] : 0
    const hb = b.length > 2 ? b[2] : 0
    assert.ok(
      Math.abs(a[0] - b[0]) <= eps && Math.abs(a[1] - b[1]) <= eps && Math.abs(ha - hb) <= eps,
      `${label} 点 ${i} 偏差超限: [${a[0]}, ${a[1]}, ${ha}] vs [${b[0]}, ${b[1]}, ${hb}]`,
    )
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

test('越界、非整数与非有限座位号：非有限返回 null，有限越界按 24 座取整回绕一致', () => {
  bindJourney(SITE, TRACK)
  const total = JOURNEY_CARS * CART_SEATS

  for (const slot of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
    assert.equal(journeyUnseatPath(slot, 1), null, `slot=${slot} 应返回 null`)
  }

  for (const slot of [-1, total, 1e9, 2.5]) {
    const path = journeyUnseatPath(slot, 1)
    assert.ok(path !== null, `slot=${slot} 不应返回 null`)
    assertBoundedPathOrNull(path, `slot=${slot}`)
    const wrapped = ((Math.floor(slot) % total) + total) % total
    const expected = journeyUnseatPath(wrapped, 1)
    assert.ok(expected !== null, `wrapped=${wrapped} 不应返回 null`)
    assertPathNear(path, expected, 1e-6, `slot=${slot} 与回绕座 ${wrapped}`)
  }
})

test('多周期同相位停稳时刻全座走线确定、跨周期一致、全点有限有界且落至出口起点', () => {
  const tr = bindJourney(SITE, TRACK)
  const total = JOURNEY_CARS * CART_SEATS
  const tStop = 1
  const times = [tStop, tStop + JOURNEY_CYCLE.cycle, tStop + JOURNEY_CYCLE.cycle * 2]

  // 说明：west.journey 按单趟发车表 run 运转（非宿主时钟周期自动循环），发车前（t <= start + dep）与
  // 回站后（t >= start + end，end = RIDE_S - 1.2 = 38.8 < JOURNEY_CYCLE.cycle = 60）均停在 PARK_S；
  // 先在 tStop + 20 触发一趟真实运转（确认期间确在移动而非静置常值），再比对跨 JOURNEY_CYCLE.cycle 回站停稳时刻与基准 tStop 逐点一致。
  const seat = new THREE.Vector3()
  const fwd = new THREE.Vector3()
  assert.equal(tr.seat(tStop + 20, seat, fwd, { stage: 'ride', rideT: 20, slot: 0 }), true)
  assert.equal(tr.moving(tStop), false, '发车前基准时刻应停站')
  assert.equal(tr.moving(tStop + 20), true, '发车后行程中应处于运转')

  const basePaths = new Map()
  for (const t of times) {
    assert.equal(tr.moving(t), false, `t=${t} 应处于停站状态`)
    for (let slot = 0; slot < total; slot++) {
      const p1 = journeyUnseatPath(slot, t)
      const p2 = journeyUnseatPath(slot, t)
      assert.ok(p1 !== null, `t=${t} slot=${slot} 不应返回 null`)
      assertBoundedPathOrNull(p1, `t=${t} slot=${slot}`)
      assert.deepEqual(p2, p1, `t=${t} slot=${slot} 两次结果不一致`)
      if (t === tStop) basePaths.set(slot, p1)
      else assertPathNear(p1, basePaths.get(slot), 1e-6, `t=${t} slot=${slot} 与基准 t=${tStop}`)
      const last = p1[p1.length - 1]
      assert.ok(
        Math.hypot(last[0] - JOURNEY_UNSEAT_EXIT[0], last[1] - JOURNEY_UNSEAT_EXIT[1]) <= 1e-3,
        `t=${t} slot=${slot} 末点偏离 JOURNEY_UNSEAT_EXIT`,
      )
    }
  }
})
