// biome-ignore-all lint/style/noNonNullAssertion: moved verbatim from main.ts (IDOK-1128)
// biome-ignore-all lint/style/useTemplate: moved verbatim from main.ts (IDOK-1128)
// biome-ignore-all lint/suspicious/noAssignInExpressions: moved verbatim from main.ts (IDOK-1128)
// 落地与传送：按需加载步行模块、排队的 walkTo / land（遮罩、超时、着色器预热、执勤区检查）、单机落点恢复、
// 起飞和 V 键步行 / 飞行切换。IDOK-1128 从 main.ts 拆出；落地期间的 `switching`、角色引用等仍是 start() 的状态，经 live 读写。
import * as THREE from 'three'
import {getPlayMode} from '../game/play-mode'
import {plazaSpawn} from '../helicopter/site'
import {isDeepLink} from '../deeplink'
import {nextTask} from '../after-entry'
import {traceMark} from '../entry-trace'
import {safeStore} from '../lib/compat'
import {assertModuleExports, isChunkLoadError} from '../lib/chunk-recovery'
import {createExpectedAbort, isAbortError} from '../lib/error-normalize'
import {trySoloLandings} from '../lib/solo-landing'
import {clearMpSpot, readMpSpot, saveMpSpot} from '../mp-spot'
import {enterLanding} from '../mp-travel'
import type {PeaksGroup} from '../peaks'
import {presets, setPreset} from '../presets'
import {isUnsafeStairwellSpot, sanitizeResumeSpot} from '../safe-spot'
import {breadcrumb} from '../sentry'
import {landingWarmBudget, shouldWarmLanding, type WarmBudget} from '../shader-warmup'
import {pushSpot, SOLO_SPOT_KEY} from '../spot-sync'
import type {Stream} from '../stream'
import {operation} from '../telemetry'
import {isOnJiefangBridgeDeck, jiefangDeckWorldY, resolveDutyTeleportDeckY, resolveDutyZone} from '../traffic-duty'
import {touchUi} from '../ui/input-mode'
import {SHADER_NOTE, veil, type Veil} from '../ui/loading'
import {mpEnabled} from '../ui/mp-pref'
import {recoverFromChunkError} from '../ui/update-check'
import {walkConfig} from '../walk/config'
import {vehicleModel} from '../walk/vehicle-model'
import type {Manifest} from '../world'
import type {BootLive, ShowToast, TitleTransition, Walker} from './live'
import type {createTransit} from './transit'

export function createTravel(ctx: {
  scene: THREE.Scene
  camera: THREE.PerspectiveCamera
  renderer: THREE.WebGLRenderer
  manifest: Manifest
  stream: Stream
  peaks: PeaksGroup
  params: URLSearchParams
  openParams: URLSearchParams
  live: BootLive
  transit: ReturnType<typeof createTransit>
  prefetchWalk: () => Promise<typeof import('../walk')>
  warmPrograms: (root: THREE.Object3D, budget?: WarmBudget) => Promise<void>
  primeLanding: (x: number, z: number, signal: AbortSignal) => void
  exitIndoorForSurface: () => {x: number; z: number; yaw: number} | null
  transition: () => TitleTransition | undefined
  showToast: ShowToast
  showMode: () => void
}) {
  const {scene, camera, renderer, manifest, stream, peaks, params, openParams, live, prefetchWalk, warmPrograms} = ctx
  const {heli, cityBus, taxiRide, carpool} = ctx.transit
  let loadingWalker: Promise<Walker> | undefined
  function loadWalker(): Promise<Walker> {
    return (loadingWalker ??= prefetchWalk()
      .then(module => module.walk(scene, camera, renderer.domElement, manifest, stream, peaks, params.has('verify')))
      .then(player => {
        live.walker = player
        player.setDrinksBridge?.(
          live.drinks
            ? {getCandidate: () => live.drinks!.getInteractCandidate(), interact: () => live.drinks!.interact()}
            : null,
        )
        player.setMerrylandBridge?.(
          live.merryland
            ? {getCandidate: () => live.merryland!.getInteractCandidate(), interact: () => live.merryland!.interact()}
            : null,
        )
        player.setTrafficDuty?.(live.trafficDuty ?? null)
        return player
      })
      .catch(error => {
        loadingWalker = undefined
        throw error
      }))
  }
  let checkedCards = false
  let landingQueue = Promise.resolve()
  function walkTo(
    x: number,
    z: number,
    yaw: number,
    reason: string,
    name?: string,
    request?: AbortSignal,
    targetY?: number,
    own?: {view: Veil; signal: AbortSignal},
  ) {
    if (heli.active) {
      breadcrumb('walkToRefused', {reason, by: 'helicopter'})
      ctx.showToast('直升机飞行中无法传送')
      return Promise.resolve(false)
    }
    if (cityBus.active) {
      breadcrumb('walkToRefused', {reason, by: 'bus'})
      ctx.showToast('乘公交中无法传送，请先到站下车')
      return Promise.resolve(false)
    }
    if (taxiRide.active && !own) {
      breadcrumb('walkToRefused', {reason, by: 'taxi'})
      ctx.showToast('坐车中无法传送，请先下车')
      return Promise.resolve(false)
    }
    if (carpool.active) {
      breadcrumb('walkToRefused', {reason, by: 'carpool'})
      ctx.showToast('搭车中无法传送，请先下车')
      return Promise.resolve(false)
    }
    live.surfaceTransitCount++
    const parent = ctx.transition()
    const result = landingQueue
      .then(() => (request?.aborted ? false : land(x, z, yaw, reason, name, parent, request, targetY, own)))
      .finally(() => {
        live.surfaceTransitCount = Math.max(0, live.surfaceTransitCount - 1)
      })
    landingQueue = result.then(
      () => {},
      () => {},
    )
    return result
  }
  async function land(
    x: number,
    z: number,
    yaw: number,
    reason: string,
    name: string | undefined,
    transition: TitleTransition | undefined,
    request?: AbortSignal,
    targetY?: number,
    own?: {view: Veil; signal: AbortSignal},
  ) {
    live.switching = true
    ctx.exitIndoorForSurface()
    const start = performance.now()
    let completed = false
    const controller = new AbortController(),
      signal = AbortSignal.any([
        controller.signal,
        ...(transition ? [transition.signal] : []),
        ...(request ? [request] : []),
        ...(own ? [own.signal] : []),
      ])
    let stage = 'stream'
    const deadline = window.setTimeout(
      () => controller.abort(new Error(`Landing timed out (${reason}, ${x},${z}, ${stage})`)),
      90000,
    )
    const interrupted = new Promise<never>((_, reject) =>
      signal.addEventListener('abort', () => reject(signal.reason), {once: true}),
    )
    void interrupted.catch(() => {})
    const parent = transition?.view ?? live.bootView
    const cover =
      parent ??
      own?.view ??
      veil(
        reason === 'flight' || reason.startsWith('solo')
          ? '正在落地'
          : reason === 'creator'
            ? '正在进入桂林'
            : `正在前往${name ? ' ' + name : '目的地'}`,
        {
          onCancel: ctx.transition()?.cancel ?? (() => controller.abort(createExpectedAbort('land-cancel'))),
          destination: name,
        },
      )
    try {
      signal.throwIfAborted()
      traceMark('land')
      ctx.primeLanding(x, z, signal)
      const player = await Promise.race([loadWalker(), interrupted])
      // Travel: let the haze close fully before the camera jumps, so the cut is never seen.
      if (name && !parent && !own && !matchMedia('(prefers-reduced-motion: reduce)').matches)
        await new Promise(resolve => setTimeout(resolve, 450))
      if (signal.aborted) return false
      // Walker setup and the landing are both long; do not let them run as one task (IDOK-781).
      await Promise.race([nextTask(), interrupted])
      cover.progress(0.3, '步行模块已就绪')
      traceMark('landEnter')
      const desiredY =
        typeof targetY === 'number' && Number.isFinite(targetY)
          ? targetY
          : (reason === 'traffic-duty' || reason === 'traffic-duty:bridge' || name === '解放桥') &&
              isOnJiefangBridgeDeck({x, z})
            ? jiefangDeckWorldY(x, z)
            : undefined
      completed = await enterLanding(reason, x, z, () => {
        signal.throwIfAborted()
        return player.enter(x, z, yaw, reason, false, signal, cover.progress, desiredY)
      })
      if (!completed) return false
      // IDOK-634: 落地到地面后再兜底清一次室内态与视角混合，杜绝 450ms 转场期间任何室内残留。
      ctx.exitIndoorForSurface()
      player.setViewBlend(null)
      const activeDutyZoneId =
        live.trafficDuty?.getSnapshot().phase === 'active' ? live.trafficDuty.getSnapshot().zoneId : null
      const stillInDuty =
        activeDutyZoneId === 'shizijie'
          ? resolveDutyZone({x, y: desiredY ?? 151.45, z})?.id === 'shizijie'
          : activeDutyZoneId === 'jiefang'
            ? isOnJiefangBridgeDeck({x, z})
            : true
      if (activeDutyZoneId && !stillInDuty) {
        live.trafficDuty!.abandonDuty()
      }
      if (completed && request) {
        stream.tick(player.position)
        stream.updateLandmarks?.(player.position)
        cover.progress(1)
        return true
      }
      signal.throwIfAborted()
      if (completed) {
        stage = 'landing content'
        traceMark('landContent')
        await Promise.race([live.prepareLandingContent?.(), interrupted])
        clearTimeout(deadline)
        stream.tick(player.position)
        stream.updateLandmarks?.(player.position)
      }
      if (completed && shouldWarmLanding(reason, touchUi(), renderer.extensions.has('KHR_parallel_shader_compile'))) {
        const landingBudget = landingWarmBudget(start)
        // IDOK-1198: the first visit compiles a few hundred shader programs (seconds each on older Windows GPUs).
        // Show a running count on the veil so a long wait reads as progress, not a hang.
        let warmed = 0
        const budget = {
          signal: landingBudget.signal,
          dispose: landingBudget.dispose,
          progress() {
            landingBudget.progress()
            warmed++
            cover.progress(0.3 + 0.65 * (warmed / (warmed + 60)), `${SHADER_NOTE} · ${warmed}（首次较慢，之后更快）`)
          },
        }
        traceMark('landWarm')
        const skipped = new Promise<void>(resolve =>
          budget.signal.aborted ? resolve() : budget.signal.addEventListener('abort', () => resolve(), {once: true}),
        )
        try {
          if (!live.walkProgramsReady && !budget.signal.aborted) {
            const bike = vehicleModel('bike', 1),
              parked = new THREE.InstancedMesh(bike.geometry, bike.material, 1)
            parked.setColorAt(0, new THREE.Color(0xffffff))
            const variants = new THREE.Group(),
              mapped = new THREE.MeshStandardMaterial({map: new THREE.Texture(), flatShading: true})
            variants.add(parked, new THREE.Mesh(bike.geometry, mapped))
            try {
              await Promise.race([warmPrograms(variants, budget), skipped, interrupted])
            } finally {
              parked.dispose()
              mapped.dispose()
            }
          }
          signal.throwIfAborted()
          await Promise.race([warmPrograms(scene, budget), skipped, interrupted])
          signal.throwIfAborted()
          live.walkProgramsReady = true
        } finally {
          budget.dispose()
        }
      }
      if (completed) {
        const desiredY =
          typeof targetY === 'number' && Number.isFinite(targetY)
            ? targetY
            : (reason === 'traffic-duty' || name === '解放桥') && isOnJiefangBridgeDeck({x, z})
              ? jiefangDeckWorldY(x, z)
              : undefined
        if (desiredY !== undefined) {
          const curFootY = player.position.y - walkConfig.height / 2
          const curPlanarErr = Math.hypot(player.position.x - x, player.position.z - z)
          if (Math.abs(curFootY - desiredY) > 0.5 || curPlanarErr > 0.8) {
            const sampledY = player.carSupportAt(x, z, desiredY)?.y
            const deckY = resolveDutyTeleportDeckY(sampledY, desiredY)
            player.clampPosition({x, y: deckY + 0.055, z})
            player.face(yaw, 0.08)
            live.trafficDuty?.step(0)
          }
        }
        cover.progress(1)
        if (!checkedCards) {
          checkedCards = true
          void import('../ui/update-cards')
            .then(module =>
              assertModuleExports<typeof import('../ui/update-cards')>(module, './ui/update-cards', [
                'startCards',
              ]).startCards(params.has('verify')),
            )
            .catch(() => {})
        }
      }
      return completed
    } catch (error) {
      completed = false
      if (isAbortError(error) || (signal.aborted && isAbortError(signal.reason))) return false
      if (isChunkLoadError(error)) {
        void recoverFromChunkError(error, {force: true})
        if (reason.startsWith('solo')) throw error
        return false
      }
      throw error
    } finally {
      clearTimeout(deadline)
      controller.abort(createExpectedAbort('land-done'))
      operation('teleport', start, completed)
      live.switching = false
      ctx.showMode()
      if (!parent) await cover.done()
    }
  }
  async function landSolo(initial: boolean) {
    if (live.walker?.active) return
    const gate = walkConfig.gate
    const fresh = initial && !isDeepLink(openParams)
    // IDOK-566 / IDOK-634: 恢复上次位置前先清洗脏坐标（如卡在小香港/十字街楼梯井或门口），
    // 自动移回入口外安全开阔地面并覆盖本地与服务端存档，彻底消除重进软锁。
    const rawResume = !mpEnabled() && (!initial || fresh) ? readMpSpot(safeStore, Date.now(), SOLO_SPOT_KEY) : null
    if (rawResume) {
      const {spot: resume, relocated} = sanitizeResumeSpot(rawResume)
      if (relocated) {
        saveMpSpot(resume, safeStore, Date.now(), SOLO_SPOT_KEY)
        pushSpot('solo', true)
      }
      if (await walkTo(resume.x, resume.z, resume.yaw, 'solo-resume')) {
        const p = live.walker?.position
        const unsafeLanding =
          !!live.walker?.active &&
          !!p &&
          (isUnsafeStairwellSpot(p.x, p.z) ||
            (live.walker.isSafeToPersistSpot ? !live.walker.isSafeToPersistSpot({requireGrounded: false}) : false))
        if (unsafeLanding) {
          const rescue = live.walker!.findUnstuck() ?? plazaSpawn
          const rescueYaw = 'yaw' in rescue ? rescue.yaw : live.walker!.yaw
          if (await walkTo(rescue.x, rescue.z, rescueYaw, 'solo-rescue')) {
            saveMpSpot(
              {x: live.walker!.position.x, z: live.walker!.position.z, yaw: live.walker!.yaw},
              safeStore,
              Date.now(),
              SOLO_SPOT_KEY,
            )
            pushSpot('solo', true)
            ctx.showToast('检测到上次停留位置异常，已自动移回附近安全地面', 3200)
            return
          }
          clearMpSpot(safeStore, SOLO_SPOT_KEY)
        } else {
          if (relocated) {
            if (live.walker?.active) {
              saveMpSpot(
                {x: live.walker.position.x, z: live.walker.position.z, yaw: live.walker.yaw},
                safeStore,
                Date.now(),
                SOLO_SPOT_KEY,
              )
              pushSpot('solo', true)
            }
            ctx.showToast('检测到上次停在地下入口附近，已自动移回地面安全位置', 3200)
          }
          return
        }
      } else {
        clearMpSpot(safeStore, SOLO_SPOT_KEY)
      }
    }
    ctx.transition()?.signal.throwIfAborted()
    const primary = !initial || fresh || mpEnabled() ? plazaSpawn : gate
    // IDOK-792 A3：main 把候选点循环收进了 lib/solo-landing.ts，这里就地记下失败的那几次，
    // 让「全失败」时仍能看出是哪个落点、什么原因。
    const landingFailures: {spot: string; reason: string}[] = []
    if (
      await trySoloLandings(primary, plazaSpawn, gate, async (cand, reason) => {
        ctx.transition()?.signal.throwIfAborted()
        const ok = await walkTo(cand.x, cand.z, cand.yaw, reason)
        // IDOK-792 A3：main 把候选点循环收进了 lib/solo-landing.ts，这里就地记下失败的那几次，
        // 让「全失败」时仍能看出是哪个落点、什么原因。
        if (!ok) landingFailures.push({spot: reason, reason: live.walker?.lastEnterFailure?.() ?? ''})
        return ok
      })
    )
      return
    ctx.transition()?.signal.throwIfAborted()
    const cause = live.walker?.lastEnterFailure?.()
    if (cause === 'collision-load-timeout') throw Error('附近街区或建筑加载超时，请检查网络后重试')
    // 审查结论（IDOK-794）：这里不做 findUnstuck() 兜底 —— 它要求 walker.active，而候选点全失败时
    // 基本都还没 active，调用恒返回 null，只是把 throw 往后拖；真正的第 4 候选点另行设计。
    breadcrumb('soloSpawnExhausted', {
      candidates: landingFailures.map(f => f.spot),
      reasons: landingFailures.map(f => f.reason).join(','),
      cause: cause ?? '',
    })
    throw Error('安全落点的街区不可用，请刷新重试')
  }
  function takeFlight() {
    if (getPlayMode() === 'solo' || heli.active || cityBus.active || taxiRide.active || carpool.active)
      return {ok: false, code: 'FLIGHT_DISABLED_IN_SOLO'} as const
    ctx.exitIndoorForSurface()
    live.walker?.leave()
    ctx.showMode()
    return {ok: true} as const
  }
  async function toggle(initial = false) {
    if (getPlayMode() === 'solo' || cityBus.active || taxiRide.active || carpool.active) return
    if (live.switching) return
    const start = performance.now()
    if (live.walker?.active) {
      ctx.exitIndoorForSurface()
      live.walker.leave()
      operation('switch', start)
      return
    }
    try {
      const name = params.get('spawn'),
        preset = initial && name && Object.hasOwn(presets, name) ? presets[name] : null
      const original = camera.clone()
      if (preset) setPreset(original, name, manifest.bbox)
      const gate = walkConfig.gate,
        point =
          preset?.walk ??
          (initial && !preset ? gate : {x: original.position.x, z: original.position.z, yaw: original.rotation.y})
      if (!(await walkTo(point.x, point.z, point.yaw, initial ? (name ?? 'default') : 'flight')) && initial) {
        await walkTo(gate.x, gate.z, gate.yaw, 'fallback')
      }
    } finally {
      operation('switch', start)
    }
  }
  return {loadWalker, walkTo, landSolo, takeFlight, toggle}
}
