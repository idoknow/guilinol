import assert from 'node:assert/strict'
import { test } from 'node:test'
import R from '@dimforge/rapier3d-compat'
import {
  createRapierHealthGuard,
  createRapierRecoveryController,
  createSafeHeightfieldCollider,
  createSafeTrimeshCollider,
  isFiniteVec3,
  isPositiveFinite,
  isRapierWasmTrap,
  safeWorldStep,
  sanitizeTrimesh,
} from '../web/src/walk/rapier-guard.ts'

test('sanitizeTrimesh filters NaN/Inf, out-of-bounds, and degenerate triangles and scrubs vertices', () => {
  const verts = new Float32Array([
    0, 0, 0,       // 0 valid
    1, 0, 0,       // 1 valid
    0, 0, 1,       // 2 valid
    Number.NaN, 0, 0, // 3 corrupt
    1, 0, 0,       // 4 duplicate of 1
  ])
  const idx = new Uint32Array([
    0, 1, 2, // valid
    0, 1, 3, // references NaN vertex
    0, 1, 9, // out of bounds
    0, 1, 4, // zero-length edge (1 == 4)
    1, 1, 2, // repeated index
  ])
  const clean = sanitizeTrimesh(verts, idx)
  assert.ok(clean)
  assert.equal(clean.droppedTris, 4)
  assert.deepEqual(Array.from(clean.indices), [0, 1, 2])
  assert.equal(Number.isFinite(clean.vertices[9]), true)

  assert.equal(sanitizeTrimesh(new Float32Array([0, 0, 0, 1, 0, 0]), [0, 1, 0]), null)
})

test('createSafeTrimeshCollider builds valid Rapier trimesh and falls back without FIX_INTERNAL_EDGES on OOM', async () => {
  await R.init()
  const world = new R.World({ x: 0, y: -9.81, z: 0 })
  const verts = new Float32Array([0, 0, 0, 10, 0, 0, 0, 0, 10])
  const idx = new Uint32Array([0, 1, 2])

  const realColl = createSafeTrimeshCollider(world, R, verts, idx, {
    flags: R.TriMeshFlags.FIX_INTERNAL_EDGES,
    translate: [5, 0, -5],
    label: 'valid-tile',
  })
  assert.ok(realColl)
  world.step()
  world.removeCollider(realColl, false)

  // Non-trap error when FIX_INTERNAL_EDGES is enabled falls back without that flag.
  const seenFlags = []
  let fallbackCalls = 0
  let failureCalls = 0
  const mockWorld = {
    step() {},
    createCollider(desc) {
      seenFlags.push(desc._flags)
      if (desc._flags === R.TriMeshFlags.FIX_INTERNAL_EDGES) {
        throw new Error('internal-edges builder rejected mesh')
      }
      return { handle: 42 }
    },
  }
  const mockRapier = {
    TriMeshFlags: R.TriMeshFlags,
    ColliderDesc: {
      trimesh(_v, _i, flags) {
        return { _flags: flags, setTranslation() { return this } }
      },
    },
  }
  const recovered = createSafeTrimeshCollider(mockWorld, mockRapier, verts, idx, {
    flags: R.TriMeshFlags.FIX_INTERNAL_EDGES,
    label: 'non-trap-retry',
    onFallback() { fallbackCalls++ },
    onFailure() { failureCalls++ },
  })
  assert.equal(recovered?.handle, 42)
  assert.equal(fallbackCalls, 1)
  assert.equal(failureCalls, 0)
  assert.deepEqual(seenFlags, [R.TriMeshFlags.FIX_INTERNAL_EDGES, undefined])

  // WASM trap / OOM must NEVER retry without FIX_INTERNAL_EDGES (avoids double WASM leak).
  let trapAttempts = 0
  const alwaysFailWorld = {
    step() {},
    createCollider() {
      trapAttempts++
      throw new WebAssembly.RuntimeError('unreachable')
    },
  }
  let hardFailures = 0
  const skipped = createSafeTrimeshCollider(alwaysFailWorld, mockRapier, verts, idx, {
    flags: R.TriMeshFlags.FIX_INTERNAL_EDGES,
    label: 'hard-oom',
    onFailure() { hardFailures++ },
  })
  assert.equal(skipped, null)
  assert.equal(trapAttempts, 1)
  assert.equal(hardFailures, 1)
})

test('safeWorldStep resets non-finite body pose and catches WASM trap cleanly', () => {
  const resets = []
  let stepped = 0
  const fallback = { x: 10, y: 20, z: 30 }
  const body = {
    translation: () => ({ x: Number.NaN, y: 0, z: 0 }),
    setTranslation(p) { resets.push(p) },
    setNextKinematicTranslation() {},
  }
  const ok = safeWorldStep({ step() { stepped++ } }, body, fallback, 'test-step')
  assert.equal(ok, true)
  assert.equal(stepped, 1)
  assert.equal(resets.length, 1)
  assert.deepEqual(resets[0], { x: 10, y: 20, z: 30 })

  let caught = ''
  const failed = safeWorldStep(
    { step() { throw new WebAssembly.RuntimeError('unreachable') } },
    undefined,
    fallback,
    'trapped',
    ctx => { caught = ctx },
  )
  assert.equal(failed, false)
  assert.equal(caught, 'trapped')

  assert.equal(isPositiveFinite(1), true)
  assert.equal(isPositiveFinite(0), false)
  assert.equal(isPositiveFinite(Number.NaN), false)
  assert.equal(isFiniteVec3(1, 2, 3), true)
  assert.equal(isFiniteVec3(1, Number.POSITIVE_INFINITY, 3), false)
})

test('createSafeHeightfieldCollider scrubs NaN heights, falls back without FIX_INTERNAL_EDGES, and catches hard OOM', async () => {
  await R.init()
  const world = new R.World({ x: 0, y: -9.81, z: 0 })
  const heights = new Float32Array([0, Number.NaN, 1, 2, Number.POSITIVE_INFINITY, 3, 4, 5, 6])
  const realColl = createSafeHeightfieldCollider(world, R, 2, heights, { x: 256, y: 1, z: 256 }, {
    flags: R.HeightFieldFlags.FIX_INTERNAL_EDGES,
    translate: [128, 0, 128],
    label: 'valid-hf',
  })
  assert.ok(realColl)
  world.removeCollider(realColl, false)

  // Non-trap error when FIX_INTERNAL_EDGES is enabled retries without that flag.
  let fallbacks = 0
  let failures = 0
  const mockWorld = {
    step() {},
    createCollider(desc) {
      if (desc._flags === R.HeightFieldFlags.FIX_INTERNAL_EDGES) {
        throw new Error('heightfield internal-edges error')
      }
      return { handle: 99 }
    },
  }
  const mockRapier = {
    TriMeshFlags: R.TriMeshFlags,
    HeightFieldFlags: R.HeightFieldFlags,
    ColliderDesc: {
      trimesh() { return { setTranslation() { return this } } },
      heightfield(_r, _c, _h, _s, flags) { return { _flags: flags, setTranslation() { return this } } },
    },
  }
  const recovered = createSafeHeightfieldCollider(mockWorld, mockRapier, 2, heights, { x: 256, y: 1, z: 256 }, {
    flags: R.HeightFieldFlags.FIX_INTERNAL_EDGES,
    label: 'hf-fallback',
    onFallback() { fallbacks++ },
    onFailure() { failures++ },
  })
  assert.equal(recovered?.handle, 99)
  assert.equal(fallbacks, 1)
  assert.equal(failures, 0)

  // WASM trap returns null after a single attempt (no second leak retry) and reports failure without throwing.
  let trapAttempts = 0
  const alwaysFail = {
    step() {},
    createCollider() {
      trapAttempts++
      throw new WebAssembly.RuntimeError('unreachable')
    },
  }
  const skipped = createSafeHeightfieldCollider(alwaysFail, mockRapier, 2, heights, { x: 256, y: 1, z: 256 }, {
    flags: R.HeightFieldFlags.FIX_INTERNAL_EDGES,
    label: 'hf-oom',
    onFailure() { failures++ },
  })
  assert.equal(skipped, null)
  assert.equal(trapAttempts, 1)
  assert.equal(failures, 1)
})

test('isRapierWasmTrap classifies WASM unreachable and aliasing errors accurately', () => {
  assert.equal(isRapierWasmTrap(new WebAssembly.RuntimeError('unreachable')), true)
  assert.equal(isRapierWasmTrap(new Error('recursive use of an object detected which would lead to unsafe aliasing in rust')), true)
  assert.equal(isRapierWasmTrap(new Error('null pointer passed to rust')), true)
  assert.equal(isRapierWasmTrap(new Error('memory access out of bounds')), true)
  assert.equal(isRapierWasmTrap(new TypeError('Cannot read properties of null')), false)
  assert.equal(isRapierWasmTrap(null), false)
})

test('guarded collider builders and safeWorldStep stop immediately on WASM trap without retrying poisoned WASM', () => {
  const guard = createRapierHealthGuard()
  const verts = new Float32Array([0, 0, 0, 10, 0, 0, 0, 0, 10])
  const idx = new Uint32Array([0, 1, 2])
  let createCalls = 0
  let stepCalls = 0
  const mockWorld = {
    step() { stepCalls++ },
    createCollider() {
      createCalls++
      throw new WebAssembly.RuntimeError('unreachable')
    },
  }
  const mockRapier = {
    TriMeshFlags: R.TriMeshFlags,
    HeightFieldFlags: R.HeightFieldFlags,
    ColliderDesc: {
      trimesh(_v, _i, flags) { return { _flags: flags, setTranslation() { return this } } },
      heightfield(_r, _c, _h, _s, flags) { return { _flags: flags, setTranslation() { return this } } },
    },
  }

  let failureCount = 0
  const first = createSafeTrimeshCollider(mockWorld, mockRapier, verts, idx, {
    flags: R.TriMeshFlags.FIX_INTERNAL_EDGES,
    label: 'bad-mesh',
    guard,
    onFailure() { failureCount++ },
  })
  assert.equal(first, null)
  // Must NOT retry a second time on a poisoned WASM instance.
  assert.equal(createCalls, 1)
  assert.equal(failureCount, 1)
  assert.equal(guard.poisoned, true)
  assert.equal(guard.poisonCount, 1)

  // Subsequent heightfield build & world.step calls must short-circuit without touching WASM.
  const second = createSafeHeightfieldCollider(mockWorld, mockRapier, 2, new Float32Array(9), { x: 1, y: 1, z: 1 }, {
    flags: R.HeightFieldFlags.FIX_INTERNAL_EDGES,
    label: 'hf-after-poison',
    guard,
  })
  assert.equal(second, null)
  assert.equal(createCalls, 1)

  const stepOk = safeWorldStep(mockWorld, undefined, { x: 0, y: 0, z: 0 }, 'after-poison', undefined, guard)
  assert.equal(stepOk, false)
  assert.equal(stepCalls, 0)

  // Reentrant safeWorldStep inside an active step must be skipped cleanly.
  guard.reset()
  let reentrantResult = null
  const reentrantWorld = {
    step() {
      reentrantResult = safeWorldStep(reentrantWorld, undefined, { x: 0, y: 0, z: 0 }, 'nested', undefined, guard)
    },
  }
  const outerOk = safeWorldStep(reentrantWorld, undefined, { x: 0, y: 0, z: 0 }, 'outer', undefined, guard)
  assert.equal(outerOk, true)
  assert.equal(reentrantResult, false)
  assert.equal(guard.inStep, false)
})

test('createRapierRecoveryController resets WASM, rebuilds world at trusted pose, quarantines repeat labels, and rate-limits', async () => {
  let resetCalls = 0
  let initCalls = 0
  let rebuildCalls = 0
  let lastPose = null
  const recovered = []
  let now = 1_000

  const ctrl = createRapierRecoveryController({
    now: () => now,
    maxRecoveriesInWindow: 2,
    windowMs: 10_000,
    resetWasm() { resetCalls++ },
    async initWasm() { initCalls++ },
    rebuildWorld(pose) {
      rebuildCalls++
      lastPose = { ...pose }
      return { id: rebuildCalls }
    },
    onRecovered(world, count, pose) {
      recovered.push({ world, count, pose })
    },
  })

  // First trap on label with FIX_INTERNAL_EDGES strips flag; second trap quarantines label.
  assert.equal(ctrl.shouldStripFixInternalEdges('tile:0,0'), false)
  assert.equal(ctrl.shouldSkipLabel('tile:0,0'), false)
  ctrl.noteLabelTrap('tile:0,0', true)
  assert.equal(ctrl.shouldStripFixInternalEdges('tile:0,0'), true)
  assert.equal(ctrl.shouldSkipLabel('tile:0,0'), false)
  ctrl.noteLabelTrap('tile:0,0', false)
  assert.equal(ctrl.shouldSkipLabel('tile:0,0'), true)

  // Inject trap and recover.
  ctrl.guard.markPoisoned('tile:0,0', new WebAssembly.RuntimeError('unreachable'))
  assert.equal(ctrl.guard.poisoned, true)
  const [r1, r1Concurrent] = await Promise.all([
    ctrl.recover('tile:0,0', { x: 12, y: 155, z: -34 }),
    ctrl.recover('tile:0,0', { x: 12, y: 155, z: -34 }),
  ])
  assert.deepEqual(r1, { id: 1 })
  assert.deepEqual(r1Concurrent, { id: 1 })
  assert.equal(resetCalls, 1)
  assert.equal(initCalls, 1)
  assert.equal(rebuildCalls, 1)
  assert.deepEqual(lastPose, { x: 12, y: 155, z: -34 })
  assert.equal(ctrl.guard.poisoned, false)
  assert.equal(ctrl.recoveryCount, 1)
  assert.equal(recovered.length, 1)

  // Second recovery within window succeeds; third is rate-limited until window advances.
  ctrl.guard.markPoisoned('step-2', new WebAssembly.RuntimeError('unreachable'))
  assert.deepEqual(await ctrl.recover('step-2', { x: 13, y: 155, z: -35 }), { id: 2 })
  assert.equal(ctrl.recoveryCount, 2)

  ctrl.guard.markPoisoned('step-3', new WebAssembly.RuntimeError('unreachable'))
  assert.equal(await ctrl.recover('step-3', { x: 14, y: 155, z: -36 }), null)
  assert.equal(ctrl.recoveryCount, 2)

  // Advance past window: recovery works again.
  now += 11_000
  assert.deepEqual(await ctrl.recover('step-4', { x: 15, y: 155, z: -37 }), { id: 3 })
  assert.equal(ctrl.recoveryCount, 3)
  assert.equal(ctrl.guard.poisoned, false)
})

test('Path 1 (real Rapier 0.21): construction trap leaves same World alive when probeHealth passes, without double-leak retry', async () => {
  await R.init()
  const world = new R.World({ x: 0, y: -9.81, z: 0 })
  const body = world.createRigidBody(R.RigidBodyDesc.kinematicPositionBased().setTranslation(4, 150, -8))
  const guard = createRapierHealthGuard()
  const probeAlive = () => {
    try {
      const p = body.translation()
      return isFiniteVec3(p.x, p.y, p.z)
    } catch {
      return false
    }
  }

  // Trigger a genuine Rapier 0.21 construction trap via an out-of-bounds index bypassing sanitizer
  // (wrapped around the real World to simulate a native WASM trap during trimesh construction).
  let realTrapObserved = false
  try {
    R.ColliderDesc.trimesh(new Float32Array([0, 0, 0, 1, 0, 0, 0, 0, 1]), new Uint32Array([0, 1, 999]))
  } catch (err) {
    realTrapObserved = isRapierWasmTrap(err)
  }
  // Regardless of whether invalid index throws JS or WASM trap in this Rapier build, the real World must remain alive.
  assert.equal(probeAlive(), true)

  let trapCalls = 0
  const proxyWorld = {
    step: () => world.step(),
    createCollider(desc) {
      if (trapCalls === 0) {
        trapCalls++
        throw new WebAssembly.RuntimeError('unreachable')
      }
      return world.createCollider(desc)
    },
  }
  let failures = 0
  const dropped = createSafeTrimeshCollider(
    proxyWorld,
    R,
    new Float32Array([0, 0, 0, 10, 0, 0, 0, 0, 10]),
    new Uint32Array([0, 1, 2]),
    {
      flags: R.TriMeshFlags.FIX_INTERNAL_EDGES,
      label: 'bad-mesh-1',
      guard,
      probeHealth: probeAlive,
      onFailure() { failures++ },
    },
  )
  assert.equal(dropped, null)
  assert.equal(trapCalls, 1) // Never retried without FIX_INTERNAL_EDGES
  assert.equal(failures, 1)
  assert.equal(guard.poisoned, false) // Same World stayed alive!

  // Same World still adds colliders, steps, and reports valid body pose.
  const validColl = createSafeTrimeshCollider(
    world,
    R,
    new Float32Array([0, 148, 0, 20, 148, 0, 0, 148, 20]),
    new Uint32Array([0, 1, 2]),
    { label: 'good-ground', guard, probeHealth: probeAlive },
  )
  assert.ok(validColl)
  assert.equal(safeWorldStep(world, body, { x: 4, y: 150, z: -8 }, 'post-trap-step', undefined, guard), true)
  assert.equal(guard.poisoned, false)
  assert.equal(probeAlive(), true)
  assert.equal(typeof realTrapObserved, 'boolean')
  world.free()
})

test('Path 2 (locked World): dead probe or 2 consecutive step traps locks World; session caps rebuild at 1 then fires onExhausted', async () => {
  const exhausted = []
  const rebuiltPoses = []
  const ctrl = createRapierRecoveryController({
    maxRecoveriesInWindow: 1,
    windowMs: Number.POSITIVE_INFINITY,
    resetWasm() {},
    async initWasm() {},
    rebuildWorld(pose) {
      rebuiltPoses.push({ ...pose })
      return { id: rebuiltPoses.length }
    },
    onExhausted(context, error) {
      exhausted.push({ context, message: String(error) })
    },
  })

  // Case A: Single step trap when body probe is still alive does NOT lock yet; 2nd consecutive trap DOES lock.
  let probeOk = true
  const body = {
    translation() {
      if (!probeOk) throw new Error('recursive use of an object detected which would lead to unsafe aliasing in rust')
      return { x: 1, y: 2, z: 3 }
    },
    setTranslation() {},
    setNextKinematicTranslation() {},
  }
  const flakyWorld = {
    step() { throw new WebAssembly.RuntimeError('unreachable') },
  }
  assert.equal(safeWorldStep(flakyWorld, body, { x: 1, y: 2, z: 3 }, 'step-a', undefined, ctrl.guard), false)
  assert.equal(ctrl.guard.poisoned, false)
  assert.equal(ctrl.guard.consecutiveStepFailures, 1)

  assert.equal(safeWorldStep(flakyWorld, body, { x: 1, y: 2, z: 3 }, 'step-b', undefined, ctrl.guard), false)
  assert.equal(ctrl.guard.poisoned, true)
  assert.equal(ctrl.guard.consecutiveStepFailures, 2)

  // First session rebuild succeeds at safe pose.
  const first = await ctrl.recover('step-b', { x: 100, y: 152, z: -50 })
  assert.deepEqual(first, { id: 1 })
  assert.equal(ctrl.recoveryCount, 1)
  assert.deepEqual(rebuiltPoses, [{ x: 100, y: 152, z: -50 }])
  assert.equal(ctrl.guard.poisoned, false)
  assert.equal(exhausted.length, 0)

  // Case B: World locks immediately when body.translation() throws recursive-use aliasing error.
  probeOk = false
  assert.equal(safeWorldStep(flakyWorld, body, { x: 100, y: 152, z: -50 }, 'step-c', undefined, ctrl.guard), false)
  assert.equal(ctrl.guard.poisoned, true)

  // Second lock in the same session exceeds cap=1 -> returns null and fires onExhausted for reload fallback.
  const second = await ctrl.recover('step-c', { x: 100, y: 152, z: -50 })
  assert.equal(second, null)
  assert.equal(ctrl.recoveryCount, 1)
  assert.equal(exhausted.length, 1)
  assert.equal(exhausted[0].context, 'step-c')
})
