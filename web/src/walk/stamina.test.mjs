import test from 'node:test'
import assert from 'node:assert/strict'
import {
  DEFAULT_STAMINA_CONFIG,
  STAMINA_DRAIN_RATE,
  STAMINA_LOW_RATIO,
  STAMINA_MAX_SEC,
  STAMINA_REGEN_DELAY_SEC,
  STAMINA_REGEN_RATE_IDLE,
  STAMINA_REGEN_RATE_WALK,
  STAMINA_RESTART_MIN_SEC,
  STAMINA_TIERS,
  createStaminaController,
  resolveStaminaConfig,
  resolveStaminaRunSpeed,
  resolveStaminaTier,
  staminaTierMultiplier,
} from './stamina.ts'
import {walkConfig} from './config.ts'

const approx = (actual, expected, eps = 1e-6, msg = '') => {
  assert.ok(Math.abs(actual - expected) <= eps, `${msg ? `${msg}: ` : ''}expected ${expected}, got ${actual}`)
}

const RUN = {onFoot: true, wantsRun: true, moving: true}
const WALK = {onFoot: true, wantsRun: false, moving: true, walking: true}
const IDLE = {onFoot: true, wantsRun: false, moving: false}

/** 以 60 Hz 推进直到条件成立，返回耗时（秒）。 */
function stepUntil(ctrl, ctx, done, limitSec = 120) {
  const dt = 1 / 60
  let t = 0
  let snap = ctrl.getSnapshot()
  while (!done(snap) && t < limitSec) {
    snap = ctrl.step(dt, ctx)
    t += dt
  }
  return {t, snap}
}

test('constants: one stage, 40 s tank, faster regen than the old 21 s / 3-tier model', () => {
  assert.equal(STAMINA_MAX_SEC, 40)
  assert.equal(STAMINA_TIERS, 1)
  assert.equal(STAMINA_DRAIN_RATE, 1)
  assert.equal(STAMINA_REGEN_DELAY_SEC, 0.5)
  assert.equal(STAMINA_REGEN_RATE_IDLE, 8)
  assert.equal(STAMINA_REGEN_RATE_WALK, 5)
  assert.equal(STAMINA_RESTART_MIN_SEC, 8)
  assert.equal(STAMINA_LOW_RATIO, 0.25)
  assert.equal(DEFAULT_STAMINA_CONFIG.runSpeed, walkConfig.run)
  assert.equal(DEFAULT_STAMINA_CONFIG.walkSpeed, walkConfig.walk)

  assert.equal(resolveStaminaTier(40), 1)
  assert.equal(resolveStaminaTier(0.0001), 1)
  assert.equal(resolveStaminaTier(0), 0)
  assert.equal(resolveStaminaTier(-1), 0)
  assert.equal(resolveStaminaTier(Number.NaN), 0)
  assert.equal(resolveStaminaTier(20, true), 0)
  assert.equal(staminaTierMultiplier(1), 1)
  assert.equal(staminaTierMultiplier(0), 0)
  approx(resolveStaminaRunSpeed(1, walkConfig.run, walkConfig.walk), walkConfig.run)
  approx(resolveStaminaRunSpeed(0, walkConfig.run, walkConfig.walk), walkConfig.walk)
})

test('sprint stays at full run speed for the whole 40 s, then drops straight to walk', () => {
  const ctrl = createStaminaController()
  let snap = ctrl.getSnapshot()
  assert.equal(snap.value, 40)
  assert.equal(snap.phase, 'full')
  assert.equal(snap.low, false)

  let frames = 0
  let minSpeed = Infinity
  let lowAt = -1
  while (!snap.exhausted && frames < 60 * 60) {
    const plan = ctrl.resolveRunSpeed(true)
    assert.equal(plan.running, true, `frame ${frames}: should still be running`)
    minSpeed = Math.min(minSpeed, plan.speedMs)
    snap = ctrl.step(1 / 60, RUN)
    if (lowAt < 0 && snap.low) lowAt = frames / 60
    frames++
  }
  approx(frames / 60, 40, 0.05, 'full-speed sprint duration')
  assert.equal(minSpeed, walkConfig.run, 'no mid-run slowdown tiers')
  approx(lowAt, 30, 0.05, 'HUD low warning at 25 % (10 s left)')

  assert.equal(snap.value, 0)
  assert.equal(snap.tier, 0)
  assert.equal(snap.exhausted, true)
  assert.equal(snap.canRun, false)
  assert.equal(snap.draining, false)
  assert.equal(snap.phase, 'exhausted')
  approx(snap.speedMs, walkConfig.walk)
  assert.equal(ctrl.resolveRunSpeed(true).running, false)
  approx(ctrl.resolveRunSpeed(true).speedMs, walkConfig.walk)
})

test('low flag is display-only: speed is identical above and below the warning line', () => {
  const ctrl = createStaminaController()
  const high = ctrl.setValue(30)
  const low = ctrl.setValue(5, false)
  assert.equal(high.low, false)
  assert.equal(low.low, true)
  assert.equal(high.speedMs, low.speedMs)
  assert.equal(high.tier, 1)
  assert.equal(low.tier, 1)
  assert.equal(ctrl.setValue(10).low, true, 'exactly 25 % counts as low')
  assert.equal(ctrl.setValue(10.01).low, false)
})

test('exhausted lockout unlocks at 8 s: 1.5 s standing, 2.1 s walking (old model: 1.9 s / 2.7 s)', () => {
  const ctrl = createStaminaController()
  ctrl.setValue(0)
  let r = stepUntil(ctrl, {...RUN, walking: true}, s => !s.exhausted)
  approx(r.t, STAMINA_REGEN_DELAY_SEC + STAMINA_RESTART_MIN_SEC / STAMINA_REGEN_RATE_WALK, 0.05, 'walking unlock')
  assert.equal(r.snap.canRun, true)
  assert.ok(r.snap.value >= STAMINA_RESTART_MIN_SEC)

  ctrl.setValue(0)
  r = stepUntil(ctrl, IDLE, s => !s.exhausted)
  approx(r.t, STAMINA_REGEN_DELAY_SEC + STAMINA_RESTART_MIN_SEC / STAMINA_REGEN_RATE_IDLE, 0.05, 'standing unlock')
})

test('holding run while exhausted never sputters: stays at walk until the 8 s threshold', () => {
  const ctrl = createStaminaController()
  ctrl.step(STAMINA_MAX_SEC, RUN)
  assert.equal(ctrl.getSnapshot().exhausted, true)

  // Still holding Shift: delay first, nothing recovers.
  let snap = ctrl.step(STAMINA_REGEN_DELAY_SEC, {...RUN, walking: true})
  assert.equal(snap.value, 0)
  assert.equal(snap.exhausted, true)

  // 1.5 s of walk regen → 7.5 s, below the restart line: still locked.
  snap = ctrl.step(1.5, {...RUN, walking: true})
  approx(snap.value, 1.5 * STAMINA_REGEN_RATE_WALK)
  assert.equal(snap.exhausted, true)
  assert.equal(snap.canRun, false)
  assert.equal(snap.tier, 0)
  assert.equal(snap.recovering, true)
  assert.equal(ctrl.resolveRunSpeed(true).running, false)

  // 0.2 s more → 8.5 s: unlocked, and it is full speed straight away.
  snap = ctrl.step(0.2, {...RUN, walking: true})
  assert.equal(snap.exhausted, false)
  assert.equal(snap.canRun, true)
  approx(ctrl.resolveRunSpeed(true).speedMs, walkConfig.run)

  // Running again from the restart line buys at least 8 s of sprint before the next lockout.
  const r = stepUntil(ctrl, RUN, s => s.exhausted)
  assert.ok(r.t >= STAMINA_RESTART_MIN_SEC - 0.05, `got ${r.t}`)
})

test('full refill: 5.5 s standing, 8.5 s walking (old model: 8.9 s / 12.5 s for half the tank)', () => {
  const ctrl = createStaminaController()
  ctrl.setValue(0, false)
  let r = stepUntil(ctrl, IDLE, s => s.phase === 'full')
  approx(r.t, STAMINA_REGEN_DELAY_SEC + STAMINA_MAX_SEC / STAMINA_REGEN_RATE_IDLE, 0.05, 'standing refill')

  ctrl.setValue(0, false)
  r = stepUntil(ctrl, WALK, s => s.phase === 'full')
  approx(r.t, STAMINA_REGEN_DELAY_SEC + STAMINA_MAX_SEC / STAMINA_REGEN_RATE_WALK, 0.05, 'walking refill')
  assert.equal(r.snap.value, STAMINA_MAX_SEC)
  assert.equal(r.snap.recovering, false)
})

test('non-drain scenarios: standing still holding Shift, crouching/riding/downed/drone never drain and auto-regen', () => {
  const ctrl = createStaminaController()

  let snap = ctrl.step(5, {onFoot: true, wantsRun: true, moving: false})
  assert.equal(snap.value, 40)
  assert.equal(snap.phase, 'full')

  snap = ctrl.step(25, RUN)
  approx(snap.value, 15)
  assert.equal(snap.tier, 1)

  // Stop moving (still holding Shift) → regen delay, no drain.
  snap = ctrl.step(0.3, {onFoot: true, wantsRun: true, moving: false})
  approx(snap.value, 15)
  assert.equal(snap.phase, 'delay')
  assert.equal(snap.recovering, false)
  approx(snap.regenDelay, 0.2)

  // Finish the delay + 1 s standing → idle rate.
  snap = ctrl.step(1.2, IDLE)
  approx(snap.value, 15 + STAMINA_REGEN_RATE_IDLE)
  assert.equal(snap.phase, 'recovering')
  assert.equal(snap.recovering, true)

  // Off-foot (bike / car / boat / bus / drone / downed / crouch) never drains, regens at idle rate.
  const beforeRide = snap.value
  snap = ctrl.step(1, {onFoot: false, wantsRun: true, moving: true, walking: false})
  approx(snap.value, beforeRide + STAMINA_REGEN_RATE_IDLE)
  assert.equal(snap.draining, false)

  // Walking regen is slower than standing.
  const beforeWalk = snap.value
  snap = ctrl.step(0.5, WALK)
  approx(snap.value, beforeWalk + 0.5 * STAMINA_REGEN_RATE_WALK)

  snap = ctrl.step(10, IDLE)
  assert.equal(snap.value, 40)
  assert.equal(snap.ratio, 1)
  assert.equal(snap.phase, 'full')
  assert.equal(snap.recovering, false)
})

test('setValue, reset, canRegen=false, and invalid dt guards behave deterministically', () => {
  const ctrl = createStaminaController()
  let snap = ctrl.setValue(7)
  assert.equal(snap.value, 7)
  assert.equal(snap.tier, 1)
  assert.equal(snap.exhausted, false)

  snap = ctrl.step(5, {onFoot: false, wantsRun: false, moving: false, canRegen: false})
  assert.equal(snap.value, 7)
  assert.equal(snap.recovering, false)

  assert.equal(ctrl.step(0, RUN).value, 7)
  assert.equal(ctrl.step(-2, RUN).value, 7)
  assert.equal(ctrl.step(Number.NaN, RUN).value, 7)

  snap = ctrl.setValue(0)
  assert.equal(snap.value, 0)
  assert.equal(snap.exhausted, true)
  assert.equal(snap.tier, 0)

  // Below the restart line, setValue keeps the lockout unless told otherwise.
  assert.equal(ctrl.setValue(3).exhausted, true)
  assert.equal(ctrl.setValue(3, false).exhausted, false)

  snap = ctrl.reset()
  assert.equal(snap.value, 40)
  assert.equal(snap.tier, 1)
  assert.equal(snap.exhausted, false)
  assert.equal(snap.phase, 'full')
})

test('resolveStaminaConfig drops invalid overrides and clamps the restart line into the tank', () => {
  const cfg = resolveStaminaConfig({maxSec: -1, drainRate: Number.NaN, lowRatio: 2, runSpeed: 7, restartMinSec: 99})
  assert.equal(cfg.maxSec, STAMINA_MAX_SEC)
  assert.equal(cfg.drainRate, STAMINA_DRAIN_RATE)
  assert.equal(cfg.lowRatio, STAMINA_LOW_RATIO)
  assert.equal(cfg.runSpeed, 7)
  assert.equal(cfg.restartMinSec, STAMINA_MAX_SEC)

  const small = createStaminaController({maxSec: 4, restartMinSec: 10})
  assert.equal(small.config.restartMinSec, 4)
  small.setValue(0)
  const r = stepUntil(small, IDLE, s => !s.exhausted, 10)
  assert.ok(r.t < 10, 'never stuck in lockout')
  approx(small.resolveRunSpeed(true).speedMs, walkConfig.run)
})
