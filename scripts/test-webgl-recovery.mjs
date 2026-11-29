import assert from 'node:assert/strict'
import { test } from 'node:test'
import * as THREE from 'three'
import {
  createWebGLRestoreWatchdog,
  readWebGLDprPenalty,
  recordWebGLLossInWindow,
  tryRecoveryAutoReload,
} from '../web/src/lib/webgl-recovery.ts'
import { invalidateSunShadows, sunShadows } from '../web/src/look/sun-shadows.ts'
import { invalidateWaterMirror, renderMirror, waterMaterial } from '../web/src/look/water.ts'

function createMemStorage() {
  const map = new Map()
  return {
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => { map.set(k, v) },
  }
}

test('createWebGLRestoreWatchdog pauses 8s countdown in background, saves & reloads once per 10 min, and downgrades on >=2 losses', () => {
  const storage = createMemStorage()
  let now = 10_000
  let hidden = false
  let quality = 'high'
  let dpr = 1.5
  let savedCount = 0
  let reloadCount = 0
  let manualCount = 0
  const reports = []

  // Manual deterministic timer queue driven by `advance(ms)`.
  let nextTimerId = 1
  const timers = new Map()
  const setTimeoutFn = (fn, ms) => {
    const id = nextTimerId++
    timers.set(id, { fn, fireAt: now + ms })
    return id
  }
  const clearTimeoutFn = (id) => { timers.delete(id) }
  const advance = (ms) => {
    now += ms
    for (const [id, entry] of [...timers]) {
      if (entry.fireAt <= now) {
        timers.delete(id)
        entry.fn()
      }
    }
  }

  const dog = createWebGLRestoreWatchdog({
    timeoutMs: 8_000,
    windowMs: 10 * 60_000,
    storage,
    now: () => now,
    isHidden: () => hidden,
    getQuality: () => quality,
    getDpr: () => dpr,
    onDowngrade: () => {
      quality = quality === 'high' ? 'mid' : 'low'
      dpr = Math.max(0.75, dpr - 0.25)
      return true
    },
    onBeforeReload: () => { savedCount++ },
    reload: () => { reloadCount++ },
    onManualFallback: () => { manualCount++ },
    onReport: (r) => { reports.push(r) },
    setTimeoutFn,
    clearTimeoutFn,
  })

  // Loss #1: visible 3s -> hidden 30s (must NOT fire while backgrounded) -> visible 2s -> restored!
  const loss1 = dog.onLost()
  assert.equal(loss1.lossesInWindow, 1)
  assert.equal(loss1.shouldDowngrade, false)
  advance(3_000)
  assert.equal(reloadCount, 0)

  hidden = true
  dog.onVisibilityChange()
  advance(30_000) // Background time must NOT expire the 8s visible timer.
  assert.equal(reloadCount, 0)
  assert.equal(dog.waiting, true)

  hidden = false
  dog.onVisibilityChange()
  advance(2_000) // Total visible time = 5s (< 8s)
  assert.equal(reloadCount, 0)

  const rep1 = dog.onRestored()
  assert.equal(rep1?.recovered, true)
  assert.equal(rep1?.action, 'restored')
  assert.equal(rep1?.quality, 'high')
  assert.equal(rep1?.dpr, 1.5)
  assert.equal(dog.waiting, false)

  // Loss #2 inside 10 min: triggers quality + DPR downgrade AND persists DPR penalty.
  const loss2 = dog.onLost()
  assert.equal(loss2.lossesInWindow, 2)
  assert.equal(loss2.shouldDowngrade, true)
  assert.equal(loss2.downgraded, true)
  assert.equal(quality, 'mid')
  assert.equal(dpr, 1.25)
  assert.equal(readWebGLDprPenalty(storage, now), 0.25)

  // Wait 8s visible without restore -> saves state first, then auto-reloads once.
  advance(8_000)
  assert.equal(savedCount, 1)
  assert.equal(reloadCount, 1)
  assert.equal(manualCount, 0)
  assert.equal(reports.at(-1)?.recovered, false)
  assert.equal(reports.at(-1)?.action, 'auto-reload')

  // Loss #3 inside the same 10-minute window without restore -> must NOT loop reload; stays on manual banner.
  dog.onLost()
  advance(8_000)
  assert.equal(savedCount, 2)
  assert.equal(reloadCount, 1)
  assert.equal(manualCount, 1)
  assert.equal(reports.at(-1)?.action, 'manual-banner')

  // Shared 10-minute debounce also blocks Rapier auto-reload inside the same window, then allows after 10 min.
  assert.equal(tryRecoveryAutoReload(storage, now, 10 * 60_000), false)
  assert.equal(tryRecoveryAutoReload(storage, now + 10 * 60_000 + 1, 10 * 60_000), true)

  // Also verify direct window helper resets after 10 min.
  const afterWindow = recordWebGLLossInWindow(storage, now + 11 * 60_000, 10 * 60_000, 2)
  assert.equal(afterWindow.lossesInWindow, 1)
  assert.equal(afterWindow.shouldDowngrade, false)

  dog.dispose()
})

test('WebKit createShader()->null mid-frame context loss is absorbed and render target is restored in finally', () => {
  const prevTarget = { id: 'previous-rt' }
  let activeTarget = prevTarget
  let lost = false
  const fakeGl = {
    isContextLost: () => lost,
    createShader: () => (lost ? null : { id: 'shader' }),
    shaderSource(shader) {
      if (!shader) {
        // Exact WebKit / Safari wording from Sentry FRONTEND-8 / FRONTEND-A.
        throw new TypeError("Argument 1 ('shader') to WebGL2RenderingContext.shaderSource must be an instance of WebGLShader")
      }
    },
  }
  const mockRenderer = {
    getContext: () => fakeGl,
    getDrawingBufferSize: (out) => { out.set(640, 360); return out },
    getRenderTarget: () => activeTarget,
    setRenderTarget(rt) { activeTarget = rt },
    clear() {},
    render() {
      // Simulate context dropping mid-render so createShader returns null and WebKit throws on shaderSource.
      lost = true
      const sh = fakeGl.createShader()
      fakeGl.shaderSource(sh, 'void main(){}')
    },
  }
  const scene = new THREE.Scene()
  const cam = new THREE.PerspectiveCamera()

  assert.doesNotThrow(() => {
    renderMirror(mockRenderer, scene, cam, 150, false, true)
  })
  // Even after mid-frame WebKit throw, finally must restore the caller's render target.
  assert.equal(activeTarget, prevTarget)
  assert.equal(waterMaterial.uniforms.uMirrorReady.value, 0)

  // invalidateWaterMirror resets reuse cache without replacing mirrorTarget.
  waterMaterial.uniforms.uMirrorReady.value = 1
  const existingTex = waterMaterial.uniforms.tMirror.value
  invalidateWaterMirror()
  assert.equal(waterMaterial.uniforms.uMirrorReady.value, 0)
  assert.equal(waterMaterial.uniforms.tMirror.value, existingTex)
})

test('invalidateSunShadows forces shadowMap.needsUpdate=true on the very first frame after context restore', async () => {
  const { env } = await import('../web/src/look/time.ts')
  const prevSun = env.sunDir.clone()
  const prevNight = env.night
  env.sunDir.set(0.3, 0.9, 0.3).normalize()
  env.night = 0
  try {
    const scene = new THREE.Scene()
    const cam = new THREE.PerspectiveCamera()
    const light = new THREE.DirectionalLight()
    light.shadow.map = /** @type {any} */ ({ dispose() {} })
    light.shadow.mapSize.set(1024, 1024)
    const renderer = /** @type {any} */ ({
      getContext: () => ({ isContextLost: () => false }),
      shadowMap: { enabled: false, autoUpdate: false, needsUpdate: false, type: 0 },
    })

    const stepShadows = sunShadows(renderer, scene, cam, light)
    const settings = { enabled: true, strength: 0.5, softness: 2, mapSize: 1024, updateEvery: 10, moveThreshold: 20, distance: 120 }
    const focus = new THREE.Vector3(0, 150, 0)

    // First call renders shadow map.
    stepShadows('mid', settings, focus, false)
    assert.equal(renderer.shadowMap.needsUpdate, true)

    // Next frame within updateEvery & moveThreshold skips redraw.
    renderer.shadowMap.needsUpdate = false
    stepShadows('mid', settings, focus, false)
    assert.equal(renderer.shadowMap.needsUpdate, false)

    // After WebGL context restore, invalidateSunShadows forces immediate shadow redraw on the very next frame.
    invalidateSunShadows()
    stepShadows('mid', settings, focus, false)
    assert.equal(renderer.shadowMap.needsUpdate, true)
  } finally {
    env.sunDir.copy(prevSun)
    env.night = prevNight
  }
})
