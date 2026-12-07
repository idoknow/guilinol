import {axleHeight} from './lane-surface.ts'
import type {Actor, Position, Track} from './sim-types.ts'
import type {Traffic} from './sim.ts'
export const MOTOR_CLEARANCE = 0.45
export const MEDIAN_HALF_SPAN = 10
export const WALK_MIN_LEN = 2
// IDOK-731: rounded corners. Radius aimed for, longest leg either side of the node, sideways acceleration
// allowed through the turn, braking towards it, and the slowest a turn ever asks for.
export const CORNER_RADIUS = {car: 7, scooter: 4}
export const CORNER_MAX_LEG = {car: 9, scooter: 5}
export const CORNER_LATERAL = {car: 2.2, scooter: 1.8}
export const CORNER_BRAKE = 2
export const CORNER_MIN_SPEED = 2.5
export const CORNER_LEAN_RATE = 5
/** Leg shares tried while the rounded corner would leave the drawn road or touch a quiet zone. */
export const CORNER_SHRINK = [1, 0.6, 0.35]
export const CORNER_RECHECK_S = 5
export type CornerLegs = {legA: number; legB: number; radius: number; checkAt: number}
export const turnBy = (from: number, to: number) => Math.atan2(Math.sin(to - from), Math.cos(to - from))
/** A surface vehicles must not be drawn on: pavement, verge or plaza without carriageway or cycle track. */
export const offRoad = (kinds: readonly number[] | undefined) =>
  !!kinds &&
  kinds.length > 0 &&
  (kinds.includes(1) || kinds.includes(4) || kinds.includes(6)) &&
  !kinds.includes(0) &&
  !kinds.includes(5)
// IDOK-654: a street's whole quota of walkers used to land on the one 2 m scrap of pavement left of it.
export const WALK_MIN_ROAM = 8
export const ROAM_RETRY_S = 4
export const WALK_EDGE_KEEP = 0.45
export const isSafeWalkSurface = (kinds: readonly number[]) =>
  (kinds.includes(1) || kinds.includes(6)) && !kinds.includes(0) && !kinds.includes(5)
export const isVergeSurface = (kinds: readonly number[]) =>
  kinds.includes(4) && !kinds.includes(1) && !kinds.includes(6)
export function trackHeight(track: Track, dist: number) {
  if (track.floor) return axleHeight(track, dist)
  const fraction = Math.min(1, Math.max(0, dist / track.length)),
    heights = track.heights
  if (!heights) return track.start.y + (track.end.y - track.start.y) * fraction
  let lo = 0,
    hi = heights.length / 2 - 1
  while (hi - lo > 1) {
    const mid = (lo + hi) >>> 1
    if (heights[mid * 2] <= fraction) lo = mid
    else hi = mid
  }
  const index = lo * 2
  return (
    heights[index + 1] +
    ((heights[index + 3] - heights[index + 1]) * (fraction - heights[index])) / (heights[index + 2] - heights[index])
  )
}
/** IDOK-753: moves tried by a vehicle clearing a bus path, as (along, aside) unit pairs; aside first, then back, then on. */
export const YIELD_MOVES = [0, 1, 0, -1, -1, 1, -1, -1, -1, 0, 1, 0] as const
/** Seconds a vehicle keeps trying to clear a bus path before it fades out instead. */
export const YIELD_GIVE_UP_S = 7
/** A yielding vehicle that has not got this much (m) further out of the bus path within YIELD_STALL_S is boxed in. */
export const YIELD_PROGRESS_M = 0.15,
  YIELD_STALL_S = 3.5
export const MAX_PLAYER_HIT_SPEED_MS = 24.5 / 3.6
export const HORN_WARN_DIST_M = 26
export const BRAKE_START_DIST_M = 20
export const HORN_IGNORE_GRACE_S = 0.65
let nextActorUid = 1
export function ensureActorId(actor: Actor): string {
  if (!actor.id) actor.id = `actor_${nextActorUid++}`
  return actor.id
}
/** Next `actor_<n>` id; shares the counter with `ensureActorId`. */
export function takeActorUid(): number {
  return nextActorUid++
}
export const WARMUP_S = 1.2,
  TELEPORT = 60
export const DEFAULT_DUTY_CENTER = {x: -168, z: 40}
export const DEFAULT_DUTY_RADIUS = 240
export const SHIZIJIE_MOD_SHOP = {x: -779.4, z: -162.8}
export const WRONG_WAY_LATERAL_OFFSET = -0.55
export const distanceSq = (left: Position, right: Position) =>
  (left.x - right.x) ** 2 + (left.y - right.y) ** 2 + (left.z - right.z) ** 2
export const actorOwners = new WeakMap<Actor, Traffic>()
export function pointToSegmentDistSq(px: number, pz: number, ax: number, az: number, bx: number, bz: number) {
  const dx = bx - ax,
    dz = bz - az,
    lenSq = dx * dx + dz * dz
  if (lenSq < 1e-6) return (px - ax) ** 2 + (pz - az) ** 2
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (pz - az) * dz) / lenSq))
  return (px - ax - dx * t) ** 2 + (pz - az - dz * t) ** 2
}
