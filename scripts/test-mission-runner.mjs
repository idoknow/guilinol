// IDOK-937 任务状态机单测：web/src/game/missions.ts 的 MissionRunnerEngine。npm run test:unit
// 覆盖接单、计时、洒汤、超时、完成、失败、放弃和边界（计时刚好到点、同一帧摔车+急刹、冻结条件）。纯 Node。
import assert from 'node:assert/strict'
import {beforeEach, test} from 'node:test'

class MemoryStorage {
  map = new Map()
  getItem(k) { return this.map.has(k) ? this.map.get(k) : null }
  setItem(k, v) { this.map.set(k, String(v)) }
  removeItem(k) { this.map.delete(k) }
  clear() { this.map.clear() }
  key(i) { return [...this.map.keys()][i] ?? null }
  get length() { return this.map.size }
}
const mem = new MemoryStorage()
Object.defineProperty(globalThis, 'localStorage', {value: mem, configurable: true})

const saveMod = await import('../web/src/game/save.ts')
const stateMod = await import('../web/src/game/state.ts')
const commerce = await import('../web/src/game/commerce.ts')
const {MISSIONS, getMissionById} = await import('../web/src/missions/index.ts')
const {MissionRunnerEngine, listMissionsForUi} = await import('../web/src/game/missions.ts')

const OUTSIDE = {x: -588, z: -212} // 王城广场，非安静区
const events = []
stateMod.onEvent(e => events.push(e))

function reset(money = 200) {
  mem.clear()
  saveMod.setSaveStorageForTest(mem)
  saveMod.resetSaveForTesting(money)
  stateMod.setActiveShop(null)
  events.length = 0
}
const frame = (over = {}) => ({dt: 0.1, x: OUTSIDE.x, z: OUTSIDE.z, mode: 'ebike', speedMs: 0, braking: false, parkLocked: false, crashPhase: 'none', ...over})
const at = (step, over = {}) => frame({x: step.at[0], z: step.at[1], ...over})
const types = () => events.map(e => e.type)

function startAt(id, pos = OUTSIDE) {
  const r = new MissionRunnerEngine()
  assert.deepEqual(r.start(id, pos), {ok: true})
  return r
}
/** 走完前 n 步（每步一帧直接到点）。 */
function arrive(r, def, upto, mode = 'ebike') {
  for (let i = 0; i < upto; i++) r.step(at(def.steps[i], {mode}))
}

beforeEach(() => reset())

test('start: unknown, already active and quiet-zone refusals', () => {
  const r = new MissionRunnerEngine()
  assert.deepEqual(r.start('nope', OUTSIDE), {ok: false, reason: 'NOT_FOUND'})
  assert.equal(r.start('noodle-01', {x: -541, z: 76}).reason, 'QUIET_ZONE_BLOCKED')
  assert.equal(r.getSnapshot().status, 'available')
  assert.equal(r.start('noodle-01', OUTSIDE).ok, true)
  assert.deepEqual(r.start('errand-01', OUTSIDE), {ok: false, reason: 'ALREADY_ACTIVE'})
  const s = r.getSnapshot()
  assert.deepEqual([s.status, s.missionId, s.stepIndex, s.stepCount, s.timerRemaining, s.soup], ['step_progress', 'noodle-01', 0, 2, 60, 1])
  assert.equal(stateMod.getState().mission.id, 'noodle-01')
  assert.deepEqual(types().slice(0, 2), ['mission:start', 'mission:step'])
  assert.equal(new MissionRunnerEngine().start('noodle-01').ok, true, 'position is optional')
})

test('noodle delivery: full soup on two wheels pays first clear + bonus with rider bonus, repeat pays less', () => {
  reset(0)
  const def = getMissionById('noodle-01')
  const r = startAt('noodle-01')
  r.step(at(def.steps[0]))
  assert.equal(r.getSnapshot().stepIndex, 1)
  assert.equal(r.getSnapshot().timerRemaining, 140, 'next step timer replaces the old one')
  r.step(at(def.steps[1]))
  const s = r.getSnapshot()
  assert.equal(s.status, 'available', 'runner re-arms immediately')
  const first = Math.round((def.reward + def.fullSoupBonus) * commerce.RIDER_BONUS_MULTIPLIER)
  assert.deepEqual([s.lastOutcome.outcome, s.lastOutcome.payout, s.lastOutcome.isFirstClear], ['completed', first, true])
  assert.equal(stateMod.getState().money, first)
  assert.equal(stateMod.getState().mission, null)
  assert.ok(types().includes('mission:done'))

  const again = startAt('noodle-01')
  arrive(again, def, 2, 'car')
  const repeat = def.repeatReward + def.repeatFullSoupBonus
  assert.deepEqual([again.getSnapshot().lastOutcome.payout, again.getSnapshot().lastOutcome.isFirstClear], [repeat, false], 'car delivery: no rider bonus')
  assert.equal(stateMod.getState().money, first + repeat)
})

test('timer reaching exactly zero fails the step even when arriving on that frame', () => {
  const def = getMissionById('errand-01')
  const r = startAt('errand-01')
  // 120 s 计时，dt 被钳到 0.12 s：1000 帧刚好用完。
  for (let i = 0; i < 999; i++) r.step(frame({mode: 'foot', dt: 0.12}))
  assert.ok(r.getSnapshot().timerRemaining > 0 && r.getSnapshot().timerRemaining < 0.13)
  assert.equal(r.getSnapshot().status, 'step_progress')
  r.step(at(def.steps[0], {mode: 'foot', dt: 0.12}))
  const s = r.getSnapshot()
  assert.deepEqual([s.lastOutcome.outcome, s.lastOutcome.reason], ['failed', 'timeout'])
  assert.equal(stateMod.getState().money, 200, 'no payout on timeout')
  assert.ok(types().includes('mission:fail'))
})

test('frame dt is clamped to 0..0.12 s and non-finite dt counts as zero', () => {
  const r = startAt('errand-01')
  r.step(frame({mode: 'foot', dt: 5}))
  assert.equal(r.getSnapshot().timerRemaining.toFixed(2), '119.88')
  r.step(frame({mode: 'foot', dt: -1}))
  r.step(frame({mode: 'foot', dt: NaN}))
  assert.equal(r.getSnapshot().timerRemaining.toFixed(2), '119.88')
})

test('timer freezes while a shop is open, when frozen, flying or parked; races ignore the park lock', () => {
  const r = startAt('errand-01')
  const t0 = r.getSnapshot().timerRemaining
  stateMod.setActiveShop({shopId: 's', kind: 'ebike', openedAt: 1})
  r.step(frame())
  assert.equal(r.getSnapshot().frozen, true)
  stateMod.setActiveShop(null)
  r.step(frame({frozen: true}))
  r.step(frame({mode: 'fly'}))
  r.step(frame({parkLocked: true}))
  assert.equal(r.getSnapshot().timerRemaining, t0)
  r.step(frame())
  assert.equal(r.getSnapshot().frozen, false)
  assert.ok(r.getSnapshot().timerRemaining < t0)

  const race = startAt('race-01')
  const def = getMissionById('race-01')
  race.step(at(def.steps[0], {mode: 'car'}))
  const rt = race.getSnapshot().timerRemaining
  race.step(frame({mode: 'ebike', parkLocked: true}))
  assert.ok(race.getSnapshot().timerRemaining < rt, 'race timer keeps running with P lock')
})

test('soup: crash and hard brake on the same frame only take the crash; spill to zero fails', () => {
  const def = getMissionById('noodle-01')
  const r = startAt('noodle-01')
  r.step(at(def.steps[0]))
  for (let i = 0; i < 12; i++) r.step(frame({speedMs: 9}))
  r.step(frame({speedMs: 0, braking: true, crashPhase: 'crashed'}))
  assert.equal(r.getSnapshot().soup, 0.75, 'crash -25%, brake suppressed while crashed')
  // 站起后马上又急刹：摔车后 1 s 冷却内不扣。
  r.step(frame({speedMs: 9}))
  r.step(frame({speedMs: 0, braking: true}))
  assert.equal(r.getSnapshot().soup, 0.75)
  // 再摔三次（每次先恢复直立以重新触发边沿）：0.5 → 0.25 → 0 失败。
  for (const expected of [0.5, 0.25]) {
    r.step(frame({twoWheelFlow: 'crashed', crashPhase: 'none'}))
    assert.equal(r.getSnapshot().soup, expected)
    r.step(frame())
  }
  r.step(frame({crashPhase: 'crashed'}))
  const s = r.getSnapshot()
  assert.deepEqual([s.lastOutcome.outcome, s.lastOutcome.reason], ['failed', 'soup_spilled_crash'])
})

test('soup: hard brakes need speed ≥ 4 m/s and decel ≥ 5.5 m/s²; repeated brakes can fail the run', () => {
  const def = getMissionById('noodle-01')
  const r = startAt('noodle-01')
  r.step(at(def.steps[0]))
  for (let i = 0; i < 10; i++) r.step(frame({speedMs: 3.9}))
  r.step(frame({speedMs: 0, braking: true}))
  assert.equal(r.getSnapshot().soup, 1, 'below 4 m/s never spills')
  r.step(frame({speedMs: 9}))
  r.step(frame({speedMs: 8.5, braking: true}))
  assert.equal(r.getSnapshot().soup, 1, '5 m/s² is a normal stop')
  r.step(frame({mode: 'bike', speedMs: 9}))
  r.step(frame({mode: 'ebike', speedMs: 0, braking: true}))
  assert.equal(r.getSnapshot().soup, 1, 'mode change on the brake frame never spills')
  let brakes = 0
  while (r.getSnapshot().missionId) {
    for (let i = 0; i < 9; i++) r.step(frame({speedMs: 9}))
    r.step(frame({speedMs: 0, braking: true}))
    brakes++
    assert.ok(brakes <= 10)
  }
  assert.equal(brakes, 10)
  assert.equal(r.getSnapshot().lastOutcome.reason, 'soup_spilled_brake')
})

test('forceSpillDrop only affects active noodle runs', () => {
  const errand = startAt('errand-01')
  errand.forceSpillDrop(1)
  assert.equal(errand.getSnapshot().status, 'step_progress')
  const r = startAt('noodle-01')
  r.forceSpillDrop(-0.5)
  assert.equal(r.getSnapshot().soup, 1)
  r.forceSpillDrop(0.3)
  assert.equal(r.getSnapshot().soup, 0.7)
  r.forceSpillDrop(0.7, 'npc_bump')
  assert.deepEqual([r.getSnapshot().lastOutcome.outcome, r.getSnapshot().lastOutcome.reason], ['failed', 'npc_bump'])
  r.forceSpillDrop(1)
  new MissionRunnerEngine().forceSpillDrop(1)
})

test('soup ratio drives the noodle payout floor', () => {
  reset(0)
  const def = getMissionById('noodle-01')
  const r = startAt('noodle-01')
  r.step(at(def.steps[0]))
  r.forceSpillDrop(0.95)
  r.step(at(def.steps[1], {mode: 'car'}))
  assert.equal(r.getSnapshot().lastOutcome.payout, def.minReward)
})

test('abandon: clears HUD, keeps money, allows re-accept; abandoning nothing is a no-op', () => {
  const idle = new MissionRunnerEngine()
  assert.equal(idle.abandon(), false)
  const r = startAt('noodle-01')
  assert.equal(r.abandon(), true)
  assert.deepEqual([r.getSnapshot().lastOutcome.outcome, r.getSnapshot().lastOutcome.reason], ['abandoned', 'user_abandoned'])
  assert.equal(stateMod.getState().mission, null)
  assert.equal(stateMod.getState().money, 200)
  assert.ok(types().includes('mission:abandon'))
  assert.equal(r.start('noodle-01', OUTSIDE).ok, true)
  r.step(frame())
  r.abandon()
  r.step(frame())
  assert.equal(r.getSnapshot().status, 'available', 'steps after conclude are ignored')
})

test('taxi: arrival only counts in a car; fare follows distance and time and is capped', () => {
  reset(0)
  const def = getMissionById('taxi-01')
  const r = startAt('taxi-01')
  r.step(at(def.steps[0], {mode: 'foot'}))
  assert.equal(r.getSnapshot().stepIndex, 0, 'pickup on foot does not count')
  r.step(at(def.steps[0], {mode: 'car', frozen: true}))
  assert.equal(r.getSnapshot().stepIndex, 0, 'frozen frame does not count')
  r.step(at(def.steps[0], {mode: 'car'}))
  assert.equal(r.getSnapshot().stepIndex, 1)
  assert.equal(r.getSnapshot().timerRemaining, 300)
  // 远超计价上限地开：里程封顶 1.3×meterM，时间封顶按 40 km/h 换算。
  for (let i = 0; i < 2400; i++) r.step(frame({mode: 'car', speedMs: 20}))
  r.step(at(def.steps[1], {mode: 'car', speedMs: 20}))
  const maxM = 1.3 * def.steps[1].meterM
  const fare = Math.floor(maxM * 80 / 1000 + (maxM / (40 / 3.6)) * 6 / 60)
  const s = r.getSnapshot()
  assert.equal(s.lastOutcome.outcome, 'completed')
  assert.equal(s.lastOutcome.payout, def.reward + fare)
})

test('race: records elapsed time from the start gate and reports it on completion', () => {
  const def = getMissionById('race-01')
  const r = startAt('race-01')
  r.step(at(def.steps[0], {mode: 'car'}))
  for (let i = 0; i < 50; i++) r.step(frame({mode: 'car', speedMs: 20}))
  for (let i = 1; i < def.steps.length; i++) r.step(at(def.steps[i], {mode: 'car', dt: 0}))
  const s = r.getSnapshot()
  assert.equal(s.lastOutcome.outcome, 'completed')
  assert.equal(s.lastOutcome.elapsedSeconds.toFixed(2), '5.00')
})

test('every mission can be accepted outside quiet zones and listed for the UI', () => {
  for (const def of MISSIONS) {
    const r = new MissionRunnerEngine()
    assert.equal(r.start(def.id, {x: def.giver[0], z: def.giver[1]}).ok, true, def.id)
    r.abandon()
  }
  const list = listMissionsForUi()
  assert.equal(list.length, MISSIONS.length)
})
