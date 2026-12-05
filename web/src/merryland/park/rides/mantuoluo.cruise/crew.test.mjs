// V2 画舫同游：同舱分座（同组同舱同凳、整组等下一班）+ 湖心合影窗 + 镜头朝向 + 成就判定。
import assert from 'node:assert/strict'
import test from 'node:test'
import { Matrix4, Vector3 } from 'three'
import { planBoarding, seatLayout } from '../../life/ride-groups.ts'
import {
  ACH_CREW,
  ACH_PHOTO,
  aimYaw,
  benchOf,
  cabinCrew,
  cabinOf,
  CRUISE_ID,
  CruiseShot,
  flashK,
  HOLD_S,
  inWindow,
  orbitYaw,
  shotTargets,
  seatXZ,
  SHOT_S,
  shotHud,
  shotResult,
  shotToast,
  shotWeight,
  TURN_S,
  WIN_CLOSE,
  WIN_OPEN,
} from './crew.ts'
import { boatMatrix, seatLocal } from './seat.ts'

const L = seatLayout(CRUISE_ID, 24)
/** 组人数列表 → 队列（组 id 从 0 起；单人 group -1）。 */
const Q = sizes => {
  const q = []
  let id = 0
  sizes.forEach((n, g) => {
    for (let k = 0; k < n; k++) q.push({ id: id++, group: n > 1 ? g : -1 })
  })
  return q
}
const groupsOf = plan => {
  const m = new Map()
  for (const p of plan.picks) if (p.group >= 0) m.set(p.group, [...(m.get(p.group) ?? []), ...p.seats])
  return m
}

test('布局：3 舱 × 8 座，凳 = 同排相邻两座；与座位几何同口径', () => {
  assert.deepEqual(L, { capacity: 24, car: 8, row: 2 })
  const p = new Vector3()
  for (let s = 0; s < 24; s++) {
    seatLocal(s, p)
    const [x, z] = seatXZ(s)
    assert.ok(Math.abs(p.x - x) < 1e-9 && Math.abs(p.z - z) < 1e-9)
    assert.equal(cabinOf(s), Math.floor(s / L.car))
    assert.equal(benchOf(s), Math.floor(s / L.row))
  }
  for (let b = 0; b < 12; b++) {
    const [ax, az] = seatXZ(b * 2)
    const [bx, bz] = seatXZ(b * 2 + 1)
    assert.equal(az, bz, `凳 ${b} 同排`)
    assert.ok(Math.abs(Math.abs(ax - bx) - 0.86) < 1e-9, `凳 ${b} 两座相邻`)
    assert.equal(Math.sign(ax), Math.sign(bx), `凳 ${b} 不跨过道`)
  }
  // 同舱两排相邻（2.2 m），舱与舱不交错
  for (let c = 0; c < 3; c++) {
    const zs = new Set(Array.from({ length: 8 }, (_, i) => seatXZ(c * 8 + i)[1]))
    assert.equal(zs.size, 2)
  }
})

test('同组同舱；两人组同一张凳；三四人组坐同舱两张凳', () => {
  const q = Q([2, 3, 1, 4, 2, 2, 1, 3, 2, 1, 2])
  const plan = planBoarding(q, L)
  const seats = plan.picks.flatMap(p => p.seats)
  assert.equal(new Set(seats).size, seats.length, '座号不重复')
  assert.ok(seats.every(s => s >= 0 && s < 24))
  for (const [g, ss] of groupsOf(plan)) {
    assert.equal(new Set(ss.map(cabinOf)).size, 1, `组 ${g} 同一舱`)
    if (ss.length === 2) assert.equal(benchOf(ss[0]), benchOf(ss[1]), `组 ${g} 同一张凳`)
    if (ss.length >= 3) assert.ok(new Set(ss.map(benchOf)).size === 2, `组 ${g} 坐两张凳`)
  }
})

test('放不下整组等下一班，不拆组；后面的单人补空', () => {
  // 6 个三人组各舱塞 2 组 → 每舱只剩 2 座；四人组哪舱都放不下，整组留队，后面单人补进。
  const q = Q([3, 3, 3, 3, 3, 3, 4, 1, 1, 1])
  const plan = planBoarding(q, L)
  const four = q.map((e, i) => (e.group === 6 ? i : -1)).filter(i => i >= 0)
  assert.equal(four.length, 4)
  for (const i of four) assert.ok(plan.rest.includes(i), '四人组整组留队')
  assert.ok(!plan.picks.some(p => p.group === 6))
  assert.equal(plan.picks.filter(p => p.group < 0).length, 3, '三个单人补进空座')
  for (const [g, ss] of groupsOf(plan)) assert.equal(new Set(ss.map(cabinOf)).size, 1, `组 ${g} 同一舱`)
  // 下一班：四人组排在队首，同舱坐齐
  const next = planBoarding(plan.rest.map(i => q[i]), L)
  const got = next.picks.filter(p => p.group === 6).flatMap(p => p.seats)
  assert.equal(got.length, 4)
  assert.equal(new Set(got.map(cabinOf)).size, 1)
})

test('本舱名单：只算同舱的人，玩家只记一次；名单不对口径 = 只有自己', () => {
  const batch = {
    serial: 1,
    layout: L,
    seats: [
      { seat: 8, kind: 'player', id: -1, group: 1 << 30 },
      { seat: 9, kind: 'remote', id: 0, group: 1 << 30 },
      { seat: 10, kind: 'npc', id: 4, group: 7 },
      { seat: 11, kind: 'npc', id: 5, group: 7 },
      { seat: 15, kind: 'npc', id: 6, group: -1 },
      { seat: 2, kind: 'npc', id: 1, group: -1 },
      { seat: 16, kind: 'npc', id: 2, group: -1 },
    ],
  }
  const crew = cabinCrew(batch, 8)
  assert.deepEqual(crew.map(c => `${c.seat}:${c.kind}`), ['8:player', '9:remote', '10:npc', '11:npc', '15:npc'])
  assert.deepEqual(cabinCrew(null, 5), [{ seat: 5, kind: 'player' }])
  assert.deepEqual(cabinCrew({ ...batch, layout: seatLayout('china.carousel', 24) }, 8), [{ seat: 8, kind: 'player' }])
})

test('合影窗：远岸直航段开合，船掉头背向码头且离岸够远', () => {
  assert.ok(!inWindow(WIN_OPEN - 0.01) && inWindow(WIN_OPEN) && inWindow((WIN_OPEN + WIN_CLOSE) / 2) && inWindow(WIN_CLOSE) && !inWindow(WIN_CLOSE + 0.01))
  assert.ok(WIN_CLOSE - WIN_OPEN >= 4, '窗口至少 4 秒')
  const dock = boatMatrix(0, new Matrix4())
  const d0 = new Vector3().setFromMatrixPosition(dock)
  const f0 = new Vector3(0, 0, 1).transformDirection(dock)
  const m = new Matrix4()
  for (let t = WIN_OPEN; t <= WIN_CLOSE; t += 0.1) {
    boatMatrix(t, m)
    const f = new Vector3(0, 0, 1).transformDirection(m)
    assert.ok(f.dot(f0) < -0.999, `t=${t.toFixed(1)} 直航（与出港反向）`)
    assert.ok(new Vector3().setFromMatrixPosition(m).distanceTo(d0) > 45, `t=${t.toFixed(1)} 离码头 > 45 m`)
  }
  // 按下后转镜头那 2 秒多不越过回岸（33 s 起走回下客点）
  assert.ok(WIN_CLOSE + SHOT_S < 33)
})

test('窗外按不算、不扣分；窗内只认第一下', () => {
  const s = new CruiseShot()
  assert.equal(s.press(WIN_OPEN - 0.5), 'closed')
  assert.equal(s.press(3), 'closed')
  assert.ok(!s.shot)
  assert.equal(shotHud(s, WIN_OPEN - 0.5, 4), null, '窗外不出提示')
  assert.equal(shotHud(s, WIN_OPEN + 0.1, 4).prompt, '到湖心了 · F 合影')
  assert.equal(s.press(WIN_OPEN + 1), 'shot')
  assert.equal(s.press(WIN_OPEN + 2), 'again')
  assert.equal(s.at, WIN_OPEN + 1)
  assert.match(shotHud(s, WIN_OPEN + 2, 4).prompt, /拍好了 · 同舱 4 人/)
  assert.equal(s.press(WIN_CLOSE + 1), 'closed')
})

test('成就：本人拍到 → 湖上合影；同舱 ≥ 2 名真人一起入镜 → 同舟；没拍到什么都不给', () => {
  const me = { seat: 0, kind: 'player' }
  const npc = { seat: 1, kind: 'npc' }
  const mate = { seat: 2, kind: 'remote' }
  assert.deepEqual(shotResult(true, [me]).awards, [ACH_PHOTO])
  assert.deepEqual(shotResult(true, [me, npc]).awards, [ACH_PHOTO])
  assert.deepEqual(shotResult(true, [me, mate, npc]).awards, [ACH_PHOTO, ACH_CREW])
  assert.equal(shotResult(true, [me, mate, npc]).real, 2)
  assert.deepEqual(shotResult(false, [me, mate]).awards, [])
  const r = shotResult(true, [me, mate, npc, { seat: 3, kind: 'npc' }, { seat: 4, kind: 'npc' }])
  assert.equal(shotToast(r), '湖心合影 · 同舱 5 人')
  assert.equal(shotToast(r, [ACH_PHOTO, ACH_CREW]), '湖心合影 · 同舱 5 人 · 成就「湖上合影」「同舟」')
  assert.equal(shotToast(shotResult(true, [me])), '湖心合影 · 一人一舱')
  assert.match(shotToast(shotResult(false, [me, npc])), /没拍上.*F/)
})

test('镜头：第一视角转向同舱人群中心；环绕站到人群另一侧回看；没人就看舷外', () => {
  const m = boatMatrix((WIN_OPEN + WIN_CLOSE) / 2, new Matrix4())
  const fwd = new Vector3(0, 0, 1).transformDirection(m)
  const baseYaw = Math.atan2(-fwd.x, -fwd.z)
  const psi = Math.atan2(m.elements[8], m.elements[10])
  const at = s => seatLocal(s, new Vector3()).applyMatrix4(m)
  for (const [mine, others] of [[0, [1, 2, 3, 4, 5, 6, 7]], [5, [4]], [10, [8, 9, 12, 13]], [23, [16, 17]], [2, [3]]]) {
    const crew = [mine, ...others].map(seat => ({ seat, kind: seat === mine ? 'player' : 'npc' }))
    const c = new Vector3()
    for (const s of others) c.add(at(s))
    c.divideScalar(others.length).sub(at(mine)).setY(0).normalize()
    const yaw = baseYaw + aimYaw(crew, mine)
    const look = new Vector3(-Math.sin(yaw), 0, -Math.cos(yaw))
    assert.ok(look.dot(c) > 0.999, `座 ${mine} 第一视角对着同舱`)
    const oy = orbitYaw(crew, mine) + psi
    const boom = new Vector3(Math.sin(oy), 0, Math.cos(oy))
    assert.ok(boom.dot(c) < -0.999, `座 ${mine} 环绕机位在人群另一侧`)
  }
  // 后排的人优先看同排、后排（侧脸 / 正脸），前排后脑勺不算进中心；全在前排才对着前排
  assert.deepEqual(shotTargets([0, 1, 4, 5, 6].map(seat => ({ seat, kind: seat === 5 ? 'player' : 'npc' })), 5).map(s => s.seat), [4, 6])
  assert.deepEqual(shotTargets([0, 1, 5].map(seat => ({ seat, kind: seat === 5 ? 'player' : 'npc' })), 5).map(s => s.seat), [0, 1])
  {
    const crew = [0, 1, 4, 5, 6].map(seat => ({ seat, kind: seat === 5 ? 'player' : 'npc' }))
    const c = at(4).add(at(6)).multiplyScalar(0.5).sub(at(5)).setY(0).normalize()
    const yaw = baseYaw + aimYaw(crew, 5)
    assert.ok(new Vector3(-Math.sin(yaw), 0, -Math.cos(yaw)).dot(c) > 0.999, '座 5 对着同排')
  }
  // 一个人：朝自己那侧舷外
  for (const mine of [0, 3, 20]) {
    const yaw = baseYaw + aimYaw([{ seat: mine, kind: 'player' }], mine)
    const look = new Vector3(-Math.sin(yaw), 0, -Math.cos(yaw))
    const out = new Vector3(Math.sign(seatXZ(mine)[0]), 0, 0).transformDirection(m)
    assert.ok(look.dot(out) > 0.999, `座 ${mine} 看舷外`)
  }
})

test('转镜头曲线：平滑转过去、定格、转回原位；闪光在定格那一刻', () => {
  assert.equal(shotWeight(0), 0)
  assert.equal(shotWeight(TURN_S + HOLD_S / 2), 1)
  assert.equal(shotWeight(SHOT_S), 0)
  assert.equal(shotWeight(SHOT_S + 1), 0)
  let prev = 0
  for (let t = 0; t <= SHOT_S + 0.1; t += 1 / 60) {
    const w = shotWeight(t)
    assert.ok(w >= 0 && w <= 1)
    assert.ok(Math.abs(w - prev) < 0.06, `t=${t.toFixed(2)} 不跳`)
    prev = w
  }
  assert.equal(flashK(TURN_S - 0.01), 0)
  assert.equal(flashK(TURN_S), 1)
  assert.ok(flashK(TURN_S + 0.2) > 0 && flashK(TURN_S + 0.2) < 1)
  assert.equal(flashK(TURN_S + HOLD_S), 0)
})
