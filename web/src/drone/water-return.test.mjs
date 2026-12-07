import assert from 'node:assert/strict'
import test from 'node:test'
import {waterReturn} from './water-return.ts'

test('returns null when the crash point is already on dry land', () => {
  const res = waterReturn(-1830, -220, {
    waterY: () => null,
    groundAt: () => 155,
  })
  assert.equal(res, null)
  assert.equal(waterReturn(NaN, 0, {waterY: () => 154, groundAt: () => 155}), null)
})

test('washes a water wreck onto the bank on the preferred pilot side', () => {
  // Lake strip: water for x in [-20, 20], dry banks on both sides (x < -20 or x > 20).
  const waterY = x => (x > -20 && x < 20 ? 154 : null)
  const groundAt = x => (x > -20 && x < 20 ? 151.5 : 155.2)
  const west = waterReturn(0, 0, {waterY, groundAt, prefer: [{x: -35, z: 0}]})
  assert.ok(west, 'finds a shore point')
  assert.ok(west.x <= -20, `prefers west bank toward pilot, got x=${west.x}`)
  assert.equal(waterY(west.x, west.z), null)
  assert.equal(west.y, 155.2)

  const east = waterReturn(0, 0, {waterY, groundAt, prefer: [{x: 35, z: 0}]})
  assert.ok(east, 'finds east bank when pilot is on east side')
  assert.ok(east.x >= 20, `prefers east bank toward pilot, got x=${east.x}`)
})

test('skips submerged riverbed under a bridge and blocked buildings', () => {
  // Water everywhere except:
  // - x in [8, 16]: bridge deck (waterY = null due to coveredWater, but terrain groundAt = 151 < waterLevel 154)
  // - x >= 18, z in [-10, 10]: blocked building on shore
  // - x <= -18: open dry bank
  const waterY = x => {
    if (x >= 8 && x <= 16) return null
    if (x >= 18 || x <= -18) return null
    return 154
  }
  const groundAt = x => (x >= 18 || x <= -18 ? 155.0 : 151.0)
  const blockedAt = (x, _y, z) => x >= 18 && Math.abs(z) <= 10
  const spot = waterReturn(0, 0, {waterY, groundAt, blockedAt, prefer: [{x: 20, z: 0}]})
  assert.ok(spot)
  assert.ok(spot.y >= 154, `must not land on submerged riverbed under bridge, got y=${spot.y}`)
  assert.equal(blockedAt(spot.x, spot.y + 0.6, spot.z), false, 'must not land inside a blocked building')
})

test('falls back to preferred dry shore when water exceeds radial search', () => {
  const waterY = (x, z) => (Math.hypot(x, z) < 300 ? 154 : null)
  const groundAt = (x, z) => (Math.hypot(x, z) < 300 ? 150 : 156)
  const spot = waterReturn(0, 0, {
    waterY,
    groundAt,
    prefer: [{x: 0, z: 50}, {x: 350, z: 0}],
  })
  assert.deepEqual(spot, {x: 350, y: 156, z: 0})
})

test('relocateDamage persists a saved water wreck to dry shore', async () => {
  const store = new Map([['glol.drone-health', JSON.stringify({
    fpv: {battery: 60, damage: {cause: '落水', x: -1520, y: 152, z: -280, since: 42}},
  })]])
  globalThis.localStorage = {getItem: key => store.get(key) ?? null, setItem: (key, value) => { store.set(key, value) }}
  const health = await import('./health.ts')
  const moved = health.relocateDamage('fpv', {x: -1540, y: 155.5, z: -280})
  assert.deepEqual([moved?.x, moved?.y, moved?.z, moved?.since], [-1540, 155.5, -280, 42])
  const persisted = JSON.parse(store.get('glol.drone-health'))
  assert.equal(persisted.fpv.damage.x, -1540)
  assert.equal(persisted.fpv.damage.y, 155.5)
})
