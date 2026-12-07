/**
 * 桂林市人民医院 门急诊楼 (IDOK-950): the numbers the street side needs, safe to import from the main chunk.
 *
 * Hospital coordinates: floor y = 0, the street glass is the plane x = 0 and the building runs to x = -DEPTH; +z is
 * north along the glass. The doors sit on the forecourt (文明路 side) facades of the renmin_hospital landmark, so the
 * world point of a door is where the street walker meets that facade; `out` points onto the forecourt.
 */
export interface HospXZ {
  readonly x: number
  readonly z: number
}

export interface HospDoor {
  readonly id: 'main' | 'er'
  readonly zh: string
  /** Door centre on the indoor glass line (hospital coordinates, x = 0). */
  readonly indoor: HospXZ
  /** Door centre on the landmark facade (world). */
  readonly world: HospXZ
  /** World unit vector pointing out of the building. */
  readonly out: HospXZ
  /** Forecourt height (world y) outside the door. */
  readonly groundY: number
}

export const HOSP_DOOR_HALF_WIDTH = 1.6

const door = (
  id: HospDoor['id'],
  zh: string,
  indoorZ: number,
  wx: number,
  wz: number,
  ox: number,
  oz: number,
  groundY: number,
): HospDoor => {
  const n = Math.hypot(ox, oz)
  return {id, zh, indoor: {x: 0, z: indoorZ}, world: {x: wx, z: wz}, out: {x: ox / n, z: oz / n}, groundY}
}

export const HOSP_DOORS: readonly HospDoor[] = [
  door('main', '门诊大厅', 10, -1030.05, 828.0, -0.97, -0.23, 150.0),
  door('er', '急诊', -18, -1037.95, 868.7, -0.98, -0.2, 150.2),
]

/** The ER door is where the ambulance brings a downed player (v2). */
export const ER_DOOR = HOSP_DOORS[1]!

/** Street names shown on the door plates and the loading veil. */
export const HOSPITAL_NAME = '桂林市人民医院'

/** walkTo / camera yaw that looks along `dir` (the camera looks down (-sin yaw, -cos yaw)). */
export function yawToward(dir: HospXZ): number {
  return Math.atan2(-dir.x, -dir.z)
}

/** Where the street walker stands after leaving through `door`: on the forecourt, facing out. */
export function doorLanding(d: HospDoor, distance = 1.6): {x: number; z: number; yaw: number} {
  return {x: d.world.x + d.out.x * distance, z: d.world.z + d.out.z * distance, yaw: yawToward(d.out)}
}

/** The ambulance travel site (ops travel-sites.json `hospital:er` must hold these numbers). */
export const ER_SITE = doorLanding(ER_DOOR, 2.4)

/**
 * The door the street walker is pushing into, or null (same rule as the airport hall: walking into the glass, or
 * pushing a move key / the stick while facing it).
 */
export function doorUnderWalker(pos: HospXZ, velocity: HospXZ, yaw?: number, pushing = false): HospDoor | null {
  const speed = Math.hypot(velocity.x, velocity.z)
  for (const d of HOSP_DOORS) {
    const dx = pos.x - d.world.x
    const dz = pos.z - d.world.z
    const along = dx * d.out.x + dz * d.out.z
    const across = Math.abs(dx * d.out.z - dz * d.out.x)
    if (along < -0.8 || along > 1.4 || across > HOSP_DOOR_HALF_WIDTH) continue
    if (speed > 1e-3 && (velocity.x * d.out.x + velocity.z * d.out.z) / speed < -0.45) return d
    if (pushing && yaw !== undefined && along < 0.75 && -Math.sin(yaw) * d.out.x - Math.cos(yaw) * d.out.z < -0.6)
      return d
  }
  return null
}

/** Distance from the street walker to the nearest door (prefetch and door plates). */
export function hospitalDistance(pos: HospXZ): number {
  let best = Infinity
  for (const d of HOSP_DOORS) best = Math.min(best, Math.hypot(pos.x - d.world.x, pos.z - d.world.z))
  return best
}
