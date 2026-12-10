// biome-ignore-all lint/complexity/useOptionalChain: moved verbatim from walk/index.ts (IDOK-1128)
// biome-ignore-all lint/correctness/noUnusedVariables: moved verbatim from walk/index.ts (IDOK-1128)
// Walker control step, presentation after the physics substeps: stand-up, car roll-away, car and e-bike rider poses, foot locomotion clips (moved from walk/index.ts tickWalk, IDOK-1128).
import {clearAvatarPose} from './avatar-rig'
import {avatar} from '../look/avatar'
import {shortestAngle} from './rider-anim'
import {walkConfig as cfg, EBIKE_SHARED_MAX_KMH} from './config'
import * as THREE from 'three'
import {notifyDismountBlocked} from './ride'
import {resolveTwoWheelTransition, computeParkedRoll} from './ebike-state-coupling'
import {stepCarRollaway} from './car-gearbox'
import {env} from '../look/time'
import type {ExternalEbikeTelemetry} from './ebike-fx'
import {knockdown, type KnockdownSnapshot} from './knockdown'
import {isFirstPerson} from './view-mode'
import type {VehicleRideControlInput} from '../ui/vehicle-controls'
import type {StaminaTier, StaminaSnapshot} from './stamina'
import type {WalkCtx} from './walker-ctx'
import {nearestShopPhrase} from '../game/shops'

export function presentStandUp(ctx: WalkCtx, clampedFrameDt: number): boolean {
  if (ctx.standUpSession) {
    ctx.standUpSession.elapsed += clampedFrameDt
    if (ctx.standUpSession.elapsed >= ctx.standUpSession.duration) {
      ctx.facing = ctx.standUpSession.targetYaw
      ctx.standUpSession = null
      ctx.figure.rotation.x = ctx.figure.rotation.z = 0
      clearAvatarPose(ctx.figure)
      ctx.restoreFootLocomotion(avatar.clips.idle)
    }
  } else if (ctx.pickupSession) {
    ctx.pickupSession.elapsed += clampedFrameDt
    const p = ctx.sim.body.translation()
    const goalYaw = Math.atan2(p.x - ctx.pickupSession.rec.x, p.z - ctx.pickupSession.rec.z) + avatar.yaw
    ctx.facing += shortestAngle(ctx.facing, goalYaw) * Math.min(1, 12 * clampedFrameDt)
    if (ctx.pickupSession.elapsed >= ctx.pickupSession.duration) {
      const rec = ctx.pickupSession.rec
      const curFootY = p.y - cfg.height / 2
      let spot = ctx.sim.findLocalMount(p.x, curFootY, p.z, rec.x, rec.y, rec.z)
      if (!spot.ok) {
        const pullCandidates: [number, number][] = [
          [THREE.MathUtils.lerp(rec.x, p.x, 0.45), THREE.MathUtils.lerp(rec.z, p.z, 0.45)],
          [THREE.MathUtils.lerp(rec.x, p.x, 0.9), THREE.MathUtils.lerp(rec.z, p.z, 0.9)],
        ]
        for (const rad of [0.6, 1.0, 1.45]) {
          for (let a = 0; a < 8; a++) {
            const ang = (a * Math.PI) / 4
            pullCandidates.push([rec.x + Math.cos(ang) * rad, rec.z + Math.sin(ang) * rad])
          }
        }
        for (const [cx, cz] of pullCandidates) {
          const rawCy = ctx.supportAt(cx, cz, curFootY)?.y ?? curFootY
          const cy = Math.abs(rawCy - curFootY) <= 1.2 ? rawCy : curFootY
          if (ctx.sim.pathBlocked(rec.x, rec.z, cx, cz, cy + 0.5)) continue
          spot = ctx.sim.findLocalMount(p.x, curFootY, p.z, cx, cy, cz)
          if (spot.ok) break
        }
      }
      ctx.pickupSession = null
      ctx.figure.rotation.x = ctx.figure.rotation.z = 0
      clearAvatarPose(ctx.figure)
      ctx.restoreFootLocomotion(avatar.clips.idle)
      if (!spot.ok) {
        notifyDismountBlocked('这里太窄了，换个方向再扶车')
        return true
      }
      const {x: rx, bikeY: ry, z: rz} = spot
      const completed = resolveTwoWheelTransition(ctx.twoWheelOp, {type: 'pickup_complete', kind: rec.kind}).state
      ctx.twoWheelOp = completed
      ctx.removeDownedHazard(rec)
      ctx.ebikeAudio.playPickupComplete()
      if (!ctx.verify || ctx.kickstandStrict || ctx.stuntMode) {
        const upMsg = rec.kind === 'bike' ? '电动车已扶起，侧撑已放好' : '单车已扶起'
        window.dispatchEvent(new CustomEvent('walk:toast', {detail: {text: upMsg, ms: 1600}}))
      }
      const restRoll = computeParkedRoll(false, 0, rec.kind === 'bike' && completed.kickstandDown)
      if (ctx.rides) {
        ctx.rides.relocateParkedBike(rec.mesh, rx, ry, rz, rec.yaw, restRoll, {
          parkLocked: completed.parkLocked,
          kickstandDown: completed.kickstandDown,
        })
      } else {
        rec.mesh.userData.downed = false
        rec.mesh.position.set(rx, ry, rz)
        rec.mesh.rotation.set(0, rec.yaw, restRoll, 'YXZ')
      }
      ctx.downedBikes.delete(rec)
      if (!ctx.verify || ctx.stuntMode) {
        window.dispatchEvent(
          new CustomEvent('walk:toast', {
            detail: {
              text: `${rec.kind === 'bicycle' ? '单车' : '电动车'}已扶正立好边撑，按 F 上车`,
              ms: 2000,
            },
          }),
        )
      }
    }
  }
  return false
}

export function presentCarRollaway(ctx: WalkCtx, clampedFrameDt: number) {
  if (ctx.carRollaway && !ctx.rides?.car) {
    const rs = ctx.carRollaway.sim
    const pCur = ctx.sim.body.translation()
    const stopReason = stepCarRollaway(rs, clampedFrameDt, {
      segmentBlocked: (x0, z0, x1, z1, y) => ctx.sim.pathBlocked(x0, z0, x1, z1, y),
      isWet: (x, z) => ctx.sim.wet(x, z),
      supportY: (x, z, refY) => ctx.carTreadAt(x, z, refY)?.y ?? null,
      playerPos: () => ({x: pCur.x, z: pCur.z}),
    })
    ctx.carRollaway.mesh.position.set(rs.x, rs.y, rs.z)
    ctx.carRollaway.mesh.rotation.set(rs.pitch, rs.heading, 0, 'YXZ')
    ctx.carRollaway.beepTimer += clampedFrameDt
    if (ctx.carRollaway.beepTimer >= 0.34) {
      ctx.carRollaway.beepTimer = 0
      ctx.ebikeAudio.playCarRollawayBeep()
    }
    ctx.carRig.update({
      pos: ctx._rigPosTmp.set(rs.x, rs.y, rs.z),
      heading: rs.heading,
      groundPitch: rs.pitch,
      speed: rs.speed,
      steerInput: 0,
      braking: false,
      reversing: rs.speed < -0.05 || rs.plan === 'creep_rev',
      handbrake: false,
      headlight: env.night >= 0.45 ? 'low' : 'off',
      night: env.night,
      engineRunning: rs.plan === 'creep_fwd' || rs.plan === 'creep_rev',
      hazard: true,
      dt: clampedFrameDt,
    })
    if (stopReason) {
      if (rs.impactTriggered) ctx.carRig.triggerImpact(0.16)
      const phase = stopReason === 'epb' ? 'epb' : 'stop'
      ctx.settleCarRollaway(phase)
      if (!ctx.verify || ctx.stuntMode) {
        const msg = stopReason === 'epb' ? '电子驻车已自动介入并挂入 P 挡' : '溜车已受阻停住，已自动挂入 P 挡'
        window.dispatchEvent(new CustomEvent('walk:toast', {detail: {text: msg, ms: 2200}}))
      }
    }
  }
}

export function presentCarRide(
  ctx: WalkCtx,
  keys: {right: number; forward: number; run: boolean; crouch: boolean; jump: boolean; ascend: boolean; dive: boolean},
  clampedFrameDt: number,
) {
  if (ctx.wasCar && ctx.rides?.car) {
    const curSpd = ctx.rides.speed
    ctx.lastCarBraking =
      (keys.forward < -0.05 && curSpd > 0.25) || (Math.abs(curSpd) < Math.abs(ctx.prevCarSpeed) - 0.04 && curSpd > 0.35)
    if (ctx.bikeObstacle && ctx.bikeObstacle !== ctx.prevCarObstacle && Math.abs(ctx.prevCarSpeed) > 2.0) {
      ctx.carRig.triggerImpact(Math.min(2.2, Math.abs(ctx.prevCarSpeed) * 0.18 + 0.35))
    }
    ctx.prevCarSpeed = curSpd
    ctx.prevCarObstacle = ctx.bikeObstacle
    ctx.carAudio.update({
      engineOn: ctx.carGearbox.engineRunning,
      selector: ctx.carGearbox.strict
        ? ctx.carGearbox.selector
        : curSpd < -0.05
          ? 'R'
          : Math.abs(curSpd) < 0.2 && keys.forward <= 0.05
            ? 'N'
            : 'D',
      rpm: ctx.rides.carTelemetry?.rpm ?? 800,
      speedMs: curSpd,
      throttle: keys.forward,
      braking: ctx.lastCarBraking,
      dt: clampedFrameDt,
    })
  }
}

export function presentBikeRide(
  ctx: WalkCtx,
  clampedFrameDt: number,
  rideCtrl: VehicleRideControlInput,
  keys: {right: number; forward: number; run: boolean; crouch: boolean; jump: boolean; ascend: boolean; dive: boolean},
  dt: number,
) {
  if (ctx.wasBike && ctx.rides?.bike) {
    const p = ctx.sim.body.translation()
    const refY = p.y - cfg.height / 2
    const allowAutoCrash = ctx.autoCrashOverride ?? (!ctx.verify || ctx.stuntMode)
    if (ctx.crashSession) {
      ctx.rides.stop()
      ctx.crashSession.elapsed += clampedFrameDt
      if (ctx.crashSession.slideSpeed > 0.05 && clampedFrameDt > 0) {
        const fwdX = -Math.sin(ctx.crashSession.heading),
          fwdZ = -Math.cos(ctx.crashSession.heading)
        const sideX = Math.cos(ctx.crashSession.heading) * ctx.crashSession.side,
          sideZ = -Math.sin(ctx.crashSession.heading) * ctx.crashSession.side
        const bStep = ctx.crashSession.slideSpeed * 0.34 * clampedFrameDt
        const rStep = ctx.crashSession.slideSpeed * 0.76 * clampedFrameDt
        const curBx = ctx.crashSession.bikeOriginX + ctx.crashSession.bikeSlideX,
          curBz = ctx.crashSession.bikeOriginZ + ctx.crashSession.bikeSlideZ
        const nextBx = ctx.crashSession.bikeSlideX + fwdX * bStep + sideX * bStep * 0.42
        const nextBz = ctx.crashSession.bikeSlideZ + fwdZ * bStep + sideZ * bStep * 0.42
        let moved = false
        if (
          ctx.canPlaceCrashOffset(
            ctx.crashSession.bikeOriginX + nextBx,
            ctx.crashSession.bikeOriginZ + nextBz,
            refY,
            curBx,
            curBz,
          )
        ) {
          ctx.crashSession.bikeSlideX = nextBx
          ctx.crashSession.bikeSlideZ = nextBz
          moved = true
        }
        const curRx = ctx.crashSession.bikeOriginX + ctx.crashSession.riderOffsetX,
          curRz = ctx.crashSession.bikeOriginZ + ctx.crashSession.riderOffsetZ
        const nextRx = ctx.crashSession.riderOffsetX + fwdX * rStep - sideX * rStep * 0.62
        const nextRz = ctx.crashSession.riderOffsetZ + fwdZ * rStep - sideZ * rStep * 0.62
        if (
          ctx.canPlaceCrashOffset(
            ctx.crashSession.bikeOriginX + nextRx,
            ctx.crashSession.bikeOriginZ + nextRz,
            refY,
            curRx,
            curRz,
          )
        ) {
          ctx.crashSession.riderOffsetX = nextRx
          ctx.crashSession.riderOffsetZ = nextRz
          moved = true
        }
        ctx.crashSession.slideSpeed = moved ? Math.max(0, ctx.crashSession.slideSpeed - 8.5 * clampedFrameDt) : 0
        if (ctx.crashSession.slideSpeed < 0.15) ctx.crashSession.slideSpeed = 0
      }
    } else if (ctx.rides.rideKind === 'bike') {
      if (rideCtrl.cycleMod) {
        if (ctx.ebikeFx.vehicleType === 'shared') {
          window.dispatchEvent(
            new CustomEvent('walk:toast', {
              detail: {text: `共享电动车不支持改装，去${nearestShopPhrase('ebike')}购置专属电摩吧`, ms: 2600},
            }),
          )
        } else {
          const prevPreset = ctx.ebikeFx.modPreset
          const nextPreset = ctx.ebikeFx.cycleModPreset(ctx.ebikeCyclePresets())
          if (nextPreset === prevPreset) {
            window.dispatchEvent(
              new CustomEvent('walk:toast', {
                detail: {
                  text:
                    ctx.rides.bikeOwnership === 'personal'
                      ? `这辆车还没有外观套装，去${nearestShopPhrase('ebike')}购买后可按 G 切换`
                      : '只有自己的电摩能切换已购外观套装',
                  ms: 2400,
                },
              }),
            )
          } else {
            ctx.ebikeRig.applyMods(
              ctx.ebikeFx.customMods ?? nextPreset,
              (ctx.mountedStaticBike?.userData.paint as number | undefined) ?? 0,
            )
            if (ctx.mountedStaticBike) ctx.mountedStaticBike.userData.modPreset = nextPreset
          }
        }
      }
      if (
        ctx.ebikeFx.vehicleType === 'shared' &&
        rideCtrl.wheelie &&
        (ctx.rides.ebikeTelemetry?.speed ?? 0) >= 1.5 &&
        performance.now() - ctx.sharedWheelieHintAt > 3200
      ) {
        ctx.sharedWheelieHintAt = performance.now()
        window.dispatchEvent(
          new CustomEvent('walk:toast', {
            detail: {
              text: `共享电动车限速 ${EBIKE_SHARED_MAX_KMH} km/h 且禁止翘头，去${nearestShopPhrase('ebike')}买个人电摩吧`,
              ms: 2600,
            },
          }),
        )
      }
      const rawTel = ctx.rides.ebikeTelemetry
      if (rawTel) {
        ctx.twoWheelOp = {
          ...ctx.twoWheelOp,
          parkLocked: rawTel.parkLocked,
          kickstandDown: rawTel.kickstandDown,
          headlight: rawTel.headlight,
          hazard: rawTel.hazard,
        }
        if (rawTel.parkLocked !== ctx.prevAudioPark) {
          ctx.ebikeAudio.playParkToggle(rawTel.parkLocked)
          ctx.prevAudioPark = rawTel.parkLocked
        }
        if (!rawTel.parkLocked && rawTel.gear !== ctx.prevAudioGear) {
          ctx.ebikeAudio.playGearShift(rawTel.gear, 'bike')
          ctx.prevAudioGear = rawTel.gear
        }
        if (rawTel.headlight !== ctx.prevAudioLight) {
          ctx.ebikeAudio.playLightSwitch(rawTel.headlight)
          ctx.prevAudioLight = rawTel.headlight
        }
        const blinkerActive = rawTel.hazard || rawTel.turnSignal !== 'off'
        if (blinkerActive && rawTel.blinkOn !== ctx.prevAudioBlink) ctx.ebikeAudio.playTurnRelay(rawTel.blinkOn)
        ctx.prevAudioBlink = blinkerActive ? rawTel.blinkOn : false
        if (rawTel.hornActive !== ctx.prevAudioHorn) {
          ctx.ebikeAudio.setHorn(rawTel.hornActive, 'bike')
          ctx.prevAudioHorn = rawTel.hornActive
        }
        ctx.ebikeAudio.updateContinuous({
          active: true,
          rideKind: 'bike',
          speed: rawTel.speed,
          throttle: keys.forward,
          braking: rawTel.braking,
          parked: rawTel.parkLocked || rawTel.kickstandDown,
          leanRisk: rawTel.leanDangerRatio,
          dt: clampedFrameDt,
        })
      }
      const extTel: ExternalEbikeTelemetry | undefined = rawTel
        ? {
            vehicleType: rawTel.vehicleType,
            isShared: rawTel.isShared,
            gear: rawTel.gear,
            gearCount: rawTel.gearCount,
            gearLabel: rawTel.gearLabel,
            gearHint: rawTel.gearHint,
            maxKmh: rawTel.maxKmh,
            battery: rawTel.batteryPct,
            lowBattery: rawTel.lowBattery,
            criticalBattery: rawTel.criticalBattery,
            batteryDepleted: rawTel.batteryDepleted,
            wheelie: rawTel.wheelie,
            longPitch: rawTel.longPitch,
            lean: rawTel.lean,
            leanLimit: rawTel.leanLimit,
            leanRateDegPerSec: rawTel.leanRateDegPerSec,
            mandatoryFallLeanRad: rawTel.mandatoryFallLeanRad,
            effectiveFallLeanRad: rawTel.effectiveFallLeanRad,
            leanDangerRatio: rawTel.leanDangerRatio,
            crashRisk: rawTel.crashRisk,
            wheelieTip: rawTel.wheelieTip,
            tucking: rawTel.tucking,
            braking: rawTel.braking,
            parkLocked: rawTel.parkLocked,
            kickstandDown: rawTel.kickstandDown,
            throttleBlockedByPark: rawTel.throttleBlockedByPark,
            parkWarnSeq: rawTel.parkWarnSeq,
            headlight: rawTel.headlight,
            taillight: rawTel.taillight,
            brakeLight: rawTel.brakeLight,
            turnSignal: rawTel.turnSignal,
            leftSignalLit: rawTel.leftSignalLit,
            rightSignalLit: rawTel.rightSignalLit,
            hazard: rawTel.hazard,
            blinkOn: rawTel.blinkOn,
            hornActive: rawTel.hornActive,
            hornSeq: rawTel.hornSeq,
            cruiseControl: rawTel.cruiseControl,
            cruiseTargetKmh: rawTel.cruiseTargetKmh,
          }
        : undefined
      ctx.ebikeState = ctx.ebikeFx.step(
        dt,
        {
          speed: ctx.rides.speed,
          heading: ctx.rides.heading,
          lean: ctx.rides.lean,
          steerInput: ctx.rides.steerInput,
          braking: keys.forward < -0.05 && ctx.rides.speed > 0.2,
          obstacle: ctx.bikeObstacle,
          allowAutoCrash: false,
        },
        rideCtrl.cycleMod ? {...rideCtrl, cycleMod: false} : rideCtrl,
        extTel,
        {
          canPlace: (ox, oz) => ctx.canPlaceCrashOffset(p.x + ox, p.z + oz, refY, p.x, p.z),
          supportY: (ox, oz, ry) => ctx.supportAt(p.x + ox, p.z + oz, ry)?.y ?? ry,
        },
      )
      if (ctx.mountedStaticBike) ctx.mountedStaticBike.userData.battery = ctx.ebikeState.battery
      if (rawTel && rawTel.crashPhase !== 'none') {
        ctx.triggerTwoWheelCrash(rawTel.crashReason || 'lowside', rawTel.crashSide ?? (ctx.rides.lean >= 0 ? 1 : -1), {
          suppressToast: true,
          crashCause: rawTel.crashCause,
          reason: rawTel.crashCause === 'shared_turn_slip' ? 'shared_turn_slip' : undefined,
        })
      }
      ctx.prevTwoWheelSpeed = Math.abs(ctx.rides.speed)
    } else {
      const rawTel = ctx.rides.ebikeTelemetry
      if (rawTel) {
        ctx.twoWheelOp = {
          ...ctx.twoWheelOp,
          parkLocked: false,
          kickstandDown: rawTel.kickstandDown,
          headlight: 'off',
          hazard: false,
        }
        if (rawTel.gear !== ctx.prevAudioGear) {
          ctx.ebikeAudio.playGearShift(rawTel.gear, 'bicycle')
          ctx.prevAudioGear = rawTel.gear
        }
        if (rawTel.hornActive !== ctx.prevAudioHorn) {
          ctx.ebikeAudio.setHorn(rawTel.hornActive, 'bicycle')
          ctx.prevAudioHorn = rawTel.hornActive
        }
        ctx.ebikeAudio.updateContinuous({
          active: true,
          rideKind: 'bicycle',
          speed: rawTel.speed,
          throttle: keys.forward,
          braking: rawTel.braking,
          parked: rawTel.kickstandDown,
          leanRisk: rawTel.leanDangerRatio,
          dt: clampedFrameDt,
        })
        if (rawTel.crashPhase !== 'none') {
          ctx.triggerTwoWheelCrash(
            rawTel.crashReason || 'lowside',
            rawTel.crashSide ?? (ctx.rides.lean >= 0 ? 1 : -1),
            {suppressToast: true},
          )
        }
      }
      ctx.prevTwoWheelSpeed = Math.abs(ctx.rides.speed)
    }
    ctx.syncKnockdownDomState(knockdown.isDown)
  }
}

export function presentFootLocomotion(
  ctx: WalkCtx,
  aboardGround: boolean,
  kdSnap: KnockdownSnapshot,
  inputMag: number,
  turnDiff: number,
  clampedFrameDt: number,
  footRunPlan: {running: boolean; speedMs: number; tier: StaminaTier; multiplier: number},
  staminaSnap: StaminaSnapshot,
  swimmingNow: boolean,
): number {
  if (!aboardGround && !ctx.standUpSession && !ctx.pickupSession && !kdSnap.isDown) {
    const velLen = Math.hypot(ctx.vx, ctx.vz)
    const dirX = velLen > 0.08 ? ctx.vx / velLen : inputMag > 0.05 ? ctx.wish.x : 0,
      dirZ = velLen > 0.08 ? ctx.vz / velLen : inputMag > 0.05 ? ctx.wish.y : 0
    const alignToView = ctx.cigarette.active && isFirstPerson()
    if (dirX || dirZ || alignToView) {
      const goal = (alignToView ? ctx.yaw : Math.atan2(-dirX, -dirZ)) + avatar.yaw
      turnDiff = shortestAngle(ctx.facing, goal)
      ctx.facing += turnDiff * (1 - Math.exp(-24.33 * clampedFrameDt))
    }
    ctx.figure.rotation.y = ctx.facing
    if (ctx.traveller) {
      const clampedDt = Math.max(1e-4, clampedFrameDt)
      const accelPulse = (ctx.visualSpeed - ctx.prevSpeed) / clampedDt
      ctx.prevSpeed = ctx.visualSpeed
      const goalBank = ctx.grounded
        ? THREE.MathUtils.clamp(-turnDiff * (ctx.visualSpeed / cfg.run) * 0.22, -0.14, 0.14)
        : 0
      const goalStride = ctx.grounded ? THREE.MathUtils.clamp(-accelPulse * 0.0018, -0.06, 0.05) : 0
      ctx.bankLean = THREE.MathUtils.damp(ctx.bankLean, goalBank, 12, clampedDt)
      ctx.strideLean = THREE.MathUtils.damp(ctx.strideLean, goalStride, 14, clampedDt)
      ctx.traveller.rotation.z = ctx.bankLean
      ctx.traveller.rotation.x = ctx.strideLean
    }
    const moving = ctx.visualSpeed > 0.14 || inputMag > 0.06
    const sprinting =
      ctx.visualSpeed > 7.2 ||
      (footRunPlan.running && staminaSnap.tier === 3 && inputMag > 0.7 && ctx.visualSpeed > 6.5)
    const running = ctx.visualSpeed > 2.35 || (footRunPlan.running && inputMag > 0.35 && ctx.visualSpeed > 2.0)
    if (swimmingNow) {
      if (!ctx.wasDeepSwim) {
        ctx.stopLocomotionActions()
        ctx.locomotion.halt()
        ctx.bankLean = ctx.strideLean = 0
        ctx.wasDeepSwim = true
      }
    } else {
      if (ctx.wasDeepSwim) {
        ctx.wasDeepSwim = false
        ctx.swim?.clearPose()
        ctx.restoreFootLocomotion(avatar.clips.idle)
      }
      if (!ctx.wasGroundedFoot && ctx.grounded) {
        ctx.jumpStage = moving ? 'none' : 'land'
        ctx.jumpStageTimer = 0
      }
      ctx.wasGroundedFoot = ctx.grounded

      let clipKey: keyof typeof avatar.clips = 'idle'
      if (!ctx.grounded) {
        ctx.jumpStageTimer += clampedFrameDt
        if (ctx.jumpStage === 'start' && ctx.jumpStageTimer < 0.16 && ctx.velocity > 1.2) clipKey = 'jumpStart'
        else {
          ctx.jumpStage = 'air'
          clipKey = 'jumpAir'
        }
      } else if (ctx.jumpStage === 'land') {
        ctx.jumpStageTimer += clampedFrameDt
        if (!moving && ctx.jumpStageTimer < 0.22) clipKey = 'jumpLand'
        else {
          ctx.jumpStage = 'none'
        }
      }
      if (ctx.grounded && ctx.jumpStage !== 'land') {
        clipKey = ctx.crouching
          ? !moving
            ? 'crouchIdle'
            : 'crouchWalk'
          : !moving
            ? 'idle'
            : sprinting
              ? 'sprint'
              : running
                ? 'run'
                : 'walk'
      }
      const resolvedName =
        (ctx.actions.has(avatar.clips[clipKey]) ? avatar.clips[clipKey] : undefined) ??
        (!ctx.grounded
          ? avatar.clips.jump
          : ctx.crouching
            ? avatar.clips.walk
            : moving && sprinting
              ? avatar.clips.run
              : avatar.clips[clipKey]) ??
        avatar.clips.idle
      ctx.activeClipName = resolvedName
      const nextAction = ctx.actions.get(resolvedName)
      if (nextAction) {
        const isOneShot = clipKey === 'jumpStart' || clipKey === 'jumpLand'
        if (!ctx.action || !ctx.action.isRunning()) {
          ctx.forceLocomotionClip(nextAction, isOneShot, false)
        } else if (ctx.action !== nextAction) {
          const fade = isOneShot ? 0.06 : 0.12
          ctx.action.fadeOut(fade)
          nextAction.reset()
          nextAction.setLoop(isOneShot ? THREE.LoopOnce : THREE.LoopRepeat, isOneShot ? 1 : Infinity)
          nextAction.clampWhenFinished = isOneShot
          nextAction.setEffectiveWeight(1)
          nextAction.fadeIn(fade).play()
          ctx.action = nextAction
        }
        nextAction.timeScale =
          clipKey === 'crouchWalk'
            ? THREE.MathUtils.clamp(ctx.visualSpeed / cfg.crouch, 0.55, 1.35)
            : clipKey === 'walk'
              ? THREE.MathUtils.clamp(ctx.visualSpeed / cfg.walk, 0.55, 1.35)
              : clipKey === 'run'
                ? THREE.MathUtils.clamp(ctx.visualSpeed / 5.5, 0.54, 1.25)
                : clipKey === 'sprint'
                  ? THREE.MathUtils.clamp(ctx.visualSpeed / cfg.run, 0.72, 1.25)
                  : 1
      }
    }
  }
  return turnDiff
}
