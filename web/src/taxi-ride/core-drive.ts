// IDOK-1165: the hailed taxi drives on the shared vehicle core (lib/traffic-core) as a guest of the street
// traffic's core (`Traffic.coreCars`): it follows, waits at lights, yields and pulls in like every other car,
// and street cars see it as a vehicle. Pick-up and drop-off points obey art. 63 (no stop within 30 m of a
// junction, crosswalk or bus stop): the stop moves along the kerb lane to the nearest legal spot.
// Without a street core (legacy driver, cell not loaded) the ride falls back to its own path driving.
import {nearestLane} from '../../../lib/traffic-core/transit.mjs'
import type {CoreLane, Vehicle} from '../../../lib/traffic-core/vehicles.mjs'
import {getLatestTraffic} from '../traffic/sim'

export interface CoreTaxi {
  readonly vehicle: Vehicle
  /** Stop point (kerb), world x/z. */
  readonly stop: {x: number; z: number}
  /** True once parked at the stop. */
  parked(): boolean
  /** Pull out (left indicator, yield to traffic behind) and drive on. */
  depart(): void
  /** Metres driven since `depart`. */
  away(): number
  /** Still driven by the current street core (false after a cell change or a core removal). */
  alive(): boolean
  release(): void
}

const CURB_M = 0.8
const LEGAL_SEARCH_M = 80

export type CoreCarsLike = {
  sim: {
    net: {lanes: Map<number, CoreLane>}
    stopAllowed(lane: CoreLane, s: number): boolean
    plan(v: Vehicle, goal?: unknown): boolean
    dock(v: Vehicle, stop: {lane: CoreLane; s: number; curb?: number}): boolean
    depart(v: Vehicle): void
  }
  addGuest(options: {
    lane: number
    s: number
    v?: number
    kind?: string
    length?: number
    width?: number
  }): Vehicle | null
  removeGuest(v: Vehicle): void
}

function streetCore(): CoreCarsLike | undefined {
  return (getLatestTraffic() as unknown as {coreCars?: CoreCarsLike} | undefined)?.coreCars
}

/** Nearest legal stop on `lane` around `s` (forward first), or null. */
function legalStop(core: CoreCarsLike, lane: CoreLane, s: number): number | null {
  const hi = lane.len - 2
  for (let d = 0; d <= LEGAL_SEARCH_M; d += 2)
    for (const at of d ? [s + d, s - d] : [s]) if (at >= 12 && at <= hi && core.sim.stopAllowed(lane, at)) return at
  return null
}

/** Where to start so the taxi drives `back` metres to reach `s` on `lane` (walks feeders upstream). */
function upstream(lane: CoreLane, s: number, back: number): {lane: CoreLane; s: number} {
  let cur = lane,
    at = s - back
  for (let hops = 0; at < 6 && hops < 6; hops++) {
    const feeders = (cur as unknown as {feeders: {type: string; move?: string; from?: CoreLane}[]}).feeders
    const prev =
      feeders.find(f => f.type === 'conn' && (f.move === 'S' || f.move === 'C'))?.from ??
      feeders.find(f => f.type === 'conn')?.from
    if (!prev?.link) break
    at += prev.len
    cur = prev
  }
  return {lane: cur, s: Math.max(6, Math.min(cur.len, at))}
}

function make(firstCore: CoreCarsLike, firstVehicle: Vehicle, firstKerb: CoreLane, at: number): CoreTaxi {
  let core = firstCore,
    vehicle = firstVehicle,
    kerb = firstKerb
  const owner = streetCore() === core
  // Car centre when parked (`at` is the front bumper), eased `CURB_M` to the right.
  const mid = at - vehicle.length / 2
  const stop = {
    x: kerb.ax + kerb.dx * mid - kerb.dz * CURB_M,
    z: kerb.az + kerb.dz * mid + kerb.dx * CURB_M,
  }
  let departX = 0,
    departZ = 0,
    departed = false
  /** The street traffic moved to another cell: carry the taxi over to that cell's core at its current pose. */
  function migrate(): boolean {
    const next = streetCore()
    if (!next || next === core || vehicle.removed) return false
    const hit = nearestLane(next.sim.net as never, vehicle.x, vehicle.z, vehicle.hx, vehicle.hz, 6)
    const target = next.sim.net.lanes.get(kerb.id)
    if (!hit?.lane.link || !target?.link) return false
    const parked = (vehicle.pullOver as {stage?: string} | null | undefined)?.stage === 'stopped'
    const moved = next.addGuest({
      lane: hit.lane.id,
      s: Math.min(hit.lane.len, hit.s + vehicle.length / 2),
      v: parked ? 0 : vehicle.v,
      kind: 'taxi',
      length: vehicle.length,
      width: vehicle.width,
    })
    if (!moved) return false
    core.removeGuest(vehicle)
    core = next
    vehicle = moved
    kerb = target
    if (departed) next.sim.plan(moved)
    else {
      next.sim.plan(moved, kerb.link)
      next.sim.dock(moved, {lane: kerb, s: at, curb: CURB_M})
    }
    return true
  }
  return {
    get vehicle() {
      return vehicle
    },
    stop,
    parked: () => (vehicle.pullOver as {stage?: string} | null | undefined)?.stage === 'stopped',
    depart() {
      if (departed) return
      departed = true
      departX = vehicle.x
      departZ = vehicle.z
      core.sim.depart(vehicle)
      core.sim.plan(vehicle) // a fresh trip from here (cruising off)
    },
    away: () => (departed ? Math.hypot(vehicle.x - departX, vehicle.z - departZ) : 0),
    alive: () => !vehicle.removed && (!owner || streetCore() === core || migrate()),
    release: () => core.removeGuest(vehicle),
  }
}

/**
 * Starts a taxi `approach` metres before the kerb at (x, z) (heading dx, dz along the road) and docks it at the
 * nearest legal spot. Null when the street core cannot take it (no core, no lane, no legal spot).
 */
export function summonCoreTaxi(
  x: number,
  z: number,
  dx: number,
  dz: number,
  approach: number,
  core: CoreCarsLike | undefined = streetCore(),
): CoreTaxi | null {
  if (!core) return null
  const hit = nearestLane(core.sim.net as never, x, z, dx, dz, 10)
  if (!hit?.lane.link) return null
  const lanes = hit.lane.link.lanes as CoreLane[]
  const kerb = lanes[lanes.length - 1]
  const at = legalStop(core, kerb, hit.s)
  if (at == null) return null
  const start = upstream(kerb, at, approach)
  const vehicle = core.addGuest({lane: start.lane.id, s: start.s, v: 8, kind: 'taxi', length: 4.6, width: 1.8})
  if (!vehicle) return null
  core.sim.plan(vehicle, kerb.link)
  core.sim.dock(vehicle, {lane: kerb, s: at, curb: CURB_M})
  return make(core, vehicle, kerb, at)
}

/** A taxi already standing at (x, z) (drop-off after the ride): parked on the kerb lane, ready to `depart`. */
export function parkCoreTaxi(
  x: number,
  z: number,
  dx: number,
  dz: number,
  core: CoreCarsLike | undefined = streetCore(),
): CoreTaxi | null {
  if (!core) return null
  const hit = nearestLane(core.sim.net as never, x, z, dx, dz, 10)
  if (!hit?.lane.link) return null
  const lanes = hit.lane.link.lanes as CoreLane[]
  const kerb = lanes[lanes.length - 1]
  const at = Math.max(6, Math.min(kerb.len - 1, hit.s))
  const vehicle = core.addGuest({lane: kerb.id, s: at, v: 0, kind: 'taxi', length: 4.6, width: 1.8})
  if (!vehicle) return null
  core.sim.dock(vehicle, {lane: kerb, s: at, curb: CURB_M})
  return make(core, vehicle, kerb, at)
}
