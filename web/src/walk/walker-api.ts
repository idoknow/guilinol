// biome-ignore-all lint/style/noNonNullAssertion: moved verbatim from walk/index.ts (IDOK-1128)
// The Walker object returned by walk(): entry points for other systems, verify hooks and the debug probe (moved from walk/index.ts, IDOK-1128).
import {walkConfig as cfg, type EbikeHeadlightMode, type EbikeTurnSignal, type CarDriveMode} from './config'
import {tunnelFloor, underpassFloor, openWellAt} from '../tunnels'
import {getAvatarJoint, clearAvatarPose} from './avatar-rig'
import * as THREE from 'three'
import {knockdown, type BikeSlipKnockdownOptions, type triggerKnockdown, isDown as isKnockdownDown} from './knockdown'
import {openWater} from '../fishing/surface'
import type {CameraPass, PassengerSource} from './walker-types'
import {withOwner} from '../state-owner'
import {passengerArms} from '../helicopter/arms'
import {selectSlot} from '../ui/hotbar'
import {avatar} from '../look/avatar'
import {seatPose} from '../carpool/seats'
import type {EbikeCrashReason, EbikeVehicleType} from './ebike-fx'
import {resolveTwoWheelTransition, type TwoWheelHeadlightMode, nextHeadlightMode} from './ebike-state-coupling'
import type {EbikeModPreset} from './vehicle-model'
import type {CarGearboxResult, CarGearSelector, CarGearboxAssist} from './car-gearbox'
import {env} from '../look/time'
import type {ShopCloseReason} from '../ui/shop-overlay'
import type {EquippedOutfit, PersonalEbikeModelId} from '../game/state'
import type {ObstacleVolumeSpec, ObstacleBox} from './obstacle-volumes'
import type {DrinksInteractCandidate} from '../drinks'
import type {MldInteractCandidate} from '../merryland/types.ts'
import type {TrafficDutyController} from '../traffic-duty'
import {dutyEmoteByKey} from '../emote/emotes'
import {shouldPersistSpot} from '../safe-spot'
import {CAR_SCALE} from '../drive/scale'
import {closeAssetsView, isAssetsViewOpen, openAssetsView, renderAssetsView} from './shop-hooks'
import type {WalkCtx} from './walker-ctx'
import type {HoldSource} from './hold-locks'

export function probe(ctx: WalkCtx) {
  const pos = ctx.sim.body.translation(),
    foot = pos.y - cfg.height / 2,
    peak = ctx.sim.surface(pos.x, pos.z, 'peak')
  const tile = ctx.sim.tileAt(pos.x, pos.z),
    mesh = tile && ctx.stream.loaded.get(tile)?.groundMesh
  ctx.terrainRay.ray.origin.set(pos.x, 4000, pos.z)
  mesh?.updateWorldMatrix(true, false)
  const inBore =
    tunnelFloor(ctx.manifest.tunnels, pos.x, pos.z, foot) !== undefined ||
    underpassFloor(ctx.manifest.groundCutouts, ctx.manifest.shizijieUnderpass, pos.x, pos.z, foot) !== undefined
  const floorMesh = inBore && tile ? ctx.stream.loaded.get(tile)?.tunnel?.floor : undefined
  floorMesh?.updateWorldMatrix(true, false)
  const fringe = tile && ctx.stream.loaded.get(tile)?.tunnel?.fringe
  fringe?.updateWorldMatrix(true, false)
  const surfaces = floorMesh ? [floorMesh] : [...(mesh ? [mesh] : []), ...(fringe ? [fringe] : [])]
  const renderY = ctx.terrainRay.intersectObjects(surfaces, false)[0]?.point.y
  const figX = ctx.figure.position.x,
    figZ = ctx.figure.position.z
  const surf = ctx.sim.groundSurface(figX, figZ, foot),
    soleY = ctx.figure.position.y + ctx.liveSoleLocalY()
  const surfaceY = surf ? ctx.visualFloorAt(figX, figZ, surf.y) : undefined,
    footSink = surfaceY !== undefined ? surfaceY - soleY : 0
  return {
    ...(ctx.verify ? {smoke: ctx.cigarette.view()} : {}),
    x: pos.x,
    z: pos.z,
    foot,
    renderY,
    renderClearance: foot - (renderY ?? Infinity),
    clearance: foot - (ctx.sim.surface(pos.x, pos.z, 'ground')?.y ?? Infinity),
    soleY,
    surfaceY,
    surfaceKind: surf?.kind,
    footSink,
    inHouse: ctx.sim.insideHouse(pos.x, pos.z, foot, foot + cfg.height) || ctx.sim.overlaps('building'),
    inPeak: (!inBore && !!peak && peak.y > foot + 0.3) || ctx.sim.overlaps('peak'),
    deck: ctx.sim.surface(pos.x, pos.z, 'deck')?.y,
    wet: ctx.sim.wet(pos.x, pos.z),
    blockedWater: ctx.blockedWater,
    resets: ctx.resets,
    /** 上下车动画（含关门、跨上跨下）还在播：验收脚本等它播完再测（IDOK-1227）。 */
    mountBusy:
      ctx.driverPose.busy ||
      ctx.dismountLock.busy ||
      ctx.twoWheelDismount.active ||
      (!!ctx.rides?.bike && !ctx.ridePose.mounted),
    steps: ctx.steps,
    physicsMs: ctx.physicsMs,
    elapsed: ctx.elapsed,
    hits: ctx.lastHits,
    contactSources: ctx.verify
      ? Array.from({length: ctx.sim.controller.numComputedCollisions()}, (_, index) => {
          const contact = ctx.sim.controller.computedCollision(index),
            handle = contact?.collider?.handle
          return handle === undefined
            ? null
            : {
                source: ctx.sim.sources.get(handle) ?? ctx.sim.kinds.get(handle),
                point: contact!.witness1,
                normal: contact!.normal1,
              }
        })
      : [],
    planarSpeed: Math.hypot(ctx.vx, ctx.vz),
    stamina: ctx.stamina.getSnapshot(),
    grounded: ctx.grounded,
    verticalVelocity: ctx.velocity,
    crouching: ctx.crouching,
    animClip: ctx.activeClipName,
    locomotion: ctx.locomotion.probe(),
    facing: ctx.facing,
    figPos: ctx.figure.position.toArray(),
    figYaw: ctx.figure.rotation.y,
    bikePitch: ctx.rides?.bikePitch ?? 0,
    bikeY: ctx.rides?.bikeY ?? 0,
    carPitch: ctx.rides?.carPitch ?? 0,
    carY: ctx.rides?.carY ?? 0,
    pedalPhase: ctx.rides?.rideKind === 'bicycle' ? ctx.bicyclePedalPhase : ctx.ridePose.pedalPhase,
    thighL: getAvatarJoint(ctx.figure, 'ThighL')?.rotation.x ?? 0,
    thighR: getAvatarJoint(ctx.figure, 'ThighR')?.rotation.x ?? 0,
    figPitch: ctx.figure.rotation.x,
    figRoll: ctx.figure.rotation.z,
    ebike: ctx.ebikeState,
    ebikeAudio: ctx.ebikeAudio.probe(),
    carAudio: ctx.carAudio.probe(),
    ebikeRig: ctx.ebikeRig.root.visible
      ? {
          wheelie: ctx.ebikeRig.wheeliePivot.rotation.x,
          longPitch: ctx.ebikeState?.longPitch ?? 0,
          lean: ctx.ebikeRig.leanPivot.rotation.z,
          crashRoll: ctx.ebikeRig.crashPivot.rotation.z,
          steer: ctx.ebikeRig.frontAssembly.rotation.y,
          frontWheelSpin: ctx.ebikeRig.frontWheel.rotation.x,
          rearWheelSpin: ctx.ebikeRig.rearWheel.rotation.x,
          kickstandAngle: ctx.ebikeRig.kickstandAngle,
          headlight: ctx.ebikeRig.beamProbe().mode,
          headlightIntensity: ctx.ebikeRig.beamProbe().intensity,
          beamActive: ctx.ebikeRig.beamProbe().beamActive,
          beamDrawCalls: ctx.ebikeRig.beamProbe().drawCalls,
          leftSignalLit: ctx.ebikeRig.signalProbe().leftSignalLit,
          rightSignalLit: ctx.ebikeRig.signalProbe().rightSignalLit,
          brakeLight: ctx.ebikeRig.signalProbe().brakeLight,
          signalDrawCalls: ctx.ebikeRig.signalProbe().signalDrawCalls,
          drawCallStats: ctx.ebikeRig.drawCallStats(),
          modDrawCallDelta: ctx.ebikeRig.drawCallStats().modDrawCallDelta,
          visibleModMeshes: ctx.ebikeRig.drawCallStats().visibleModMeshes,
          seatWorld: ctx.ebikeRig.seatAnchor.getWorldPosition(new THREE.Vector3()).toArray(),
        }
      : null,
    bicycleRig: ctx.bicycleRig.root.visible
      ? {
          wheelie: ctx.bicycleRig.wheeliePivot.rotation.x,
          lean: ctx.bicycleRig.leanPivot.rotation.z,
          crashRoll: ctx.bicycleRig.crashPivot.rotation.z,
          steer: ctx.bicycleRig.frontAssembly.rotation.y,
          frontWheelSpin: ctx.bicycleRig.frontWheel.rotation.x,
          rearWheelSpin: ctx.bicycleRig.rearWheel.rotation.x,
          seatWorld: ctx.bicycleRig.seatAnchor.getWorldPosition(new THREE.Vector3()).toArray(),
        }
      : null,
    carRig: ctx.carRig.root.visible ? ctx.carRig.probe() : null,
    carTelemetry: ctx.rides?.carTelemetry ?? null,
    carGearbox: ctx.rides?.car
      ? ctx.carGearbox.snapshot(ctx.rides.carTelemetry?.gear ?? 1, ctx.rides.speed, ctx.lastCarBraking)
      : null,
    carRollaway: ctx.carRollaway
      ? {
          active: ctx.carRollaway.sim.active,
          distance: +ctx.carRollaway.sim.distance.toFixed(3),
          plan: ctx.carRollaway.sim.plan,
          stopReason: ctx.carRollaway.sim.stopReason,
        }
      : null,
    kickstand: {
      down: false,
      strict: false,
      tipping: false,
      downedCount: ctx.downedBikes.size,
    },
    boatLight: ctx.rides?.boatLightProbe() ?? null,
    twoWheelFlow:
      (ctx.crashSession && knockdown.phase === 'rising') || ctx.standUpSession
        ? 'standing_up'
        : ctx.crashSession
          ? 'crashed'
          : ctx.pickupSession
            ? 'picking_up'
            : ctx.rides?.bike
              ? 'riding'
              : 'foot',
    downedCount: ctx.downedBikes.size,
    downedBikes: Array.from(ctx.downedBikes).map(r => ({
      kind: r.kind,
      x: r.x,
      z: r.z,
      roll: r.roll,
      dist: Math.hypot(r.x - pos.x, r.z - pos.z),
    })),
    camDist: ctx.rig.distance,
    camClipped: ctx.rig.clipped,
    camBlocked: ctx.rig.blocked,
    camCeiling: ctx.rig.ceilingClearance,
    camInHouse: ctx.sim.insideHouse(ctx.camera.position.x, ctx.camera.position.z, ctx.camera.position.y),
    outfit: ctx.outfitController.getSnapshot(),
    swim: ctx.swim?.getProbe() ?? null,
    boat: ctx.rides?.boatProbe() ?? null,
  }
}

export function photoSupport(ctx: WalkCtx, x: number, z: number, bridgeRadius?: number) {
  const tile = ctx.sim.tileAt(x, z),
    data = tile && ctx.stream.loaded.get(tile)
  if (!tile || !data) throw Error(`Missing detail at ${x},${z}`)
  ctx.sim.sync(x, z)
  const water = data.water[Math.round((z - tile.z) / 4) * 65 + Math.round((x - tile.x) / 4)]
  const waterY = water === -32768 ? -Infinity : water / 10
  function deckAt(east: number, south: number) {
    const deck = ctx.sim.surface(east, south, 'deck')
    if (deck) return deck
    // Guanyi's pedestrian promenade is a landmark tread over a dry bank tile.
    if (bridgeRadius !== undefined || Number.isFinite(waterY)) {
      const tread = ctx.sim.surface(east, south, 'landmark')
      if (tread && tread.slope <= cfg.slope && tread.y > waterY) return tread
    }
    return null
  }
  const deck = deckAt(x, z)
  if (deck) return {kind: 'deck', y: Math.max(deck.y, waterY), sampleDistance: 0}
  // Known on-bridge photo, but the recorded point lies beside the narrow span.
  // Borrow only elevation inside the EXIF uncertainty circle. Keep the original X/Z.
  if (bridgeRadius !== undefined && bridgeRadius > 0 && Number.isFinite(waterY)) {
    let nearest: null | {kind: string; y: number; sampleDistance: number} = null
    const steps = Math.ceil(bridgeRadius / 0.5)
    for (let i = -steps; i <= steps; i++)
      for (let j = -steps; j <= steps; j++) {
        const d = Math.hypot(i, j) * 0.5
        if (!d || d > bridgeRadius || (nearest && d >= nearest.sampleDistance)) continue
        const hit = deckAt(x + i * 0.5, z + j * 0.5)
        if (hit) nearest = {kind: 'deck', y: Math.max(hit.y, waterY), sampleDistance: d}
      }
    if (nearest) return nearest
  }
  for (const kind of ['sidewalk', 'road', 'ground'] as const) {
    const hit = ctx.sim.surface(x, z, kind)
    if (hit) return {kind, y: Math.max(hit.y, waterY), sampleDistance: 0}
  }
  throw Error(`Missing support at ${x},${z}`)
}

// IDOK-234 复位：从人物当前位置（from 仅供验收脚本模拟落水点）找最近的平地（不含原地），交给 main.walkTo 走传送流程。
export function findUnstuck(ctx: WalkCtx, from?: {x: number; z: number}) {
  if (!ctx.active) return null
  const p = from ?? ctx.rides?.boat?.position ?? ctx.sim.body.translation()
  ctx.sim.sync(p.x, p.z)
  const spot = ctx.sim.findFlatGround(p.x, p.z)
  if (ctx.verify)
    ctx.spawns.push({
      reason: 'unstuck-probe',
      from: [p.x, p.z],
      to: spot ? [spot.x, spot.z] : null,
      distance: spot ? Math.hypot(spot.x - p.x, spot.z - p.z) : null,
      rule: spot?.rule ?? 'none',
    })
  return spot && {x: spot.x, z: spot.z, distance: Math.hypot(spot.x - p.x, spot.z - p.z), rule: spot.rule}
}

export function createWalkerApi(ctx: WalkCtx) {
  return {
    // Traffic, drones and the water mirror call these from the same frame, outside tick().
    supportAt: (x: number, z: number, refY: number) =>
      ctx.sim.guardTrap('walk:supportAt', () => ctx.supportAt(x, z, refY), null),
    carSupportAt: (x: number, z: number, refY: number) =>
      ctx.sim.guardTrap('walk:carSupportAt', () => ctx.carSupportAt(x, z, refY), null),
    trafficSupportAt: (x: number, z: number, refY: number) =>
      ctx.sim.guardTrap('walk:trafficSupportAt', () => ctx.trafficSupportAt(x, z, refY), null),
    busSupportAt: (x: number, z: number, refY: number) =>
      ctx.sim.guardTrap('walk:busSupportAt', () => ctx.busSupportAt(x, z, refY), null),
    // Ambient footsteps read the ground kind under the walker.
    takeFootContact: () => ctx.locomotion.takeFootContact(),
    supportKindAt: (x: number, z: number, refY: number) =>
      ctx.guarded('walk:supportKindAt', () => ctx.sim.groundSurface(x, z, refY)?.kind, undefined),
    emote: ctx.emote,
    blockedAt: (x: number, y: number, z: number) =>
      ctx.sim.guardTrap('walk:blockedAt', () => ctx.sim.isBlockedAt(x, y, z), false),
    ...(ctx.verify
      ? {
          collisionStats: ctx.sim.getDiagStats,
          // 导出工具用：流式加载是否收敛（tile + 地标）。没有它，导出脚本只能靠“三角形数不变”
          // 猜稳定，SwiftShader 下地标要 ~90 秒才加载完，猜早了就永远 pending。
          collisionPending: () => ctx.sim.pendingCounts(),
          // 离线导出权威碰撞包（阶段3 的 256m tile 包由 build 脚本调用；游戏内也可手动导出）。
          exportAuthorityCollision: (options?: {requireDetailed?: boolean}) => ctx.sim.exportCollisionPack(options),
          // IDOK-865 回归专用：只允许把当前身体垂直下压最多 4 m，构造浅层埋地等效状态；不暴露 sim / 传送。
          qaPushDown(dy: number) {
            if (!Number.isFinite(dy) || ctx.sim.locked || ctx.net) return
            const drop = Math.min(4, Math.max(0, dy))
            const p = ctx.sim.body.translation(),
              dest = {x: p.x, y: p.y - drop, z: p.z}
            ctx.sim.body.setTranslation(dest, true)
            ctx.sim.body.setNextKinematicTranslation(dest)
            ctx.sim.safeStep('qa:push-down')
          },
        }
      : {}),
    // IDOK-528: water surface under a point, so drones can ditch in a river/lake.
    waterAt: (x: number, z: number) =>
      openWater(
        x,
        z,
        (west, north) => {
          const tile = ctx.sim.tileAt(west, north),
            data = tile && ctx.stream.loaded.get(tile)
          if (!tile || !data?.batch.pond) return
          const heights = data.groundMesh.geometry.getAttribute('position')
          return {
            corner: ((north - tile.z) / 4) * 65 + (west - tile.x) / 4,
            water: data.water,
            bed: data.underlay,
            ground: index => heights.getY(index),
          }
        },
        (...args: Parameters<WalkCtx['sim']['coveredWater']>) =>
          ctx.guarded('walk:coveredWater', () => ctx.sim.coveredWater(...args), false),
      ),
    // IDOK-1090: Real wet-cell check aligned with physics.wet (covers nearshore transition cells and
    // under-bridge riverbeds while excluding dry bridge decks/landmarks above water).
    wetWaterAt: (x: number, z: number, refY?: number) =>
      ctx.guarded(
        'walk:wetWaterAt',
        () => {
          const tile = ctx.sim.tileAt(x, z),
            data = tile && ctx.stream.loaded.get(tile)
          if (!tile || !data) return null
          const at = Math.round((z - tile.z) / 4) * 65 + Math.round((x - tile.x) / 4)
          const rawWater = data.water[at]
          if (rawWater === -32768 || rawWater - data.terrain[at] <= 5) return null
          const waterY = rawWater / 10
          if (refY !== undefined && Number.isFinite(refY) && !ctx.sim.isWetSurfaceAt(x, z, refY)) return null
          return waterY
        },
        null,
      ),
    // IDOK-1090: Reuse walk-physics flat dry ground search (loaded tiles, non-wet, gentle slope,
    // 5 m shore margin, excludes houses/hollow landmark shells and caller-provided exclusion zones).
    findDryShore: (x: number, z: number, exclude?: (x: number, z: number) => boolean) =>
      ctx.sim.guardTrap(
        'walk:findDryShore',
        () => {
          const spot = ctx.sim.findFlatGround(x, z, {exclude, allowEnclosed: false})
          return spot ? {x: spot.x, y: spot.floor, z: spot.z} : null
        },
        null,
      ),
    frame: {
      /** `input` system: sample held movement input once per frame, before `begin` (docs/game-loop.md). */
      input: () => (ctx.active ? ctx.input.sample() : undefined),
      begin: (dt: number, alpha: number, steps: number, presentCamera?: CameraPass) =>
        ctx.sim.guardTrap(
          'walk:tick',
          () => ctx.physicsFrame.begin(ctx.tickWalk(dt, steps, alpha, presentCamera)),
          undefined,
        ),
      control: () => ctx.sim.guardTrap('walk:tick', ctx.physicsFrame.control, undefined),
      physics: () => ctx.sim.guardTrap('walk:tick', ctx.physicsFrame.physics, undefined),
      present: () => ctx.sim.guardTrap('walk:tick', ctx.physicsFrame.present, undefined),
    },
    get net() {
      return ctx.net
    },
    combat: ctx.combat,
    canRescue: () => ctx.combat.hasRescueTarget(),
    photoSupport: ctx.photoSupport,
    enter: ctx.enter,
    leave: ctx.leave,
    tick: ctx.tick,
    findUnstuck: ctx.findUnstuck,
    get destination() {
      return ctx.destination
    },
    spawns: ctx.spawns,
    probe: ctx.probe,
    boatClearance: ctx.boatClearance,
    parked(kind?: import('./ride').RideKind | 'car') {
      return ctx.rides?.parked(kind) ?? []
    },
    get freeMoorings() {
      return ctx.rides?.freeMoorings() ?? []
    },
    get boatKind() {
      return ctx.rides?.freeKind ?? null
    },
    get obstacle() {
      return ctx.bikeObstacle
    },
    get vehicle() {
      return ctx.rides?.car
        ? 'car'
        : ctx.rides?.bike
          ? ctx.rides.rideKind === 'bicycle'
            ? 'bicycle'
            : 'bike'
          : ctx.rides?.boat
            ? 'boat'
            : 'foot'
    },
    get heading() {
      return ctx.rides?.heading ?? 0
    },
    get speed() {
      return ctx.rides?.speed ?? 0
    },
    get footSpeed() {
      return Math.hypot(ctx.vx, ctx.vz)
    },
    get grounded() {
      return ctx.grounded
    },
    get active() {
      return ctx.active
    },
    drive(x: number, z: number, run = true) {
      ctx.external = {x, z, run}
    },
    stamina: {
      get state() {
        return ctx.stamina.getSnapshot()
      },
      getSnapshot: () => ctx.stamina.getSnapshot(),
      recover: () =>
        withOwner('player', () => {
          const snap = ctx.stamina.reset()
          ctx.emitStamina(snap, true)
          return snap
        }),
      ...(ctx.verify
        ? {
            setValue: (sec: number, exhausted?: boolean) => {
              const snap = ctx.stamina.setValue(sec, exhausted)
              ctx.emitStamina(snap, true)
              return snap
            },
            reset: () => {
              const snap = ctx.stamina.reset()
              ctx.emitStamina(snap, true)
              return snap
            },
            setUnlimited: (on: boolean) => {
              ctx.staminaUnlimited = Boolean(on)
              if (ctx.staminaUnlimited) ctx.emitStamina(ctx.stamina.reset(), true)
            },
          }
        : {}),
    },
    swim: {
      get state() {
        return ctx.swim?.getSnapshot() ?? null
      },
      getSnapshot: () => ctx.swim?.getSnapshot() ?? null,
      getProbe: () => ctx.swim?.getProbe() ?? null,
      climbShore: () => ctx.swim?.climbShore() ?? false,
      getFxCounts: () => ctx.swim?.getFxCounts() ?? {rings: 0, drops: 0, bubbles: 0, visible: false},
      ...(ctx.verify
        ? {
            setOxygen: (sec: number, exhausted?: boolean) => ctx.swim?.setOxygen(sec, exhausted) ?? null,
            setControl: (ctrl: {ascend?: boolean; dive?: boolean; sprint?: boolean} | null) => {
              ctx.swimOverrideInput = ctrl
            },
            reset: () => {
              ctx.swim?.reset()
              ctx.wasDeepSwim = false
              ctx.swimOverrideInput = null
            },
          }
        : {}),
    },
    heli: {
      figure: ctx.figure,
      arms: passengerArms(ctx.figure),
      available: () =>
        ctx.active &&
        !ctx.isPassengerRiding() &&
        !ctx.rides?.car &&
        !ctx.rides?.bike &&
        !ctx.rides?.boat &&
        !ctx.inDeepSwim() &&
        !ctx.shopOverlay?.isOpen() &&
        !isAssetsViewOpen(ctx) &&
        !ctx.cigarette.active &&
        !ctx.crashSession &&
        !ctx.standUpSession &&
        !ctx.pickupSession &&
        !knockdown.isDown &&
        !document.body.matches('[data-fishing=on],[data-drone=rc],[data-photo=on]'),
      resetView(nextYaw = 0, nextPitch = 0.34) {
        ctx.yaw = nextYaw
        ctx.pitch = nextPitch
      },
      view: () => ({yaw: ctx.yaw, pitch: ctx.pitch, arm: ctx.arm}),
    },
    // IDOK-929：乘客座位归角色。公交、出租、直升机、拼车先 board 占座，之后只有占座方能摆姿态和下车。
    passenger: {
      get holder() {
        return ctx.passengerHolder
      },
      board(source: PassengerSource) {
        ctx.rides?.clearSharedOccupancy()
        ctx.swim?.reset()
        ctx.wasDeepSwim = false
        ctx.passengerHolder = source
        ctx.emote.stop()
        ctx.cancelSmoke()
        selectSlot('hand')
        ctx.actionButton.hidden = true
        ctx.resetMotion()
        ctx.locomotion.halt()
        ctx.stopLocomotionActions()
        ctx.yaw = 0
        ctx.pitch = 0.38
      },
      pose(
        source: PassengerSource,
        point: THREE.Vector3,
        angle: number,
        clip: string,
        dt: number,
        hidden: boolean,
        orientation?: THREE.Quaternion,
      ) {
        ctx.checkSeat(source, 'pose')
        ctx.passengerPose(point, angle, clip, dt, hidden, orientation, source !== 'helicopter')
      },
      alight(source: PassengerSource, point: THREE.Vector3) {
        ctx.checkSeat(source, 'alight')
        ctx.passengerHolder = null
        ctx.steles?.aerialView()
        ctx.figure.visible = true
        ctx.guarded(
          'heli:end',
          () => {
            ctx.sim.sync(point.x, point.z)
            if (ctx.sim.locked) return
            ctx.place(point.x, point.z, 'heli-exit')
            ctx.resetMotion()
            ctx.restoreFootLocomotion(avatar.clips.idle)
            ctx.follow(0, true)
          },
          undefined,
        )
      },
      /** 不走下车流程就离座（中止、改由拼车接手驾驶等）：只清占座，不动角色。 */
      release(source: PassengerSource) {
        if (ctx.passengerHolder === source) ctx.passengerHolder = null
      },
    },
    carpool: {
      setOccupied(ids: ReadonlySet<string>) {
        ctx.rides?.setOccupied(ids)
      },
      clampCamera(from: THREE.Vector3, to: THREE.Vector3) {
        ctx.guarded(
          'carpool:camera',
          () => {
            ctx.sim.clampCamera(from, to, cfg.camRadius)
          },
          undefined,
        )
      },
      /** 乘客坐姿：汽车里看不见人，电动车后座摆关节。 */
      sit(
        point: THREE.Vector3,
        angle: number,
        turn: THREE.Quaternion,
        kind: string,
        seat: number,
        speed: number,
        dt: number,
      ) {
        ctx.checkSeat('carpool', 'pose')
        clearAvatarPose(ctx.figure)
        ctx.passengerPose(point, angle, avatar.clips.idle, dt, kind === 'car', turn, true)
        if (kind !== 'car') {
          seatPose({joints: ctx.avatarRig.joints}, kind, seat, speed, 0)
          ctx.avatarRig.syncPose()
        }
      },
      /** 下车：先找车旁空位，找不到就站在车的位置上。 */
      exit(mode: 'bike' | 'car', x: number, y: number, z: number, heading: number) {
        if (ctx.passengerHolder === 'carpool') ctx.passengerHolder = null
        clearAvatarPose(ctx.figure)
        ctx.guarded(
          'carpool:exit',
          () => {
            ctx.sim.sync(x, z, true)
            const found = (mode === 'car'
              ? ctx.sim.findCarDismount(x, z, heading, y)
              : ctx.sim.findLocalDismount(x, z, heading, y)) ?? {
              x,
              y: y + cfg.height / 2 + 0.055,
              z,
              rule: 'carpool-origin',
            }
            ctx.place(x, z, 'carpool', true, found)
            ctx.figure.visible = true
            ctx.facing = heading + avatar.yaw
            ctx.figure.rotation.set(0, ctx.facing, 0)
            ctx.yaw = heading
            ctx.external = null
            ctx.input.clearRun()
            ctx.restoreFootLocomotion(avatar.clips.idle)
            ctx.follow(0, true)
            ctx.resetPoseSpeed()
          },
          undefined,
        )
      },
      /** 接手驾驶位（mount）或最后一人下车后把车留在本地。 */
      adopt(spot: {p: number; x: number; y: number; z: number; yaw: number}, mount: boolean) {
        if (mount && ctx.passengerHolder === 'carpool') ctx.passengerHolder = null
        if (mount)
          ctx.guarded(
            'carpool:adopt',
            () => {
              clearAvatarPose(ctx.figure)
              ctx.sim.sync(spot.x, spot.z, true)
              const dest = {x: spot.x, y: spot.y + cfg.height / 2 + 0.055, z: spot.z}
              ctx.sim.body.setTranslation(dest, true)
              ctx.sim.body.setNextKinematicTranslation(dest)
              ctx.sim.syncCachedBodyPose(dest)
              ctx.safe.set(dest.x, dest.y, dest.z)
              ctx.figure.position.set(spot.x, spot.y, spot.z)
              ctx.figure.visible = true
              ctx.figure.rotation.set(0, spot.yaw, 0)
              ctx.yaw = spot.yaw
              ctx.external = null
              ctx.restoreFootLocomotion(avatar.clips.idle)
              ctx.resetPoseSpeed()
            },
            undefined,
          )
        ctx.rides?.adoptCar(spot, mount)
        if (mount) ctx.net?.tick(0) // 立刻上报，不等下一帧：占座 12 秒没确认会被让出来
      },
      /** 自己下了车但车上还有人：本地那辆停着的车交给共乘载具显示。 */
      surrender() {
        ctx.settleCarRollaway()
        ctx.rides?.dropLastCar()
      },
    },
    ebike: {
      get state() {
        return ctx.ebikeState
      },
      triggerCrash(reason: Exclude<EbikeCrashReason, ''> = 'lowside', side: -1 | 1 = 1) {
        if (ctx.rides?.bike) ctx.triggerTwoWheelCrash(reason, side)
      },
      triggerSlip: (opts?: BikeSlipKnockdownOptions) => ctx.triggerBikeSlipKnockdownAction(opts),
      setSharedSlipRng(rng: (() => number) | null) {
        ctx.rides?.setSharedSlipRng(rng)
      },
      get sharedSlipStats() {
        return ctx.rides?.sharedSlipStats ?? null
      },
      forceSharedTurnSlip(side: -1 | 1 = 1, opts?: {bypassCompGate?: boolean}) {
        if (!ctx.rides?.bike || ctx.rides.rideKind !== 'bike' || !ctx.rides.isShared || ctx.crashSession) return false
        ctx.rides.forceSharedTurnSlip(side)
        ctx.triggerTwoWheelCrash('slip', side, {
          kind: 'ebike_slip',
          reason: 'shared_turn_slip',
          crashCause: 'shared_turn_slip',
          suppressToast: true,
          bypassCompGate: ctx.verify ? Boolean(opts?.bypassCompGate) : false,
        })
        return true
      },
      recover() {
        return ctx.crashSession ? ctx.beginStandUpFromCrash(true) : false
      },
      pickupNearest() {
        if (ctx.rides?.bike || ctx.rides?.car || ctx.rides?.boat || ctx.standUpSession || ctx.pickupSession)
          return false
        const p = ctx.sim.body.translation(),
          rec = ctx.findDownedNear(p.x, p.z, 4.5)
        if (!rec) return false
        ctx.twoWheelOp = resolveTwoWheelTransition(ctx.twoWheelOp, {type: 'pickup_start', kind: rec.kind}).state
        ctx.pickupSession = {rec, elapsed: 0, duration: 0.56, startYaw: ctx.facing}
        ctx.stopLocomotionActions()
        if (ctx.traveller) ctx.traveller.rotation.set(0, 0, 0)
        return true
      },
      setMod(preset: EbikeModPreset) {
        ctx.ebikeFx.setModPreset(preset)
        if (preset !== 'stock') ctx.debugRidePresets.add(preset)
        ctx.ebikeRig.applyMods(
          ctx.ebikeFx.modPreset,
          (ctx.mountedStaticBike?.userData.paint as number | undefined) ?? 0,
        )
        if (ctx.mountedStaticBike) ctx.mountedStaticBike.userData.modPreset = ctx.ebikeFx.modPreset
      },
      setVehicleType(type: EbikeVehicleType) {
        ctx.rides?.setEbikeVehicleType(type)
        ctx.ebikeFx.setVehicleType(type)
        if (!ctx.isPersonalRide()) ctx.rides?.setEbikeUpgrades(null)
        const paint = (ctx.mountedStaticBike?.userData.paint as number | undefined) ?? 0
        ctx.ebikeRig.setVehicleType(type, paint)
        ctx.ebikeRig.applyMods(ctx.ebikeFx.customMods ?? ctx.ebikeFx.modPreset, paint)
        if (ctx.mountedStaticBike) ctx.mountedStaticBike.userData.modPreset = ctx.ebikeFx.modPreset
      },
      setBattery(pct: number) {
        const clamped = ctx.rides?.rideKind === 'bike' ? ctx.rides.setEbikeBattery(pct) : pct
        ctx.ebikeFx.setBattery(clamped)
        if (ctx.mountedStaticBike) ctx.mountedStaticBike.userData.battery = clamped
      },
      setGear(gear: number) {
        return ctx.rides?.setEbikeGear(gear) ?? 2
      },
      shiftGear(delta: number) {
        return ctx.rides?.shiftEbikeGear(delta) ?? 2
      },
      setAutoCrash(on: boolean | undefined) {
        ctx.autoCrashOverride = on
        ctx.rides?.setAutoCrash(on)
      },
      togglePark(silent = false) {
        if (ctx.crashSession) return false
        return ctx.rides?.toggleEbikePark(silent) ?? false
      },
      setPark(on: boolean, silent = false) {
        if (ctx.crashSession) return false
        return ctx.rides?.setEbikePark(on, silent) ?? false
      },
      toggleKickstand(silent = false) {
        if (ctx.crashSession) return false
        return ctx.rides?.toggleEbikeKickstand(silent) ?? false
      },
      setKickstand(on: boolean, silent = false) {
        if (ctx.crashSession) return false
        return ctx.rides?.setEbikeKickstand(on, silent) ?? false
      },
      setKickstandStrict(_on: boolean) {},
      tipOverStatus() {
        return {
          strict: false,
          tipping: false,
          phase: null,
          roll: null,
          downedCount: ctx.downedBikes.size,
        }
      },
      cycleLight() {
        if (ctx.crashSession) return 'off' as EbikeHeadlightMode
        return ctx.rides?.cycleEbikeHeadlight() ?? 'off'
      },
      cycleHeadlight() {
        if (ctx.crashSession) return 'off' as EbikeHeadlightMode
        return ctx.rides?.cycleEbikeHeadlight() ?? 'off'
      },
      setHeadlight(mode: TwoWheelHeadlightMode) {
        if (ctx.crashSession) return 'off' as EbikeHeadlightMode
        return ctx.rides?.setEbikeHeadlight(mode, true) ?? 'off'
      },
      setTurnSignal(dir: EbikeTurnSignal) {
        return ctx.rides?.setEbikeTurnSignal(dir) ?? 'off'
      },
      toggleTurnSignal(dir: Exclude<EbikeTurnSignal, 'off'>) {
        return ctx.rides?.toggleEbikeTurnSignal(dir) ?? 'off'
      },
      setHazard(on: boolean) {
        return ctx.rides?.setEbikeHazard(on) ?? false
      },
      toggleHazard() {
        return ctx.rides?.toggleEbikeHazard() ?? false
      },
      setHorn(pressed: boolean) {
        return ctx.rides?.setEbikeHorn(pressed) ?? false
      },
      pulseHorn() {
        return ctx.rides?.pulseEbikeHorn() ?? 0
      },
      setCruise(on: boolean, silent = false) {
        return ctx.rides?.setEbikeCruise(on, silent) ?? false
      },
      toggleCruise(silent = false) {
        return ctx.rides?.toggleEbikeCruise(silent) ?? false
      },
      get audioStats() {
        return ctx.ebikeAudio.probe()
      },
    },
    car: {
      get telemetry() {
        return ctx.rides?.carTelemetry ?? null
      },
      get state() {
        return ctx.rides?.car
          ? ctx.carGearbox.snapshot(ctx.rides.carTelemetry?.gear ?? 1, ctx.rides.speed, ctx.lastCarBraking)
          : null
      },
      ignition(on?: boolean): CarGearboxResult {
        if (!ctx.rides?.car)
          return {ok: false, state: ctx.carGearbox.snapshot(), reason: 'not_in_car', text: '未在汽车内'}
        return ctx.handleCarGearboxResult(ctx.carGearbox.ignition(on, ctx.rides.speed))
      },
      shift(sel: CarGearSelector): CarGearboxResult {
        if (!ctx.rides?.car)
          return {ok: false, state: ctx.carGearbox.snapshot(), reason: 'not_in_car', text: '未在汽车内'}
        return ctx.handleCarGearboxResult(
          ctx.carGearbox.shift(sel, {speedMs: ctx.rides.speed, brake: ctx.lastCarBraking}),
        )
      },
      lever(dir: 'up' | 'down'): CarGearboxResult {
        if (!ctx.rides?.car)
          return {ok: false, state: ctx.carGearbox.snapshot(), reason: 'not_in_car', text: '未在汽车内'}
        return ctx.handleCarGearboxResult(
          ctx.carGearbox.lever(dir, {speedMs: ctx.rides.speed, brake: ctx.lastCarBraking}),
        )
      },
      setStrict(on: boolean) {
        ctx.carGearbox.setStrict(on)
        ctx.syncCarDomDataset()
      },
      setAssist(patch: Partial<CarGearboxAssist>) {
        ctx.carGearbox.setAssist(patch)
      },
      setHazard(on: boolean) {
        return ctx.carGearbox.setHazard(on)
      },
      rollaway() {
        return ctx.carRollaway
          ? {
              active: ctx.carRollaway.sim.active,
              distance: +ctx.carRollaway.sim.distance.toFixed(3),
              reason: ctx.carRollaway.sim.stopReason || ctx.carRollaway.sim.plan,
            }
          : null
      },
      setMode(mode: CarDriveMode) {
        return ctx.rides?.setCarMode(mode) ?? mode
      },
      shiftMode(delta: number) {
        return ctx.rides?.shiftCarMode(delta) ?? 'street'
      },
      setGtaPhysics(on: boolean | undefined) {
        ctx.carGtaOverride = on
        if (on !== undefined) ctx.rides?.setCarGtaPhysics(on)
      },
      cycleLight() {
        ctx.carHeadlight = nextHeadlightMode(ctx.carHeadlight)
        ctx.carHeadlightManual = true
        return ctx.carHeadlight
      },
      setHeadlight(mode: TwoWheelHeadlightMode) {
        ctx.carHeadlight = mode
        ctx.carHeadlightManual = true
        return ctx.carHeadlight
      },
    },
    boat: {
      get light() {
        return ctx.rides?.boatLightProbe()?.lit ?? false
      },
      toggleLight() {
        const lit = ctx.rides?.toggleBoatLight(env.night) ?? false
        ctx.boatLightCached = lit
        ctx.boatLightDirty = false
        ctx.boatLightNightPrev = env.night > 0.12
        return lit
      },
      setLight(on: boolean | null) {
        const res = ctx.rides?.setBoatLight(on) ?? null
        ctx.boatLightDirty = true
        return res
      },
      probe() {
        return ctx.rides?.boatLightProbe() ?? null
      },
    },
    get geoHeld() {
      return ctx.holds.on
    },
    releaseDrive() {
      ctx.external = null
    },
    shop: {
      open: (shopId: string, tab?: string) => ctx.shopOverlay?.openShop(shopId, tab),
      openService: (shopId: string) => ctx.shopOverlay?.openServiceBay(shopId),
      openWardrobe: () => ctx.openSafeWardrobe(),
      openGarage: () => ctx.shopOverlay?.openGarage(),
      openAssets: (opts?: {category?: 'clothing' | 'vehicle'; vehicleId?: string; celebrate?: boolean}) =>
        openAssetsView(ctx, opts),
      close: (reason?: ShopCloseReason) => {
        closeAssetsView(ctx)
        ctx.shopOverlay?.close(reason)
      },
      isOpen: () => Boolean(ctx.shopOverlay?.isOpen() || isAssetsViewOpen(ctx)),
      triggerInteract: () => ctx.interactArbiter.trigger(),
      getInteractDecision: () => ctx.interactArbiter.getLastDecision(),
      getShowroomStands: () =>
        ctx.showroomBikes.map(item => ({
          id: item.stand.id,
          modelId: item.stand.modelId,
          visible: item.mesh.visible,
          snapped: item.snapped,
          pos: item.mesh.position.toArray(),
          yaw: item.mesh.rotation.y,
          paintColor: item.mesh.userData.paintColor as number | undefined,
        })),
      ringsVisible: () => ctx.shopHintGroup.visible && ctx.shopRings.some(item => item.ring.visible),
      showcaseVisible: () => ctx.shopEbikeShowcaseRig.root.visible,
      fittingStage: () =>
        ctx.fittingStage?.getProbe() ?? {
          active: false,
          mode: null,
          tab: 'presets',
          subjectYaw: 0,
          pitch: 0,
          zoomScale: 1,
          focusY: 0.86,
          dist: 4.2,
          cameraPos: [0, 0, 0],
          inFittingScene: false,
          peerCount: 0,
        },
    },
    renderFittingStage: (targetRenderer: THREE.WebGLRenderer) =>
      Boolean(renderAssetsView(ctx, targetRenderer) || ctx.fittingStage?.render(targetRenderer)),
    outfit: {
      getSnapshot: () => ctx.outfitController.getSnapshot(),
      setPreview: (equipped: EquippedOutfit | null) => ctx.outfitController.setPreview(equipped),
      setRidingEbike: (riding: boolean) => ctx.outfitController.setRidingEbike(riding),
    },
    garage: {
      summon: (vehicleId?: string) => ctx.summonPersonalWithToast(vehicleId),
      spawnAtBay: (shopId: string, vehicleId: string) => ctx.rides?.spawnPersonalBikeAtBay(shopId, vehicleId) ?? false,
      refreshVisual: (vehicleId: string) => ctx.rides?.refreshPersonalBikeVisual(vehicleId) ?? false,
      startTestRide: (shopId: string, modelId: PersonalEbikeModelId) =>
        ctx.rides?.startTestRide(shopId, modelId) ?? {ok: false, code: 'INVALID_SHOP'},
      endTestRide: (
        reason: 'timeout' | 'out_of_bounds' | 'user' | 'dismount_far' | 'mode_switch' | 'purchase' = 'user',
      ) => {
        ctx.finishActiveTestRide(reason)
      },
    },
    syncObstacleVolume: (spec: ObstacleVolumeSpec) =>
      ctx.guarded('walk:obstacle', () => ctx.sim.syncObstacleVolume(spec), undefined),
    setObstacleBoxes: (
      id: string,
      boxes: readonly ObstacleBox[],
      origin: readonly [number, number, number] = [0, 0, 0],
      rotationY = 0,
    ) => ctx.guarded('walk:obstacle', () => ctx.sim.syncObstacleVolume({id, origin, rotationY, boxes}), undefined),
    removeObstacleVolume: (id: string) =>
      ctx.guarded('walk:obstacle', () => ctx.sim.removeObstacleVolume(id), undefined),
    getObstacleVolumeIds: () => ctx.sim.getObstacleVolumeIds(),
    get figure() {
      return ctx.figure
    },
    setDrinksBridge(bridge: {getCandidate(): DrinksInteractCandidate | null; interact(): boolean} | null) {
      ctx.drinksBridge = bridge
    },
    setMerrylandBridge(bridge: {getCandidate(): MldInteractCandidate | null; interact(): boolean} | null) {
      ctx.merrylandBridge = bridge
    },
    setTrafficDuty(ctrl: TrafficDutyController | null) {
      ctx.trafficDutyRef = ctrl
    },
    setTrafficVolunteerMode(on: boolean) {
      document.body.dataset.tdDutyActive = on ? '1' : '0'
      if (on) {
        document.body.dataset.duty = 'active'
        ctx.combat.stop()
        ctx.cancelSmokeForDuty(true)
      } else {
        delete document.body.dataset.duty
      }
      if (ctx.trafficVolunteerActive === on) return
      ctx.trafficVolunteerActive = on
      ctx.syncWalkOutfit()
    },
    setDutyGear(gear: {hasWhistle: boolean; hasFlag: boolean}) {
      ctx.dutyGearState = {hasWhistle: Boolean(gear.hasWhistle), hasFlag: Boolean(gear.hasFlag)}
      const hasAny = ctx.dutyGearState.hasWhistle || ctx.dutyGearState.hasFlag
      if (!ctx.dutyGearState.hasFlag) {
        ctx.dutyFlagHoldMode = null
        ctx.dutyFlagHoldTimer = 0
      }
      ctx.dutyProps.setWhistleVisible(ctx.dutyGearState.hasWhistle)
      ctx.dutyProps.setWhistleAlwaysAtMouth(ctx.dutyGearState.hasWhistle)
      ctx.dutyProps.setFlagVisible(ctx.dutyGearState.hasFlag)
      ctx.dutyProps.setFlagMode(ctx.dutyGearState.hasFlag ? 'idle' : 'stowed')
      ctx.dutyProps.setPrinterVisible(hasAny)
      ctx.dutyProps.setPrinterMode(hasAny ? 'holstered' : 'hidden')
      if (!hasAny) ctx.dutyProps.clearHandSlip()
      ctx.dutyProps.update(0)
    },
    setWhistleAlwaysAtMouth(alwaysAtMouth: boolean) {
      ctx.dutyProps.setWhistleAlwaysAtMouth(alwaysAtMouth)
      ctx.dutyProps.update(0)
    },
    playDutyGesture(kind: 'whistle' | 'flag_stop' | 'flag_go') {
      const key = kind === 'whistle' ? 'duty_whistle' : kind === 'flag_stop' ? 'duty_flag_stop' : 'duty_flag_pass'
      const def = dutyEmoteByKey(key)
      if (def && ctx.canEmote()) ctx.emote.play(def.id)
      if (kind === 'whistle') {
        ctx.dutyProps.setWhistleAlwaysAtMouth(true)
        ctx.dutyProps.triggerWhistlePulse()
        ctx.dutyProps.setWhistleBlowing(true)
      } else {
        const mode = kind === 'flag_stop' ? 'stop' : 'pass'
        ctx.dutyFlagHoldMode = mode
        ctx.dutyFlagHoldTimer = 1.5
        ctx.dutyProps.setWhistleBlowing(false)
        if (!ctx.dutyProps.isFlagSuppressedByTicket()) ctx.dutyProps.setFlagMode(mode)
      }
      ctx.dutyProps.update(0)
    },
    clampPosition(pos: {x: number; y: number; z: number}) {
      ctx.guarded(
        'walk:clampPosition',
        () => {
          if (!ctx.active || ctx.rides?.boat) return
          const cur = ctx.sim.body.translation()
          const target = {x: pos.x, y: Number.isFinite(pos.y) ? pos.y + cfg.height / 2 : cur.y, z: pos.z}
          const footY = target.y - cfg.height / 2
          const jumped = Math.hypot(target.x - cur.x, target.z - cur.z) > 0.5 || Math.abs(target.y - cur.y) > 0.5
          ctx.sim.sync(target.x, target.z)
          // sync() may itself lock the World (its own safeStep returns false instead of throwing).
          if (ctx.sim.locked) return
          ctx.sim.body.setTranslation(target, true)
          ctx.sim.body.setNextKinematicTranslation(target)
          if (!ctx.sim.safeStep('clampPosition') && ctx.sim.locked) return
          ctx.swim?.reset()
          ctx.wasDeepSwim = false
          ctx.safe.set(target.x, target.y, target.z)
          ctx.figure.position.set(target.x, footY, target.z)
          ctx.vx = ctx.vz = ctx.velocity = 0
          ctx.coyoteTimer = 0
          ctx.jumpTimer = 0
          ctx.jumpStage = 'none'
          if (ctx.rides?.car || ctx.rides?.bike) {
            ctx.rides.stop()
            ctx.rides.park(ctx.figure.position)
          }
          if (jumped) ctx.resetPoseSpeed()
        },
        undefined,
      )
    },
    dutyPropsHandle: ctx.dutyProps,
    getDutyPropsHandle: () => ctx.dutyProps,
    dutyProps: {getProbe: () => ctx.dutyProps.getProbe()},
    ticketHandover: ctx.ticketHandover,
    knockdown: {
      // 同步入口只给验收脚本和调试面板；游戏内其他系统用 playerCommands.knockdown 排队。
      trigger: (
        kind: Parameters<typeof triggerKnockdown>[0],
        dir: Parameters<typeof triggerKnockdown>[1],
        severity?: number,
        opts?: Parameters<typeof triggerKnockdown>[3],
      ) => withOwner('player', () => ctx.triggerKnockdownCommand(kind, dir, severity, opts)),
      triggerSlip: (opts?: BikeSlipKnockdownOptions) => ctx.triggerBikeSlipKnockdownAction(opts),
      isDown: isKnockdownDown,
      getSnapshot: () => knockdown.getSnapshot(),
      mash: () => knockdown.recordRecoverMash(),
      forceRise: (instant?: boolean) => knockdown.forceRise(instant),
    },
    // IDOK-226：拍照模式的「动作」键借用同一只表情轮盘。
    emotes: ctx.wheel,
    triggerBikeSlipKnockdown: ctx.triggerBikeSlipKnockdownAction,
    get yaw() {
      return ctx.yaw
    },
    get pitch() {
      return ctx.pitch
    },
    /** Continue walking from an exact pose (seamless scene swap): no spawn search, no stream wait, no camera snap-back. */
    resumeAt(x: number, footY: number, z: number, heading: number, tilt = cfg.pitch) {
      return ctx.guarded(
        'walk:resumeAt',
        () => {
          if (!ctx.active) return false
          ctx.sim.sync(x, z)
          if (ctx.sim.locked) return false
          // The caller's foot is the walk line; settle the capsule down onto it from just above, or on a ramp it starts
          // embedded (~0.1 m) and pops out mid-stairs a few seconds later.
          const lift = 0.3,
            at = {x, y: footY + cfg.height / 2 + lift, z}
          ctx.sim.body.setTranslation(at, true)
          ctx.sim.body.setNextKinematicTranslation(at)
          // A step that locks the World returns false instead of throwing: stop before touching Rapier again.
          if (!ctx.sim.safeStep('settle:lift') && ctx.sim.locked) return false
          ctx.sim.controller.computeColliderMovement(ctx.sim.capsule, {x: 0, y: -lift - 0.05, z: 0})
          at.y += ctx.sim.controller.computedMovement().y
          ctx.sim.body.setTranslation(at, true)
          ctx.sim.body.setNextKinematicTranslation(at)
          if (!ctx.sim.safeStep('settle:land') && ctx.sim.locked) return false
          ctx.swim?.reset()
          ctx.wasDeepSwim = false
          ctx.safe.set(at.x, at.y, at.z)
          ctx.resetMotion()
          ctx.holds.set('indoor', false)
          ctx.external = null
          ctx.yaw = heading
          ctx.pitch = tilt
          ctx.facing = ctx.yaw + avatar.yaw
          ctx.figure.rotation.y = ctx.facing
          ctx.firstPersonHidden = false
          ctx.figure.visible = true
          ctx.restoreFootLocomotion(avatar.clips.idle)
          ctx.follow(0, true)
          return true
        },
        false,
      )
    },
    /** 0 = normal camera, 1 = first person; null hands the camera back to the view-mode setting. */
    setViewBlend(value: number | null) {
      ctx.viewBlend = value === null ? null : THREE.MathUtils.clamp(value, 0, 1)
    },
    hold(on: boolean, source: HoldSource) {
      ctx.holds.set(source, on)
      ctx.external = null
      if (on) {
        ctx.rides?.stop()
        ctx.vx = ctx.vz = 0
      }
    },
    face(heading: number, tilt = cfg.pitch) {
      ctx.yaw = heading
      ctx.pitch = tilt
      if (ctx.active) ctx.guarded('walk:face', () => ctx.follow(0, true), undefined)
    },
    showFigure(on: boolean) {
      ctx.figure.visible = on && ctx.active
    },
    // 运载无人机挂上「我自己」：把步行角色直接吊到机腹下。RC 期间物理累加器被冻结（piloting），
    // 所以每帧 setTranslation 不会被重力拉回；follow() 会照常把 figure 同步到这个位置。
    carry(at: {x: number; y: number; z: number} | null) {
      ctx.guarded(
        'drone:carry',
        () => {
          if (at) {
            const p = {x: at.x, y: at.y + cfg.height / 2, z: at.z}
            ctx.sim.body.setTranslation(p, true)
            ctx.sim.body.setNextKinematicTranslation(p)
            if (!ctx.sim.safeStep('drone:carry') && ctx.sim.locked) return
            ctx.velocity = 0
            ctx.vx = ctx.vz = 0
            ctx.resetWalkClock()
            ctx.figure.visible = true
            ctx.figure.position.set(at.x, at.y, at.z)
          } else {
            ctx.velocity = 0
            ctx.vx = ctx.vz = 0
            ctx.resetWalkClock()
            ctx.resetMotion()
          }
        },
        undefined,
      )
    },
    // IDOK-182: 右手挂点给相机用（axis-aligned，-Z 朝前）；没有骨骼时回落到 figure 本身。
    handAnchor() {
      return ctx.avatarRig.attachmentAt?.('hand_r') ?? ctx.figure.getObjectByName('hand_r') ?? ctx.figure
    },
    waterSightBlocked: (eye: THREE.Vector3, water: THREE.Vector3) =>
      ctx.sim.locked
        ? false
        : ctx.sim.guardTrap(
            'walk:waterSight',
            () => ctx.sim.pathBlocked(eye.x, eye.z, water.x, water.z, eye.y, water.y + 0.1),
            false,
          ),
    raycastObstacle: ctx.verify
      ? (x: number, y: number | undefined, z: number, dx: number, dy: number, dz: number, maxDist = 160) => {
          ctx.sim.sync(x, z)
          const footY = ctx.sim.body.translation().y - cfg.height / 2
          const baseY = y ?? (ctx.supportAt(x, z, footY)?.y ?? footY) + 0.55
          return ctx.sim.raycastObstacle(x, baseY, z, dx, dy, dz, maxDist)
        }
      : undefined,
    pavementAt: ctx.verify ? (x: number, z: number) => Boolean(ctx.rides?.pavement(x, z)) : undefined,
    insideHouseAt: ctx.verify ? (x: number, z: number, y?: number) => ctx.sim.insideHouse(x, z, y) : undefined,
    // IDOK-188: 持机时把右手抬到胸前；aim 是相对脊柱的身体坐标偏移（米），现场微调用。
    setCameraHold(on: boolean, pose?: {aim?: {forward?: number; up?: number; side?: number}}) {
      ctx.cameraHold = on
      if (pose?.aim) ctx.holdAim = {...ctx.holdAim, ...pose.aim}
    },
    cameraHoldPose(pose?: {aim?: {forward?: number; up?: number; side?: number}}) {
      if (pose?.aim) ctx.holdAim = {...ctx.holdAim, ...pose.aim}
      ctx.figure.getObjectByName('hand_r')?.getWorldPosition(ctx.holdEffector)
      return {
        aim: {...ctx.holdAim},
        blend: ctx.camHoldBlend,
        hand: [ctx.holdEffector.x, ctx.holdEffector.y, ctx.holdEffector.z],
        target: [ctx.holdTarget.x, ctx.holdTarget.y, ctx.holdTarget.z],
      }
    },
    lastEnterFailure() {
      return ctx.lastEnterFailureCause
    },
    isSafeToPersistSpot(opts?: {requireGrounded?: boolean}) {
      return ctx.guarded(
        'walk:persistSpot',
        () => {
          if (
            !ctx.active ||
            ctx.sim.locked ||
            ctx.holds.on ||
            ctx.rides?.boat ||
            ctx.swim?.active ||
            ctx.crashSession ||
            ctx.standUpSession ||
            ctx.pickupSession ||
            knockdown.isDown ||
            ctx.combat.f.down
          )
            return false
          const p = ctx.sim.getCachedBodyPose()
          const footY = p.y - cfg.height / 2
          const terrain = ctx.sim.surface(p.x, p.z, 'ground')
          const inUnderground =
            openWellAt(p.x, p.z, footY) ||
            underpassFloor(ctx.manifest.groundCutouts, ctx.manifest.shizijieUnderpass, p.x, p.z, footY) !== undefined ||
            (terrain !== null && terrain !== undefined && footY < terrain.y - 1.6)
          const wet =
            ctx.sim.wet(p.x, p.z) &&
            !ctx.sim.surface(p.x, p.z, 'deck', footY + 0.6, 1.6) &&
            !ctx.sim.surface(p.x, p.z, 'landmark', footY + 0.6, 1.6)
          const insideHouse = ctx.sim.insideHouse(p.x, p.z, footY + 0.4) || ctx.sim.insideLandmarkShell(p.x, footY, p.z)
          const blocked = ctx.sim.overlaps('building') || ctx.sim.overlaps('peak')
          return shouldPersistSpot({
            x: p.x,
            z: p.z,
            isIndoor: false,
            grounded: opts?.requireGrounded === false ? true : ctx.grounded,
            wet,
            insideHouse,
            blocked,
            inUnderground,
          })
        },
        false,
      )
    },
    /** The vehicle being ridden, as street traffic has to get around it. */
    get roadBlocker() {
      const {x, y, z} = ctx.rides?.boat?.position ?? ctx.sim.getCachedBodyPose(),
        car = !!ctx.rides?.car
      ctx.blockerOut.x = x
      ctx.blockerOut.y = y
      ctx.blockerOut.z = z
      ctx.blockerOut.yaw = ctx.rides?.heading ?? 0
      ctx.blockerOut.halfWidth = car ? 0.86 * CAR_SCALE : 0.4
      ctx.blockerOut.halfLength = car ? 2.12 * CAR_SCALE : 0.85
      return ctx.blockerOut
    },
    /** The physics World is locked for this session (wasm trap): landings cannot succeed until the page reloads. */
    get physicsLocked() {
      return ctx.sim.locked
    },
    get position() {
      const pos = ctx.rides?.boat?.position ?? ctx.sim.getCachedBodyPose()
      return ctx.posOut.set(pos.x, pos.y, pos.z)
    },
    get footPosition() {
      const pos = ctx.rides?.boat?.position ?? ctx.sim.getCachedBodyPose()
      return ctx.footOut.set(pos.x, ctx.rides?.boat ? pos.y : pos.y - cfg.height / 2, pos.z)
    },
    /** Current horizontal velocity (m/s) for look-ahead streaming while driving/riding. */
    get velocityXZ() {
      if (ctx.rides?.car) return {x: ctx.rides.carVelX, z: ctx.rides.carVelZ}
      return {x: ctx.vx, z: ctx.vz}
    },
  }
}
