// env 系统里按需加载的城市氛围：环境声（首次手势后懒加载）、中心广场国旗与体育馆大屏（镜头靠近才加载）。
// IDOK-1128 从 main.ts 拆出；flagTick / screenTick / ambient.step 由 main.ts 的 `env` 槽每帧调用。
import type * as THREE from 'three'
import {existingCityAudio, resumeCityAudio} from '../city-audio'
import {floraDensityAt} from '../flora/flora'
import {assertModuleExports, isChunkLoadError} from '../lib/chunk-recovery'
import type {gfxState} from '../look/gfx-state'
import type {mountLazyTianyuanMifen} from '../mifen/entry'
import type {Stream} from '../stream'
import {prefs, onPrefs} from '../ui/prefs'
import {recoverFromChunkError} from '../ui/update-check'
import {masterVolume, rideSoundMuted} from '../walk/ride-sound-pref'
import type {Manifest} from '../world'
import type {AirportHall, BootLive, Hospital, Szj, Xxg} from './live'
import type {createTransit} from './transit'

export function mountAmbience(ctx: {
  scene: THREE.Scene
  camera: THREE.PerspectiveCamera
  params: URLSearchParams
  manifest: Manifest
  stream: Stream
  live: BootLive
  transit: ReturnType<typeof createTransit>
  xxg: Xxg
  szj: Szj
  aptHall: AirportHall
  hospital: Hospital
  mifen: ReturnType<typeof mountLazyTianyuanMifen>
  gfx: ReturnType<typeof gfxState>
  mobilePerfProfile: boolean
}) {
  const {scene, camera, params, manifest, stream, live, xxg, szj, aptHall, hospital, mifen, gfx, mobilePerfProfile} =
    ctx
  const {heli, cityBus, taxiRide, carpool} = ctx.transit
  // IDOK-447: 环境声音懒加载挂载（首屏零新增网络字节，首次交互前不发声）
  let ambient: import('../ambient').CityAmbientController | undefined
  let ambientPromise: Promise<import('../ambient').CityAmbientController | undefined> | undefined
  let ambientGestureSeen = false
  const ambientSources = () => ({
    getPosition: () => (live.walker?.active ? live.walker.position : camera.position),
    getFootY: () => (live.walker?.active ? live.walker.footPosition.y : camera.position.y),
    getGroundY: (x: number, z: number) => stream.groundAt(x, z),
    getWaterLevel: (x: number, z: number) => stream.waterLevelAt(x, z),
    getSurfaceKinds: (x: number, z: number) => stream.surfaceAt(x, z),
    getSupportKind: (x: number, z: number, refY: number) =>
      live.walker?.active ? live.walker.supportKindAt(x, z, refY) : undefined,
    getPeaks: () => manifest.peaks.entries,
    getLoadedForest: () => stream.forest.loaded,
    getVehicle: () => (live.walker?.active ? live.walker.vehicle : ('fly' as const)),
    isWalkingOnFoot: () => Boolean(live.walker?.active && live.walker.vehicle === 'foot' && live.walker.grounded),
    takeFootContact: () => live.walker?.takeFootContact(),
    getIndoorPlayer: () =>
      xxg.isIndoor()
        ? xxg.getProbe().getState().player
        : szj.isIndoor()
          ? szj.getProbe().getState().player
          : aptHall.isIndoor()
            ? aptHall.getProbe().player()
            : null,
    getWalkSpeed: () => (live.walker?.active && live.walker.vehicle === 'foot' ? live.walker.footSpeed : 0),
    // IDOK-1228: on foot or on a bicycle / e-bike only; a car or boat never touches the shrubs
    getFoliageDensity: () => {
      const w = live.walker
      if (!w?.active || !(w.vehicle === 'foot' || w.vehicle === 'bicycle' || w.vehicle === 'bike')) return 0
      return floraDensityAt(w.footPosition.x, w.footPosition.z)
    },
    getBrushSpeed: () => {
      const w = live.walker
      return w?.active && w.vehicle !== 'car' && w.vehicle !== 'boat' ? w.footSpeed : 0
    },
    isIndoor: () =>
      Boolean(
        xxg.isIndoor() ||
          szj.isIndoor() ||
          aptHall.isIndoor() ||
          hospital.isIndoor() ||
          Boolean(live.merryland?.isActive()) ||
          mifen.getProbe()?.getState?.().insideShop ||
          live.drinks?.getProbe()?.getState?.().insideShop,
      ),
    isHelicopterActive: () => heli.active,
    isBusActive: () => cityBus.active,
    tunnels: manifest.tunnels,
    groundCutouts: manifest.groundCutouts,
    shizijieUnderpass: manifest.shizijieUnderpass,
  })
  function ensureAmbient(fromGesture = false): Promise<import('../ambient').CityAmbientController | undefined> {
    if (fromGesture) ambientGestureSeen = true
    if (ambient) {
      if (ambientGestureSeen) ambient.unlock()
      return Promise.resolve(ambient)
    }
    if (!ambientGestureSeen) return Promise.resolve(undefined)
    const ac = existingCityAudio()
    if (prefs().ambient.enabled && ac?.state === 'suspended' && !rideSoundMuted() && masterVolume() > 0) {
      void resumeCityAudio(ac)
    }
    if (!prefs().ambient.enabled && !params.has('verify')) return Promise.resolve(undefined)
    ambientPromise ??= import('../ambient')
      .then(mod => {
        const ctrl = mod.createCityAmbient(ambientSources())
        ambient = ctrl
        if (ambientGestureSeen) ctrl.unlock()
        return ctrl
      })
      .catch(error => {
        ambientPromise = undefined
        console.warn('Ambient audio unavailable', error)
        return undefined
      })
    return ambientPromise
  }
  // 引擎挂上（或环境声关着）之后就解绑，后续手势由引擎自己处理。
  const ambientGestures = ['pointerdown', 'keydown', 'touchstart'] as const
  const onAmbientGesture = (event: Event) => {
    if ((event as KeyboardEvent).repeat) return
    void ensureAmbient(true).then(ctrl => {
      if (ctrl || !prefs().ambient.enabled)
        for (const type of ambientGestures) window.removeEventListener(type, onAmbientGesture, true)
    })
  }
  for (const type of ambientGestures) window.addEventListener(type, onAmbientGesture, {capture: true, passive: true})
  onPrefs(next => {
    if (next.ambient.enabled && ambientGestureSeen) void ensureAmbient(true)
  })
  // IDOK-713: the national flag on 中心广场, loaded when the camera first comes within sight of it.
  let squareFlag: ReturnType<typeof import('../flag').centralSquareFlag> | undefined,
    flagRequested = false
  function flagTick(dt: number) {
    if (!flagRequested && Math.hypot(camera.position.x + 869.4, camera.position.z - 223) < 900) {
      flagRequested = true
      void import('../flag')
        .then(mod => {
          squareFlag = assertModuleExports<typeof import('../flag')>(mod, './flag', [
            'centralSquareFlag',
          ]).centralSquareFlag(scene, params.has('verify'))
        })
        .catch(error => {
          console.warn('Flag unavailable', error)
          void recoverFromChunkError(error, {force: isChunkLoadError(error)})
        })
    }
    const onFoot =
      !!live.walker?.active &&
      live.walker.vehicle === 'foot' &&
      !heli.active &&
      !cityBus.active &&
      !taxiRide.active &&
      !carpool.active &&
      !xxg.isIndoor() &&
      !szj.isIndoor() &&
      !aptHall.isIndoor() &&
      !hospital.isIndoor() &&
      !live.merryland?.isActive()
    squareFlag?.tick(dt, live.walker?.active ? live.walker.footPosition : undefined, camera.position, onFoot)
  }
  // IDOK-835: the gymnasium LED wall on 中心广场 loops our own video; loaded only when the camera comes near.
  let squareScreen: ReturnType<typeof import('../square-screen').centralSquareScreen> | undefined,
    screenRequested = false
  function screenTick() {
    if (!screenRequested && Math.hypot(camera.position.x + 784.85, camera.position.z - 271.77) < 600) {
      screenRequested = true
      void import('../square-screen')
        .then(mod => {
          squareScreen = assertModuleExports<typeof import('../square-screen')>(mod, './square-screen', [
            'centralSquareScreen',
          ]).centralSquareScreen(scene, {
            lowRes: mobilePerfProfile || gfx.quality === 'low',
            verify: params.has('verify'),
          })
        })
        .catch(error => {
          console.warn('Square screen unavailable', error)
          void recoverFromChunkError(error, {force: isChunkLoadError(error)})
        })
    }
    squareScreen?.tick(
      live.walker?.active ? live.walker.footPosition : undefined,
      camera,
      xxg.isIndoor() || szj.isIndoor() || aptHall.isIndoor() || hospital.isIndoor() || !!live.merryland?.isActive(),
      !!live.walker?.active && live.walker.vehicle === 'foot' && !heli.active && !cityBus.active && !taxiRide.active,
    )
  }
  return {
    ensureAmbient,
    flagTick,
    screenTick,
    get ambient() {
      return ambient
    },
    get squareFlag() {
      return squareFlag
    },
    get squareScreen() {
      return squareScreen
    },
  }
}
