import test from 'node:test'
import assert from 'node:assert/strict'
import {
  DEFAULT_SHARED_TURN_SLIP_CONFIG,
  SHARED_EBIKE_COMP_COOLDOWN_MS,
  SHARED_EBIKE_COMP_DAILY_CAP,
  SHARED_EBIKE_COMPENSATION_COPY,
  SHARED_EBIKE_COMPENSATION_REASON,
  SHARED_EBIKE_COMPENSATION_YUAN,
  SHARED_EBIKE_MAX_KMH,
  SHARED_EBIKE_SLIP_PROBABILITY,
  clampHeadlightForVehicle,
  createSharedTurnSlipDetector,
  evaluateSharedEbikeCompEligibility,
  hasEbikeParkGear,
  isSharedEbikeGearLocked,
  isSharedHeadlightSwitchLocked,
  localDayKey,
} from './shared-ebike-logic.ts'
import {createInitialTwoWheelOpState, resolveTwoWheelTransition} from './ebike-state-coupling.ts'
import {EBIKE_SHARED_MAX_KMH, resolveEbikeProfile} from './tuning.ts'
import {createBikeControl} from './ride.ts'
import {
  DEFAULT_SHARED_EBIKE_OCCUPANCY_CONFIG,
  SHARED_EBIKE_OCCUPANCY_AWAY_GRACE_SEC,
  SHARED_EBIKE_OCCUPANCY_AWAY_RADIUS_M,
  SHARED_EBIKE_OCCUPANCY_IDLE_TIMEOUT_SEC,
  createSharedEbikeOccupancy,
  registerSharedEbikeUnlockHooks,
  requestSharedEbikeUnlock,
  resetSharedEbikeUnlockHooks,
} from './shared-ebike-unlock.ts'
import {resolveInteraction} from './interact-arbiter.ts'
import * as saveMod from '../game/save.ts'
import * as stateMod from '../game/state.ts'
import * as commerce from '../game/commerce.ts'

class MemoryStorage {
  #map = new Map()
  getItem(k) { return this.#map.has(k) ? this.#map.get(k) : null }
  setItem(k, v) { this.#map.set(k, String(v)) }
  removeItem(k) { this.#map.delete(k) }
  clear() { this.#map.clear() }
}

if (!globalThis.window) {
  globalThis.window = new EventTarget()
}
if (!globalThis.CustomEvent) {
  globalThis.CustomEvent = class CustomEvent extends Event {
    constructor(type, init) {
      super(type)
      this.detail = init?.detail
    }
  }
}

function mulberry32(seed) {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

test('shared e-bike real-life locks: 38 km/h cap, single gear D, no shifting, no high-beam toggle', () => {
  assert.equal(SHARED_EBIKE_MAX_KMH, 38)
  assert.equal(EBIKE_SHARED_MAX_KMH, 38)
  assert.equal(SHARED_EBIKE_COMPENSATION_YUAN, 200)
  assert.equal(SHARED_EBIKE_COMPENSATION_COPY, '商家对于你的不幸感到糟糕的赔偿')

  assert.equal(isSharedEbikeGearLocked('bike', 'shared'), true)
  assert.equal(isSharedEbikeGearLocked('bike', 'normal'), false)
  assert.equal(isSharedEbikeGearLocked('bicycle', 'normal'), false)

  assert.equal(isSharedHeadlightSwitchLocked('bike', 'shared'), true)
  assert.equal(isSharedHeadlightSwitchLocked('bicycle', 'normal'), true)
  assert.equal(isSharedHeadlightSwitchLocked('bike', 'normal'), false)

  assert.equal(clampHeadlightForVehicle('bike', 'shared', 'high'), 'low')
  assert.equal(clampHeadlightForVehicle('bike', 'shared', 'low'), 'low')
  assert.equal(clampHeadlightForVehicle('bicycle', 'normal', 'high'), 'off')
  assert.equal(clampHeadlightForVehicle('bike', 'normal', 'high'), 'high')

  const profile = resolveEbikeProfile('shared', {motorLevel: 3, controllerLevel: 3, batteryLevel: 3})
  assert.equal(profile.tierMaxKmh, 38)
  assert.equal(profile.defaultGear, 1)
  assert.equal(profile.gears.length, 1)
  assert.equal(profile.gears[0].label, 'D')
  assert.equal(profile.gears[0].hint, '限速38')
  assert.equal(profile.gears[0].maxKmh, 38)

  assert.equal(hasEbikeParkGear('bike', 'shared'), false)
  assert.equal(hasEbikeParkGear('bike', 'normal'), false)
  assert.equal(hasEbikeParkGear('bicycle', 'normal'), false)

  const bike = createBikeControl()
  bike.mount(0, 0, 'bike', {vehicleType: 'shared', autoCrash: false, drainEnabled: false, parkStart: true, envHour: 12})
  // IDOK-638: Shared e-bike has NO P-gear lock (even if parkStart:true is passed); twisting throttle moves immediately!
  assert.equal(bike.parkLocked, false, 'shared e-bike must never start in P-gear')
  assert.equal(bike.kickstandDown, false, 'shared e-bike must mount ready to twist-and-go')
  assert.equal(bike.telemetry().parkLocked, false)
  assert.equal(bike.telemetry().gearLabel, 'D')
  assert.equal(bike.telemetry().maxKmh, 38)
  assert.equal(bike.setPark(true, true), false, 'shared e-bike must reject P-gear lock')
  assert.equal(bike.togglePark(true), false, 'shared e-bike togglePark must be a no-op')
  assert.equal(bike.parkLocked, false)
  bike.steer(1, 0, 0.05, true)
  assert(bike.speed > 0, `shared e-bike must accelerate immediately on throttle after mount, got speed=${bike.speed}`)
  assert.equal(bike.telemetry().throttleBlockedByPark, false)

  bike.setGear(4)
  bike.shiftGear(1)
  bike.shiftGear(-1)
  assert.equal(bike.gear, 1)
  assert.equal(bike.gearCount, 1)
  assert.equal(bike.telemetry().gearLabel, 'D')

  // State-coupling module guarantees neither shared nor personal e-bikes enter P-gear or kickstand lock
  const sharedMountOp = resolveTwoWheelTransition(createInitialTwoWheelOpState(), {
    type: 'mount', kind: 'bike', verifyMode: false, nightLevel: 0, parkStart: true, shared: true,
  }).state
  assert.equal(sharedMountOp.parkLocked, false)
  assert.equal(sharedMountOp.kickstandDown, false)
  const personalMountOp = resolveTwoWheelTransition(createInitialTwoWheelOpState(), {
    type: 'mount', kind: 'bike', verifyMode: false, nightLevel: 0, parkStart: true, shared: false,
  }).state
  assert.equal(personalMountOp.parkLocked, false)
  assert.equal(personalMountOp.kickstandDown, false)
  const personalDismountOp = resolveTwoWheelTransition(personalMountOp, {
    type: 'dismount', kind: 'bike', shared: false,
  }).state
  assert.equal(personalDismountOp.parkLocked, false)
  assert.equal(personalDismountOp.kickstandDown, false)

  // Full throttle caps strictly at 38 km/h with zero wheelie
  let peakKmh = 0
  for (let i = 0; i < 200; i++) {
    bike.steer(1, 0, 0.05, true, {wheelie: 1})
    peakKmh = Math.max(peakKmh, bike.speed * 3.6)
  }
  assert(peakKmh >= 36 && peakKmh <= 38.2, `expected shared peak near 38 km/h, got ${peakKmh.toFixed(2)}`)
  assert.equal(bike.wheelie, 0)

  // Shared e-bike cannot toggle high beam, and manual presses do NOT freeze night auto-light
  assert.equal(bike.headlight, 'off')
  assert.equal(bike.cycleHeadlight(), 'off')
  assert.equal(bike.setHeadlight('high', true), 'off')
  assert.equal(bike.setHeadlight('low', true), 'off')
  bike.setEnvironmentHour(21)
  assert.equal(bike.headlight, 'low', 'night auto single-state base light must still turn on')
  assert.equal(bike.cycleHeadlight(), 'low', 'cycling headlight at night must stay locked on low, never high')
  assert.equal(bike.setHeadlight('high', true), 'low')
  bike.setEnvironmentHour(10)
  assert.equal(bike.headlight, 'off', 'daytime auto-off must still work because headlightManual stayed false')

  // Shared bicycle also locks headlight switching (stays off)
  const ped = createBikeControl()
  ped.mount(0, 0, 'bicycle', {autoCrash: false, envHour: 21})
  assert.equal(ped.headlight, 'off')
  assert.equal(ped.cycleHeadlight(), 'off')
  assert.equal(ped.setHeadlight('high', true), 'off')
  assert.equal(ped.setHeadlight('low', true), 'off')

  // Personal / normal e-bike has no P-gear or kickstand lock: accelerates immediately, remembers gear across mount, and cycles headlights
  const personal = createBikeControl()
  personal.mount(0, 0, 'bike', {vehicleType: 'normal', autoCrash: false, drainEnabled: false, parkStart: true, envHour: 12})
  assert.equal(personal.parkLocked, false, 'personal e-bike must start ready to ride with no P-gear lock')
  assert.equal(personal.kickstandDown, false, 'personal e-bike must have no kickstand lock')
  personal.steer(1, 0, 0.05, true)
  assert(personal.speed > 0, 'personal e-bike throttle must accelerate immediately after mount')
  assert.equal(personal.gearCount, 4)
  personal.setGear(4)
  assert.equal(personal.gear, 4)
  // Remounting with remembered initialGear or keepGear preserves the rider's selected gear
  personal.mount(0, 0, 'bike', {vehicleType: 'normal', autoCrash: false, drainEnabled: false, initialGear: 4, envHour: 12})
  assert.equal(personal.gear, 4, 'remounting with initialGear must restore previous gear')
  personal.setGear(3)
  personal.mount(0, 0, 'bike', {vehicleType: 'normal', autoCrash: false, drainEnabled: false, keepGear: true, envHour: 12})
  assert.equal(personal.gear, 3, 'remounting with keepGear must preserve previous gear')
  assert.equal(personal.cycleHeadlight(), 'low')
  assert.equal(personal.cycleHeadlight(), 'high')
  assert.equal(personal.cycleHeadlight(), 'off')
})

test('turn-event detector rolls at most once per deliberate turn (never 60fps re-roll), handles grace/speed/wiggle/cooldown', () => {
  let rolls = 0
  const det = createSharedTurnSlipDetector({
    rng: () => {
      rolls++
      return 0.5
    },
  })

  // 1. Mount grace window (3.0s): turning during first 3s must NOT roll
  for (let i = 0; i < 150; i++) {
    det.step({dt: 1 / 60, speed: 5.5, steerInput: 1, dYaw: -0.025, isSharedEbike: true, enabled: true})
  }
  assert.equal(rolls, 0, 'turns during 3s mount grace window must not roll')

  // Advance past 3s straight
  for (let i = 0; i < 60; i++) {
    det.step({dt: 1 / 60, speed: 5.5, steerInput: 0, dYaw: 0, isSharedEbike: true, enabled: true})
  }
  assert.equal(rolls, 0, 'straight riding must never roll')

  // 2. Low forward speed (< 2.2 m/s) or reversing must never roll
  for (let i = 0; i < 60; i++) {
    det.step({dt: 1 / 60, speed: 1.5, steerInput: 1, dYaw: -0.03, isSharedEbike: true, enabled: true})
    det.step({dt: 1 / 60, speed: -2.8, steerInput: 1, dYaw: -0.03, isSharedEbike: true, enabled: true})
  }
  assert.equal(rolls, 0, 'low speed and reverse turning must not roll')

  // 3. Micro-taps / zig-zag wiggle below minTurnYawRad must NOT accumulate into a roll
  for (let i = 0; i < 40; i++) {
    const dir = i % 2 === 0 ? 1 : -1
    det.step({dt: 1 / 60, speed: 5.5, steerInput: dir * 0.8, dYaw: -dir * 0.02, isSharedEbike: true, enabled: true})
  }
  assert.equal(rolls, 0, 'rapid wiggle/oscillation must not accumulate signed yaw into a turn')

  // 4. Holding a continuous right turn for 5 full seconds at 60fps (300 frames!) must roll EXACTLY ONCE
  for (let i = 0; i < 300; i++) {
    const res = det.step({dt: 1 / 60, speed: 6.0, steerInput: 1, dYaw: -0.025, isSharedEbike: true, enabled: true})
    assert.equal(res.slipped, false)
  }
  assert.equal(rolls, 1, '5 seconds continuous turn at 60fps must trigger exactly 1 roll, not 300')

  // 5. Straighten out for 0.3s, wait remaining cooldown, then execute a second left turn -> rolls ONCE more
  for (let i = 0; i < 150; i++) {
    det.step({dt: 1 / 60, speed: 6.0, steerInput: 0, dYaw: 0, isSharedEbike: true, enabled: true})
  }
  for (let i = 0; i < 60; i++) {
    det.step({dt: 1 / 60, speed: 6.0, steerInput: -1, dYaw: 0.025, isSharedEbike: true, enabled: true})
  }
  assert.equal(rolls, 2, 'second distinct turn after straightening + cooldown must roll once')
})

test('1% turn-slip probability boundary & Monte Carlo 100,000-turn distribution verification', () => {
  // Exact boundary check: < 0.01 slips, >= 0.01 safe
  const detHit = createSharedTurnSlipDetector({mountGraceSec: 0, rng: () => 0.009999})
  const detMiss = createSharedTurnSlipDetector({mountGraceSec: 0, rng: () => 0.01})
  let hit = false
  let miss = false
  for (let i = 0; i < 30; i++) {
    if (detHit.step({dt: 1 / 60, speed: 6.0, steerInput: 1, dYaw: -0.025, isSharedEbike: true, enabled: true}).slipped) hit = true
    if (detMiss.step({dt: 1 / 60, speed: 6.0, steerInput: 1, dYaw: -0.025, isSharedEbike: true, enabled: true}).slipped) miss = true
  }
  assert.equal(hit, true, 'rng=0.009999 must trigger slip (< 0.01)')
  assert.equal(miss, false, 'rng=0.01 must NOT trigger slip (exact 1% open upper bound)')

  // Monte Carlo: 100,000 independent turns with deterministic PRNG
  const prng = mulberry32(20261127)
  const detMc = createSharedTurnSlipDetector({
    mountGraceSec: 0,
    cooldownSec: 0,
    straightResetSec: 0.05,
    minTurnHoldSec: 0.05,
    minTurnYawRad: 0.1,
    rng: prng,
  })
  const TARGET_TURNS = 100_000
  let slips = 0
  let totalRolls = 0
  for (let t = 0; t < TARGET_TURNS; t++) {
    const dir = t % 2 === 0 ? 1 : -1
    // Complete one deliberate turn in 4 frames (4 * 0.02s = 0.08s, 4 * 0.04 = 0.16 rad)
    for (let f = 0; f < 4; f++) {
      const r = detMc.step({dt: 0.02, speed: 6.0, steerInput: dir, dYaw: -dir * 0.04, isSharedEbike: true, enabled: true})
      if (r.rolled) totalRolls++
      if (r.slipped) slips++
    }
    // Straighten out (4 frames = 0.08s > straightResetSec)
    for (let f = 0; f < 4; f++) {
      detMc.step({dt: 0.02, speed: 6.0, steerInput: 0, dYaw: 0, isSharedEbike: true, enabled: true})
    }
  }
  assert.equal(totalRolls, TARGET_TURNS, 'every distinct turn must produce exactly 1 roll')
  const empiricalRate = slips / totalRolls
  assert(
    empiricalRate >= 0.0085 && empiricalRate <= 0.0115,
    `expected ~1% slip rate over ${TARGET_TURNS} turns, got ${(empiricalRate * 100).toFixed(3)}% (${slips}/${totalRolls})`,
  )
  assert.equal(DEFAULT_SHARED_TURN_SLIP_CONFIG.slipProbability, SHARED_EBIKE_SLIP_PROBABILITY)
})

test('ride.ts distinguishes shared_turn_slip from manual hard-brake slip and hooks IDOK-540 ebike_slip knockdown', () => {
  const bike = createBikeControl()
  bike.mount(0, 0, 'bike', {
    vehicleType: 'shared',
    autoCrash: true,
    drainEnabled: false,
    parkStart: false,
    sharedSlipEnabled: true,
    sharedSlipMountGraceSec: 0,
    sharedSlipRng: () => 0.005,
  })
  // Accelerate straight above 2.2 m/s
  for (let i = 0; i < 30; i++) bike.steer(1, 0, 0.05, true)
  assert.equal(bike.crashPhase, 'none')
  assert(bike.speed >= 2.2)

  // Turn right -> triggers shared_turn_slip
  for (let i = 0; i < 30; i++) {
    bike.steer(1, 1, 0.05, true)
    if (bike.crashPhase !== 'none') break
  }
  assert.equal(bike.crashPhase, 'sliding')
  assert.equal(bike.crashState.reason, 'slip')
  assert.equal(bike.crashState.cause, 'shared_turn_slip')
  assert.equal(bike.crashState.knockdown.kind, 'ebike_slip')
  assert.equal(bike.crashState.knockdown.variant, 'bike_slide')
  assert.equal(bike.telemetry().crashCause, 'shared_turn_slip')

  // Manual hard-brake slip on normal/shared bike must NOT set crashCause = 'shared_turn_slip' (anti-farm!)
  const manualBike = createBikeControl()
  manualBike.mount(0, 0, 'bike', {
    vehicleType: 'shared',
    autoCrash: true,
    drainEnabled: false,
    parkStart: false,
    sharedSlipEnabled: false,
  })
  for (let i = 0; i < 60; i++) manualBike.steer(1, 0, 0.05, true)
  manualBike.triggerSlip({side: 1})
  assert.equal(manualBike.crashState.reason, 'slip')
  assert.equal(manualBike.crashState.cause, '', 'manual triggerSlip must NOT masquerade as shared_turn_slip')
})

test('damaged shared e-bike lockout in unlock flow and interact-arbiter priority', () => {
  let hookCalled = false
  registerSharedEbikeUnlockHooks({
    beforeUnlock: () => {
      hookCalled = true
      return {ok: true, code: 'OK', charged: 0, balanceAfter: 999, feeYuan: 0, message: '', phase: 'active'}
    },
  })
  const damagedSolo = requestSharedEbikeUnlock({
    bikeId: 'bay_1',
    sessionKey: 's_dmg_1',
    soloEnabled: true,
    alreadyUnlocked: true,
    damaged: true,
  })
  const damagedTour = requestSharedEbikeUnlock({
    bikeId: 'bay_1',
    sessionKey: 's_dmg_2',
    soloEnabled: false,
    alreadyUnlocked: false,
    damaged: true,
  })
  resetSharedEbikeUnlockHooks()

  assert.equal(hookCalled, false, 'DAMAGED check must short-circuit before custom hooks')
  assert.equal(damagedSolo.ok, false)
  assert.equal(damagedSolo.code, 'DAMAGED')
  assert.equal(damagedSolo.charged, 0)
  assert.equal(damagedTour.ok, false)
  assert.equal(damagedTour.code, 'DAMAGED')

  const baseCtx = {
    soloEnabled: true,
    active: true,
    modalOrOverlayBlocked: false,
    crashed: false,
    standingUp: false,
    pickingUpKind: null,
    aboardKind: null,
    inQuietZone: false,
    nearDownedVehicle: null,
    nearShop: null,
    nearServiceBay: null,
    nearVehicle: null,
    nearDamagedVehicle: {kind: 'bike', downed: true, damaged: true, distance: 1.5, ownership: 'shared', ebikeTier: 'shared'},
    nearBoat: null,
  }
  const onlyDamaged = resolveInteraction(baseCtx)
  assert.equal(onlyDamaged.action, 'damaged_vehicle')
  assert.equal(onlyDamaged.label, '已损坏 · 无法骑行')

  // Healthy neighboring vehicle ALWAYS wins over damaged bike
  const withHealthy = resolveInteraction({
    ...baseCtx,
    nearVehicle: {kind: 'bike', downed: false, distance: 3.1, ownership: 'shared', ebikeTier: 'shared'},
  })
  assert.equal(withHealthy.action, 'mount_vehicle')
  assert.equal(withHealthy.label, '解锁共享电动车（¥2）')
})

test('Wangcheng drinks door yields to a rideable vehicle outside the shop, keeps [F] inside', () => {
  const ctx = {
    soloEnabled: false,
    active: true,
    modalOrOverlayBlocked: false,
    crashed: false,
    standingUp: false,
    pickingUpKind: null,
    aboardKind: null,
    inQuietZone: false,
    nearDownedVehicle: null,
    nearServiceBay: null,
    nearBoat: null,
    nearVehicle: {kind: 'car', downed: false, distance: 3.9, ownership: 'personal'},
  }
  const door = {shopId: 'wangcheng_drinks_shop', brandName: '蜜雪林城', displayName: '蜜雪林城', distance: 1.2}
  const outside = resolveInteraction({...ctx, nearShop: {...door, yieldsToVehicle: true}})
  assert.equal(outside.action, 'mount_vehicle', 'car parked at the shop front must stay mountable')
  const inside = resolveInteraction({...ctx, nearShop: {...door, displayName: '点单 · 蜜雪林城', distance: 0}})
  assert.equal(inside.action, 'open_shop')
  assert.equal(inside.label, '点单 · 蜜雪林城')
  const noVehicle = resolveInteraction({...ctx, nearVehicle: null, nearShop: {...door, yieldsToVehicle: true}})
  assert.equal(noVehicle.action, 'open_shop')
})

test('compensation ledger credits +¥200 persistently, enforces permanent bay claim + 10m cooldown + 2/day cap, and merges cleanly', () => {
  const mem = new MemoryStorage()
  globalThis.localStorage = mem
  saveMod.resetSaveForTesting(100, mem)

  const events = []
  const off = stateMod.onEvent(ev => events.push(ev))
  const t0 = new Date(2026, 10, 27, 10, 0, 0).getTime()

  // 1st payout succeeds (+¥200) without polluting missionsDone
  const r1 = commerce.creditSharedEbikeCompensation({bikeKey: '100,200', nowMs: t0})
  assert.equal(r1.ok, true)
  assert.equal(r1.code, 'OK')
  assert.equal(r1.credited, 200)
  assert.equal(r1.balanceAfter, 300)
  assert.equal(stateMod.getState().money, 300)
  assert.equal(saveMod.getActiveSaveSnapshot().missionsDone.length, 0, 'compensation must not pollute missionsDone')
  assert.deepEqual(saveMod.getActiveSaveSnapshot().economy.claimedSharedEbikeComp, ['100,200'])
  assert.equal(events.length, 1)
  assert.equal(events[0].type, 'money:change')
  assert.equal(events[0].delta, 200)
  assert.equal(events[0].reason, SHARED_EBIKE_COMPENSATION_REASON)

  // Same bay immediately rejected
  const dup = commerce.creditSharedEbikeCompensation({bikeKey: '100,200', nowMs: t0 + SHARED_EBIKE_COMP_COOLDOWN_MS + 1000})
  assert.equal(dup.ok, false)
  assert.equal(dup.code, 'ALREADY_CLAIMED')

  // Different bay within 10 min cooldown rejected
  const cool = commerce.creditSharedEbikeCompensation({bikeKey: '110,210', nowMs: t0 + 60_000})
  assert.equal(cool.ok, false)
  assert.equal(cool.code, 'COOLDOWN')

  // Different bay after 10 min succeeds (2nd of the day)
  const r2 = commerce.creditSharedEbikeCompensation({bikeKey: '110,210', nowMs: t0 + SHARED_EBIKE_COMP_COOLDOWN_MS})
  assert.equal(r2.ok, true)
  assert.equal(r2.balanceAfter, 500)

  // 3rd bay same calendar day hits daily cap (max 2/day)
  const cap = commerce.creditSharedEbikeCompensation({
    bikeKey: '120,220',
    nowMs: t0 + SHARED_EBIKE_COMP_COOLDOWN_MS * 2,
  })
  assert.equal(cap.ok, false)
  assert.equal(cap.code, 'DAILY_CAP')
  assert.equal(SHARED_EBIKE_COMP_DAILY_CAP, 2)

  // Next calendar day resets daily cap, while original bay '100,200' remains permanently claimed even after >70 tx ring overflow!
  for (let i = 0; i < 70; i++) {
    commerce.unlockSharedEbike({sessionKey: `ring_flush_${i}`, feeYuan: 2})
  }
  const nextDayMs = new Date(2026, 10, 28, 10, 0, 0).getTime()
  const stillClaimed = commerce.creditSharedEbikeCompensation({bikeKey: '100,200', nowMs: nextDayMs})
  assert.equal(stillClaimed.ok, false)
  assert.equal(stillClaimed.code, 'ALREADY_CLAIMED', 'permanent bay claim must survive txHistoryRing eviction')

  const nextDayOk = commerce.creditSharedEbikeCompensation({bikeKey: '120,220', nowMs: nextDayMs})
  assert.equal(nextDayOk.ok, true)
  assert.equal(nextDayOk.credited, 200)

  // Persist reload & cloud merge integrity
  const reloaded = saveMod.loadLocalSave(mem).save
  assert(reloaded.economy.claimedSharedEbikeComp.includes('100,200'))
  assert(reloaded.economy.claimedSharedEbikeComp.includes('120,220'))
  assert.equal(reloaded.economy.sharedEbikeCompState.dayKey, localDayKey(nextDayMs))
  assert.equal(reloaded.economy.sharedEbikeCompState.dayCount, 1)

  const cloudCopy = saveMod.cloneSave(reloaded)
  cloudCopy.economy.claimedSharedEbikeComp = ['999,999']
  const merged = saveMod.mergeCloudAndLocalSave(reloaded, cloudCopy, nextDayMs + 1000)
  assert(merged.economy.claimedSharedEbikeComp.includes('100,200'))
  assert(merged.economy.claimedSharedEbikeComp.includes('999,999'))

  // Pure eligibility helper check & 512-entry sanitize cap
  const elig = evaluateSharedEbikeCompEligibility(['a'], 'b', {lastAt: t0, dayKey: localDayKey(t0), dayCount: 1}, t0 + 1000)
  assert.equal(elig.allowed, false)
  assert.equal(elig.reason, 'cooldown')

  const bloated = saveMod.cloneSave(reloaded)
  bloated.economy.claimedSharedEbikeComp = Array.from({length: 600}, (_, i) => `bay_${i}`)
  const sanitizedBloated = saveMod.sanitizeSave(bloated, nextDayMs + 2000).save
  assert.equal(sanitizedBloated.economy.claimedSharedEbikeComp.length, 512)
  assert.equal(sanitizedBloated.economy.claimedSharedEbikeComp[0], 'bay_88')
  assert.equal(sanitizedBloated.economy.claimedSharedEbikeComp[511], 'bay_599')

  off()
})

test('knocked down: the shared [F] prompt turns into "Space 起身" and outranks everything nearby', () => {
  const ctx = {
    soloEnabled: true,
    active: true,
    modalOrOverlayBlocked: false,
    crashed: true,
    canGetUp: true,
    standingUp: false,
    pickingUpKind: null,
    aboardKind: null,
    inQuietZone: false,
    nearDownedVehicle: null,
    nearShop: null,
    nearServiceBay: null,
    nearVehicle: {kind: 'bike', downed: false, distance: 1.2, ownership: 'shared', ebikeTier: 'shared'},
    nearBoat: null,
  }
  const lying = resolveInteraction(ctx)
  assert.equal(lying.action, 'get_up')
  assert.equal(lying.label, '起身')
  assert.equal(lying.key, 'Space')
  assert.equal(lying.disabled, false)
  // falling / rising: no prompt at all
  const busy = resolveInteraction({...ctx, canGetUp: false})
  assert.equal(busy.action, 'none')
  assert.equal(busy.label, '')
  // ordinary prompts keep the F key cap
  const upright = resolveInteraction({...ctx, crashed: false, canGetUp: false})
  assert.equal(upright.action, 'mount_vehicle')
  assert.equal(upright.key, undefined)
})

test('shared e-bike occupancy survives dismount, tip-over/crash pickup, and brief departures; clears on switch or prolonged leave', () => {
  assert.equal(SHARED_EBIKE_OCCUPANCY_AWAY_RADIUS_M, 15)
  assert.equal(SHARED_EBIKE_OCCUPANCY_AWAY_GRACE_SEC, 30)
  assert.equal(SHARED_EBIKE_OCCUPANCY_IDLE_TIMEOUT_SEC, 180)
  assert.equal(DEFAULT_SHARED_EBIKE_OCCUPANCY_CONFIG.awayRadiusM, 15)

  const mem = new MemoryStorage()
  globalThis.localStorage = mem
  saveMod.resetSaveForTesting(20, mem)

  const returnedSessions = []
  registerSharedEbikeUnlockHooks({
    onReturn: req => {
      returnedSessions.push(req.sessionKey)
      return {ok: true, phase: 'idle'}
    },
  })

  try {
    const occ = createSharedEbikeOccupancy()
    const bikeAMesh = {userData: {ownership: 'shared'}}

    // 1. Initial unlock charges ¥2 and claims occupancy
    const u1 = requestSharedEbikeUnlock(
      {bikeId: 'bay_a', sessionKey: 'sess_a1', soloEnabled: true, alreadyUnlocked: false},
      commerce.unlockSharedEbike,
    )
    assert.equal(u1.ok, true)
    assert.equal(u1.charged, 2)
    assert.equal(stateMod.getState().money, 18)
    occ.claim({sessionKey: 'sess_a1', bikeId: 'bay_a', target: bikeAMesh, soloEnabled: true})
    assert.equal(occ.matches(bikeAMesh), true)
    assert.equal(bikeAMesh.userData.sharedUnlockSession, 'sess_a1')

    // 2. Normal dismount converts mesh -> marker: occupancy persists and remount costs ¥0
    const bikeAMarker = {userData: {...bikeAMesh.userData}}
    occ.rebindTarget(bikeAMarker)
    occ.markDismounted()
    assert.equal(occ.matches(bikeAMarker), true)
    for (let i = 0; i < 60; i++) {
      const r = occ.step({dt: 0.1, mounted: false, distanceM: 2, soloEnabled: true})
      assert.equal(r.released, false)
    }
    const remountAfterDismount = requestSharedEbikeUnlock(
      {bikeId: 'bay_a', sessionKey: 'sess_a1', soloEnabled: true, alreadyUnlocked: occ.matches(bikeAMarker)},
      commerce.unlockSharedEbike,
    )
    assert.equal(remountAfterDismount.ok, true)
    assert.equal(remountAfterDismount.charged, 0)
    assert.equal(stateMod.getState().money, 18)

    // 3. Crash / kickstand tip-over -> downed mesh -> pickup converts back to marker -> remount costs ¥0
    const bikeADowned = {userData: {...bikeAMarker.userData}}
    occ.claim({sessionKey: 'sess_a1', bikeId: 'bay_a', target: bikeADowned, soloEnabled: true})
    assert.equal(returnedSessions.length, 0, 'reclaiming own active session must not trigger return')
    occ.markDismounted(bikeADowned)
    // Even if player briefly slides/walks 18m away (< 30s) before coming back to pick it up
    for (let i = 0; i < 100; i++) {
      const r = occ.step({dt: 0.1, mounted: false, distanceM: 18, soloEnabled: true})
      assert.equal(r.released, false)
    }
    // Player returns within 15m -> away timer resets
    const backNear = occ.step({dt: 0.1, mounted: false, distanceM: 3, soloEnabled: true})
    assert.equal(backNear.released, false)
    assert.equal(occ.getSession()?.awayElapsedSec, 0)

    // Pickup relocates downed mesh -> upright marker & touches interaction timer
    const bikeAUpright = {userData: {...bikeADowned.userData}}
    occ.rebindTarget(bikeAUpright)
    occ.touchTarget()
    assert.equal(occ.matches(bikeAUpright), true)
    assert.equal(occ.getSession()?.dismountedElapsedSec, 0)
    const remountAfterCrash = requestSharedEbikeUnlock(
      {bikeId: 'bay_a', sessionKey: 'sess_a1', soloEnabled: true, alreadyUnlocked: occ.matches(bikeAUpright)},
      commerce.unlockSharedEbike,
    )
    assert.equal(remountAfterCrash.ok, true)
    assert.equal(remountAfterCrash.charged, 0)
    assert.equal(stateMod.getState().money, 18)

    // 4. Leaving > 15m away continuously for >= 30s releases occupancy -> returning charges ¥2
    occ.markDismounted(bikeAUpright)
    let expired = null
    for (let i = 0; i < 299; i++) {
      const r = occ.step({dt: 0.1, mounted: false, distanceM: 20, soloEnabled: true})
      assert.equal(r.released, false, `must not expire before 30s (step ${i})`)
    }
    expired = occ.step({dt: 0.1, mounted: false, distanceM: 20, soloEnabled: true})
    assert.equal(expired.released, true)
    assert.equal(expired.reason, 'away_timeout')
    assert.equal(occ.matches(bikeAUpright), false)
    assert.equal(bikeAUpright.userData.sharedUnlockSession, undefined)
    assert.deepEqual(returnedSessions, ['sess_a1'])

    const reborrowAfterAway = requestSharedEbikeUnlock(
      {bikeId: 'bay_a', sessionKey: 'sess_a2', soloEnabled: true, alreadyUnlocked: occ.matches(bikeAUpright)},
      commerce.unlockSharedEbike,
    )
    assert.equal(reborrowAfterAway.ok, true)
    assert.equal(reborrowAfterAway.charged, 2)
    assert.equal(stateMod.getState().money, 16)
    occ.claim({sessionKey: 'sess_a2', bikeId: 'bay_a', target: bikeAUpright, soloEnabled: true})

    // 5. Switching to another shared bike clears bike A and claims bike B (¥2)
    occ.markDismounted(bikeAUpright)
    const bikeBMesh = {userData: {ownership: 'shared'}}
    assert.equal(occ.matches(bikeBMesh), false)
    const uBikeB = requestSharedEbikeUnlock(
      {bikeId: 'bay_b', sessionKey: 'sess_b1', soloEnabled: true, alreadyUnlocked: occ.matches(bikeBMesh)},
      commerce.unlockSharedEbike,
    )
    assert.equal(uBikeB.ok, true)
    assert.equal(uBikeB.charged, 2)
    assert.equal(stateMod.getState().money, 14)
    occ.claim({sessionKey: 'sess_b1', bikeId: 'bay_b', target: bikeBMesh, soloEnabled: true})
    assert.equal(occ.matches(bikeAUpright), false)
    assert.equal(bikeAUpright.userData.sharedUnlockSession, undefined)
    assert.equal(occ.matches(bikeBMesh), true)
    assert.deepEqual(returnedSessions, ['sess_a1', 'sess_a2'])

    // 6. Prolonged off-bike idle (even within 15m) releases after 180s
    occ.markDismounted(bikeBMesh)
    for (let i = 0; i < 1799; i++) {
      const r = occ.step({dt: 0.1, mounted: false, distanceM: 4, soloEnabled: true})
      assert.equal(r.released, false)
    }
    const idleExp = occ.step({dt: 0.1, mounted: false, distanceM: 4, soloEnabled: true})
    assert.equal(idleExp.released, true)
    assert.equal(idleExp.reason, 'idle_timeout')
    assert.equal(occ.matches(bikeBMesh), false)

    // 7. Multiplayer peer takeover releases immediately
    const bikeCMesh = {userData: {ownership: 'shared'}}
    occ.claim({sessionKey: 'sess_c1', bikeId: 'bay_c', target: bikeCMesh, soloEnabled: true})
    occ.markDismounted(bikeCMesh)
    const peerRes = occ.step({dt: 0.016, mounted: false, distanceM: 2, takenByPeer: true, soloEnabled: true})
    assert.equal(peerRes.released, true)
    assert.equal(peerRes.reason, 'taken_by_peer')
    assert.equal(occ.matches(bikeCMesh), false)
  } finally {
    resetSharedEbikeUnlockHooks()
  }
})
