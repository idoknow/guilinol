// IDOK-1257 temporary probe: NW beige building footprint from merged mesh triangles + landmark-hidden shot.
import {chromium} from 'playwright'
import {preview} from 'vite'
import {browserOptions} from './qa-browser.mjs'
const server = await preview({root: 'web', configFile: 'web/vite.config.ts', preview: {host: '127.0.0.1', port: 0}})
const browser = await chromium.launch(browserOptions())
const page = await browser.newPage({viewport: {width: 1024, height: 600}})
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
  let scene = [...stream.landmarks][0][1]
  while (scene.parent) scene = scene.parent
  scene.updateMatrixWorld(true)
  const OX = -1302.502668391734, OZ = -167.62610770542045
  const regions = {
    nw: {x0: -130, x1: -60, z0: -90, z1: -20},
    north: {x0: -60, x1: 10, z0: -90, z1: 40},
  }
  const out = {}
  scene.traverse(o => {
    if (!o.isMesh || o.isInstancedMesh || !o.geometry?.attributes?.position) return
    const me = o.matrixWorld.elements
    const pos = o.geometry.attributes.position
    const idx = o.geometry.index
    const triCount = idx ? idx.count / 3 : pos.count / 3
    const acc = {}
    for (let t = 0; t < triCount; t++) {
      const ids = idx ? [idx.getX(t * 3), idx.getX(t * 3 + 1), idx.getX(t * 3 + 2)] : [t * 3, t * 3 + 1, t * 3 + 2]
      const ws = ids.map(i => {
        const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i)
        return [
          me[0] * x + me[4] * y + me[8] * z + me[12],
          me[1] * x + me[5] * y + me[9] * z + me[13],
          me[2] * x + me[6] * y + me[10] * z + me[14],
        ]
      })
      const cx = (ws[0][0] + ws[1][0] + ws[2][0]) / 3 - OX
      const cz = (ws[0][2] + ws[1][2] + ws[2][2]) / 3 - OZ
      const cy = (ws[0][1] + ws[1][1] + ws[2][1]) / 3
      for (const [key, r] of Object.entries(regions)) {
        if (cx < r.x0 || cx > r.x1 || cz < r.z0 || cz > r.z1 || cy < 157) continue
        const a = acc[key] ?? (acc[key] = {min: [1e9, 1e9, 1e9], max: [-1e9, -1e9, -1e9], tris: 0, name: o.name, chain: []})
        a.tris++
        for (const w of ws) for (let k = 0; k < 3; k++) { a.min[k] = Math.min(a.min[k], w[k]); a.max[k] = Math.max(a.max[k], w[k]) }
      }
    }
    for (const [key, a] of Object.entries(acc)) {
      const chain = []; for (let p = o; p; p = p.parent) chain.push(p.name || p.type)
      out[key + ':' + (o.name || 'mesh') + ':' + chain.slice(0, 3).join('/')] = {
        tris: a.tris,
        ringLocal: [[+(a.min[0] - OX).toFixed(2), +(a.min[2] - OZ).toFixed(2)], [+(a.max[0] - OX).toFixed(2), +(a.min[2] - OZ).toFixed(2)], [+(a.max[0] - OX).toFixed(2), +(a.max[2] - OZ).toFixed(2)], [+(a.min[0] - OX).toFixed(2), +(a.max[2] - OZ).toFixed(2)]],
        y: [+a.min[1].toFixed(1), +a.max[1].toFixed(1)],
      }
    }
  })
  return out
})
console.log(JSON.stringify(dump, null, 1))
await page.evaluate(() => {
  const {stream} = window.viewer
  const root = [...stream.landmarks].find(([e]) => e.id === 'kuiguang_school')[1]
  root.visible = false
})
await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))))
await page.screenshot({path: 'captures/idok1257/probe-settled.png'})
await browser.close(); await server.close()