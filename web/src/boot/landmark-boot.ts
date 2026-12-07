// biome-ignore-all lint/style/noNonNullAssertion: moved verbatim from main.ts (IDOK-1128)
// 启动「地标」阶段与地标流式加载入口：山水（总览 + 山峰）进度、落点附近碰撞地标的预取 watch、按需加载地标模块，
// 以及落地前的分块 / 地标预热。IDOK-1128 从 main.ts 拆出。start() 在建好场景后创建，读到清单和分块流后 attach()。
import * as THREE from 'three'
import {recoverFromChunkError} from '../ui/update-check'
import {assertModuleExports, loadPageChunk} from '../lib/chunk-recovery'
import {phaseProgress, phaseStep, stepReported} from '../loading-phase'
import {startPeaks} from '../peaks'
import {setPeakBores} from '../peak-bores'
import type {Stream} from '../stream'
import {walkConfig} from '../walk/config'
import {startOverview, type Manifest} from '../world'
import type {BootLive} from './live'

export function createLandmarkBoot({
  scene,
  renderer,
  camera,
  entrySignal,
  weakHold,
  live,
}: {
  scene: THREE.Scene
  renderer: THREE.WebGLRenderer
  camera: THREE.PerspectiveCamera
  entrySignal: AbortSignal | undefined
  weakHold: () => boolean
  live: BootLive
}) {
  let manifest!: Manifest
  let stream!: Stream
  // 地标 stage: overview + peaks are its first 60 %, the collision landmarks around the opening focus the rest.
  let sceneryDone = 0,
    nearNeed = -1,
    nearDone = 0,
    landmarkReport = ''
  function reportLandmarks() {
    const near = nearNeed < 0 ? 0 : nearNeed ? Math.min(1, nearDone / nearNeed) : 1
    const detail =
      sceneryDone < 2
        ? `山水 ${sceneryDone} / 2`
        : nearNeed > 0
          ? `地标 ${nearDone} / ${nearNeed}`
          : nearNeed === 0
            ? '近处无待载地标'
            : ''
    const value = (0.6 * sceneryDone) / 2 + 0.4 * near,
      key = `${value}|${detail}`
    if (key !== landmarkReport) {
      landmarkReport = key
      phaseProgress('landmark', value, 1, detail)
    }
    if (sceneryDone === 2 && nearNeed >= 0 && nearDone >= nearNeed) phaseStep('landmarkReady')
  }
  function loadScenery(world: Manifest) {
    setPeakBores(world.tunnels)
    const overview = startOverview(world),
      mountains = startPeaks(world.peaks)
    const report = <T>(result: T) => {
      sceneryDone++
      reportLandmarks()
      return result
    }
    return Promise.all([overview.finish.then(report), mountains.finish.then(report)]).then(([base, peaks]) => ({
      base,
      peaks,
    }))
  }
  let cullLandmarks: ReturnType<typeof import('../landmarks').landmarkCulling> | undefined
  let landmarksPromise: Promise<void> | undefined
  function ensureLandmarks() {
    if (!manifest.landmarks?.length) return Promise.resolve()
    landmarksPromise ??= loadPageChunk(() => import('../landmarks'))
      .then(module => {
        const checked = assertModuleExports<typeof import('../landmarks')>(module, './landmarks', [
          'landmarkCulling',
          'landmarkStream',
        ])
        cullLandmarks = checked.landmarkCulling(stream)
        stream.updateLandmarks = checked.landmarkStream(scene, renderer, manifest.landmarks!, stream.landmarks, {
          collisionLandmarks: stream.collisionLandmarks,
          camera,
          onMount: group => cullLandmarks?.warm(group),
          getMetrics: () => stream.metrics,
          isInnerBusy: () => stream.isInnerBusy(),
          deferFar: weakHold,
          onPendingChange: () => stream.onPendingChange?.(),
        })
      })
      .catch(error => {
        landmarksPromise = undefined
        console.warn('Landmarks unavailable', error)
        void recoverFromChunkError(error)
      })
    return landmarksPromise
  }
  // Collision landmarks a walker landing at (x, z) stands on or against (walk/ waits for these before it lets go).
  function supportsNear(x: number, z: number) {
    return (manifest.landmarks ?? []).filter(entry => {
      if (entry.collision === 'none') return false
      const [cx, , cz, r] = entry.sphere,
        a = (entry.rotation * Math.PI) / 180
      const ex = entry.position[0] + cx * Math.cos(a) + cz * Math.sin(a)
      const ez = entry.position[2] - cx * Math.sin(a) + cz * Math.cos(a)
      return Math.hypot(ex - x, ez - z) <= r + walkConfig.search
    })
  }
  // 地标 watch (IDOK-495): on ground landings (solo/mp/creator/walk), preload ONLY the landing's collision support GLBs
  // (never the whole 580 m landmark radius before frame 1, which starves bandwidth & stalls SwiftShader). On aerial tour
  // entry there is no ground support to block on — overview + peaks complete the stage and detailed GLBs stream after frame 2.
  let landmarkFocus: {x: number; z: number} | null = null
  const primeEye = new THREE.Vector3()
  let landmarkWatchTimer = 0,
    landmarkWatchSince = 0
  let primedFocus: {x: number; z: number} | null = null
  const stopLandmarkWatch = () => {
    if (landmarkWatchTimer) {
      clearInterval(landmarkWatchTimer)
      landmarkWatchTimer = 0
    }
  }
  function syncLandmarkWatch() {
    if (live.bootClosed || entrySignal?.aborted) {
      stopLandmarkWatch()
      return
    }
    const focus = landmarkFocus
    if (!focus) {
      stopLandmarkWatch()
      nearNeed = 0
      nearDone = 0
      reportLandmarks()
      return
    }
    const supports = supportsNear(focus.x, focus.z)
    if (!supports.length) {
      stopLandmarkWatch()
      nearNeed = 0
      nearDone = 0
      reportLandmarks()
      return
    }
    nearNeed = supports.length
    nearDone = 0
    for (const entry of supports) if (stream.landmarks.has(entry) || stream.collisionLandmarks.has(entry)) nearDone++
    if (!live.frame && stream.updateLandmarks && primedFocus !== focus) {
      primedFocus = focus
      for (const entry of supports) stream.updateLandmarks(primeEye.set(focus.x, entry.position[1], focus.z), entry)
    }
    reportLandmarks()
    if (nearDone >= nearNeed && stepReported('landmarkReady')) {
      stopLandmarkWatch()
      return
    }
    if (!stream.updateLandmarks) {
      void ensureLandmarks()
        .then(() => {
          if (!live.bootClosed && !entrySignal?.aborted) syncLandmarkWatch()
        })
        .catch(error => {
          stopLandmarkWatch()
          nearNeed = 0
          reportLandmarks()
          console.warn('Landmark watch unavailable', error)
        })
    }
    if (!landmarkWatchTimer) {
      landmarkWatchSince = performance.now()
      landmarkWatchTimer = window.setInterval(() => {
        if (live.bootClosed || entrySignal?.aborted || performance.now() - landmarkWatchSince > 60000) {
          stopLandmarkWatch()
          return
        }
        syncLandmarkWatch()
      }, 120)
    }
  }
  function primeLanding(x: number, z: number, signal: AbortSignal) {
    stream.prioritize(x, z)
    const target = new THREE.Vector3(x, 0, z)
    stream.tick(target)
    // A landing the boot did not plan for (resume rescued, fallback gate, preset without a walk spot): re-aim the watch.
    if (!live.bootClosed && (landmarkFocus?.x !== x || landmarkFocus?.z !== z)) {
      landmarkFocus = {x, z}
      syncLandmarkWatch()
    }
    if (!manifest.landmarks?.length) return
    const supports = supportsNear(x, z)
    void ensureLandmarks().then(() => {
      if (signal.aborted) return
      for (const entry of supports) {
        target.y = entry.position[1]
        stream.updateLandmarks?.(target, entry)
      }
      stream.updateLandmarks?.(target)
    })
  }
  return {
    reportLandmarks,
    loadScenery,
    ensureLandmarks,
    supportsNear,
    syncLandmarkWatch,
    primeLanding,
    stop: stopLandmarkWatch,
    /** Called once the manifest and the stream exist; `landing` is where the boot plans to put the player. */
    attach(world: Manifest, worldStream: Stream, landing: {x: number; z: number} | null) {
      manifest = world
      stream = worldStream
      landmarkFocus = landing
    },
    get cullLandmarks() {
      return cullLandmarks
    },
  }
}
