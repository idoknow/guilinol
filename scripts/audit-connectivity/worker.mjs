// Worker of scripts/audit-connectivity.mjs: analyses the tiles it is sent with the client's TypeScript.
import {parentPort, workerData} from 'node:worker_threads'
import {register} from 'node:module'
import {existsSync, readFileSync} from 'node:fs'
import {gunzipSync} from 'node:zlib'

// Same resolve hook as pipeline/street_repair.mjs: JSON imports without attributes, extensionless TypeScript.
register(
  `data:text/javascript,${encodeURIComponent(`export async function resolve(specifier, context, next) {
  let result
  try { result = await next(specifier, context) }
  catch (error) { if (error.code !== 'ERR_MODULE_NOT_FOUND' || /\\.[a-z]+$/.test(specifier)) throw error; result = await next(specifier + '.ts', context) }
  return result.url.endsWith('.json') ? {...result, importAttributes: {type: 'json'}} : result
}`)}`,
)
const {analyzeTile, decodeTile} = await import('./tile.mjs')
const {worldDir, bakedFixes, thresholds, probe, edgesOnly, edgesMin, endsOnly} = workerData

// Deck triangles of the 8 neighbouring tiles in this tile's local metres (packed + repair), so a deck cut by tile
// borders is judged as the whole bridge (its axis, its ends) and not as each tile's fragment.
function neighbourDecks(tile) {
  const [i, j] = tile.file.replace('.glc', '').split('_').map(Number),
    parts = []
  for (const di of [-1, 0, 1])
    for (const dj of [-1, 0, 1]) {
      if (!di && !dj) continue
      const path = `${worldDir}/${i + di}_${j + dj}.glc`
      if (!existsSync(path)) continue
      const raw = gunzipSync(readFileSync(path))
      const data = decodeTile(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength))
      const repair = data.deckRepair?.[0] ?? []
      const all = new Float32Array(data.deck.length + repair.length)
      all.set(data.deck)
      repair.forEach((cm, at) => {
        all[data.deck.length + at] = cm / 100
      })
      for (let k = 0; k < all.length; k += 3) {
        all[k] += di * 256
        all[k + 2] += dj * 256
      }
      if (all.length) parts.push(all)
    }
  const out = new Float32Array(parts.reduce((n, p) => n + p.length, 0))
  let at = 0
  for (const p of parts) {
    out.set(p, at)
    at += p.length
  }
  return out
}

parentPort.on('message', ({tile, landmarkTris, tunnels, frozen}) => {
  try {
    const raw = gunzipSync(readFileSync(`${worldDir}/${tile.file}`))
    const buffer = raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength)
    const result = analyzeTile(tile, buffer, {
      bakedFixes,
      thresholds,
      landmarkTris,
      tunnels,
      frozen,
      probe,
      edgesOnly,
      edgesMin,
      endsOnly,
      neighbourDecks: () => neighbourDecks(tile),
    })
    parentPort.postMessage({file: tile.file, ...result})
  } catch (error) {
    parentPort.postMessage({file: tile.file, error: String(error?.stack ?? error)})
  }
})
parentPort.postMessage({ready: true})
