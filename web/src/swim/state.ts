/**
 * Pure swimming physics, water-entry/exit state machine, buoyancy, diving, oxygen, and shore-climb logic (IDOK-951).
 *
 * Dependency-free (zero DOM / zero Three.js / zero Rapier) so fixed-step simulation and unit tests share
 * one deterministic source of truth.
 */

import {
  DEFAULT_SWIM_CONFIG,
  DRY_WATER_SAMPLE,
  type OxygenSnapshot,
  type OxygenTone,
  type ShoreClimbTarget,
  type SwimConfig,
  type SwimFxEvent,
  type SwimInput,
  type SwimPhase,
  type SwimProbe,
  type SwimSnapshot,
  type SwimStroke,
  type WaterSample,
} from './types'

const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v)
const lerp = (a: number, b: number, t: number) => a + (b - a) * t
const smoothstep01 = (t: number) => {
  const c = clamp(t, 0, 1)
  return c * c * (3 - 2 * c)
}

export interface SwimStepEnv {
  /** Current swimmer horizontal position (m). */
  readonly x: number
  readonly z: number
  /** Current foot elevation on land/wading, or chest-derived body reference Y in water (m). */
  readonly footY: number
  /** Current downward/vertical velocity coming from walk physics before water entry (m/s). */
  readonly incomingVy: number
  /** Current horizontal velocity coming from walk physics (m/s). */
  readonly incomingVx: number
  readonly incomingVz: number
  /** Water surface + bed + flow sample at (x, z). */
  readonly water: WaterSample
  /** True if standing on a dry bridge/deck/wharf above the water surface. */
  readonly onDryBridge: boolean
  /** Overhead ceiling elevation above water (m, Infinity if open sky). */
  readonly ceilingY: number
  /** Optional climbable dry bank candidate right in front of the swimmer. */
  readonly climbCandidate: ShoreClimbTarget | null
}

export interface SwimStepResult {
  readonly snapshot: SwimSnapshot
  /** Desired horizontal displacement for this fixed step (m). */
  readonly moveX: number
  readonly moveZ: number
  /** Resolved vertical foot/body base Y for Rapier capsule center = resolvedFootY + height/2. */
  readonly resolvedFootY: number
  /** Resolved horizontal & vertical velocity after this step (m/s). */
  readonly vx: number
  readonly vz: number
  readonly vy: number
  /** True when the swimmer just completed climbing out onto dry land this step. */
  readonly justClimbedOut: boolean
  /** Exact landing position when `justClimbedOut` is true. */
  readonly climbLandPos: {x: number; y: number; z: number; yaw: number} | null
  /** True on the exact step emergency auto-surfacing started (triggers toast/SFX once). */
  readonly triggeredEmergencySurface: boolean
  /** FX / Audio events emitted during this step. */
  readonly events: readonly SwimFxEvent[]
}

export interface SwimController {
  readonly config: Readonly<SwimConfig>
  step(dt: number, env: SwimStepEnv, input: SwimInput): SwimStepResult
  /** Initiates shore climb toward the active climbTarget if available. */
  requestClimbShore(): boolean
  /** Forces oxygen value (for ?verify tests). */
  setOxygen(sec: number, exhausted?: boolean): OxygenSnapshot
  /** Resets all swimming state back to dry land (teleport, respawn, vehicle mount). */
  reset(): SwimSnapshot
  getSnapshot(): SwimSnapshot
  getProbe(): SwimProbe
}

/**
 * Resolves the oxygen display tone from normalized ratio and recovery/exhaustion flags.
 */
export function resolveOxygenTone(
  ratio: number,
  draining: boolean,
  recovering: boolean,
  exhausted: boolean,
  cfg: Pick<SwimConfig, 'oxygenLowRatio' | 'oxygenCriticalRatio'> = DEFAULT_SWIM_CONFIG,
): OxygenTone {
  if (exhausted) return 'exhausted'
  if (ratio >= 0.999 && !draining) return 'full'
  if (ratio <= cfg.oxygenCriticalRatio) return 'critical'
  if (ratio <= cfg.oxygenLowRatio) return 'low'
  if (recovering && !draining) return 'recovering'
  return 'normal'
}

/**
 * Computes wading speed multiplier smoothly from water depth (0..1.02 m).
 */
export function wadeSpeedScale(depth: number, cfg: Pick<SwimConfig, 'wadeEnterDepth' | 'swimEnterDepth'> = DEFAULT_SWIM_CONFIG): number {
  if (depth <= cfg.wadeEnterDepth) return 1
  const t = clamp((depth - cfg.wadeEnterDepth) / Math.max(0.1, cfg.swimEnterDepth - cfg.wadeEnterDepth), 0, 1)
  return lerp(0.92, 0.56, t)
}

export const SWIM_WALKOUT_MAX_RISE = 0.35
export const WADE_WALKOUT_MAX_RISE = 0.45

export interface SwimBankMoveCheck {
  readonly phase: SwimPhase
  readonly waterY: number
  readonly bodyY: number
  readonly footY: number
  readonly candWater: WaterSample
  readonly candOnDryBridge: boolean
  /** Highest solid dry bank/sidewalk/road/deck elevation at candidate point (m), or null if none. */
  readonly candDryY: number | null
  /** Optional low overhanging embankment/curb blocking body level inside a wet boundary cell (m). */
  readonly candLowWallY?: number | null
}

/**
 * Pure horizontal shore-crossing & embankment collision guard (IDOK-951).
 *
 * Prevents bypassing steep stone embankments or teleporting out of water via unbounded `supportAt()`:
 * - `diving` may NEVER cross horizontally onto dry land or burrow into a rising shallow bank.
 * - `surface` may only exit directly onto a gentle shore (`dryY <= waterY + 0.35 m`); steeper banks must be
 *   slid along and climbed via `[F] / Space` (`maxClimbRise = 1.85 m`).
 * - `wading` may only step onto terrain within natural foot step-up (`<= max(waterY, footY) + 0.45 m`).
 */
export function evaluateSwimBankMove(check: SwimBankMoveCheck): boolean {
  const {phase, waterY, bodyY, footY, candWater, candOnDryBridge, candDryY, candLowWallY} = check
  if (phase === 'dry' || phase === 'climbing') return true

  const hasWaterY = Number.isFinite(waterY)
  const candInOpenWater = candWater.inWater && !candOnDryBridge

  if (phase === 'diving') {
    if (!candInOpenWater) return false
    // Prevent diving horizontally straight into a steeply rising riverbed/bank.
    if (candWater.depth < 0.72 && Number.isFinite(candWater.bedY) && candWater.bedY > bodyY - 0.22) {
      return false
    }
    if (candLowWallY !== undefined && candLowWallY !== null && Number.isFinite(candLowWallY)) {
      if (hasWaterY && candLowWallY > waterY + SWIM_WALKOUT_MAX_RISE && candLowWallY < waterY + 2.2) {
        return false
      }
    }
    return true
  }

  if (phase === 'surface') {
    if (candInOpenWater) {
      if (candLowWallY !== undefined && candLowWallY !== null && Number.isFinite(candLowWallY)) {
        if (hasWaterY && candLowWallY > waterY + SWIM_WALKOUT_MAX_RISE && candLowWallY < waterY + 2.2) {
          return false
        }
      }
      return true
    }
    if (!hasWaterY || candDryY === null || !Number.isFinite(candDryY)) return false
    return candDryY <= waterY + SWIM_WALKOUT_MAX_RISE
  }

  // `wading`
  if (candInOpenWater) return true
  if (candDryY === null || !Number.isFinite(candDryY)) return false
  const refY = hasWaterY ? Math.max(waterY, footY) : footY
  return candDryY <= refY + WADE_WALKOUT_MAX_RISE
}

export function createSwimController(overrides?: Partial<SwimConfig>): SwimController {
  const cfg: SwimConfig = {...DEFAULT_SWIM_CONFIG, ...overrides}

  let phase: SwimPhase = 'dry'
  let stroke: SwimStroke = 'none'
  let waterY = NaN
  let bedY = NaN
  let depth = 0
  let submersion = 0
  let bodyY = 0
  let vx = 0
  let vz = 0
  let vy = 0
  let swimSpeed = 0
  let flowX = 0
  let flowZ = 0
  let strokePhase = 0
  let poseWeight = 0
  let bodyPitch = 0
  let bobTime = 0
  let bobOffset = 0
  let headUnderWater = false
  let wadeStepAccum = 0
  let strokeFxAccum = 0
  let kickFxAccum = 0
  let bubbleFxAccum = 0
  let plungeDipTimer = 0

  // Oxygen state
  let oxygen = cfg.oxygenMaxSec
  let exhausted = false
  let emergencySurfacing = false
  let emergencyTrapTimer = 0
  let needsShoreRescue = false
  let oxygenDraining = false
  let oxygenRecovering = false

  // Shore climb state
  let climbTarget: ShoreClimbTarget | null = null
  let activeClimb: {
    startX: number
    startY: number
    startZ: number
    target: ShoreClimbTarget
    elapsed: number
    duration: number
  } | null = null

  function buildOxygenSnapshot(): OxygenSnapshot {
    const ratio = clamp(oxygen / cfg.oxygenMaxSec, 0, 1)
    const tone = resolveOxygenTone(ratio, oxygenDraining, oxygenRecovering, exhausted, cfg)
    const inSwimWater = phase === 'surface' || phase === 'diving' || phase === 'climbing'
    const visible = inSwimWater || ratio < 0.995 || exhausted || emergencySurfacing
    return {
      value: oxygen,
      max: cfg.oxygenMaxSec,
      ratio,
      tone,
      draining: oxygenDraining,
      recovering: oxygenRecovering,
      exhausted,
      emergencySurfacing,
      visible,
    }
  }

  function buildSnapshot(): SwimSnapshot {
    return {
      phase,
      stroke,
      inWater: phase !== 'dry',
      submerged: phase === 'surface' || phase === 'diving',
      waterY,
      bedY,
      depth,
      submersion,
      bodyY,
      vx,
      vz,
      vy,
      swimSpeed,
      flowX,
      flowZ,
      strokePhase,
      poseWeight,
      bodyPitch,
      bobOffset,
      headUnderWater,
      climbTarget,
      climbProgress: activeClimb ? clamp(activeClimb.elapsed / activeClimb.duration, 0, 1) : 0,
      oxygen: buildOxygenSnapshot(),
      needsShoreRescue,
    }
  }

  function getProbe(): SwimProbe {
    const ox = buildOxygenSnapshot()
    return {
      phase,
      stroke,
      inWater: phase !== 'dry',
      submerged: phase === 'surface' || phase === 'diving',
      waterY: Number.isFinite(waterY) ? +waterY.toFixed(3) : null,
      bedY: Number.isFinite(bedY) ? +bedY.toFixed(3) : null,
      depth: +depth.toFixed(3),
      submersion: +submersion.toFixed(3),
      swimSpeed: +swimSpeed.toFixed(3),
      vy: +vy.toFixed(3),
      flowSpeed: +Math.hypot(flowX, flowZ).toFixed(3),
      oxygen: +ox.value.toFixed(2),
      oxygenMax: ox.max,
      oxygenRatio: +ox.ratio.toFixed(3),
      oxygenTone: ox.tone,
      emergencySurfacing: ox.emergencySurfacing,
      canClimbShore: Boolean(climbTarget),
      headUnderWater,
      strokePhase: +strokePhase.toFixed(3),
    }
  }

  function reset(): SwimSnapshot {
    phase = 'dry'
    stroke = 'none'
    waterY = NaN
    bedY = NaN
    depth = 0
    submersion = 0
    bodyY = 0
    vx = 0
    vz = 0
    vy = 0
    swimSpeed = 0
    flowX = 0
    flowZ = 0
    strokePhase = 0
    poseWeight = 0
    bodyPitch = 0
    bobOffset = 0
    headUnderWater = false
    wadeStepAccum = 0
    strokeFxAccum = 0
    kickFxAccum = 0
    bubbleFxAccum = 0
    plungeDipTimer = 0
    oxygen = cfg.oxygenMaxSec
    exhausted = false
    emergencySurfacing = false
    emergencyTrapTimer = 0
    needsShoreRescue = false
    oxygenDraining = false
    oxygenRecovering = false
    climbTarget = null
    activeClimb = null
    return buildSnapshot()
  }

  function setOxygen(sec: number, forceExhausted?: boolean): OxygenSnapshot {
    oxygen = clamp(Number.isFinite(sec) ? sec : cfg.oxygenMaxSec, 0, cfg.oxygenMaxSec)
    if (forceExhausted !== undefined) {
      exhausted = forceExhausted
    } else if (oxygen <= 0) {
      exhausted = true
    } else if (oxygen / cfg.oxygenMaxSec >= cfg.oxygenUnlockRatio) {
      exhausted = false
    }
    if (exhausted && phase === 'diving') {
      emergencySurfacing = true
    } else if (!exhausted) {
      emergencySurfacing = false
      emergencyTrapTimer = 0
      needsShoreRescue = false
    }
    return buildOxygenSnapshot()
  }

  function startClimb(startX: number, startY: number, startZ: number, target: ShoreClimbTarget): boolean {
    if (phase !== 'surface' && phase !== 'wading') return false
    phase = 'climbing'
    stroke = 'climb'
    activeClimb = {
      startX,
      startY,
      startZ,
      target,
      elapsed: 0,
      duration: cfg.climbDurationSec,
    }
    vx = 0
    vz = 0
    vy = 0
    emergencySurfacing = false
    emergencyTrapTimer = 0
    needsShoreRescue = false
    return true
  }

  function requestClimbShore(): boolean {
    if (!climbTarget || (phase !== 'surface' && phase !== 'wading')) return false
    return startClimb(lastPosX, lastPosY, lastPosZ, climbTarget)
  }

  let lastPosX = 0
  let lastPosY = 0
  let lastPosZ = 0

  function stepOxygen(dt: number, underwater: boolean, moving: boolean, sprinting: boolean): boolean {
    let triggered = false
    if (underwater) {
      const rate = !moving
        ? cfg.oxygenDrainIdle
        : sprinting
          ? cfg.oxygenDrainSprint
          : cfg.oxygenDrainSwim
      oxygen = Math.max(0, oxygen - rate * dt)
      oxygenDraining = true
      oxygenRecovering = false
      if (oxygen <= 0) {
        exhausted = true
        if (!emergencySurfacing) {
          emergencySurfacing = true
          triggered = true
        }
      }
    } else {
      oxygenDraining = false
      const recoverRate = phase === 'surface' || phase === 'climbing' ? cfg.oxygenRecoverSurface : cfg.oxygenRecoverDry
      if (oxygen < cfg.oxygenMaxSec) {
        oxygen = Math.min(cfg.oxygenMaxSec, oxygen + recoverRate * dt)
        oxygenRecovering = true
      } else {
        oxygenRecovering = false
      }
      if (exhausted && oxygen / cfg.oxygenMaxSec >= cfg.oxygenUnlockRatio) {
        exhausted = false
      }
      emergencySurfacing = false
      emergencyTrapTimer = 0
      needsShoreRescue = false
    }
    return triggered
  }

  function step(rawDt: number, env: SwimStepEnv, input: SwimInput): SwimStepResult {
    const dt = clamp(Number.isFinite(rawDt) ? rawDt : 0, 0, 0.1)
    const events: SwimFxEvent[] = []
    lastPosX = env.x
    lastPosY = env.footY
    lastPosZ = env.z

    // 1. Active shore climb vault takes priority until finished.
    if (phase === 'climbing' && activeClimb) {
      activeClimb.elapsed += dt
      const u = clamp(activeClimb.elapsed / activeClimb.duration, 0, 1)
      const s = smoothstep01(u)
      const nextX = lerp(activeClimb.startX, activeClimb.target.x, s)
      const nextZ = lerp(activeClimb.startZ, activeClimb.target.z, s)
      // Arc smoothly up and over the bank edge without dipping into the stone curb.
      const arcLift = Math.sin(u * Math.PI) * Math.min(0.45, Math.max(0.18, activeClimb.target.rise * 0.35))
      const nextFootY = lerp(activeClimb.startY, activeClimb.target.y, smoothstep01(Math.min(1, u * 1.15))) + arcLift
      bodyY = nextFootY
      poseWeight = 1 - smoothstep01((u - 0.65) / 0.35)
      bodyPitch = lerp(0.52, 0, s)
      headUnderWater = false
      bobOffset = 0
      stepOxygen(dt, false, false, false)

      if (u >= 1) {
        const landed = {
          x: activeClimb.target.x,
          y: activeClimb.target.y,
          z: activeClimb.target.z,
          yaw: activeClimb.target.yaw,
        }
        events.push({kind: 'climb', x: landed.x, y: Number.isFinite(waterY) ? waterY : landed.y, z: landed.z, power: 0.75})
        phase = 'dry'
        stroke = 'none'
        activeClimb = null
        climbTarget = null
        submersion = 0
        poseWeight = 0
        bodyPitch = 0
        vx = 0
        vz = 0
        vy = 0
        swimSpeed = 0
        return {
          snapshot: buildSnapshot(),
          moveX: landed.x - env.x,
          moveZ: landed.z - env.z,
          resolvedFootY: landed.y,
          vx: 0,
          vz: 0,
          vy: 0,
          justClimbedOut: true,
          climbLandPos: landed,
          triggeredEmergencySurface: false,
          events,
        }
      }

      return {
        snapshot: buildSnapshot(),
        moveX: nextX - env.x,
        moveZ: nextZ - env.z,
        resolvedFootY: nextFootY,
        vx: 0,
        vz: 0,
        vy: 0,
        justClimbedOut: false,
        climbLandPos: null,
        triggeredEmergencySurface: false,
        events,
      }
    }

    const effectiveWater = env.onDryBridge ? DRY_WATER_SAMPLE : env.water
    waterY = effectiveWater.inWater ? effectiveWater.waterY : NaN
    bedY = effectiveWater.inWater ? effectiveWater.bedY : NaN
    depth = effectiveWater.inWater ? effectiveWater.depth : 0
    flowX = effectiveWater.inWater ? effectiveWater.flowX : 0
    flowZ = effectiveWater.inWater ? effectiveWater.flowZ : 0
    climbTarget = null

    // 2. Dry state: check water entry transition.
    if (phase === 'dry') {
      stroke = 'none'
      poseWeight = Math.max(0, poseWeight - dt * 6)
      bodyPitch = lerp(bodyPitch, 0, Math.min(1, dt * 10))
      headUnderWater = false
      bobOffset = 0
      stepOxygen(dt, false, false, false)

      // Feet have reached (or dropped below) the water surface — prevents mid-air jumps high over water from snapping early,
      // while allowing walking directly off dry shore onto the water-leveled heightfield to enter smoothly.
      const atOrBelowSurface = effectiveWater.inWater && env.footY <= effectiveWater.waterY + 0.14
      const enteringDeep = atOrBelowSurface && depth >= cfg.swimEnterDepth
      const enteringWade = atOrBelowSurface && depth >= cfg.wadeEnterDepth

      if (enteringDeep) {
        phase = 'surface'
        vx = env.incomingVx * 0.55
        vz = env.incomingVz * 0.55
        const impactSpeed = Math.max(0, -env.incomingVy)
        // Plunge velocity smoothly dips swimmer below surface then buoyancy lifts back up.
        vy = -clamp(impactSpeed * 0.35, 0.22, 2.8)
        plungeDipTimer = impactSpeed > 3.0 ? clamp(impactSpeed * 0.06, 0.15, 0.45) : 0
        // `bodyY` represents the chest/sternum pivot (`H_PIVOT = 1.02`) in surface/diving states.
        bodyY = Math.max(bedY + 0.48, waterY - 0.26)
        submersion = Math.max(0, waterY - bodyY)
        const plungePower = clamp(0.65 + impactSpeed * 0.14, 0.65, 2.0)
        events.push({kind: 'plunge', x: env.x, y: waterY, z: env.z, power: plungePower})
      } else if (enteringWade) {
        phase = 'wading'
        stroke = 'wade'
        vx = env.incomingVx * 0.78
        vz = env.incomingVz * 0.78
        vy = 0
        bodyY = bedY
        submersion = depth
        if (Math.hypot(vx, vz) > 0.6 || -env.incomingVy > 2.2) {
          events.push({kind: 'wade', x: env.x, y: waterY, z: env.z, power: clamp(0.45 + Math.abs(env.incomingVy) * 0.08, 0.45, 1.1)})
        }
      } else {
        submersion = 0
        bodyY = env.footY
        vx = env.incomingVx
        vz = env.incomingVz
        vy = env.incomingVy
        swimSpeed = 0
        return {
          snapshot: buildSnapshot(),
          moveX: 0,
          moveZ: 0,
          resolvedFootY: env.footY,
          vx,
          vz,
          vy,
          justClimbedOut: false,
          climbLandPos: null,
          triggeredEmergencySurface: false,
          events,
        }
      }
    }

    climbTarget = phase === 'surface' || phase === 'wading' ? env.climbCandidate : null

    // 3. Wading state (ankle to waist deep, feet still grounded on riverbed).
    if (phase === 'wading') {
      if (!effectiveWater.inWater || depth < cfg.wadeExitDepth) {
        phase = 'dry'
        stroke = 'none'
        submersion = 0
        headUnderWater = false
        bobOffset = 0
        poseWeight = 0
        bodyPitch = 0
        stepOxygen(dt, false, false, false)
        return {
          snapshot: buildSnapshot(),
          moveX: 0,
          moveZ: 0,
          resolvedFootY: Number.isFinite(bedY) ? bedY : env.footY,
          vx: env.incomingVx,
          vz: env.incomingVz,
          vy: 0,
          justClimbedOut: false,
          climbLandPos: null,
          triggeredEmergencySurface: false,
          events,
        }
      }

      if (depth >= cfg.swimEnterDepth) {
        phase = 'surface'
        bodyY = Math.max(bedY + 0.48, waterY - 0.22)
        vy = 0.2
        events.push({kind: 'plunge', x: env.x, y: waterY, z: env.z, power: 0.6})
      } else {
        // Jump-climb onto a nearby steep bank directly from wading if requested.
        if (input.jumpPulse && env.climbCandidate && env.climbCandidate.rise >= 0.45) {
          startClimb(env.x, bedY, env.z, env.climbCandidate)
          return step(0, env, input)
        }
        stroke = 'wade'
        submersion = depth
        bodyY = bedY
        headUnderWater = false
        bobOffset = 0
        poseWeight = lerp(poseWeight, clamp((depth - 0.35) / 0.65, 0, 0.35), Math.min(1, dt * 8))
        bodyPitch = lerp(bodyPitch, 0, Math.min(1, dt * 8))
        stepOxygen(dt, false, false, false)

        const scale = wadeSpeedScale(depth, cfg)
        const baseSpeed = input.wantsSprint && input.canSprint !== false ? 3.2 : 1.65
        const targetVx = input.wishX * input.inputMag * baseSpeed * scale + flowX * cfg.flowInfluence * clamp(depth, 0, 1) * 0.45
        const targetVz = input.wishZ * input.inputMag * baseSpeed * scale + flowZ * cfg.flowInfluence * clamp(depth, 0, 1) * 0.45
        const blend = 1 - Math.exp(-9 * dt)
        vx = lerp(vx, targetVx, blend)
        vz = lerp(vz, targetVz, blend)
        vy = 0
        swimSpeed = Math.hypot(vx - flowX * 0.3, vz - flowZ * 0.3)

        if (swimSpeed > 0.35) {
          wadeStepAccum += swimSpeed * dt
          if (wadeStepAccum >= 0.95) {
            wadeStepAccum = 0
            events.push({
              kind: 'wade',
              x: env.x,
              y: waterY,
              z: env.z,
              power: clamp(0.35 + depth * 0.5 + swimSpeed * 0.12, 0.35, 1.0),
              dirX: vx,
              dirZ: vz,
            })
          }
        }
        return {
          snapshot: buildSnapshot(),
          moveX: vx * dt,
          moveZ: vz * dt,
          resolvedFootY: bedY,
          vx,
          vz,
          vy: 0,
          justClimbedOut: false,
          climbLandPos: null,
          triggeredEmergencySurface: false,
          events,
        }
      }
    }

    // 4. Surface & Diving swimming states.
    if (!effectiveWater.inWater) {
      // Stepped out onto dry land cleanly.
      phase = 'dry'
      stroke = 'none'
      submersion = 0
      headUnderWater = false
      bobOffset = 0
      poseWeight = 0
      bodyPitch = 0
      stepOxygen(dt, false, false, false)
      return {
        snapshot: buildSnapshot(),
        moveX: 0,
        moveZ: 0,
        resolvedFootY: env.footY,
        vx: vx * 0.5,
        vz: vz * 0.5,
        vy: 0,
        justClimbedOut: false,
        climbLandPos: null,
        triggeredEmergencySurface: false,
        events,
      }
    }

    // Shallow bank exit: surface -> wading smoothly when water depth drops below exit hysteresis.
    if (phase === 'surface' && depth < cfg.swimExitDepth && plungeDipTimer <= 0) {
      phase = 'wading'
      stroke = 'wade'
      bodyY = bedY
      submersion = depth
      vy = 0
      headUnderWater = false
      stepOxygen(dt, false, false, false)
      return {
        snapshot: buildSnapshot(),
        moveX: vx * dt,
        moveZ: vz * dt,
        resolvedFootY: bedY,
        vx,
        vz,
        vy: 0,
        justClimbedOut: false,
        climbLandPos: null,
        triggeredEmergencySurface: false,
        events,
      }
    }

    // Press Space when facing/pushing into a climbable embankment on surface -> climb straight onto shore!
    if (phase === 'surface' && input.jumpPulse && env.climbCandidate) {
      startClimb(env.x, waterY - 1.15, env.z, env.climbCandidate)
      return step(0, env, input)
    }

    bobTime += dt
    const moving = input.inputMag > 0.08
    const sprinting = moving && input.wantsSprint && input.canSprint !== false && !exhausted

    // Transition surface -> diving
    const canDiveHere = depth >= cfg.diveMinWaterDepth && !exhausted && !emergencySurfacing && oxygen / cfg.oxygenMaxSec >= 0.18
    if (phase === 'surface' && input.dive && canDiveHere) {
      phase = 'diving'
      vy = Math.min(vy, -1.15)
      bodyY = Math.min(bodyY, waterY - 0.56)
      events.push({kind: 'dive', x: env.x, y: waterY, z: env.z, power: 0.85})
    }

    let triggeredEmergencySurface = false

    if (phase === 'surface') {
      // Surface buoyancy & stroke selection.
      stroke = !moving ? 'tread' : sprinting ? 'freestyle' : 'breaststroke'
      // Streamlined head-up surface posture (0.98 breaststroke / 1.14 freestyle) so head, neck, shoulders,
      // upper torso, and high-elbow over-water arm recovery read clearly without clipping or orphan shoes.
      const targetPitch = stroke === 'tread' ? 0.14 : stroke === 'freestyle' ? 1.14 : 0.98
      bodyPitch = lerp(bodyPitch, targetPitch, Math.min(1, dt * 8.5))
      poseWeight = lerp(poseWeight, 1, Math.min(1, dt * 10))

      const maxSwimSpeed = !moving ? 0 : sprinting ? cfg.sprintSpeed : cfg.surfaceSpeed
      const relTargetVx = input.wishX * input.inputMag * maxSwimSpeed
      const relTargetVz = input.wishZ * input.inputMag * maxSwimSpeed
      const targetVx = relTargetVx + flowX * cfg.flowInfluence
      const targetVz = relTargetVz + flowZ * cfg.flowInfluence

      const rate = moving ? cfg.waterAccel : cfg.waterDrag
      const blend = 1 - Math.exp(-rate * dt)
      vx = lerp(vx, targetVx, blend)
      vz = lerp(vz, targetVz, blend)
      swimSpeed = Math.hypot(vx - flowX * cfg.flowInfluence, vz - flowZ * cfg.flowInfluence)

      // Buoyancy equilibrium for chest pivot (`H_PIVOT = 1.02`):
      // worldY(h) = bodyY + (h - 1.02) * cos(bodyPitch) + dz * sin(bodyPitch).
      // - tread (0.14 rad): bodyY ≈ waterY - 0.32 -> clean upright tread.
      // - breaststroke (0.98 rad): bodyY ≈ waterY - 0.12 -> head + shoulders unbroken above waterline.
      // - freestyle (1.14 rad): bodyY ≈ waterY - 0.05 -> streamlined torso + breathing head + recovering arm above water,
      //   hips/legs smoothly submerged below waterline.
      const eqPivotY = waterY + 0.14 - 0.46 * Math.cos(bodyPitch)
      const minPivotY = bedY + 0.36
      const ceilingMaxPivotY = Number.isFinite(env.ceilingY) ? env.ceilingY - 0.52 : Infinity
      const targetY = clamp(eqPivotY, minPivotY, Math.min(waterY - 0.02, ceilingMaxPivotY))

      if (plungeDipTimer > 0) plungeDipTimer = Math.max(0, plungeDipTimer - dt)
      // Spring-damper buoyancy so plunging in feels weighty then floats smoothly back to surface.
      const springK = plungeDipTimer > 0 ? 11 : 18
      const dampC = 6.8
      const accelY = (targetY - bodyY) * springK - vy * dampC
      vy += accelY * dt
      bodyY = clamp(bodyY + vy * dt, minPivotY, Math.min(waterY - 0.015, ceilingMaxPivotY))
      if (Math.abs(bodyY - targetY) < 0.01 && Math.abs(vy) < 0.04) vy = 0

      bobOffset = Math.sin(bobTime * (moving ? 3.8 : 2.3)) * (moving ? 0.028 : 0.038)
      submersion = Math.max(0, waterY - bodyY)
      headUnderWater = bodyY + 0.56 * Math.cos(bodyPitch) < waterY - 0.08

      triggeredEmergencySurface = stepOxygen(dt, headUnderWater, moving, sprinting)

      // Stroke cycle & synchronized splash/ripple FX events.
      const cadence = stroke === 'freestyle' ? 7.8 : stroke === 'breaststroke' ? 4.4 : 2.9
      strokePhase += cadence * dt
      strokeFxAccum += dt
      kickFxAccum += dt

      const strokeInterval = stroke === 'freestyle' ? 0.34 : stroke === 'breaststroke' ? 0.68 : 1.05
      if (strokeFxAccum >= strokeInterval) {
        strokeFxAccum = 0
        events.push({
          kind: 'stroke',
          x: env.x,
          y: waterY,
          z: env.z,
          power: stroke === 'freestyle' ? 1.15 : stroke === 'breaststroke' ? 0.72 : 0.38,
          dirX: vx,
          dirZ: vz,
        })
      }
      if (stroke === 'freestyle' && kickFxAccum >= 0.22) {
        kickFxAccum = 0
        events.push({kind: 'kick', x: env.x, y: waterY, z: env.z, power: 0.62, dirX: -vx, dirZ: -vz})
      }
    } else {
      // Diving underwater (3D movement + oxygen drain + emergency ascent boundary).
      stroke = 'underwater'
      poseWeight = lerp(poseWeight, 1, Math.min(1, dt * 10))
      bobOffset = 0

      const maxDiveSpeed = !moving ? 0 : sprinting ? cfg.diveSprintSpeed : cfg.diveSpeed
      const targetVx = input.wishX * input.inputMag * maxDiveSpeed + flowX * cfg.flowInfluence * 0.7
      const targetVz = input.wishZ * input.inputMag * maxDiveSpeed + flowZ * cfg.flowInfluence * 0.7
      const hRate = moving ? cfg.waterAccel * 0.85 : cfg.waterDrag * 1.1
      const hBlend = 1 - Math.exp(-hRate * dt)
      vx = lerp(vx, targetVx, hBlend)
      vz = lerp(vz, targetVz, hBlend)
      swimSpeed = Math.hypot(vx - flowX * cfg.flowInfluence * 0.7, vz - flowZ * cfg.flowInfluence * 0.7)

      let targetVy = 0
      if (emergencySurfacing) {
        targetVy = cfg.emergencyAscendSpeed
      } else if (input.ascend) {
        targetVy = cfg.ascendSpeed
      } else if (input.dive) {
        targetVy = -cfg.descendSpeed
      } else if (moving) {
        // Gentle camera-pitch swim steering while moving forward underwater.
        // In walk camera, pitch > 0.3 looks down; pitch < 0.15 looks up.
        const pitchDelta = clamp((0.28 - input.cameraPitch) * 1.35, -0.85, 0.85)
        targetVy = pitchDelta * maxDiveSpeed * 0.45
      } else {
        // Slight neutral-buoyancy upward drift when hovering idle underwater.
        targetVy = 0.08
      }

      vy = lerp(vy, targetVy, 1 - Math.exp(-6.5 * dt))

      // Clamp between riverbed floor clearance and water surface (or overhead bridge ceiling).
      const effectiveFloor = Math.min(cfg.diveFloorClearance, Math.max(0.45, depth - 0.56))
      const minDiveY = bedY + effectiveFloor
      const ceilingDiveCap = Number.isFinite(env.ceilingY) ? env.ceilingY - 0.55 : Infinity
      const maxDiveY = Math.min(waterY - 0.14, ceilingDiveCap)
      const prevBodyY = bodyY
      bodyY = clamp(bodyY + vy * dt, minDiveY, Math.max(minDiveY, maxDiveY))

      // Sleek horizontal underwater glide (±10..20 deg around π/2) — level out near riverbed so hands never stab mud.
      let divePitch = clamp(Math.PI * 0.5 - vy * 0.14, 1.22, 1.72)
      if (bodyY <= minDiveY + 0.14) {
        divePitch = Math.min(divePitch, Math.PI * 0.5 - 0.05)
      }
      bodyPitch = lerp(bodyPitch, divePitch, Math.min(1, dt * 7))

      submersion = Math.max(0, waterY - bodyY)
      headUnderWater = submersion >= cfg.diveSurfaceBreakDepth

      // Check breaking back to the water surface!
      const reachedCeiling = Number.isFinite(env.ceilingY) && bodyY >= ceilingDiveCap - 0.05 && ceilingDiveCap < waterY - cfg.diveSurfaceBreakDepth
      if (submersion < cfg.diveSurfaceBreakDepth && !reachedCeiling && (vy >= -0.05 || emergencySurfacing || depth < cfg.diveMinWaterDepth * 0.9)) {
        const wasEmergency = emergencySurfacing
        phase = 'surface'
        stroke = moving ? (sprinting ? 'freestyle' : 'breaststroke') : 'tread'
        emergencySurfacing = false
        emergencyTrapTimer = 0
        needsShoreRescue = false
        headUnderWater = false
        vy = Math.min(vy, 0.65)
        events.push({kind: 'breach', x: env.x, y: waterY, z: env.z, power: wasEmergency ? 1.35 : 0.85})
      } else {
        triggeredEmergencySurface = stepOxygen(dt, true, moving, sprinting)
        if (emergencySurfacing) {
          // Track if trapped under a bridge/culvert while trying to emergency-surface.
          const progressUp = bodyY - prevBodyY
          if (reachedCeiling || progressUp < 0.05 * dt) {
            emergencyTrapTimer += dt
            if (emergencyTrapTimer >= cfg.emergencyTrapRescueSec) {
              needsShoreRescue = true
            }
          } else {
            emergencyTrapTimer = Math.max(0, emergencyTrapTimer - dt * 2)
          }
        }
      }

      const cadence = moving ? (sprinting ? 6.2 : 4.6) : 2.6
      strokePhase += cadence * dt
      bubbleFxAccum += dt
      const oxRatio = oxygen / cfg.oxygenMaxSec
      const bubbleInterval = oxRatio <= cfg.oxygenCriticalRatio ? 0.14 : oxRatio <= cfg.oxygenLowRatio ? 0.22 : 0.36
      if (bubbleFxAccum >= bubbleInterval) {
        bubbleFxAccum = 0
        // Character local forward is -Z rotated by facingYaw -> spawn bubbles right near mouth/head.
        const fwdX = -Math.sin(input.facingYaw)
        const fwdZ = -Math.cos(input.facingYaw)
        events.push({
          kind: 'bubble',
          x: env.x + fwdX * 0.54,
          y: bodyY + 0.14,
          z: env.z + fwdZ * 0.54,
          power: oxRatio <= cfg.oxygenCriticalRatio ? 1.35 : 0.85,
          dirX: fwdX,
          dirZ: fwdZ,
        })
      }
    }

    return {
      snapshot: buildSnapshot(),
      moveX: vx * dt,
      moveZ: vz * dt,
      // Rapier capsule center is `resolvedFootY + 0.85`, so `bodyY - 0.85` keeps capsule centered on the swimmer's chest!
      resolvedFootY: bodyY - 0.85,
      vx,
      vz,
      vy,
      justClimbedOut: false,
      climbLandPos: null,
      triggeredEmergencySurface,
      events,
    }
  }

  return {
    config: cfg,
    step,
    requestClimbShore,
    setOxygen,
    reset,
    getSnapshot: buildSnapshot,
    getProbe,
  }
}
