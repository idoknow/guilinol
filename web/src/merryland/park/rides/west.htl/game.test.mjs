// 轰天雷 V4 运行曲线（timing.ts）+ 一趟玩法（game.ts）单测。
// 跑法：node --experimental-strip-types --test web/src/merryland/park/rides/west.htl/game.test.mjs
import assert from 'node:assert/strict'
import test from 'node:test'
import {
  HTL_CYCLE,
  HTL_DROP_S,
  HTL_END,
  HTL_HOLD_MAX,
  HTL_HOLD_MIN,
  HTL_RISE,
  htlDropAt,
  htlDropCrossed,
  htlFeel,
  htlHold,
  htlKin,
  htlLiftAt,
  htlMoving,
} from './timing.ts'
import { HTL_RAISE_NEED, HTL_SHOT_LAG, createHtlTrip, htlCallKind, htlCalls, htlLineAt } from './game.ts'

test('一轮 44 s：运转 ≈ 30 s，站台上下客 ≥ 14 s', () => {
  assert.equal(HTL_CYCLE, 44)
  assert.ok(HTL_END > 26 && HTL_END < 33, `HTL_END=${HTL_END}`)
  assert.ok(HTL_CYCLE - HTL_END >= 14, '装载窗太短')
})

test('升塔 11 s 慢慢上去、悬停每轮不同且在 2.6–5.2 s、推落约 2 s', () => {
  assert.equal(htlKin(0.01).stage, 'rise')
  assert.ok(htlLiftAt(HTL_RISE / 2) > 0.4 && htlLiftAt(HTL_RISE / 2) < 0.6)
  assert.ok(Math.abs(htlLiftAt(HTL_RISE + 0.05) - 1) < 1e-6)
  const holds = new Set()
  for (let k = 0; k < 40; k++) {
    const h = htlHold(k)
    assert.ok(h >= HTL_HOLD_MIN - 1e-9 && h <= HTL_HOLD_MAX + 1e-9, `k=${k} hold=${h}`)
    holds.add(Math.round(h * 10))
    assert.ok(Math.abs(htlDropAt(k) - (HTL_RISE + h)) < 1e-9)
  }
  assert.ok(holds.size >= 8, '悬停时长太单调')
  assert.ok(HTL_DROP_S > 1.6 && HTL_DROP_S < 2.5, `DROP_S=${HTL_DROP_S}`)
})

test('高度连续、有界、周期一致；运转结束回到 0', () => {
  for (let k = 0; k < 3; k++) {
    let prev = htlLiftAt(k * HTL_CYCLE)
    for (let c = 1 / 240; c < HTL_CYCLE; c += 1 / 240) {
      const t = k * HTL_CYCLE + c
      const l = htlLiftAt(t)
      assert.ok(Number.isFinite(l) && l >= -1e-9 && l <= 1 + 1e-9, `t=${t} lift=${l}`)
      assert.ok(Math.abs(l - prev) < 0.025, `t=${t.toFixed(3)} 高度跳变 ${(l - prev).toFixed(4)}`)
      prev = l
    }
    assert.equal(htlLiftAt(k * HTL_CYCLE + HTL_END + 0.5), 0)
    assert.equal(htlMoving(k * HTL_CYCLE + HTL_END - 0.5), true)
    assert.equal(htlMoving(k * HTL_CYCLE + HTL_END + 0.5), false)
  }
})

test('悬停中途假掉一下（< 0.5 m），之后才真放', () => {
  for (let k = 0; k < 6; k++) {
    const base = k * HTL_CYCLE + HTL_RISE
    const h = htlHold(k)
    const early = htlLiftAt(base + 0.1)
    const late = htlLiftAt(base + h - 0.05)
    assert.equal(early, 1)
    assert.ok(late < 1 && (1 - late) * 36 < 0.5, `k=${k} 假掉 ${((1 - late) * 36).toFixed(2)} m`)
    assert.equal(htlKin(base + h - 0.05).stage, 'hold')
    assert.equal(htlKin(base + h + 0.05).stage, 'drop')
  }
})

test('座上感受：落体失重（g < 0.1），刹车压座（g > 1.8），气炮弹起', () => {
  const k = 2
  const D = k * HTL_CYCLE + htlDropAt(k)
  assert.ok(htlFeel(D + HTL_DROP_S * 0.5).g < 0.1, `落体 g=${htlFeel(D + HTL_DROP_S * 0.5).g}`)
  assert.ok(htlFeel(D + HTL_DROP_S * 0.5).vel < -8, '落体速度不够')
  let maxG = 0
  const stages = new Set()
  for (let u = 0; u < 12; u += 1 / 60) {
    maxG = Math.max(maxG, htlFeel(D + u).g)
    stages.add(htlKin(D + u).stage)
  }
  assert.ok(maxG > 1.8, `刹车最大 g=${maxG}`)
  for (const s of ['drop', 'brake', 'pop', 'settle']) assert.ok(stages.has(s), `缺阶段 ${s}`)
})

test('htlDropCrossed：跨过「放」那一刻返回它；切后台大步长不补发', () => {
  const k = 5
  const D = k * HTL_CYCLE + htlDropAt(k)
  assert.ok(Math.abs(htlDropCrossed(D - 0.01, D + 0.01) - D) < 1e-9)
  assert.ok(Math.abs(htlDropCrossed(D - 0.01, D + 0.1, 0.05) - (D + 0.05)) < 1e-9)
  assert.ok(Number.isNaN(htlDropCrossed(D + 0.01, D + 0.02)))
  assert.ok(Number.isNaN(htlDropCrossed(D - 3, D + 3)))
  assert.ok(Number.isNaN(htlDropCrossed(D, D)))
})

test('塔顶报数：每轮最后一个数字（短 / 中悬停）正好落在「放」；长悬停数完还要干等', () => {
  const seen = new Set()
  for (let k = 0; k < 30; k++) {
    const kind = htlCallKind(k)
    seen.add(kind)
    const L = htlCalls(k)
    for (let i = 1; i < L.length; i++) assert.ok(L[i].at >= L[i - 1].at, `k=${k} 台词乱序`)
    for (const l of L) {
      assert.ok(l.at >= 0 && l.until <= HTL_END && l.until > l.at, `k=${k} 台词越界 ${l.text}`)
      assert.ok(l.text.length > 0 && l.text.length <= 12)
    }
    const counts = L.filter(l => l.count)
    assert.equal(counts.length, kind === 'two' ? 2 : 3)
    const D = htlDropAt(k)
    const last = counts[counts.length - 1].at
    if (kind === 'long') assert.ok(D - last >= 1.5, `k=${k} 长悬停要干等`)
    else assert.ok(Math.abs(D - last) < 1e-9, `k=${k} 最后一个数应落在放`)
    assert.ok(counts[0].at > HTL_RISE - 0.1, '没到顶就开始数')
  }
  assert.ok(seen.size === 3, `三种报法都要出现：${[...seen]}`)
  assert.equal(htlLineAt(1).text, '护肩压好——走了！')
  assert.equal(htlLineAt(NaN), null)
})

/** 模拟本机在座跑一轮：poseAt(c) 给每帧姿势。 */
function runTrip(k, poseAt, dt = 1 / 60, riding = () => true) {
  const trip = createHtlTrip()
  const ev = []
  for (let c = 0; c < HTL_CYCLE; c += dt) {
    trip.step(k * HTL_CYCLE + c, dt, riding(c), poseAt(c))
    for (let e = trip.take(); e; e = trip.take()) ev.push(e)
  }
  return { ev, st: trip.state() }
}

test('一趟：放后 0.3 s 抓拍一张；整段举手 → 举手到底', () => {
  const k = 7
  const D = htlDropAt(k)
  const { ev, st } = runTrip(k, () => 'raise')
  const shots = ev.filter(e => e.kind === 'shot')
  assert.equal(shots.length, 1)
  assert.ok(Math.abs(shots[0].t - (k * HTL_CYCLE + D + HTL_SHOT_LAG)) < 0.02)
  assert.equal(shots[0].pose, 'raise')
  const r = ev.filter(e => e.kind === 'raise')
  assert.equal(r.length, 1)
  assert.equal(r[0].ok, true)
  assert.ok(r[0].share >= HTL_RAISE_NEED)
  assert.equal(st.raised, true)
  assert.equal(st.phase, 'done')
})

test('一趟：扶杠不算；半路放手不算；放后再举不算', () => {
  const k = 3
  const D = htlDropAt(k)
  assert.equal(runTrip(k, () => 'hold').ev.find(e => e.kind === 'raise').ok, false)
  assert.equal(runTrip(k, c => (c < D + HTL_DROP_S * 0.5 ? 'raise' : 'hold')).ev.find(e => e.kind === 'raise').ok, false)
  assert.equal(runTrip(k, c => (c < D + HTL_DROP_S * 0.4 ? 'hold' : 'raise')).ev.find(e => e.kind === 'raise').ok, false)
  // 放前一直扶杠、放那一刻举起来：算
  assert.equal(runTrip(k, c => (c < D - 0.2 ? 'hold' : 'raise')).ev.find(e => e.kind === 'raise').ok, true)
})

test('一趟：没坐着不出事件；放之后才坐上（中途接入）不补发；30 fps 照样判', () => {
  assert.equal(runTrip(1, () => 'raise', 1 / 60, () => false).ev.length, 0)
  const k = 4
  const D = htlDropAt(k)
  assert.equal(runTrip(k, () => 'raise', 1 / 60, c => c > D + 0.5).ev.length, 0)
  const slow = runTrip(k, () => 'raise', 1 / 30)
  assert.equal(slow.ev.filter(e => e.kind === 'shot').length, 1)
  assert.equal(slow.ev.find(e => e.kind === 'raise').ok, true)
})

test('一趟：上客窗（上一轮尾巴）坐稳，下一轮落体照样判、只拍一张', () => {
  const k = 8
  const D = htlDropAt(k + 1)
  for (const sit of [HTL_END + 0.5, (HTL_END + HTL_CYCLE) / 2, HTL_CYCLE - 0.2]) {
    const trip = createHtlTrip()
    const ev = []
    for (let t = k * HTL_CYCLE + sit; t < (k + 1) * HTL_CYCLE + HTL_END; t += 1 / 60) {
      trip.step(t, 1 / 60, true, 'raise')
      for (let e = trip.take(); e; e = trip.take()) ev.push(e)
    }
    const shots = ev.filter(e => e.kind === 'shot')
    assert.equal(shots.length, 1, `c ${sit.toFixed(1)} 坐稳：抓拍 ${shots.length} 张`)
    assert.ok(Math.abs(shots[0].t - ((k + 1) * HTL_CYCLE + D + HTL_SHOT_LAG)) < 0.02)
    assert.equal(ev.filter(e => e.kind === 'raise').length, 1)
    assert.equal(ev.find(e => e.kind === 'raise').ok, true)
  }
})

test('一趟：卡顿（截图 / 切后台）不吞举手到底，也补拍', () => {
  const k = 5
  const D = htlDropAt(k)
  const B = k * HTL_CYCLE
  // 放后卡 0.8 s 才来下一帧
  const run = gaps => {
    const trip = createHtlTrip()
    const ev = []
    let prev = 0
    for (const c of gaps) {
      trip.step(B + c, c - prev, true, 'raise')
      prev = c
      for (let e = trip.take(); e; e = trip.take()) ev.push(e)
    }
    return ev
  }
  const frames = (a, b) => Array.from({ length: Math.round((b - a) * 60) }, (_, i) => a + i / 60)
  const stall = run([...frames(D - 1, D + 0.2), ...frames(D + 1, D + HTL_DROP_S + 1)])
  assert.equal(stall.find(e => e.kind === 'raise').ok, true)
  assert.equal(stall.filter(e => e.kind === 'shot').length, 1)
  // 整段落体被一帧跳过
  const skip = run([...frames(D - 1, D - 0.05), ...frames(D + HTL_DROP_S + 0.4, D + HTL_DROP_S + 1)])
  assert.equal(skip.find(e => e.kind === 'raise').ok, true)
  assert.equal(skip.filter(e => e.kind === 'shot').length, 1)
})

test('一趟：落体中途下座（被踢回 idle）不判、不拍第二张；reset 清空', () => {
  const k = 6
  const D = htlDropAt(k)
  const { ev } = runTrip(k, () => 'raise', 1 / 60, c => c < D + 1)
  assert.equal(ev.filter(e => e.kind === 'raise').length, 0)
  assert.ok(ev.filter(e => e.kind === 'shot').length <= 1)
  const trip = createHtlTrip()
  trip.step(k * HTL_CYCLE + D + 0.1, 1 / 60, true, 'raise')
  trip.reset()
  assert.equal(trip.take(), null)
  assert.equal(trip.state().phase, 'idle')
  assert.equal(trip.state().shots, 0)
})
