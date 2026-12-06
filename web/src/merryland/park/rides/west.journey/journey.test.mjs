// 梦幻旅程编组 / 分座 / 进馆走位 / 陈设布局单测。
import assert from 'node:assert/strict'
import test from 'node:test'
import * as THREE from 'three'
import { bindJourney, CART_GAP, JOURNEY_CARS, CART_SEATS, PARK_S, RIDE_S, seatOf } from './seat.ts'
import { journeyOrbitYaw } from './cam.ts'
// index.ts 依赖浏览器模块（kit.ts），馆内壳判定照抄 index.ts inHall
const inHall = (x, z) => Math.abs(-(z + 15.6) + 0.3) < 12.3 && Math.abs(x - 234.6 + 1) < 4.6

// journeyTrack() 同式（片区 rides.ts 依赖浏览器模块，单测里照抄点列）
const Y = 0.3
const arc = (cx, cz, r, a0, a1, n) => Array.from({ length: n + 1 }, (_, i) => {
  const a = a0 + ((a1 - a0) * i) / n
  return [cx + Math.sin(a) * r, Y, cz + Math.cos(a) * r]
})
const raw = [[9.0, Y, 2.4], ...arc(-10, 1.2, 1.2, 0, -Math.PI, 6), ...arc(8.2, -1.2, 1.2, 0, Math.PI, 6), ...arc(-10, -3.5, 1.1, 0, -Math.PI, 6), ...arc(10.4, -3.8, 0.8, Math.PI, Math.PI / 2, 3), ...arc(10.4, 1.6, 0.8, Math.PI / 2, 0, 3)]
const TRACK = raw.filter((q, i) => i === 0 || Math.hypot(q[0] - raw[i - 1][0], q[2] - raw[i - 1][2]) > 1e-3)
// 片区 place(rot π/2)：局部 x → 世界 −z，局部 z → 世界 +x
const SITE = new THREE.Matrix4().makeRotationY(Math.PI / 2).setPosition(234.6, 0, -15.6)

test('24 座 = capacity，slot 依次分到 6 节 × 4 座', () => {
  assert.equal(JOURNEY_CARS * CART_SEATS, 24)
  const seen = new Set()
  for (let s = 0; s < 24; s++) {
    const { car, k } = seatOf(s)
    seen.add(`${car}:${k}`)
  }
  assert.equal(seen.size, 24)
  assert.deepEqual(seatOf(0), { car: 0, k: 0 })
})

test('journeyOrbitYaw：未 bindJourney 时返回 null', () => {
  assert.equal(journeyOrbitYaw(0, 0), null)
})

test('停站：整列在 A 道（馆内），头车贴出口门；车距不相撞', () => {
  const tr = bindJourney(SITE, TRACK)
  const m = new THREE.Matrix4()
  const p = new THREE.Vector3()
  let prev = null
  for (let i = 0; i < JOURNEY_CARS; i++) {
    tr.carLocal(i, 0, m)
    p.setFromMatrixPosition(m)
    assert.ok(Math.abs(p.z - 2.4) < 1e-6, `car ${i} on lane A`)
    if (prev) assert.ok(Math.abs(prev.x - p.x - -CART_GAP) < 1e-6 || Math.abs(p.x - prev.x - CART_GAP) < 1e-6)
    prev = p.clone()
    const w = p.clone().applyMatrix4(SITE)
    assert.ok(inHall(w.x, w.z), `car ${i} inside hall`)
  }
  tr.carLocal(0, 0, m)
  assert.ok(Math.abs(new THREE.Vector3().setFromMatrixPosition(m).x - (9 - PARK_S)) < 1e-6)
})

test('上座走位连续 → 坐好才发车 → RIDE_S 内跑完一圈回站，座位全程无跳变', () => {
  const tr = bindJourney(SITE, TRACK)
  const seat = new THREE.Vector3()
  const fwd = new THREE.Vector3()
  for (const slot of [0, 5, 23]) {
    const t0 = 1000 + slot * 100
    let last = null
    let maxStep = 0
    let moved = false
    // 上座 0.8 s（框架 blend）→ 乘坐 RIDE_S → 落站 3 s，60 Hz
    const dt = 1 / 60
    let rideT = 0
    for (let t = t0; t < t0 + 0.8 + RIDE_S + 3; t += dt) {
      const seating = t < t0 + 0.8
      const landed = !seating && rideT >= RIDE_S
      const stage = seating ? 'seating' : landed ? 'landed' : 'ride'
      assert.ok(tr.seat(t, seat, fwd, { stage, rideT, slot }))
      if (stage === 'ride') rideT += dt
      if (tr.moving(t)) moved = true
      if (last) maxStep = Math.max(maxStep, seat.distanceTo(last))
      last = seat.clone()
    }
    assert.ok(moved, `slot ${slot}: train ran`)
    assert.ok(!tr.moving(t0 + 0.8 + RIDE_S + 1), `slot ${slot}: train back by ride end`)
    // 60 Hz 每帧 ≤ 0.12 m（≈ 7 m/s）：无瞬移
    assert.ok(maxStep < 0.12, `slot ${slot}: max step ${maxStep.toFixed(3)}`)
  }
})

test('journeyOrbitYaw：绑定后返回有限确定值，停站时与 PARK_S 车尾车道方向一致', () => {
  const tr = bindJourney(SITE, TRACK)
  const p0 = tr.track.at(PARK_S, new THREE.Vector3()).applyMatrix4(SITE)
  const pb = tr.track.at(PARK_S - 3, new THREE.Vector3()).applyMatrix4(SITE)
  const tx = pb.x - p0.x
  const tz = pb.z - p0.z
  const tl = Math.hypot(tx, tz)
  for (const slot of [0, 23]) {
    for (const t of [0, 5, 100]) {
      const yaw = journeyOrbitYaw(slot, t)
      assert.ok(typeof yaw === 'number' && Number.isFinite(yaw), `slot ${slot} t=${t} yaw=${yaw}`)
      assert.equal(journeyOrbitYaw(slot, t), yaw)
      const dot = (Math.sin(yaw) * tx + Math.cos(yaw) * tz) / tl
      assert.ok(dot > 0.9, `slot ${slot} 停站应指向车尾 dot=${dot}`)
    }
  }
  tr.run.start = 0
  tr.run.dep = 0
  tr.run.end = RIDE_S
  for (const slot of [0, 23]) {
    for (const t of [5, 15, 25, 35]) {
      const yaw = journeyOrbitYaw(slot, t)
      assert.ok(typeof yaw === 'number' && Number.isFinite(yaw), `run slot ${slot} t=${t} yaw=${yaw}`)
      assert.equal(journeyOrbitYaw(slot, t), yaw)
    }
  }
})
