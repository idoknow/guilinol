// 极限旋转（china.spin）玩法纯逻辑单测（12-10 重做）：停稳窗、抓拍顶点、倒数、举手计时、票根字样。
import assert from 'node:assert/strict'
import test from 'node:test'
import {SPIN_CYCLE_S, SPIN_RIG, spinState} from '../../lands/china/spec.ts'
import {TICKET_TEXT_MAX} from '../../../photo/ticket-api.ts'
import {
  BIG_SWING,
  SHOT_BEEP_S,
  SHOT_BEEPS,
  SPIN_BOARD_CLOSE,
  SPIN_START,
  SPIN_STOP,
  createSpinRideTally,
  pickShot,
  shotCount,
  shotDue,
  shotLine,
  shotPeaks,
  shotStamp,
  spinBoardWait,
  spinCycleStart,
  spinMoving,
  spinSeatCount,
  spinTau,
} from './gameplay.ts'

const C = SPIN_CYCLE_S

test('停稳窗：摆幅归零后才开、起摆前 4 s 关；窗内车盘不摆不转', () => {
  assert.ok(SPIN_BOARD_CLOSE < SPIN_START && SPIN_STOP < C)
  let open = 0
  for (let k = 0; k < C * 10; k++) {
    const t = 3 * C + k / 10
    if (spinMoving(t)) continue
    open += 0.1
    const a = spinState(t)
    const b = spinState(t + 0.1)
    assert.ok(Math.abs(a.phi) < 0.01, `t ${t} 摆角 ${a.phi}`)
    assert.ok(Math.abs(b.psi - a.psi) < 1e-6, `t ${t} 车盘还在转`)
  }
  assert.ok(Math.abs(open - (C - SPIN_STOP + SPIN_BOARD_CLOSE)) < 0.15, `窗长 ${open}`)
})

test('车在甩时一定 moving；等待秒数 = 到刹停的剩余', () => {
  for (let k = 0; k < C * 4; k++) {
    const t = 7 * C + k / 4
    const s = spinState(t)
    if (Math.abs(s.phi) > 0.02) assert.ok(spinMoving(t), `t ${t} 在摆却放行`)
    const w = spinBoardWait(t)
    if (spinMoving(t)) assert.ok(Math.abs(w - (SPIN_STOP - spinTau(t))) < 1e-9)
    else assert.equal(w, 0)
  }
  assert.ok(spinTau(-1) > 0 && spinTau(-1) < C)
  assert.equal(spinCycleStart(2 * C + 5), 2 * C)
})

test('抓拍顶点都在满摆峰值（|φ| ≈ maxPhi）', () => {
  for (const p of shotPeaks(5 * C + 20)) {
    const s = spinState(p)
    assert.ok(Math.abs(Math.abs(s.phi) - SPIN_RIG.maxPhi) < 0.02, `顶点 ${p} φ ${s.phi}`)
    assert.ok(spinMoving(p))
  }
})

test('pickShot：分数最低者；留够倒数；全不可选 = NaN', () => {
  const peaks = [10, 20, 30, 40]
  assert.equal(
    pickShot(peaks, 0, p => (p === 30 ? 0 : 1)),
    30,
  )
  assert.equal(
    pickShot(peaks, 0, () => 1),
    10,
    '并列取最早',
  )
  assert.equal(
    pickShot(peaks, 10 - SHOT_BEEP_S * SHOT_BEEPS + 0.01, () => 1),
    20,
    '来不及倒数的跳过',
  )
  assert.ok(Number.isNaN(pickShot(peaks, 50, () => 0)))
})

test('倒数：3 → 2 → 1 → 快门 0（保持 0.6 s）→ -1', () => {
  const T = 100
  const seq = []
  for (let k = -40; k <= 10; k++) {
    const c = shotCount(T + k / 10, T)
    if (seq[seq.length - 1] !== c) seq.push(c)
  }
  assert.deepEqual(seq, [-1, 3, 2, 1, 0, -1])
  assert.equal(shotCount(T, NaN), -1)
})

test('上客窗跨周期交界（tau 88 → 4）：窗内任一刻坐稳都选得出本趟满摆顶点', () => {
  const win = C - SPIN_STOP + SPIN_BOARD_CLOSE
  for (let k = 0; k <= win * 10; k++) {
    const t = 6 * C + SPIN_STOP + k / 10
    const shotT = pickShot(shotPeaks(t), t, () => 0)
    assert.ok(Number.isFinite(shotT), `tau ${spinTau(t).toFixed(1)} 坐稳选不出顶点（取到了刹停前那一趟）`)
    assert.ok(shotT - t > 40 && shotT - t < 60, `tau ${spinTau(t).toFixed(1)} 顶点在 ${(shotT - t).toFixed(1)} s 后`)
    assert.ok(Math.abs(Math.abs(spinState(shotT).phi) - SPIN_RIG.maxPhi) < 0.02)
  }
})

test('快门按到点触发：卡一帧跨过 0.6 s 的 0 窗口也照样按一次', () => {
  const T = 100
  const frames = (a, b) => Array.from({ length: Math.round((b - a) * 60) }, (_, i) => a + i / 60)
  const press = ts => {
    let done = false
    let n = 0
    for (const t of ts) {
      if (!done && shotDue(t, T)) {
        done = true
        n++
      }
    }
    return n
  }
  assert.equal(press(frames(T - 3, T + 2)), 1)
  const stall = [...frames(T - 3, T - 0.1), ...frames(T + 0.9, T + 2)]
  assert.ok(!stall.some(t => shotCount(t, T) === 0), '卡 1 s：shotCount 一帧 0 都没有')
  assert.equal(press(stall), 1)
  assert.equal(shotDue(T - 0.01, T), false)
  assert.equal(shotDue(T, NaN), false)
})

test('举手计时只算大摆；快照记手与摆角；reset 清零', () => {
  const tally = createSpinRideTally()
  const c0 = 4 * C
  for (let k = 0; k < 90 * 60; k++) tally.step(1 / 60, c0 + k / 60, true)
  let big = 0
  for (let k = 0; k < 90 * 60; k++) if (spinState(c0 + k / 60).amp >= BIG_SWING) big += 1 / 60
  assert.ok(Math.abs(tally.handsS - big) < 0.05, `${tally.handsS} vs ${big}`)
  assert.ok(tally.maxDeg > 57 && tally.maxDeg < 59)
  tally.step(5, c0 + 50, true)
  assert.ok(Math.abs(tally.handsS - big) < 0.05, '大 dt（切后台）不累计')
  tally.snap(shotPeaks(c0)[0], false)
  assert.equal(tally.shot.hands, false)
  assert.ok(tally.shot.deg >= 57)
  tally.reset()
  assert.equal(tally.handsS, 0)
  assert.equal(tally.shot, null)
})

test('票根字样不超票面限长', () => {
  const logs = [
    {handsS: 0, maxDeg: 0, shot: null},
    {handsS: 0.4, maxDeg: 58, shot: {hands: false, deg: 58}},
    {handsS: 61.7, maxDeg: 58, shot: {hands: true, deg: 58}},
  ]
  for (const log of logs) {
    assert.ok(shotLine(log).length <= TICKET_TEXT_MAX.line, shotLine(log))
    assert.ok(shotStamp(log).length <= TICKET_TEXT_MAX.stamp)
  }
  assert.match(shotLine(logs[2]), /双手离把 · 摆角 58° · 举手 62 秒/)
  assert.equal(shotStamp(logs[2]), '双手离把')
  assert.equal(spinSeatCount(false), 24)
  assert.equal(spinSeatCount(true), 12)
})
