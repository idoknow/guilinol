// 海盗船 ·「敢松手」纯逻辑（gameplay.ts）+ seat.ts 走位 / 环绕 / 眼位 / 骑手姿态单测（12-10 重做）。
import assert from 'node:assert/strict'
import test from 'node:test'
import * as THREE from 'three'
import {PIRATE_CYCLE, pirateAngle, rideHeightK, rideMoving} from '../../life/ride-phase.ts'
import flow from './flow.ts'
import {
  SHIP_ROW_FLOOR,
  SHIP_UNSEAT_EXIT,
  shipNpcWalk,
  shipOrbitYaw,
  shipSeat,
  shipSeatFor,
  shipSeatList,
  shipSeatLocal,
  shipSeatPose,
  shipStopLeft,
  shipUnseatPath,
} from './seat.ts'
import {APEX_MIN, GRADES, HOLD_S, bigApexCount, bigApexTimes, createDare, floatAt, gradeOf} from './gameplay.ts'

const DT = 1 / 60
const C = PIRATE_CYCLE.cycle

/** 跑一整轮：hands(t) 决定每帧举不举手；返回全部顶点事件。 */
function rideOnce(hands) {
  const d = createDare()
  const evs = []
  for (let i = 0; i <= Math.ceil(C / DT); i++) {
    const t = i * DT
    const e = d.step(DT, pirateAngle(t), hands(t))
    if (e) evs.push({...e, t})
  }
  return {d, evs}
}

test('包络：满幅 22 s、锁杠 / 停站边界 2 / 39 s 不变；大顶点 7 个，摆幅 70°', () => {
  assert.equal(C, 45)
  assert.equal(pirateAngle(1), 0)
  assert.equal(pirateAngle(40), 0)
  const ts = bigApexTimes()
  assert.equal(ts.length, 7)
  assert.equal(bigApexCount(), 7)
  for (const t of ts) assert.ok(t > 9 && t < 34, `大顶点 ${t} 落在满幅段`)
  const peak = Math.max(...ts.map(t => Math.abs(pirateAngle(t))))
  assert.ok(Math.abs(peak - PIRATE_CYCLE.amp) < 0.02, '满幅顶到 70°')
  // 「运转中」判定窗沿用改包络前的时刻（排队金样不漂）
  assert.equal(rideMoving('pirateShip', 1.5), false)
  assert.equal(rideMoving('pirateShip', 20), true)
  assert.equal(rideMoving('pirateShip', 41), false)
})

test('全程举手 = 7/7 好胆；全程扶杠 = 0/7 坐稳；只在一侧举 = 过顶', () => {
  const all = rideOnce(() => true)
  assert.equal(all.evs.length, 7)
  assert.ok(all.evs.every(e => e.dared))
  assert.equal(all.d.summary(7).grade, 'brave')
  assert.equal(all.d.summary(7).best, 7)
  assert.ok(all.d.summary(7).peakDeg >= 69)
  const none = rideOnce(() => false)
  assert.equal(none.evs.length, 7)
  assert.equal(none.d.dared, 0)
  assert.equal(none.d.summary(7).grade, 'held')
  // 只在船荡向 + 侧时举手（4 次）
  const half = rideOnce(t => pirateAngle(t) > 0)
  assert.equal(half.d.dared, half.evs.filter(e => e.side > 0).length)
  assert.equal(half.d.summary(7).grade, 'half')
  assert.equal(GRADES.brave.tickets, 2)
  assert.equal(GRADES.half.tickets, 1)
  assert.equal(GRADES.held.tickets, 0)
})

test('临门一抖不算：顶点前不足 HOLD_S 才举手 → 不计；连续数在断手时归零', () => {
  const ts = bigApexTimes()
  const late = rideOnce(t => ts.some(a => t > a - HOLD_S * 0.5 && t <= a + 0.05))
  assert.equal(late.d.dared, 0)
  const early = rideOnce(t => ts.some(a => t > a - HOLD_S * 2 && t <= a + 0.05))
  assert.equal(early.d.dared, 7)
  const skip = rideOnce(t => !(t > ts[2] - 1 && t < ts[2] + 0.5))
  assert.equal(skip.d.dared, 6)
  assert.equal(skip.evs[2].streak, 0)
  assert.equal(skip.d.summary(7).best, 4)
})

test('非法输入：NaN 角 / 负 dt 不出事件不抛；reset 清零', () => {
  const d = createDare()
  assert.equal(d.step(NaN, NaN, true), null)
  assert.equal(d.step(-1, 0.3, true), null)
  d.step(DT, 1.2, true)
  d.reset()
  assert.equal(d.apexes, 0)
  assert.equal(d.upFor, 0)
  assert.equal(gradeOf(0, 0), 'held', '0 顶点（没开起来）不发券')
})

test('失重度：顶点慢速满幅接近 1，过低点为 0，任何输入都在 0..1', () => {
  assert.equal(floatAt(0, 1.1), 0)
  assert.ok(floatAt(PIRATE_CYCLE.amp, 0) > 0.99)
  assert.ok(floatAt(APEX_MIN, 0.4) > 0 && floatAt(APEX_MIN, 0.4) < 0.5)
  for (const [a, v] of [
    [NaN, 0],
    [9, -9],
    [-1.2, 0.01],
  ]) {
    const f = floatAt(a, v)
    assert.ok(!(f < 0) && !(f > 1), `${a},${v} → ${f}`)
  }
})

// ── seat：shipNpcWalk / shipOrbitYaw ─────────────────────────────────────

function registerBound() {
  const K = rideHeightK('pirateShip')
  const PIVY = 17 * K
  const KEEL = -(PIVY - 1.0)
  const rest = new THREE.Matrix4().makeTranslation(82, 1.2 + PIVY, -28)
  const rz = new THREE.Matrix4()
  const shipPose = (t, out) => {
    out.copy(rest).multiply(rz.makeRotationZ(pirateAngle(t)))
  }
  const plat = rest.clone().multiply(new THREE.Matrix4().makeTranslation(0, -17 * K, 0))
  return {fn: shipSeat(shipPose, plat, KEEL, true, flow.load ?? null), plat, inv: plat.clone().invert()}
}

test('seat 新增：工厂未登记前 npcWalk / orbitYaw 返回 null', () => {
  assert.equal(shipNpcWalk.board(0, 175), null)
  assert.equal(shipNpcWalk.unseat(0, 175), null)
  assert.equal(shipOrbitYaw(0, 175), null)
})

test('seat shipNpcWalk：同窗同引用缓存、首末点契合 load / 座位 / 出口、台阶高程正确', () => {
  const {fn, inv} = registerBound()
  const tStop = PIRATE_CYCLE.cycle * 3 + 40
  const seat = new THREE.Vector3()
  const fwd = new THREE.Vector3()
  const list = shipSeatList()
  const pt = new THREE.Vector3()

  assert.equal(shipNpcWalk.left(tStop), shipStopLeft(tStop))
  assert.ok(shipNpcWalk.left(tStop) > 0)
  assert.equal(shipNpcWalk.left(PIRATE_CYCLE.cycle * 3 + 20), 0)

  for (const bad of [NaN, Infinity, -Infinity]) {
    assert.equal(shipNpcWalk.board(bad, tStop), null)
    assert.equal(shipNpcWalk.board(0, bad), null)
    assert.equal(shipNpcWalk.unseat(bad, tStop), null)
    assert.equal(shipNpcWalk.unseat(0, bad), null)
  }

  for (let slot = 0; slot < list.length; slot++) {
    assert.equal(fn(tStop, seat, fwd, {stage: 'landed', rideT: 9, slot}), true)
    const b1 = shipNpcWalk.board(slot, tStop)
    const b2 = shipNpcWalk.board(slot, tStop + 1)
    const b3 = shipNpcWalk.board(slot, tStop + 45)
    assert.ok(Array.isArray(b1) && b1.length >= 4 && b1.length <= 32, `slot ${slot} board 点数异常`)
    assert.strictEqual(b1, b2, `slot ${slot} 同窗 board 未缓存同一引用`)
    assert.notStrictEqual(b1, b3, `slot ${slot} 跨窗 board 应重建`)
    assert.deepEqual(b1, b3, `slot ${slot} 跨周期 board 几何应一致`)

    // 首点 = flow.load（h 0），末点 = 座位眼位水平坐标（h = 该排船底高）。
    assert.ok(Math.hypot(b1[0][0] - flow.load[0], b1[0][1] - flow.load[1]) < 1e-9)
    assert.equal(b1[0][2], 0)
    const lastB = b1[b1.length - 1]
    assert.ok(Math.hypot(lastB[0] - seat.x, lastB[1] - seat.z) < 1e-6, `slot ${slot} board 末点未契合座位`)
    const ref = shipSeatFor(list, slot)
    const hj = 1.0 + SHIP_ROW_FLOOR[ref.j]
    assert.ok(Math.abs(lastB[2] - hj) <= 0.02, `slot ${slot} board 末点高 ${lastB[2]} 偏离 ${hj}`)

    // 台阶与高台高程：西端南台阶顶 / 平台走道 2.9 m，台阶脚 0 m。
    let sawTop = false
    let sawWalk = false
    let sawFoot = false
    for (const p of b1) {
      assert.ok(Number.isFinite(p[0]) && Number.isFinite(p[1]) && Number.isFinite(p[2]) && p[2] >= 0)
      pt.set(p[0], 0, p[1]).applyMatrix4(inv)
      if (Math.hypot(pt.x - -4.3, pt.z - 5.95) < 0.05 && Math.abs(p[2] - 2.9) < 0.02) sawTop = true
      if (Math.abs(pt.z - 4.3) < 0.05 && Math.abs(p[2] - 2.9) < 0.02) sawWalk = true
      if (Math.hypot(pt.x - -9.6, pt.z - 5.95) < 0.05 && p[2] === 0) sawFoot = true
    }
    assert.ok(sawTop, `slot ${slot} board 缺台阶顶 2.9 m`)
    assert.ok(sawWalk, `slot ${slot} board 缺平台走道 2.9 m`)
    assert.ok(sawFoot, `slot ${slot} board 缺台阶脚 0 m`)

    // unseat 复用 shipUnseatPath：同窗同引用、末点出口。
    const u1 = shipNpcWalk.unseat(slot, tStop)
    const u2 = shipNpcWalk.unseat(slot, tStop + 1)
    assert.strictEqual(u1, u2, `slot ${slot} 同窗 unseat 未缓存同一引用`)
    assert.deepEqual(u1, shipUnseatPath(slot, tStop))
    const lastU = u1[u1.length - 1]
    assert.equal(lastU[2], 0)
    assert.ok(Math.hypot(lastU[0] - SHIP_UNSEAT_EXIT[0], lastU[1] - SHIP_UNSEAT_EXIT[1]) < 1e-6)
  }

  // 越界座位号回绕到同一缓存。
  assert.strictEqual(shipNpcWalk.board(list.length + 3, tStop), shipNpcWalk.board(3, tStop))
  assert.strictEqual(shipNpcWalk.unseat(-1, tStop), shipNpcWalk.unseat(list.length - 1, tStop))
})

test('seat shipOrbitYaw：有限弧度、南偏西 38° 基准 ±0.12 微摆、连续平滑', () => {
  registerBound()
  const base = (-38 * Math.PI) / 180
  for (const bad of [NaN, Infinity, -Infinity]) {
    assert.equal(shipOrbitYaw(0, bad), null)
    assert.equal(shipOrbitYaw(bad, 175), null)
  }
  const tStop = PIRATE_CYCLE.cycle * 3 + 40
  assert.ok(Math.abs(shipOrbitYaw(0, tStop) - base) < 1e-9, '停稳时应为基准角')
  let prev = shipOrbitYaw(0, 0)
  assert.ok(Number.isFinite(prev))
  for (let t = 0.05; t <= 90; t += 0.05) {
    const y = shipOrbitYaw(0, t)
    assert.ok(Number.isFinite(y), `t=${t} 非有限`)
    assert.ok(y >= base - 0.12 - 1e-9 && y <= base + 0.12 + 1e-9, `t=${t} 超出微摆范围`)
    assert.ok(Math.abs(y - prev) < 0.02, `t=${t} 跳变 ${Math.abs(y - prev)}`)
    prev = y
  }
})

test('seat shipSeatLocal：第一人称视线近水平（不俯视压腿杠 / 船舷占屏）', () => {
  const list = shipSeatList()
  for (const ref of list) {
    const s = shipSeatLocal(ref, -16)
    assert.ok(s.look[1] >= -0.1 && s.look[1] <= 0, '视线俯角过大')
    assert.ok(s.eye[1] > -16 + SHIP_ROW_FLOOR[ref.j] + 1.0, '眼位过低')
  }
})

test('seat shipSeatPose：登记后给出船身姿态矩阵与座位；骑手坐姿眼位随船转', () => {
  const K = rideHeightK('pirateShip')
  const PIVY = 17 * K
  const KEEL = -(PIVY - 1.0)
  const rest = new THREE.Matrix4().makeTranslation(82, 1.2 + PIVY, -28)
  const tmp = new THREE.Matrix4()
  const pose = (t, out) => out.copy(rest).multiply(tmp.makeRotationZ(pirateAngle(t)))
  const plat = rest.clone().multiply(new THREE.Matrix4().makeTranslation(0, -PIVY, 0))
  shipSeat(pose, plat, KEEL, true, flow.load ?? null)
  const M = new THREE.Matrix4()
  const ts = bigApexTimes()
  const a = shipSeatPose(0, ts[0], M)
  assert.ok(a)
  const ref = shipSeatFor(shipSeatList(), 0)
  assert.deepEqual(a.ref, ref)
  assert.equal(a.keel, KEEL)
  // 第 0 座在 +x 端：+ 侧大顶点时它在高处
  const lo = new THREE.Vector3(ref.sx * 4.7, KEEL + 2.5, 0).applyMatrix4(M)
  shipSeatPose(0, 1, M)
  const rest0 = new THREE.Vector3(ref.sx * 4.7, KEEL + 2.5, 0).applyMatrix4(M)
  assert.ok(
    Math.sign(pirateAngle(ts[0])) === ref.sx ? lo.y > rest0.y + 5 : lo.y < rest0.y - 5,
    '大顶点座位离停站高度差 > 5 m',
  )
  assert.equal(shipSeatPose(NaN, 1, M), null)
})
