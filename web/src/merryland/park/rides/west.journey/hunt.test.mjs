// 梦幻旅程星髓探照：靶标分布 / 隐藏金脉票档门槛 / 捕获窗与错过护盾 / 光束磁吸与命中容差 / FEVER / 主打卡联动 / 龙脉觉醒 / 奇遇加分 / 评级与快照。
import assert from 'node:assert/strict'
import test from 'node:test'
import {STOPS} from './stamp.ts'
import {
  AIM_SPEED,
  DRAGON_GATE_INDEX,
  ENCOUNTERS,
  FEVER_S,
  FIRE_TOL,
  HUNT_TARGETS,
  HUNT_WIN_HI,
  HUNT_WIN_LO,
  HuntRound,
  OVERDRIVE_HIT,
  OVERDRIVE_STOP,
  STOP_POINTS,
} from './hunt.ts'
import {RIDE_TIERS} from './economy.ts'

const CROSS = HUNT_TARGETS.map((_, i) => 10 + i * 4)
const HIDDEN = HUNT_TARGETS.map((t, i) => (t.hidden ? i : -1)).filter(i => i >= 0)

// 光束收敛到 axis（总时长 0.3 s，远小于 FEVER 8 s，不干扰充能断言）
const settleAim = (r, tau, axis) => {
  for (let k = 0; k < 10; k++) r.step(0.03, tau, axis)
}

test('15 靶标：四车道旁安全挂点、不堵轨道、不与 5 站过点重叠、5 隐藏、五幕各 3 处', () => {
  assert.equal(HUNT_TARGETS.length, 15)
  assert.equal(new Set(HUNT_TARGETS.map(t => t.id)).size, 15)
  assert.equal(HIDDEN.length, 5)
  for (const act of [0, 1, 2, 3, 4]) assert.equal(HUNT_TARGETS.filter(t => t.act === act).length, 3)
  for (const t of HUNT_TARGETS) {
    assert.ok([2.4, 0, -2.4, -4.6].includes(t.lanePos[1]), `${t.name} 过点在车道上`)
    assert.ok(t.lanePos[0] >= -10 && t.lanePos[0] <= 10.4)
    assert.ok(t.pos[1] >= 1.1 && t.pos[1] <= 3.6, `${t.name} 挂点高度`)
    const flat = Math.hypot(t.pos[0] - t.lanePos[0], t.pos[2] - t.lanePos[1])
    assert.ok(flat >= 0.5 || t.pos[1] >= 2.5, `${t.name} 不堵轨道（侧偏或头顶）`)
    assert.ok([-1, 0, 1].includes(t.side))
    assert.ok(t.points > 0)
    for (const s of STOPS)
      assert.ok(Math.hypot(t.lanePos[0] - s.at[0], t.lanePos[1] - s.at[1]) >= 1.5, `${t.name} 不压 ${s.name} 站`)
  }
  assert.ok(
    HUNT_TARGETS.some(t => t.side === 0),
    '有头顶正中靶',
  )
})

test('隐藏金脉：standard 全程锁 4，gilded / royal 显形可打', () => {
  const std = new HuntRound(CROSS, 'standard', 1)
  for (const i of HIDDEN) assert.equal(std.states[i], 4)
  std.step(0.05, CROSS[2], 0)
  for (const i of HIDDEN) assert.equal(std.states[i], 4, '过点也不解锁')
  for (const tier of ['gilded', 'royal']) {
    const r = new HuntRound(CROSS, tier, 1)
    for (const i of HIDDEN) assert.equal(r.states[i], 0)
    settleAim(r, CROSS[2], HUNT_TARGETS[2].side)
    const f = r.fire(CROSS[2])
    assert.ok(f.hit && f.targetIndex === 2 && f.isHidden, `${tier} 隐藏金脉可打`)
  }
})

test('捕获窗：过点前 3.2 s 出、过点后 0.4 s 关；activeTargets 给进度', () => {
  const r = new HuntRound(CROSS, 'standard', 1)
  r.step(0.05, CROSS[0] + HUNT_WIN_LO - 0.01, 0)
  assert.equal(r.states[0], 0)
  r.step(0.05, CROSS[0] + HUNT_WIN_LO, 0)
  assert.equal(r.states[0], 1)
  const a0 = r.activeTargets(CROSS[0] + HUNT_WIN_LO)
  assert.deepEqual(
    a0.map(a => a.index),
    [0],
  )
  assert.ok(Math.abs(a0[0].progress) < 1e-9)
  const mid = r.activeTargets(CROSS[0])
  assert.ok(Math.abs(mid[0].progress - -HUNT_WIN_LO / (HUNT_WIN_HI - HUNT_WIN_LO)) < 1e-9)
  r.step(0.05, CROSS[0] + HUNT_WIN_HI + 0.01, 0)
  assert.equal(r.states[0], 3, '窗关记错过')
  assert.deepEqual(r.activeTargets(CROSS[0] + 1), [])
})

test('光束：跟随 A/D 输入、限速 AIM_SPEED、温和磁吸最近活跃靶标', () => {
  const r = new HuntRound(CROSS, 'standard', 1)
  r.step(0.1, CROSS[0], 1)
  assert.ok(Math.abs(r.aim - AIM_SPEED * 0.1) < 1e-9, '一帧最多走 AIM_SPEED × dt')
  settleAim(r, CROSS[0], 1)
  assert.ok(Math.abs(r.aim - 1) < 0.05)
  // 输入回中但靶在右侧：磁吸把光束往 side 拉一截，不呆板
  const m = new HuntRound(CROSS, 'standard', 1)
  settleAim(m, CROSS[0], 0)
  assert.ok(m.aim > 0.2 && m.aim < 0.5, `磁吸居中偏右：${m.aim}`)
})

test('fire：窗内对准命中加分加连击，重打 / 窗外 / 偏光束都 miss', () => {
  const r = new HuntRound(CROSS, 'standard', 1)
  assert.deepEqual(r.fire(CROSS[0] - 5), {hit: false}, '窗外')
  settleAim(r, CROSS[0], 1)
  const f = r.fire(CROSS[0])
  assert.ok(f.hit)
  assert.equal(f.targetIndex, 0)
  assert.equal(f.combo, 1)
  const expect = Math.round(HUNT_TARGETS[0].points * (r.encounter.act === 0 ? 1.5 : 1))
  assert.equal(f.points, expect)
  assert.equal(r.score, expect)
  assert.equal(r.hits, 1)
  assert.deepEqual(r.fire(CROSS[0]), {hit: false}, '打过的不再算')
  // 光束偏左打右靶：standard 容差 0.65 不够
  const w = new HuntRound(CROSS, 'standard', 1)
  settleAim(w, CROSS[0], -1)
  assert.deepEqual(w.fire(CROSS[0]), {hit: false})
})

test('命中容差随票档 beamWidth 放宽', () => {
  for (const [tier, expectHit] of [
    ['standard', false],
    ['gilded', true],
    ['royal', true],
  ]) {
    const r = new HuntRound(CROSS, tier, 1)
    r.step(0.05, CROSS[0], 0)
    r.aim = 0.1 // 与 side 1 差 0.9
    const f = r.fire(CROSS[0])
    assert.equal(f.hit, expectHit, `${tier} 容差 ${FIRE_TOL * RIDE_TIERS[tier].beamWidth}`)
  }
})

test('错过断连击；gilded / royal 有 1 次护盾免断', () => {
  const std = new HuntRound(CROSS, 'standard', 1)
  std.onMajorStopHit(5)
  assert.equal(std.combo, 1)
  std.step(0.05, CROSS[0] + HUNT_WIN_LO, 0)
  std.step(0.05, CROSS[0] + HUNT_WIN_HI + 0.01, 0)
  assert.equal(std.states[0], 3)
  assert.equal(std.combo, 0, 'standard 错过即断')
  const g = new HuntRound(CROSS, 'gilded', 1)
  settleAim(g, CROSS[0], 1)
  g.fire(CROSS[0])
  assert.equal(g.combo, 1)
  g.step(0.05, CROSS[1], 0)
  g.step(0.05, CROSS[1] + HUNT_WIN_HI + 0.01, 0)
  assert.equal(g.states[1], 3)
  assert.equal(g.combo, 1, '护盾免断一次')
  // 护盾已用：跳过 t2 隐藏金脉的窗（gilded 显形）再错过就断
  settleAim(g, CROSS[3], -1)
  assert.equal(g.states[2], 3)
  assert.equal(g.combo, 0, '护盾用完照断')
  const f = g.fire(CROSS[3])
  assert.ok(f.hit && f.combo === 1)
  assert.equal(g.maxCombo, 1)
})

test('过载充能满 100 触发 8 s FEVER，FEVER 内得分 ×2', () => {
  const r = new HuntRound(CROSS, 'standard', 1, 3)
  const hits = []
  for (const i of [0, 1, 3]) {
    settleAim(r, CROSS[i], HUNT_TARGETS[i].side)
    hits.push(r.fire(CROSS[i]))
  }
  assert.ok(hits.every(h => h.hit))
  assert.equal(hits[0].feverTriggered, false)
  assert.equal(hits[1].feverTriggered, false)
  assert.equal(hits[2].feverTriggered, true, `3 命中 × ${OVERDRIVE_HIT} × 3 = 108`)
  assert.equal(r.overdrive, 0)
  assert.ok(r.feverLeft > FEVER_S - 1 && r.feverLeft <= FEVER_S)
  settleAim(r, CROSS[4], HUNT_TARGETS[4].side)
  const f = r.fire(CROSS[4])
  const expect = Math.round(HUNT_TARGETS[4].points * (r.encounter.act === 1 ? 1.5 : 1) * 2)
  assert.equal(f.points, expect, 'FEVER ×2')
  // FEVER 衰减
  const before = r.feverLeft
  r.step(1, CROSS[4] + 1, 0)
  assert.ok(Math.abs(r.feverLeft - (before - 1)) < 1e-9)
})

test('主打卡命中：+180 分、叠连击、+22 充能，第 5 站可触发 FEVER', () => {
  const r = new HuntRound(CROSS, 'standard', 1)
  for (let k = 0; k < 4; k++) assert.equal(r.onMajorStopHit(CROSS[k]), false)
  assert.equal(r.score, STOP_POINTS * 4)
  assert.equal(r.combo, 4)
  assert.equal(r.overdrive, OVERDRIVE_STOP * 4)
  assert.equal(r.onMajorStopHit(CROSS[4]), true, '5 × 22 = 110 满充')
  assert.equal(r.feverLeft, FEVER_S)
  assert.equal(r.maxCombo, 5)
})

test('龙脉觉醒：royal 过第 12 靶标即觉醒；standard 要高连击 + 过载；外部通知可直接觉醒', () => {
  const royal = new HuntRound(CROSS, 'royal', 1)
  royal.step(0.05, CROSS[DRAGON_GATE_INDEX] + 0.1, 0)
  assert.ok(royal.dragonAwakened)
  const std = new HuntRound(CROSS, 'standard', 1)
  std.step(0.05, CROSS[DRAGON_GATE_INDEX] + 0.1, 0)
  assert.ok(!std.dragonAwakened, '白票没连击不觉醒')
  const hot = new HuntRound(CROSS, 'standard', 1)
  for (let k = 0; k < 10; k++) hot.onMajorStopHit(CROSS[k])
  hot.step(0.05, CROSS[DRAGON_GATE_INDEX] + 0.1, 0)
  assert.ok(hot.dragonAwakened, 'maxCombo 10 + FEVER 中 → 觉醒')
  const ext = new HuntRound(CROSS, 'standard', 1)
  ext.awakenDragon()
  assert.ok(ext.dragonAwakened)
})

test('奇遇：同 seed 同奇遇、4 种都能抽到、对应幕靶标 ×1.5', () => {
  const a = new HuntRound(CROSS, 'standard', 42)
  const b = new HuntRound(CROSS, 'standard', 42)
  assert.equal(a.encounter.id, b.encounter.id)
  const seen = new Set()
  for (let seed = 1; seed <= 40; seed++) seen.add(new HuntRound(CROSS, 'standard', seed).encounter.id)
  assert.deepEqual([...seen].sort(), ENCOUNTERS.map(e => e.id).sort())
  const r = new HuntRound(CROSS, 'standard', 1)
  const idx = HUNT_TARGETS.findIndex(t => t.act === r.encounter.act && !t.hidden)
  assert.ok(idx >= 0)
  settleAim(r, CROSS[idx], HUNT_TARGETS[idx].side)
  const f = r.fire(CROSS[idx])
  assert.ok(f.hit)
  assert.equal(f.points, Math.round(HUNT_TARGETS[idx].points * 1.5))
  assert.ok(typeof r.encounter.fx === 'string' && r.encounter.fx.length > 0)
})

test('评级与快照：分数阈值单调、快照只读不串状态', () => {
  const r = new HuntRound(CROSS, 'standard', 1)
  assert.equal(r.grade(), 'B')
  for (const [score, g] of [
    [900, 'A'],
    [1600, 'S'],
    [2300, 'SR'],
    [3000, 'SSR'],
    [3800, 'SSS'],
  ]) {
    r.score = score
    assert.equal(r.grade(), g)
  }
  r.score = 0
  r.step(0.05, CROSS[0], 0)
  const snap = r.snapshot(CROSS[0])
  assert.equal(snap.states.length, 15)
  assert.equal(snap.encounter, r.encounter.id)
  assert.deepEqual(
    snap.active.map(x => x.index),
    [0],
  )
  snap.states[0] = 9
  snap.active.length = 0
  assert.equal(r.states[0], 1, '快照是拷贝')
  assert.equal(r.activeTargets(CROSS[0]).length, 1)
})
