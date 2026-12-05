import assert from 'node:assert/strict'
import test from 'node:test'
import {
  ARCH_LEAD, ARCH_T, ARM, GRAB_CD, HELM, HULL_HL, HULL_HW, LAYOUT, SEED, SWEEP,
  createHaul, crewRate, layoutPearls, leanOf, mineGoalOf, sOfPhase, seatLat, seatRow, seatSide, steerSpan, stepHelm, targetOf, worldOf,
} from './haul.ts'

/** 直水道：沿 +z 60 m，相位 u = 30 + s / 2；[5, 50] 可偏 ±1.5，珠子可放 ±2。 */
function straight({ cap = 1.5, edge = 2, arch = 40 } = {}) {
  const s = [], u = [], capL = [], capR = [], edgeL = [], edgeR = [], x = [], y = [], z = [], rx = [], rz = []
  for (let i = 0; i <= 600; i++) {
    const si = i / 10
    const c = si >= 5 && si <= 50 ? cap : 0
    s.push(si); u.push(30 + si / 2); capL.push(c); capR.push(c); edgeL.push(edge); edgeR.push(edge)
    x.push(0); y.push(0); z.push(si); rx.push(-1); rz.push(0)
  }
  return { s, u, capL, capR, edgeL, edgeR, x, y, z, rx, rz, arch }
}
const uOf = s => 30 + s / 2

/** 把船从 s0 推到 s1（相位按弧长换算），每帧 dt，轴 ax（可给函数）。 */
function run(h, s0, s1, ax = 0, dt = 1 / 30) {
  for (let s = s0; s <= s1 + 1e-9; s += dt * 2) h.step(dt, uOf(s), typeof ax === 'function' ? ax(h) : ax)
}

test('偏航：有惯性、有上限，松手回中，上限收窄时贴边', () => {
  const h = { lat: 0, v: 0 }
  stepHelm(h, 1, 0.1, 1.5, 1.5)
  assert.ok(h.lat > 0 && h.lat < 0.06, `0.1 s 只挪一点（惯性）：${h.lat}`)
  let peak = 0
  for (let i = 0; i < 120; i++) {
    stepHelm(h, 1, 1 / 30, 1.5, 1.2)
    peak = Math.max(peak, h.lat)
    assert.ok(Math.abs(h.v) <= HELM.maxV + 1e-9)
  }
  assert.equal(peak, 1.2, '推满贴右上限、不越界')
  assert.equal(h.lat, 1.2)
  for (let i = 0; i < 120; i++) stepHelm(h, 0, 1 / 30, 1.5, 1.2)
  assert.ok(Math.abs(h.lat) < 0.08, `松手 4 s 回中：${h.lat}`)
  for (let i = 0; i < 60; i++) {
    stepHelm(h, -1, 1 / 30, 0.8, 1.2)
    assert.ok(h.lat >= -0.8 - 1e-9)
  }
  // 上限突然收到 0.25（进导流槽）：立刻贴到 0.25 内，横速不朝外
  stepHelm(h, -1, 1 / 30, 0.25, 0.25)
  assert.equal(h.lat, -0.25)
  assert.ok(h.v >= 0)
  for (let i = 0; i < 300; i++) stepHelm(h, 0, 1 / 30, 0, 0)
  assert.equal(h.lat, 0)
  assert.ok(Math.abs(leanOf({ lat: 0, v: 99 })) <= HELM.leanMax)
  assert.ok(leanOf({ lat: 0, v: 1 }) > 0)
})

test('航线换算：码头 / 白槽里不在航线上，过终点夹末端', () => {
  const r = straight()
  assert.ok(Number.isNaN(sOfPhase(r, 10)))
  assert.ok(Number.isNaN(sOfPhase(r, 0)))
  assert.equal(sOfPhase(r, 30), 0)
  assert.ok(Math.abs(sOfPhase(r, 40) - 20) < 1e-9)
  assert.equal(sOfPhase(r, 99), 60)
  const [wx, wz] = worldOf(r, 12, 1)
  assert.ok(Math.abs(wx + 1) < 1e-9 && Math.abs(wz - 12) < 1e-9, '右偏 = 沿右向量')
  assert.deepEqual(steerSpan(r), [5, 50])
})

test('布局：固定种子同一套；首串走中道，之后换道；都在可扫到的水里', () => {
  const r = straight({ cap: 0.6, edge: 2 })
  const a = layoutPearls(r)
  assert.deepEqual(layoutPearls(r, SEED), a)
  assert.notDeepEqual(layoutPearls(r, SEED + 1).map(p => p.lat), a.map(p => p.lat))
  assert.ok(a.length >= 9 && a.length % LAYOUT.per === 0)
  for (let k = 0; k < LAYOUT.per; k++) assert.equal(a[k].lat, 0)
  for (let g = LAYOUT.per; g < a.length; g += LAYOUT.per) {
    assert.notEqual(a[g].lat, a[g - LAYOUT.per].lat, '相邻两串不同道')
  }
  for (const p of a) {
    assert.ok(p.s >= 5 + LAYOUT.lead - 1e-9 && p.s <= r.arch - LAYOUT.tail + 1e-9)
    assert.ok(Math.abs(p.lat) <= 0.6 + HULL_HW + 1e-9, '满舵船身能扫到')
  }
})

test('船身扫珠：居中只扫中道；打舵才扫到偏道；不在航线上不拾', () => {
  const r = straight()
  const pearls = [{ s: 10, lat: 0 }, { s: 20, lat: 1.6 }, { s: 30, lat: -1.6 }]
  const idle = createHaul({ route: r, slot: 5, pearls })
  idle.step(1, 10, 1)
  assert.equal(idle.on, false)
  assert.equal(idle.helm.lat, 0, '码头上不接轴')
  run(idle, 0, 45)
  assert.deepEqual([...idle.owner], [5, -1, -1])
  assert.equal(idle.total(), 1)
  assert.equal(idle.mine(), 1)
  const pilot = createHaul({ route: r, slot: 5, pearls })
  run(pilot, 0, 45, h => {
    const next = pearls.find((p, i) => h.owner[i] < 0 && p.s > h.s - HULL_HL)
    return next ? Math.sign(next.lat - h.helm.lat) * Math.min(1, Math.abs(next.lat - h.helm.lat) * 3) : 0
  })
  assert.equal(pilot.total(), 3)
  assert.equal(pilot.mine(), 3)
  assert.deepEqual(pilot.log.map(p => p.i), [0, 1, 2])
  assert.ok(pilot.log.every(p => p.me))
})

test('同船 NPC：自己那舷船边带、按命中率捞；全船 = 玩家 + NPC', () => {
  assert.equal(seatSide(0), 1)
  assert.equal(seatSide(3), -1)
  assert.equal(seatLat(0), 0.67)
  assert.equal(seatRow(0), 1.4)
  assert.ok(Math.abs(seatRow(12) + 1.75) < 1e-9)
  const r = straight()
  const band = SWEEP + ARM / 2
  const pearls = [{ s: 10, lat: band }, { s: 14, lat: -band }, { s: 18, lat: 0 }, { s: 22, lat: band }]
  const sure = createHaul({ route: r, slot: 5, pearls, crew: [{ seat: 0, rate: 1 }, { seat: 4, rate: 1 }] })
  run(sure, 0, 45)
  assert.equal(sure.owner[0], 0, '右舷前排先捞')
  assert.equal(sure.owner[1], -1, '左舷没 NPC，没人捞')
  assert.equal(sure.owner[2], 5, '中道船身扫，记玩家')
  assert.equal(sure.owner[3], 0)
  assert.equal(sure.total(), 3)
  assert.equal(sure.mine(), 1)
  assert.equal(sure.result().crew, 2)
  const never = createHaul({ route: r, slot: 5, pearls, crew: [{ seat: 0, rate: 0 }] })
  run(never, 0, 45)
  assert.equal(never.total(), 1)
  // 自己的座号不会被当 NPC
  assert.equal(createHaul({ route: r, slot: 0, pearls, crew: [{ seat: 0, rate: 1 }] }).crew.length, 0)
  for (let seat = 0; seat < 16; seat++) {
    const k = crewRate(123, seat)
    assert.ok(k >= 0.35 && k < 0.7)
  }
})

test('F 捞船边：自己那排、自己那舷够得着才捞，0.4 s 冷却', () => {
  const r = straight()
  const pearls = [{ s: 20, lat: 1.3 }, { s: 20.6, lat: 1.4 }, { s: 20, lat: -1.3 }]
  const h = createHaul({ route: r, slot: 0, pearls }) // 右舷前排
  assert.equal(h.grab(), false, '没上航线')
  run(h, 0, 15)
  assert.equal(h.grab(), false, '还够不着')
  run(h, 15, 20 - seatRow(0))
  assert.equal(h.grab(), true)
  assert.equal(h.owner[0], 0)
  assert.equal(h.grab(), false, '冷却')
  h.step(GRAB_CD + 0.01, uOf(h.s), 0)
  assert.equal(h.grab(), true)
  assert.equal(h.owner[1], 0)
  h.step(GRAB_CD + 0.01, uOf(h.s), 0)
  assert.equal(h.grab(), false, '左舷那颗归不到右舷座位')
  assert.equal(h.mine(), 2)
})

test('达标与成就：全船够数开水门；自己拾够才算满载而归', () => {
  assert.equal(targetOf(18), 11)
  assert.equal(mineGoalOf(18), 8)
  const r = straight()
  const centre = Array.from({ length: 18 }, (_, i) => ({ s: 6 + i * 1.8, lat: i < 12 ? 0 : 1.3 }))
  const solo = createHaul({ route: r, slot: 9, pearls: centre })
  run(solo, 0, 60)
  assert.deepEqual(solo.result(), { n: 18, total: 12, mine: 12, crew: 0, target: 11, reached: true, haul: true })
  const crewHeavy = Array.from({ length: 18 }, (_, i) => ({ s: 6 + i * 1.8, lat: i < 5 ? 0 : SWEEP + 0.2 }))
  const team = createHaul({ route: r, slot: 9, pearls: crewHeavy, crew: [{ seat: 0, rate: 1 }] })
  run(team, 0, 60)
  const res = team.result()
  assert.equal(res.reached, true)
  assert.equal(res.mine, 5)
  assert.equal(res.haul, false, '只靠 NPC 够数不给成就')
  const few = createHaul({ route: r, slot: 9, pearls: centre.map((p, i) => (i < 9 ? p : { ...p, lat: 1.6 })) })
  run(few, 0, 60)
  assert.equal(few.result().reached, false)
  assert.equal(few.spray(), null)
})

test('水门：够数且到水门前 ARCH_LEAD 米才喷，喷 ARCH_T 秒', () => {
  const r = straight({ arch: 40 })
  const pearls = Array.from({ length: 12 }, (_, i) => ({ s: 6 + i, lat: 0 }))
  const h = createHaul({ route: r, slot: 0, pearls })
  run(h, 0, r.arch - ARCH_LEAD - 1)
  assert.equal(h.reached(), true)
  assert.equal(h.spray(), null, '还没到水门前')
  run(h, r.arch - ARCH_LEAD - 1, r.arch - ARCH_LEAD + 0.5)
  const k = h.spray()
  assert.ok(k !== null && k >= 0 && k < 1)
  h.step(ARCH_T, uOf(h.s + 0.1), 0)
  assert.equal(h.spray(), null, '喷完收')
  // 过了水门才够数：不喷
  const late2 = createHaul({ route: r, slot: 0, pearls: Array.from({ length: 12 }, (_, i) => ({ s: r.arch + 0.5 + i * 0.3, lat: 0 })) })
  run(late2, 0, r.arch + 8)
  assert.equal(late2.reached(), true)
  assert.equal(late2.spray(), null, '过了水门才够数不喷')
})
