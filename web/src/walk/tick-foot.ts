// Walker control step, on-foot parts: wading into deep water and airborne / high-fall tracking (moved from walk/index.ts tickWalk, IDOK-1128).
import {walkConfig as cfg} from './config'
import {hotbarSlot, selectSlot} from '../ui/hotbar'
import {HIGH_FALL_THRESHOLDS, evaluateHighFallImpact, knockdown, type KnockdownSnapshot} from './knockdown'
import type R from '@dimforge/rapier3d-compat'
import type {WalkCtx} from './walker-ctx'

export function enterSwimFromFoot(
  ctx: WalkCtx,
  aboardGround: boolean,
  busyFootAnim: boolean,
  kdSnap: KnockdownSnapshot,
  next: {x: number; y: number; z: number},
  step: number,
  inputMag: number,
  wantsRun: boolean,
  keys: {right: number; forward: number; run: boolean; crouch: boolean; jump: boolean; ascend: boolean; dive: boolean},
  pos: R.Vector,
  substepHit: '' | 'building' | 'collision',
  bikeSpeed: number,
): number {
  if (!aboardGround && !busyFootAnim && !kdSnap.isDown && !ctx.combat.f.down && !ctx.launch && ctx.swim?.enabled) {
    const foot = next.y - cfg.height / 2
    const sample = ctx.swim.sampleAt(next.x, next.z, foot)
    if (
      sample.water.inWater &&
      !sample.onDryBridge &&
      foot <= sample.water.waterY + 0.14 &&
      sample.water.depth >= 0.22
    ) {
      const enterRes = ctx.swim.stepFixed(
        step,
        {x: next.x, footY: foot, z: next.z},
        {vx: ctx.vx, vy: ctx.velocity, vz: ctx.vz},
        {
          wishX: ctx.wish.x,
          wishZ: ctx.wish.y,
          inputMag,
          wantsSprint: ctx.swimOverrideInput?.sprint !== undefined ? ctx.swimOverrideInput.sprint : wantsRun,
          ascend: ctx.swimOverrideInput?.ascend !== undefined ? ctx.swimOverrideInput.ascend : Boolean(keys.ascend),
          jumpPulse: false,
          dive: ctx.swimOverrideInput?.dive !== undefined ? ctx.swimOverrideInput.dive : Boolean(keys.dive),
          cameraPitch: ctx.pitch,
          facingYaw: ctx.facing,
          canSprint: ctx.staminaUnlimited || ctx.stamina.getSnapshot().canRun,
        },
      )
      if (enterRes.snapshot.inWater) {
        ctx.resetAirTracker(enterRes.resolvedFootY)
        next.y = enterRes.resolvedFootY + cfg.height / 2
        ctx.vx = enterRes.vx
        ctx.vz = enterRes.vz
        ctx.velocity = enterRes.vy
        ctx.grounded = enterRes.snapshot.phase === 'wading'
        if (enterRes.snapshot.phase === 'surface') {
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
      }
    }
  } else if (ctx.sim.wet(next.x, next.z)) {
    const foot = next.y - cfg.height / 2,
      deck = ctx.sim.surface(next.x, next.z, 'deck')
    if (!deck || foot < deck.y - 0.35) {
      // A raised carriageway can cross a wet terrain cell without a
      // separate bridge deck. Require solid support above the waterline.
      // Reach 3.6 m down from foot+0.6 (to foot-3.0 m) so jumping (+1.2 m)
      // and vaulting bridge railings (+1.08 m + jump) keep landmark bridge
      // support while staying strictly below overhead spans from underneath.
      const tread =
        ctx.sim.surface(next.x, next.z, 'landmark', foot + 0.6, 3.6) ?? ctx.sim.groundSurface(next.x, next.z, foot)
      const tile = ctx.sim.tileAt(next.x, next.z),
        water = tile && ctx.stream.loaded.get(tile)?.water
      const level =
        tile && water
          ? water[Math.round((next.z - tile.z) / 4) * 65 + Math.round((next.x - tile.x) / 4)] / 10
          : Infinity
      if (!tread || tread.y < level) {
        next.x = pos.x
        next.z = pos.z
        ctx.vx = ctx.vz = 0
        ctx.blockedWater = true
        if (!ctx.rides?.bike || !substepHit) {
          ctx.rides?.stop()
          bikeSpeed = 0
        }
      }
    }
  }
  return bikeSpeed
}

export function trackAirborne(
  ctx: WalkCtx,
  canTrackAir: boolean,
  next: {x: number; y: number; z: number},
  preStepFootY: number,
  preLandVy: number,
  wasGroundedStep: boolean,
  aboardGround: boolean,
) {
  if (canTrackAir && !ctx.blockedWater) {
    const curFootY = next.y - cfg.height / 2
    if (!ctx.grounded) {
      if (!ctx.airTracked) {
        ctx.airTracked = true
        ctx.airLaunchFootY = preStepFootY
        ctx.airPeakFootY = Math.max(preStepFootY, curFootY)
        ctx.airMinVy = Math.min(0, preLandVy)
      } else {
        ctx.airPeakFootY = Math.max(ctx.airPeakFootY, curFootY)
        ctx.airMinVy = Math.min(ctx.airMinVy, preLandVy)
      }
    } else if (ctx.airTracked || (!wasGroundedStep && ctx.airMinVy <= -HIGH_FALL_THRESHOLDS.minLandingSpeedMs)) {
      const peak = ctx.airTracked ? ctx.airPeakFootY : Math.max(preStepFootY, curFootY)
      const launch = ctx.airTracked ? ctx.airLaunchFootY : preStepFootY
      const landSpd = Math.max(-preLandVy, -ctx.airMinVy)
      const hf = evaluateHighFallImpact({
        peakDropM: peak - curFootY,
        netDropM: launch - curFootY,
        landingSpeedMs: landSpd,
        horizontalVx: ctx.vx,
        horizontalVz: ctx.vz,
        yaw: ctx.figure.rotation.y,
      })
      ctx.resetAirTracker(curFootY)
      if (hf && (!ctx.trafficDutyRef || ctx.trafficDutyRef.canStartKnockdown())) {
        if (ctx.wasBike && ctx.rides?.bike && !ctx.crashSession) {
          const side: -1 | 1 = ctx.rides.lean >= 0 ? 1 : -1
          ctx.triggerTwoWheelCrash('impact', side, {
            kind: 'high_fall',
            reason: 'high_fall',
            severity: hf.severity,
            dir: hf.dir,
            speedMs: hf.impactSpeed + hf.verticalSpeed * 0.35,
          })
        } else if (!aboardGround && !knockdown.isDown) {
          ctx.emote.stop()
          ctx.cancelSmoke()
          ctx.jumpTimer = 0
          ctx.crouching = false
          knockdown.triggerKnockdown('high_fall', hf.dir, hf.severity, {
            yaw: ctx.figure.rotation.y,
            fallHeight: hf.fallHeight,
            verticalSpeed: hf.verticalSpeed,
            impactSpeed: hf.impactSpeed,
            fromRide: false,
          })
          ctx.syncKnockdownDomState(true)
        }
      }
    } else {
      ctx.airLaunchFootY = curFootY
      ctx.airPeakFootY = curFootY
      ctx.airMinVy = 0
    }
  }
}
