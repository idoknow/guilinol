import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  RESCUE_COOLDOWN_MS,
  RESCUE_HOLD_MS,
  RESCUE_PRESS_COUNT,
  RESCUE_PRESS_WINDOW_MS,
  createRescueTrigger,
} from './rescue-trigger.ts'

/** 可控的假时钟，避免测试真的等 5 秒。 */
function fakeClock() {
  let t = 1000
  return {
    now: () => t,
    advance: (ms) => {
      t += ms
    },
  }
}

/** 用可推进的假 timers 替换 window.setTimeout 的行为。 */
function harness() {
  const clock = fakeClock()
  const realNow = performance.now.bind(performance)
  performance.now = clock.now

  const timers = []
  const realSetTimeout = globalThis.setTimeout
  const realClearTimeout = globalThis.clearTimeout
  let seq = 0
  globalThis.setTimeout = (fn, ms) => {
    const id = ++seq
    timers.push({ id, fn, at: clock.now() + ms })
    return id
  }
  globalThis.clearTimeout = (id) => {
    const i = timers.findIndex((x) => x.id === id)
    if (i >= 0) timers.splice(i, 1)
  }
  globalThis.window = globalThis.window || {}
  globalThis.window.setTimeout = globalThis.setTimeout

  return {
    clock,
    /** 跑到指定时刻，触发到期的定时器。 */
    tick(ms) {
      clock.advance(ms)
      for (const timer of [...timers]) {
        if (timer.at <= clock.now()) {
          const i = timers.findIndex((x) => x.id === timer.id)
          if (i >= 0) timers.splice(i, 1)
          timer.fn()
        }
      }
    },
    restore() {
      performance.now = realNow
      globalThis.setTimeout = realSetTimeout
      globalThis.clearTimeout = realClearTimeout
    },
  }
}

test('按一次不触发', () => {
  const h = harness()
  try {
    let asked = 0
    const t = createRescueTrigger(() => asked++)
    t.onPress()
    assert.equal(asked, 0)
    t.dispose()
  } finally {
    h.restore()
  }
})

test('1 分钟内按 3 次才触发', () => {
  const h = harness()
  try {
    let asked = 0
    const t = createRescueTrigger(() => asked++)
    t.onPress()
    t.onPress()
    assert.equal(asked, 0, '两次还不够')
    t.onPress()
    assert.equal(asked, 1, '第三次应触发')
    t.dispose()
  } finally {
    h.restore()
  }
})

test('窗口外的旧按键不算数', () => {
  const h = harness()
  try {
    let asked = 0
    const t = createRescueTrigger(() => asked++)
    t.onPress()
    t.onPress()
    h.clock.advance(RESCUE_PRESS_WINDOW_MS + 1) // 前两次过期
    t.onPress()
    t.onPress()
    assert.equal(asked, 0, '窗口内只有 2 次')
    t.onPress()
    assert.equal(asked, 1, '窗口内第 3 次触发')
    t.dispose()
  } finally {
    h.restore()
  }
})

test('长按 5 秒触发', () => {
  const h = harness()
  try {
    let asked = 0
    const t = createRescueTrigger(() => asked++)
    t.onHoldStart()
    h.tick(RESCUE_HOLD_MS - 100)
    assert.equal(asked, 0, '还差一点不该触发')
    h.tick(200)
    assert.equal(asked, 1, '按住满 5 秒应触发')
    t.dispose()
  } finally {
    h.restore()
  }
})

test('提前松手不触发', () => {
  const h = harness()
  try {
    let asked = 0
    const t = createRescueTrigger(() => asked++)
    t.onHoldStart()
    h.tick(RESCUE_HOLD_MS - 1000)
    t.onHoldEnd()
    h.tick(5000)
    assert.equal(asked, 0)
    t.dispose()
  } finally {
    h.restore()
  }
})

test('触发后 60 秒内不再弹', () => {
  const h = harness()
  try {
    let asked = 0
    const t = createRescueTrigger(() => asked++)
    t.onPress()
    t.onPress()
    t.onPress()
    assert.equal(asked, 1)
    // 冷却期内再怎么按也不弹
    t.onPress()
    t.onPress()
    t.onPress()
    assert.equal(asked, 1, '冷却期内不应重复弹')
    // 冷却过后可以再弹
    h.clock.advance(RESCUE_COOLDOWN_MS)
    t.onPress()
    t.onPress()
    t.onPress()
    assert.equal(asked, 2, '冷却后应能再次触发')
    t.dispose()
  } finally {
    h.restore()
  }
})

test('dispose 之后不再触发', () => {
  const h = harness()
  try {
    let asked = 0
    const t = createRescueTrigger(() => asked++)
    t.onHoldStart()
    t.dispose()
    h.tick(RESCUE_HOLD_MS + 1000)
    assert.equal(asked, 0, 'dispose 应取消挂起的计时器')
  } finally {
    h.restore()
  }
})

test('常量符合需求', () => {
  assert.equal(RESCUE_HOLD_MS, 5000, '长按 5 秒')
  assert.equal(RESCUE_PRESS_WINDOW_MS, 60000, '1 分钟窗口')
  assert.equal(RESCUE_PRESS_COUNT, 3)
})
