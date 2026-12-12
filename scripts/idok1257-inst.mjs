// IDOK-1257 temporary probe: base-map instanced building footprints near kuiguang campus.
import {chromium} from 'playwright'
import {preview} from 'vite'
import {browserOptions} from './qa-browser.mjs'
const server = await preview({root: 'web', configFile: 'web/vite.config.ts', preview: {host: '127.0.0.1', port: 0}})
const browser = await chromium.launch(browserOptions())
const page = await browser.newPage({viewport: {width: 800, height: 500}})
await page.goto(`http://127.0.0.1:${server.httpServer.address().port}/?verify&radius=384&time=11`)
await page.waitForFunction(() => window.viewer?.stats.firstMs > 0, null, {timeout: 120000})
await page.evaluate(() => {
  const {camera} = window.viewer
  camera.position.set(-1422.85, 157.97, -220.86); camera.lookAt(-1444.93, 156, -253.35); camera.updateMatrixWorld()
})
await page.waitForFunction(() => {
  const {stream, stats} = window.viewer
  return !stats.pending && stats.loaded > 0 && [...stream.landmarks].some(([e, r]) => e.id === 'kuiguang_school' && r.getObjectByName('lod0')?.visible)
}, null, {timeout: 120000})
const dump = await page.evaluate(() => {
  const {stream} = window.viewer
  let scene = [...stream.landmarks][0][1]
  while (scene.parent) scene = scene.parent
  scene.updateMatrixWorld(true)
  const out = []
  const OX = -1302.502668391734, OZ = -167.62610770542045
  scene.traverse(o => {
    if (!o.isInstancedMesh || !o.instanceMatrix) return
    if (!o.geometry.boundingBox) o.geometry.computeBoundingBox()
    const bb = o.geometry.boundingBox
    const me = o.matrixWorld.elements
    const arr = o.instanceMatrix.array
    for (let i = 0; i < o.count; i++) {
      const b = i * 16
      const tx = me[0] * arr[b + 12] + me[4] * arr[b + 13] + me[8] * arr[b + 14] + me[12]
      const ty = me[1] * arr[b + 12] + me[5] * arr[b + 13] + me[9] * arr[b + 14] + me[13]
      const tz = me[2] * arr[b + 12] + me[6] * arr[b + 13] + me[10] * arr[b + 14] + me[14]
      const lx = tx - OX, lz = tz - OZ
      if (lx < -190 || lx > 10 || lz < -110 || lz > 60) continue
      // instance rotation/scale applied to template bbox corners
      const pts = []
      for (const x of [bb.min.x, bb.max.x]) for (const y of [bb.min.y, bb.max.y]) for (const z of [bb.min.z, bb.max.z]) {
        const ix = arr[b + 0] * x + arr[b + 4] * y + arr[b + 8] * z + arr[b + 12]
        const iy = arr[b + 1] * x + arr[b + 5] * y + arr[b + 9] * z + arr[b + 13]
        const iz = arr[b + 2] * x + arr[b + 6] * y + arr[b + 10] * z + arr[b + 14]
        pts.push([
          me[0] * ix + me[4] * iy + me[8] * iz + me[12],
          me[1] * ix + me[5] * iy + me[9] * iz + me[13],
          me[2] * ix + me[6] * iy + me[10] * iz + me[14],
        ])
      }
      const min = [0, 1, 2].map(k => Math.min(...pts.map(p => p[k])))
      const max = [0, 1, 2].map(k => Math.max(...pts.map(p => p[k])))
      const size = [0, 1, 2].map(k => max[k] - min[k])
      if (size[1] < 6 || size[0] < 6 || size[2] < 6) continue
      out.push({
        name: o.name, chain: (() => { const c = []; for (let p = o; p; p = p.parent) c.push(p.name || p.type); return c.slice(0, 4) })(),
        local: {x: +(lx).toFixed(1), z: +(lz).toFixed(1)},
        min: min.map(v => +(v - (v === min[1] ? 0 : 0)).toFixed(1)),
        size: size.map(v => +v.toFixed(1)),
        ymin: +min[1].toFixed(1), ymax: +max[1].toFixed(1),
        ringLocal: [[+(min[0] - OX).toFixed(2), +(min[2] - OZ).toFixed(2)], [+(max[0] - OX).toFixed(2), +(min[2] - OZ).toFixed(2)], [+(max[0] - OX).toFixed(2), +(max[2] - OZ).toFixed(2)], [+(min[0] - OX).toFixed(2), +(max[2] - OZ).toFixed(2)]],
      })
    }
  })
  return out
})
console.log(JSON.stringify(dump, null, 1))
await browser.close(); await server.close()