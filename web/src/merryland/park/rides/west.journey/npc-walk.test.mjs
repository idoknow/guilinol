// 梦幻旅程（west.journey）V2-A 线 NPC 活座 / 上下座走线 / 发车等人单测。
import assert from 'node:assert/strict'
import test from 'node:test'
import * as THREE from 'three'
import { SEATED_RIDES } from '../../life/seated.ts'
import { npcBoardEnd } from '../../play/ride-flow.ts'
import { checkUnseat } from '../../play/unseat-check.mjs'
import flow from './flow.ts'
import {
  bindJourney,
  CART_EYES,
  CART_FLOOR_H,
  CART_SEATS,
  JOURNEY_CARS,
  JOURNEY_UNSEAT_EXIT,
  journeyNpcMoving,
  journeyNpcWalk,
  seatOf,
} from './seat.ts'

const DT = 1 / 60
const Y = 0.3
const arc = (cx, cz, r, a0, a1, n) => Array.from({ length: n + 1 }, (_, i) => {
  const a = a0 + ((a1 - a0) * i) / n
  return [cx + Math.sin(a) * r, Y, cz + Math.cos(a) * r]
})
const raw = [
  [9.0, Y, 2.4],
  ...arc(-10, 1.2, 1.2, 0, -Math.PI, 6),
  ...arc(8.2, -1.2, 1.2, 0, Math.PI, 6),
  ...arc(-10, -3.5, 1.1, 0, -Math.PI, 6),
  ...arc(10.4, -3.8, 0.8, Math.PI, Math.PI / 2, 3),
  ...arc(10.4, 1.6, 0.8, Math.PI / 2, 0, 3),
]
const TRACK = raw.filter((q, i) => i === 0 || Math.hypot(q[0] - raw[i - 1][0], q[2] - raw[i - 1][2]) > 1e-3)
const SITE = new THREE.Matrix4().makeRotationY(Math.PI / 2).setPosition(234.6, 0, -15.6)

function expectedLiveSeat(tr, slot, t) {
  const { car, k } = seatOf(slot)
  const cm = new THREE.Matrix4()
  tr.carLocal(car, t, cm)
  const e = CART_EYES[k]
  return new THREE.Vector3(e[0], e[1], e[2]).applyMatrix4(cm).applyMatrix4(SITE)
}

test('未绑定时 journeyNpcWalk.board / unseat 与 journeyNpcMoving 返回 null', () => {
  assert.equal(journeyNpcWalk.board(0, 1), null)
  assert.equal(journeyNpcWalk.unseat(0, 1), null)
  assert.equal(journeyNpcMoving(0, 1), null)
  assert.equal(typeof journeyNpcWalk.left, 'function')
})

test('a) NPC 读座不动玩家发车计时，且返回编组此刻活座位', () => {
  npcBoardEnd.delete('west.journey')
  const tr = bindJourney(SITE, TRACK)
  const out = new THREE.Vector3()
  const fwd = new THREE.Vector3()
  const frames = 600
  for (let i = 0; i < frames; i++) {
    assert.equal(tr.seat(100 + i * DT, out, fwd, { stage: 'seating', rideT: 0, slot: 0 }), true)
  }
  const T = 100 + frames * DT
  assert.equal(tr.seat(T, out, fwd, { stage: 'ride', rideT: 0, slot: 0 }), true)
  const snap = { start: tr.run.start, dep: tr.run.dep, end: tr.run.end }

  const checks = [
    { t: T + 3, stage: 'ride', slot: 5 },
    { t: T + 4, stage: 'seating', slot: 6 },
    { t: T + 5, stage: 'ride', slot: 7 },
    { t: T + 6, stage: 'landed', slot: 11 },
  ]
  for (const c of checks) {
    assert.equal(tr.moving(c.t), true, `t=${c.t} 编组应在跑`)
    assert.equal(tr.seat(c.t, out, fwd, { stage: c.stage, rideT: 0, slot: c.slot, npc: true }), true)
    assert.deepEqual(tr.run, snap, `NPC(${c.stage}, slot=${c.slot}) 改动了玩家 run`)
    // landed（含离座起身段）锁停站位姿不随车走；其余 stage 读编组此刻活座位
    const exp = expectedLiveSeat(tr, c.slot, c.stage === 'landed' ? 0 : c.t)
    assert.ok(out.distanceTo(exp) <= 1e-6, `NPC(${c.stage}, slot=${c.slot}) 座位偏差 ${out.distanceTo(exp)}`)
  }
  // 玩家后续继续读 ride 也不应因前面 NPC 读过 seating/landed 而重建 run
  assert.equal(tr.seat(T + 7, out, fwd, { stage: 'ride', rideT: 7, slot: 0 }), true)
  assert.deepEqual(tr.run, snap)
})

test('b) 24 座 board：起止点贴合、脚高非负、同座同引用', () => {
  const tr = bindJourney(SITE, TRACK)
  const n = JOURNEY_CARS * CART_SEATS
  const out = new THREE.Vector3()
  const fwd = new THREE.Vector3()
  const [lx, lz] = flow.load

  for (let slot = 0; slot < n; slot++) {
    const p1 = journeyNpcWalk.board(slot, 1)
    const p2 = journeyNpcWalk.board(slot, 99)
    assert.ok(Array.isArray(p1) && p1.length >= 2, `slot ${slot} board 点数不足`)
    assert.equal(p2, p1, `slot ${slot} board 两次调用非同一引用`)
    assert.ok(Math.hypot(p1[0][0] - lx, p1[0][1] - lz) <= 1e-6, `slot ${slot} 首点 ≠ flow.load`)
    assert.equal(p1[0].length > 2 ? p1[0][2] : 0, 0, `slot ${slot} 首点 h ≠ 0`)

    assert.equal(tr.seat(1, out, fwd, { stage: 'seating', rideT: 0, slot, npc: true }), true)
    const last = p1[p1.length - 1]
    assert.ok(Math.hypot(last[0] - out.x, last[1] - out.z) <= 1e-6, `slot ${slot} 末点未贴停站眼位`)
    assert.ok(Math.abs((last.length > 2 ? last[2] : 0) - CART_FLOOR_H) <= 1e-6, `slot ${slot} 末点 h ≠ CART_FLOOR_H`)

    for (let i = 0; i < p1.length; i++) {
      const h = p1[i].length > 2 ? p1[i][2] : 0
      assert.ok(Number.isFinite(p1[i][0]) && Number.isFinite(p1[i][1]), `slot ${slot} 点 ${i} 非有限`)
      assert.ok(Number.isFinite(h) && h >= 0, `slot ${slot} 点 ${i} 高度异常 ${h}`)
    }
  }
})

test('c) 24 座 unseat：起止点贴合、同引用且过 checkUnseat', { timeout: 180000 }, async () => {
  const tr = bindJourney(SITE, TRACK)
  const n = JOURNEY_CARS * CART_SEATS
  const slots = Array.from({ length: n }, (_, i) => i)
  const out = new THREE.Vector3()
  const fwd = new THREE.Vector3()
  const poses = slots.map(slot => {
    assert.equal(tr.seat(1, out, fwd, { stage: 'landed', rideT: 0, slot, npc: true }), true)
    return { x: out.x, y: out.y, z: out.z, yaw: Math.atan2(fwd.x, fwd.z) }
  })

  for (const slot of slots) {
    const p1 = journeyNpcWalk.unseat(slot, 1)
    const p2 = journeyNpcWalk.unseat(slot, 50)
    assert.ok(Array.isArray(p1) && p1.length >= 2, `slot ${slot} unseat 点数不足`)
    assert.equal(p2, p1, `slot ${slot} unseat 两次调用非同一引用`)
    assert.ok(Math.hypot(p1[0][0] - poses[slot].x, p1[0][1] - poses[slot].z) <= 1e-6, `slot ${slot} 首点未贴停站眼位`)
    assert.ok(Math.abs((p1[0].length > 2 ? p1[0][2] : 0) - CART_FLOOR_H) <= 1e-6, `slot ${slot} 首点 h ≠ CART_FLOOR_H`)
    const last = p1[p1.length - 1]
    assert.ok(Math.hypot(last[0] - JOURNEY_UNSEAT_EXIT[0], last[1] - JOURNEY_UNSEAT_EXIT[1]) <= 1e-6, `slot ${slot} 末点 ≠ E0`)
    assert.equal(last.length > 2 ? last[2] : 0, 0, `slot ${slot} 末点 h ≠ 0`)
    for (let i = 0; i < p1.length; i++) {
      const h = p1[i].length > 2 ? p1[i][2] : 0
      assert.ok(Number.isFinite(p1[i][0]) && Number.isFinite(p1[i][1]), `slot ${slot} 点 ${i} 非有限`)
      assert.ok(Number.isFinite(h) && h >= 0, `slot ${slot} 点 ${i} 高度异常 ${h}`)
    }
  }

  await checkUnseat('west.journey', slot => journeyNpcWalk.unseat(slot, 1), {
    slots,
    seatAt: slot => poses[slot],
  })
})

test('d) 发车等 NPC：npcBoardEnd 推迟 dep 并受 run.end − 12 夹紧，不设同改前公式', () => {
  const out = new THREE.Vector3()
  const fwd = new THREE.Vector3()
  const boardFrames = 600
  const T = 100 + boardFrames * DT
  // 重绑会清 npcBoardEnd 残留（Carbon R1），所以 nb 在绑定之后写
  const runToRide = (frames, nb) => {
    const tr = bindJourney(SITE, TRACK)
    if (nb !== undefined) npcBoardEnd.set('west.journey', nb)
    for (let i = 0; i < frames; i++) {
      assert.equal(tr.seat(100 + i * DT, out, fwd, { stage: 'seating', rideT: 0, slot: 0 }), true)
    }
    assert.equal(tr.seat(100 + frames * DT, out, fwd, { stage: 'ride', rideT: 0, slot: 0 }), true)
    return tr
  }

  try {
    npcBoardEnd.delete('west.journey')
    const baseDone = runToRide(boardFrames)
    assert.equal(baseDone.run.start, T)
    assert.ok(Math.abs(baseDone.run.dep - 0.3) <= 1e-9, `不设时走完 dep 应为 0.3，实得 ${baseDone.run.dep}`)

    // 未走完 seating 进 ride：按原公式算 walkEnd + 0.6；过期 npcBoardEnd 不影响它
    const baseMid = runToRide(60)
    assert.ok(baseMid.run.dep > 0.3 && baseMid.run.dep <= baseMid.run.end - 12)
    assert.equal(runToRide(60, 50).run.dep, baseMid.run.dep)

    const waited = runToRide(boardFrames, T + 15)
    assert.ok(waited.run.dep >= 15 + 0.6 - 1e-9, `dep 应 ≥ 15.6，实得 ${waited.run.dep}`)
    assert.ok(waited.run.dep <= waited.run.end - 12, `dep 应 ≤ run.end − 12，实得 ${waited.run.dep}`)

    const clamped = runToRide(boardFrames, T + 100)
    assert.ok(Math.abs(clamped.run.dep - (clamped.run.end - 12)) <= 1e-9, `超大延迟未夹紧：${clamped.run.dep}`)
  } finally {
    npcBoardEnd.delete('west.journey')
  }
})

test('f) rideMovingHook：本机玩家这一趟内报在开（NPC 不新上座、落站不起身），其余 false（停站）；未绑定 / 非有限 t 仍 null', () => {
  const out = new THREE.Vector3()
  const fwd = new THREE.Vector3()
  const tr = bindJourney(SITE, TRACK)
  // 没人坐过：整列停站
  assert.equal(journeyNpcMoving(0, 50), false)
  for (let i = 0; i < 600; i++) tr.seat(100 + i * DT, out, fwd, { stage: 'seating', rideT: 0, slot: 0 })
  const T = 100 + 600 * DT
  tr.seat(T, out, fwd, { stage: 'ride', rideT: 0, slot: 0 })
  const { start, dep, end } = tr.run
  assert.equal(journeyNpcMoving(3, start - 0.5), false)
  // 发车前等人（停站但这一趟已开始）也报在开：新来的 NPC 不再开始上座
  assert.equal(journeyNpcMoving(3, start + dep * 0.5), true)
  for (let k = 1; k < 20; k++) {
    const t = start + dep + ((end - dep) * k) / 20
    assert.equal(journeyNpcMoving(k, t), true, `跑圈中 t=${t} 应报在开`)
    assert.equal(tr.moving(t), true)
  }
  assert.equal(journeyNpcMoving(0, start + end + 0.01), false)
  assert.equal(tr.moving(start + end + 0.01), false)
  assert.equal(journeyNpcMoving(0, Number.NaN), null)
  assert.equal(journeyNpcMoving(0, Number.POSITIVE_INFINITY), null)
})

test('e) SEATED_RIDES 包含 west.journey', () => {
  assert.equal(SEATED_RIDES.has('west.journey'), true)
})

test('非有限 t / slot 读座返回 false 不抛错；重绑清掉 npcBoardEnd 残留（Carbon R1）', () => {
  const tr = bindJourney(SITE, TRACK)
  const out = new THREE.Vector3()
  const fwd = new THREE.Vector3()
  for (const npc of [true, false]) {
    assert.equal(tr.seat(Number.NaN, out, fwd, { stage: 'ride', rideT: 0, slot: 0, npc }), false)
    assert.equal(tr.seat(100, out, fwd, { stage: 'ride', rideT: 0, slot: Number.NaN, npc }), false)
    assert.equal(tr.seat(100, out, fwd, { stage: 'seating', rideT: 0, slot: Number.POSITIVE_INFINITY, npc }), false)
  }
  npcBoardEnd.set('west.journey', 600)
  bindJourney(SITE, TRACK)
  assert.equal(npcBoardEnd.has('west.journey'), false)
})
