// 极限旋转（china.spin）回归单测：分座 / 连续贴座 / 上下座不穿站台 / 环绕角 / 抓拍机位 / 音效 / 不倒翁。
import assert from 'node:assert/strict'
import test from 'node:test'
import * as THREE from 'three'
import {MLD_SITES} from '../../../contract.ts'
import {SPIN_CYCLE_S, SPIN_RIG, spinState} from '../../lands/china/spec.ts'
import {createSpinAudio} from './audio.ts'
import {DIZZY_S, dizzy, pushTilt} from './layout.ts'
import {
  SPIN_SEAT_Y,
  spinBoardLocal,
  spinFirstSeat,
  spinNpcWalk,
  spinOrbitYaw,
  spinRestPsi,
  spinSeat,
  spinSeatFor,
  spinSeatLocal,
  spinUnseatLocal,
  spinUnseatPath,
} from './seat.ts'
import {SHOT_HALF_H, SHOT_OUT, shotLocal, shotScore} from './spectacle.ts'

const {R, hOff, seatR} = SPIN_RIG
const CY = SPIN_RIG.bottomY + R
const pose = (t, out) => {
  const s = spinState(t)
  const tmp = new THREE.Matrix4()
  out
    .makeRotationZ(s.phi)
    .multiply(tmp.makeTranslation(0, -(R - hOff), 0))
    .multiply(tmp.makeRotationY(s.psi))
  return out.premultiply(new THREE.Matrix4().makeTranslation(0, CY, 0))
}
const DECK = SPIN_RIG.bottomY + hOff + 0.2
const deck = {deck: DECK, pz0: 3.95, pz: 4.6, pw: 9.2, run: 2.72, gin: 8, fz: 5.4}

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

test('第一视角眼位高过压杠、仍在车盘半径内', () => {
  const eye = new THREE.Vector3()
  const look = new THREE.Vector3()
  const bar = SPIN_SEAT_Y + 0.62 + 0.035
  for (let i = 0; i < 24; i++) {
    spinSeatLocal({n: 24, seatR, seatY: SPIN_SEAT_Y}, i, eye, look)
    assert.ok(eye.y > bar + 0.25, `座 ${i} 眼高 ${eye.y} 应高过压杠顶 ${bar}`)
    assert.ok(Math.hypot(eye.x, eye.z) < SPIN_RIG.discR - 0.25, '眼位不探出车盘外')
    assert.ok(look.y > 0, '基础视线微抬')
  }
})

test('乘坐中座位逐帧连续（60 fps 位移 < 0.25 m，贴车盘半径）', () => {
  const fn = spinSeat(pose, new THREE.Matrix4(), deck, {n: 24, seatR, seatY: SPIN_SEAT_Y}, spinRestPsi, null)
  const p = new THREE.Vector3()
  const f = new THREE.Vector3()
  const prev = new THREE.Vector3()
  let max = 0
  for (let k = 0; k < 60 * 60; k++) {
    const t = 300 + k / 60
    assert.ok(fn(t, p, f, {stage: 'ride', rideT: k / 60, slot: 3}))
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
  const fn = spinSeat(pose, new THREE.Matrix4(), deck, {n: 24, seatR, seatY: SPIN_SEAT_Y}, spinRestPsi, [4.35, -7.98])
  const p = new THREE.Vector3()
  const f = new THREE.Vector3()
  const t0 = 2 * SPIN_CYCLE_S + 1
  fn(t0, p, f, {stage: 'seating', rideT: 0, slot: 0})
  assert.ok(Math.hypot(p.x - 4.35, p.z + 7.98) < 0.2, '起点 = 上座点')
  const prev = p.clone()
  let max = 0
  for (let k = 1; k < 600; k++) {
    fn(t0 + k / 60, p, f, {stage: k < 48 ? 'seating' : 'ride', rideT: 0, slot: 0})
    max = Math.max(max, p.distanceTo(prev))
    prev.copy(p)
  }
  assert.ok(max < 0.25, `走位逐帧最大 ${max}`)
  const live = new THREE.Vector3()
  fn(t0 + 10, live, f, {stage: 'ride', rideT: 0, slot: 0})
  assert.ok(p.distanceTo(live) < 0.3)
})

test('NPC 上下座走线 spinNpcWalk：上座点 → 台面 → 本座，缓存同引用；NPC 读座位不碰玩家走位', () => {
  const load = [4.35, -7.98]
  const fn = spinSeat(pose, new THREE.Matrix4(), deck, {n: 24, seatR, seatY: SPIN_SEAT_Y}, spinRestPsi, load)
  const t0 = 3 * SPIN_CYCLE_S + 1
  const b = spinNpcWalk.board(4, t0)
  assert.ok(b && b.length >= 5)
  assert.equal(spinNpcWalk.board(4, t0 + 0.5), b, '同座同窗同一数组')
  assert.ok(Math.hypot(b[0][0] - load[0], b[0][1] - load[1]) < 1e-6 && b[0][2] === 0, '首点 = 上座点、落地')
  const end = b[b.length - 1]
  assert.ok(Math.abs(end[2] - DECK) < 1e-6, '末点 h = 台面高')
  // NPC 读座位：给活座位（贴车盘座圈），走位归框架
  const p = new THREE.Vector3()
  const f = new THREE.Vector3()
  const ctx = {stage: 'seating', rideT: 0, slot: 4, npc: true}
  assert.ok(fn(t0, p, f, ctx))
  assert.ok(Math.hypot(p.x - end[0], p.z - end[1]) < 0.05, '走线末点 = 本座眼位水平位置')
  assert.ok(p.y > DECK + 1, '坐在座上（眼位高过台面）')
  assert.notEqual(ctx.pose, 'walk')
  // 同 slot 的玩家随后上座：仍从上座点起走（NPC 那次读没写进玩家状态）
  fn(t0, p, f, {stage: 'seating', rideT: 0, slot: 4})
  assert.ok(Math.hypot(p.x - load[0], p.z - load[1]) < 0.2, '玩家起点仍 = 上座点')
  // 离座：首点台面、末点落地，缓存同引用
  const tl = 4 * SPIN_CYCLE_S - 1
  const u = spinNpcWalk.unseat(4, tl)
  assert.ok(u && u.length >= 5 && Math.abs(u[0][2] - DECK) < 1e-6 && u[u.length - 1][2] === 0)
  assert.equal(spinNpcWalk.unseat(4, tl + 2), u)
  // 停站窗：车盘 τ 88 停到 τ 8 起摆；left = 离起摆还剩几秒，开动中 0
  assert.ok(Math.abs(spinNpcWalk.left(t0) - 7) < 1e-6)
  assert.equal(spinNpcWalk.left(t0 + 30), 0)
  assert.ok(Math.abs(spinNpcWalk.left(tl) - 9) < 1e-6)
  for (let tau = 0; tau < 8; tau += 0.5) {
    const s0 = spinState(3 * SPIN_CYCLE_S)
    const s1 = spinState(3 * SPIN_CYCLE_S + tau + spinNpcWalk.left(3 * SPIN_CYCLE_S + tau) - 1e-3)
    assert.ok(Math.abs(s1.phi - s0.phi) < 1e-9 && Math.abs(s1.psi - s0.psi) < 1e-9, '限时内车盘不动')
  }
  for (const bad of [Number.NaN, Number.POSITIVE_INFINITY]) {
    assert.equal(spinNpcWalk.board(bad, t0), null)
    assert.equal(spinNpcWalk.unseat(0, bad), null)
  }
})

test('离座走线 spinUnseatPath：从台面走 −x 下客梯经出口栅口离开，无 NaN', () => {
  const loc = spinUnseatLocal(1.4)
  assert.ok(loc[0][1] === DECK && loc[loc.length - 1][1] === 0)
  for (const p of loc) assert.ok(p[2] < -deck.pz0 + 1e-6, '全程在路侧 −z 站台一侧')
  for (const slot of [0, 5, 11, 23]) {
    const pts = spinUnseatPath(slot, 180)
    assert.ok(pts && pts.length >= 5)
    for (const pt of pts) {
      assert.ok(Number.isFinite(pt[0]) && Number.isFinite(pt[1]) && Number.isFinite(pt[2]))
    }
    assert.equal(pts[pts.length - 1][2], 0, '末点落回地面')
  }
})

test('电影级 3/4 环绕导演角 spinOrbitYaw 连续有界且居中于路侧开阔面', () => {
  const base = MLD_SITES.extremeSpin.rot + Math.PI
  for (let t = 0; t <= 90; t += 1.5) {
    const yaw = spinOrbitYaw(0, t)
    assert.ok(yaw !== null && Number.isFinite(yaw))
    assert.ok(Math.abs(yaw - base) <= 0.42)
  }
  assert.equal(spinOrbitYaw(0, NaN), null)
})

test('不倒翁曲线有界', () => {
  for (const x of [-1, 0, 0.05, 1, 5, 9, Infinity])
    assert.ok(Number.isFinite(pushTilt(x)) && Math.abs(pushTilt(x)) <= 0.6)
  for (const x of [-Infinity, 0, 1, DIZZY_S, Infinity]) {
    const d = dizzy(x)
    assert.ok(Number.isFinite(d.spin) && Number.isFinite(d.wob))
  }
})

test('抓拍机位：骑手正前方回看、框得住整个人；外向越平越高分越好', () => {
  const eye = new THREE.Vector3()
  const at = new THREE.Vector3()
  const top = SPIN_SEAT_Y + 0.22
  const fov = shotLocal(top, seatR - 0.15, eye, at)
  assert.ok(fov >= 15 && fov <= 80)
  assert.ok(Math.abs(eye.z - at.z - SHOT_OUT) < 1e-9 && eye.x === 0 && at.x === 0)
  assert.ok(eye.y > at.y, '略俯拍')
  // 竖直半视角能罩住座面到举手指尖（座面上 ~1.7 m）
  assert.ok(Math.tan(((fov / 2) * Math.PI) / 180) * SHOT_OUT >= SHOT_HALF_H - 1e-9)
  assert.ok(shotScore(new THREE.Vector3(1, 0, 0), 6) < shotScore(new THREE.Vector3(0.6, -0.8, 0), 6))
  assert.ok(shotScore(new THREE.Vector3(1, 0, 0), 6) < shotScore(new THREE.Vector3(1, 0, 0), 2))
})

test('音效：Node 无浏览器安全调用，全部返回 0、dispose 不抛', () => {
  const audio = createSpinAudio()
  assert.equal(audio.startBell(20), 0)
  assert.equal(audio.lockHiss(5), 0)
  assert.equal(audio.rush(0.9), 0)
  assert.equal(audio.rush(0.05), 0)
  assert.equal(audio.beep(false), 0)
  assert.equal(audio.beep(true), 0)
  assert.equal(audio.shutter(), 0)
  assert.equal(audio.tumblerBell(true, 2), 0)
  audio.dispose()
})
