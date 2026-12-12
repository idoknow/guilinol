// IDOK-1257 temporary probe: landmark roots + tall mesh rings at settled 1256 view.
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
  camera.position.set(-1398.978, 157.886, -189.222); camera.lookAt(-1399.713, 156.006, -206.715); camera.updateMatrixWorld()
})
await page.waitForFunction(() => {
  const {stream, stats} = window.viewer
  return !stats.pending && stats.loaded > 0 && [...stream.landmarks].some(([e, r]) => e.id === 'kuiguang_school' && r.getObjectByName('lod0')?.visible)
}, null, {timeout: 120000})
await page.waitForTimeout(10000)
await page.waitForFunction(() => !window.viewer.stats.pending, null, {timeout: 120000})
const dump = await page.evaluate(() => {
  const {stream} = window.viewer
  const OX = -1302.502668391734, OZ = -167.62610770542045
  const out = []
  for (const [e, root] of stream.landmarks) {
    root.updateMatrixWorld(true)
    const meshes = []
    root.traverse(o => {
      if (!o.isMesh || !o.geometry?.attributes?.position) return
      if (!o.geometry.boundingBox) o.geometry.computeBoundingBox()
      const bb = o.geometry.boundingBox
      if (bb.max.y - bb.min.y < 4) return
      const me = o.matrixWorld.elements
      const pts = []
      for (const x of [bb.min.x, bb.max.x]) for (const y of [bb.min.y, bb.max.y]) for (const z of [bb.min.z, bb.max.z])
        pts.push([me[0]*x+me[4]*y+me[8]*z+me[12], me[1]*x+me[5]*y+me[9]*z+me[13], me[2]*x+me[6]*y+me[10]*z+me[14]])
      const min = [0,1,2].map(k => Math.min(...pts.map(p => p[k])))
      const max = [0,1,2].map(k => Math.max(...pts.map(p => p[k])))
      if (max[1] < 160) return
      meshes.push({name: o.name, mat: o.material?.name, ring: [[+(min[0]-OX).toFixed(1), +(min[2]-OZ).toFixed(1)], [+(max[0]-OX).toFixed(1), +(max[2]-OZ).toFixed(1)]], y: [+min[1].toFixed(1), +max[1].toFixed(1)], vis: o.visible})
    })
    out.push({id: e.id, pos: root.position.toArray().map(v => +v.toFixed(1)), meshes})
  }
  return out
})
console.log(JSON.stringify(dump))
await browser.close(); await server.close()
