import assert from 'node:assert/strict'
import test from 'node:test'
import {migrateLoadedWaterWrecks, waterReturn} from './water-return.ts'

test('returns null when the crash point is already on dry land', () => {
  const res = waterReturn(-1830, -220, {
    waterY: () => null,
    groundAt: () => 155,
  })
  assert.equal(res, null)
  assert.equal(waterReturn(Number.NaN, 0, {waterY: () => 154, groundAt: () => 155}), null)
})

test('washes a water wreck onto the bank on the preferred pilot side', () => {
  // Lake strip: water for x in [-20, 20], flat dry banks on both sides (x <= -20 or x >= 20).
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

test('never misclassifies unloaded tiles (groundAt = NaN) as dry shore', () => {
  // Loaded tile is x in [-20, 40]; x > 40 is an unloaded water tile where waterY=null and groundAt=NaN.
  // Only x <= -22 is a loaded dry bank.
  const waterY = x => (x > -20 && x <= 40 ? 154 : null)
  const groundAt = x => {
    if (x > 40) return Number.NaN
    return x > -20 ? 151 : 155.5
  }
  const spot = waterReturn(30, 0, {waterY, groundAt, prefer: [{x: 60, z: 0}]})
  assert.ok(spot, 'finds the loaded dry bank on the opposite side instead of unloaded tile')
  assert.ok(spot.x <= -20, `must skip unloaded x > 40 tile, got x=${spot.x}`)
  assert.equal(spot.y, 155.5)

  // If no loaded dry bank exists anywhere, must return null rather than picking an unloaded tile.
  const none = waterReturn(30, 0, {
    waterY: x => (x <= 40 ? 154 : null),
    groundAt: x => (x <= 40 ? 151 : Number.NaN),
    prefer: [{x: 80, z: 0}],
  })
  assert.equal(none, null)
})

test('handles nearshore wet cells and under-bridge riverbeds while leaving dry bridge decks alone', () => {
  // openWater (waterY) returns null everywhere (simulating nearshore transition cell or coveredWater under bridge),
  // while wetWaterAt detects real wet cells except when refY is on a dry bridge deck at y=162.
  const wetWaterAt = (x, _z, refY) => {
    if (x <= -18 || x >= 18) return null
    if (x >= 8 && x <= 14 && refY !== undefined && refY >= 160) return null
    return 154
  }
  const groundAt = x => (x <= -18 || x >= 18 ? 155 : 151)

  // Under-bridge riverbed crash (refY = 152) -> washed onto dry shore.
  const underBridge = waterReturn(10, 0, {
    wetWaterAt,
    waterY: () => null,
    groundAt,
    refY: 152,
    prefer: [{x: 24, z: 0}],
  })
  assert.ok(underBridge, 'under-bridge riverbed wreck is washed to dry shore')
  assert.ok(underBridge.y >= 154)

  // Crash on dry bridge deck (refY = 162) -> stays on bridge, not relocated.
  const onBridge = waterReturn(10, 0, {
    wetWaterAt,
    waterY: () => null,
    groundAt,
    refY: 162,
  })
  assert.equal(onBridge, null)

  // crash('落水') on last-frame nearshore transition cell where wetWaterAt is null -> force=true still washes ashore.
  const forced = waterReturn(-18, 0, {
    wetWaterAt: x => (x > -18 && x < 18 ? 154 : null),
    groundAt,
    force: true,
    prefer: [{x: -30, z: 0}],
  })
  assert.ok(forced, 'forced water crash still resolves a flat dry shore spot')
  assert.ok(forced.x <= -20, `moves inland off the wet edge, got x=${forced.x}`)
})

test('filters out steep embankments (45°-60°) in favor of a flat bank', () => {
  // Water for x in (-12, 12).
  // East bank (x >= 12): 55° steep cliff (dy/dx = 1.43).
  // West bank (x <= -12): flat promenade at y = 155.5.
  const wetWaterAt = x => (x > -12 && x < 12 ? 154 : null)
  const groundAt = x => {
    if (x > -12 && x < 12) return 151
    if (x >= 12) return 154 + (x - 12) * 1.43
    return 155.5
  }
  const spot = waterReturn(0, 0, {wetWaterAt, groundAt, prefer: [{x: 25, z: 0}]})
  assert.ok(spot, 'finds flat west bank even though steep east bank is toward prefer')
  assert.ok(spot.x <= -12, `must reject steep east bank, got x=${spot.x}`)
  assert.equal(spot.y, 155.5)
})

test('prefers walk-physics findWalkableDry and enforces campus exclusion', () => {
  let excludePassed = null
  const spot = waterReturn(0, 0, {
    wetWaterAt: (x, z) => (Math.hypot(x, z) < 15 ? 154 : null),
    groundAt: () => 151,
    findWalkableDry: (_x, _z, exclude) => {
      excludePassed = exclude
      return {x: -22, y: 155.4, z: 4}
    },
  })
  assert.deepEqual(spot, {x: -22, y: 155.4, z: 4})
  assert.equal(typeof excludePassed, 'function')
  // Closed campus point (桂林市第十八中学 interior) must be excluded.
  assert.equal(excludePassed(5310, 5190), false)
})

test('falls back to preferred dry shore when water exceeds radial search', () => {
  const waterY = (x, z) => (Math.hypot(x, z) < 300 ? 154 : null)
  const groundAt = (x, z) => (Math.hypot(x, z) < 300 ? 150 : 156)
  const spot = waterReturn(0, 0, {
    waterY,
    groundAt,
    prefer: [
      {x: 0, z: 50},
      {x: 350, z: 0},
    ],
  })
  assert.deepEqual(spot, {x: 350, y: 156, z: 0})
})

test('migrateLoadedWaterWrecks relocates distant (>48 m) saved wrecks once loaded and caches per tileRevision', () => {
  const damages = new Map([['fpv', {x: -1520, y: 152, z: -280, cause: '落水'}]])
  const cache = new Map()
  const navUpdates = []
  let rescueCalls = 0
  let loaded = false

  const run = rev =>
    migrateLoadedWaterWrecks({
      ids: ['fpv'],
      tileRevision: rev,
      damageOf: id => damages.get(id) ?? null,
      isTileLoaded: () => loaded,
      rescue: id => {
        rescueCalls++
        const shore = {x: -1548, y: 155.6, z: -280}
        damages.set(id, {...damages.get(id), ...shore})
        return shore
      },
      onRelocated: (id, prev, shore) => {
        navUpdates.push({id, prev, shore})
      },
      cache,
    })

  // Unloaded tile: skipped, no rescue call.
  assert.deepEqual(run(1), [])
  assert.equal(rescueCalls, 0)
  // Same tileRevision: memoised, still 0 calls.
  assert.deepEqual(run(1), [])
  assert.equal(rescueCalls, 0)

  // Tile streams in (revision bumps to 2): distant wreck migrates immediately and updates nav target.
  loaded = true
  assert.deepEqual(run(2), ['fpv'])
  assert.equal(rescueCalls, 1)
  assert.equal(navUpdates.length, 1)
  assert.deepEqual(navUpdates[0].prev, {x: -1520, y: 152, z: -280})
  assert.deepEqual(navUpdates[0].shore, {x: -1548, y: 155.6, z: -280})

  // Subsequent ticks at same revision do not rescan.
  assert.deepEqual(run(2), [])
  assert.equal(rescueCalls, 1)
})

test('relocateDamage persists a saved water wreck to dry shore', async () => {
  const store = new Map([
    [
      'glol.drone-health',
      JSON.stringify({
        fpv: {battery: 60, damage: {cause: '落水', x: -1520, y: 152, z: -280, since: 42}},
      }),
    ],
  ])
  globalThis.localStorage = {
    getItem: key => store.get(key) ?? null,
    setItem: (key, value) => {
      store.set(key, value)
    },
  }
  const health = await import('./health.ts')
  const moved = health.relocateDamage('fpv', {x: -1540, y: 155.5, z: -280})
  assert.deepEqual([moved?.x, moved?.y, moved?.z, moved?.since], [-1540, 155.5, -280, 42])
  const persisted = JSON.parse(store.get('glol.drone-health'))
  assert.equal(persisted.fpv.damage.x, -1540)
  assert.equal(persisted.fpv.damage.y, 155.5)
})
