import {classifyBluestoneZone} from '../look/bluestone'

// Subtle wet-bluestone slip inertia for Guilin rainy sidewalks & historic flagstones city-wide.
// 100% no-op in dry weather (rain <= 0.1), on asphalt/grass/non-scenic landmarks, or when airborne/in vehicles.
// Municipal 20-year polished bluestone sidewalks & stone blind paths slip more noticeably than chiseled scenic stone,
// while staying strictly bounded so stopping and cornering always remain responsive and safe.

export interface WetBluestoneGripInput {
  rain: number
  x: number
  z: number
  surfaceKind: string | undefined
  speed: number
}

export interface WetBluestoneGrip {
  slipAmount: number
  decelScale: number
  gripScale: number
  accelScale: number
  pivotScale: number
  fastDropScale: number
}

export interface GroundedFootVelocityConfig {
  walk: number
  accel: number
  decel: number
  grip: number
  pivotBoost: number
}

export interface GroundedVelocityResult {
  vx: number
  vz: number
}

export const DRY_BLUESTONE_GRIP: WetBluestoneGrip = Object.freeze({
  slipAmount: 0,
  decelScale: 1,
  gripScale: 1,
  accelScale: 1,
  pivotScale: 1,
  fastDropScale: 1,
})

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)))
  return t * t * (3 - 2 * t)
}

export function computeWetBluestoneGrip(input: WetBluestoneGripInput): WetBluestoneGrip {
  const {rain, x, z, surfaceKind, speed} = input
  if (
    !Number.isFinite(rain) ||
    !Number.isFinite(x) ||
    !Number.isFinite(z) ||
    !Number.isFinite(speed) ||
    rain <= 0.1 ||
    (surfaceKind !== 'sidewalk' && surfaceKind !== 'landmark')
  ) {
    return DRY_BLUESTONE_GRIP
  }

  const zone = classifyBluestoneZone(x, z)
  const scenicSlip = Math.max(
    zone.narrowAlley * 0.72,
    zone.mainStreet * 0.52,
    zone.riverside * 0.52,
    zone.courtyard * 0.48,
  )
  // Municipal old-city polished sidewalks & carved stone blind paths (surfaceKind === 'sidewalk') are slickest;
  // landmark meshes only slip inside verified scenic bluestone quarters (never indoor mall steps or bridges).
  const surfaceSlip = surfaceKind === 'sidewalk' ? Math.max(zone.oldCitySidewalk, scenicSlip) : scenicSlip
  if (!(surfaceSlip > 0.01)) return DRY_BLUESTONE_GRIP

  const rainFactor = smoothstep(0.1, 0.75, rain)
  const slipAmount = Math.min(1, surfaceSlip * rainFactor)
  if (!(slipAmount > 0.005)) return DRY_BLUESTONE_GRIP

  const spdT = Math.max(0, Math.min(1, (speed - 1.5) / 7.0))
  const decelScale = (0.095 + 0.175 * spdT) ** slipAmount
  const gripScale = (0.14 + 0.06 * spdT) ** slipAmount
  const accelScale = 0.68 ** slipAmount
  const pivotScale = 0.68 ** slipAmount
  const fastDropScale = 0.65 ** slipAmount
  return {slipAmount, decelScale, gripScale, accelScale, pivotScale, fastDropScale}
}

export function stepGroundedFootVelocity(
  vx: number,
  vz: number,
  wishX: number,
  wishZ: number,
  inputMag: number,
  tgtSpd: number,
  step: number,
  cfg: GroundedFootVelocityConfig,
  allowFastDrop: boolean,
  grip: WetBluestoneGrip = DRY_BLUESTONE_GRIP,
): GroundedVelocityResult {
  const decelEff = cfg.decel * grip.decelScale
  if (inputMag <= 1e-3) {
    const curSpd = Math.hypot(vx, vz)
    const drop = decelEff * step
    if (curSpd <= drop || curSpd < 0.08) return {vx: 0, vz: 0}
    const scale = (curSpd - drop) / curSpd
    return {vx: vx * scale, vz: vz * scale}
  }

  let along = vx * wishX + vz * wishZ
  let latX = vx - along * wishX
  let latZ = vz - along * wishZ
  const latLen = Math.hypot(latX, latZ)
  const latDrop = cfg.grip * grip.gripScale * step
  if (latLen <= latDrop) {
    latX = 0
    latZ = 0
  } else {
    const scale = (latLen - latDrop) / latLen
    latX *= scale
    latZ *= scale
  }

  if (along < 0) {
    const reverseRate =
      grip.slipAmount > 0
        ? Math.max(decelEff * cfg.pivotBoost * grip.pivotScale, cfg.decel * 0.28)
        : cfg.decel * cfg.pivotBoost
    along = Math.min(tgtSpd, along + reverseRate * step)
  } else if (along < tgtSpd) {
    along = Math.min(tgtSpd, along + cfg.accel * grip.accelScale * step)
  } else if (along > tgtSpd) {
    const dropRate = allowFastDrop && along > cfg.walk * 1.1 ? 14 * grip.fastDropScale : decelEff
    along = Math.max(tgtSpd, along - dropRate * step)
  }

  return {vx: wishX * along + latX, vz: wishZ * along + latZ}
}
