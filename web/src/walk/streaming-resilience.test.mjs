import assert from 'node:assert/strict'
import test from 'node:test'
import * as THREE from 'three'
import {checkVehicleCollisionReady as vehicleCollisionReady} from './collision-ready.ts'
import {createWarmBudget, invalidateShaderWarmup, warmShaders} from '../shader-warmup.ts'
import {fetchValidatedAsset} from '../lib/rapier-wasm.ts'

function makeWalkCtx({hereLoaded = true, neighborLoaded = true, visualLoaded = false, collisionLoaded = false, verify = false} = {}) {
  const hereTile = {file: '101_39.glc', x: -1024, z: 0}
  const neighborTile = {file: '101_38.glc', x: -1024, z: -256}
  const lm = {id: 'zhongshan_road', position: [-968, 154, 100], rotation: 0, sphere: [0, 0, 0, 245], collision: 'mesh'}
  const loaded = new Map()
  if (hereLoaded) loaded.set(hereTile, {})
  if (neighborLoaded) loaded.set(neighborTile, {})
  const landmarks = new Map()
  if (visualLoaded) landmarks.set(lm, new THREE.Group())
  const collisionLandmarks = new Map()
  if (collisionLoaded) collisionLandmarks.set(lm, new THREE.Group())
  const prioritized = []
  const updatedLandmarks = []
  return {
    prioritized,
    updatedLandmarks,
    ctx: {
      verify,
      bridgeEye: new THREE.Vector3(),
      collisionBounds: [{entry: lm, x: -968, z: 100, r: 245}],
      sim: {
        tileAt(x, z) {
          return z < 0 ? neighborTile : hereTile
        },
      },
      stream: {
        loaded,
        landmarks,
        collisionLandmarks,
        prioritize(x, z) {
          prioritized.push([x, z])
        },
        updateLandmarks(eye, entry) {
          updatedLandmarks.push(entry?.id ?? null)
        },
      },
    },
  }
}

test('vehicleCollisionReady unblocks as soon as collisionLandmarks is ready without waiting for visual mount', () => {
  const {ctx} = makeWalkCtx({hereLoaded: true, neighborLoaded: true, visualLoaded: false, collisionLoaded: true})
  assert.equal(vehicleCollisionReady(ctx, -960, 154, 40), true)
})

test('vehicleCollisionReady blocks while collisionLandmark is missing and recovers after 3.5 s in live mode when current tile is loaded', () => {
  const {ctx, updatedLandmarks} = makeWalkCtx({hereLoaded: true, neighborLoaded: true, visualLoaded: false, collisionLoaded: false, verify: false})
  const origNow = performance.now.bind(performance)
  let fakeNow = 10_000
  performance.now = () => fakeNow
  try {
    assert.equal(vehicleCollisionReady(ctx, -960, 154, 40), false)
    assert.deepEqual(updatedLandmarks, ['zhongshan_road'])
    fakeNow = 13_400
    assert.equal(vehicleCollisionReady(ctx, -960, 154, 40), false)
    fakeNow = 13_600
    assert.equal(vehicleCollisionReady(ctx, -960, 154, 40), true)
  } finally {
    performance.now = origNow
  }
})

test('vehicleCollisionReady never unblocks if the tile directly underneath is unloaded', () => {
  const {ctx} = makeWalkCtx({hereLoaded: false, neighborLoaded: true, collisionLoaded: true, verify: false})
  const origNow = performance.now.bind(performance)
  let fakeNow = 20_000
  performance.now = () => fakeNow
  try {
    assert.equal(vehicleCollisionReady(ctx, -960, 154, 40), false)
    fakeNow = 30_000
    assert.equal(vehicleCollisionReady(ctx, -960, 154, 40), false)
  } finally {
    performance.now = origNow
  }
})

test('warmShaders settles within createWarmBudget even when a program isReady() stays false', async () => {
  const stuckProgram = {
    isReady: () => false,
    getUniforms() {},
    getAttributes() {},
  }
  const fakeRenderer = {
    info: {programs: [stuckProgram]},
    getContext: () => ({isContextLost: () => false, getContextAttributes: () => ({})}),
    compile() {},
  }
  const origRaf = globalThis.requestAnimationFrame
  const origCaf = globalThis.cancelAnimationFrame
  globalThis.requestAnimationFrame = cb => setTimeout(() => cb(performance.now()), 5)
  globalThis.cancelAnimationFrame = id => clearTimeout(id)
  const budget = createWarmBudget(40)
  const t0 = performance.now()
  try {
    await warmShaders(fakeRenderer, new THREE.Group(), new THREE.PerspectiveCamera(), new THREE.Scene(), budget)
    assert.ok(performance.now() - t0 < 500, 'warmShaders must settle promptly on budget abort')
  } finally {
    budget.dispose()
    invalidateShaderWarmup(fakeRenderer)
    globalThis.requestAnimationFrame = origRaf
    globalThis.cancelAnimationFrame = origCaf
  }
})

test('fetchValidatedAsset aborts stalled requests via timeoutMs instead of hanging forever', async () => {
  let calls = 0
  const stalledFetch = (_url, init) => {
    calls++
    return new Promise((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () => reject(init.signal.reason ?? new Error('aborted')), {once: true})
    })
  }
  await assert.rejects(
    fetchValidatedAsset('./world/test.glc', {
      fetchFn: stalledFetch,
      retries: 1,
      retryDelayMs: 5,
      timeoutMs: 25,
      onFailure() {},
    }),
    /timeout/i,
  )
  assert.equal(calls, 2)
})
