import assert from 'node:assert/strict'
import test from 'node:test'
import {createAnimationBudget} from './net-animation-budget.ts'

test('远处屏外首帧也要立即推进；少人、近处屏内保持逐帧', () => {
  const budget = createAnimationBudget(0)
  assert.equal(budget.step(0.01, 120, false, 30, false), 0.01)
  for (const dt of [0.016, 0.008, 0.032]) {
    assert.equal(budget.step(dt, 120, false, 7, false), dt)
    assert.equal(budget.step(dt, 120, true, 7, false), dt)
    assert.equal(budget.step(dt, 79, true, 30, false), dt)
  }
})

test('8 人起，远处屏内约 10 Hz，屏外连近景也降到 5 Hz；按秒而非按帧调度', () => {
  for (const fps of [30, 60, 144]) {
    for (const [distance, onScreen, hz] of [
      [80, true, 10],
      [4, false, 5],
      [120, false, 5],
    ]) {
      const budget = createAnimationBudget(1)
      const dt = 1 / fps
      assert.equal(budget.step(dt, distance, onScreen, 8, false), dt)
      let updates = 0
      let pending = 0
      for (let frame = 0; frame < 2 * fps; frame++) {
        pending += dt
        const elapsed = budget.step(dt, distance, onScreen, 8, false)
        if (elapsed === 0) {
          assert.ok(pending <= 1 / hz + 1e-9, '不能长时间停摆再集中刷新')
          continue
        }
        assert.ok(Math.abs(elapsed - pending) < 1e-9)
        pending = 0
        updates++
      }
      assert.ok(Math.abs(updates - 2 * hz) <= 1, `${fps} fps，目标 ${hz} Hz，两秒实际更新 ${updates} 次`)
    }
  }
})

test('远处重新入镜、动作变化或其他紧急帧立即补齐，不丢时间也不重复推进', () => {
  const budget = createAnimationBudget(0)
  const step = (dt, visible, urgent = false) => budget.step(dt, 120, visible, 12, urgent)
  assert.equal(step(0.01, false), 0.01)
  assert.equal(step(0.02, false), 0)
  assert.equal(step(0.01, true), 0.02 + 0.01)
  assert.equal(step(0.008, true), 0)
  assert.equal(step(0.016, true, true), 0.008 + 0.016)
  assert.equal(step(0.01, false, true), 0.01)
  assert.equal(step(0.01, false), 0)
  assert.equal(step(0.01, false, true), 0.02)
})

test('不同种子的刷新分散到多帧，同一批角色同时换动作后仍可复现错峰', () => {
  function schedule(onScreen) {
    const actors = Array.from({length: 24}, (_, seed) => createAnimationBudget(seed))
    const frames = []
    for (let frame = 0; frame < 60; frame++) {
      const updates = actors.map(actor => actor.step(1 / 60, 100, onScreen, 24, frame === 30))
      const count = updates.filter(dt => dt > 0).length
      if (frame === 0 || frame === 30) assert.equal(count, actors.length)
      else assert.ok(count <= 6, `第 ${frame} 帧同时刷新了 ${count} 人`)
      frames.push(updates)
    }
    return frames
  }
  for (const onScreen of [true, false]) assert.deepEqual(schedule(onScreen), schedule(onScreen))
})

test('整周期恰好落在帧边界时不多等一帧，恢复全速时结清未推进时间', () => {
  const budget = createAnimationBudget(0)
  const dt = 1 / 60
  assert.equal(budget.step(dt, 80, true, 8, false), dt)
  for (let i = 1; i < 6; i++) assert.equal(budget.step(dt, 80, true, 8, false), 0)
  assert.ok(Math.abs(budget.step(dt, 80, true, 8, false) - 0.1) < 1e-9)
  assert.equal(budget.step(dt, 80, true, 8, false), 0)
  assert.equal(budget.step(dt, 79, true, 8, false), 2 * dt)
  assert.equal(budget.step(dt, 79, false, 8, false), 0)
  assert.equal(budget.step(dt, 79, false, 7, false), 2 * dt)
})

test('空帧不占用首次刷新，异常增量不污染累计值，长帧只补一次', () => {
  const budget = createAnimationBudget(0)
  const step = (dt, urgent = false) => budget.step(dt, 100, false, 8, urgent)
  assert.equal(step(0), 0)
  assert.equal(step(0.01), 0.01)
  assert.equal(step(0.02), 0)
  for (const dt of [-1, Number.NaN, Number.POSITIVE_INFINITY]) assert.equal(step(dt), 0)
  assert.equal(step(0.6), 0.02 + 0.6)
  assert.equal(step(0.01), 0)
  assert.equal(step(0, true), 0.01)
  assert.equal(step(0, true), 0)
})

test('无效种子不应导致角色一直跳帧', () => {
  const budget = createAnimationBudget(Number.NaN)
  assert.equal(budget.step(0.01, 100, false, 8, false), 0.01)
  assert.equal(budget.step(0.2, 100, false, 8, false), 0.2)
})
