// biome-ignore-all lint/complexity/useOptionalChain: moved verbatim from walk/index.ts (IDOK-1128)
// biome-ignore-all lint/style/noNonNullAssertion: moved verbatim from walk/index.ts (IDOK-1128)
// Walker control step, vehicle parts: test-ride watchdog, free boat, mounting and driving the car and e-bike, ride contacts (moved from walk/index.ts tickWalk, IDOK-1128).
import {getQuietZoneAt} from '../game/quiet-zones'
import {atmo, env} from '../look/time'
import {shortestAngle} from './rider-anim'
import {computeWetBluestoneGrip, stepGroundedFootVelocity} from './wet-bluestone-slip'
import {walkConfig as cfg, carConfig, bikeConfig} from './config'
import {RIDER_JOINT_NAMES} from './ebike-fx'
import {resolveTwoWheelTransition, nextHeadlightMode} from './ebike-state-coupling'
import {soloServices, getPlayMode} from '../game/play-mode'
import {isSharedHeadlightSwitchLocked} from './shared-ebike-logic'
import {knockdown, evaluateObstacleTripImpact, type KnockdownSnapshot} from './knockdown'
import {stepLaunch, evaluateVehicleContact} from './vehicle-launch'
import {resolveContact, trafficCommands, knockRiders} from '../traffic/contact'
import {visitBusSolids} from '../bus/collision'
import {CAR_SCALE} from '../drive/scale'
import type {ActiveTestRideState} from '../game/state'
import type R from '@dimforge/rapier3d-compat'
import type {CameraPass} from './walker-types'
import type {VehicleRideControlInput} from '../ui/vehicle-controls'
import {ebikeBodyStyleFor, type TwoWheelStyle} from './vehicle-model'
import type {WalkCtx} from './walker-ctx'

export function watchTestRide(ctx: WalkCtx, activeTr: ActiveTestRideState | null, start: R.Vector, dt: number) {
  if (activeTr) {
    const nowMs = Date.now()
    const distFromOrigin = Math.hypot(start.x - activeTr.origin[0], start.z - activeTr.origin[1])
    const inQuiet = Boolean(getQuietZoneAt(start.x, start.z))
    const isRidingTr = ctx.rides?.bikeOwnership === 'test_ride'
    // Leaving is measured from the bike, not the shop: getting off (or 复位) down the road must not return it.
    const trBike = ctx.rides?.testRidePosition
    const distFromBike = trBike ? Math.hypot(start.x - trBike.x, start.z - trBike.z) : distFromOrigin
    const oob = distFromOrigin > activeTr.maxRadiusM || inQuiet
    if (oob) {
      if (!ctx.testRideOobSince) {
        ctx.testRideOobSince = nowMs
        if (!ctx.verify || ctx.stuntMode)
          window.dispatchEvent(
            new CustomEvent('walk:toast', {
              detail: {
                text: inQuiet ? '前方为校园安静区，5 秒后将自动结束试驾' : '超出 350m 试驾范围，请 5 秒内折返',
                ms: 2200,
              },
            }),
          )
      }
    } else {
      ctx.testRideOobSince = 0
    }
    const timedOut = nowMs >= activeTr.expiresAt
    const oobExpired = ctx.testRideOobSince > 0 && nowMs - ctx.testRideOobSince >= 5000
    if (!isRidingTr && distFromBike > 15 && ctx.rides?.bike === null) {
      ctx.finishActiveTestRide('dismount_far')
    } else if (timedOut || oobExpired) {
      const endReason: 'timeout' | 'out_of_bounds' = timedOut ? 'timeout' : 'out_of_bounds'
      if (isRidingTr && Math.abs(ctx.rides?.speed ?? 0) > 15 / 3.6 && ctx.testRideBrakeTimer < 1.5) {
        ctx.testRideBrakeTimer += Math.min(0.12, dt)
        const limit = Math.max(0, (15 / 3.6) * (1 - ctx.testRideBrakeTimer / 1.5))
        ctx.rides?.capSpeed(Math.min(0.12, dt), limit)
      } else {
        ctx.finishActiveTestRide(endReason)
      }
    }
  }
}

export function tickFreeBoat(ctx: WalkCtx, stuck: boolean, dt: number, presentCamera: CameraPass | undefined): boolean {
  if (ctx.rides?.freeBoat) {
    if (ctx.swim?.active) {
      ctx.swim.reset()
      ctx.wasDeepSwim = false
    }
    ctx.releaseDynamicBike()
    ctx.input.syncRideHud(null, 'boat')
    const read = stuck ? ctx.still : ctx.input.read(dt),
      firstFrame = !ctx.wasBoat
    if (firstFrame) {
      ctx.boatBoardFrom.copy(ctx.figure.position)
      ctx.boatBoardYaw = ctx.figure.rotation.y
      ctx.boatBoardElapsed = 0
      ctx.boatLandElapsed = ctx.BOAT_LAND_DUR
      ctx.stopLocomotionActions()
      ctx.bankLean = ctx.strideLean = 0
      if (ctx.wasCar || ctx.wasBike) ctx.applyFootController()
      ctx.wasBike = ctx.wasCar = false
      if (ctx.traveller) ctx.traveller.rotation.set(0, 0, 0)
      ctx.ridePose.reset()
      ctx.driverPose.reset(ctx.active)
      ctx.input.clearRun()
    }
    const prevHeading = ctx.rides.heading
    if (!stuck && ctx.input.vehicleControls.consumePulses().boatLightToggle) {
      const lit = ctx.rides.toggleBoatLight(env.night)
      ctx.boatLightCached = lit
      ctx.boatLightDirty = false
      ctx.boatLightNightPrev = env.night > 0.12
      window.dispatchEvent(new CustomEvent('walk:boat-light', {detail: {lit, manual: true}}))
      if (!ctx.verify || ctx.stuntMode)
        window.dispatchEvent(
          new CustomEvent('walk:toast', {detail: {text: lit ? '船灯已点亮' : '船灯已关闭', ms: 1400}}),
        )
    }
    if (!stuck) ctx.rides.steerBoat(read.forward, read.right, Math.min(0.12, dt))
    if (ctx.boatBoardElapsed < ctx.BOAT_BOARD_DUR)
      ctx.yaw += shortestAngle(ctx.yaw, ctx.rides.heading) * (1 - Math.exp(-12 * Math.min(0.12, Math.max(1 / 60, dt))))
    else ctx.yaw += ctx.rides.heading - prevHeading
    ctx.rides.poseBoat(ctx.figure, read.forward, read.right, Math.min(0.12, dt))
    const bpos = ctx.rides.freeBoat.position,
      bp = ctx.rides.boatProbe(),
      wy = bp ? bp.y : bpos.y
    ctx.boatHudBox.probe = bp
    ctx.boatHudBox.heading = ctx.rides.heading
    ctx.boatHudBox.speed = bp?.speed ?? ctx.rides.speed
    ctx.boatHudBox.freeKind = ctx.rides.freeKind
    ctx.boatHudBox.isTourBoat = false
    ctx.boatHudBox.lightOn = ctx.readBoatLightLit(firstFrame)
    ctx.input.syncBoatHud(ctx.boatHudBox)
    const boatBody = {x: bpos.x, y: wy + cfg.height / 2, z: bpos.z}
    ctx.sim.body.setTranslation(boatBody, true)
    ctx.sim.body.setNextKinematicTranslation(boatBody)
    ctx.sim.syncCachedBodyPose(boatBody)
    ctx.emitStamina(
      ctx.stamina.step(Math.min(0.12, Math.max(0, dt)), {
        onFoot: false,
        wantsRun: false,
        moving: false,
        walking: false,
      }),
    )
    ctx.wasBoat = true
    ctx.follow(dt, false, presentCamera)
    ctx.combat.hide()
    ctx.net?.tick(dt)
    return true
  }
  return false
}

export function mountCar(ctx: WalkCtx, bikeSpeed: number): number {
  if (ctx.rides?.car && !ctx.wasCar) {
    if (ctx.swim?.active) {
      ctx.swim.reset()
      ctx.wasDeepSwim = false
    }
    const resumedFromRollaway = !!(ctx.carRollaway && ctx.carRollaway.mesh === ctx.rides.car)
    if (ctx.carRollaway) {
      ctx.settleCarRollaway(resumedFromRollaway ? 'remount' : 'stop')
    }
    const cx = ctx.rides.car.position.x,
      cz = ctx.rides.car.position.z,
      cur = ctx.sim.body.translation()
    ctx.sim.sync(cx, cz, true)
    const sup = ctx.carTreadAt(cx, cz, ctx.rides.car.position.y)
    const cy = sup ? sup.y : ctx.rides.car.position.y
    ctx.driverPose.startMount({x: cur.x, y: cur.y - cfg.height / 2, z: cur.z}, ctx.figure.rotation.y, {
      x: cx,
      y: cy,
      z: cz,
      heading: ctx.rides.heading,
    })
    ctx.sim.controller.enableAutostep(carConfig.curbStep, 0.12, false)
    ctx.sim.controller.setMaxSlopeClimbAngle(carConfig.maxSlope)
    ctx.sim.controller.setMinSlopeSlideAngle(carConfig.maxSlope)
    const dest = {x: cx, y: cy + cfg.height / 2 + 0.055, z: cz}
    ctx.sim.body.setTranslation(dest, true)
    ctx.sim.body.setNextKinematicTranslation(dest)
    ctx.sim.safeStep('car:mount')
    ctx.safe.set(dest.x, dest.y, dest.z)
    ctx.resetMotion()
    ctx.input.clearRun()
    ctx.stopLocomotionActions()
    ctx.bikeObstacle = ''
    bikeSpeed = 0
    ctx.mountedStaticCar = ctx.rides.car
    ctx.mountedStaticCar.visible = false
    ctx.carRig.setPaint((ctx.mountedStaticCar.userData.paint as number | undefined) ?? 0)
    ctx.carRig.root.visible = true
    ctx.prevCarSpeed = 0
    ctx.prevCarObstacle = ''
    ctx.lastCarBraking = false
    ctx.carShake = 0
    ctx.carSpeedArm = 0
    ctx.carEngageKick = 0
    const useCarGta = ctx.carGtaOverride ?? ctx.defaultCarGta
    ctx.rides.setCarGtaPhysics(useCarGta)
    ctx.rides.setCarMode(useCarGta ? 'street' : 'cruise')
    ctx.carGearbox.resetForMount(resumedFromRollaway ? ctx.carPersistedGearbox.get(ctx.rides.car) : undefined)
    ctx.syncCarDomDataset()
    if (ctx.carGearbox.strict && ctx.carGearbox.ignitionState === 'cranking') {
      ctx.ebikeAudio.playCarCrank()
    } else if (ctx.carGearbox.strict && !resumedFromRollaway && (!ctx.verify || ctx.stuntMode)) {
      window.dispatchEvent(
        new CustomEvent('walk:toast', {detail: {text: '已上车（P 挡熄火）· 按 K 点火，按 E 挂 D 挡', ms: 2200}}),
      )
    }
    ctx.carHeadlightManual = false
    ctx.carHeadlight = env.night >= 0.45 ? 'low' : 'off'
  }
  return bikeSpeed
}

export function mountBike(ctx: WalkCtx, bikeSpeed: number): number {
  if (ctx.rides?.bike && !ctx.wasBike) {
    if (ctx.swim?.active) {
      ctx.swim.reset()
      ctx.wasDeepSwim = false
    }
    const bx = ctx.rides.bike.position.x,
      bz = ctx.rides.bike.position.z,
      cur = ctx.sim.body.translation()
    ctx.sim.sync(bx, bz, true)
    const sup = ctx.supportAt(bx, bz, ctx.rides.bike.position.y)
    const by = sup ? sup.y : ctx.rides.bike.position.y
    ctx.ridePose.startMount({x: cur.x, y: cur.y - cfg.height / 2, z: cur.z}, ctx.figure.rotation.y)
    ctx.ebikeMountStartPos.set(cur.x, cur.y - cfg.height / 2, cur.z)
    ctx.ebikeMountStartYaw = ctx.figure.rotation.y
    ctx.ebikeMountElapsed = 0
    for (const name of RIDER_JOINT_NAMES) {
      const r = ctx.riderJoints[name]?.rotation
      ctx.ebikeMountStartRot.set(name, r ? [r.x, r.y, r.z] : [0, 0, 0])
    }
    ctx.mountedStaticBike = ctx.rides.bike
    // 商用三轮（docs/tricycle-rental.md）骑的就是停放车模本身，不换成两轮骑行模型
    ctx.mountedStaticBike.visible = ctx.mountedStaticBike.userData.trike === true
    const paint = (ctx.mountedStaticBike.userData.paint as number | undefined) ?? 0
    const rKind = ctx.rides.rideKind === 'bicycle' ? 'bicycle' : 'bike'
    ctx.rides.setEbikeEnvironmentHour(env.hour, env.night)
    const initTel = ctx.rides.ebikeTelemetry
    ctx.twoWheelOp = resolveTwoWheelTransition(ctx.twoWheelOp, {
      type: 'mount',
      kind: rKind,
      verifyMode: ctx.verify,
      nightLevel: env.night,
    }).state
    if (initTel) {
      ctx.twoWheelOp = {
        ...ctx.twoWheelOp,
        parkLocked: false,
        kickstandDown: false,
        headlight: initTel.headlight,
        hazard: initTel.hazard,
      }
      ctx.prevAudioPark = false
      ctx.prevAudioGear = initTel.gear
      ctx.prevAudioLight = initTel.headlight
      ctx.prevAudioBlink = initTel.blinkOn
      ctx.prevAudioHorn = initTel.hornActive
    }
    ctx.ebikeAudio.playPowerOn(rKind)
    if (ctx.rides.rideKind === 'bike') {
      const {vType, visualMods} = ctx.resetEbikeForMount(ctx.rides, ctx.rides.bike)
      ctx.bicycleRig.root.visible = false
      ctx.ebikeRig.root.visible = ctx.rides.bike.userData.trike !== true
      ctx.ebikeRig.setVehicleType(vType, paint)
      ctx.ebikeRig.applyMods(visualMods ?? ctx.ebikeFx.customMods ?? ctx.ebikeFx.modPreset, paint)
      ctx.ebikeAudio.setHornTone(vType === 'shared' ? 'stock' : (visualMods?.horn ?? 'stock'))
      // IDOK-1042: ridden body matches the parked one (shared → national-standard e-bike, personal → by model, street → by paint).
      const parkedStyle = ctx.mountedStaticBike?.userData.bodyStyle as TwoWheelStyle | undefined
      const riddenStyle =
        vType === 'shared'
          ? 'ebike'
          : ctx.rides.bikeModelId
            ? ebikeBodyStyleFor(paint, false, ctx.rides.bikeModelId)
            : (parkedStyle ?? ebikeBodyStyleFor(paint))
      const personalModel = ctx.rides.bikeModelId ? ctx.SHOWROOM_SIGNATURES[ctx.rides.bikeModelId]?.modelId : undefined
      ctx.ebikeRig.setBodyStyle(riddenStyle, vType === 'shared' ? undefined : personalModel)
    } else {
      ctx.ebikeRig.root.visible = false
      ctx.bicycleRig.root.visible = true
      ctx.bicycleRig.setPaint(paint)
    }
    ctx.crashSession = null
    ctx.prevTwoWheelSpeed = 0
    ctx.bicyclePedalPhase = 0
    ctx.bicycleFootWeight = 1
    ctx.rides.setAutoCrash(ctx.autoCrashOverride ?? (!ctx.verify || ctx.stuntMode))
    ctx.sim.controller.enableAutostep(bikeConfig.step, cfg.stepWidth, false)
    ctx.sim.controller.setMaxSlopeClimbAngle(bikeConfig.maxSlope)
    ctx.sim.controller.setMinSlopeSlideAngle(bikeConfig.maxSlope)
    const dest = {x: bx, y: by + cfg.height / 2 + 0.055, z: bz}
    ctx.sim.body.setTranslation(dest, true)
    ctx.sim.body.setNextKinematicTranslation(dest)
    ctx.sim.safeStep('bike:mount')
    ctx.safe.set(dest.x, dest.y, dest.z)
    ctx.resetMotion()
    ctx.input.clearRun()
    ctx.stopLocomotionActions()
    ctx.bikeObstacle = ''
    bikeSpeed = 0
  }
  return bikeSpeed
}

export function prepareBikeStep(ctx: WalkCtx, start: R.Vector, rideCtrl: VehicleRideControlInput, dt: number) {
  if (ctx.wasBike && ctx.rides?.bike && !ctx.crashSession) {
    ctx.rides.setEbikeEnvironmentHour(env.hour, env.night)
    const isSharedBikeNow = ctx.rides.rideKind === 'bike' && ctx.rides.isShared
    const spawnKeyNow = ctx.rides.bikeSpawnKey ?? ''
    const soloSvc = soloServices()
    const slipAllowed =
      isSharedBikeNow &&
      getPlayMode() === 'solo' &&
      ctx.grounded &&
      !getQuietZoneAt(start.x, start.z) &&
      ctx.trafficDutyRef?.getSnapshot().phase !== 'active' &&
      document.body.dataset.photo !== 'on' &&
      document.body.dataset.drone !== 'rc' &&
      Boolean(spawnKeyNow && soloSvc?.commerce.canCreditSharedEbikeCompensation(spawnKeyNow).allowed)
    ctx.rides.setSharedSlipEnabled(slipAllowed)
    // Consume one-shot pulse inputs ONCE per rendered frame (never inside multi-substep physics loop).
    if (rideCtrl.parkToggle) ctx.rides.toggleEbikePark()
    if (rideCtrl.kickstandToggle) ctx.rides.toggleEbikeKickstand()
    if (rideCtrl.headlightCycle) {
      const beforeHl = ctx.rides.ebikeTelemetry?.headlight ?? 'off'
      const rKindNow = ctx.rides.rideKind === 'bicycle' ? 'bicycle' : 'bike'
      const vTypeNow = ctx.rides.vehicleType ?? 'normal'
      const nextHl = ctx.rides.cycleEbikeHeadlight()
      if (nextHl !== beforeHl && !isSharedHeadlightSwitchLocked(rKindNow, vTypeNow) && (!ctx.verify || ctx.stuntMode)) {
        const hlText = nextHl === 'high' ? '远光灯已开启' : nextHl === 'low' ? '近光灯已开启' : '车灯已关闭'
        window.dispatchEvent(new CustomEvent('walk:toast', {detail: {text: hlText, ms: 1600}}))
      }
    }
    if (rideCtrl.turnLeftToggle) ctx.rides.toggleEbikeTurnSignal('left')
    if (rideCtrl.turnRightToggle) ctx.rides.toggleEbikeTurnSignal('right')
    if (rideCtrl.hazardToggle) ctx.rides.toggleEbikeHazard()
    if (rideCtrl.hornPulse) ctx.rides.pulseEbikeHorn()
    if (rideCtrl.cruiseToggle) ctx.rides.toggleEbikeCruise()
    if (rideCtrl.gearSelect !== null) ctx.rides.setEbikeGear(rideCtrl.gearSelect)
    else if (rideCtrl.gearDelta !== 0) ctx.rides.shiftEbikeGear(rideCtrl.gearDelta)
  } else if (ctx.wasCar && ctx.rides?.car) {
    ctx.handleCarGearboxEvent(ctx.carGearbox.tick(Math.min(0.12, Math.max(0, dt))))
    if (!ctx.carHeadlightManual) {
      ctx.carHeadlight = env.night >= 0.45 ? 'low' : 'off'
    }
    if (rideCtrl.headlightCycle) {
      ctx.carHeadlight = nextHeadlightMode(ctx.carHeadlight)
      ctx.carHeadlightManual = true
      if (!ctx.verify || ctx.stuntMode) {
        const hlText =
          ctx.carHeadlight === 'high'
            ? '轿车远光灯已开启'
            : ctx.carHeadlight === 'low'
              ? '轿车近光灯已开启'
              : '轿车大灯已关闭'
        window.dispatchEvent(new CustomEvent('walk:toast', {detail: {text: hlText, ms: 1600}}))
      }
    }
    if (ctx.carGearbox.strict && rideCtrl.ignitionToggle) {
      ctx.handleCarGearboxResult(ctx.carGearbox.ignition(undefined, ctx.rides.speed))
    }
    if (ctx.carGearbox.strict && rideCtrl.carGearSelect) {
      ctx.handleCarGearboxResult(
        ctx.carGearbox.shift(rideCtrl.carGearSelect, {speedMs: ctx.rides.speed, brake: ctx.lastCarBraking}),
      )
    }
    if (rideCtrl.gearSelect !== null) ctx.rides.setCarModeByIndex(rideCtrl.gearSelect)
    else if (rideCtrl.gearDelta !== 0) {
      if (ctx.carGearbox.strict) {
        ctx.handleCarGearboxResult(
          ctx.carGearbox.lever(rideCtrl.gearDelta > 0 ? 'down' : 'up', {
            speedMs: ctx.rides.speed,
            brake: ctx.lastCarBraking,
          }),
        )
      } else {
        ctx.rides.shiftCarMode(rideCtrl.gearDelta)
      }
    }
  }
}

export function controlCar(
  ctx: WalkCtx,
  step: number,
  keys: {right: number; forward: number; run: boolean; crouch: boolean; jump: boolean; ascend: boolean; dive: boolean},
  bikeSpeed: number,
  rideCtrl: VehicleRideControlInput,
  aboardGround: boolean,
  kdSnap: KnockdownSnapshot,
  busyFootAnim: boolean,
  maxSpeed: number,
  inputMag: number,
  combatStaggered: boolean,
): number {
  if (ctx.wasCar && ctx.rides?.car) {
    const previous = ctx.rides.heading
    ctx.driverPose.advanceMount(step)
    const pedalRes = ctx.carGearbox.pedals(keys.forward, ctx.rides.speed, step)
    if (pedalRes.hint) ctx.handleCarGearboxEvent(pedalRes.hint)
    if (ctx.carGearbox.strict && ctx.carGearbox.selector === 'P') {
      ctx.rides.stop()
    }
    bikeSpeed = ctx.rides.steerCar(pedalRes.forward, keys.right, step, ctx.driverPose.mounted, {
      handbrake: rideCtrl.wheelie || pedalRes.holdBrake,
    })
    ctx.wish.set(-Math.sin(ctx.rides.heading), -Math.cos(ctx.rides.heading))
    ctx.vx = ctx.rides.carVelX
    ctx.vz = ctx.rides.carVelZ
    const carTel = ctx.rides.carTelemetry
    if (ctx.driverPose.mounted) {
      if (carTel?.gtaPhysics) {
        const planar = Math.hypot(ctx.vx, ctx.vz)
        const dHeading = shortestAngle(previous, ctx.rides.heading)
        // GTA chase camera: trails drifting tail slightly, then smoothly swings back behind velocity vector.
        ctx.yaw += dHeading * (1 - Math.min(0.55, ctx.rides.carDrift * 0.68))
        if (planar > 3.5) {
          const travelHeading = Math.atan2(-ctx.vx, -ctx.vz)
          const goalYaw =
            ctx.rides.speed >= 0
              ? ctx.rides.heading +
                shortestAngle(ctx.rides.heading, travelHeading) * (ctx.rides.carDrift > 0.12 ? 0.55 : 0.2)
              : ctx.rides.heading
          ctx.yaw += shortestAngle(ctx.yaw, goalYaw) * (1 - Math.exp(-(ctx.rides.carDrift > 0.15 ? 4.6 : 2.6) * step))
        }
      } else {
        ctx.yaw += ctx.rides.heading - previous
      }
    } else {
      ctx.yaw += shortestAngle(ctx.yaw, ctx.rides.heading) * (1 - Math.exp(-10 * step))
    }
  } else if (ctx.wasBike && ctx.rides?.bike) {
    const previous = ctx.rides.heading
    ctx.ridePose.advanceMount(step)
    // Only lock steering input while actively crashed; ride.ts natively handles P-gear/kickstand interlock and brake-hold unlock!
    const crashLocked =
      !!ctx.crashSession || knockdown.isDown || (ctx.rides.rideKind === 'bike' && ctx.ebikeFx.crashPhase !== 'none')
    if (crashLocked) ctx.rides.stop()
    const stepCtrl =
      !crashLocked && (ctx.rides.rideKind === 'bike' || ctx.rides.rideKind === 'bicycle')
        ? {wheelie: rideCtrl.wheelie ? 1 : 0, tuck: rideCtrl.tuck, horn: rideCtrl.horn}
        : undefined
    bikeSpeed = ctx.rides.steer(
      crashLocked ? 0 : keys.forward,
      crashLocked ? 0 : keys.right,
      step,
      ctx.ridePose.mounted && !crashLocked,
      stepCtrl,
    )
    ctx.wish.set(-Math.sin(ctx.rides.heading), -Math.cos(ctx.rides.heading))
    if (ctx.ridePose.mounted && !crashLocked) ctx.yaw += ctx.rides.heading - previous
    else if (!crashLocked) ctx.yaw += shortestAngle(ctx.yaw, ctx.rides.heading) * (1 - Math.exp(-10 * step))
    ctx.vx = ctx.wish.x * bikeSpeed
    ctx.vz = ctx.wish.y * bikeSpeed
  } else if (!aboardGround) {
    if (ctx.launch) {
      if (stepLaunch(ctx.launch, step, ctx.grounded)) {
        if (!ctx.sim.locked) ctx.applyFootController()
        ctx.ebikeAudio.playCrashImpact(2 + Math.hypot(ctx.launch.vx, ctx.launch.vz) * 0.4)
      }
      ctx.vx = ctx.launch.vx
      ctx.vz = ctx.launch.vz
    } else if (kdSnap.isDown) {
      ctx.vx = kdSnap.knockbackVel.x
      ctx.vz = kdSnap.knockbackVel.z
    } else if (busyFootAnim) {
      ctx.vx = ctx.vz = 0
    } else {
      const tgtSpd = maxSpeed * inputMag
      if (!ctx.grounded) {
        const targetVx = ctx.wish.x * tgtSpd,
          targetVz = ctx.wish.y * tgtSpd
        const dvx = targetVx - ctx.vx,
          dvz = targetVz - ctx.vz,
          diff = Math.hypot(dvx, dvz)
        if (diff > 1e-5) {
          const maxDelta = (inputMag > 1e-3 ? cfg.airAccel : 2.5) * step
          if (diff <= maxDelta) {
            ctx.vx = targetVx
            ctx.vz = targetVz
          } else {
            ctx.vx += (dvx / diff) * maxDelta
            ctx.vz += (dvz / diff) * maxDelta
          }
        }
      } else {
        const wetRain = atmo.uRain.value
        let wetGrip: ReturnType<typeof computeWetBluestoneGrip> | undefined
        if (wetRain > 0.1) {
          const body = ctx.sim.body.translation()
          wetGrip = computeWetBluestoneGrip({
            rain: wetRain,
            x: body.x,
            z: body.z,
            speed: Math.hypot(ctx.vx, ctx.vz),
            surfaceKind: ctx.sim.groundSurface(body.x, body.z, body.y - cfg.height / 2)?.kind,
          })
        }
        const nextVel = stepGroundedFootVelocity(
          ctx.vx,
          ctx.vz,
          ctx.wish.x,
          ctx.wish.y,
          inputMag,
          tgtSpd,
          step,
          cfg,
          !ctx.crouching && !ctx.combat.f.down && !combatStaggered,
          wetGrip,
        )
        ctx.vx = nextVel.vx
        ctx.vz = nextVel.vz
      }
    }
  }
  return bikeSpeed
}

export function moveCar(
  ctx: WalkCtx,
  pos: R.Vector,
  next: {x: number; y: number; z: number},
  move: {x: number; y: number; z: number},
  bikeSpeed: number,
  step: number,
  substepBlocked: boolean,
  substepHit: '' | 'building' | 'collision',
  classifyBikeCollision: (dirX: number, dirZ: number, footY: number) => '' | 'collision' | 'building',
  stepDx: number,
  stepDz: number,
  aboardGround: boolean,
): number {
  if (ctx.rides?.car) {
    const res = ctx.rides.resolveCarMove({
      pos,
      next,
      move,
      heading: ctx.rides.heading,
      speed: bikeSpeed,
      step,
      insideHouse: ctx.sim.insideHouse,
      carBlockedAt: (x, footY, z, hdg, sgn) => ctx.sim.carOverlap(x, footY, z, hdg, sgn),
      collisionKind: (dirX, dirZ) => {
        let hit: '' | 'collision' | 'building' = ''
        const footY = next.y - cfg.height / 2
        for (let at = 0; at < ctx.sim.controller.numComputedCollisions(); at++) {
          const contact = ctx.sim.controller.computedCollision(at)
          if (!contact || contact.normal1.y >= Math.cos(carConfig.maxSlope)) continue
          if (contact.normal1.x * dirX + contact.normal1.z * dirZ >= -0.2) continue
          const kind = contact.collider ? ctx.sim.kinds.get(contact.collider.handle) : undefined
          if (
            (kind === 'deck' || kind === 'deckThin' || kind === 'ground' || kind === 'sidewalk' || kind === 'road') &&
            contact.witness1.y <= footY + carConfig.curbStep + 0.05
          )
            continue
          if (kind === 'building') return 'building'
          hit = 'collision'
        }
        return hit
      },
      stopCar: () => ctx.rides!.stop(),
    })
    bikeSpeed = res.speed
    ctx.vx = ctx.rides.carVelX
    ctx.vz = ctx.rides.carVelZ
    const impactPulse = ctx.rides.consumeCarImpact()
    if (impactPulse > 0) {
      ctx.carRig.triggerImpact(impactPulse)
      ctx.carShake = Math.max(ctx.carShake, Math.min(1.35, impactPulse * 0.85))
    }
    if (res.blocked) {
      ctx.bikeObstacle = res.reason
    } else if (Math.hypot(ctx.vx, ctx.vz) > 0.15) {
      ctx.bikeObstacle = ''
    }
  } else if (ctx.rides?.bike) {
    const res = ctx.rides.resolveMove({
      pos,
      next,
      move,
      heading: ctx.rides.heading,
      speed: bikeSpeed,
      step,
      pavement: ctx.rides.pavement,
      insideHouse: ctx.sim.insideHouse,
      blockedAt: (x, y, z) => ctx.sim.isBlockedAt(x, y, z),
      wetSurface: ctx.sim.wet(next.x, next.z),
      collisionBlocked: substepBlocked,
      collisionKind: (dirX, dirZ) => substepHit || classifyBikeCollision(dirX, dirZ, next.y - cfg.height / 2),
      stopBike: () => ctx.rides!.stop(),
      dampBike: s => ctx.rides!.dampSpeed(s),
      capOffRoad: (s, lim) => ctx.rides!.capSpeed(s, lim),
    })
    bikeSpeed = res.speed
    if (res.blocked) {
      ctx.bikeObstacle = res.reason
      ctx.vx = ctx.vz = 0
    } else {
      ctx.vx = ctx.wish.x * bikeSpeed
      ctx.vz = ctx.wish.y * bikeSpeed
      if (Math.abs(bikeSpeed) > 0.15) ctx.bikeObstacle = ''
    }
  } else {
    const preColVx = ctx.vx,
      preColVz = ctx.vz
    let tripColNx = 0,
      tripColNz = 0,
      hasTripCollider = false,
      tripNonRail = false
    for (let at = 0; at < ctx.sim.controller.numComputedCollisions(); at++) {
      const contact = ctx.sim.controller.computedCollision(at)
      if (!contact || contact.normal1.y >= Math.cos(cfg.slope)) continue
      const nx = contact.normal1.x,
        nz = contact.normal1.z,
        len = Math.hypot(nx, nz)
      if (len < 1e-4) continue
      const ux = nx / len,
        uz = nz / len,
        dot = ctx.vx * ux + ctx.vz * uz
      const coll = contact.collider
      const cKind = coll ? ctx.sim.kinds.get(coll.handle) : undefined
      const isObstacleCollider =
        !!coll && (cKind === 'rail' || (cKind === 'building' && ctx.sim.sources.has(coll.handle)))
      if (isObstacleCollider && dot < 0) {
        tripColNx += ux
        tripColNz += uz
        hasTripCollider = true
        if (cKind !== 'rail') tripNonRail = true
      }
      if (dot < 0) {
        const stepInto = stepDx * ux + stepDz * uz,
          moveInto = move.x * ux + move.z * uz
        if (moveInto > stepInto * 0.5) {
          ctx.vx -= dot * ux
          ctx.vz -= dot * uz
        }
      }
    }
    const preContactX = next.x,
      preContactZ = next.z
    const contactFootY = next.y - cfg.height / 2
    const hitBusFoot = resolveContact(
      next,
      contactFootY,
      ctx.rides?.heading ?? 0,
      cfg.radius,
      0,
      visitBusSolids,
      ctx.sim.canTrafficPush,
    )
    if (
      resolveContact(next, contactFootY, ctx.rides?.heading ?? 0, cfg.radius, 0, undefined, ctx.sim.canTrafficPush) ||
      hitBusFoot
    ) {
      const pushX = next.x - preContactX,
        pushZ = next.z - preContactZ
      const hitSlot = ctx.findMovingTrafficHitAt(preContactX, preContactZ, next.x, contactFootY, next.z, pushX, pushZ)
      ctx.vx = ctx.vz = 0
      // A vehicle waits for whoever lies in front of it; it does not push the body along.
      if (knockdown.isDown && !ctx.launch?.air) {
        next.x = preContactX
        next.z = preContactZ
      }
      if (
        !aboardGround &&
        !knockdown.isDown &&
        !ctx.standUpSession &&
        !ctx.pickupSession &&
        !ctx.combat.f.down &&
        (!ctx.trafficDutyRef || ctx.trafficDutyRef.getSnapshot().phase !== 'active')
      ) {
        const nowMs = performance.now()
        const struck =
          ctx.vehicleHitAt(preContactX, contactFootY, preContactZ, preColVx, preColVz) ??
          (hitSlot
            ? {
                hit: evaluateVehicleContact(
                  {
                    kind: 'car',
                    x: hitSlot.x,
                    z: hitSlot.z,
                    fx: hitSlot.vx / (hitSlot.speed || 1),
                    fz: hitSlot.vz / (hitSlot.speed || 1),
                    halfWidth: hitSlot.hw,
                    halfLength: hitSlot.hl,
                    speed: hitSlot.speed,
                  },
                  {x: preContactX, z: preContactZ, vx: preColVx, vz: preColVz, radius: cfg.radius},
                ),
                solid: undefined,
              }
            : undefined)
        if (
          struck?.hit &&
          nowMs - ctx.prevContactKnockdownAt >= 1500 &&
          (!ctx.trafficDutyRef || ctx.trafficDutyRef.canStartKnockdown())
        ) {
          const {hit, solid} = struck
          ctx.emote.stop()
          ctx.cancelSmoke()
          ctx.jumpTimer = 0
          ctx.crouching = false
          ctx.resetAirTracker()
          knockdown.triggerKnockdown('vehicle_hit', {x: hit.vx, z: hit.vz}, hit.severity, {
            yaw: ctx.figure.rotation.y,
            impactSpeed: hit.closing,
            fromRide: false,
            launch: {flightSec: hit.flightSec, slideSec: hit.slideSec},
          })
          // The driver stops instead of rolling on over whoever lies in front.
          if (solid) trafficCommands.hold(solid, nowMs + 3500)
          ctx.ebikeAudio.playCrashImpact(hit.closing)
          ctx.beginLaunch(hit, contactFootY)
          ctx.prevContactKnockdownAt = nowMs
          ctx.syncKnockdownDomState(true)
        }
        // IDOK-620：人走/跑向车（静止或低速）只被挡住，不再判定绊倒。
      }
    }
    if (!ctx.sim.withinBounds(next.x, next.z)) {
      next.x = pos.x
      next.z = pos.z
      ctx.vx = ctx.vz = 0
    }
    const footObsActor = {
      radius: Math.max(cfg.radius + cfg.skin, 0.315),
      height: cfg.height,
      halfWidth: 0,
      halfLength: 0,
      heading: 0,
    }
    let obstacleHit = ctx.sim.resolveObstacleStep(pos, next, footObsActor)
    if (
      !obstacleHit.blocked &&
      Math.hypot(preColVx, preColVz) >= 5.2 &&
      Math.hypot(move.x - stepDx, move.z - stepDz) > 0.012
    ) {
      const probeNext = {x: pos.x + stepDx, y: next.y, z: pos.z + stepDz}
      const probeHit = ctx.sim.resolveObstacleStep(pos, probeNext, footObsActor)
      if (probeHit.blocked) obstacleHit = probeHit
    }
    if (obstacleHit.blocked) {
      const dot = ctx.vx * obstacleHit.normalX + ctx.vz * obstacleHit.normalZ
      if (dot < 0) {
        ctx.vx -= dot * obstacleHit.normalX
        ctx.vz -= dot * obstacleHit.normalZ
      }
    }
    if (
      !aboardGround &&
      !knockdown.isDown &&
      !ctx.standUpSession &&
      !ctx.pickupSession &&
      !ctx.combat.f.down &&
      ctx.grounded &&
      !ctx.blockedWater &&
      (obstacleHit.blocked || hasTripCollider) &&
      // 店内（带 shell 的障碍体积室内：田源米粉、蜜雪林城）柜台、灶台、隔墙都是迎面走上去的工位，
      // 手机摇杆推满就是 9 m/s 冲刺，撞上只挡住，不判绊倒；店外街边道具照旧。
      !ctx.sim.insideObstacleShell(pos.x, pos.y - cfg.height / 2, pos.z)
    ) {
      const nowMs = performance.now()
      if (nowMs - ctx.prevObstacleTripAt >= 1500 && (!ctx.trafficDutyRef || ctx.trafficDutyRef.canStartKnockdown())) {
        const nx = obstacleHit.blocked ? obstacleHit.normalX : tripColNx
        const nz = obstacleHit.blocked ? obstacleHit.normalZ : tripColNz
        const trip = evaluateObstacleTripImpact({
          vx: preColVx,
          vz: preColVz,
          normalX: nx,
          normalZ: nz,
          blocked: true,
          // IDOK-849：护栏单独用更严的门槛，贴着护栏跑、斜着蹭上去都不摔。
          railing: obstacleHit.blocked ? /护栏|栏杆|rail/i.test(obstacleHit.label) : !tripNonRail,
          yaw: ctx.figure.rotation.y,
        })
        if (trip) {
          ctx.vx = ctx.vz = 0
          ctx.emote.stop()
          ctx.cancelSmoke()
          ctx.jumpTimer = 0
          ctx.crouching = false
          ctx.resetAirTracker()
          knockdown.triggerKnockdown('obstacle_trip', trip.dir, trip.severity, {
            yaw: ctx.figure.rotation.y,
            impactSpeed: trip.impactSpeed,
            fromRide: false,
          })
          ctx.prevObstacleTripAt = nowMs
          ctx.syncKnockdownDomState(true)
        }
      }
    }
  }
  return bikeSpeed
}

export function resolveRideContacts(
  ctx: WalkCtx,
  aboardGround: boolean,
  next: {x: number; y: number; z: number},
  bikeSpeed: number,
  pos: R.Vector,
): number {
  if (aboardGround) {
    const preContactX = next.x,
      preContactZ = next.z
    const preContactSpeed = ctx.rides?.bike ? Math.abs(bikeSpeed) : 0
    const contactFootY = next.y - cfg.height / 2
    // IDOK-649: a moving car throws the two-wheelers it runs into and drives on, a little slower.
    if (ctx.rides?.car && (!ctx.trafficDutyRef || ctx.trafficDutyRef.getSnapshot().phase !== 'active')) {
      const hard = knockRiders(
        next,
        contactFootY,
        ctx.rides.heading,
        0.86 * CAR_SCALE,
        2.12 * CAR_SCALE,
        ctx.vx,
        ctx.vz,
        (x, z, ux, uz, y) => {
          for (let far = 2; far <= 14; far += 2)
            if (ctx.sim.pathBlocked(x, z, x + ux * far, z + uz * far, y + 0.6)) return far - 2
          return 14
        },
      )
      if (hard > 0) {
        const share = Math.max(0.62, 0.9 - hard * 0.012)
        ctx.rides.slowCar(share)
        bikeSpeed *= share
        ctx.vx *= share
        ctx.vz *= share
        ctx.carRig.triggerImpact(Math.min(1.1, 0.3 + hard * 0.05))
        ctx.carShake = Math.max(ctx.carShake, Math.min(0.9, 0.25 + hard * 0.04))
        ctx.ebikeAudio.playCrashImpact(hard)
      }
    }
    const hitBusVeh = resolveContact(
      next,
      contactFootY,
      ctx.rides?.heading ?? 0,
      ctx.rides?.car ? 0.86 * CAR_SCALE : ctx.rides?.bike ? 0.32 : cfg.radius,
      ctx.rides?.car ? 2.12 * CAR_SCALE : ctx.rides?.bike ? 0.85 : 0,
      visitBusSolids,
      ctx.sim.canTrafficPush,
    )
    if (
      resolveContact(
        next,
        contactFootY,
        ctx.rides?.heading ?? 0,
        ctx.rides?.car ? 0.86 * CAR_SCALE : ctx.rides?.bike ? 0.32 : cfg.radius,
        ctx.rides?.car ? 2.12 * CAR_SCALE : ctx.rides?.bike ? 0.85 : 0,
        undefined,
        ctx.sim.canTrafficPush,
      ) ||
      hitBusVeh
    ) {
      const pushX = next.x - preContactX,
        pushZ = next.z - preContactZ
      const hitSlot = ctx.findMovingTrafficHitAt(preContactX, preContactZ, next.x, contactFootY, next.z, pushX, pushZ)
      ctx.vx = ctx.vz = bikeSpeed = 0
      if (ctx.rides?.bike) {
        ctx.rides.tryBikeImpactCrash(Math.max(preContactSpeed, hitSlot?.speed ?? 0))
        ctx.rides.stop()
        ctx.bikeObstacle = 'collision'
      } else if (ctx.rides?.car) {
        ctx.rides.stop()
        ctx.bikeObstacle = 'collision'
      }
    }
    if (!ctx.sim.withinBounds(next.x, next.z)) {
      next.x = pos.x
      next.z = pos.z
      ctx.vx = ctx.vz = bikeSpeed = 0
      ctx.rides?.stop()
    }
    const preObsBikeSpd = ctx.rides?.bike ? Math.abs(bikeSpeed) : 0
    const obstacleHit = ctx.sim.resolveObstacleStep(pos, next, {
      radius: ctx.rides?.car ? 0.86 * CAR_SCALE : ctx.rides?.bike ? 0.34 : Math.max(cfg.radius + cfg.skin, 0.315),
      height: cfg.height,
      halfWidth: ctx.rides?.car ? 0.86 * CAR_SCALE : ctx.rides?.bike ? 0.34 : 0,
      halfLength: ctx.rides?.car ? 2.12 * CAR_SCALE : ctx.rides?.bike ? 0.82 : 0,
      heading: ctx.rides?.heading ?? 0,
    })
    if (obstacleHit.blocked) {
      if (ctx.rides?.bike && !ctx.crashSession) ctx.rides.tryBikeImpactCrash(preObsBikeSpd)
      ctx.rides?.stop()
      bikeSpeed = ctx.vx = ctx.vz = 0
      ctx.bikeObstacle = 'collision'
    }
  }
  return bikeSpeed
}
