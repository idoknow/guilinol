// Types for lib/traffic-core/axles.mjs (kinematic bicycle model). Reference: docs/traffic-vehicles.md.
export interface AxleSpec {
  wheelbase: number
  frontHang: number
  /** 0 = front axle on the line (rear cuts inside), 1 = corner taken wide (rear axle on the line). */
  follow: number
}
export const TANGENT_SPAN: number
export const MAX_SWING: number
export function axleSpec(length: number): AxleSpec
export function frontAxle(
  p: {x: number; z: number},
  q: {x: number; z: number},
  a: {x: number; z: number},
  b: {x: number; z: number},
  wheelbase: number,
  follow: number,
  out: {x: number; z: number},
): {x: number; z: number}
export function trailAxle<T extends {rx: number; rz: number}>(
  st: T,
  px: number,
  pz: number,
  fx: number,
  fz: number,
  wheelbase: number,
): T
export const BAKE_LEAD: number
export function bakeAxleTrack(
  at: (s: number, out: {x: number; z: number}) => void,
  from: number,
  count: number,
  spec: {wheelbase: number; follow: number; step?: number},
): Float32Array
