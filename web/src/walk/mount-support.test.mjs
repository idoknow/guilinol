// IDOK-1110: mounting and righting a two-wheeler must use the surface the player stands on.
// Measured at 解放桥头 (-20.35, 80.5): road 151.26, the bridge model's riverside landmark tread 150.71,
// terrain 151.10. Taking the tread sank the standing capsule 0.55 m into the carriageway and every
// candidate was refused as "这里太窄了".
import {before, after, test} from 'node:test'
import assert from 'node:assert/strict'
import {mkdtemp, rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {pathToFileURL} from 'node:url'
import {build} from 'esbuild'

let dir
let probeLocalMount
let probeLocalDismount
let probeCarMount
let probeCarDismount
let rideSupport

before(async () => {
  dir = await mkdtemp(join(tmpdir(), 'glol-mount-support-'))
  await build({
    entryPoints: ['web/src/walk/ride.ts', 'web/src/walk/car.ts', 'web/src/walk/support.ts'],
    outdir: dir,
    bundle: true,
    format: 'esm',
    platform: 'node',
    plugins: [
      {
        name: 'stub-rapier',
        setup(b) {
          b.onResolve({filter: /^@dimforge\/rapier3d-compat$/}, () => ({path: 'rapier-stub', namespace: 'stub'}))
          b.onLoad({filter: /.*/, namespace: 'stub'}, () => ({
            contents:
              'export default {Ray: class { constructor(origin, dir) { this.origin = {...origin}; this.dir = {...dir} } }}',
            loader: 'js',
          }))
        },
      },
    ],
    logLevel: 'silent',
  })
  ;({probeLocalMount, probeLocalDismount} = await import(pathToFileURL(join(dir, 'ride.js')).href))
  ;({probeCarMount, probeCarDismount} = await import(pathToFileURL(join(dir, 'car.js')).href))
  ;({rideSupport} = await import(pathToFileURL(join(dir, 'support.js')).href))
})

after(async () => {
  if (dir) await rm(dir, {recursive: true, force: true})
})

const HALF_HEIGHT = 0.56
const RADIUS = 0.29
const TILE = {x: -256, z: 0}

/** A column of surfaces per kind; `walls` are the kinds a horizontal ray stops on. */
function context(layers, {walls = [], wallBetween = false} = {}) {
  const top = kind => {
    const ys = layers[kind] ?? []
    return ys.length ? Math.max(...ys) : null
  }
  const walkable = ['deck', 'deckThin', 'sidewalk', 'road', 'ground', 'landmark']
  const floor = Math.max(...walkable.map(k => top(k) ?? -Infinity))
  return {
    capsule: {},
    shape: {halfHeight: HALF_HEIGHT, radius: RADIUS},
    kinds: new Map(),
    stream: {loaded: new Set([TILE])},
    tileAt: () => TILE,
    wet: () => false,
    insideHouse: () => false,
    surface: (_x, _z, kind, origin = 4000, reach = 6000) => {
      const ys = (layers[kind] ?? []).filter(y => y <= origin && y >= origin - reach)
      return ys.length ? {y: Math.max(...ys), slope: 0, thin: false} : null
    },
    world: {
      castRay: () => (wallBetween ? {timeOfImpact: 0.1} : null),
      intersectionWithShape: pos => pos.y - (HALF_HEIGHT + RADIUS) < floor - 1e-6,
    },
    walls,
  }
}

const ROAD = 151.26
const TREAD = 150.71

test('a bike on the bridge-head road can be mounted although a landmark tread lies under it', () => {
  const ctx = context({road: [ROAD], landmark: [TREAD], ground: [151.1]})
  const res = probeLocalMount(ctx, -21.7, ROAD, 83.4, -20.35, ROAD, 80.5)
  assert.equal(res.ok, true, JSON.stringify(res))
  assert.ok(Math.abs(res.bikeY - ROAD) < 1e-6, `stands on the road, got ${res.bikeY}`)
})

test('the same spot lets the rider step out beside the bike', () => {
  const ctx = context({road: [ROAD], landmark: [TREAD], ground: [151.1]})
  const spot = probeLocalDismount(ctx, -20.35, 80.5, 0, ROAD)
  assert.ok(spot, 'dismount must find a spot')
  assert.ok(Math.abs(spot.y - (ROAD + 1.7 / 2 + 0.055)) < 1e-6)
})

test('a bridge deck above the road is still the surface taken', () => {
  const ctx = context({road: [ROAD], deck: [ROAD + 0.4], landmark: [TREAD]})
  const res = probeLocalMount(ctx, -21.7, ROAD + 0.4, 83.4, -20.35, ROAD + 0.4, 80.5)
  assert.equal(res.ok, true, JSON.stringify(res))
  assert.ok(Math.abs(res.bikeY - (ROAD + 0.4)) < 1e-6)
})

test('a wall between player and bike is still refused as blocked', () => {
  const ctx = context({road: [ROAD], landmark: [TREAD]}, {wallBetween: true})
  const res = probeLocalMount(ctx, -21.7, ROAD, 83.4, -20.35, ROAD, 80.5)
  assert.deepEqual(res, {ok: false, reason: 'blocked'})
})

test('a bike more than 1.5 m below the player is still refused by height', () => {
  const ctx = context({road: [ROAD], landmark: [TREAD]})
  const res = probeLocalMount(ctx, -21.7, ROAD, 83.4, -20.35, ROAD - 2, 80.5)
  assert.deepEqual(res, {ok: false, reason: 'height'})
})

// IDOK-1110 P0: the same tread under the carriageway sank cars too, and refused their door and bumper spots.
test('a car at the bridge head is entered on the carriageway, not on the tread under it', () => {
  const ctx = context({road: [ROAD], landmark: [TREAD], ground: [151.1]})
  const res = probeCarMount(ctx, -21.7, ROAD, 83.4, -20.35, ROAD, 80.5)
  assert.equal(res.ok, true, JSON.stringify(res))
  assert.ok(Math.abs(res.bikeY - ROAD) < 1e-6, `stands on the road, got ${res.bikeY}`)
})

test('the same spot lets the driver step out beside the car', () => {
  const ctx = context({road: [ROAD], landmark: [TREAD], ground: [151.1]})
  const spot = probeCarDismount(ctx, -20.35, 80.5, 0, ROAD)
  assert.ok(spot, 'car dismount must find a spot')
  assert.ok(Math.abs(spot.y - (ROAD + 1.7 / 2 + 0.055)) < 1e-6)
})

test('the worst bridge-head spot (-17.7, 79.4), 0.744 m of tread under the road, is still enterable', () => {
  const ctx = context({road: [151.379], landmark: [150.634], ground: [151.2]})
  const res = probeCarMount(ctx, -17.7, 151.379, 79.4, -17.7, 151.379, 79.4)
  assert.equal(res.ok, true, JSON.stringify(res))
  assert.ok(Math.abs(res.bikeY - 151.379) < 1e-6)
})

test('rideSupport takes a cross-river bridgeSurface although the water test says wet', () => {
  const ctx = {...context({bridgeSurface: [152.4], ground: [148]}), wet: () => true}
  const support = rideSupport(ctx, 0, 0, 152.4)
  assert.ok(support, 'a bridge deck carries the rider over the river')
  assert.equal(support.y, 152.4)
})

test('rideSupport still exempts a landmark tread that is itself the highest layer over water', () => {
  const ctx = {...context({landmark: [151.26], ground: [148]}), wet: () => true}
  const support = rideSupport(ctx, 0, 0, 151.26)
  assert.ok(support)
  assert.equal(support.y, 151.26)
})

test('rideSupport refuses a submerged road even when a lower landmark tread is present', () => {
  const ctx = {...context({road: [ROAD], landmark: [TREAD], ground: [151.1]}), wet: () => true}
  assert.equal(rideSupport(ctx, 0, 0, ROAD), null)
})
