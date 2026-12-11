/**
 * Clone a real Walker checkpoint without copying its immutable Rapier world bytes on
 * every prediction/history operation. The bytes returned by World.takeSnapshot are
 * treated as immutable: restoreSnapshot may read them, but callers must never edit them.
 */
export function cloneAuthorityCheckpoint<T>(checkpoint: T): T {
  if (checkpoint === null || typeof checkpoint !== 'object') return structuredClone(checkpoint)
  const physics = (checkpoint as {physics?: unknown}).physics
  if (physics === null || typeof physics !== 'object') return structuredClone(checkpoint)
  const world = (physics as {world?: unknown}).world
  if (!(world instanceof Uint8Array)) return structuredClone(checkpoint)
  const metadata = {...(physics as Record<string, unknown>)}
  delete metadata.world
  const clone = structuredClone({...(checkpoint as Record<string, unknown>), physics: metadata})
  ;(clone.physics as Record<string, unknown>).world = world
  return clone as T
}
