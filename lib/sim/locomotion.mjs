import {WALK_TUNING as tuning} from './tuning.mjs'
import {stepAirVelocity, createFootKinematics, prepareFootTick, controlFootSubstep, settleFootContact, advanceFootPresentation, restoreFootKinematics} from './foot-kinematics.mjs'

export {stepAirVelocity}

/**
 * Shared on-foot fixed-step locomotion. Positions come only from the bound Rapier body.
 * The optional swimmer coordinator is installed by the full simulation integration.
 */
export function createLocomotion(options) {
  const cfg = options.tuning ?? tuning
  let body = options.body
  let controller = options.controller
  let capsule = options.capsule
  let io = options.io ?? {}
  const foot = createFootKinematics(options.spawn ?? {}, cfg)
  let swimmer = options.swimmer ?? null
  let jumpPulse = false
  let accumulatorTravel = 0

  function setSnap(on) {
    if (on) controller.enableSnapToGround(cfg.snap)
    else controller.disableSnapToGround()
  }

  function applyFootController() {
    controller.enableAutostep(cfg.step, cfg.stepWidth, false)
    controller.setMaxSlopeClimbAngle(cfg.slope)
    controller.setMinSlopeSlideAngle(cfg.slope)
  }

  function footSubstep(intent) {
    const pos = body.translation()
    const preStepFootY = pos.y - cfg.height / 2
    controlFootSubstep(foot, intent, cfg, {
      body,
      rain: typeof io.rain === 'function' ? io.rain() : 0,
      surfaceKind: () => io.groundSurface?.(pos.x, pos.z, preStepFootY)?.kind,
      setSnap,
    })

    foot.vy += (foot.vy > 0 ? cfg.gravity : cfg.fallGravity) * cfg.dt
    const filterRoad = io.footRoadFilter?.(pos, foot)
    controller.computeColliderMovement(
      capsule,
      {x: foot.vx * cfg.dt, y: foot.vy * cfg.dt, z: foot.vz * cfg.dt},
      undefined,
      undefined,
      filterRoad,
    )
    const move = controller.computedMovement()
    const next = {x: pos.x + move.x, y: pos.y + move.y, z: pos.z + move.z}
    const wasGroundedStep = foot.grounded
    const preLandVy = foot.vy
    settleFootContact(foot, {
      move,
      height: cfg.height,
      requestedVertical: preLandVy * cfg.dt,
      nowGrounded: controller.computedGrounded(),
      next,
      groundSurface: (x, z, y) => io.groundSurface?.(x, z, y) ?? null,
    })
    if (swimmer) {
      const entered = swimmer.enterFromFoot({
        next,
        pos,
        vx: foot.vx,
        vy: foot.vy,
        vz: foot.vz,
        grounded: foot.grounded,
        wishX: intent.wishX,
        wishZ: intent.wishZ,
        inputMag: intent.inputMag,
        wantsRun: intent.wantsRun,
        ascend: intent.ascend,
        dive: intent.dive,
        cameraPitch: intent.cameraPitch,
        facingYaw: foot.facing,
      })
      if (entered) {
        foot.vx = entered.vx
        foot.vy = entered.vy
        foot.vz = entered.vz
        foot.grounded = entered.grounded
        next.y = entered.resolvedFootY + cfg.height / 2
        if (entered.deep) {
          setSnap(false)
          foot.crouching = false
          foot.jumpTimer = 0
        }
      }
    }
    body.setNextKinematicTranslation(next)
    accumulatorTravel += Math.hypot(next.x - pos.x, next.z - pos.z)
    io.stepWorld?.()
    return {wasGroundedStep, preLandVy}
  }

  return {
    rebind(next) {
      body = next.body
      controller = next.controller
      capsule = next.capsule
      if (next.io) io = next.io
    },
    step(intent) {
      jumpPulse = Boolean(intent.buttons & 4)
      prepareFootTick(foot, intent, cfg, swimmer?.deep === true)
      accumulatorTravel = 0
      for (let substep = 0; substep < cfg.substeps; substep++) {
        if (swimmer?.active) {
          const result = swimmer.stepSubstep(foot, intent, jumpPulse, setSnap, applyFootController)
          jumpPulse = false
          accumulatorTravel += result.travel
          io.stepWorld?.()
          continue
        }
        footSubstep(intent)
      }
      const dt = cfg.dt * cfg.substeps
      advanceFootPresentation(foot, intent, accumulatorTravel / dt, dt, swimmer?.deep === true, cfg)
      return this.state()
    },
    state() {
      return {
        vx: foot.vx,
        vy: foot.vy,
        vz: foot.vz,
        v: Math.hypot(foot.vx, foot.vz),
        yaw: foot.facing,
        grounded: foot.grounded,
        crouching: foot.crouching,
        jumpStage: foot.jumpStage,
        jumpStageTimer: foot.jumpStageTimer,
        coyoteTimer: foot.coyoteTimer,
        jumpTimer: foot.jumpTimer,
        visualSpeed: foot.visualSpeed,
        swim: swimmer?.getSnapshot() ?? null,
      }
    },
    snapshot() {
      return {foot: structuredClone(foot), swimmer: swimmer?.snapshot() ?? null}
    },
    restore(snapshot) {
      restoreFootKinematics(foot, snapshot.foot, cfg)
      swimmer?.restore(snapshot.swimmer)
      if (foot.vy > 0 || swimmer?.deep) setSnap(false)
      else setSnap(true)
    },
    requestClimbShore() {
      return swimmer?.requestClimbShore() ?? false
    },
    setOxygen(sec, exhausted) {
      return swimmer?.setOxygen(sec, exhausted) ?? null
    },
    resetSwim() {
      swimmer?.reset()
      foot.jumpTimer = 0
      setSnap(true)
    },
    canMoveSwimTo(...args) {
      return swimmer?.canMoveTo(...args) ?? false
    },
  }
}
