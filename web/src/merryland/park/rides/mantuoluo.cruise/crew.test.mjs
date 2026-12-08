// V2 画舫同游：同舱分座（同组同舱同凳、整组等下一班）+ 湖心合影窗 + 镜头朝向 + 成就判定。
import assert from 'node:assert/strict'
import test from 'node:test'
import { Matrix4, Vector3 } from 'three'
import { readFileSync } from 'node:fs'
import { firstPersonFov } from '../../ride-camera.ts'
import { planBoarding, seatLayout } from '../../life/ride-groups.ts'
import {
  ACH_CREW,
  ACH_PHOTO,
  aimYaw,
  benchOf,
  cabinCenter,
  cabinCrew,
  cabinOf,
  CRUISE_ID,
  CruiseShot,
  FADE_M,
  flashK,
  HALF_HFOV,
  HOLD_S,
  inWindow,
  ORBIT_REACH,
  orbitYaw,
  shotTargets,
  seatXZ,
  SHOT_S,
  shotFrame,
  shotHud,
  shotPick,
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

test('镜头：方位口径与船体矩阵一致（第一视角看过去、环绕吊臂在另一侧）', () => {
  const m = boatMatrix((WIN_OPEN + WIN_CLOSE) / 2, new Matrix4())
  const fwd = new Vector3(0, 0, 1).transformDirection(m)
  const baseYaw = Math.atan2(-fwd.x, -fwd.z)
  const psi = Math.atan2(m.elements[8], m.elements[10])
  const full = Array.from({ length: 24 }, (_, i) => i)
  for (const mine of [0, 3, 5, 10, 13, 23]) {
    const crew = cabinCrew({ layout: { capacity: 24, car: 8, row: 2 }, seats: full.map(seat => ({ seat, kind: seat === mine ? 'player' : 'npc', id: seat, group: -1 })) }, mine)
    const a = aimYaw(crew, mine, full)
    const yaw = baseYaw + a
    const look = new Vector3(-Math.sin(yaw), 0, -Math.cos(yaw))
    const want = new Vector3(Math.sin(a), 0, Math.cos(a)).transformDirection(m).setY(0).normalize()
    assert.ok(look.dot(want) > 0.999, `座 ${mine} 第一视角方位 = 船体局部方位`)
    const b = orbitYaw(crew, mine, full)
    const oy = b + psi
    const boom = new Vector3(Math.sin(oy), 0, Math.cos(oy))
    const wantB = new Vector3(Math.sin(b), 0, Math.cos(b)).transformDirection(m).setY(0).normalize()
    assert.ok(boom.dot(wantB) > 0.999, `座 ${mine} 环绕吊臂方位 = 船体局部方位`)
  }
})

test('近景淡出常量对得上框架：半径 = kit.CAM_NEAR_CLEAR_M（两档同值），视角覆盖横竖屏第一视角', () => {
  // kit.ts 有 Vite 式无扩展名导入，node 直接 import 不了：读源码取常量
  const kit = readFileSync(new URL('../../../kit.ts', import.meta.url), 'utf8')
  const CAM_NEAR_CLEAR_M = Number(kit.match(/export const CAM_NEAR_CLEAR_M = ([\d.]+)/)?.[1])
  assert.ok(CAM_NEAR_CLEAR_M > 0)
  assert.ok(FADE_M >= CAM_NEAR_CLEAR_M, `FADE_M ${FADE_M} < 框架 ${CAM_NEAR_CLEAR_M}`)
  for (const aspect of [9 / 19.5, 0.75, 1200 / 704, 16 / 9, 21 / 9]) {
    const v = (firstPersonFov(62, aspect) * Math.PI) / 180
    const half = Math.atan(Math.tan(v / 2) * aspect)
    assert.ok(HALF_HFOV >= half, `宽高比 ${aspect.toFixed(2)} 半水平视角 ${((half * 180) / Math.PI).toFixed(1)}°`)
  }
})

test('合影对象：画面里没人被近景淡出 / 挡人锥挖成网点；入镜的人视轴深度与距离都 ≥ 淡出半径；满舱 ≥ 2 人入镜', () => {
  const full = Array.from({ length: 24 }, (_, i) => i)
  // 环绕档满舱时，中间排（舱 0 后排 / 舱 1 / 舱 2 前排）内座四周都有人：同凳 + 身后排总有人落进挡人锥，只能取最少
  const orbitTight = new Set([5, 6, 9, 10, 13, 14, 17, 18])
  for (const cam of ['first', 'orbit']) {
    for (let mine = 0; mine < 24; mine++) {
      const crew = cabinCrew({ layout: { capacity: 24, car: 8, row: 2 }, seats: full.map(seat => ({ seat, kind: seat === mine ? 'player' : 'npc', id: seat, group: -1 })) }, mine)
      const pick = shotPick(crew, mine, full, cam)
      assert.ok(pick, `${cam} 座 ${mine} 有方向`)
      const a = pick.yaw
      assert.equal(a, cam === 'first' ? aimYaw(crew, mine, full) : orbitYaw(crew, mine, full))
      const f = shotFrame(a, mine, full, crew, cam)
      assert.deepEqual(pick.fade, f.fade)
      if (cam === 'orbit' && orbitTight.has(mine)) {
        let least = Infinity
        for (let i = 0; i < 180; i++) least = Math.min(least, shotFrame(-Math.PI + (i * Math.PI) / 90, mine, full, crew, cam).fade.length)
        assert.equal(f.fade.length, least, `orbit 座 ${mine} 取网点最少的方向`)
        assert.ok(f.fade.length <= 1)
        continue
      }
      assert.deepEqual(f.fade, [], `${cam} 座 ${mine} 画面里有网点人：${f.fade}`)
      assert.ok(f.inFrame.length >= 2, `${cam} 座 ${mine} 入镜 ${f.inFrame.length} 人`)
      // 选中的对象离相机（视轴深度、直线距离）都 ≥ 淡出半径
      const [mx, mz] = seatXZ(mine)
      const cx = cam === 'orbit' ? mx + Math.sin(a) * ORBIT_REACH : mx
      const cz = cam === 'orbit' ? mz + Math.cos(a) * ORBIT_REACH : mz
      const fx = cam === 'orbit' ? -Math.sin(a) : Math.sin(a)
      const fz = cam === 'orbit' ? -Math.cos(a) : Math.cos(a)
      for (const s of f.inFrame) {
        assert.ok(crew.some(c => c.seat === s), `${cam} 座 ${mine} 入镜的 ${s} 是同舱`)
        const [sx, sz] = seatXZ(s)
        assert.ok(Math.hypot(sx - cx, sz - cz) >= FADE_M, `${cam} 座 ${mine} → ${s} 距离不够`)
        assert.ok((sx - cx) * fx + (sz - cz) * fz >= FADE_M, `${cam} 座 ${mine} → ${s} 视轴深度不够`)
      }
    }
  }
  // 退回那张图的情形（前排外座 3，同凳 2 在 0.86 m）：同凳的人不进画面
  const crew3 = cabinCrew({ layout: { capacity: 24, car: 8, row: 2 }, seats: full.map(seat => ({ seat, kind: seat === 3 ? 'player' : 'npc', id: seat, group: -1 })) }, 3)
  const f3 = shotFrame(aimYaw(crew3, 3, full), 3, full, crew3)
  assert.ok(!f3.inFrame.includes(2) && !f3.fade.includes(2))
  // 旧算法（对着同排 + 后排中心）在这里会把同凳的人拍成网点
  const old = Math.atan2(-0.254 - 1.78, -1.257)
  assert.ok(shotFrame(old, 3, full, crew3).fade.includes(2))
})

test('合影对象：同舱只有一两个人 / 只有自己时的取舍', () => {
  const me = { seat: 5, kind: 'player' }
  // 只有同凳的人（太近）：拍不到合格对象 → 朝本舱中线中心，且画面里不能有网点
  const solo = [me, { seat: 4, kind: 'npc' }]
  const a = aimYaw(solo, 5)
  assert.deepEqual(shotFrame(a, 5, [4, 5], solo).fade, [])
  // 一个人：朝本舱中线中心（2° 网格内）
  const [cx, cz] = cabinCenter(5)
  const [mx, mz] = seatXZ(5)
  const center = Math.atan2(cx - mx, cz - mz)
  const alone = aimYaw([me], 5)
  assert.ok(Math.abs(Math.atan2(Math.sin(alone - center), Math.cos(alone - center))) <= Math.PI / 90 + 1e-9)
  // 过道对面两人：两人都清楚入镜
  const pair = [me, { seat: 6, kind: 'npc' }, { seat: 7, kind: 'remote' }]
  const f = shotFrame(aimYaw(pair, 5), 5, [5, 6, 7], pair)
  assert.deepEqual(f.fade, [])
  assert.deepEqual([...f.inFrame].sort((x, y) => x - y), [6, 7])
  // 优先看得到脸：后排座 5 的人放着前排背影不拍，转向同排
  const mixed = [me, { seat: 0, kind: 'npc' }, { seat: 1, kind: 'npc' }, { seat: 6, kind: 'npc' }, { seat: 7, kind: 'npc' }]
  const fm = shotFrame(aimYaw(mixed, 5), 5, [0, 1, 5, 6, 7], mixed)
  assert.ok(fm.inFrame.includes(6) && fm.inFrame.includes(7))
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
