import {fetchAsset, type Tile} from '../world'
import {addFloraTile, removeFloraTile} from './flora'
import {decodeFlora} from './record'

const NEAR = 200,
  FAR = 420

/** Streams baked verge plants around the focus into the flora registry; call once per frame. */
export function bakedFlora(tiles: Tile[]) {
  // Own registry key per tile: batch.ts registers the planters it draws under the tile itself, and one must not replace the other.
  const withFlora = tiles.flatMap(tile => (tile.flora ? [{tile, file: tile.flora, key: {}}] : []))
  const live = new Set<Tile>(),
    pending = new Map<Tile, AbortController>()
  let lastX = Infinity,
    lastZ = Infinity
  return (x: number, z: number) => {
    if (Math.hypot(x - lastX, z - lastZ) < 16) return
    lastX = x
    lastZ = z
    for (const {tile, file, key} of withFlora) {
      const dx = Math.max(tile.x - x, 0, x - tile.x - 256),
        dz = Math.max(tile.z - z, 0, z - tile.z - 256),
        d = Math.hypot(dx, dz)
      if (d < NEAR && !live.has(tile) && !pending.has(tile)) {
        const controller = new AbortController()
        pending.set(tile, controller)
        void fetchAsset(file, controller.signal)
          .then(data =>
            new Response(new Blob([data]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer(),
          )
          .then(raw => {
            if (controller.signal.aborted) return
            live.add(tile)
            addFloraTile(key, decodeFlora(tile, raw))
          })
          .catch(() => {})
          .finally(() => {
            if (pending.get(tile) === controller) pending.delete(tile)
          })
      } else if (d > FAR) {
        pending.get(tile)?.abort()
        pending.delete(tile)
        if (live.delete(tile)) removeFloraTile(key)
      }
    }
  }
}
