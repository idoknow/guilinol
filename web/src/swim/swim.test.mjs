import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {
  DRY_WATER_SAMPLE,
  DEFAULT_SWIM_CONFIG,
} from './types.ts'
import {
  WATER_DRY_SENTINEL,
  WATER_GRID_STRIDE,
  isDryAboveWater,
  sampleTileWater,
  sampleWaterFlow,
  stepSwimFlowPhase,
} from './water-query.ts'
import {
  SWIM_WALKOUT_MAX_RISE,
  createSwimController,
  evaluateSwimBankMove,
  resolveOxygenTone,
  wadeSpeedScale,
} from './state.ts'
import {computeSwimPoseAngles} from './pose.ts'
import {
  OXYGEN_METER_FULL,
  bindOxygenMeter,
  oxygenMeterHtml,
  oxygenMeterView,
} from './oxygen-hud.ts'
import {resolveInteraction} from '../walk/interact-arbiter.ts'

function makeGrid(fillWater = WATER_DRY_SENTINEL, fillBed = 1480) {
  const len = WATER_GRID_STRIDE * WATER_GRID_STRIDE
  const water = new Int16Array(len).fill(fillWater)
  const bed = new Int16Array(len).fill(fillBed)
  return {tileX: 0, tileZ: 0, water, bed}
}

function makeWaterSample(depth, overrides = {}) {
  const waterY = overrides.waterY ?? 148.0
  return {
    inWater: depth > 0.02,
    waterY: depth > 0.02 ? waterY : NaN,
    bedY: depth > 0.02 ? waterY - depth : NaN,
    depth: depth > 0.02 ? depth : 0,
    flowX: overrides.flowX ?? 0,
    flowZ: overrides.flowZ ?? 0,
    bodyKind: overrides.bodyKind ?? 'lijiang',
  }
}

const ZERO_INPUT = {
  wishX: 0,
  wishZ: 0,
  inputMag: 0,
  wantsSprint: false,
  ascend: false,
  jumpPulse: false,
  dive: false,
  cameraPitch: 0.3,
  facingYaw: 0,
  canSprint: true,
}

test('water-query: dry cell, full-wet cell, and partial-wet shoreline triangle clipping', () => {
  const dryGrid = makeGrid(WATER_DRY_SENTINEL, 1500)
  assert.deepEqual(sampleTileWater(10, 10, dryGrid), DRY_WATER_SAMPLE)

  // Full wet cell at col=2, row=3 (x in [8, 12], z in [12, 16]): water=148.0m, bed=145.5m -> depth=2.5m
  const wetGrid = makeGrid(1480, 1455)
  const s = sampleTileWater(10, 14, wetGrid)
  assert.equal(s.inWater, true)
  assert.ok(Math.abs(s.waterY - 148.0) < 1e-6)
  assert.ok(Math.abs(s.bedY - 145.5) < 1e-6)
  assert.ok(Math.abs(s.depth - 2.5) < 1e-6)

  // Shoreline cell (col=0, row=0): only corner (0,0) is wet at 148.0m with bed=146.0m; dry corners at bed=149.0m.
  const shoreGrid = makeGrid(WATER_DRY_SENTINEL, 1490)
  shoreGrid.water[0] = 1480
  shoreGrid.bed[0] = 1460
  // Near (0.4, 0.4) inside wet portion of triangle (fx+fz=0.2 <= 1): bed interpolates to 146.6 -> depth=1.4m
  const nearWet = sampleTileWater(0.4, 0.4, shoreGrid)
  assert.equal(nearWet.inWater, true)
  assert.ok(nearWet.depth > 1.0 && nearWet.depth < 1.8)
  // Near (3.6, 3.6) in dry opposite triangle (fx+fz > 1, all 3 vertices dry sentinel): dry
  const farDry = sampleTileWater(3.6, 3.6, shoreGrid)
  assert.equal(farDry.inWater, false)
})

test('water-query: Guilin river flow (Lijiang / Taohua downstream, Four Lakes calm)', () => {
  // Lijiang channel near Jiefang Bridge (-179, 69) flows roughly southward (+z, slight -x)
  const li = sampleWaterFlow(-179, 69)
  assert.equal(li.bodyKind, 'lijiang')
  const liSpd = Math.hypot(li.flowX, li.flowZ)
  assert.ok(liSpd > 0.35 && liSpd < 0.55, `Lijiang speed ${liSpd}`)
  assert.ok(li.flowZ > 0.2, 'Lijiang flows south (+z)')

  // Taohua River (-1614, 1075) flows roughly eastward (+x)
  const tao = sampleWaterFlow(-1614, 1075)
  assert.equal(tao.bodyKind, 'taohua')
  assert.ok(Math.hypot(tao.flowX, tao.flowZ) > 0.15)

  // Ronghu & Shanhu are calm lakes (0 flow)
  const ronghu = sampleWaterFlow(-1340, 320)
  assert.equal(ronghu.bodyKind, 'lake')
  assert.equal(ronghu.flowX, 0)
  assert.equal(ronghu.flowZ, 0)
  const shanhu = sampleWaterFlow(-880, 540)
  assert.equal(shanhu.bodyKind, 'lake')
  assert.equal(shanhu.flowX, 0)
})

test('water-query: bridge deck above waterline stays dry and never pulls walkers into swimming', () => {
  const w = makeWaterSample(3.0, {waterY: 148.0})
  assert.equal(isDryAboveWater(153.2, w, 153.2), true)
  assert.equal(isDryAboveWater(148.4, w, 148.3), true)
  assert.equal(isDryAboveWater(147.5, w, null), false)
  // Swimming under a high bridge deck: supportY is far above footY -> NOT onDryBridge
  assert.equal(isDryAboveWater(147.2, w, 154.0), false)
})

test('state: dry -> wading -> surface -> wading -> dry hysteresis and speed scaling', () => {
  const ctrl = createSwimController()
  assert.ok(wadeSpeedScale(0.22) >= 0.9 && wadeSpeedScale(0.95) < 0.65)

  // Dry ground
  let r = ctrl.step(1 / 60, {
    x: 0, z: 0, footY: 149.0, incomingVx: 1.5, incomingVy: 0, incomingVz: 0,
    water: DRY_WATER_SAMPLE, onDryBridge: true, ceilingY: Infinity, climbCandidate: null,
  }, ZERO_INPUT)
  assert.equal(r.snapshot.phase, 'dry')

  // Step into 0.55m shallow water -> wading
  r = ctrl.step(1 / 60, {
    x: 2, z: 0, footY: 148.0, incomingVx: 1.5, incomingVy: 0, incomingVz: 0,
    water: makeWaterSample(0.55), onDryBridge: false, ceilingY: Infinity, climbCandidate: null,
  }, {...ZERO_INPUT, wishX: 1, inputMag: 1})
  assert.equal(r.snapshot.phase, 'wading')
  assert.equal(r.snapshot.stroke, 'wade')
  assert.equal(r.snapshot.headUnderWater, false)

  // Walk deeper into 1.6m water -> surface swimming
  r = ctrl.step(1 / 60, {
    x: 5, z: 0, footY: 146.4, incomingVx: 1.0, incomingVy: 0, incomingVz: 0,
    water: makeWaterSample(1.6), onDryBridge: false, ceilingY: Infinity, climbCandidate: null,
  }, {...ZERO_INPUT, wishX: 1, inputMag: 1})
  assert.equal(r.snapshot.phase, 'surface')
  assert.ok(r.events.some(e => e.kind === 'plunge'))

  // Depth 0.92m is inside hysteresis band (between 0.84 exit and 1.02 enter) -> stays surface
  r = ctrl.step(1 / 60, {
    x: 6, z: 0, footY: r.resolvedFootY, incomingVx: r.vx, incomingVy: r.vy, incomingVz: r.vz,
    water: makeWaterSample(0.92), onDryBridge: false, ceilingY: Infinity, climbCandidate: null,
  }, ZERO_INPUT)
  assert.equal(r.snapshot.phase, 'surface')

  // Depth drops to 0.65m (< 0.84 exit) -> back to wading
  r = ctrl.step(1 / 60, {
    x: 7, z: 0, footY: r.resolvedFootY, incomingVx: r.vx, incomingVy: r.vy, incomingVz: r.vz,
    water: makeWaterSample(0.65), onDryBridge: false, ceilingY: Infinity, climbCandidate: null,
  }, ZERO_INPUT)
  assert.equal(r.snapshot.phase, 'wading')

  // Depth drops to 0.10m (< 0.16 wade exit) -> dry land
  r = ctrl.step(1 / 60, {
    x: 8, z: 0, footY: r.resolvedFootY, incomingVx: r.vx, incomingVy: r.vy, incomingVz: r.vz,
    water: makeWaterSample(0.10), onDryBridge: false, ceilingY: Infinity, climbCandidate: null,
  }, ZERO_INPUT)
  assert.equal(r.snapshot.phase, 'dry')
})

test('state: plunge entry, buoyancy equilibrium, breaststroke vs freestyle speed, and river flow', () => {
  const ctrl = createSwimController()
  const water = makeWaterSample(3.5, {waterY: 148.0, flowX: 0, flowZ: 0.45})

  // Jump from a bridge/dock (vy = -7 m/s) into 3.5m water
  let r = ctrl.step(1 / 60, {
    x: 0, z: 0, footY: 148.05, incomingVx: 0, incomingVy: -7.0, incomingVz: 0,
    water, onDryBridge: false, ceilingY: Infinity, climbCandidate: null,
  }, ZERO_INPUT)
  assert.equal(r.snapshot.phase, 'surface')
  const plungeEv = r.events.find(e => e.kind === 'plunge')
  assert.ok(plungeEv && plungeEv.power > 1.2, 'high plunge produces strong splash')

  // Settle treading water for 2 seconds -> buoyancy brings chest to waterline & river drifts swimmer +z
  let x = 0, z = 0, y = r.resolvedFootY, vx = r.vx, vy = r.vy, vz = r.vz
  for (let i = 0; i < 120; i++) {
    r = ctrl.step(1 / 60, {
      x, z, footY: y, incomingVx: vx, incomingVy: vy, incomingVz: vz,
      water, onDryBridge: false, ceilingY: Infinity, climbCandidate: null,
    }, ZERO_INPUT)
    x += r.moveX; z += r.moveZ; y = r.resolvedFootY; vx = r.vx; vy = r.vy; vz = r.vz
  }
  assert.equal(r.snapshot.stroke, 'tread')
  assert.ok(z > 0.4, `river flow drifts treading swimmer downstream (+z): ${z}`)
  assert.ok(y > water.bedY + 0.5 && y < water.waterY, `buoyant equilibrium Y=${y}`)

  // Breaststroke swimming upstream (-z) overcomes river flow cleanly
  const zBeforeBreast = z
  for (let i = 0; i < 90; i++) {
    r = ctrl.step(1 / 60, {
      x, z, footY: y, incomingVx: vx, incomingVy: vy, incomingVz: vz,
      water, onDryBridge: false, ceilingY: Infinity, climbCandidate: null,
    }, {...ZERO_INPUT, wishZ: -1, inputMag: 1, wantsSprint: false})
    x += r.moveX; z += r.moveZ; y = r.resolvedFootY; vx = r.vx; vy = r.vy; vz = r.vz
  }
  assert.equal(r.snapshot.stroke, 'breaststroke')
  const breastSpeed = r.snapshot.swimSpeed
  assert.ok(z < zBeforeBreast - 1.5, 'breaststroke swims steadily upstream against flow')

  // Freestyle sprint is significantly faster than breaststroke
  let strokeEvents = 0, kickEvents = 0
  for (let i = 0; i < 90; i++) {
    r = ctrl.step(1 / 60, {
      x, z, footY: y, incomingVx: vx, incomingVy: vy, incomingVz: vz,
      water, onDryBridge: false, ceilingY: Infinity, climbCandidate: null,
    }, {...ZERO_INPUT, wishZ: -1, inputMag: 1, wantsSprint: true})
    x += r.moveX; z += r.moveZ; y = r.resolvedFootY; vx = r.vx; vy = r.vy; vz = r.vz
    for (const ev of r.events) {
      if (ev.kind === 'stroke') strokeEvents++
      if (ev.kind === 'kick') kickEvents++
    }
  }
  assert.equal(r.snapshot.stroke, 'freestyle')
  assert.ok(r.snapshot.swimSpeed > breastSpeed + 0.8, `freestyle ${r.snapshot.swimSpeed} > breast ${breastSpeed}`)
  assert.ok(strokeEvents >= 3 && kickEvents >= 4, 'freestyle emits synchronized stroke and kick splashes')
})

test('state: diving underwater, riverbed clamp, oxygen drain, emergency auto-surface, and ceiling rescue', () => {
  const ctrl = createSwimController({oxygenMaxSec: 10})
  const deepWater = makeWaterSample(3.2, {waterY: 148.0})
  const shallowWater = makeWaterSample(1.15, {waterY: 148.0})

  // Enter shallow water -> diving rejected because depth < diveMinWaterDepth (1.42m)
  let r = ctrl.step(1 / 60, {
    x: 0, z: 0, footY: 147.5, incomingVx: 0, incomingVy: 0, incomingVz: 0,
    water: shallowWater, onDryBridge: false, ceilingY: Infinity, climbCandidate: null,
  }, {...ZERO_INPUT, dive: true})
  assert.equal(r.snapshot.phase, 'surface')

  // Move into deep water and dive
  r = ctrl.step(1 / 60, {
    x: 0, z: 0, footY: 147.2, incomingVx: 0, incomingVy: 0, incomingVz: 0,
    water: deepWater, onDryBridge: false, ceilingY: Infinity, climbCandidate: null,
  }, {...ZERO_INPUT, dive: true})
  assert.equal(r.snapshot.phase, 'diving')
  assert.ok(r.events.some(e => e.kind === 'dive'))

  // Hold dive down for 4s -> clamps strictly above riverbed (bedY + diveFloorClearance) and drains oxygen
  let y = r.resolvedFootY, vx = r.vx, vy = r.vy, vz = r.vz
  const minAllowedY = deepWater.bedY + DEFAULT_SWIM_CONFIG.diveFloorClearance
  let bubbleCount = 0
  for (let i = 0; i < 240; i++) {
    r = ctrl.step(1 / 60, {
      x: 0, z: 0, footY: y, incomingVx: vx, incomingVy: vy, incomingVz: vz,
      water: deepWater, onDryBridge: false, ceilingY: Infinity, climbCandidate: null,
    }, {...ZERO_INPUT, dive: true, wishX: 1, inputMag: 1})
    y = r.resolvedFootY; vx = r.vx; vy = r.vy; vz = r.vz
    assert.ok(r.snapshot.bodyY >= minAllowedY - 1e-4, `riverbed clamp violated: bodyY=${r.snapshot.bodyY} < ${minAllowedY}`)
    assert.ok(r.snapshot.bodyPitch <= 1.75, `underwater dive pitch stays horizontal/gentle: ${r.snapshot.bodyPitch}`)
    for (const ev of r.events) if (ev.kind === 'bubble') bubbleCount++
  }
  assert.equal(r.snapshot.phase, 'diving')
  assert.ok(r.snapshot.oxygen.value < 7.0 && r.snapshot.oxygen.draining)
  assert.ok(bubbleCount >= 6, 'diving emits rising air bubbles')

  // Continue diving until oxygen hits 0 -> triggers emergency auto-surface and reaches surface cleanly!
  let triggeredEmergency = false
  let reachedSurface = false
  for (let i = 0; i < 600; i++) {
    r = ctrl.step(1 / 60, {
      x: 0, z: 0, footY: y, incomingVx: vx, incomingVy: vy, incomingVz: vz,
      water: deepWater, onDryBridge: false, ceilingY: Infinity, climbCandidate: null,
    }, {...ZERO_INPUT, dive: true}) // Even if player still holds dive, emergency surface overrides!
    y = r.resolvedFootY; vx = r.vx; vy = r.vy; vz = r.vz
    if (r.triggeredEmergencySurface) triggeredEmergency = true
    if (triggeredEmergency && r.snapshot.phase === 'surface') {
      reachedSurface = true
      break
    }
  }
  assert.equal(triggeredEmergency, true, 'oxygen depletion triggers emergency surfacing')
  assert.equal(reachedSurface, true, 'emergency surfacing lifts player back to surface even if holding dive')
  assert.equal(r.snapshot.oxygen.exhausted, true, 'exhausted lockout active until recovered to unlock ratio')

  // Surface recovers oxygen and unlocks diving once ratio >= 0.35
  for (let i = 0; i < 60; i++) {
    r = ctrl.step(1 / 60, {
      x: 0, z: 0, footY: y, incomingVx: vx, incomingVy: vy, incomingVz: vz,
      water: deepWater, onDryBridge: false, ceilingY: Infinity, climbCandidate: null,
    }, ZERO_INPUT)
    y = r.resolvedFootY; vx = r.vx; vy = r.vy; vz = r.vz
  }
  assert.ok(r.snapshot.oxygen.ratio >= 0.35)
  assert.equal(r.snapshot.oxygen.exhausted, false)

  // Trapped under a low underwater ceiling during emergency surfacing -> triggers shore rescue after 3.5s
  ctrl.setOxygen(10, false)
  r = ctrl.step(1 / 60, {
    x: 0, z: 0, footY: 147.2, incomingVx: 0, incomingVy: 0, incomingVz: 0,
    water: deepWater, onDryBridge: false, ceilingY: 147.2, climbCandidate: null,
  }, {...ZERO_INPUT, dive: true})
  assert.equal(r.snapshot.phase, 'diving')
  ctrl.setOxygen(0, true)
  y = 146.2
  for (let i = 0; i < 240; i++) {
    r = ctrl.step(1 / 60, {
      x: 0, z: 0, footY: y, incomingVx: 0, incomingVy: 0, incomingVz: 0,
      water: deepWater, onDryBridge: false, ceilingY: 147.2, climbCandidate: null,
    }, ZERO_INPUT)
    y = r.resolvedFootY
    if (r.snapshot.needsShoreRescue) break
  }
  assert.equal(r.snapshot.needsShoreRescue, true, 'trapped emergency surfer requests safe shore rescue')
})

test('state: shore climb boundary completes vault onto dry embankment', () => {
  const ctrl = createSwimController()
  const water = makeWaterSample(2.2, {waterY: 148.0})
  const bank = {x: 1.8, y: 149.1, z: 0, dist: 1.8, rise: 1.1, yaw: -Math.PI / 2}

  let r = ctrl.step(1 / 60, {
    x: 0, z: 0, footY: 147.4, incomingVx: 0, incomingVy: 0, incomingVz: 0,
    water, onDryBridge: false, ceilingY: Infinity, climbCandidate: bank,
  }, ZERO_INPUT)
  assert.equal(r.snapshot.phase, 'surface')
  assert.ok(r.snapshot.climbTarget)

  assert.equal(ctrl.requestClimbShore(), true)
  let x = 0, z = 0, y = r.resolvedFootY, landed = null
  for (let i = 0; i < 40; i++) {
    r = ctrl.step(1 / 60, {
      x, z, footY: y, incomingVx: 0, incomingVy: 0, incomingVz: 0,
      water, onDryBridge: false, ceilingY: Infinity, climbCandidate: bank,
    }, ZERO_INPUT)
    x += r.moveX; z += r.moveZ; y = r.resolvedFootY
    if (r.justClimbedOut) {
      landed = r.climbLandPos
      break
    }
  }
  assert.ok(landed, 'shore climb finishes within climbDurationSec')
  assert.equal(r.snapshot.phase, 'dry')
  assert.ok(Math.abs(landed.x - bank.x) < 1e-4 && Math.abs(landed.y - bank.y) < 1e-4)
})

test('pose: all swim strokes are finite, breaststroke symmetric, freestyle anti-phase', () => {
  for (const stroke of ['tread', 'breaststroke', 'freestyle', 'underwater', 'climb']) {
    const p = computeSwimPoseAngles(stroke, 1.25, 1.2, 0.5)
    assert.ok(Number.isFinite(p.figPitch) && Number.isFinite(p.figRoll) && Number.isFinite(p.travellerY) && Number.isFinite(p.travellerZ))
    for (const [name, vec] of Object.entries(p.joints)) {
      for (const v of vec) assert.ok(Number.isFinite(v), `${stroke}.${name} must be finite`)
    }
  }

  const breast = computeSwimPoseAngles('breaststroke', 0.9, 0.88)
  assert.equal(breast.joints.ArmL[0], breast.joints.ArmR[0])
  assert.ok(Math.abs(breast.joints.ArmL[2] + breast.joints.ArmR[2]) < 1e-6)
  assert.equal(breast.joints.ThighL[0], breast.joints.ThighR[0])
  assert.ok(breast.joints.ThighL[0] > 0, 'breaststroke thighs stay angled down below waterline')
  assert.equal(breast.travellerZ, 0, 'prone swim keeps travellerZ=0 so Rx never lifts feet above water')
  assert.ok(breast.travellerY < -0.9, 'prone swim pivots around chest via negative travellerY')

  const free = computeSwimPoseAngles('freestyle', 0, 1.02)
  assert.ok(Math.abs(free.joints.ArmL[0] - free.joints.ArmR[0]) > 2.0, 'freestyle arms are 180 deg out of phase')
  assert.equal(free.travellerZ, 0)
  // Verify over-water recovery arc clears above shoulder line while flutter kick stays submerged.
  const freeRecov = computeSwimPoseAngles('freestyle', Math.PI * 1.5, 1.02)
  assert.ok(freeRecov.joints.ArmL[0] < -1.5, `freestyle recovering arm arcs above water: ${freeRecov.joints.ArmL[0]}`)
  assert.ok(freeRecov.joints.ThighL[0] > 0 && freeRecov.joints.ThighR[0] > 0, 'freestyle thighs stay angled downward')
  assert.ok(freeRecov.joints.ShinL[0] >= -0.35 && freeRecov.joints.ShinR[0] >= -0.35, 'freestyle knees do not hook shoes out of water')
})

test('oxygen-hud: view model, ARIA contract, zero-write diff cache, and CSS design-rules guard', () => {
  assert.equal(OXYGEN_METER_FULL.visible, false)
  assert.equal(OXYGEN_METER_FULL.fill, '1')
  assert.equal(resolveOxygenTone(0.15, true, false, false), 'critical')
  assert.equal(resolveOxygenTone(0.30, true, false, false), 'low')
  assert.equal(resolveOxygenTone(0.50, false, true, false), 'recovering')
  assert.equal(resolveOxygenTone(0, true, false, true), 'exhausted')

  const html = oxygenMeterHtml()
  assert.ok(html.includes('class="swim-o2"'))
  assert.ok(html.includes('role="meter"'))
  assert.ok(html.includes('aria-label="氧气"'))
  assert.ok(html.includes('hidden'))

  let writes = 0
  const textEl = {textContent: '24s'}
  const fakeEl = {
    hidden: true,
    setAttribute() { writes++ },
    style: {setProperty() { writes++ }},
    querySelector: () => textEl,
  }
  const binding = bindOxygenMeter(fakeEl)
  // Full hidden snapshot matches initial -> 0 DOM writes!
  assert.equal(binding.apply({
    value: 24, max: 24, ratio: 1, tone: 'full',
    draining: false, recovering: false, exhausted: false, emergencySurfacing: false, visible: false,
  }), 0)
  assert.equal(writes, 0)

  // Diving snapshot updates DOM and sets text
  const changed = binding.apply({
    value: 11.4, max: 24, ratio: 11.4 / 24, tone: 'normal',
    draining: true, recovering: false, exhausted: false, emergencySurfacing: false, visible: true,
  })
  assert.ok(changed > 0)
  assert.equal(fakeEl.hidden, false)
  assert.equal(textEl.textContent, '12s')

  // Identical second frame -> 0 DOM writes!
  assert.equal(binding.apply({
    value: 11.4, max: 24, ratio: 11.4 / 24, tone: 'normal',
    draining: true, recovering: false, exhausted: false, emergencySurfacing: false, visible: true,
  }), 0)

  // Verify swim.css obeys 山水印 design rules (no backdrop-filter, no decorative gradients, no emojis).
  const css = readFileSync(new URL('./swim.css', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
  assert.equal(/backdrop-filter/i.test(css), false, 'swim.css must not use backdrop-filter')
  assert.equal(/(?<!repeating-)linear-gradient/i.test(css), false, 'swim.css must not use decorative linear-gradient')
})

test('interact-arbiter: swimming near shore prioritizes climb_shore action', () => {
  const decision = resolveInteraction({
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
    nearBoat: {kind: 'free_boat', label: '上船', distance: 2.5},
    nearSwimShore: {label: '上岸', distance: 1.5},
  })
  assert.equal(decision.action, 'climb_shore')
  assert.equal(decision.label, '上岸')
  assert.equal(decision.disabled, false)
})

test('state: steep embankment & underwater dry-bank barrier blocks teleporting out of water', () => {
  const openDeep = makeWaterSample(2.8, {waterY: 148.0})
  const risingShoal = makeWaterSample(0.45, {waterY: 148.0}) // bedY = 147.55

  // Diving must NEVER cross horizontally onto dry land (regardless of bank height) or burrow into a shallow rising bank.
  assert.equal(
    evaluateSwimBankMove({
      phase: 'diving', waterY: 148.0, bodyY: 146.6, footY: 145.75,
      candWater: DRY_WATER_SAMPLE, candOnDryBridge: true, candDryY: 148.1,
    }),
    false,
    'diving blocked from exiting onto even low dry bank',
  )
  assert.equal(
    evaluateSwimBankMove({
      phase: 'diving', waterY: 148.0, bodyY: 146.6, footY: 145.75,
      candWater: DRY_WATER_SAMPLE, candOnDryBridge: true, candDryY: 150.5,
    }),
    false,
    'diving blocked from clipping through high stone embankment',
  )
  assert.equal(
    evaluateSwimBankMove({
      phase: 'diving', waterY: 148.0, bodyY: 146.6, footY: 145.75,
      candWater: risingShoal, candOnDryBridge: false, candDryY: null,
    }),
    false,
    'diving blocked from horizontal burrowing into rising riverbed',
  )
  assert.equal(
    evaluateSwimBankMove({
      phase: 'diving', waterY: 148.0, bodyY: 146.6, footY: 145.75,
      candWater: openDeep, candOnDryBridge: false, candDryY: null,
    }),
    true,
    'diving allowed in open deep water',
  )

  // Surface swimming: steep banks (> waterY + SWIM_WALKOUT_MAX_RISE) are blocked; gentle beaches are passable.
  assert.equal(
    evaluateSwimBankMove({
      phase: 'surface', waterY: 148.0, bodyY: 147.87, footY: 147.02,
      candWater: DRY_WATER_SAMPLE, candOnDryBridge: true, candDryY: 148.0 + SWIM_WALKOUT_MAX_RISE + 0.45,
    }),
    false,
    'surface blocked from swimming straight onto steep embankment',
  )
  assert.equal(
    evaluateSwimBankMove({
      phase: 'surface', waterY: 148.0, bodyY: 147.87, footY: 147.02,
      candWater: openDeep, candOnDryBridge: false, candDryY: null, candLowWallY: 149.1,
    }),
    false,
    'surface blocked by low overhanging stone quay curb inside wet cell',
  )
  assert.equal(
    evaluateSwimBankMove({
      phase: 'surface', waterY: 148.0, bodyY: 147.87, footY: 147.02,
      candWater: DRY_WATER_SAMPLE, candOnDryBridge: true, candDryY: 148.0 + 0.20,
    }),
    true,
    'surface allowed to walk onto gentle beach slope',
  )

  // Wading: sheer vertical wall blocked, gentle shore step-up allowed.
  assert.equal(
    evaluateSwimBankMove({
      phase: 'wading', waterY: 148.0, bodyY: 147.5, footY: 147.5,
      candWater: DRY_WATER_SAMPLE, candOnDryBridge: true, candDryY: 149.8,
    }),
    false,
    'wading blocked from stepping through tall stone wall',
  )
  assert.equal(
    evaluateSwimBankMove({
      phase: 'wading', waterY: 148.0, bodyY: 147.7, footY: 147.7,
      candWater: DRY_WATER_SAMPLE, candOnDryBridge: true, candDryY: 148.25,
    }),
    true,
    'wading allowed onto gentle dry bank',
  )
})

test('water-query & shader guards: periodic flow advection never jumps on bank gradients or leaks into calm lakes', () => {
  let st = {phase1: 0, phase2: 0, weight: 0}
  // Calm lake (flow = 0): weight stays 0 and phase does not drift.
  for (let i = 0; i < 60; i++) {
    st = stepSwimFlowPhase(st, 0, 0, 1, 1 / 60)
  }
  assert.equal(st.weight, 0)
  assert.equal(st.phase1, 0)
  assert.equal(st.phase2, 0)

  // Flowing Lijiang -> bank gradient taper -> dry exit: bounded per-step phase change, always wrapped in [0, 2π).
  const TAU = Math.PI * 2
  for (let i = 0; i < 240; i++) {
    const flowZ = i < 120 ? 0.46 : i < 180 ? 0.46 * (1 - (i - 120) / 60) : 0
    const prev = st
    st = stepSwimFlowPhase(st, -0.1, flowZ, i < 180 ? 1 : 0, 1 / 60)
    assert.ok(st.phase1 >= 0 && st.phase1 < TAU && st.phase2 >= 0 && st.phase2 < TAU)
    const d1 = Math.min(Math.abs(st.phase1 - prev.phase1), TAU - Math.abs(st.phase1 - prev.phase1))
    const d2 = Math.min(Math.abs(st.phase2 - prev.phase2), TAU - Math.abs(st.phase2 - prev.phase2))
    assert.ok(d1 < 0.08 && d2 < 0.16, `bounded phase step across bank gradient: d1=${d1}, d2=${d2}`)
  }
  assert.ok(st.weight < 0.15, 'flow weight smoothly fades out after leaving river')

  // Guard against regressions in water.ts and swim.css
  const waterSrc = readFileSync(new URL('../look/water.ts', import.meta.url), 'utf8')
  assert.equal(waterSrc.includes('uSwimFlow * (uTime'), false, 'water.ts must never multiply mutable flow by unbounded uTime')
  assert.equal(waterSrc.includes('sin((p.x + p.y) * 2.4'), false, 'water.ts must not use orthogonal sin*cos checkerboard caustics')

  const css = readFileSync(new URL('./swim.css', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
  assert.equal(/body\[data-swim\]\s/.test(css) || /body\[data-swim\]:/.test(css), false, 'narrow-desktop swim.css rules must not match wading via bare body[data-swim]')
  assert.ok(css.includes(':not([data-hud="street"])'), 'swim.css excludes street HUD')
  assert.ok(css.includes(':not(:has(.chat-dock[data-open="1"]))'), 'swim.css excludes open chat drawer')
  assert.ok(css.includes(':not(:has(.mp-roster:not([hidden])))'), 'swim.css excludes open roster panel')
})
