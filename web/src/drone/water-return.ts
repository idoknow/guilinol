import {campusReturn} from './campus-return.ts'

export interface ShoreReturnProbes {
  /** Preferred real wet-cell probe (aligned with walk physics `wet`, excluding dry bridge decks). */
  wetWaterAt?: (x: number, z: number, refY?: number) => number | null
  /** Legacy open-water probe fallback. */
  waterY?: (x: number, z: number) => number | null
  /** Loaded-tile ground elevation in metres; MUST return NaN when the tile is not loaded. */
  groundAt: (x: number, z: number) => number
  /** Walk-physics flat dry ground search (reuses Rapier `findFlatGround` with exclusion filter). */
  findWalkableDry?: (x: number, z: number, exclude: (x: number, z: number) => boolean) => ShorePoint | null
  blockedAt?: (x: number, y: number, z: number) => boolean
  /** Preferred direction / fallback dry points (e.g. launch home, player position, nearest shore). */
  prefer?: ReadonlyArray<{x: number; z: number}>
  /** Reference Y of the crash/wreck for bridge-deck vs under-bridge disambiguation. */
  refY?: number
  /** When true (e.g. `crash('落水')`), attempt shore return even on a nearshore transition cell. */
  force?: boolean
  /** Maximum terrain slope (radians) accepted by the fallback scan (default ~31.5°). */
  maxSlope?: number
}

export interface ShorePoint {
  x: number
  y: number
  z: number
}

// Bounded radial rings for the O(1) heightfield fallback when walk-physics rescue is unavailable.
const RADII = [6, 12, 20, 30, 44, 62, 84, 110, 140] as const
const DEFAULT_MAX_SLOPE = 0.55
const SLOPE_STEP = 2

/**
 * IDOK-1090: When a drone crashes into water, players cannot stand on the lakebed/riverbed to
 * pick it up or run the 30 s repair. Wash the wreck onto the nearest walkable dry shore
 * (reusing walk physics `findFlatGround` first, then a bounded loaded-tile flat-shore scan),
 * or return null when the crash is already on dry land or the tile is not loaded yet.
 */
export function waterReturn(x: number, z: number, probes: ShoreReturnProbes): ShorePoint | null {
  if (!Number.isFinite(x) || !Number.isFinite(z)) return null

  const waterLevelAt = (cx: number, cz: number, refY?: number): number | null => {
    const wet = probes.wetWaterAt?.(cx, cz, refY) ?? null
    if (wet !== null && Number.isFinite(wet)) return wet
    const open = probes.waterY?.(cx, cz) ?? null
    if (open !== null && Number.isFinite(open)) return open
    return null
  }

  let waterLevel = waterLevelAt(x, z, probes.refY)
  if (waterLevel === null) {
    if (!probes.force) return null
    for (const [dx, dz] of [
      [4, 0],
      [-4, 0],
      [0, 4],
      [0, -4],
    ] as const) {
      const near = waterLevelAt(x + dx, z + dz)
      if (near !== null) {
        waterLevel = near
        break
      }
    }
  }

  const excluded = (cx: number, cz: number) => campusReturn(cx, cz) !== null

  // 1. Prefer walk-physics flat dry ground (already checks loaded tiles, non-wet, 5 m bank margin,
  //    gentle slope, houses, hollow landmark shells, and sidewalk/road/bridge priority).
  if (probes.findWalkableDry) {
    const spot = probes.findWalkableDry(x, z, excluded)
    if (
      spot &&
      Number.isFinite(spot.x) &&
      Number.isFinite(spot.y) &&
      Number.isFinite(spot.z) &&
      !excluded(spot.x, spot.z) &&
      waterLevelAt(spot.x, spot.z, spot.y) === null
    ) {
      return spot
    }
  }

  // 2. Fallback: lightweight bounded scan over loaded tiles with slope + water + campus checks.
  const maxTanSlope = Math.tan(probes.maxSlope ?? DEFAULT_MAX_SLOPE)
  const isFlatAt = (cx: number, cz: number): boolean => {
    const gx0 = probes.groundAt(cx - SLOPE_STEP, cz)
    const gx1 = probes.groundAt(cx + SLOPE_STEP, cz)
    const gz0 = probes.groundAt(cx, cz - SLOPE_STEP)
    const gz1 = probes.groundAt(cx, cz + SLOPE_STEP)
    if (!Number.isFinite(gx0) || !Number.isFinite(gx1) || !Number.isFinite(gz0) || !Number.isFinite(gz1)) {
      return false
    }
    return Math.hypot(gx1 - gx0, gz1 - gz0) / (2 * SLOPE_STEP) <= maxTanSlope
  }

  const drySpot = (cx: number, cz: number, minWaterY: number | null): ShorePoint | null => {
    if (!Number.isFinite(cx) || !Number.isFinite(cz)) return null
    if (excluded(cx, cz)) return null
    if (waterLevelAt(cx, cz) !== null) return null
    const y = probes.groundAt(cx, cz)
    if (!Number.isFinite(y)) return null
    // Reject submerged riverbeds under bridge decks where openWater returns null.
    if (minWaterY !== null && y < minWaterY - 0.05) return null
    if (!isFlatAt(cx, cz)) return null
    if (probes.blockedAt?.(cx, y + 0.6, cz)) return null
    return {x: cx, y, z: cz}
  }

  let preferAngle = 0
  const firstPrefer = probes.prefer?.find(
    p => Number.isFinite(p.x) && Number.isFinite(p.z) && Math.hypot(p.x - x, p.z - z) > 0.5,
  )
  if (firstPrefer) preferAngle = Math.atan2(firstPrefer.z - z, firstPrefer.x - x)

  for (const r of RADII) {
    const steps = Math.min(24, Math.max(8, Math.round((2 * Math.PI * r) / 10)))
    const stepAngle = (2 * Math.PI) / steps
    let edgeHit: ShorePoint | null = null
    for (let i = 0; i < steps; i++) {
      const signed = i === 0 ? 0 : i % 2 === 1 ? Math.ceil(i / 2) : -i / 2
      const angle = preferAngle + signed * stepAngle
      const cos = Math.cos(angle)
      const sin = Math.sin(angle)
      const cx = x + cos * r
      const cz = z + sin * r
      const hit = drySpot(cx, cz, waterLevel)
      if (!hit) continue
      const inland = drySpot(cx + cos * 3, cz + sin * 3, waterLevel)
      if (inland) return inland
      if (!edgeHit) edgeHit = hit
    }
    if (edgeHit) return edgeHit
  }

  // 3. Fallback to preferred dry points (launch home, player position, nearest fishing shore).
  for (const fallback of probes.prefer ?? []) {
    const hit = drySpot(fallback.x, fallback.z, null)
    if (hit) return hit
  }
  return null
}

export interface WreckMigrationCacheEntry {
  rev: number
  x: number
  z: number
}

export interface WaterWreckMigrationDeps<Id extends string> {
  ids: readonly Id[]
  tileRevision: number
  damageOf: (id: Id) => {x: number; y: number; z: number; cause: string} | null
  isTileLoaded: (x: number, z: number) => boolean
  rescue: (id: Id) => ShorePoint | null
  onRelocated: (id: Id, prev: {x: number; y: number; z: number}, shore: ShorePoint) => void
  cache: Map<Id, WreckMigrationCacheEntry>
}

/**
 * IDOK-1090: Migrate old-save water wrecks as soon as their tile finishes loading (regardless of
 * distance from the player), while memoising per `(tileRevision, x, z)` to prevent 1.5 s rescan thrash.
 */
export function migrateLoadedWaterWrecks<Id extends string>(deps: WaterWreckMigrationDeps<Id>): Id[] {
  const moved: Id[] = []
  for (const id of deps.ids) {
    const damage = deps.damageOf(id)
    if (!damage) {
      deps.cache.delete(id)
      continue
    }
    const prev = deps.cache.get(id)
    if (
      prev &&
      prev.rev === deps.tileRevision &&
      Math.abs(prev.x - damage.x) < 1e-3 &&
      Math.abs(prev.z - damage.z) < 1e-3
    ) {
      continue
    }
    if (!deps.isTileLoaded(damage.x, damage.z)) {
      deps.cache.set(id, {rev: deps.tileRevision, x: damage.x, z: damage.z})
      continue
    }
    const before = {x: damage.x, y: damage.y, z: damage.z}
    const shore = deps.rescue(id)
    const after = deps.damageOf(id) ?? before
    deps.cache.set(id, {rev: deps.tileRevision, x: after.x, z: after.z})
    if (shore) {
      deps.onRelocated(id, before, shore)
      moved.push(id)
    }
  }
  return moved
}
