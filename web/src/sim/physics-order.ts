/**
 * Replay hook into the walker's Rapier world (IDOK-1133, docs/replay.md).
 *
 * Rapier is bit-for-bit deterministic only when colliders are created in the same order. Streaming adds them in
 * network order, so before a replay starts the physics module rebuilds its world in a fixed order. The physics module
 * registers itself here so the replay host does not need a reference to the walker's internals.
 */
export interface PhysicsOrder {
  /** Fresh Rapier world with the colliders around (east, south) added in a fixed order; false when it could not. */
  rebuild(east: number, south: number): boolean
  /** Colliders in Rapier's order (handle, kind, position), for the ?verify trace. */
  key(): string
  /** A download that will add colliders near (east, south) is still in flight. */
  pending(east: number, south: number): boolean
}

let current: PhysicsOrder | undefined

export function registerPhysicsOrder(order: PhysicsOrder) {
  current = order
}

export const physicsOrder = {
  rebuild(east: number, south: number) {
    return current?.rebuild(east, south) ?? false
  },
  key() {
    return current?.key() ?? ''
  },
  pending(east: number, south: number) {
    return current?.pending(east, south) ?? false
  },
}
