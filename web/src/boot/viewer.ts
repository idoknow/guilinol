// `window.viewer`：验收脚本和调试用的探针与测试钩子（多数只在 ?verify 下暴露）。IDOK-1128 从 main.ts 拆出；
// start() 在静态验收器就绪后调用 publishViewer()，对象里的值按调用当时取，getter 每次读最新状态。
import * as THREE from 'three'
import {getCityUpgradeStats, setCityUpgradeEnabled} from '../city-upgrade/state'
import {getState} from '../game/state'
import {getPlayMode} from '../game/play-mode'
import {calibrateWorldClock, clockFailures, clockSource, worldNow, worldSnapshot} from '../global-time'
import {readLastView, saveLastView} from '../lastview'
import {MAIN_DETAIL_LAYER} from '../look/mirror-layer'
import type {gfxState} from '../look/gfx-state'
import {env} from '../look/time'
import type {mountLazyTianyuanMifen} from '../mifen/entry'
import type {mountQixingPark} from '../qixing'
import type {FeedbackView} from '../../../lib/feedback-contract'
import type {PeaksGroup} from '../peaks'
import type {Host} from '../play/host'
import {playModules} from '../play-module'
import {setPreset, spawnPool} from '../presets'
import {deriveRangeMetrics, type RenderRangeStore} from '../render-range'
import {isRendererContextLost} from '../shader-warmup'
import type {Stream} from '../stream'
import {getActiveFineTerminalSession, openFineTerminal} from '../traffic-duty'
import {veil} from '../ui/loading'
import type {skyClock} from '../ui/sky'
import {knockdown} from '../walk/knockdown'
import type {Manifest} from '../world'
import type {mountAmbience} from './ambience'
import type {mountCityUpgrade} from './city-upgrade'
import type {createDisplay} from './display'
import type {mountDutyWiring} from './duty-wiring'
import type {AmbulanceRescue} from '../hospital/rescue'
import type {AirportHall, BootLive, Hospital, Szj, WalkTo, Walker, Xxg} from './live'
import type {createTransit} from './transit'
import type {createContextLoss} from './webgl-context'

export function createViewer(ctx: {
  scene: THREE.Scene
  camera: THREE.PerspectiveCamera
  renderer: THREE.WebGLRenderer
  params: URLSearchParams
  manifest: Manifest
  stream: Stream
  peaks: PeaksGroup
  clock: ReturnType<typeof skyClock>
  gfx: ReturnType<typeof gfxState>
  rangeStore: RenderRangeStore
  stats: {frame: number}
  live: BootLive
  transit: ReturnType<typeof createTransit>
  contextLoss: ReturnType<typeof createContextLoss>
  display: ReturnType<typeof createDisplay>
  duty: ReturnType<typeof mountDutyWiring>
  cityUpgrade: ReturnType<typeof mountCityUpgrade>
  mifen: ReturnType<typeof mountLazyTianyuanMifen>
  qixingPark: ReturnType<typeof mountQixingPark>
  xxg: Xxg
  szj: Szj
  aptHall: AirportHall
  hospital: Hospital
  rescue: AmbulanceRescue
  walkTo: WalkTo
  loadWalker: () => Promise<Walker>
  takeFlight: () => unknown
  restoreOpening: (view: FeedbackView) => void
  draw: () => void
  animate: (now: number) => void
  staticAudit: () => unknown
  post: () => unknown
  host: () => Host
  ambience: () => ReturnType<typeof mountAmbience>
}) {
  const {scene, camera, renderer, params, manifest, stream, peaks, clock, gfx, rangeStore, stats, live} = ctx
  const {mifen, qixingPark, xxg, szj, aptHall, hospital, rescue, walkTo, loadWalker, takeFlight, restoreOpening} = ctx
  const {heli, cityBus, taxiRide, newcomer} = ctx.transit
  const {glGuard, webglWatchdog} = ctx.contextLoss
  const {dutyTraffic, jiefangRailings, dutyOfficers, shizijieSignals} = ctx.duty
  const {cityUpgradeProps, applyCityUpgradeState} = ctx.cityUpgrade
  const tourProbe = {getState, missions: {start: () => ({ok: false, code: 'SOLO_MODE_REQUIRED'})}}
  const publishViewer = () =>
    Object.assign(window, {
      viewer: {
        camera,
        stream,
        manifest,
        stats,
        walkTo,
        staticAudit: ctx.staticAudit(),
        get game() {
          return live.solo?.probe ?? tourProbe
        },
        get mifen() {
          return mifen.getProbe()
        },
        get qixing() {
          return qixingPark.getProbe()
        },
        get xxg() {
          return xxg.getProbe()
        },
        get szj() {
          return szj.getProbe()
        },
        get airportHall() {
          return aptHall
        },
        get hospital() {
          return hospital
        },
        get merryland() {
          return live.merryland?.getProbe()
        },
        ...(params.has('verify') ? {rescue} : {}),
        get newcomer() {
          return newcomer
        },
        cityUpgrade: {
          getStats: () => ({...getCityUpgradeStats(), mountedPropGroups: cityUpgradeProps.mountedCount()}),
          setEnabled: (on: boolean) => {
            if (setCityUpgradeEnabled(on)) applyCityUpgradeState()
          },
        },
        get drinks() {
          return import.meta.env.DEV || params.has('verify') ? (live.drinks?.getProbe() ?? null) : null
        },
        trafficDuty: live.trafficDuty,
        dutyTraffic,
        jiefangRailings,
        playModules,
        dutyOfficers,
        shizijieSignals,
        knockdown,
        openFineTerminal,
        getActiveFineTerminalSession,
        get trafficCount() {
          return (scene.getObjectByName('G2 traffic') as THREE.InstancedMesh | undefined)?.count ?? 0
        },
        get trafficProbe() {
          return scene.getObjectByName('G2 traffic')?.userData
        },
        async trafficPixels() {
          return (await import('../traffic/visibility-probe')).pixelVisible(renderer, scene, camera)
        },
        async motorPixelCounts() {
          return (await import('../traffic/visibility-probe')).motorPixelCounts(renderer, scene, camera)
        },
        stepStreetTraffic() {
          if (!params.has('verify') || live.walker?.active || !live.trafficTick)
            throw Error('Street traffic probe unavailable')
          for (let tick = 0; tick < 3; tick++) live.trafficTick.fixedUpdate()
          live.trafficTick.update(0.05, 0)
          live.trafficTick.presentNpcs(0.05)
        },
        get renderRange() {
          return rangeStore.getConfig()
        },
        get rangeMetrics() {
          return rangeStore.getMetrics()
        },
        setRenderRange(next: unknown, persist = false) {
          return stream.setRenderRange(next as number | string, {persist})
        },
        deriveRangeMetrics,
        setView: (view: unknown) => ctx.host().setView(view),
        async photoSupport(x: number, z: number, bridgeRadius?: number) {
          return (await loadWalker()).photoSupport(x, z, bridgeRadius)
        },
        peaksStats: peaks.stats,
        clock,
        env,
        /** IDOK-502: read-only view of the全服 clock, for the HUD and for headless consistency checks.
         *  `now` is this client's estimate of the server epoch; `hour` is what it is rendering;
         *  `targetHour` is the authoritative全服 hour from the calibrated clock. */
        worldClock: () => {
          const snap = worldSnapshot()
          return {
            now: worldNow(),
            source: clockSource(),
            failures: clockFailures(),
            local: !clock.world,
            linked: !!clock.linked,
            anchored: !!clock.anchored,
            hour: clock.hour,
            weather: clock.weather,
            targetHour: snap.hour,
            targetWeather: snap.weather,
            remainingMs: snap.remainingMs,
          }
        },
        /** IDOK-502: force a calibration now (used by scripts/verify-world-time.mjs). */
        calibrateWorldClock: () => calibrateWorldClock({force: true}),
        get tour() {
          return live.tour
        },
        get walk() {
          return live.walker
        },
        get flag() {
          return ctx.ambience().squareFlag
        },
        get screen() {
          return ctx.ambience().squareScreen
        },
        get ambient() {
          return ctx.ambience().ambient?.getProbe() ?? null
        },
        ...(params.has('verify') ? {heli, ensureAmbient: () => ctx.ambience().ensureAmbient(true)} : {}),
        ...(cityBus.probe ? {bus: cityBus.probe} : {}),
        ...(params.has('verify') ? {taxi: taxiRide} : {}),
        flight: takeFlight,
        setPreset(name: string) {
          if (getPlayMode() === 'solo') return {ok: false, code: 'FLIGHT_DISABLED_IN_SOLO'}
          setPreset(camera, name, manifest.bbox)
          camera.updateMatrixWorld()
          return stats.frame
        },
        freeze() {
          return new Promise<void>(resolve =>
            requestAnimationFrame(() => {
              glGuard.setLoop(null)
              if (!glGuard.lost) {
                const gl = renderer.getContext()
                gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4))
              }
              resolve()
            }),
          )
        },
        ...(params.has('verify')
          ? {
              redrawGfx() {
                if (!ctx.post()) throw Error('Graphics pipeline not ready')
                ctx.draw()
              },
              webglHealth() {
                return {
                  lost: glGuard.lost || isRendererContextLost(renderer),
                  lostCount: glGuard.lostCount,
                  restoredCount: glGuard.restoredCount,
                  hasPost: Boolean(ctx.post()),
                  frame: live.frame,
                  waitingRestore: webglWatchdog.waiting,
                  quality: gfx.quality,
                  dpr: ctx.display.currentDpr,
                }
              },
              injectWebGLContextLoss: (restoreDelayMs = 800) => ctx.contextLoss.triggerWebGLContextLoss(restoreDelayMs),
              showRecoveryTestVeil: () => {
                veil('正在落地', {delayMs: 0})
              },
              restoreWebGLContext: () => ctx.contextLoss.restoreWebGLContext(),
              lastWebGLRecoveryReport: () => webglWatchdog.lastReport,
            }
          : {}),
        resume() {
          live.previous = 0
          glGuard.setLoop(ctx.animate)
        },
        probeFoot() {
          const ray = new THREE.Raycaster(camera.position, new THREE.Vector3(0, -1, 0))
          ray.layers.enable(MAIN_DETAIL_LAYER)
          const clearance = ray.intersectObjects(scene.children)[0]?.distance
          ray.setFromCamera(new THREE.Vector2(0, 0), camera)
          const hits = ray.intersectObjects(scene.children)
          const roots = new Map([...stream.landmarks].map(([entry, root]) => [root as THREE.Object3D, entry]))
          let lookingAt: string | undefined
          let landmark: string | undefined
          for (let obj: THREE.Object3D | null = hits[0]?.object ?? null; obj; obj = obj.parent) {
            if (obj.name && !lookingAt) lookingAt = obj.name
            const entry = roots.get(obj)
            if (!entry) continue
            landmark = entry.id
            // A modeled cave or pavilion and the PK02 mesh share the peak's map location.
            const peak = manifest.peaks.entries.find(
              p => Math.hypot(p.center[0] - entry.position[0], p.center[2] - entry.position[2]) < 0.1,
            )
            lookingAt = peak?.name ?? entry.name ?? entry.id
            break
          }
          return {clearance, lookingAt, landmark, wallDistance: hits[0]?.distance}
        },
        // IDOK-105 test hooks (verify mode only).
        spawnPool,
        saveLastViewNow: () => ctx.host().lastView().then(saveLastView),
        readLastViewNow: () => readLastView(),
        applyLastViewNow: (view: FeedbackView) =>
          getPlayMode() === 'solo' ? {ok: false, code: 'FLIGHT_DISABLED_IN_SOLO'} : restoreOpening(view),
      },
    })
  return publishViewer
}
