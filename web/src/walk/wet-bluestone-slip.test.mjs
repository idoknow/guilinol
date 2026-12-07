import assert from 'node:assert/strict'
import test from 'node:test'
import {computeTactileAcrossU} from '../tactile-uv.ts'
import {computeWetBluestoneGrip, DRY_BLUESTONE_GRIP, stepGroundedFootVelocity} from './wet-bluestone-slip.ts'

const CFG = {
  walk: 1.65,
  accel: 50,
  decel: 135,
  grip: 220,
  pivotBoost: 2.2,
}

function simulateBrakeDistance(initialSpeed, gripFn) {
  let vx = initialSpeed
  let vz = 0
  let dist = 0
  let steps = 0
  const dt = 1 / 60
  while ((vx !== 0 || vz !== 0) && steps < 240) {
    const grip = gripFn(Math.hypot(vx, vz))
    ;({vx, vz} = stepGroundedFootVelocity(vx, vz, 0, 0, 0, 0, dt, CFG, true, grip))
    dist += Math.hypot(vx, vz) * dt
    steps++
  }
  return {dist, steps, finalSpeed: Math.hypot(vx, vz)}
}

test('computeWetBluestoneGrip is strictly a no-op in dry weather or non-bluestone surfaces, and active city-wide on rainy sidewalks', () => {
  // Clear / tiny drizzle on Taiping Rd sidewalk
  assert.deepEqual(
    computeWetBluestoneGrip({rain: 0, x: -1240, z: -60, surfaceKind: 'sidewalk', speed: 6}),
    DRY_BLUESTONE_GRIP,
  )
  assert.deepEqual(
    computeWetBluestoneGrip({rain: 0.08, x: -1240, z: -60, surfaceKind: 'sidewalk', speed: 6}),
    DRY_BLUESTONE_GRIP,
  )
  // Rain on asphalt road or grass terrain
  assert.deepEqual(
    computeWetBluestoneGrip({rain: 1, x: -1240, z: -60, surfaceKind: 'road', speed: 6}),
    DRY_BLUESTONE_GRIP,
  )
  assert.deepEqual(
    computeWetBluestoneGrip({rain: 1, x: -1240, z: -60, surfaceKind: 'ground', speed: 6}),
    DRY_BLUESTONE_GRIP,
  )
  // Rain on outer-district city-wide bluestone sidewalk (Qixing / East) slips identically; road stays dry-grip
  const outerWet = computeWetBluestoneGrip({rain: 1, x: 900, z: 0, surfaceKind: 'sidewalk', speed: 6})
  assert.ok(
    outerWet.slipAmount > 0.9,
    `outer sidewalk should get city-wide wet bluestone slip, got ${outerWet.slipAmount}`,
  )
  assert.deepEqual(computeWetBluestoneGrip({rain: 1, x: 900, z: 0, surfaceKind: 'road', speed: 6}), DRY_BLUESTONE_GRIP)
  // Non-finite inputs must safely return DRY_BLUESTONE_GRIP (never pollute physics with NaN)
  assert.deepEqual(
    computeWetBluestoneGrip({rain: Number.NaN, x: -1240, z: -60, surfaceKind: 'sidewalk', speed: 6}),
    DRY_BLUESTONE_GRIP,
  )
  assert.deepEqual(
    computeWetBluestoneGrip({rain: 1, x: Number.NaN, z: -60, surfaceKind: 'sidewalk', speed: 6}),
    DRY_BLUESTONE_GRIP,
  )
  // Rain on non-bluestone landmark outside scenic quarters (must not slip on mall/bridge steps)
  assert.deepEqual(
    computeWetBluestoneGrip({rain: 1, x: -880, z: -162, surfaceKind: 'landmark', speed: 6}),
    DRY_BLUESTONE_GRIP,
  )
})

test('rainy old-city bluestone sidewalk yields subtle bounded braking glide and lateral turn drift', () => {
  const dryWalk = simulateBrakeDistance(1.65, () => DRY_BLUESTONE_GRIP)
  const wetOldCityWalk = simulateBrakeDistance(1.65, speed =>
    computeWetBluestoneGrip({rain: 1, x: -1240, z: -60, surfaceKind: 'sidewalk', speed}),
  )
  const dryRun = simulateBrakeDistance(9, () => DRY_BLUESTONE_GRIP)
  const wetOldCityRun = simulateBrakeDistance(9, speed =>
    computeWetBluestoneGrip({rain: 1, x: -880, z: -162, surfaceKind: 'sidewalk', speed}),
  )
  const wetScenicRun = simulateBrakeDistance(9, speed =>
    computeWetBluestoneGrip({rain: 1, x: -584, z: -142, surfaceKind: 'landmark', speed}),
  )

  // Always settles to exact zero velocity
  assert.equal(wetOldCityWalk.finalSpeed, 0)
  assert.equal(wetOldCityRun.finalSpeed, 0)
  assert.equal(wetScenicRun.finalSpeed, 0)

  // Walk: subtle ~8-20 cm half-step wet shoe glide vs near-instant dry stop
  assert.ok(
    wetOldCityWalk.dist > dryWalk.dist + 0.06 && wetOldCityWalk.dist < 0.28,
    `walk glide=${wetOldCityWalk.dist.toFixed(3)}m dry=${dryWalk.dist.toFixed(3)}m`,
  )
  // Run: noticeable but safe ~0.9-1.8 m skid vs ~0.25-0.35 m dry stop, slicker than chiseled scenic stone
  assert.ok(
    wetOldCityRun.dist > dryRun.dist + 0.55 && wetOldCityRun.dist < 2.0,
    `run glide=${wetOldCityRun.dist.toFixed(3)}m dry=${dryRun.dist.toFixed(3)}m`,
  )
  assert.ok(
    wetOldCityRun.dist > wetScenicRun.dist + 0.25 && wetScenicRun.dist > dryRun.dist + 0.15,
    `expected oldCity(${wetOldCityRun.dist.toFixed(3)}) > scenic(${wetScenicRun.dist.toFixed(3)}) > dry(${dryRun.dist.toFixed(3)})`,
  )

  // Sharp 90-degree turn retains slightly more lateral inertia on wet old-city bluestone
  const wetGrip = computeWetBluestoneGrip({rain: 1, x: -900, z: 180, surfaceKind: 'sidewalk', speed: 9})
  const dryTurn = stepGroundedFootVelocity(9, 0, 0, 1, 1, 9, 1 / 60, CFG, true, DRY_BLUESTONE_GRIP)
  const wetTurn = stepGroundedFootVelocity(9, 0, 0, 1, 1, 9, 1 / 60, CFG, true, wetGrip)
  assert.ok(wetTurn.vx > dryTurn.vx + 1.5, `lateral drift wet=${wetTurn.vx.toFixed(2)} dry=${dryTurn.vx.toFixed(2)}`)
})

test('computeTactileAcrossU produces seamless [0,1] across-strip U on straight, curved, and tile-split ribbons', () => {
  // Straight N-S strip split across a 256 m tile boundary (tile A z=230..256, tile B z=0..26)
  const tileA = [
    [
      {x: 10.0, y: 230},
      {x: 10.35, y: 230},
      {x: 10.35, y: 256},
      {x: 10.0, y: 256},
    ],
  ]
  const tileB = [
    [
      {x: 10.0, y: 0},
      {x: 10.35, y: 0},
      {x: 10.35, y: 26},
      {x: 10.0, y: 26},
    ],
  ]
  const uA = computeTactileAcrossU(tileA)
  const uB = computeTactileAcrossU(tileB)
  // Both tiles must label the west edge (x=10.0, indices 0 & 3) identically!
  assert.deepEqual(uA, uB)
  assert.equal(uA[0], uA[3])
  assert.equal(uA[1], uA[2])
  assert.notEqual(uA[0], uA[1])

  // Curved 8-vertex ribbon (two 0.35 m end caps + two curved long chains)
  const curved = [
    [
      {x: 0.0, y: 0.0},
      {x: 0.35, y: 0.0},
      {x: 0.55, y: 5.0},
      {x: 1.35, y: 10.0},
      {x: 1.0, y: 10.05},
      {x: 0.2, y: 5.05},
    ],
  ]
  const uCurved = computeTactileAcrossU(curved)
  assert.equal(uCurved[1], uCurved[2])
  assert.equal(uCurved[2], uCurved[3])
  assert.equal(uCurved[4], uCurved[5])
  assert.equal(uCurved[5], uCurved[0])
  assert.notEqual(uCurved[1], uCurved[4])

  // 90-degree L-corner ribbon cleanly miters outer chain (u=0/1) vs inner chain (u=1/0)
  const lCorner = [
    [
      {x: 0, y: 0},
      {x: 8, y: 0},
      {x: 8, y: 0.35},
      {x: 0.35, y: 0.35},
      {x: 0.35, y: 8},
      {x: 0, y: 8},
    ],
  ]
  const uL = computeTactileAcrossU(lCorner)
  assert.equal(uL[5], uL[0])
  assert.equal(uL[0], uL[1])
  assert.equal(uL[2], uL[3])
  assert.equal(uL[3], uL[4])
  assert.notEqual(uL[0], uL[3])

  // Multi-arm T-junction ribbon now labels every long arm cleanly via local winding-side pass (0 on one side, 1 on opposite)
  const tJunction = [
    [
      {x: 0, y: 0},
      {x: 8, y: 0},
      {x: 8, y: 0.35},
      {x: 4.35, y: 0.35},
      {x: 4.35, y: 6},
      {x: 4, y: 6},
      {x: 4, y: 0.35},
      {x: 0, y: 0.35},
    ],
  ]
  const uT = computeTactileAcrossU(tJunction)
  assert.equal(uT[0], 1)
  assert.equal(uT[1], 1)
  assert.equal(uT[2], 0)
  assert.equal(uT[7], 0)
  assert.notEqual(uT[4], uT[5])

  // Square 0.35 x 0.35 m warning pad (aspect 1.0 < 1.35) must return -1 warning dome-dots instead of ribs
  const squarePad = [
    [
      {x: 0, y: 0},
      {x: 0.35, y: 0},
      {x: 0.35, y: 0.35},
      {x: 0, y: 0.35},
    ],
  ]
  assert.ok(computeTactileAcrossU(squarePad).every(v => v === -1))

  // Corridor with an opposite-wound inner tree-pit hole keeps opposite u across both upper and lower strips!
  const withHole = [
    [
      {x: 0, y: 0},
      {x: 10, y: 0},
      {x: 10, y: 1.0},
      {x: 0, y: 1.0},
    ],
    [
      {x: 4, y: 0.35},
      {x: 4, y: 0.65},
      {x: 6, y: 0.65},
      {x: 6, y: 0.35},
    ],
  ]
  const uHole = computeTactileAcrossU(withHole)
  // Outer bottom (0,1) = 1, outer top (2,3) = 0; inner hole bottom (7,4) = 0, inner hole top (5,6) = 1!
  assert.equal(uHole[0], 1)
  assert.equal(uHole[2], 0)
  assert.equal(uHole[4], 0)
  assert.equal(uHole[5], 1)

  // Gently curving near-N-S ribbon with notch must NOT flip 0 <-> 1 across x=0
  const nsWiggle = [
    [
      {x: 0.0, y: 0},
      {x: 0.35, y: 0},
      {x: 0.36, y: 10},
      {x: 0.35, y: 20},
      {x: 0.0, y: 20},
      {x: 0.01, y: 10},
    ],
  ]
  const uNs = computeTactileAcrossU(nsWiggle)
  assert.equal(uNs[1], uNs[2])
  assert.equal(uNs[2], uNs[3])
  assert.equal(uNs[4], uNs[5])
  assert.equal(uNs[5], uNs[0])
  assert.notEqual(uNs[1], uNs[4])

  // Multi-arm notched ribbon with short (<0.55 m) smooth curve chords must flood-fill exact 0/1 (never 0.5)
  const curvedNotched = [
    [
      {x: 0, y: 0},
      {x: 4, y: 0},
      {x: 4.4, y: 0.04},
      {x: 4.8, y: 0.12},
      {x: 8, y: 0.6},
      {x: 8, y: 0.95},
      {x: 4.8, y: 0.47},
      {x: 4.4, y: 0.39},
      {x: 4, y: 0.35},
      {x: 2.35, y: 0.35},
      {x: 2.35, y: 3},
      {x: 2, y: 3},
      {x: 2, y: 0.35},
      {x: 0, y: 0.35},
    ],
  ]
  const uCurveNotch = computeTactileAcrossU(curvedNotched)
  assert.equal(uCurveNotch[2], uCurveNotch[1])
  assert.equal(uCurveNotch[3], uCurveNotch[1])
  assert.equal(uCurveNotch[6], uCurveNotch[5])
  assert.equal(uCurveNotch[7], uCurveNotch[5])
  assert.notEqual(uCurveNotch[2], uCurveNotch[7])

  // Oblique ~35-deg bevelled end-cap (real Zhongshan Mid Rd path #208) must NOT merge cap into return side
  const bevelCap = [
    [
      {x: 121.23, y: 109.3},
      {x: 121.12, y: 109.63},
      {x: 163.69, y: 122.99},
      {x: 187.41, y: 130.4},
      {x: 187.04, y: 129.92},
      {x: 163.79, y: 122.66},
    ],
  ]
  const uBevel = computeTactileAcrossU(bevelCap)
  assert.equal(uBevel[1], uBevel[2])
  assert.equal(uBevel[2], uBevel[3])
  assert.equal(uBevel[4], uBevel[5])
  assert.equal(uBevel[5], uBevel[0])
  assert.notEqual(uBevel[1], uBevel[4])

  // Tiny irregular pad with no long edges falls back cleanly to -1 warning dome-dots
  const tinyPad = [
    [
      {x: 0, y: 0},
      {x: 0.5, y: 0},
      {x: 0.5, y: 0.5},
      {x: 0, y: 0.5},
    ],
  ]
  const uPad = computeTactileAcrossU(tinyPad)
  assert.ok(
    uPad.every(v => v === -1),
    `expected -1 fallback for tiny irregular pad, got ${JSON.stringify(uPad)}`,
  )
})
