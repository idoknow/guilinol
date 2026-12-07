import assert from 'node:assert/strict'
import test from 'node:test'
import {LANDMARK_APRON_MAX_LIFT_M, resolveRestoreFloorY} from './resume-height.ts'

test('resolveRestoreFloorY keeps ground-level landmark aprons like Shizijie ebike shop above slab', () => {
  // Shizijie ne_apron at shop_shizijie_ebike: terrain 151.50m, landmark apron 151.991m (+0.491m)
  const y = resolveRestoreFloorY({
    terrainY: 151.5,
    support: {y: 151.991, kind: 'landmark'},
    inBridgeDutyBounds: false,
    inLandmarkShell: false,
  })
  assert.ok(Math.abs(y - (151.991 + 0.055)) < 1e-6)
})

test('resolveRestoreFloorY falls back to terrain for high landmark roofs outside bridge duty bounds', () => {
  const y = resolveRestoreFloorY({
    terrainY: 151.5,
    support: {y: 151.5 + LANDMARK_APRON_MAX_LIFT_M + 3.0, kind: 'landmark'},
    inBridgeDutyBounds: false,
    inLandmarkShell: false,
  })
  assert.ok(Math.abs(y - (151.5 + 0.055)) < 1e-6)
})

test('resolveRestoreFloorY preserves Jiefang bridge landmark deck inside bridge duty bounds', () => {
  const y = resolveRestoreFloorY({
    terrainY: 146.0,
    support: {y: 157.8, kind: 'landmark'},
    inBridgeDutyBounds: true,
    inLandmarkShell: false,
  })
  assert.ok(Math.abs(y - (157.8 + 0.055)) < 1e-6)
})

test('resolveRestoreFloorY rejects landmark support when inside a hollow landmark shell', () => {
  const y = resolveRestoreFloorY({
    terrainY: 151.5,
    support: {y: 151.561, kind: 'landmark'},
    inBridgeDutyBounds: false,
    inLandmarkShell: true,
  })
  assert.ok(Math.abs(y - (151.5 + 0.055)) < 1e-6)
})

test('resolveRestoreFloorY keeps non-landmark walkable supports (deck, sidewalk, road)', () => {
  for (const kind of ['deck', 'sidewalk', 'road', 'ground']) {
    const y = resolveRestoreFloorY({
      terrainY: 150.0,
      support: {y: 155.2, kind},
      inBridgeDutyBounds: false,
      inLandmarkShell: false,
    })
    assert.ok(Math.abs(y - (155.2 + 0.055)) < 1e-6, `kind=${kind}`)
  }
})
