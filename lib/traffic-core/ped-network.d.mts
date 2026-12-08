// Types for lib/traffic-core/ped-network.mjs (IDOK-1163). Reference: docs/traffic-pedestrians.md.
import type {CoreLink, Network, RawJunction} from './vehicles.mjs'

export const PED_WIDTHS: Readonly<{walk: number; cross: number; jay: number}>
export const MINOR_CLASSES: ReadonlySet<string>

export interface Crossing {
  id: number
  junction: number
  signal: number | null
  halves: {index: number; ax: number; az: number; bx: number; bz: number; inferred: boolean}[]
  ax: number
  az: number
  bx: number
  bz: number
  len: number
  dx: number
  dz: number
  x: number
  z: number
  cx: number
  cz: number
  inferred: boolean
  minor: boolean
}

export type SegmentKind = 'walk' | 'cross' | 'jay'
export interface Segment {
  ax: number
  az: number
  bx: number
  bz: number
  len: number
  dx: number
  dz: number
  kind: SegmentKind
  width: number
  crossing: Crossing | {jay: true; signal: null; [key: string]: unknown} | null
}

export function segment(
  ax: number,
  az: number,
  bx: number,
  bz: number,
  kind?: SegmentKind,
  width?: number,
  crossing?: Segment['crossing'],
): Segment
export function buildCrossings(junctions: RawJunction[] | undefined, options?: {minorRank?: number}): Crossing[]
export function roadTester(net: Network, margin?: number): (x: number, z: number) => boolean
export function kerbPoint(crossing: Crossing, end: 0 | 1, back?: number): [number, number]
export function junctionRoute(
  crossings: Crossing[],
  random: () => number,
  options?: {tail?: [number, number]; second?: number; onRoad?: ((x: number, z: number) => boolean) | null},
): Segment[] | null
export function jaywalkRoute(
  net: Network,
  link: CoreLink,
  random: () => number,
  options?: {tail?: [number, number]; onRoad?: ((x: number, z: number) => boolean) | null},
): Segment[] | null
