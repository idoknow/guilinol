/**
 * Core types for the Guilin Online swimming system (IDOK-951).
 * Zero DOM / zero Three.js dependencies so state, water queries, and pose math are directly unit-testable in Node.
 */

export type SwimPhase = 'dry' | 'wading' | 'surface' | 'diving' | 'climbing'

export type SwimStroke =
  | 'none'
  | 'wade'
  | 'tread'
  | 'breaststroke'
  | 'freestyle'
  | 'underwater'
  | 'climb'

export type OxygenTone =
  | 'full'
  | 'normal'
  | 'low'
  | 'critical'
  | 'recovering'
  | 'exhausted'

export type WaterBodyKind = 'none' | 'lijiang' | 'taohua' | 'lake' | 'pond'

export interface WaterSample {
  readonly inWater: boolean
  /** Rendered water surface elevation (m). NaN when dry. */
  readonly waterY: number
  /** Underlying riverbed / ground elevation (m). NaN when dry. */
  readonly bedY: number
  /** Positive water column depth (waterY - bedY, m). 0 when dry. */
  readonly depth: number
  /** Downstream horizontal river current velocity (m/s). */
  readonly flowX: number
  readonly flowZ: number
  readonly bodyKind: WaterBodyKind
}

export const DRY_WATER_SAMPLE: Readonly<WaterSample> = Object.freeze({
  inWater: false,
  waterY: NaN,
  bedY: NaN,
  depth: 0,
  flowX: 0,
  flowZ: 0,
  bodyKind: 'none',
})

export interface ShoreClimbTarget {
  readonly x: number
  readonly y: number
  readonly z: number
  readonly dist: number
  readonly rise: number
  readonly yaw: number
}

export interface SwimInput {
  /** Normalized world horizontal wish direction (x, z) and magnitude 0..1. */
  readonly wishX: number
  readonly wishZ: number
  readonly inputMag: number
  /** Sprint / freestyle boost intent (Shift or full touch stick). */
  readonly wantsSprint: boolean
  /** Ascend / surface / climb-shore intent (Space held or touch jump held). */
  readonly ascend: boolean
  /** One-shot jump/climb press pulse for this step. */
  readonly jumpPulse: boolean
  /** Dive / submerge intent (X / Ctrl held or touch dive). */
  readonly dive: boolean
  /** Camera pitch (rad); positive = looking down in walk rig, used subtly when diving forward. */
  readonly cameraPitch: number
  /** Current character yaw (rad). */
  readonly facingYaw: number
  /** Optional external stamina gate for freestyle sprint (defaults to true). */
  readonly canSprint?: boolean
}

export type SwimFxEventKind =
  | 'plunge'
  | 'wade'
  | 'stroke'
  | 'kick'
  | 'dive'
  | 'breach'
  | 'bubble'
  | 'climb'

export interface SwimFxEvent {
  readonly kind: SwimFxEventKind
  readonly x: number
  readonly y: number
  readonly z: number
  /** Normalized intensity 0.2..2.0 (e.g. plunge impact scales with downward speed). */
  readonly power: number
  /** Optional travel direction for wake/splash bias. */
  readonly dirX?: number
  readonly dirZ?: number
}

export interface OxygenSnapshot {
  readonly value: number
  readonly max: number
  readonly ratio: number
  readonly tone: OxygenTone
  readonly draining: boolean
  readonly recovering: boolean
  readonly exhausted: boolean
  readonly emergencySurfacing: boolean
  readonly visible: boolean
}

export interface SwimSnapshot {
  readonly phase: SwimPhase
  readonly stroke: SwimStroke
  readonly inWater: boolean
  readonly submerged: boolean
  readonly waterY: number
  readonly bedY: number
  readonly depth: number
  /** Depth of swimmer body below water surface (m, >=0 when submerged). */
  readonly submersion: number
  /** Current character chest/pelvis anchor Y when swimming/diving; foot Y when wading/dry. */
  readonly bodyY: number
  /** Horizontal swim velocity (m/s) including river flow. */
  readonly vx: number
  readonly vz: number
  /** Vertical velocity in water (m/s). */
  readonly vy: number
  /** Effective speed relative to water (m/s). */
  readonly swimSpeed: number
  /** River current at swimmer position (m/s). */
  readonly flowX: number
  readonly flowZ: number
  /** Continuous stroke cycle phase (radians). */
  readonly strokePhase: number
  /** Smooth 0..1 blend weight for swim pose vs land pose. */
  readonly poseWeight: number
  /** Body forward pitch target (rad, 0 = upright, ~1.16 = breaststroke, ~1.38 = freestyle). */
  readonly bodyPitch: number
  /** Subtle surface wave bob offset (m). */
  readonly bobOffset: number
  /** True when camera/head is below water surface. */
  readonly headUnderWater: boolean
  /** Active climbable shore candidate, if any. */
  readonly climbTarget: ShoreClimbTarget | null
  /** 0..1 progress while phase === 'climbing'. */
  readonly climbProgress: number
  /** Oxygen telemetry. */
  readonly oxygen: OxygenSnapshot
  /** True if trapped underwater during emergency surfacing and needs shore rescue. */
  readonly needsShoreRescue: boolean
}

export interface SwimProbe {
  readonly phase: SwimPhase
  readonly stroke: SwimStroke
  readonly inWater: boolean
  readonly submerged: boolean
  readonly waterY: number | null
  readonly bedY: number | null
  readonly depth: number
  readonly submersion: number
  readonly swimSpeed: number
  readonly vy: number
  readonly flowSpeed: number
  readonly oxygen: number
  readonly oxygenMax: number
  readonly oxygenRatio: number
  readonly oxygenTone: OxygenTone
  readonly emergencySurfacing: boolean
  readonly canClimbShore: boolean
  readonly headUnderWater: boolean
  readonly strokePhase: number
}

export interface SwimConfig {
  readonly wadeEnterDepth: number
  readonly wadeExitDepth: number
  readonly swimEnterDepth: number
  readonly swimExitDepth: number
  readonly diveMinWaterDepth: number
  readonly diveFloorClearance: number
  readonly diveSurfaceBreakDepth: number
  readonly maxClimbRise: number
  readonly climbDurationSec: number
  readonly surfaceSpeed: number
  readonly sprintSpeed: number
  readonly diveSpeed: number
  readonly diveSprintSpeed: number
  readonly ascendSpeed: number
  readonly descendSpeed: number
  readonly emergencyAscendSpeed: number
  readonly waterAccel: number
  readonly waterDrag: number
  readonly flowInfluence: number
  readonly oxygenMaxSec: number
  readonly oxygenDrainIdle: number
  readonly oxygenDrainSwim: number
  readonly oxygenDrainSprint: number
  readonly oxygenRecoverSurface: number
  readonly oxygenRecoverDry: number
  readonly oxygenLowRatio: number
  readonly oxygenCriticalRatio: number
  readonly oxygenUnlockRatio: number
  readonly emergencyTrapRescueSec: number
}

export const DEFAULT_SWIM_CONFIG: Readonly<SwimConfig> = Object.freeze({
  wadeEnterDepth: 0.22,
  wadeExitDepth: 0.16,
  swimEnterDepth: 1.02,
  swimExitDepth: 0.84,
  diveMinWaterDepth: 1.42,
  diveFloorClearance: 0.78,
  diveSurfaceBreakDepth: 0.45,
  maxClimbRise: 1.85,
  climbDurationSec: 0.42,
  surfaceSpeed: 2.25,
  sprintSpeed: 3.55,
  diveSpeed: 2.05,
  diveSprintSpeed: 2.75,
  ascendSpeed: 1.85,
  descendSpeed: 1.65,
  emergencyAscendSpeed: 2.45,
  waterAccel: 6.4,
  waterDrag: 3.2,
  flowInfluence: 0.85,
  oxygenMaxSec: 24,
  oxygenDrainIdle: 0.75,
  oxygenDrainSwim: 1.0,
  oxygenDrainSprint: 1.45,
  oxygenRecoverSurface: 5.5,
  oxygenRecoverDry: 8.0,
  oxygenLowRatio: 0.35,
  oxygenCriticalRatio: 0.18,
  oxygenUnlockRatio: 0.35,
  emergencyTrapRescueSec: 3.5,
})
