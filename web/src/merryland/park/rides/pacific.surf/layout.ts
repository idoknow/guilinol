import type { MldObstacle } from '../../../contract.ts'
import { insideObstacle, isWater } from '../../../collision.ts'
import { getPathQuery } from '../../core/paths.ts'
import { pathEdgeDist } from '../../dress/queue-maze.ts'

export const RIDE_ID = 'pacific.surf'
export const MOD_LABEL = `mod:${RIDE_ID}`
export type Spot = { readonly x: number; readonly z: number; readonly yaw: number }

/** Fit one compact surfboard rack outside the live queue rails and clear of the shared paths. */
export function chooseRack(extra: readonly MldObstacle[], fallback: readonly [number, number]): Spot {
  const rails = extra.filter(o => o.label === `queue:${RIDE_ID}` && o.kind === 'box')
  const xs: number[] = []
  const zs: number[] = []
  for (const o of rails) {
    if (o.kind !== 'box') continue
    const c = Math.cos(o.rot ?? 0), s = Math.sin(o.rot ?? 0)
    for (const u of [-o.hw, o.hw]) for (const v of [-o.hd, o.hd]) {
      xs.push(o.x + u * c + v * s)
      zs.push(o.z - u * s + v * c)
    }
  }
  const edge = pathEdgeDist(getPathQuery())
  const blocked = (x: number, z: number, r: number) => insideObstacle(x, z, r, extra) !== null
  const cx = xs.length ? (Math.min(...xs) + Math.max(...xs)) / 2 : fallback[0]
  const cz = zs.length ? (Math.min(...zs) + Math.max(...zs)) / 2 : fallback[1]
  const candidates: Spot[] = []
  for (const yaw of [0, Math.PI / 2, Math.PI, -Math.PI / 2]) {
    const nx = Math.sin(yaw), nz = Math.cos(yaw)
    for (let d = 2.4; d <= 7; d += 0.4) {
      const x = cx + nx * d, z = cz + nz * d
      if (edge(x, z) < 0.7 || isWater(x, z) || blocked(x, z, 1.15)) continue
      const queueGap = rails.length ? Math.min(...rails.map(o => Math.hypot(o.x - x, o.z - z))) : d
      if (queueGap < 1.2) continue
      candidates.push({ x, z, yaw })
      break
    }
  }
  return candidates.sort((a, b) => Math.hypot(a.x - cx, a.z - cz) - Math.hypot(b.x - cx, b.z - cz))[0]
    ?? { x: fallback[0] + 3, z: fallback[1] + 2, yaw: 0 }
}
