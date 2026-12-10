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
let isCarWaterStranded
let probeCarWaterRescue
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
  ;({probeCarMount, probeCarDismount, isCarWaterStranded, probeCarWaterRescue} = await import(
    pathToFileURL(join(dir, 'car.js')).href
  ))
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

function waterRescueContext({
  waterAt,
  surfaceAt,
  onBankFoot = () => false,
  carOverlap = () => false,
  insideLandmarkShell = () => false,
  candidates = [],
  fallback = null,
}) {
  return {
    capsule: {},
    shape: {halfHeight: HALF_HEIGHT, radius: RADIUS},
    kinds: new Map(),
    stream: {loaded: new Set([TILE])},
    tileAt: () => TILE,
    wet: (x, z) => waterAt(x, z) !== null,
    insideHouse: () => false,
    surface: surfaceAt,
    waterSurfaceAt: waterAt,
    onBankFoot,
    carOverlap,
    insideLandmarkShell,
    findCarShoreCandidates: () => candidates,
    findFallbackShore: () => fallback,
    world: {
      castRay: () => null,
      intersectionWithShape: () => false,
    },
  }
}

test('car submerged in water rescues both car and driver to dry shore', () => {
  const WATER_Y = 143.0
  const SHORE_Y = 146.5
  // Water for z < 0, flat dry shore road for z >= 6
  const waterAt = (_x, z) => (z < 0 ? WATER_Y : null)
  const surfaceAt = (_x, z, kind) => {
    if (z >= 4 && kind === 'road') return {y: SHORE_Y, slope: 0, thin: false}
    if (kind === 'ground') return {y: z < 0 ? 141.0 : SHORE_Y, slope: z >= 4 ? 0 : 1.1, thin: false}
    return null
  }
  const ctx = waterRescueContext({
    waterAt,
    surfaceAt,
    candidates: [{x: 0, y: SHORE_Y, z: 10}],
  })
  assert.equal(probeCarDismount(ctx, 0, -4, 0, 142.2), null)
  const rescued = probeCarWaterRescue(ctx, 0, -4, 0, 142.2)
  assert.ok(rescued, 'water-stranded car must be rescued to shore')
  assert.equal(rescued.rule, 'water-rescue')
  assert.ok(rescued.carSpot, 'rescue should include shore spot for the car')
  assert.equal(rescued.carSpot.x, 0)
  assert.equal(rescued.carSpot.z, 10)
  assert.equal(rescued.carSpot.y, SHORE_Y)
  // Driver steps out beside the rescued car door, not on top of the car center
  assert.ok(Math.hypot(rescued.x - rescued.carSpot.x, rescued.z - rescued.carSpot.z) >= 1.2)
  assert.equal(ctx.wet(rescued.x, rescued.z), false)
})

test('car stopped on steep dry bank with nose dipping into water triggers water rescue', () => {
  const WATER_Y = 143.0
  const SHORE_Y = 147.0
  // Car center at (0, 0.5) is dry steep embankment, while nose (heading=0 -> -z direction, z <= -1.5) is in water
  const waterAt = (_x, z) => (z <= -1.5 ? WATER_Y : null)
  const surfaceAt = (_x, z, kind) => {
    if (z >= 6 && kind === 'road') return {y: SHORE_Y, slope: 0, thin: false}
    if (kind === 'ground') return {y: z >= 6 ? SHORE_Y : 144.0, slope: z >= 6 ? 0 : 1.05, thin: false}
    return null
  }
  const ctx = waterRescueContext({
    waterAt,
    surfaceAt,
    candidates: [{x: 0, y: SHORE_Y, z: 12}],
  })
  assert.equal(ctx.wet(0, 0.5), false, 'car center itself is on the last dry bank cell')
  assert.equal(probeCarDismount(ctx, 0, 0.5, 0, 144.1), null)
  assert.equal(isCarWaterStranded(ctx, 0, 0.5, 0, 144.1), true)
  const rescued = probeCarWaterRescue(ctx, 0, 0.5, 0, 144.1)
  assert.ok(rescued)
  assert.equal(rescued.rule, 'water-rescue')
  assert.deepEqual(rescued.carSpot, {x: 0, y: SHORE_Y, z: 12, heading: 0})
})

test('car on a dry bridge over water or elevated riverside road is NOT treated as water-stranded', () => {
  const WATER_Y = 142.0
  const bridgeCtx = waterRescueContext({
    waterAt: () => WATER_Y,
    surfaceAt: (_x, _z, kind) => (kind === 'deck' ? {y: 151.0, slope: 0, thin: false} : null),
  })
  assert.equal(isCarWaterStranded(bridgeCtx, 0, 0, 0, 151.0), false)

  const roadCtx = waterRescueContext({
    waterAt: (_x, z) => (z <= -2 ? WATER_Y : null),
    surfaceAt: (_x, _z, kind) => (kind === 'road' ? {y: 147.0, slope: 0, thin: false} : null),
  })
  assert.equal(isCarWaterStranded(roadCtx, 0, 0, 0, 147.0), false)

  const alleyCtx = waterRescueContext({
    waterAt: () => null,
    surfaceAt: (_x, _z, kind) => (kind === 'road' ? {y: 150.0, slope: 0, thin: false} : null),
  })
  assert.equal(isCarWaterStranded(alleyCtx, 0, 0, 0, 150.0), false)
})

test('car water rescue rotates heading to fit narrow riverside road and falls back to driver-only rescue if no car fits', () => {
  const WATER_Y = 143.0
  const SHORE_Y = 146.0
  const waterAt = (_x, z) => (z < 0 ? WATER_Y : null)
  const surfaceAt = (_x, z, kind) => (z >= 4 && kind === 'road' ? {y: SHORE_Y, slope: 0, thin: false} : null)

  // Original heading 0 overlaps wall, perpendicular heading Math.PI/2 fits cleanly
  const rotCtx = waterRescueContext({
    waterAt,
    surfaceAt,
    carOverlap: (_x, _y, _z, h) => Math.abs(Math.cos(h)) > 0.5,
    candidates: [{x: 0, y: SHORE_Y, z: 10}],
  })
  const rotated = probeCarWaterRescue(rotCtx, 0, -5, 0, 142.5)
  assert.ok(rotated?.carSpot)
  assert.ok(Math.abs(rotated.carSpot.heading - Math.PI / 2) < 1e-6)

  // No candidate fits a full car -> still rescues driver to fallback shore
  const fallbackCtx = waterRescueContext({
    waterAt,
    surfaceAt,
    carOverlap: () => true,
    candidates: [{x: 0, y: SHORE_Y, z: 10}],
    fallback: {x: 4, y: SHORE_Y + 0.905, z: 10, rule: 'unstuck-sidewalk'},
  })
  const driverOnly = probeCarWaterRescue(fallbackCtx, 0, -5, 0, 142.5)
  assert.ok(driverOnly)
  assert.equal(driverOnly.rule, 'water-rescue')
  assert.equal(driverOnly.carSpot, undefined)
  assert.equal(driverOnly.x, 4)
  assert.equal(driverOnly.z, 10)
})
