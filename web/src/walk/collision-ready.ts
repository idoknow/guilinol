import type * as THREE from 'three'

export interface VehicleCollisionBounds<L = unknown> {
  readonly entry: L
  readonly x: number
  readonly z: number
  readonly r: number
}

export interface VehicleCollisionCheckCtx<T = unknown, L = unknown> {
  readonly verify: boolean
  readonly bridgeEye: THREE.Vector3
  readonly collisionBounds: readonly VehicleCollisionBounds<L>[]
  readonly sim: {tileAt: (x: number, z: number) => T | undefined}
  readonly stream: {
    readonly loaded: ReadonlyMap<T, unknown>
    readonly collisionLandmarks: ReadonlyMap<L, unknown>
    readonly prioritize: (x: number, z: number) => void
    readonly updateLandmarks?: (eye: THREE.Vector3, priority?: L) => void
  }
}

const streamingStallSince = new WeakMap<object, number>()
export const STREAMING_STALL_TIMEOUT_MS = 3500

export function checkVehicleCollisionReady<T, L>(
  ctx: VehicleCollisionCheckCtx<T, L>,
  x: number,
  y: number,
  z: number,
): boolean {
  const here = ctx.sim.tileAt(x, z)
  if (here && !ctx.stream.loaded.has(here)) {
    ctx.stream.prioritize(x, z)
    return false
  }
  let ready = true
  for (const dx of [-16, 16])
    for (const dz of [-16, 16]) {
      const tile = ctx.sim.tileAt(x + dx, z + dz)
      if (tile && !ctx.stream.loaded.has(tile)) {
        ctx.stream.prioritize(x, z)
        ready = false
      }
    }
  for (const bound of ctx.collisionBounds) {
    if (Math.hypot(x - bound.x, z - bound.z) > bound.r + 16 || ctx.stream.collisionLandmarks.has(bound.entry)) continue
    ctx.stream.updateLandmarks?.(ctx.bridgeEye.set(x, y, z), bound.entry)
    ready = false
  }
  if (ready) {
    streamingStallSince.delete(ctx)
    return true
  }
  if (!ctx.verify) {
    const now = performance.now()
    const since = streamingStallSince.get(ctx)
    if (since === undefined) streamingStallSince.set(ctx, now)
    else if (now - since >= STREAMING_STALL_TIMEOUT_MS) return true
  }
  return false
}
