import {campusReturn} from './campus-return.ts'

export interface ShoreReturnProbes {
  waterY?: (x:number, z:number) => number|null
  groundAt: (x:number, z:number) => number
  blockedAt?: (x:number, y:number, z:number) => boolean
  /** Preferred direction / fallback dry points (e.g. launch home, player position, nearest shore). */
  prefer?: ReadonlyArray<{x:number; z:number}>
}

export interface ShorePoint {
  x: number
  y: number
  z: number
}

// Radial rings covering lakes, canals, and the urban Li River channel while staying inside loaded tiles.
const RADII = [4, 8, 12, 16, 20, 26, 32, 40, 50, 62, 76, 92, 112, 136, 164] as const

/**
 * IDOK-1090: When a drone crashes into water, players cannot stand on the lakebed/riverbed to
 * pick it up or run the 30 s repair. Wash the wreck onto the nearest dry, unblocked shore
 * (preferring the bank on the pilot's side), or return null when the crash is already on dry land.
 */
export function waterReturn(x:number, z:number, probes:ShoreReturnProbes):ShorePoint|null {
  if (!Number.isFinite(x) || !Number.isFinite(z)) return null
  const waterLevel = probes.waterY?.(x, z) ?? null
  if (waterLevel === null || !Number.isFinite(waterLevel)) return null

  const drySpot = (cx:number, cz:number, requireAboveWater:boolean):ShorePoint|null => {
    if (!Number.isFinite(cx) || !Number.isFinite(cz)) return null
    if (campusReturn(cx, cz)) return null
    if ((probes.waterY?.(cx, cz) ?? null) !== null) return null
    const y = probes.groundAt(cx, cz)
    if (!Number.isFinite(y)) return null
    // Reject submerged riverbeds under bridge decks where coveredWater makes waterY return null.
    if (requireAboveWater && y < waterLevel - 0.05) return null
    if (probes.blockedAt?.(cx, y + 0.6, cz)) return null
    return {x:cx, y, z:cz}
  }

  let preferAngle = 0
  const firstPrefer = probes.prefer?.find(p => Number.isFinite(p.x) && Number.isFinite(p.z) && Math.hypot(p.x - x, p.z - z) > 0.5)
  if (firstPrefer) preferAngle = Math.atan2(firstPrefer.z - z, firstPrefer.x - x)

  for (const r of RADII) {
    const steps = Math.min(36, Math.max(12, Math.round((2 * Math.PI * r) / 6)))
    const stepAngle = (2 * Math.PI) / steps
    let edgeHit:ShorePoint|null = null
    for (let i = 0; i < steps; i++) {
      const signed = i === 0 ? 0 : (i % 2 === 1 ? Math.ceil(i / 2) : -i / 2)
      const angle = preferAngle + signed * stepAngle
      const cos = Math.cos(angle)
      const sin = Math.sin(angle)
      const cx = x + cos * r
      const cz = z + sin * r
      const hit = drySpot(cx, cz, true)
      if (!hit) continue
      const inland = drySpot(cx + cos * 2, cz + sin * 2, true)
      if (inland) return inland
      if (!edgeHit) edgeHit = hit
    }
    if (edgeHit) return edgeHit
  }

  for (const fallback of probes.prefer ?? []) {
    const hit = drySpot(fallback.x, fallback.z, false)
    if (hit) return hit
  }
  return null
}
