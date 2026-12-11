import {stepGroundedVelocity} from './velocity.mjs'

const clamp = (value, min, max) => Math.max(min, Math.min(max, value))
const shortestAngle = (from, to) => {
  let delta = (to - from + Math.PI) % (Math.PI * 2) - Math.PI
  if (delta < -Math.PI) delta += Math.PI * 2
  return delta
}

export const DRY_BLUESTONE_GRIP = Object.freeze({
  slipAmount: 0,
  decelScale: 1,
  gripScale: 1,
  accelScale: 1,
  pivotScale: 1,
  fastDropScale: 1,
})

function smoothstep(edge0, edge1, value) {
  const t = clamp((value - edge0) / (edge1 - edge0), 0, 1)
  return t * t * (3 - 2 * t)
}

function softBox(x, z, minX, maxX, minZ, maxZ, feather) {
  const wx = smoothstep(minX - feather, minX + feather, x) * (1 - smoothstep(maxX - feather, maxX + feather, x))
  const wz = smoothstep(minZ - feather, minZ + feather, z) * (1 - smoothstep(maxZ - feather, maxZ + feather, z))
  return wx * wz
}

/** The Walker's world-space wet-paving classifier, without its rendering dependencies. */
export function classifyBluestoneZone(x, z) {
  const zhengyangCore = softBox(x, z, -695, -510, -205, 220, 12)
  const dongxiPlaza = softBox(x, z, -650, -370, -215, -75, 10)
  const mainStreetRaw = Math.max(zhengyangCore, dongxiPlaza)
  const narrowAlley = softBox(x, z, -455, -355, -315, -155, 9)
  const courtyard = softBox(x, z, -705, -455, -740, -215, 10)
  const ronghuShore = softBox(x, z, -1620, -1180, 40, 260, 14)
  const shanhuShore = softBox(x, z, -1060, -760, 420, 720, 14)
  const binjiangShore = softBox(x, z, -340, -140, -760, 120, 14)
  const riverside = Math.max(ronghuShore, shanhuShore, binjiangShore)
  const mainStreet = mainStreetRaw * (1 - narrowAlley * 0.92) * (1 - courtyard * 0.85)
  const historic = Math.min(1, Math.max(mainStreet, narrowAlley, courtyard, riverside))
  return {mainStreet, narrowAlley, courtyard, riverside, historic, oldCitySidewalk: 1 - historic}
}

export function computeWetBluestoneGrip(input) {
  const {rain, x, z, surfaceKind, speed} = input
  if (![rain, x, z, speed].every(Number.isFinite) || rain <= 0.1 || (surfaceKind !== 'sidewalk' && surfaceKind !== 'landmark')) {
    return DRY_BLUESTONE_GRIP
  }
  const zone = classifyBluestoneZone(x, z)
  const scenicSlip = Math.max(zone.narrowAlley * 0.72, zone.mainStreet * 0.52, zone.riverside * 0.52, zone.courtyard * 0.48)
  const surfaceSlip = surfaceKind === 'sidewalk' ? Math.max(zone.oldCitySidewalk, scenicSlip) : scenicSlip
  if (!(surfaceSlip > 0.01)) return DRY_BLUESTONE_GRIP
  const rainFactor = smoothstep(0.1, 0.75, rain)
  const slipAmount = Math.min(1, surfaceSlip * rainFactor)
  if (!(slipAmount > 0.005)) return DRY_BLUESTONE_GRIP
  const spdT = clamp((speed - 1.5) / 7, 0, 1)
  return {
    slipAmount,
    decelScale: (0.095 + 0.175 * spdT) ** slipAmount,
    gripScale: (0.14 + 0.06 * spdT) ** slipAmount,
    accelScale: 0.68 ** slipAmount,
    pivotScale: 0.68 ** slipAmount,
    fastDropScale: 0.65 ** slipAmount,
  }
}

/** Verbatim on-foot air-control rule: held input steers, released input only damps at 2.5 m/s². */
export function stepAirVelocity(vx, vz, wishX, wishZ, inputMag, targetSpeed, dt, cfg) {
  const targetVx = wishX * targetSpeed
  const targetVz = wishZ * targetSpeed
  const dvx = targetVx - vx
  const dvz = targetVz - vz
  const diff = Math.hypot(dvx, dvz)
  if (diff <= 1e-5) return {vx, vz}
  const maxDelta = (inputMag > 1e-3 ? cfg.airAccel : 2.5) * dt
  if (diff <= maxDelta) return {vx: targetVx, vz: targetVz}
  return {vx: vx + dvx / diff * maxDelta, vz: vz + dvz / diff * maxDelta}
}

export function createFootKinematics(spawn, cfg) {
  return {
    vx: 0,
    vy: 0,
    vz: 0,
    facing: spawn.yaw ?? 0,
    grounded: false,
    wasGroundedFoot: true,
    crouching: false,
    jumpStage: 'none',
    jumpStageTimer: 0,
    coyoteTimer: 0,
    jumpTimer: 0,
    visualSpeed: 0,
  }
}

export function restoreFootKinematics(target, source, cfg) {
  if (!source || typeof source !== 'object') throw new TypeError('foot state is missing')
  for (const field of ['vx', 'vy', 'vz', 'facing', 'jumpStageTimer', 'coyoteTimer', 'jumpTimer', 'visualSpeed']) {
    if (!Number.isFinite(source[field])) throw new RangeError(`foot ${field} is invalid`)
  }
  if (!['none', 'start', 'air', 'land'].includes(source.jumpStage)) throw new RangeError('jump stage is invalid')
  for (const field of ['grounded', 'wasGroundedFoot', 'crouching']) {
    if (typeof source[field] !== 'boolean') throw new TypeError(`foot ${field} is invalid`)
  }
  Object.assign(target, structuredClone(source))
  target.facing = Number.isFinite(target.facing) ? target.facing : 0
  if (!Number.isFinite(target.coyoteTimer) || target.coyoteTimer < 0 || target.coyoteTimer > cfg.coyote + 1e-9) {
    throw new RangeError('coyote timer is invalid')
  }
  if (!Number.isFinite(target.jumpTimer) || target.jumpTimer < 0 || target.jumpTimer > cfg.jumpBuffer + 1e-9) {
    throw new RangeError('jump buffer is invalid')
  }
  return target
}

export function prepareFootTick(foot, intent, cfg, deepSwim = false) {
  foot.crouching = !deepSwim && foot.grounded && intent.crouch && !intent.wantsRun
  if (intent.jump && !deepSwim) foot.jumpTimer = cfg.jumpBuffer
}

export function controlFootSubstep(foot, intent, cfg, env) {
  if (foot.grounded) foot.coyoteTimer = cfg.coyote
  else foot.coyoteTimer = Math.max(0, foot.coyoteTimer - cfg.dt)
  if (foot.jumpTimer > 0 && foot.coyoteTimer > 0) {
    // The existing Walker uses jump height in metres, not a hand-written vertical velocity.
    foot.vy = Math.sqrt(-2 * cfg.gravity * cfg.jump)
    foot.grounded = false
    foot.coyoteTimer = 0
    foot.jumpTimer = 0
    foot.crouching = false
    foot.jumpStage = 'start'
    foot.jumpStageTimer = 0
    env.setSnap(false)
  } else {
    foot.jumpTimer = Math.max(0, foot.jumpTimer - cfg.dt)
  }
  if (foot.vy <= 0) env.setSnap(true)

  const targetSpeed = (foot.crouching ? cfg.crouch : intent.wantsRun ? cfg.run : cfg.walk) * intent.inputMag
  if (!foot.grounded) {
    const next = stepAirVelocity(foot.vx, foot.vz, intent.wishX, intent.wishZ, intent.inputMag, targetSpeed, cfg.dt, cfg)
    foot.vx = next.vx
    foot.vz = next.vz
    return
  }
  const pos = env.body.translation()
  const wetGrip = env.rain > 0.1 ? computeWetBluestoneGrip({
    rain: env.rain,
    x: pos.x,
    z: pos.z,
    speed: Math.hypot(foot.vx, foot.vz),
    surfaceKind: env.surfaceKind(),
  }) : DRY_BLUESTONE_GRIP
  const next = stepGroundedVelocity(
    foot.vx,
    foot.vz,
    intent.wishX,
    intent.wishZ,
    intent.inputMag,
    targetSpeed,
    cfg.dt,
    cfg,
    !foot.crouching,
    wetGrip,
  )
  foot.vx = next.vx
  foot.vz = next.vz
}

export function settleFootContact(foot, contact) {
  const {move, requestedVertical, nowGrounded, next} = contact
  if (foot.vy <= 0) {
    if (nowGrounded) {
      foot.grounded = true
      foot.vy = 0
    } else if (move.y > requestedVertical * 0.25 && Math.abs(move.y) < 0.005) {
      const ledge = contact.groundSurface(next.x, next.z, next.y - contact.height / 2)
      if (ledge && next.y - contact.height / 2 - ledge.y <= 0.14) {
        foot.grounded = true
        foot.vy = 0
      } else {
        foot.grounded = false
        foot.vy = Math.max(foot.vy, -2)
      }
    } else {
      foot.grounded = false
    }
  } else if (move.y < requestedVertical * 0.25) {
    foot.vy = 0
  }
}

/** Fixed-step form of the Walker's existing start/air/land presentation state machine. */
export function advanceFootPresentation(foot, intent, actualSpeed, dt, deepSwim = false, cfg = null) {
  const tuningJumpStartDuration = cfg?.jumpStartDuration ?? 0.16
  const tuningJumpLandDuration = cfg?.jumpLandDuration ?? 0.22
  foot.visualSpeed = actualSpeed < 0.02 && intent.inputMag <= 1e-3
    ? 0
    : foot.visualSpeed + (actualSpeed - foot.visualSpeed) * (1 - Math.exp(-22 * dt))
  const velLen = Math.hypot(foot.vx, foot.vz)
  const dirX = velLen > 0.08 ? foot.vx / velLen : intent.inputMag > 0.05 ? intent.wishX : 0
  const dirZ = velLen > 0.08 ? foot.vz / velLen : intent.inputMag > 0.05 ? intent.wishZ : 0
  if ((dirX || dirZ) && !deepSwim) {
    const goal = Math.atan2(-dirX, -dirZ) + (intent.modelYaw ?? 0)
    foot.facing += shortestAngle(foot.facing, goal) * (1 - Math.exp(-24.33 * dt))
  }
  if (deepSwim) return
  const moving = foot.visualSpeed > 0.14 || intent.inputMag > 0.06
  if (!foot.wasGroundedFoot && foot.grounded) {
    foot.jumpStage = moving ? 'none' : 'land'
    foot.jumpStageTimer = 0
  }
  foot.wasGroundedFoot = foot.grounded
  if (!foot.grounded) {
    foot.jumpStageTimer += dt
    if (!(foot.jumpStage === 'start' && foot.jumpStageTimer < tuningJumpStartDuration && foot.vy > 1.2)) foot.jumpStage = 'air'
  } else if (foot.jumpStage === 'land') {
    foot.jumpStageTimer += dt
    if (moving || foot.jumpStageTimer >= tuningJumpLandDuration) foot.jumpStage = 'none'
  } else if (foot.grounded && foot.jumpStage !== 'land') {
    // Preserve 'none'; a start touching a ceiling is resolved to air on the next non-grounded frame.
  }
}
