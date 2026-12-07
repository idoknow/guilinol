// Worker of scripts/audit-connectivity.mjs: analyses the tiles it is sent with the client's TypeScript.
import {parentPort, workerData} from 'node:worker_threads'
import {register} from 'node:module'
import {readFileSync} from 'node:fs'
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
const {analyzeTile} = await import('./tile.mjs')
const {worldDir, bakedFixes, thresholds, probe} = workerData

parentPort.on('message', ({tile, landmarkTris, tunnels, frozen}) => {
  try {
    const raw = gunzipSync(readFileSync(`${worldDir}/${tile.file}`))
    const buffer = raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength)
    const result = analyzeTile(tile, buffer, {bakedFixes, thresholds, landmarkTris, tunnels, frozen, probe})
    parentPort.postMessage({file: tile.file, ...result})
  } catch (error) {
    parentPort.postMessage({file: tile.file, error: String(error?.stack ?? error)})
  }
})
parentPort.postMessage({ready: true})
