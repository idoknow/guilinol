// 神马影院 2.0 剧作五幕时间轴 + 御风穿云：幕连续性、破壁脉冲、光环表、自动巡航 vs 主动操控、边界不 NaN。
import assert from 'node:assert/strict'
import test from 'node:test'
import {
  RING_COUNT, RING_HIT_R, RING_T0, RING_T1, WIND_RINGS, WIND_SEED, WindFlight,
  actAt, activeRingsView, isSteerWindow, makeRings,
} from './flight.ts'

const DT = 1 / 60
const noNaN = o => {
  for (const [k, v] of Object.entries(o)) assert.ok(!Number.isNaN(v), `${k} 是 NaN`)
}

test('五幕时间轴：边界连续、u 单调 0..1、越界与 NaN 钉住', () => {
  const bounds = [0, 9.5, 15.5, 21.5, 29.6, 40]
  const names = ['序幕·卷轴初启', '一幕·烟雨漓江', '二幕·天马破壁', '三幕·九霄穿云', '终幕·万灯满堂彩']
  for (let i = 0; i < 5; i++) {
    const a = actAt(bounds[i])
    assert.equal(a.id, i)
    assert.equal(a.name, names[i])
    assert.equal(a.t0, bounds[i])
    assert.equal(a.t1, bounds[i + 1])
    assert.equal(a.u, 0, '幕起点 u=0')
    const mid = actAt((bounds[i] + bounds[i + 1]) / 2)
    assert.equal(mid.id, i)
    assert.ok(mid.u > 0.49 && mid.u < 0.51)
    assert.ok(mid.intensity > 0 && mid.intensity <= 1)
  }
  assert.equal(actAt(40).id, 4)
  assert.equal(actAt(40).u, 1)
  assert.equal(actAt(-5).id, 0)
  assert.equal(actAt(-5).u, 0)
  assert.equal(actAt(999).id, 4)
  assert.equal(actAt(999).u, 1)
  noNaN(actAt(NaN))
  // 全程扫描：id 不减、u 合法、无 NaN
  let prev = -1
  for (let t = 0; t <= 40.001; t += 0.05) {
    const a = actAt(t)
    assert.ok(a.id >= prev)
    prev = a.id
    assert.ok(a.u >= 0 && a.u <= 1)
    noNaN(a)
  }
})

test('portalPulse：只在 14.2–16.0 平滑脉冲 0→1→0', () => {
  assert.equal(actAt(14.2).portalPulse, 0)
  assert.equal(actAt(16.0).portalPulse, 0)
  assert.equal(actAt(10).portalPulse, 0)
  assert.equal(actAt(20).portalPulse, 0)
  const peak = actAt(15.1).portalPulse
  assert.ok(peak > 0.99, `峰值 ${peak}`)
  let up = 0
  for (let t = 14.2; t <= 15.1; t += 0.02) {
    const p = actAt(t).portalPulse
    assert.ok(p >= up - 1e-9, '前半程单调升')
    up = p
  }
  let down = 1
  for (let t = 15.1; t <= 16.0; t += 0.02) {
    const p = actAt(t).portalPulse
    assert.ok(p <= down + 1e-9, '后半程单调降')
    down = p
  }
})

test('光环表：固定种子 8 环、时刻与坐标范围、可复现', () => {
  assert.equal(WIND_RINGS.length, RING_COUNT)
  assert.deepEqual(makeRings(WIND_SEED), WIND_RINGS, '同种子同表')
  assert.notDeepEqual(makeRings(WIND_SEED + 1), WIND_RINGS)
  assert.equal(WIND_RINGS[0].t, RING_T0)
  assert.ok(Math.abs(WIND_RINGS[RING_COUNT - 1].t - RING_T1) < 1e-9)
  for (let i = 0; i < RING_COUNT; i++) {
    const r = WIND_RINGS[i]
    assert.equal(r.index, i)
    if (i > 0) assert.ok(r.t > WIND_RINGS[i - 1].t, '时刻升序')
    assert.ok(r.x >= -0.68 && r.x <= 0.68, `x ${r.x}`)
    assert.ok(r.y >= -0.35 && r.y <= 0.42, `y ${r.y}`)
    assert.ok(r.radius >= RING_HIT_R)
    noNaN(r)
  }
})

test('isSteerWindow：9.5–30.2 闭区间', () => {
  assert.equal(isSteerWindow(9.5), true)
  assert.equal(isSteerWindow(30.2), true)
  assert.equal(isSteerWindow(9.49), false)
  assert.equal(isSteerWindow(30.21), false)
  assert.equal(isSteerWindow(0), false)
})

/** 跑完整场：steerFn(t, flight) 返回 [ax, ay]。 */
function run(steerFn, flight = new WindFlight()) {
  const passedAll = []
  const perfectAll = []
  let maxRoll = 0
  for (let t = 0; t <= 40; t += DT) {
    const [ax, ay] = steerFn(t, flight)
    const r = flight.step(DT, t, ax, ay)
    passedAll.push(...r.passed)
    perfectAll.push(...r.perfect)
    maxRoll = Math.max(maxRoll, Math.abs(flight.roll))
    assert.ok(Math.abs(flight.steerX) <= 1 + 1e-9)
    assert.ok(Math.abs(flight.steerY) <= 0.7 + 1e-9)
    assert.ok(Math.abs(flight.roll) <= 0.6 + 1e-9)
    assert.ok(Number.isFinite(flight.steerX) && Number.isFinite(flight.steerY) && Number.isFinite(flight.roll))
    if (r.activeRing) assert.ok(r.activeRing.progress >= 0 && r.activeRing.progress <= 1)
  }
  return { flight, passedAll, perfectAll, maxRoll }
}

test('自动巡航：不按键也能蹭到几个环，但吃不满（留主动操控空间）', () => {
  const { flight, passedAll } = run(() => [0, 0])
  assert.equal(flight.resolvedCount, RING_COUNT)
  assert.ok(flight.hits < RING_COUNT, `自动巡航全中了（${flight.hits}），主动操控没有爽感空间`)
  assert.ok(flight.hits >= 1, '自动巡航一个都蹭不到也太挫败')
  assert.equal(passedAll.length, flight.hits)
  assert.ok(flight.perfects <= flight.hits)
})

test('主动操控： proportional 控制器可以 8 环全穿、绝大多数完美', () => {
  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v))
  const steer = (t, f) => {
    const next = WIND_RINGS.find(r => r.t > t)
    if (!next || !isSteerWindow(t)) return [0, 0]
    return [clamp((next.x - f.steerX) * 6, -1, 1), clamp((next.y - f.steerY) * 6, -1, 1)]
  }
  const { flight, passedAll, perfectAll, maxRoll } = run(steer)
  assert.equal(flight.hits, RING_COUNT, '主动操控应能全穿')
  assert.deepEqual(passedAll, [0, 1, 2, 3, 4, 5, 6, 7], '按下标顺序穿过')
  assert.ok(flight.perfects >= 6, `完美 ${flight.perfects} 太少`)
  assert.equal(perfectAll.length, flight.perfects)
  assert.ok(maxRoll > 0.05, '操控过程产生压弯倾角')
})

test('判定半径：恰好 RING_HIT_R 算穿、超出不算、55% 内完美', () => {
  const ring = { index: 0, t: 10, x: 0.5, y: 0, radius: 0.5 }
  const at = (x, y) => {
    const f = new WindFlight([ring])
    f.steerX = x
    f.steerY = y
    return f.step(0, 10, 0, 0) // dt=0 不推进位置，只判定
  }
  assert.deepEqual(at(0.5, 0).perfect, [0], '正中心完美')
  assert.deepEqual(at(0.5 + RING_HIT_R * 0.55, 0).perfect, [0], '恰好 55% 完美')
  const edge = at(0.5 + RING_HIT_R, 0)
  assert.deepEqual(edge.passed, [0], '恰好命中半径算穿')
  assert.deepEqual(edge.perfect, [])
  const miss = at(0.5 + RING_HIT_R + 0.001, 0)
  assert.deepEqual(miss.passed, [])
  assert.deepEqual(miss.perfect, [])
})

test('step 边界：dt=0 / NaN 输入不 NaN、环只结算一次、大跳步全结算', () => {
  const f = new WindFlight()
  const r0 = f.step(0, 12, 0, 0)
  noNaN({ x: f.steerX, y: f.steerY, roll: f.roll })
  assert.ok(Array.isArray(r0.passed))
  f.step(NaN, NaN, NaN, NaN)
  noNaN({ x: f.steerX, y: f.steerY, roll: f.roll })
  f.step(-1, 12, 5, -5) // 非法 dt 不推进、输入夹取
  assert.ok(Math.abs(f.steerX) <= 1)
  // 大跳步：一步从 0 到 40，8 环全结算；再 step 不重复计数
  const g = new WindFlight()
  const big = g.step(0.1, 40, 0, 0)
  assert.equal(g.resolvedCount, RING_COUNT)
  assert.ok(big.passed.length <= RING_COUNT)
  const again = g.step(DT, 40.5, 0, 0)
  assert.deepEqual(again.passed, [])
  assert.deepEqual(again.perfect, [])
  assert.equal(g.done, true)
  assert.equal(g.hits, big.passed.length)
})

test('activeRing 与 activeRingsView：最多 3 个、progress 0..1、演完为空', () => {
  const f = new WindFlight()
  const early = f.step(DT, 0, 0, 0)
  assert.equal(early.activeRing, null, '第一环还远不给提示')
  const near = f.step(DT, WIND_RINGS[0].t - 1, 0, 0)
  assert.equal(near.activeRing.index, 0)
  assert.ok(near.activeRing.progress > 0 && near.activeRing.progress < 1)
  for (let t = 0; t <= 40; t += 0.25) {
    const v = activeRingsView(t)
    assert.ok(v.length <= 3)
    for (const r of v) {
      assert.ok(r.progress >= 0 && r.progress <= 1)
      assert.ok(WIND_RINGS[r.index].t >= t)
      noNaN(r)
    }
    for (let i = 1; i < v.length; i++) assert.ok(v[i].index > v[i - 1].index)
  }
  assert.deepEqual(activeRingsView(RING_T1 + 0.01), [])
  assert.deepEqual(activeRingsView(NaN).length <= 3, true)
  const mid = activeRingsView(12)
  assert.ok(mid.length >= 2 && mid[0].progress > 0)
})