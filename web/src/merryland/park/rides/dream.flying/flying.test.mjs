// 高空飞翔分座（rides/dream.flying/seat.ts）与陈设布局 / 彩蛋（index.ts 纯函数）。
import assert from 'node:assert/strict'
import test from 'node:test'
import * as THREE from 'three'
import { flyingAngle, flyingLift, flyingTilt } from '../../life/ride-phase.ts'
import { FLY_AISLE_R, FLY_CH, FLY_DECK, FLY_N, flySeatFor, flySeatLocal, flyingSeat } from './seat.ts'
import flow from './flow.ts'

// rides.ts flyingTower 的 swingM 镜像（HUB0 7.75、TRAV 60.25、PIV 5.9）
const HUB0 = 7.75
const TRAV = 60.25
const PIV = 5.9
const swingM = (t, i, out, tmp) => {
  out.makeRotationY(flyingAngle(t) + ((i / FLY_N) * Math.PI * 2 - Math.PI / 2)).setPosition(0, HUB0 + flyingLift(t) * TRAV, 0)
  out.multiply(tmp.makeTranslation(PIV, 0, 0)).multiply(tmp.makeRotationZ(flyingTilt(t)))
}
const TOWER = [115.4, -45]
const place = new THREE.Matrix4().makeRotationY(-1.2).setPosition(TOWER[0], 0, TOWER[1])

test('座表：前 16 人各占一只飞椅的外侧空座（就近起左右交替），第 17 人起坐内侧', () => {
  const outer = Array.from({ length: 16 }, (_, s) => flySeatFor(5, s))
  assert.deepEqual(outer[0], { i: 5, side: 1 })
  assert.deepEqual(outer[1], { i: 6, side: 1 })
  assert.deepEqual(outer[2], { i: 4, side: 1 })
  assert.equal(new Set(outer.map(r => r.i)).size, 16)
  for (const r of outer) assert.equal(r.side, 1)
  assert.deepEqual(flySeatFor(5, 16), { i: 5, side: -1 })
  assert.equal(flySeatLocal({ i: 0, side: 1 }).eye[0] > 0, true)
  assert.ok(Math.abs(flySeatLocal({ i: 0, side: 1 }).eye[1] + FLY_CH - 0.84) < 1e-9)
})

test('上座走位：从上座点站姿出发，绕环形走道走到座位，逐帧连续；乘坐时眼位跟着转盘升降与外摆', () => {
  const fn = flyingSeat(place, swingM, flow.load)
  const seat = new THREE.Vector3()
  const fwd = new THREE.Vector3()
  // 上客窗：c = 0..8 s 停在底（t = 12 + 48n）
  const t0 = 12 + 48 * 3 + 0.5
  for (const slot of [0, 1, 7, 15]) {
    const prev = new THREE.Vector3()
    let first = true
    let maxStep = 0
    let minR = Infinity
    for (let t = t0; t < t0 + 6; t += 1 / 60) {
      assert.ok(fn(t, seat, fwd, { stage: 'seating', rideT: 0, slot }))
      if (first) {
        assert.ok(Math.hypot(seat.x - flow.load[0], seat.z - flow.load[1]) < 0.05, `slot ${slot} 起点不在上座点`)
        assert.ok(Math.abs(seat.y - (FLY_DECK + 1.6)) < 0.05)
        first = false
      } else maxStep = Math.max(maxStep, seat.distanceTo(prev))
      minR = Math.min(minR, Math.hypot(seat.x - TOWER[0], seat.z - TOWER[1]))
      prev.copy(seat)
    }
    assert.ok(maxStep < 0.12, `slot ${slot} 一帧走了 ${maxStep.toFixed(3)} m`)
    assert.ok(minR > FLY_AISLE_R - 0.3, `slot ${slot} 穿进底座鼓 r=${minR.toFixed(2)}`)
    // 走完 = 贴座（座面上 0.78 m 左右）
    const r = Math.hypot(seat.x - TOWER[0], seat.z - TOWER[1])
    assert.ok(r > 5.9 && r < 6.6, `slot ${slot} 外侧座半径 ${r.toFixed(2)}`)
    assert.ok(seat.y > 1.5 && seat.y < 1.9)
  }
  // 乘坐：塔顶段眼位随 lift 升高、外摆半径变大，相邻帧位移平滑
  const tTop = 12 + 48 * 3 + 32
  fn(tTop, seat, fwd, { stage: 'ride', rideT: 20, slot: 0 })
  assert.ok(seat.y > 40, `塔顶段眼高 ${seat.y.toFixed(1)}`)
  assert.ok(Math.hypot(seat.x - TOWER[0], seat.z - TOWER[1]) > 9.5)
  const a = seat.clone()
  fn(tTop + 1 / 60, seat, fwd, { stage: 'ride', rideT: 20, slot: 0 })
  assert.ok(seat.distanceTo(a) < 0.3)
})
