// IDOK-1176 三审回归：rAF 时间戳早于建台时刻时负 dt 必须钳 0，reduced 抓图姿态不得回退。
import test from 'node:test'
import assert from 'node:assert/strict'
import {stageStep} from './creator-stage.ts'

test('negative frame deltas clamp to zero, long stalls cap at 80ms', () => {
  for (const raw of [-1500, -120, -0.5, 0]) assert.equal(stageStep(raw), 0, `raw ${raw}`)
  assert.equal(stageStep(16.7), 0.0167)
  assert.equal(stageStep(80), 0.08)
  assert.equal(stageStep(5000), 0.08)
})

test('reduced capture pose stays at 1 across clock jitter (back-of-head regression)', () => {
  // draw() 的姿态推进式：entrance/pop/glance/spin 初值 1（reduced），只增不减
  const advance = (dt, s) => ({
    entrance: Math.min(1, s.entrance + dt / 0.6),
    pop: Math.min(1, s.pop + dt / 0.18),
    glance: Math.min(1, s.glance + dt / 0.8),
    spin: Math.min(1, s.spin + dt / 0.9),
  })
  let s = {entrance: 1, pop: 1, glance: 1, spin: 1}
  for (const raw of [-1500, -120, 16, 900, -30, 400]) s = advance(stageStep(raw), s)
  assert.deepEqual(s, {entrance: 1, pop: 1, glance: 1, spin: 1})
  // 未钳位的旧式子在负 dt 下会把 spin 减到 1 以下 → spinTurn 转过背面
  const unclamped = Math.min(0.08, -1500 / 1000)
  assert.ok(Math.min(1, 1 + unclamped / 0.9) < 1)
})
