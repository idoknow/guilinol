// 梦幻旅程 V2 同车厢打卡：站点 / 过点时刻（6 节车厢都按序过 5 站）/ 打卡判定 / NPC 自动打 / 计数 / 成就 / toast。
import assert from 'node:assert/strict'
import test from 'node:test'
import * as THREE from 'three'
import { CART_GAP, CART_SEATS, JOURNEY_CARS, leadS, PARK_S, RIDE_S, TrackPath } from './seat.ts'
import { SEAT_LAYOUT } from '../../life/ride-groups.ts'
import { ACH_CREW, ACH_STAMP, arcOf, crossTau, LOCK_S, NPC_RATE, PRE_S, StampRound, STOPS, stampAwards, stampHud, stampToast, WIN_HI, WIN_LO } from './stamp.ts'

// journeyTrack() 同式（片区 rides.ts 依赖浏览器模块，照抄点列；与 journey.test.mjs 同）
const Y = 0.3
const arc = (cx, cz, r, a0, a1, n) => Array.from({ length: n + 1 }, (_, i) => {
  const a = a0 + ((a1 - a0) * i) / n
  return [cx + Math.sin(a) * r, Y, cz + Math.cos(a) * r]
})
const raw = [[9.0, Y, 2.4], ...arc(-10, 1.2, 1.2, 0, -Math.PI, 6), ...arc(8.2, -1.2, 1.2, 0, Math.PI, 6), ...arc(-10, -3.5, 1.1, 0, -Math.PI, 6), ...arc(10.4, -3.8, 0.8, Math.PI, Math.PI / 2, 3), ...arc(10.4, 1.6, 0.8, Math.PI / 2, 0, 3)]
const TRACK = new TrackPath(raw.filter((q, i) => i === 0 || Math.hypot(q[0] - raw[i - 1][0], q[2] - raw[i - 1][2]) > 1e-3))
const L = TRACK.length
const RUN = { start: 0, dep: 1.2, end: RIDE_S - 1.2 }
const sAt = car => tau => (tau >= RUN.end ? PARK_S + L : leadS(RUN, tau, L)) - car * CART_GAP
const stopS = STOPS.map(s => arcOf(TRACK.pts, TRACK.acc, s.at[0], s.at[1]))
const crossOf = car => stopS.map(s => crossTau(sAt(car), s, L, 0, RUN.end))

test('分座布局与编组一致：梦幻旅程一节 = CART_SEATS 座、两排', () => {
  assert.equal(SEAT_LAYOUT['west.journey'].car, CART_SEATS)
  assert.equal(SEAT_LAYOUT['west.journey'].row, 2)
})

test('5 站：过点在车道上、小灯在低岩墙顶、名字不重', () => {
  assert.equal(STOPS.length, 5)
  assert.equal(new Set(STOPS.map(s => s.name)).size, 5)
  for (const [i, s] of STOPS.entries()) {
    const at = TRACK.at(stopS[i], new THREE.Vector3())
    assert.ok(Math.hypot(at.x - s.at[0], at.z - s.at[1]) < 1e-6, `${s.name} 过点在轨道上`)
    assert.equal(s.lamp[1], 1.0)
    assert.ok([1.2, -1.2, -3.5].includes(s.lamp[2]), `${s.name} 灯在岩墙线上`)
    assert.ok(Math.abs(s.lamp[0] - s.at[0]) < 1e-9, `${s.name} 灯就在过点旁`)
    assert.ok(Math.abs(s.lamp[2] - s.at[1]) <= 1.2 + 1e-9, `${s.name} 灯贴着本车道`)
  }
})

test('过点时刻：6 节车厢每节都在发车后、到站前各过 5 站一次，窗不重叠、灯有提前量', () => {
  for (let car = 0; car < JOURNEY_CARS; car++) {
    const c = crossOf(car)
    assert.ok(c.every(Number.isFinite), `car ${car} 全部经过：${c}`)
    const sorted = [...c].sort((a, b) => a - b)
    assert.ok(sorted[0] - PRE_S + WIN_LO > RUN.dep, `car ${car} 第一站灯在发车后才亮：${sorted[0]}`)
    assert.ok(sorted[4] + WIN_HI < RUN.end, `car ${car} 最后一站在到站前`)
    for (let i = 1; i < 5; i++) assert.ok(sorted[i] - sorted[i - 1] > WIN_HI - WIN_LO + 0.5, `car ${car} 窗不重叠：${sorted}`)
    const r = new StampRound(c, [{ role: 'me', group: 1 }], 1)
    assert.deepEqual(r.order.map(i => c[i]), sorted)
  }
  // 每节都按 峡谷 → 星穹 → 火车头 → 金堆 → 宝箱 的顺序过（站都不在停站压着的 A 道上）
  for (const car of [0, 5]) assert.deepEqual(new StampRound(crossOf(car), [{ role: 'me', group: 1 }], 1).order, [0, 1, 2, 3, 4])
})

const CROSS = [10, 14, 20, 26, 31]
const ME = { role: 'me', group: 1 << 30 }

test('打卡判定：窗内 hit、重按 again、窗外 early 并短锁、窗关记错过', () => {
  const r = new StampRound(CROSS, [ME, { role: 'empty', group: -1 }], 7)
  assert.equal(r.press(5), 'early')
  assert.equal(r.press(5 + LOCK_S - 0.01), 'none', '短锁内不响应')
  assert.equal(r.press(10 + WIN_LO - 0.01), 'early', '窗开前一点点也算早')
  assert.equal(r.press(10 + WIN_LO + LOCK_S + 0.02), 'hit', '锁过了、窗还开着')
  assert.equal(r.press(10 + WIN_HI - 0.05), 'again')
  assert.equal(r.openAt(10), 0)
  assert.equal(r.openAt(12), -1)
  r.advance(14 + WIN_HI + 0.01)
  assert.equal(r.cells[1], 2, '第 2 站没按 → 错过')
  assert.equal(r.press(20 + WIN_HI), 'hit', '窗右沿还算')
  r.advance(40)
  assert.ok(r.done)
  assert.equal(r.hits(0), 2)
  assert.equal(r.car, 2)
  assert.deepEqual([...r.cells.slice(5)], [0, 0, 0, 0, 0], '空座不记')
  const res = r.result()
  assert.deepEqual([res.mine, res.n, res.car, res.carMax], [2, 5, 2, 5])
})

test('灯态：未到灭 → 提前 PRE_S 渐亮 → 窗开 → 打上 / 错过', () => {
  const r = new StampRound(CROSS, [ME], 1)
  const open = CROSS[0] + WIN_LO
  assert.equal(r.lamp(0, open - PRE_S - 0.1).s, 0)
  const pre = r.lamp(0, open - PRE_S / 2)
  assert.equal(pre.s, 1)
  assert.ok(Math.abs(pre.k - 0.5) < 1e-9)
  assert.equal(r.lamp(0, CROSS[0]).s, 2)
  r.press(CROSS[0])
  assert.equal(r.lamp(0, CROSS[0] + 5).s, 3)
  assert.equal(r.lamp(1, CROSS[1] + WIN_HI + 0.1).s, 4)
})

test('同车 NPC：各自命中率在范围内，只在窗内自动打，平均命中接近命中率', () => {
  let hits = 0
  let total = 0
  let rateSum = 0
  for (let seed = 1; seed <= 400; seed++) {
    const seats = [ME, { role: 'npc', group: 3 }, { role: 'npc', group: 3 }, { role: 'empty', group: -1 }]
    const r = new StampRound(CROSS, seats, seed)
    for (const k of [1, 2]) {
      assert.ok(r.rates[k] >= NPC_RATE[0] && r.rates[k] <= NPC_RATE[1])
      rateSum += r.rates[k]
      for (let i = 0; i < 5; i++) {
        const at = r.npcAt[k * 5 + i]
        if (Number.isFinite(at)) assert.ok(at >= CROSS[i] + WIN_LO && at <= CROSS[i] + WIN_HI)
      }
    }
    // 窗开之前一个都没打
    r.advance(CROSS[0] + WIN_LO - 0.01)
    assert.equal(r.car, 0)
    const lit = []
    for (let t = 0; t <= 40; t += 0.05) lit.push(...r.advance(t))
    assert.equal(lit.length, r.car)
    for (const k of [1, 2]) {
      hits += r.hits(k)
      total += 5
      for (let i = 0; i < 5; i++) assert.notEqual(r.cells[k * 5 + i], 0, '窗关后 NPC 格不是打上就是错过')
    }
    assert.deepEqual([...r.cells.slice(15)], [0, 0, 0, 0, 0])
  }
  const rate = hits / total
  assert.ok(Math.abs(rate - rateSum / 800) < 0.04, `平均命中 ${rate}`)
})

test('成就：本人全中 → 一站不落；同组 ≥2 真人全员全中 → 同车好友；有一人漏 → 没有同车好友', () => {
  assert.deepEqual(stampAwards(5, 5, 1, 1), [ACH_STAMP])
  assert.deepEqual(stampAwards(4, 5, 1, 0), [])
  assert.deepEqual(stampAwards(5, 5, 2, 2), [ACH_CREW, ACH_STAMP])
  assert.deepEqual(stampAwards(5, 5, 2, 1), [ACH_STAMP])
  assert.deepEqual(stampAwards(0, 0, 1, 1), [])
  // 联机同组真人走 pressSeat；不同组的真人不算进同车好友
  const seats = [ME, { role: 'real', group: 1 << 30 }, { role: 'real', group: 9 }, { role: 'npc', group: 9 }]
  const r = new StampRound(CROSS, seats, 3)
  for (const c of CROSS) {
    assert.equal(r.press(c), 'hit')
    assert.equal(r.press(c, 1), 'hit')
  }
  r.advance(40)
  const res = r.result()
  assert.equal(res.real, 2)
  assert.equal(res.realFull, 2)
  assert.deepEqual(res.awards, [ACH_CREW, ACH_STAMP])
  assert.equal(res.carMax, 20)
  const s = stampToast(res)
  assert.ok(s.includes('5/5') && s.includes(`${res.car}/20`) && s.includes('同车好友'), s)
  assert.ok(!s.includes('\n'))
})

test('HUD：提示站名、窗开按 F、打上了、全程结束给总数', () => {
  const r = new StampRound(CROSS, [ME], 1)
  assert.match(stampHud(r, 2), /按 F 打卡/)
  assert.match(stampHud(r, CROSS[0] + WIN_LO - 0.5), /峡谷.*准备 F/)
  assert.match(stampHud(r, CROSS[0]), /F 打卡 · 峡谷/)
  r.press(CROSS[0])
  assert.match(stampHud(r, CROSS[0] + 0.1), /打上了 · 峡谷/)
  r.advance(40)
  assert.match(stampHud(r, 40), /你 1\/5 · 车厢 1\/5/)
})
