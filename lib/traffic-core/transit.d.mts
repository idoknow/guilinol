// Types for lib/traffic-core/transit.mjs (IDOK-1165). Reference: docs/traffic-services.md.
import type {CoreLane, CoreLink, Network, routeLinks} from './vehicles.mjs'

export function nearestLane(
  net: Network,
  x: number,
  z: number,
  ux?: number,
  uz?: number,
  maxOff?: number,
): {lane: CoreLane; s: number; off: number} | null
export function matchLine(
  net: Network,
  points: ArrayLike<number>,
  options?: {routeLinks?: typeof routeLinks; closed?: boolean},
): {links: CoreLink[]; coverage: number; gaps: number; skipped: number}
export function placeStop(
  net: Network,
  links: CoreLink[],
  x: number,
  z: number,
  ux: number,
  uz: number,
  minS?: number,
): {lane: CoreLane; s: number; k: number} | null
export function projectOnLine(
  line: {
    n: number
    xs: ArrayLike<number>
    zs: ArrayLike<number>
    arc: ArrayLike<number>
    len: ArrayLike<number>
    total: number
  },
  x: number,
  z: number,
  hint: number,
  window?: number,
): {s: number; off: number}
