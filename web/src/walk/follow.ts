// Walker presentation: interpolated figure pose, rider/driver/boat poses and the follow camera (moved from walk/index.ts, IDOK-1128).
import type {CameraPass} from './walker-types'
import {walkConfig as cfg, carConfig, bikeConfig} from './config'
import * as THREE from 'three'
import {shortestAngle, solveBicyclePedalIK, applyStandUpAnimation, applyPickupBikeAnimation} from './rider-anim'
import type {TwoWheelHeadlightMode} from './ebike-state-coupling'
import {env} from '../look/time'
import {BICYCLE_AXLES, EBIKE_AXLES} from './two-wheel-ground'
import type {TwoWheelVisualRig} from './vehicle-model'
import {knockdown} from './knockdown'
import {applyEbikeVisualAndRider, type RiderJointName, RIDER_JOINT_NAMES, type RiderJoints} from './ebike-fx'
import {isFirstPerson} from './view-mode'
import {placeFirstPersonCamera} from './camera'
import {passengerTop} from './passenger-height'
import {look} from '../look/config'
import type {WalkCtx} from './walker-ctx'

const swimNearClipByCtx = new WeakMap<WalkCtx, boolean>()

export function follow(ctx: WalkCtx, dt = 0, snap = false, presentCamera?: CameraPass) {
  if (ctx.sim.locked) return
  const rawPos = ctx.sim.body.translation(),
    rawHeading = ctx.rides?.car || ctx.rides?.bike ? ctx.rides.heading : undefined
  const alpha = snap || document.body.dataset.drone === 'rc' ? 1 : ctx.poseAlpha
  const pos = ctx.poseInterp.sample(alpha, rawPos.x, rawPos.y, rawPos.z, rawHeading, snap, ctx.visPoseOut),
    footY = pos.y - cfg.height / 2
  const visHeading = rawHeading !== undefined ? pos.yaw : 0
  // The part of the figure's height that only keeps its soles on the ground through the clip; the camera leaves it out.
  let poseLift = 0
  ctx.figure.position.set(pos.x, footY, pos.z)
  if (ctx.downedBikes.size > 0) ctx.syncAllDownedPoses(dt, pos.x, pos.z)
  if (ctx.rides?.boat) {
    const seatX = ctx.rides.boat.position.x,
      seatY = ctx.rides.boat.position.y + ctx.rides.boatSeatOffset,
      seatZ = ctx.rides.boat.position.z
    if (ctx.rides.freeBoat && ctx.boatBoardElapsed < ctx.BOAT_BOARD_DUR) {
      if (dt > 0) ctx.boatBoardElapsed = Math.min(ctx.BOAT_BOARD_DUR, ctx.boatBoardElapsed + Math.min(0.12, dt))
      const u = Math.min(1, ctx.boatBoardElapsed / ctx.BOAT_BOARD_DUR),
        t = u * u * (3 - 2 * u)
      ctx.figure.position.set(
        THREE.MathUtils.lerp(ctx.boatBoardFrom.x, seatX, t),
        Math.min(seatY + 0.06, THREE.MathUtils.lerp(ctx.boatBoardFrom.y, seatY, t) + Math.sin(t * Math.PI) * 0.08),
        THREE.MathUtils.lerp(ctx.boatBoardFrom.z, seatZ, t),
      )
      ctx.figure.rotation.y = ctx.boatBoardYaw + shortestAngle(ctx.boatBoardYaw, ctx.rides.heading) * t
    } else {
      ctx.figure.position.set(seatX, seatY, seatZ)
      ctx.figure.rotation.y = ctx.rides.heading
    }
  }
  if (ctx.rides?.car) {
    ctx.releaseDynamicBike()
    if (ctx.mountedStaticCar !== ctx.rides.car) {
      if (ctx.mountedStaticCar) ctx.mountedStaticCar.visible = true
      ctx.mountedStaticCar = ctx.rides.car
      ctx.carRig.setPaint((ctx.mountedStaticCar.userData.paint as number | undefined) ?? 0)
    }
    ctx.mountedStaticCar.visible = false
    ctx.carRig.root.visible = true
    const fx = -Math.sin(ctx.rides.heading),
      fz = -Math.cos(ctx.rides.heading),
      baseY = footY
    const cSup = ctx.carTreadAt(pos.x, pos.z, baseY)
    const groundY = cSup && baseY - cSup.y <= 0.16 && baseY >= cSup.y - 0.08 ? cSup.y : baseY - 0.03
    // Kerbs lift the capsule in one step; let the body rise and settle over a few frames instead of popping.
    if (ctx.mountedStaticCar !== ctx.carStepMesh || snap) {
      ctx.carStepMesh = ctx.mountedStaticCar
      ctx.carStepLift = 0
    } else {
      const jump = ctx.carStepBase - groundY
      // A climb the wheels can follow (35 % grade) is a slope, not a step.
      if (Math.abs(jump) > 0.04 + 0.35 * Math.hypot(pos.x - ctx.carStepX, pos.z - ctx.carStepZ) && Math.abs(jump) < 0.5)
        ctx.carStepLift = THREE.MathUtils.clamp(ctx.carStepLift + jump, -0.4, 0.4)
      ctx.carStepLift = THREE.MathUtils.damp(ctx.carStepLift, 0, 14, Math.min(0.12, dt))
    }
    ctx.carStepX = pos.x
    ctx.carStepBase = groundY
    ctx.carStepZ = pos.z
    ctx.figure.position.y = groundY + ctx.carStepLift
    if (dt > 0) {
      const halfWb = carConfig.wheelbase * 0.5
      const fSup = ctx.carTreadAt(pos.x + fx * halfWb, pos.z + fz * halfWb, groundY)
      const bSup = ctx.carTreadAt(pos.x - fx * halfWb, pos.z - fz * halfWb, groundY)
      ctx.rides.setCarPitch(fSup?.y, bSup?.y, dt)
    }
    ctx.rides.park(ctx.figure.position)
    const carTel = ctx.rides.carTelemetry
    const carEngineOn = ctx.carGearbox.engineRunning
    const effectiveCarHl: TwoWheelHeadlightMode =
      carEngineOn || ctx.carGearbox.ignitionState === 'cranking' ? ctx.carHeadlight : 'off'
    const kickThisFrame = ctx.carEngageKick
    ctx.carEngageKick = 0
    ctx.carRig.update({
      pos: ctx.figure.position,
      heading: visHeading,
      groundPitch: ctx.rides.pitch,
      speed: ctx.rides.speed,
      steerInput: ctx.rides.steerInput,
      braking:
        ctx.carGearbox.brakeLamp(0, ctx.rides.speed, carTel?.handbrake ?? false) ||
        (carTel?.braking ?? ctx.lastCarBraking),
      reversing: ctx.carGearbox.reverseLamp() || (carTel?.reversing ?? ctx.rides.speed < -0.05),
      dynRoll: carTel?.dynRoll,
      dynPitch: carTel?.dynPitch,
      driftIntensity: carTel?.driftIntensity ?? 0,
      handbrake: carTel?.handbrake ?? false,
      headlight: effectiveCarHl,
      night: env.night,
      crankDim: ctx.carGearbox.crankDimFactor,
      engineRunning: carEngineOn,
      engageKick: kickThisFrame,
      hazard: ctx.carGearbox.hazard,
      dt,
    })
    ctx.driverPose.updateDriving(ctx.figure.position, visHeading, ctx.active)
    ctx.carHudBox.strict = ctx.carGearbox.strict
    ctx.carHudBox.ignition = ctx.carGearbox.ignitionState
    ctx.carHudBox.selector = ctx.carGearbox.selector
    ctx.input.syncCarHud(carTel, ctx.carHeadlight, ctx.carHudBox)
    const targetSpeedArm = carTel?.gtaPhysics
      ? Math.min(
          carConfig.speedCameraPull,
          Math.max(0, (Math.hypot(ctx.rides.carVelX, ctx.rides.carVelZ) - 8.5) * 0.095),
        )
      : 0
    ctx.carSpeedArm =
      dt > 0 ? THREE.MathUtils.damp(ctx.carSpeedArm, targetSpeedArm, 4.5, Math.min(0.12, dt)) : targetSpeedArm
    if (dt > 0 && ctx.carShake > 0) {
      ctx.carShake = Math.max(0, ctx.carShake - 3.8 * Math.min(0.12, dt))
      ctx.carShakePhase += Math.min(0.12, dt) * 46
    }
  } else if (ctx.rides?.bike) {
    ctx.releaseDynamicCar()
    const fx = -Math.sin(ctx.rides.heading),
      fz = -Math.cos(ctx.rides.heading),
      baseY = footY
    const cSup = ctx.supportAt(pos.x, pos.z, baseY)
    const groundY = cSup && baseY - cSup.y <= 0.12 && baseY >= cSup.y - 0.05 ? cSup.y : baseY - 0.03
    ctx.figure.position.y = groundY
    if (dt > 0) {
      const fSup = ctx.supportAt(pos.x + fx * 0.55, pos.z + fz * 0.55, groundY)
      const bSup = ctx.supportAt(pos.x - fx * 0.55, pos.z - fz * 0.55, groundY)
      ctx.rides.setPitch(fSup?.y, bSup?.y, dt)
    }
    // Each tyre rests on its own ground; the climb/hull physics above keeps its damped pitch.
    if (ctx.bikeGroundMesh !== ctx.rides.bike || snap) {
      ctx.bikeGroundMesh = ctx.rides.bike
      ctx.bikeGround.reset()
    }
    const bikePose = ctx.bikeGround.update(
      ctx.bikeHeightAt,
      pos.x,
      pos.z,
      visHeading,
      groundY,
      dt,
      ctx.rides.rideKind === 'bicycle' ? BICYCLE_AXLES : EBIKE_AXLES,
    )
    const ridePitch = bikePose.pitch
    ctx.figure.position.y = bikePose.y
    ctx.rides.park(ctx.figure.position, ridePitch)
    if (ctx.mountedStaticBike !== ctx.rides.bike) {
      if (ctx.mountedStaticBike) ctx.mountedStaticBike.visible = true
      ctx.mountedStaticBike = ctx.rides.bike
      if (ctx.rides.rideKind === 'bicycle')
        ctx.bicycleRig.setPaint((ctx.mountedStaticBike.userData.paint as number | undefined) ?? 0)
    }
    ctx.mountedStaticBike.visible = false
    if (ctx.crashSession) {
      const c = ctx.crashSession
      const cdt = Math.min(0.12, Math.max(0, dt))
      const u = THREE.MathUtils.clamp(c.elapsed / 0.28, 0, 1),
        fallT = u * u * (3 - 2 * u)
      const bounce = c.elapsed > 0.22 && c.elapsed < 0.45 ? Math.sin(((c.elapsed - 0.22) / 0.23) * Math.PI) * 0.08 : 0
      const bikeRoll = -c.side * 1.43 * fallT + c.side * bounce
      const bikeLift = 0.19 * fallT
      const bx = c.bikeOriginX + c.bikeSlideX,
        bz = c.bikeOriginZ + c.bikeSlideZ
      const by = ctx.supportAt(bx, bz, ctx.figure.position.y)?.y ?? ctx.figure.position.y
      const rigObj: TwoWheelVisualRig = c.kind === 'bicycle' ? ctx.bicycleRig : ctx.ebikeRig
      ctx.ebikeRig.root.visible = c.kind === 'bike'
      ctx.bicycleRig.root.visible = c.kind === 'bicycle'
      rigObj.update({
        pos: ctx._rigPosTmp.set(bx, by, bz),
        heading: c.heading + c.side * 0.18 * fallT,
        groundPitch: ridePitch * (1 - fallT),
        lean: 0,
        wheelie: 0,
        steerInput: 0,
        speed: 0,
        braking: false,
        crashRoll: bikeRoll,
        crashLift: bikeLift,
        kickstandDown: false,
        headlight: c.kind === 'bike' ? ctx.twoWheelOp.headlight : 'off',
        night: env.night,
        crashed: true,
        hazard: ctx.twoWheelOp.hazard,
        dt: cdt,
      })
      rigObj.seatAnchor.getWorldPosition(ctx._seatTmp)
      const rx = c.bikeOriginX + c.riderOffsetX,
        rz = c.bikeOriginZ + c.riderOffsetZ
      const rSup = ctx.sim.sampleKnockdownGround(rx, rz, by) ?? ctx.supportAt(rx, rz, by)
      const ry = rSup && Math.abs(rSup.y - by) <= 1.2 ? ctx.visualFloorAt(rx, rz, rSup.y) : by
      knockdown.applyPose(ctx.figure, ctx.riderJoints, {x: rx, y: ry, z: rz}, (wx, wz) =>
        ctx.sampleKnockdownY(wx, wz, ry),
      )
      const hudCrashPhase = knockdown.phase === 'rising' ? 'recovering' : 'crashed'
      if (c.kind === 'bike') {
        const base =
          ctx.ebikeState ??
          ctx.ebikeFx.step(
            0,
            {speed: 0, heading: c.heading, lean: 0, steerInput: 0, braking: false, obstacle: '', allowAutoCrash: false},
            ctx.ZERO_RIDE_INPUT,
          )
        const dispSpd = c.slideSpeed < 0.15 ? 0 : c.slideSpeed
        ctx.ebikeState = {
          ...base,
          speed: dispSpd,
          kmh: Math.round(dispSpd * 3.6),
          crashPhase: hudCrashPhase,
          crashReason: c.reason,
          crashSide: c.side,
          crashElapsed: c.elapsed,
        }
        ctx.input.syncRideHud(ctx.ebikeState, 'bike')
      } else {
        const bcTel = ctx.rides.ebikeTelemetry
        const dispSpd = c.slideSpeed < 0.15 ? 0 : c.slideSpeed
        ctx.ebikeState = {
          vehicleType: 'normal',
          vehicleLabel: '单车',
          vehicleBadge: '单车',
          gear: bcTel?.gear ?? ctx.rides.ebikeGear,
          gearCount: bcTel?.gearCount ?? 3,
          gearLabel: bcTel?.gearLabel ?? '2挡',
          gearHint: bcTel?.gearHint ?? '巡航',
          maxKmh: bcTel?.maxKmh ?? 21,
          speed: dispSpd,
          kmh: Math.round(dispSpd * 3.6),
          battery: 100,
          lowBattery: false,
          criticalBattery: false,
          batteryDepleted: false,
          lean: 0,
          leanLimit: bcTel?.leanLimit ?? 0.31,
          crashRisk: 0,
          wheelie: 0,
          steerInput: 0,
          tucking: false,
          braking: false,
          crashPhase: hudCrashPhase,
          crashReason: c.reason,
          crashSide: c.side,
          crashElapsed: c.elapsed,
          recoverProgress: 0,
          modPreset: 'stock',
        }
        ctx.input.syncRideHud(ctx.ebikeState, 'bicycle')
      }
      ctx.actionButtonEl ??= document.querySelector<HTMLButtonElement>('.vehicle-action')
      // 躺地等起身时主按钮归仲裁器显示「起身」（电脑 Space / 手机点按），其余倒地阶段收起
      if (ctx.actionButtonEl && knockdown.phase !== 'mashing') ctx.actionButtonEl.hidden = true
    } else if (ctx.rides.rideKind === 'bike') {
      ctx.bicycleRig.root.visible = false
      ctx.ebikeRig.root.visible = true
      ctx.ebikeState ??= ctx.ebikeFx.step(
        0,
        {
          speed: ctx.rides.speed,
          heading: ctx.rides.heading,
          lean: ctx.rides.lean,
          steerInput: ctx.rides.steerInput,
          braking: false,
          obstacle: '',
          allowAutoCrash: false,
        },
        ctx.ZERO_RIDE_INPUT,
      )
      if (dt > 0 && ctx.ebikeMountElapsed < bikeConfig.mountDuration)
        ctx.ebikeMountElapsed = Math.min(bikeConfig.mountDuration, ctx.ebikeMountElapsed + Math.min(0.12, dt))
      const u = THREE.MathUtils.clamp(ctx.ebikeMountElapsed / bikeConfig.mountDuration, 0, 1),
        mountBlend = u * u * (3 - 2 * u)
      applyEbikeVisualAndRider({
        figure: ctx.figure,
        joints: ctx.riderJoints,
        rig: ctx.ebikeRig,
        basePos: ctx.figure.position,
        heading: visHeading,
        groundPitch: ridePitch,
        snapMountBlend: mountBlend,
        mountStartPos: ctx.ebikeMountStartPos,
        mountStartYaw: ctx.ebikeMountStartYaw,
        mountStartRot: ctx.ebikeMountStartRot,
        fx: ctx.ebikeFx,
        state: ctx.ebikeState,
        dt,
        night: env.night,
        supportY: (sx, sz, refY) => ctx.supportAt(sx, sz, refY)?.y ?? refY,
      })
      if (ctx.ebikeState.crashPhase === 'none') ctx.applyGripPose(ctx.ebikeRig.frontAssembly, mountBlend)
      ctx.input.syncRideHud(ctx.ebikeState, 'bike')
    } else {
      ctx.ebikeRig.root.visible = false
      ctx.bicycleRig.root.visible = true
      const cdt = Math.min(0.12, Math.max(0, dt))
      if (cdt > 0) {
        ctx.bicyclePedalPhase = (ctx.bicyclePedalPhase + (ctx.rides.speed / 0.33) * cdt * 0.48) % (Math.PI * 2)
        if (ctx.bicyclePedalPhase < 0) ctx.bicyclePedalPhase += Math.PI * 2
      }
      const bcTel = ctx.rides.ebikeTelemetry
      const totalLean = THREE.MathUtils.clamp(bcTel?.lean ?? ctx.rides.lean, -0.62, 0.62)
      const totalWheelie = bcTel?.wheelie ?? 0
      ctx.bicycleRig.update({
        pos: ctx.figure.position,
        heading: visHeading,
        groundPitch: ridePitch,
        lean: totalLean,
        wheelie: totalWheelie,
        steerInput: ctx.rides.steerInput,
        speed: ctx.rides.speed,
        pedalPhase: ctx.bicyclePedalPhase,
        kickstandDown: !!bcTel?.kickstandDown,
        dt: cdt,
      })
      ctx.bicycleRig.seatAnchor.getWorldPosition(ctx._seatTmp)
      if (dt > 0 && ctx.ebikeMountElapsed < bikeConfig.mountDuration)
        ctx.ebikeMountElapsed = Math.min(bikeConfig.mountDuration, ctx.ebikeMountElapsed + Math.min(0.12, dt))
      const mu = THREE.MathUtils.clamp(ctx.ebikeMountElapsed / bikeConfig.mountDuration, 0, 1),
        mountBlend = mu * mu * (3 - 2 * mu)
      const swing = mountBlend < 1 ? Math.sin(mountBlend * Math.PI) : 0
      if (mountBlend < 1) {
        ctx.figure.position.set(
          THREE.MathUtils.lerp(ctx.ebikeMountStartPos.x, ctx._seatTmp.x, mountBlend),
          THREE.MathUtils.lerp(ctx.ebikeMountStartPos.y, ctx._seatTmp.y, mountBlend) + swing * 0.18,
          THREE.MathUtils.lerp(ctx.ebikeMountStartPos.z, ctx._seatTmp.z, mountBlend),
        )
        ctx.figure.rotation.set(
          0,
          ctx.ebikeMountStartYaw + shortestAngle(ctx.ebikeMountStartYaw, visHeading) * mountBlend,
          -swing * 0.1,
          'YXZ',
        )
      } else {
        ctx.figure.position.copy(ctx._seatTmp)
        ctx.figure.rotation.set(ridePitch * 0.45 + totalWheelie * 0.78, visHeading, totalLean * 0.92, 'YXZ')
      }
      const idleRaw = (0.35 - Math.abs(ctx.rides.speed)) / 0.35
      const idleT = bcTel?.kickstandDown ? 1 : THREE.MathUtils.clamp(idleRaw, 0, 1)
      ctx.bicycleFootWeight = THREE.MathUtils.damp(ctx.bicycleFootWeight, idleT * idleT * (3 - 2 * idleT), 10, cdt)
      const [tlPedal, slPedal] = solveBicyclePedalIK(ctx.bicyclePedalPhase)
      const [trPedal, srPedal] = solveBicyclePedalIK(ctx.bicyclePedalPhase + Math.PI)
      const wheelieFactor = THREE.MathUtils.clamp(totalWheelie / 0.62, 0, 1.25)
      const leanRatio = THREE.MathUtils.clamp(totalLean / 0.56, -1.2, 1.2)
      const cadenceSway =
        (1 - ctx.bicycleFootWeight) *
        Math.sin(ctx.bicyclePedalPhase) *
        0.035 *
        THREE.MathUtils.clamp(Math.abs(ctx.rides.speed) / 2.5, 0, 1)
      const kneeFlareL = leanRatio > 0.25 ? -(leanRatio - 0.25) * 0.34 * (1 - ctx.bicycleFootWeight) : 0
      const kneeFlareR = leanRatio < -0.25 ? (-leanRatio - 0.25) * 0.34 * (1 - ctx.bicycleFootWeight) : 0
      const spdRatio = Math.max(0, ctx.rides.speed) / 5.0
      const bTargets: Record<RiderJointName, [number, number, number]> = {
        Hips: [0, 0, 0],
        Torso: [
          -0.14 - spdRatio * 0.08 + wheelieFactor * 0.22,
          cadenceSway * 0.5 - ctx.rides.steerInput * 0.06,
          cadenceSway + leanRatio * 0.22,
        ],
        Head: [0.05 - wheelieFactor * 0.26, -ctx.rides.steerInput * 0.2, -leanRatio * 0.48],
        ArmL: [0.86 + ctx.rides.steerInput * 0.14 + wheelieFactor * 0.18, -ctx.rides.steerInput * 0.12, -0.03],
        ArmR: [0.86 - ctx.rides.steerInput * 0.14 + wheelieFactor * 0.18, -ctx.rides.steerInput * 0.12, 0.03],
        ForearmL: [0.32 + wheelieFactor * 0.32, 0, 0],
        ForearmR: [0.32 + wheelieFactor * 0.32, 0, 0],
        ThighL: [
          THREE.MathUtils.lerp(tlPedal, 0.52, ctx.bicycleFootWeight) - wheelieFactor * 0.12,
          0,
          THREE.MathUtils.lerp(kneeFlareL, -0.2, ctx.bicycleFootWeight),
        ],
        ThighR: [trPedal - wheelieFactor * 0.12, 0, kneeFlareR],
        ShinL: [THREE.MathUtils.lerp(slPedal, -0.5, ctx.bicycleFootWeight) + wheelieFactor * 0.1, 0, 0],
        ShinR: [srPedal + wheelieFactor * 0.1, 0, 0],
      }
      for (const name of RIDER_JOINT_NAMES) {
        const j = ctx.riderJoints[name]
        if (!j) continue
        const [tx, ty, tz] = bTargets[name]
        if (mountBlend < 1) {
          const from = ctx.ebikeMountStartRot.get(name) ?? [0, 0, 0]
          j.rotation.set(
            THREE.MathUtils.lerp(from[0], tx, mountBlend),
            THREE.MathUtils.lerp(from[1], ty, mountBlend),
            THREE.MathUtils.lerp(from[2], tz, mountBlend),
          )
        } else j.rotation.set(tx, ty, tz)
      }
      if (swing > 1e-4) {
        if (ctx.riderJoints.ThighR) {
          ctx.riderJoints.ThighR.rotation.x += swing * 0.35
          ctx.riderJoints.ThighR.rotation.z -= swing * 0.55
        }
        if (ctx.riderJoints.ShinR) ctx.riderJoints.ShinR.rotation.x -= swing * 0.3
        if (ctx.riderJoints.Torso) ctx.riderJoints.Torso.rotation.x -= swing * 0.14
      }
      ctx.ebikeState = {
        vehicleType: 'normal',
        vehicleLabel: '单车',
        vehicleBadge: '单车',
        gear: bcTel?.gear ?? ctx.rides.ebikeGear,
        gearCount: bcTel?.gearCount ?? 3,
        gearLabel: bcTel?.gearLabel ?? '2挡',
        gearHint: bcTel?.gearHint ?? '巡航',
        maxKmh: bcTel?.maxKmh ?? 21,
        speed: ctx.rides.speed,
        kmh: Math.round(Math.abs(ctx.rides.speed) * 3.6),
        battery: 100,
        lowBattery: false,
        criticalBattery: false,
        batteryDepleted: false,
        lean: totalLean,
        leanLimit: bcTel?.leanLimit ?? 0.48,
        leanRateDegPerSec: bcTel?.leanRateDegPerSec,
        mandatoryFallLeanRad: bcTel?.mandatoryFallLeanRad,
        effectiveFallLeanRad: bcTel?.effectiveFallLeanRad,
        leanDangerRatio: bcTel?.leanDangerRatio,
        crashRisk: bcTel?.crashRisk ?? 0,
        wheelieTip: bcTel?.wheelieTip,
        wheelie: totalWheelie,
        steerInput: ctx.rides.steerInput,
        tucking: bcTel?.tucking ?? false,
        braking: bcTel?.braking ?? false,
        parkLocked: false,
        kickstandDown: bcTel?.kickstandDown ?? false,
        headlight: 'off',
        hazard: false,
        turnSignal: 'off',
        crashPhase: 'none',
        crashReason: '',
        crashSide: 1,
        crashElapsed: 0,
        recoverProgress: 0,
        modPreset: 'stock',
      }
      ctx.input.syncRideHud(ctx.ebikeState, 'bicycle')
    }
  } else if (!ctx.rides?.boat) {
    if (!ctx.carRollaway) ctx.releaseDynamicCar()
    ctx.releaseDynamicBike()
    ctx.input.syncRideHud(null, null)
    if (knockdown.isDown) {
      const sup =
        ctx.sim.sampleKnockdownGround(pos.x, pos.z, footY) ??
        ctx.sim.groundSurface(pos.x, pos.z, footY) ??
        ctx.supportAt(pos.x, pos.z, footY)
      const gy =
        !ctx.launch?.air && sup && Math.abs(sup.y - footY) <= 0.6 ? ctx.visualFloorAt(pos.x, pos.z, sup.y) : footY
      knockdown.applyPose(
        ctx.figure,
        ctx.riderJoints,
        {x: pos.x, y: gy, z: pos.z},
        ctx.launch?.air ? undefined : (wx, wz) => ctx.sampleKnockdownY(wx, wz, gy),
      )
      ctx.actionButtonEl ??= document.querySelector<HTMLButtonElement>('.vehicle-action')
      if (ctx.actionButtonEl && knockdown.phase !== 'mashing') ctx.actionButtonEl.hidden = true
    } else if (ctx.standUpSession) {
      const sup =
        ctx.sim.groundSurface(ctx.standUpSession.x, ctx.standUpSession.z, ctx.standUpSession.y) ??
        ctx.supportAt(ctx.standUpSession.x, ctx.standUpSession.z, ctx.standUpSession.y)
      const gy =
        sup && Math.abs(sup.y - ctx.standUpSession.y) <= 0.6
          ? ctx.visualFloorAt(ctx.standUpSession.x, ctx.standUpSession.z, sup.y)
          : ctx.standUpSession.y
      applyStandUpAnimation(
        ctx.figure,
        ctx.riderJoints,
        ctx.standUpSession.elapsed / ctx.standUpSession.duration,
        ctx.standUpSession.side,
        ctx.standUpSession.x,
        gy,
        ctx.standUpSession.z,
        ctx.standUpSession.startYaw,
        ctx.standUpSession.targetYaw,
      )
      ctx.actionButtonEl ??= document.querySelector<HTMLButtonElement>('.vehicle-action')
      if (ctx.actionButtonEl) ctx.actionButtonEl.hidden = true
    } else if (ctx.pickupSession) {
      const sup = ctx.sim.groundSurface(pos.x, pos.z, footY) ?? ctx.supportAt(pos.x, pos.z, footY)
      const gy = sup && Math.abs(sup.y - footY) <= 0.6 ? ctx.visualFloorAt(pos.x, pos.z, sup.y) : footY
      applyPickupBikeAnimation(
        ctx.figure,
        ctx.riderJoints,
        ctx.pickupSession.elapsed / ctx.pickupSession.duration,
        {x: pos.x, y: gy, z: pos.z},
        ctx.facing,
        ctx.pickupSession.rec,
      )
      ctx.actionButtonEl ??= document.querySelector<HTMLButtonElement>('.vehicle-action')
      if (ctx.actionButtonEl) {
        ctx.actionButtonEl.hidden = false
        ctx.actionButtonEl.textContent = ctx.pickupSession.rec.kind === 'bicycle' ? '正在扶起单车' : '正在扶起电动车'
      }
    } else if (ctx.swim?.applyPose(pos.x, pos.z, ctx.facing)) {
      poseLift = 0
    } else if (ctx.swim?.phase === 'wading') {
      const wadeBed = ctx.swim.getSnapshot().bedY
      const liveMinY = ctx.liveSoleLocalY()
      const animLift = Math.max(ctx.soleOffset, -liveMinY)
      poseLift = animLift - ctx.soleOffset
      ctx.figure.position.y = (Number.isFinite(wadeBed) ? wadeBed : footY - cfg.skin) + ctx.soleOffset + poseLift
      ctx.rides?.park(ctx.figure.position)
    } else {
      const liveMinY = ctx.liveSoleLocalY()
      const animLift = Math.max(ctx.soleOffset, -liveMinY)
      const surf = ctx.grounded || Math.abs(ctx.velocity) < 0.05 ? ctx.sim.groundSurface(pos.x, pos.z, footY) : null
      const rawBase = surf && Math.abs(surf.y - (footY - cfg.skin)) <= 0.14 ? surf.y : footY - cfg.skin
      const baseY = ctx.grounded || Math.abs(ctx.velocity) < 0.05 ? ctx.visualFloorAt(pos.x, pos.z, rawBase) : rawBase
      poseLift = ctx.grounded || Math.abs(ctx.velocity) < 0.05 ? animLift - ctx.soleOffset : 0
      ctx.figure.position.y = baseY + ctx.soleOffset + poseLift
      ctx.rides?.park(ctx.figure.position)
      const dismountDone =
        ctx.ridePose.applyDismount(ctx.figure.position, ctx.facing, dt) ||
        ctx.driverPose.applyDismount(ctx.figure.position, ctx.facing, dt)
      if (dismountDone) {
        ctx.restoreFootLocomotion()
        if (ctx.camHoldBlend > 0) ctx.holdLayer.apply(ctx.camHoldBlend, ctx.holdAim)
      }
      if (!ctx.rides?.boat && ctx.boatLandElapsed < ctx.BOAT_LAND_DUR) {
        if (dt > 0) ctx.boatLandElapsed = Math.min(ctx.BOAT_LAND_DUR, ctx.boatLandElapsed + Math.min(0.12, dt))
        const u = Math.min(1, ctx.boatLandElapsed / ctx.BOAT_LAND_DUR),
          t = u * u * (3 - 2 * u)
        ctx.figure.position.lerpVectors(ctx.boatLandFrom, ctx.figure.position, t)
        ctx.figure.position.y += Math.sin(t * Math.PI) * 0.1
        ctx.figure.rotation.y = ctx.boatLandYaw + shortestAngle(ctx.boatLandYaw, ctx.facing) * t
      }
    }
  }
  if (presentCamera) presentCamera(() => ctx.followCamera(dt, snap, poseLift))
  else ctx.followCamera(dt, snap, poseLift)
}

export function followCamera(ctx: WalkCtx, dt: number, snap: boolean, poseLift: number) {
  if (dt > 0 && knockdown.cameraShake > 0.005) ctx.dutyKnockdownShakePhase += Math.min(0.12, dt) * 42
  if (dt > 0 && ctx.bikeTipShake > 0.002) {
    ctx.bikeTipShake = Math.max(0, ctx.bikeTipShake - 2.4 * Math.min(0.12, dt))
    ctx.bikeTipShakePhase += Math.min(0.12, dt) * 38
  }
  const kdShake = knockdown.cameraShake
  const tipShakeYaw = ctx.bikeTipShake > 0.002 ? Math.sin(ctx.bikeTipShakePhase) * ctx.bikeTipShake * 0.015 : 0
  const tipShakePitch = ctx.bikeTipShake > 0.002 ? Math.cos(ctx.bikeTipShakePhase * 1.2) * ctx.bikeTipShake * 0.01 : 0
  const shakeYaw =
    (ctx.rides?.car && ctx.carShake > 0.01 ? Math.sin(ctx.carShakePhase) * ctx.carShake * 0.018 : 0) +
    (kdShake > 0.005 ? Math.sin(ctx.dutyKnockdownShakePhase) * kdShake * 0.024 : 0) +
    tipShakeYaw
  const shakePitch =
    (ctx.rides?.car && ctx.carShake > 0.01 ? Math.cos(ctx.carShakePhase * 1.3) * ctx.carShake * 0.012 : 0) +
    (kdShake > 0.005 ? Math.cos(ctx.dutyKnockdownShakePhase * 1.25) * kdShake * 0.016 : 0) +
    tipShakePitch
  // Pause third-person follow camera while story shots or ticket handover closeup owns the camera.
  const externalCam = ctx.isExternalCameraActive()
  if (externalCam) {
    ctx.wasCameraExternal = true
    return
  }
  if (ctx.wasCameraExternal) {
    ctx.wasCameraExternal = false
    if (Math.abs(ctx.camera.fov - ctx.lastFollowFov) > 0.1) {
      ctx.camera.fov = ctx.lastFollowFov
      ctx.camera.updateProjectionMatrix()
    }
    snap = true
  } else {
    ctx.lastFollowFov = ctx.camera.fov
  }
  // IDOK-178: 第一人称只在落地步行时生效，骑车/开车/坐船一律回到第三人称，免得镜头钻进车壳。
  const onFoot = !ctx.rides?.bike && !ctx.rides?.car && !ctx.rides?.boat,
    blend = onFoot && ctx.viewBlend !== null ? ctx.viewBlend : 0
  const firstPerson = (isFirstPerson() || blend >= 1) && onFoot
  const swimSnapForCam = ctx.swim?.getSnapshot()
  // `figure.position.y` sits at chest pivot (`H_PIVOT = 1.02`) during surface/diving swim.
  // Keep surface focus above `waterY + camRadius` (~waterY + 0.48 m) across tread & strokes and strip wave bob
  // so forward swimming never grazes Rapier's water-surface collider or flickers 3rd <-> 1st <-> underwater.
  const swimLowerFocus =
    swimSnapForCam?.phase === 'diving'
      ? 1.32
      : swimSnapForCam?.phase === 'surface'
        ? swimSnapForCam.stroke === 'tread'
          ? 0.6
          : 0.8
        : 0
  const camYaw = ctx.yaw + shakeYaw,
    camPitch = ctx.pitch + shakePitch + knockdown.cameraPitchBias,
    lowerFocus = ctx.combat.f.down ? 0.72 : swimLowerFocus
  // Open-stairwell blend: pull the arm in with the blend so its collision ray never reaches the well lip or the slab over
  // the landing; a clamp kicking in or letting go mid-blend is a visible camera jump.
  // IDOK-696: on the figure itself the camera bobbed with every breath and the whole ground crawled on screen.
  // Pull the swimming camera smoothly into close-medium range so surface stroke, breathing, wake, and underwater bubbles read clearly.
  const desiredSwimCap = swimSnapForCam?.phase === 'diving' ? 3.4 : swimSnapForCam?.phase === 'surface' ? 4.1 : ctx.arm
  ctx.swimArmCap = snap
    ? desiredSwimCap
    : THREE.MathUtils.damp(ctx.swimArmCap, desiredSwimCap, 6, Math.min(0.1, Math.max(0, dt)))
  const baseWalkArm = Math.min(ctx.arm, ctx.swimArmCap)
  ctx.camAnchor.copy(ctx.figure.position)
  ctx.camAnchor.y -= poseLift
  if (swimSnapForCam?.phase === 'surface') ctx.camAnchor.y -= swimSnapForCam.bobOffset
  ctx.rig.update(
    ctx.camera,
    ctx.camAnchor,
    camYaw,
    camPitch,
    (baseWalkArm +
      ctx.ridePose.cameraArm(!!ctx.rides?.bike, dt, snap) +
      ctx.driverPose.cameraArm(!!ctx.rides?.car, dt, snap) +
      (ctx.rides?.car ? ctx.carSpeedArm : 0)) *
      (1 - blend) ** 2,
    dt,
    snap,
    !!ctx.rides?.car,
    firstPerson,
    lowerFocus,
    onFoot && ctx.viewBlend === null,
    ctx.swim?.getUnderwaterCameraFloorY(),
    ctx.swim?.getSurfaceCameraWaterY(),
  )
  if (ctx.sim.clampCamera(ctx.camAnchor, ctx.camera.position, firstPerson ? 0.18 : cfg.camRadius) && !firstPerson) {
    ctx.camera.lookAt(ctx.rig.focus)
  }
  // Open stairwells (小香港, 十字街): ease the third-person camera into the eyes by foot depth, no second rig pass.
  if (!firstPerson && blend > 0) {
    ctx.blendFrom.copy(ctx.camera.position)
    ctx.blendTurn.copy(ctx.camera.quaternion)
    placeFirstPersonCamera(ctx.camera, ctx.camAnchor, camYaw, camPitch, lowerFocus)
    ctx.blendEye.copy(ctx.camera.quaternion)
    ctx.camera.position.lerpVectors(ctx.blendFrom, ctx.camera.position, blend)
    ctx.camera.quaternion.copy(ctx.blendTurn).slerp(ctx.blendEye, blend)
  }
  // 只在切换的那一下动 figure.visible，不每帧覆盖拍照模式「隐藏人物」、商店展台等别处的设定。
  // 游泳贴岸时若防穿墙把镜头挤进 0.62m 内才隐去人物，退回 >0.96m 后恢复（滞回防闪烁）。
  let swimNearClip = false
  if (ctx.inDeepSwim() && !firstPerson && !snap) {
    const camDist = ctx.camera.position.distanceTo(ctx.rig.focus)
    const prevClip = swimNearClipByCtx.get(ctx) ?? false
    swimNearClip = prevClip ? camDist < 0.96 : camDist < 0.62
  }
  swimNearClipByCtx.set(ctx, swimNearClip)
  const hideAvatar = (firstPerson || blend > 0.8 || swimNearClip) && !ctx.cigarette.active
  if (hideAvatar !== ctx.firstPersonHidden) {
    ctx.firstPersonHidden = hideAvatar
    ctx.figure.visible = ctx.active && !hideAvatar
  }
}

export function boatClearance(ctx: WalkCtx) {
  const freeClear = ctx.rides?.boatClearance(ctx.figure, ctx.skinned)
  if (freeClear) return freeClear
  const boat = ctx.rides?.boat
  if (!boat) return null
  ctx.figure.updateMatrixWorld(true)
  ctx.skinned?.skeleton.update()
  const roof = new THREE.Box3().setFromObject(boat, true).max.y,
    head = passengerTop(ctx.figure)
  let underside = Infinity
  for (const along of [-2.3, -1, 0, 1, 2.3])
    for (const across of [-1, 0, 1]) {
      const point = boat.localToWorld(new THREE.Vector3(across, 0, along)),
        deck = ctx.sim.surface(point.x, point.z, 'deck')
      if (deck) underside = Math.min(underside, deck.y - (deck.thin ? 0.6 : look.bridgeDepth))
    }
  return {kind: boat.name, head, roof, underside, clearance: underside - Math.max(head, roof)}
}

export function sit(ctx: WalkCtx) {
  ctx.stopLocomotionActions()
  ctx.bankLean = ctx.strideLean = 0
  ctx.wasBike = false
  if (ctx.traveller) ctx.traveller.rotation.set(0, 0, 0)
  ctx.ridePose.reset()
  for (const side of ['L', 'R'] as const)
    for (const [part, value] of Object.entries({Thigh: 1.25, Shin: -1.4, Arm: 0.9, Forearm: 0.35})) {
      const joint = ctx.riderJoints[(part + side) as keyof RiderJoints]
      if (joint) joint.rotation.x = value
    }
}
