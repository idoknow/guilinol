// IDOK-1257 temporary: cluster base-map building triangles inside campus into per-building rings.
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
  const landmarkRoots = new Set([...stream.landmarks].map(([e, r]) => r))
  const OX = -1302.502668391734, OZ = -167.62610770542045
  const clusters = []
  scene.traverse(o => {
    if (!o.isMesh || o.isInstancedMesh || !o.geometry?.attributes?.position) return
    for (let p = o; p; p = p.parent) if (landmarkRoots.has(p)) return
    const me = o.matrixWorld.elements
    const pos = o.geometry.attributes.position
    const idx = o.geometry.index
    const triCount = idx ? idx.count / 3 : pos.count / 3
    const key = (x, y, z) => x.toFixed(2) + ',' + y.toFixed(2) + ',' + z.toFixed(2)
    const parent = new Map()
    const find = a => { while (parent.get(a) !== a) { parent.set(a, parent.get(parent.get(a))); a = parent.get(a) } return a }
    const union = (a, b) => { const ra = find(a), rb = find(b); if (ra !== rb) parent.set(ra, rb) }
    const tris = []
    for (let t = 0; t < triCount; t++) {
      const ids = idx ? [idx.getX(t * 3), idx.getX(t * 3 + 1), idx.getX(t * 3 + 2)] : [t * 3, t * 3 + 1, t * 3 + 2]
      const ws = ids.map(i => {
        const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i)
        return [me[0] * x + me[4] * y + me[8] * z + me[12], me[1] * x + me[5] * y + me[9] * z + me[13], me[2] * x + me[6] * y + me[10] * z + me[14]]
      })
      const cx = (ws[0][0] + ws[1][0] + ws[2][0]) / 3 - OX
      const cz = (ws[0][2] + ws[1][2] + ws[2][2]) / 3 - OZ
      const cy = (ws[0][1] + ws[1][1] + ws[2][1]) / 3
      if (cx < -185 || cx > 10 || cz < -115 || cz > 60 || cy < 157.5) continue
      const ks = ws.map(w => key(...w))
      for (const k of ks) if (!parent.has(k)) parent.set(k, k)
      union(ks[0], ks[1]); union(ks[0], ks[2])
      tris.push({ks, ws})
    }
    const groups = new Map()
    for (const tr of tris) {
      const r = find(tr.ks[0])
      const g = groups.get(r) ?? groups.set(r, {min: [1e9, 1e9, 1e9], max: [-1e9, -1e9, -1e9], n: 0}).get(r)
      g.n++
      for (const w of tr.ws) for (let k = 0; k < 3; k++) { g.min[k] = Math.min(g.min[k], w[k]); g.max[k] = Math.max(g.max[k], w[k]) }
    }
    for (const g of groups.values()) {
      const size = [0, 1, 2].map(k => g.max[k] - g.min[k])
      if (g.max[1] < 167 || size[0] < 7 || size[2] < 7 || g.n < 20) continue
      clusters.push({
        mesh: o.name || '(mesh)', tris: g.n, size: size.map(v => +v.toFixed(1)), y: [+g.min[1].toFixed(1), +g.max[1].toFixed(1)],
        ringLocal: [[+(g.min[0] - OX).toFixed(2), +(g.min[2] - OZ).toFixed(2)], [+(g.max[0] - OX).toFixed(2), +(g.min[2] - OZ).toFixed(2)], [+(g.max[0] - OX).toFixed(2), +(g.max[2] - OZ).toFixed(2)], [+(g.min[0] - OX).toFixed(2), +(g.max[2] - OZ).toFixed(2)]],
        ringLL: null,
      })
    }
  })
  return clusters
})
console.log(JSON.stringify(dump))
await browser.close(); await server.close()
