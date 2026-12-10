// IDOK-595 — pure grounding helpers for drivable roadside pickup cars (`web/src/walk/vehicles.ts`).
// Kept free of DOM/WebGL side effects so Node unit tests exercise the exact production logic.
import type {Solid, SolidGrid} from '../traffic/contact'

const PICKUP_GROUND_BAND = 0.8
const PICKUP_MOVE_EPS = 0.008
const PICKUP_SETTLE_LOOKS = 3
const PICKUP_RECHECK_MS = 1000
const PICKUP_SETTLED_RECHECK_MS = 8000
const PICKUP_RETRY_MS = 1500

export type ParkedCarRecordLike = {
  name: string
  position: {x: number; y: number; z: number}
  userData: Record<string, unknown>
  updateMatrix(): void
}

/**
 * Reset reference elevation and settling state when a drivable car is re-parked into a cell,
 * so the old spawn `bakedY` never blocks re-grounding at a new elevation.
 */
export function resetReparkedCarGroundState(record: Pick<ParkedCarRecordLike, 'name' | 'position' | 'userData'>) {
  if (record.name !== 'car') return
  record.userData.bakedY = record.position.y
  record.userData.groundStable = 0
  record.userData.nextGroundProbe = 0
}

/**
 * Sample road support for a parked pickup car, lifting/lowering it onto the carriageway collider
 * and invalidating the `pickups` spatial grid revision whenever `solid.y` changes.
 */
export function probeParkedPickupCarGround(
  mesh: ParkedCarRecordLike,
  carSupportYAt: (x: number, z: number, refY: number) => number | undefined,
  now: number,
  solid?: Solid,
  grid?: Pick<SolidGrid, 'touch'>,
): boolean {
  const refY = typeof mesh.userData.bakedY === 'number' ? mesh.userData.bakedY : mesh.position.y
  const ground = carSupportYAt(mesh.position.x, mesh.position.z, mesh.position.y)
  if (typeof ground === 'number' && Number.isFinite(ground) && Math.abs(ground - refY) <= PICKUP_GROUND_BAND) {
    if (Math.abs(mesh.position.y - ground) > PICKUP_MOVE_EPS) {
      mesh.position.y = ground
      mesh.updateMatrix()
      if (solid) {
        solid.y = ground
        grid?.touch()
      }
      mesh.userData.groundStable = 1
      mesh.userData.nextGroundProbe = now + PICKUP_RECHECK_MS
      return true
    }
    const stable = (typeof mesh.userData.groundStable === 'number' ? mesh.userData.groundStable : 0) + 1
    mesh.userData.groundStable = stable
    mesh.userData.nextGroundProbe = now + (stable >= PICKUP_SETTLE_LOOKS ? PICKUP_SETTLED_RECHECK_MS : PICKUP_RECHECK_MS)
    return false
  }
  mesh.userData.nextGroundProbe = now + PICKUP_RETRY_MS
  return false
}

/** Structural subset of the physics sim needed to validate a spawn spot (keeps this module DOM/WebGL-free). */
export type SpawnSim = {
  insideHouse(x: number, z: number): boolean
  wet(x: number, z: number): boolean
  freeCapsule(x: number, y: number, z: number): boolean
  findWalkableSpawn(x: number, z: number, override?: boolean): {x: number; y: number; z: number} | null
}

/**
 * IDOK-1016: a delivery bay or persisted parking spot can sit inside a wall/geometry. Snap to ground, and if the
 * spot is blocked (inside house, wet, or occupied capsule) find the nearest walkable free spot within 1.2 m height.
 */
export function safeBaySpawn(
  sim: SpawnSim | undefined,
  supportYAt: ((x: number, z: number, refY: number) => number) | undefined,
  bay: {x: number; y: number; z: number},
): {x: number; y: number; z: number} {
  let bx = bay.x, bz = bay.z
  let y = supportYAt?.(bx, bz, bay.y) ?? bay.y
  // 不 sim.sync(bay)：restore 的远处停车位会把碰撞挪离玩家（nearby() 在 tick 内、玩家物理之前运行）。
  // 只查玩家周围已加载的碰撞；远 bay tile 未加载时 wet()=true 且 findWalkableSpawn 因 missing-tile 返回 null，保留原点贴地。
  if (sim && (sim.insideHouse(bx, bz) || sim.wet(bx, bz) || !sim.freeCapsule(bx, y + 0.9, bz))) {
    const spawn = sim.findWalkableSpawn(bx, bz) // override=false 才向附近搜索；true 只校验原点，bay 在墙里时找不到新位置
    if (spawn) {
      const gy = supportYAt?.(spawn.x, spawn.z, bay.y) ?? (spawn.y - 0.85)
      if (Math.abs(gy - bay.y) <= 1.2 && sim.freeCapsule(spawn.x, gy + 0.9, spawn.z)) { bx = spawn.x; bz = spawn.z; y = gy }
    }
  }
  return {x: bx, y, z: bz}
}
