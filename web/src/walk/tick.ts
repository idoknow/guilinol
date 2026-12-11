// biome-ignore-all lint/complexity/noUselessLabel: moved verbatim from walk/index.ts (IDOK-1128)
// biome-ignore-all lint/style/noNonNullAssertion: moved verbatim from walk/index.ts (IDOK-1128)
// biome-ignore-all lint/suspicious/noAssignInExpressions: moved verbatim from walk/index.ts (IDOK-1128)
// Walker control step: one frame of input, movement, vehicles and physics phases as a generator (moved from walk/index.ts, IDOK-1128).
import * as tickPresent from './tick-present'
import {isAssetsViewOpen, updateAssetsView} from './shop-hooks'
import * as tickFoot from './tick-foot'
import * as tickRide from './tick-ride'
import type {CameraPass} from './walker-types'
import type {WalkPhase} from './physics-frame'
import {clearPlayerCommands} from './commands'
import {mpJoining} from '../ui/mp-pref'
import {knockdown} from './knockdown'
import {hotbarSlot, selectSlot, showFishingSlot, showSmokeDiscard} from '../ui/hotbar'
import {walkConfig as cfg, bikeConfig} from './config'
import {env} from '../look/time'
import {nearestFishingShore} from '../fishing/zones'
import {isDutyScopeActive, bindingLabel} from '../input/keymap'
import {getState as getGameState} from '../game/state'
import {clearAvatarPose} from './avatar-rig'
import {avatar} from '../look/avatar'
import {config as combatConfig} from '../combat/net'
import {fixedStep} from '../game-loop'
import {openWellAt, tunnelFloor, underpassFloor} from '../tunnels'
import {BURIED_PAVED_DROP} from './buried-paved'
import {confineLaunch} from './vehicle-launch'
import {isUnsafeStairwellSpot} from '../safe-spot'
import * as THREE from 'three'
import {isModalOrOverlayOpen, isOnlyMapOpen} from './input-guard'
import {smokeVisual} from '../smoke/visual'
import {touchUi} from '../ui/input-mode'
import {isFirstPerson} from './view-mode'
import {getActiveSaveSnapshot} from '../game/save'
import {interrupted, emotesEnabled} from '../emote/emotes'
import type {WalkCtx} from './walker-ctx'
import {authorityTickInput} from './authority-bindings'

export function* tickWalk(
  ctx: WalkCtx,
  dt: number,
  plannedSteps: number | undefined,
  alpha: number,
  presentCamera?: CameraPass,
): Generator<WalkPhase, void, boolean | undefined> {
  ctx.wheel.sync()
  if (!ctx.active) {
    clearPlayerCommands()
    return
  }
  ctx.applyPlayerCommands()
  if (document.body.dataset.carpool) return // 搭车中：人物和镜头由 carpool 接管
  // IDOK-1076: the arrival film owns the camera; the player waits on the kerb, frozen, until it hands over.
  if (document.body.dataset.intro) {
    ctx.vx = ctx.vz = ctx.velocity = 0
    ctx.resetWalkClock()
    return
  }
  if (ctx.sim.locked) {
    ctx.vx = ctx.vz = ctx.velocity = 0
    ctx.resetWalkClock()
    return
  }
  const stuck = ctx.holds.on || mpJoining()
  if (mpJoining()) {
    ctx.external = null
    ctx.jumpTimer = 0
  }
  const piloting = document.body.dataset.drone === 'rc'
  if (piloting) ctx.external = null
  ctx.combat.resetPose()
  ctx.ticketHandover.reset()
  ctx.emote.reset()
  ctx.smoking?.resetPose()
  ctx.holdLayer.reset()
  ctx.locomotion.reset()
  const deepSwimHead = ctx.inDeepSwim()
  if (
    ctx.ticketHandover.active &&
    (ctx.rides?.boat || ctx.rides?.car || ctx.rides?.bike || knockdown.isDown || ctx.combat.f.down || deepSwimHead)
  )
    ctx.ticketHandover.stop()
  if (ctx.emote.id && (ctx.rides?.boat || ctx.rides?.car || ctx.rides?.bike || deepSwimHead)) {
    ctx.emote.stop()
    ctx.emote.tick(0.24, false)
  }
  if (deepSwimHead) {
    ctx.crouching = false
    ctx.fishing?.interruptCast()
    if (hotbarSlot() === 'fishing') selectSlot('hand')
  }
  const before = performance.now(),
    start = ctx.rides?.boat?.position ?? ctx.sim.body.translation()
  ctx.syncSceneObstacleVolumes()
  ctx.sim.sync(start.x, start.z, true)
  const footYNow = ctx.rides?.boat ? start.y : start.y - cfg.height / 2
  ctx.rides?.nearby(start.x, start.z, footYNow, Math.min(0.12, Math.max(0, dt)))
  ctx.rides?.syncBoatLanterns(env.night, start.x, start.z)
  ctx.interactArbiter.sync(ctx.actionButton)
  ctx.syncGameTravelState()
  ctx.updateShopHintRings(start.x, start.z, footYNow)
  const fishShore = nearestFishingShore(start.x, start.z)
  showFishingSlot(
    ctx.fishingOn &&
      !ctx.rides?.bike &&
      !ctx.rides?.boat &&
      !ctx.rides?.car &&
      !deepSwimHead &&
      (hotbarSlot() === 'fishing' || fishShore.distance <= ctx.FISH_NEAR),
    fishShore.inZone,
  )
  ctx.fishMarks?.tick(start.x, start.z, dt, hotbarSlot() === 'fishing', start.y)
  ctx.steles?.tick(start.x, start.z)
  ctx.spotSigns.tick(start.x, start.z)
  ctx.branchStorefronts?.tick(start.x, start.z)
  ctx.smokeStorefront?.tick(start.x, start.z)
  ctx.modGarageStorefront?.tick(start.x, start.z)
  if (isDutyScopeActive()) {
    if (ctx.cigarette.active || hotbarSlot() === 'smoke') {
      ctx.cancelSmokeForDuty(ctx.cigarette.active, dt)
    }
  } else if (
    (ctx.cigarette.active || hotbarSlot() === 'smoke') &&
    (ctx.rides?.bike || ctx.rides?.boat || ctx.rides?.car || deepSwimHead)
  ) {
    ctx.cancelSmoke()
    ctx.smoking?.tick(dt, ctx.cigarette.view(), false)
    selectSlot('hand')
  }
  if (isAssetsViewOpen(ctx)) {
    const safeDt = Math.min(0.12, Math.max(0, dt))
    ctx.emitStamina(ctx.stamina.step(safeDt, {onFoot: false, wantsRun: false, moving: false, walking: false}))
    ctx.combat.hide()
    ctx.net?.tick(dt)
    ctx.smoking?.setFirstPerson(false)
    ctx.smokeMeter?.hide()
    updateAssetsView(ctx, safeDt)
    return
  }
  if (ctx.shopOverlay?.isOpen()) {
    const safeDt = Math.min(0.12, Math.max(0, dt))
    ctx.emitStamina(ctx.stamina.step(safeDt, {onFoot: false, wantsRun: false, moving: false, walking: false}))
    ctx.combat.hide()
    ctx.net?.tick(dt)
    ctx.smoking?.setFirstPerson(false)
    ctx.smokeMeter?.hide()
    ctx.shopOverlay.tick(safeDt)
    if (ctx.fittingStage?.isActive()) {
      ctx.mixer.update(safeDt)
      ctx.avatarRig.syncPose()
      ctx.fittingStage.update(safeDt)
      return
    }
    ctx.swim?.present(0, start.x, start.z, ctx.facing, ctx.camera.position, false)
    if (presentCamera) presentCamera(ctx.updateShopShowcaseCamera)
    else ctx.updateShopShowcaseCamera()
    return
  }
  ctx.updateTrafficActorVelocities()
  // Test-ride 90s timer & 350m / quiet-zone boundary watchdog (with 1.5s gentle decel when >15 km/h)
  const activeTr = getGameState().garage.activeTestRide
  tickRide.watchTestRide(ctx, activeTr, start, dt)
  if (tickRide.tickFreeBoat(ctx, stuck, dt, presentCamera)) return
  if (ctx.rides?.boat) {
    if (ctx.swim?.active) {
      ctx.swim.reset()
      ctx.wasDeepSwim = false
    }
    ctx.emitStamina(
      ctx.stamina.step(Math.min(0.12, Math.max(0, dt)), {
        onFoot: false,
        wantsRun: false,
        moving: false,
        walking: false,
      }),
    )
    ctx.releaseDynamicBike()
    ctx.input.syncRideHud(null, 'boat')
    ctx.input.vehicleControls.consumePulses()
    if (!stuck) ctx.rides.advance(Math.min(0.25, dt))
    ctx.boatHudBox.probe = null
    ctx.boatHudBox.heading = ctx.rides.heading
    ctx.boatHudBox.speed = null
    ctx.boatHudBox.freeKind = null
    ctx.boatHudBox.isTourBoat = true
    ctx.boatHudBox.lightOn = ctx.readBoatLightLit(!ctx.wasBoat)
    ctx.input.syncBoatHud(ctx.boatHudBox)
    if (!ctx.wasBoat) {
      if (ctx.wasCar || ctx.wasBike) {
        ctx.applyFootController()
        ctx.wasCar = ctx.wasBike = false
        ctx.driverPose.reset(ctx.active)
      }
      ctx.yaw = ctx.rides.heading + 0.95
      ctx.sit()
    }
    ctx.wasBoat = !!ctx.rides.boat
    ctx.follow(dt, false, presentCamera)
    ctx.combat.hide()
    ctx.net?.tick(dt)
    return
  }
  if (ctx.wasBoat) {
    ctx.wasBoat = false
    clearAvatarPose(ctx.figure)
    ctx.restoreFootLocomotion(avatar.clips.idle)
  }
  if ((ctx.rides?.car || ctx.rides?.bike) && !ctx.vehicleCollisionReady(start.x, start.y, start.z)) {
    ctx.rides.stop()
    ctx.vx = ctx.vz = 0
    ctx.resetWalkClock()
    ctx.bikeObstacle = 'streaming'
    ctx.follow(dt, false, presentCamera)
    ctx.net?.tick(dt)
    return // 等碰撞数据时也要继续联机与相机/HUD 刷新：否则车速表定格且视角卡死（IDOK-839 / IDOK-1178）
  }
  // 拿着鱼竿也能走动（需求方：不要把人固定在原地）；抛出去后走开会自动收线
  const fishingOnFoot = false
  const authorityInput = authorityTickInput(ctx)
  const read = ctx.input.read(dt),
    keys = stuck || piloting || fishingOnFoot ? ctx.still : (authorityInput?.keys ?? read)
  const rideCtrl = stuck || piloting ? ctx.ZERO_RIDE_INPUT : (authorityInput?.ride ?? ctx.input.readRideControls())
  const kdSnap = knockdown.step(Math.min(0.12, Math.max(0, dt)))
  if (!kdSnap.isDown && ctx.crashSession) {
    ctx.beginStandUpFromCrash(false)
  }
  if (!kdSnap.isDown) ctx.endLaunch()
  ctx.syncKnockdownDomState(kdSnap.isDown)
  if (rideCtrl.recover && kdSnap.isDown) knockdown.recordRecoverMash()
  if (kdSnap.isDown || ctx.wasCar || ctx.rides?.boat || stuck || piloting || ctx.combat.f.down) ctx.resetAirTracker()
  // 下车动画（汽车推门出车、两轮跨下）期间站着不动，跟摔倒爬起一样锁步行输入。
  const busyFootAnim = !!(ctx.standUpSession || ctx.pickupSession || kdSnap.isDown || ctx.dismountLock.busy)
  ctx.wish.set(
    keys.right * Math.cos(ctx.yaw) - keys.forward * Math.sin(ctx.yaw),
    -keys.forward * Math.cos(ctx.yaw) - keys.right * Math.sin(ctx.yaw),
  )
  if (ctx.external) ctx.wish.set(ctx.external.x, ctx.external.z)
  if (busyFootAnim || fishingOnFoot) ctx.wish.set(0, 0)
  const rawLen = ctx.wish.length(),
    inputMag = busyFootAnim ? 0 : Math.min(1, rawLen)
  if (rawLen > 1e-5) ctx.wish.divideScalar(rawLen)
  else ctx.wish.set(0, 0)
  const wantsRun = Boolean(ctx.external ? ctx.external.run : keys.run)
  const combatStaggered = ctx.combat.f.phase(performance.now(), false) === 'stagger'
  const footRunPlan = ctx.stamina.resolveRunSpeed(wantsRun)
  ctx.crouching =
    !ctx.rides?.car &&
    !ctx.rides?.bike &&
    !ctx.rides?.boat &&
    !ctx.inDeepSwim() &&
    !busyFootAnim &&
    ctx.grounded &&
    !!keys.crouch &&
    !footRunPlan.running
  const maxSpeed = ctx.combat.f.down
    ? Math.min(combatConfig.crawlSpeed, cfg.walk * 0.3)
    : combatStaggered
      ? cfg.walk * 0.55
      : ctx.crouching
        ? cfg.crouch
        : footRunPlan.running
          ? footRunPlan.speedMs
          : cfg.walk
  const step = fixedStep
  let traveled = 0,
    simSteps = 0
  ctx.lastHits = []
  ctx.blockedWater = false
  let bikeSpeed = ctx.rides?.car || ctx.rides?.bike ? ctx.rides.speed : 0
  if ((ctx.wasCar && !ctx.rides?.car) || (ctx.wasBike && !ctx.rides?.bike)) {
    ctx.applyFootController()
    if (ctx.wasCar && !ctx.rides?.car) {
      ctx.carAudio.stop()
      if (!ctx.carRollaway) ctx.releaseDynamicCar()
      ctx.syncCarDomDataset()
      ctx.figure.visible = ctx.active
    }
    if (ctx.wasBike && !ctx.rides?.bike) {
      ctx.releaseDynamicBike()
      ctx.input.syncRideHud(null, ctx.rides?.car ? 'car' : null)
    }
  }
  bikeSpeed = tickRide.mountCar(ctx, bikeSpeed)
  bikeSpeed = tickRide.mountBike(ctx, bikeSpeed)
  ctx.wasCar = !!ctx.rides?.car
  ctx.wasBike = !!ctx.rides?.bike
  tickRide.prepareBikeStep(ctx, start, rideCtrl, dt)
  const aboardGround = ctx.wasCar || ctx.wasBike
  if (keys.jump && !ctx.combat.f.down && !ctx.combat.f.helping && !aboardGround && !busyFootAnim && !ctx.inDeepSwim())
    ctx.jumpTimer = cfg.jumpBuffer
  let stepJumpPulse = Boolean(keys.jump)
  const swimWallFilter = (coll: import('@dimforge/rapier3d-compat').Collider) => {
    const k = ctx.sim.kinds.get(coll.handle)
    return k !== 'ground' && k !== 'overview' && k !== 'road' && k !== 'sidewalk'
  }
  const preLoopBody = ctx.sim.body.translation()
  ctx.poseInterp.syncBeforeSubsteps(
    preLoopBody.x,
    preLoopBody.y,
    preLoopBody.z,
    aboardGround ? ctx.rides?.heading : undefined,
  )
  if (piloting) {
    ctx.resetWalkClock()
    plannedSteps = 0
  } else if (plannedSteps === undefined) {
    ctx.manualClock.reset(ctx.poseAlpha)
    ctx.manualClock.advance(dt)
    plannedSteps = ctx.manualClock.steps
    ctx.poseAlpha = ctx.manualClock.alpha
  } else ctx.poseAlpha = alpha
  const batchEpoch = ctx.walkClockEpoch
  substeps: for (let substep = 0; substep < plannedSteps && batchEpoch === ctx.walkClockEpoch; substep++) {
    yield 'control'
    if (batchEpoch !== ctx.walkClockEpoch) break
    ctx.steps++
    simSteps++
    ctx.elapsed += step
    ctx.dismountLock.advance(step)
    ctx.driverPose.advanceDismount(step)
    if (!ctx.driverPose.busy) ctx.rides?.releaseParkedCars()
    const stepBeginBody = ctx.sim.body.translation()
    ctx.poseInterp.beginSubstep(
      stepBeginBody.x,
      stepBeginBody.y,
      stepBeginBody.z,
      aboardGround ? ctx.rides?.heading : undefined,
    )
    if (ctx.grounded) ctx.coyoteTimer = cfg.coyote
    else ctx.coyoteTimer = Math.max(0, ctx.coyoteTimer - step)
    if (!aboardGround && !busyFootAnim && !ctx.launch && ctx.jumpTimer > 0 && ctx.coyoteTimer > 0) {
      ctx.velocity = Math.sqrt(-2 * cfg.gravity * cfg.jump)
      ctx.grounded = false
      ctx.coyoteTimer = 0
      ctx.jumpTimer = 0
      ctx.crouching = false
      ctx.jumpStage = 'start'
      ctx.jumpStageTimer = 0
      ctx.setSnap(false)
    } else ctx.jumpTimer = Math.max(0, ctx.jumpTimer - step)
    if (ctx.velocity <= 0 && !ctx.launch?.air) ctx.setSnap(true)

    bikeSpeed = tickRide.controlCar(
      ctx,
      step,
      keys,
      bikeSpeed,
      rideCtrl,
      aboardGround,
      kdSnap,
      busyFootAnim,
      maxSpeed,
      inputMag,
      combatStaggered,
    )

    const pos = ctx.sim.body.translation()
    const preStepFootY = pos.y - cfg.height / 2,
      wasGroundedStep = ctx.grounded
    if (!aboardGround && !busyFootAnim && !kdSnap.isDown && !ctx.combat.f.down && !ctx.launch && ctx.swim?.active) {
      const prevSwimSnap = ctx.swim.getSnapshot()
      const prevSwimPhase = prevSwimSnap.phase
      const prevWaterY = prevSwimSnap.waterY
      const swimSprint = ctx.swimOverrideInput?.sprint !== undefined ? ctx.swimOverrideInput.sprint : wantsRun
      const swimAscend =
        ctx.swimOverrideInput?.ascend !== undefined ? ctx.swimOverrideInput.ascend : Boolean(keys.ascend)
      const swimDive = ctx.swimOverrideInput?.dive !== undefined ? ctx.swimOverrideInput.dive : Boolean(keys.dive)
      const sRes = ctx.swim.stepFixed(
        step,
        {x: pos.x, footY: preStepFootY, z: pos.z},
        {vx: ctx.vx, vy: ctx.velocity, vz: ctx.vz},
        {
          wishX: ctx.wish.x,
          wishZ: ctx.wish.y,
          inputMag,
          wantsSprint: swimSprint,
          ascend: swimAscend,
          jumpPulse: stepJumpPulse,
          dive: swimDive,
          cameraPitch: ctx.pitch,
          facingYaw: ctx.facing,
          canSprint: ctx.staminaUnlimited || ctx.stamina.getSnapshot().canRun,
        },
      )
      stepJumpPulse = false
      const enteredDeepNow =
        prevSwimPhase === 'wading' &&
        (sRes.snapshot.phase === 'surface' || sRes.snapshot.phase === 'diving' || sRes.snapshot.phase === 'climbing')
      if (enteredDeepNow) {
        ctx.setSnap(false)
        ctx.crouching = false
        ctx.jumpTimer = 0
        if (ctx.ticketHandover.active) ctx.ticketHandover.stop()
        if (ctx.emote.id) {
          ctx.emote.stop()
          ctx.emote.tick(0.24, false)
        }
        if (ctx.cigarette.active || hotbarSlot() === 'smoke') {
          ctx.cancelSmoke()
          ctx.smoking?.tick(step, ctx.cigarette.view(), false)
          selectSlot('hand')
        }
        ctx.fishing?.interruptCast()
        if (hotbarSlot() === 'fishing') selectSlot('hand')
      }
      let next = {x: pos.x, y: sRes.resolvedFootY + cfg.height / 2, z: pos.z}
      if (sRes.justClimbedOut && sRes.climbLandPos) {
        const land = sRes.climbLandPos
        next = {x: land.x, y: land.y + cfg.height / 2 + cfg.skin + 0.02, z: land.z}
        ctx.facing = land.yaw + avatar.yaw
        ctx.vx = ctx.vz = ctx.velocity = 0
        ctx.grounded = true
        ctx.setSnap(true)
        ctx.safe.set(next.x, next.y, next.z)
        ctx.restoreFootLocomotion(avatar.clips.idle)
      } else if (sRes.snapshot.phase === 'climbing') {
        next = {x: pos.x + sRes.moveX, y: sRes.resolvedFootY + cfg.height / 2, z: pos.z + sRes.moveZ}
        ctx.vx = ctx.vz = ctx.velocity = 0
        ctx.grounded = false
        ctx.setSnap(false)
      } else if (sRes.snapshot.phase === 'dry') {
        const drySup = ctx.sim.groundSurface(pos.x, pos.z, preStepFootY) ?? ctx.supportAt(pos.x, pos.z, preStepFootY)
        const maxStepY = Number.isFinite(prevWaterY) ? Math.max(preStepFootY, prevWaterY) + 0.55 : preStepFootY + 0.65
        const dryY = drySup && drySup.y <= maxStepY ? drySup.y : sRes.resolvedFootY
        next = {x: pos.x, y: dryY + cfg.height / 2 + cfg.skin + 0.01, z: pos.z}
        ctx.vx = sRes.vx
        ctx.vz = sRes.vz
        ctx.velocity = 0
        ctx.grounded = true
        ctx.setSnap(true)
        ctx.applyFootController()
        ctx.restoreFootLocomotion(avatar.clips.idle)
      } else {
        ctx.setSnap(false)
        ctx.sim.controller.computeColliderMovement(
          ctx.sim.capsule,
          {x: sRes.moveX, y: 0, z: sRes.moveZ},
          undefined,
          undefined,
          swimWallFilter,
        )
        const swMove = ctx.sim.controller.computedMovement()
        const curPhase = sRes.snapshot.phase
        const curWaterY = sRes.snapshot.waterY
        const curBodyY = sRes.snapshot.bodyY
        const candOk = (cx: number, cz: number, mdx: number, mdz: number) => {
          const cTile = ctx.sim.tileAt(cx, cz)
          if (
            !ctx.sim.withinBounds(cx, cz) ||
            (cTile && !ctx.stream.loaded.has(cTile)) ||
            ctx.sim.insideHouse(cx, cz, sRes.resolvedFootY + cfg.height / 2)
          ) {
            return false
          }
          if (!ctx.swim!.canMoveTo(curPhase, cx, cz, curWaterY, curBodyY, sRes.resolvedFootY)) return false
          const mLen = Math.hypot(mdx, mdz)
          if (mLen > 1e-4) {
            const probeX = cx + (mdx / mLen) * 0.28
            const probeZ = cz + (mdz / mLen) * 0.28
            if (!ctx.swim!.canMoveTo(curPhase, probeX, probeZ, curWaterY, curBodyY, sRes.resolvedFootY)) return false
          }
          return true
        }
        if (candOk(pos.x + swMove.x, pos.z + swMove.z, swMove.x, swMove.z)) {
          next = {x: pos.x + swMove.x, y: sRes.resolvedFootY + cfg.height / 2, z: pos.z + swMove.z}
          ctx.vx = sRes.vx
          ctx.vz = sRes.vz
        } else {
          // Steep embankment / underwater dry-shore barrier: slide smoothly along the unobstructed axis.
          const tryX = Math.abs(swMove.x) > 1e-5 && candOk(pos.x + swMove.x, pos.z, swMove.x, 0)
          const tryZ = Math.abs(swMove.z) > 1e-5 && candOk(pos.x, pos.z + swMove.z, 0, swMove.z)
          if (tryX && (!tryZ || Math.abs(swMove.x) >= Math.abs(swMove.z))) {
            next = {x: pos.x + swMove.x, y: sRes.resolvedFootY + cfg.height / 2, z: pos.z}
            ctx.vx = sRes.vx
            ctx.vz = 0
          } else if (tryZ) {
            next = {x: pos.x, y: sRes.resolvedFootY + cfg.height / 2, z: pos.z + swMove.z}
            ctx.vx = 0
            ctx.vz = sRes.vz
          } else {
            next = {x: pos.x, y: sRes.resolvedFootY + cfg.height / 2, z: pos.z}
            ctx.vx = 0
            ctx.vz = 0
          }
        }
        if (sRes.snapshot.phase === 'wading') {
          const nextSample = ctx.swim.sampleAt(next.x, next.z, sRes.resolvedFootY)
          if (!nextSample.water.inWater || nextSample.onDryBridge) {
            const drySup = ctx.supportAt(next.x, next.z, sRes.resolvedFootY)
            if (drySup && drySup.y <= Math.max(curWaterY, sRes.resolvedFootY) + 0.55)
              next.y = drySup.y + cfg.height / 2 + cfg.skin + 0.01
          }
        }
        ctx.velocity = sRes.vy
        ctx.grounded = sRes.snapshot.phase === 'wading'
        if (sRes.snapshot.needsShoreRescue) {
          const shore = ctx.sim.findFlatGround(next.x, next.z)
          if (shore && ctx.place(shore.x, shore.z, 'swim-rescue', true, shore)) {
            ctx.resets++
            ctx.poseInterp.snap(shore.x, shore.y, shore.z)
            window.dispatchEvent(new CustomEvent('walk:toast', {detail: {text: '换气受阻，已护送回岸边', ms: 2400}}))
            break
          }
          if (ctx.safe.lengthSq() > 0 && ctx.place(ctx.safe.x, ctx.safe.z, 'swim-rescue-safe', true)) {
            ctx.resets++
            ctx.poseInterp.snap(ctx.safe.x, ctx.safe.y, ctx.safe.z)
            window.dispatchEvent(new CustomEvent('walk:toast', {detail: {text: '换气受阻，已护送回岸边', ms: 2400}}))
            break
          }
        }
      }
      traveled += Math.hypot(next.x - pos.x, next.z - pos.z)
      ctx.sim.body.setNextKinematicTranslation(next)
      if ((yield 'walk:tick') === false) break
      if (batchEpoch !== ctx.walkClockEpoch) break
      ctx.poseInterp.endSubstep(next.x, next.y, next.z, undefined)
      continue substeps
    }
    const canTrackAir =
      !ctx.wasCar &&
      !ctx.rides?.boat &&
      !stuck &&
      !piloting &&
      !ctx.combat.f.down &&
      !kdSnap.isDown &&
      !ctx.launch &&
      !ctx.crashSession &&
      !ctx.standUpSession &&
      !ctx.pickupSession
    ctx.velocity += (ctx.velocity > 0 ? cfg.gravity : cfg.fallGravity) * step
    const stepDx = (ctx.wasCar ? ctx.vx : aboardGround ? ctx.wish.x * bikeSpeed : ctx.vx) * step,
      stepDz = (ctx.wasCar ? ctx.vz : aboardGround ? ctx.wish.y * bikeSpeed : ctx.vz) * step
    const foot = pos.y - cfg.height / 2
    const inOpenWell = openWellAt(pos.x, pos.z, foot)
    const surfLm = !ctx.wasCar && !inOpenWell && ctx.sim.surface(pos.x, pos.z, 'landmark', foot + 0.25, 0.7)
    const flushRoad = !ctx.wasCar && !surfLm && ctx.sim.surface(pos.x, pos.z, 'road', foot + 0.25, 0.45)
    const overheadRoad = !ctx.wasCar && !surfLm && !flushRoad && ctx.sim.surface(pos.x, pos.z, 'road', foot + 2.2, 1.4)
    const onLandmark =
      !ctx.wasCar &&
      !inOpenWell &&
      (!!surfLm ||
        (ctx.wasLandmarkHit && (!flushRoad || Math.abs(flushRoad.y - foot) > 0.28)) ||
        (!!overheadRoad && overheadRoad.y > foot + 0.8))
    const filterRoad = onLandmark
      ? (coll: import('@dimforge/rapier3d-compat').Collider) => ctx.sim.kinds.get(coll.handle) !== 'road'
      : undefined
    const horzDist = Math.hypot(stepDx, stepDz)
    const spatialSubs = aboardGround && horzDist > 0.14 ? Math.min(6, Math.ceil(horzDist / 0.14)) : 1
    const inspectBikeCollisions = (
      dirX: number,
      dirZ: number,
      footY: number,
    ): {hit: '' | 'collision' | 'building'; minDot: number} => {
      let hit: '' | 'collision' | 'building' = '',
        minDot = 1
      for (let at = 0; at < ctx.sim.controller.numComputedCollisions(); at++) {
        const contact = ctx.sim.controller.computedCollision(at)
        if (!contact || contact.normal1.y >= Math.cos(bikeConfig.maxSlope)) continue
        const dot = contact.normal1.x * dirX + contact.normal1.z * dirZ
        if (dot >= -0.2) continue
        const kind = contact.collider ? ctx.sim.kinds.get(contact.collider.handle) : undefined
        if (kind === 'sidewalk' || kind === 'road') continue
        if (
          (kind === 'deck' || kind === 'deckThin' || kind === 'ground' || kind === 'landmark') &&
          contact.witness1.y <= footY + bikeConfig.step + 0.05
        )
          continue
        if (dot < minDot) minDot = dot
        if (kind === 'building') hit = 'building'
        else if (!hit) hit = 'collision'
      }
      return {hit, minDot}
    }
    const classifyBikeCollision = (dirX: number, dirZ: number, footY: number): '' | 'collision' | 'building' =>
      inspectBikeCollisions(dirX, dirZ, footY).hit
    let move = {x: 0, y: 0, z: 0}
    let next = {x: pos.x, y: pos.y, z: pos.z}
    let substepHit: '' | 'collision' | 'building' = ''
    let substepBlocked = false
    if (spatialSubs === 1) {
      ctx.sim.controller.computeColliderMovement(
        ctx.sim.capsule,
        {x: stepDx, y: ctx.velocity * step, z: stepDz},
        undefined,
        undefined,
        filterRoad,
      )
      move = ctx.sim.controller.computedMovement()
      next = {x: pos.x + move.x, y: pos.y + move.y, z: pos.z + move.z}
      if (ctx.rides?.bike && Math.abs(bikeSpeed) > 1e-4) {
        const bikeSign = bikeSpeed >= 0 ? 1 : -1,
          dirX = ctx.wish.x * bikeSign,
          dirZ = ctx.wish.y * bikeSign
        const subDist = Math.hypot(stepDx, stepDz),
          subFwd = move.x * dirX + move.z * dirZ
        const col = inspectBikeCollisions(dirX, dirZ, next.y - cfg.height / 2)
        if (col.hit && (col.minDot <= -0.45 || subFwd < subDist * 0.65)) {
          substepHit = col.hit
          substepBlocked = true
        }
        const rayHit = ctx.sim.bikePathBlocked(
          pos.x,
          pos.z,
          next.x,
          next.z,
          Math.max(foot, next.y - cfg.height / 2) + 0.45,
          bikeConfig.maxSlope,
        )
        if (rayHit) {
          if (rayHit === 'building' || !substepHit) substepHit = rayHit
          substepBlocked = true
          next = {x: pos.x, y: pos.y, z: pos.z}
          move = {x: 0, y: 0, z: 0}
        }
      }
    } else {
      const subDx = stepDx / spatialSubs,
        subDy = (ctx.velocity * step) / spatialSubs,
        subDz = stepDz / spatialSubs
      const bikeSign = bikeSpeed >= 0 ? 1 : -1
      const dirX = ctx.wish.x * bikeSign,
        dirZ = ctx.wish.y * bikeSign
      const subDist = Math.hypot(subDx, subDz)
      for (let sub = 0; sub < spatialSubs; sub++) {
        const cur = ctx.sim.body.translation()
        ctx.sim.controller.computeColliderMovement(
          ctx.sim.capsule,
          {x: subDx, y: subDy, z: subDz},
          undefined,
          undefined,
          filterRoad,
        )
        const subMove = ctx.sim.controller.computedMovement()
        const cand = {x: cur.x + subMove.x, y: cur.y + subMove.y, z: cur.z + subMove.z}
        const candFoot = cand.y - cfg.height / 2
        const subFwd = subMove.x * dirX + subMove.z * dirZ
        if (ctx.rides?.bike && ctx.sim.controller.numComputedCollisions() > 0) {
          const col = inspectBikeCollisions(dirX, dirZ, candFoot)
          if (col.hit === 'building' || (!substepHit && col.hit)) substepHit = col.hit
          if (
            col.hit &&
            (col.minDot <= -0.45 || subFwd < subDist * 0.65 || Math.hypot(subMove.x, subMove.z) < subDist * 0.55)
          ) {
            substepBlocked = true
            next = {x: cur.x, y: cur.y, z: cur.z}
            move = {x: next.x - pos.x, y: next.y - pos.y, z: next.z - pos.z}
            break
          }
        }
        const rayHit = ctx.rides?.bike
          ? ctx.sim.bikePathBlocked(
              cur.x,
              cur.z,
              cand.x,
              cand.z,
              Math.max(cur.y - cfg.height / 2, candFoot) + 0.45,
              bikeConfig.maxSlope,
            )
          : ctx.sim.pathBlocked(cur.x, cur.z, cand.x, cand.z, Math.max(cur.y - cfg.height / 2, candFoot) + 0.45)
            ? 'collision'
            : ''
        const houseBlocked = ctx.sim.insideHouse(cand.x, cand.z, cand.y)
        if (rayHit || houseBlocked) {
          if (houseBlocked) substepHit = 'building'
          else if (rayHit === 'building' || !substepHit) substepHit = rayHit
          substepBlocked = true
          next = {x: cur.x, y: cur.y, z: cur.z}
          move = {x: next.x - pos.x, y: next.y - pos.y, z: next.z - pos.z}
          break
        }
        next = cand
        move = {x: next.x - pos.x, y: next.y - pos.y, z: next.z - pos.z}
        if (sub < spatialSubs - 1) {
          ctx.sim.body.setTranslation(next, true)
          ctx.sim.body.setNextKinematicTranslation(next)
          if ((yield 'vehicle:tick') === false) break substeps
        }
        if (ctx.sim.controller.numComputedCollisions() > 0 && Math.hypot(subMove.x, subMove.z) < subDist * 0.55) {
          substepBlocked = true
          break
        }
      }
    }
    if (aboardGround && ctx.sim.insideHouse(next.x, next.z, next.y)) {
      if (ctx.rides?.bike) {
        substepHit = 'building'
        substepBlocked = true
        next = {x: pos.x, y: pos.y, z: pos.z}
        move = {x: 0, y: 0, z: 0}
        ctx.vx = ctx.vz = 0
      } else {
        next = {x: pos.x, y: pos.y, z: pos.z}
        ctx.vx = ctx.vz = 0
        ctx.rides?.stop()
        bikeSpeed = 0
        ctx.bikeObstacle = 'building'
      }
    }
    if (ctx.bridge && !ctx.stream.landmarks.has(ctx.bridge)) {
      const distance = ctx.bridgeDistance(pos.x, pos.z)
      if (distance < cfg.collisionRadius) {
        ctx.stream.updateLandmarks?.(ctx.bridgeEye.set(pos.x, pos.y, pos.z), ctx.bridge)
        const ahead = ctx.bridgeDistance(next.x, next.z)
        if (ahead <= 0 && ahead < distance) {
          next.x = pos.x
          next.z = pos.z
        }
      }
    }
    if (ctx.combat.f.down) {
      const floor = ctx.sim.groundSurface(next.x, next.z, pos.y - cfg.height / 2)
      if (!floor || floor.slope > cfg.slope || Math.abs(floor.y - (pos.y - cfg.height / 2)) > 0.16) {
        next.x = pos.x
        next.z = pos.z
        ctx.vx = ctx.vz = 0
      }
    }
    const preLandVy = ctx.velocity
    const nowGrounded = ctx.sim.controller.computedGrounded()
    if (ctx.velocity <= 0) {
      if (nowGrounded) {
        ctx.grounded = true
        ctx.velocity = 0
      } else if (move.y > ctx.velocity * step * 0.25 && Math.abs(move.y) < 0.005) {
        const ledge = ctx.sim.groundSurface(next.x, next.z, next.y - cfg.height / 2)
        if (ledge && next.y - cfg.height / 2 - ledge.y <= 0.14) {
          ctx.grounded = true
          ctx.velocity = 0
        } else {
          ctx.grounded = false
          ctx.velocity = Math.max(ctx.velocity, -2)
        }
      } else ctx.grounded = false
    } else if (move.y < ctx.velocity * step * 0.25) ctx.velocity = 0
    let touchedLandmark = false
    for (let at = 0; at < ctx.sim.controller.numComputedCollisions(); at++) {
      const coll = ctx.sim.controller.computedCollision(at)?.collider
      if (coll) {
        const k = ctx.sim.kinds.get(coll.handle)
        if (k === 'landmark') touchedLandmark = true
        if (ctx.verify) ctx.lastHits.push(k === 'deckThin' ? 'deck' : (k ?? ''))
      }
    }
    ctx.wasLandmarkHit = touchedLandmark
    const nextTile = ctx.sim.tileAt(next.x, next.z)
    if (nextTile && !ctx.stream.loaded.has(nextTile)) {
      next.x = pos.x
      next.z = pos.z
      ctx.vx = ctx.vz = 0
      ctx.rides?.stop()
      bikeSpeed = 0
    }
    const nextFoot = next.y - cfg.height / 2
    const boreFloor = tunnelFloor(ctx.manifest.tunnels, next.x, next.z, nextFoot)
    const wellFloor = underpassFloor(
      ctx.manifest.groundCutouts,
      ctx.manifest.shizijieUnderpass,
      next.x,
      next.z,
      nextFoot,
    )
    const inBore = boreFloor !== undefined || wellFloor !== undefined
    // The shared bridge landing clips its duplicate road collider. The
    // deck under the player's feet also supports travel across this seam.
    let ground =
      (inBore ? ctx.sim.surface(next.x, next.z, 'road', next.y + 1, 6.5) : ctx.sim.surface(next.x, next.z, 'ground')) ??
      ctx.sim.surface(next.x, next.z, 'deck', nextFoot + 0.45, 1.25)
    // A vertical ray can miss both adjoining road triangles on their seam.
    // Require real road support on opposite sides, at the baked bore elevation.
    if (!ground && boreFloor !== undefined && Math.abs(nextFoot - boreFloor) < 0.18) {
      for (const [dx, dz] of [
        [0.02, 0],
        [0, 0.02],
      ]) {
        const left = ctx.sim.surface(next.x - dx, next.z - dz, 'road', next.y + 1, 5)
        const right = ctx.sim.surface(next.x + dx, next.z + dz, 'road', next.y + 1, 5)
        if (left && right && Math.max(Math.abs(left.y - boreFloor), Math.abs(right.y - boreFloor)) <= 0.05) {
          ground = left
          break
        }
      }
    }
    if (!ground && wellFloor !== undefined && nextFoot >= wellFloor - 0.8 && nextFoot <= wellFloor + 2.5) {
      for (const [dx, dz] of [
        [0.06, 0],
        [0, 0.06],
        [-0.06, 0],
        [0, -0.06],
        [0.16, 0],
        [0, 0.16],
        [-0.16, 0],
        [0, -0.16],
      ]) {
        const hit = ctx.sim.surface(next.x + dx, next.z + dz, 'road', next.y + 1, 6.5)
        if (hit && hit.y >= wellFloor - 1.2 && hit.y <= wellFloor + 1.2) {
          ground = hit
          break
        }
      }
      if (!ground) {
        const lm = ctx.sim.surface(next.x, next.z, 'landmark', next.y + 1, 6.5)
        if (lm && lm.y >= wellFloor - 1.2) ground = lm
      }
    }
    if ((!ground || nextFoot < ground.y - 3) && ctx.rides?.car) {
      const priorFloor = tunnelFloor(ctx.manifest.tunnels, pos.x, pos.z, pos.y - cfg.height / 2)
      const target = boreFloor ?? priorFloor
      if (target !== undefined && Math.abs(nextFoot - target) < 0.2) {
        for (const [east, south] of [
          [0, 0],
          [0.08, 0],
          [0, 0.08],
          [0.12, 0],
          [0, 0.12],
        ]) {
          const support = ctx.sim.surface(next.x + east, next.z + south, 'road', nextFoot + 0.5, 1)
          const opposite = ctx.sim.surface(next.x - east, next.z - south, 'road', nextFoot + 0.5, 1)
          if (support && opposite && Math.max(Math.abs(support.y - target), Math.abs(opposite.y - target)) < 0.08) {
            ground = support
            break
          }
        }
      }
    }
    if (!ground || nextFoot < ground.y - 3) {
      if (ctx.verify)
        console.warn(
          'walk:unsupported',
          JSON.stringify({x: next.x, z: next.z, foot: nextFoot, boreFloor, ground: ground?.y, hits: ctx.lastHits}),
        )
      if (ctx.place(ctx.safe.x, ctx.safe.z, 'rescue')) ctx.resets++
      break
    }
    // IDOK-865: 浅层埋地（精细地形替换 overview 高度场、联机校正或 resume 落点偏低、落点选到被草坡埋没的废铺装）
    // 够不着上面 3 m 的兜底，行走物理也不会把人托出来。脚底低于地表 0.5 m、脚下没有可走表面或只有埋在
    // 地表 0.15 m 以下的废铺装、且不在隧道 / 地道 / 楼体里时，直接原地托回地表；托不上去再退回安全点。
    if (ground && !inBore && nextFoot < ground.y - 0.5) {
      // 进入埋地分支才打脚下射线：正常行走 0 额外射线；只认 sidewalk/road 为埋地铺装，
      // 合法 landmark/deck 下沉地板不被误托。
      const under = ctx.sim.groundSurface(next.x, next.z, nextFoot)
      if (
        (!under || ((under.kind === 'sidewalk' || under.kind === 'road') && under.y < ground.y - BURIED_PAVED_DROP)) &&
        !ctx.sim.insideHouse(next.x, next.z, nextFoot + 0.4) &&
        !ctx.sim.insideLandmarkShell(next.x, nextFoot, next.z)
      ) {
        if (aboardGround) {
          ctx.rides?.stop()
          bikeSpeed = 0
        }
        if (ctx.place(next.x, next.z, 'buried-recovery', true)) {
          ctx.resets++
          const lifted = ctx.sim.body.translation()
          ctx.poseInterp.snap(lifted.x, lifted.y, lifted.z)
          window.dispatchEvent(
            new CustomEvent('walk:toast', {detail: {text: '检测到陷入地面，已把你托回地面', ms: 2400}}),
          )
        } else if (ctx.place(ctx.safe.x, ctx.safe.z, 'rescue')) {
          ctx.resets++
          const lifted = ctx.sim.body.translation()
          ctx.poseInterp.snap(lifted.x, lifted.y, lifted.z)
        }
        break
      }
    }
    bikeSpeed = tickFoot.enterSwimFromFoot(
      ctx,
      aboardGround,
      busyFootAnim,
      kdSnap,
      next,
      step,
      inputMag,
      wantsRun,
      keys,
      pos,
      substepHit,
      bikeSpeed,
    )
    tickFoot.trackAirborne(ctx, canTrackAir, next, preStepFootY, preLandVy, wasGroundedStep, aboardGround)
    bikeSpeed = tickRide.moveCar(
      ctx,
      pos,
      next,
      move,
      bikeSpeed,
      step,
      substepBlocked,
      substepHit,
      classifyBikeCollision,
      stepDx,
      stepDz,
      aboardGround,
    )
    bikeSpeed = tickRide.resolveRideContacts(ctx, aboardGround, next, bikeSpeed, pos)
    if (ctx.launch && !aboardGround) {
      if (ctx.blockedWater) ctx.launch.vx = ctx.launch.vz = 0
      if (!confineLaunch(ctx.launch, pos, next, step, ctx.launchWorld)) ctx.vx = ctx.vz = 0
    }
    if (
      !aboardGround &&
      !ctx.launch &&
      knockdown.isDown &&
      knockdown.getSnapshot().landed &&
      (next.x !== pos.x || next.z !== pos.z)
    ) {
      const curFoot = pos.y - cfg.height / 2
      const nextSurf = ctx.sim.sampleKnockdownGround(next.x, next.z, curFoot)
      if (!nextSurf || nextSurf.y < curFoot - 0.7) {
        next.x = pos.x
        next.z = pos.z
        ctx.vx = ctx.vz = 0
      }
    }
    if (ctx.trafficDutyRef && ctx.trafficDutyRef.getSnapshot().phase === 'active') {
      const dutyClamp = ctx.trafficDutyRef.clampPlayerPos(
        {x: next.x, y: next.y - cfg.height / 2, z: next.z},
        {emitHostClamp: false},
      )
      if (dutyClamp.clamped) {
        next.x = dutyClamp.pos.x
        next.y = dutyClamp.pos.y + cfg.height / 2
        next.z = dutyClamp.pos.z
        ctx.vx = ctx.vz = ctx.velocity = bikeSpeed = 0
        if (ctx.rides?.bike || ctx.rides?.car) {
          ctx.rides.stop()
          ctx.figure.position.set(next.x, dutyClamp.pos.y, next.z)
          ctx.rides.park(ctx.figure.position)
        }
      }
    }
    // At a surveyed portal the capsule can catch an internal triangle edge
    // even when the support ray and the continuous finished floor agree.
    // Carry grounded runners along that floor while preserving jumps and steps.
    if (
      !aboardGround &&
      !busyFootAnim &&
      !ctx.combat.f.down &&
      !ctx.launch &&
      wasGroundedStep &&
      ctx.velocity <= 0 &&
      boreFloor !== undefined &&
      Math.abs(ground.y - boreFloor) < 0.035 &&
      Math.abs(next.y - cfg.height / 2 - boreFloor) < 0.18
    ) {
      const floor = tunnelFloor(ctx.manifest.tunnels, next.x, next.z, nextFoot, true)
      const prior =
        floor === undefined ? undefined : tunnelFloor(ctx.manifest.tunnels, pos.x, pos.z, preStepFootY, true)
      if (
        floor !== undefined &&
        prior !== undefined &&
        nextFoot - floor > cfg.skin + 0.024 &&
        Math.abs(preStepFootY - prior - cfg.skin) < 0.065 &&
        Math.abs(floor - prior) <= 0.085 * Math.hypot(next.x - pos.x, next.z - pos.z) + 0.002
      ) {
        next.y = floor + cfg.height / 2 + cfg.skin + 0.005
        ctx.grounded = true
        ctx.velocity = 0
      }
    }
    const stepMoveDist = Math.hypot(next.x - pos.x, next.y - pos.y, next.z - pos.z)
    traveled += Math.hypot(next.x - pos.x, next.z - pos.z)
    ctx.sim.body.setNextKinematicTranslation(next)
    if ((yield 'walk:tick') === false) break
    if (ctx.grounded && !ctx.blockedWater && !isUnsafeStairwellSpot(next.x, next.z, 0.25))
      ctx.safe.set(next.x, next.y, next.z)
    if (
      aboardGround ||
      ctx.launch ||
      busyFootAnim ||
      ctx.combat.f.down ||
      knockdown.isDown ||
      Math.hypot(next.x - ctx.bankAnchor.x, next.z - ctx.bankAnchor.z) > 0.8
    ) {
      ctx.bankAnchor.x = next.x
      ctx.bankAnchor.z = next.z
      ctx.bankStuck = 0
    } else if (inputMag > 0.1 && (ctx.bankStuck += step) >= ctx.BANK_STUCK_SEC) {
      ctx.bankStuck = 0
      // IDOK-836: a submerged step / rail / road under the feet makes onBankFoot false, yet every neighbouring cell is
      // wet, so blockedWater cancels all movement. Pushing against the water with no way out is stuck too.
      const wadeTrapped = ctx.blockedWater && ctx.sim.wet(next.x, next.z)
      const shore =
        wadeTrapped || ctx.sim.onBankFoot(next.x, next.z, next.y - cfg.height / 2)
          ? ctx.sim.findFlatGround(next.x, next.z)
          : null
      if (shore && ctx.place(shore.x, shore.z, 'shore-rescue', true, shore)) {
        ctx.resets++
        ctx.poseInterp.snap(shore.x, shore.y, shore.z)
        window.dispatchEvent(
          new CustomEvent('walk:toast', {detail: {text: '岸太陡爬不上去，已把你送回岸上', ms: 2400}}),
        )
        break
      }
      if (wadeTrapped && ctx.place(ctx.safe.x, ctx.safe.z, 'shore-rescue-safe', true)) {
        ctx.resets++
        ctx.poseInterp.snap(ctx.safe.x, ctx.safe.y, ctx.safe.z)
        window.dispatchEvent(
          new CustomEvent('walk:toast', {detail: {text: '水里出不来，已把你送回上一个安全的位置', ms: 2400}}),
        )
        break
      }
    }
    if (batchEpoch !== ctx.walkClockEpoch) break
    ctx.poseInterp.endSubstep(next.x, next.y, next.z, aboardGround ? ctx.rides?.heading : undefined)
    // IDOK-672: if substep 1 on foot ended completely motionless on ground with zero input/velocity, coalesce remaining idle substeps.
    if (
      simSteps === 1 &&
      !aboardGround &&
      !ctx.rides?.boat &&
      ctx.grounded &&
      !busyFootAnim &&
      !kdSnap.isDown &&
      !ctx.combat.f.down &&
      inputMag <= 1e-3 &&
      ctx.jumpTimer <= 0 &&
      Math.abs(ctx.vx) < 1e-4 &&
      Math.abs(ctx.vz) < 1e-4 &&
      Math.abs(ctx.velocity) <= 0.1 &&
      stepMoveDist < 1e-5
    ) {
      ctx.poseInterp.snap(next.x, next.y, next.z)
      break
    }
  }
  ctx.physicsMs += performance.now() - before
  yield 'present'
  const clampedFrameDt = Math.min(0.12, Math.max(0, dt))
  if (tickPresent.presentStandUp(ctx, clampedFrameDt)) return
  tickPresent.presentCarRollaway(ctx, clampedFrameDt)
  tickPresent.presentCarRide(ctx, keys, clampedFrameDt)
  tickPresent.presentBikeRide(ctx, clampedFrameDt, rideCtrl, keys, dt)
  const actualSpeed = simSteps > 0 ? traveled / (simSteps * step) : Math.hypot(ctx.vx, ctx.vz)
  ctx.visualSpeed =
    actualSpeed < 0.02 && inputMag <= 1e-3 ? 0 : THREE.MathUtils.damp(ctx.visualSpeed, actualSpeed, 22, clampedFrameDt)
  const swimmingNow = ctx.inDeepSwim()
  const onFootStamina =
    !ctx.staminaUnlimited &&
    ctx.active &&
    !ctx.sim.locked &&
    !stuck &&
    !piloting &&
    !aboardGround &&
    !ctx.rides?.boat &&
    !ctx.isPassengerRiding() &&
    !busyFootAnim &&
    !ctx.crashSession &&
    !ctx.combat.f.down &&
    !combatStaggered &&
    !ctx.crouching &&
    (!swimmingNow || ctx.swim?.phase === 'surface') &&
    document.body.dataset.photo !== 'on' &&
    (!isModalOrOverlayOpen() || isOnlyMapOpen())
  const footMovingStamina = inputMag > 0.06 && (traveled > 1e-3 || actualSpeed > 0.15)
  const staminaSnap = ctx.staminaUnlimited
    ? ctx.stamina.reset()
    : ctx.stamina.step(clampedFrameDt, {
        onFoot: onFootStamina,
        wantsRun,
        moving: footMovingStamina,
        walking: onFootStamina && footMovingStamina,
      })
  ctx.emitStamina(staminaSnap)
  let turnDiff = 0
  turnDiff = tickPresent.presentFootLocomotion(
    ctx,
    aboardGround,
    kdSnap,
    inputMag,
    turnDiff,
    clampedFrameDt,
    footRunPlan,
    staminaSnap,
    swimmingNow,
  )
  if (!ctx.standUpSession && !ctx.pickupSession && !kdSnap.isDown && !swimmingNow) ctx.mixer.update(clampedFrameDt)
  {
    const lf = ctx.locomotion.frame // IDOK-602: procedural run/jump over the clip pose; weight 0 off-foot / idle / crouch.
    lf.enabled =
      !aboardGround &&
      !ctx.crashSession &&
      !ctx.standUpSession &&
      !ctx.pickupSession &&
      !kdSnap.isDown &&
      !ctx.combat.f.down &&
      !swimmingNow
    lf.speed = ctx.visualSpeed
    lf.vy = ctx.velocity
    lf.grounded = ctx.grounded
    lf.moving = ctx.visualSpeed > 0.14 || inputMag > 0.06
    lf.crouching = ctx.crouching
    lf.facing = ctx.facing
    lf.jumped = ctx.jumpStage === 'start'
    ctx.locomotion.update(clampedFrameDt)
  }
  ctx.applyCameraHold(dt)
  ctx.follow(dt, false, presentCamera)
  ctx.swim?.present(
    clampedFrameDt,
    ctx.figure.position.x,
    ctx.figure.position.z,
    ctx.facing,
    ctx.camera.position,
    ctx.active && !ctx.rides?.car && !ctx.rides?.bike && !ctx.rides?.boat && !ctx.shopOverlay?.isOpen(),
  )
  ctx.fishing?.tick(dt)
  if (ctx.cigarette.active && !ctx.smoking) ctx.smoking = smokeVisual(ctx.scene, ctx.figure, ctx.camera)
  if (ctx.smoking) {
    showSmokeDiscard(ctx.cigarette.inMouth)
    const label = ctx.cigarette.prompt
    ctx.smokeHint.hidden = !label || !ctx.usable()
    const hint = touchUi()
      ? label
      : {'': '', 撕开: '请按 F 键撕开封条', 拿取: '请按 F 键拿取香烟', 点燃: '请按 F 键点燃香烟', 吸一口: 'F 键吸一口'}[
          label
        ].replace('F', bindingLabel('interact'))
    ctx.updateSmokePrompt(ctx.smokeHint.hidden || touchUi() ? '' : hint)
    if (ctx.smokeHint.textContent !== hint) ctx.smokeHint.textContent = hint
    if (ctx.cigarette.advance(dt)) ctx.smoking.drop()
    const smokeView = ctx.cigarette.view()
    ctx.smoking.tick(dt, smokeView, isFirstPerson())
    ctx.smokeMeter?.sync(
      smokeView,
      getActiveSaveSnapshot().packs.length,
      ctx.active && !isModalOrOverlayOpen() && document.body.dataset.photo !== 'on' && !document.body.dataset.shopOpen,
    )
  }
  const emoteMoving = !!(keys.right || keys.forward || ctx.external?.x || ctx.external?.z)
  if (
    ctx.emote.id &&
    interrupted(ctx.emote.id, emoteMoving, !emotesEnabled() || !ctx.canEmote() || keys.jump || !ctx.grounded)
  )
    ctx.emote.stop()
  ctx.emote.tick(dt, emoteMoving)
  ctx.saluteEnd.show(ctx.emote.holding)
  ctx.ticketHandover.tick(dt)
  if (
    ctx.dutyGearState.hasWhistle ||
    ctx.dutyGearState.hasFlag ||
    ctx.dutyProps.getProbe().printerVisible ||
    ctx.ticketHandover.active
  ) {
    const cdt = Math.min(0.12, Math.max(0, dt))
    if (ctx.dutyFlagHoldTimer > 0) {
      ctx.dutyFlagHoldTimer = Math.max(0, ctx.dutyFlagHoldTimer - cdt)
      if (ctx.dutyFlagHoldTimer <= 0) ctx.dutyFlagHoldMode = null
    }
    if (ctx.emote.id === 4 || ctx.emote.id === 5 || ctx.emote.id === 6) {
      ctx.dutyProps.syncFromEmoteId(ctx.emote.id)
    } else if (ctx.dutyFlagHoldMode && !ctx.dutyProps.isFlagSuppressedByTicket()) {
      ctx.dutyProps.setFlagMode(ctx.dutyFlagHoldMode)
    } else {
      ctx.dutyProps.syncFromEmoteId(ctx.emote.id)
    }
    ctx.dutyProps.update(cdt)
  }
  ctx.combat.tick(actualSpeed > 0.12)
  ctx.net?.tick(dt)
}
