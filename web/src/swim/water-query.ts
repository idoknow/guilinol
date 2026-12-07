/**
 * Pure Guilin water surface, riverbed depth, and river-current queries (IDOK-951).
 *
 * Uses the exact same 2-triangle split and shoreline clipping rule as `web/src/look/water.ts` (`chunkWater`),
 * so water entry/exit aligns with the rendered water surface down to the centimetre.
 * Zero Three.js / DOM dependencies for fast deterministic Node unit tests.
 */

import {DRY_WATER_SAMPLE, type WaterBodyKind, type WaterSample} from './types'

export const WATER_DRY_SENTINEL = -32768
export const WATER_CELL_M = 4
export const WATER_GRID_STRIDE = 65

// Downstream centrelines aligned with Guilin geography & `walk/boat.ts`:
// Lijiang main stem flows roughly north -> south; Taohua River enters from the west.
const LIJIANG_LINE: readonly (readonly [number, number])[] = [
  [130, -1326],
  [130, -950],
  [46, -580],
  [-179, 69],
  [-405, 441],
  [-637, 954],
  [-731, 1363],
  [-645, 1809],
]

const TAOHUA_LINE: readonly (readonly [number, number])[] = [
  [-2150, 264],
  [-1971, 601],
  [-1828, 882],
  [-1614, 1075],
  [-1145, 1033],
  [-856, 1041],
  [-637, 954],
]

// Calm Two-Rivers-Four-Lakes basins: [minX, maxX, minZ, maxZ]
const CALM_LAKE_BOXES: readonly (readonly [number, number, number, number])[] = [
  [-1120, -640, 320, 800],   // Shanhu (杉湖)
  [-1760, -1080, -50, 520],  // Ronghu (榕湖)
  [-1820, -1240, -1420, -50], // Guihu (桂湖)
  [-1260, -10, -1820, -1350], // Mulonghu (木龙湖)
]

const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v)

function smoothstep01(t: number): number {
  const c = clamp(t, 0, 1)
  return c * c * (3 - 2 * c)
}

function closestPolylineTangent(px: number, pz: number, line: readonly (readonly [number, number])[]) {
  let minDistSq = Infinity
  let bestTx = 0
  let bestTz = 0
  for (let i = 0; i < line.length - 1; i++) {
    const [ax, az] = line[i]
    const [bx, bz] = line[i + 1]
    const dx = bx - ax
    const dz = bz - az
    const lenSq = dx * dx + dz * dz
    if (lenSq < 1e-6) continue
    const t = clamp(((px - ax) * dx + (pz - az) * dz) / lenSq, 0, 1)
    const qx = ax + dx * t
    const qz = az + dz * t
    const dSq = (px - qx) ** 2 + (pz - qz) ** 2
    if (dSq < minDistSq) {
      minDistSq = dSq
      const len = Math.sqrt(lenSq)
      bestTx = dx / len
      bestTz = dz / len
    }
  }
  return {dist: Math.sqrt(minDistSq), tx: bestTx, tz: bestTz}
}

/**
 * Samples downstream horizontal river current (m/s) and Guilin water body classification at (x, z).
 * Four Lakes stay calm (0 m/s); Lijiang flows up to ~0.46 m/s; Taohua River flows up to ~0.26 m/s.
 */
export function sampleWaterFlow(
  x: number,
  z: number,
): {flowX: number; flowZ: number; bodyKind: WaterBodyKind} {
  for (const [minX, maxX, minZ, maxZ] of CALM_LAKE_BOXES) {
    if (x >= minX && x <= maxX && z >= minZ && z <= maxZ) {
      return {flowX: 0, flowZ: 0, bodyKind: 'lake'}
    }
  }
  const li = closestPolylineTangent(x, z, LIJIANG_LINE)
  if (li.dist <= 165) {
    // Stronger mid-channel current, tapering smoothly near banks.
    const channelProfile = li.dist <= 120 ? 1 : 1 - smoothstep01((li.dist - 120) / 45)
    const speed = 0.46 * channelProfile
    return {flowX: li.tx * speed, flowZ: li.tz * speed, bodyKind: 'lijiang'}
  }
  const tao = closestPolylineTangent(x, z, TAOHUA_LINE)
  if (tao.dist <= 65) {
    const channelProfile = tao.dist <= 45 ? 1 : 1 - smoothstep01((tao.dist - 45) / 20)
    const speed = 0.26 * channelProfile
    return {flowX: tao.tx * speed, flowZ: tao.tz * speed, bodyKind: 'taohua'}
  }
  return {flowX: 0, flowZ: 0, bodyKind: 'pond'}
}

export interface TileWaterGrid {
  readonly tileX: number
  readonly tileZ: number
  readonly water: ArrayLike<number>
  readonly bed: ArrayLike<number>
}

/**
 * Samples water surface elevation, riverbed height, and positive depth inside a loaded 256 m tile.
 * Mirrors `chunkWater` triangulation (`[c, c+65, c+1]` & `[c+1, c+65, c+66]`) and `shoreLevel` rule.
 */
export function sampleTileWater(px: number, pz: number, grid: TileWaterGrid): WaterSample {
  const gx = (px - grid.tileX) / WATER_CELL_M
  const gz = (pz - grid.tileZ) / WATER_CELL_M
  if (gx < 0 || gx > 64 || gz < 0 || gz > 64) return DRY_WATER_SAMPLE

  const col = clamp(Math.floor(gx), 0, 63)
  const row = clamp(Math.floor(gz), 0, 63)
  const fx = clamp(gx - col, 0, 1)
  const fz = clamp(gz - row, 0, 1)

  const i00 = row * WATER_GRID_STRIDE + col
  const i10 = i00 + 1
  const i01 = i00 + WATER_GRID_STRIDE
  const i11 = i01 + 1

  // Exact triangle split matching `chunkWater` in `web/src/look/water.ts`.
  let v0: number
  let v1: number
  let v2: number
  let w0: number
  let w1: number
  let w2: number
  if (fx + fz <= 1) {
    v0 = i00
    v1 = i01
    v2 = i10
    w0 = 1 - fx - fz
    w1 = fz
    w2 = fx
  } else {
    v0 = i10
    v1 = i01
    v2 = i11
    w0 = 1 - fz
    w1 = 1 - fx
    w2 = fx + fz - 1
  }

  const raw0 = grid.water[v0]
  const raw1 = grid.water[v1]
  const raw2 = grid.water[v2]

  let shoreLevel = Infinity
  let wetCount = 0
  if (raw0 !== WATER_DRY_SENTINEL) {
    wetCount++
    if (raw0 < shoreLevel) shoreLevel = raw0
  }
  if (raw1 !== WATER_DRY_SENTINEL) {
    wetCount++
    if (raw1 < shoreLevel) shoreLevel = raw1
  }
  if (raw2 !== WATER_DRY_SENTINEL) {
    wetCount++
    if (raw2 < shoreLevel) shoreLevel = raw2
  }
  if (wetCount === 0) return DRY_WATER_SAMPLE

  const h0 = raw0 === WATER_DRY_SENTINEL ? shoreLevel : raw0
  const h1 = raw1 === WATER_DRY_SENTINEL ? shoreLevel : raw1
  const h2 = raw2 === WATER_DRY_SENTINEL ? shoreLevel : raw2

  const waterY = (w0 * h0 + w1 * h1 + w2 * h2) / 10
  const bedY = (w0 * grid.bed[v0] + w1 * grid.bed[v1] + w2 * grid.bed[v2]) / 10
  const depth = waterY - bedY
  if (!Number.isFinite(depth) || depth <= 0.02) return DRY_WATER_SAMPLE

  const flow = sampleWaterFlow(px, pz)
  return {
    inWater: true,
    waterY,
    bedY,
    depth,
    flowX: flow.flowX,
    flowZ: flow.flowZ,
    bodyKind: flow.bodyKind,
  }
}

export interface DrySupportCheck {
  /** Elevation of solid dry bridge/deck/landmark/road/sidewalk tread under footY, or null if none. */
  readonly supportY: number | null
}

/**
 * Determines whether a swimmer/walker at (footY, water) is actually supported by a dry bridge/deck/promenade
 * above the waterline and therefore must NOT enter swimming.
 */
export function isDryAboveWater(footY: number, water: WaterSample, drySupportY: number | null): boolean {
  if (!water.inWater) return true
  if (drySupportY === null || !Number.isFinite(drySupportY)) return false
  // On a bridge deck, wharf, or riverside stairs clearly above water surface.
  return drySupportY >= water.waterY + 0.08 && footY >= water.waterY + 0.05 && Math.abs(footY - drySupportY) <= 1.8
}

// Unit wave directions & spatial frequencies matching the two fine wind-ripple waves in `web/src/look/water.ts`.
const FINE_W1_LEN = Math.hypot(0.7, -0.8)
const FINE_W1_X = 0.7 / FINE_W1_LEN
const FINE_W1_Z = -0.8 / FINE_W1_LEN
const FINE_W1_FREQ = 1.3
const FINE_W2_LEN = Math.hypot(-0.9, -0.2)
const FINE_W2_X = -0.9 / FINE_W2_LEN
const FINE_W2_Z = -0.2 / FINE_W2_LEN
const FINE_W2_FREQ = 2.9
const FLOW_TAU = Math.PI * 2

export interface SwimFlowPhaseState {
  readonly phase1: number
  readonly phase2: number
  readonly weight: number
}

/**
 * Pure per-frame periodic advection integrator for river ripples (IDOK-951).
 *
 * Accumulates 1D wave phase offsets modulo `2π` directly from `flow * dt` instead of multiplying
 * a changing `uSwimFlow` by unbounded `uTime`, eliminating phase snap/reversal across bank gradients
 * and keeping calm lakes (`flow = 0`) completely undisturbed.
 */
export function stepSwimFlowPhase(
  prev: SwimFlowPhaseState,
  flowX: number,
  flowZ: number,
  activeStrength: number,
  dt: number,
): SwimFlowPhaseState {
  const cdt = clamp(Number.isFinite(dt) ? dt : 0, 0, 0.1)
  const fx = Number.isFinite(flowX) ? flowX : 0
  const fz = Number.isFinite(flowZ) ? flowZ : 0
  const flowSpd = Math.hypot(fx, fz)
  const targetWeight = activeStrength > 0.02 && flowSpd > 0.02 ? clamp(flowSpd / 0.18, 0, 1) : 0
  const nextWeight = prev.weight + (targetWeight - prev.weight) * (1 - Math.exp(-3.2 * cdt))
  const advScale = 1.35 * cdt
  const p1 = prev.phase1 - (fx * FINE_W1_X + fz * FINE_W1_Z) * FINE_W1_FREQ * advScale
  const p2 = prev.phase2 - (fx * FINE_W2_X + fz * FINE_W2_Z) * FINE_W2_FREQ * advScale
  return {
    phase1: ((p1 % FLOW_TAU) + FLOW_TAU) % FLOW_TAU,
    phase2: ((p2 % FLOW_TAU) + FLOW_TAU) % FLOW_TAU,
    weight: nextWeight < 1e-4 ? 0 : nextWeight,
  }
}
