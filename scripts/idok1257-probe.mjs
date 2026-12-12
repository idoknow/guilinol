// IDOK-1257 temporary probe: identify what the player view hits (landmark vs base-map).
import {chromium} from 'playwright'
import {preview} from 'vite'
import {mkdir} from 'node:fs/promises'
import {browserOptions} from './qa-browser.mjs'

const out = 'captures/idok1257'
await mkdir(out, {recursive: true})
const server = await preview({root: 'web', configFile: 'web/vite.config.ts', preview: {host: '127.0.0.1', port: 0}})
const VIEWS = {
  v1257: {eye: [-1422.85, 157.97, -220.86], tgt: [-1444.93, 156.0, -253.35]},
  v1256: {eye: [-1398.978, 157.886, -189.222], tgt: [-1399.713, 156.006, -206.715]},
  v1255: {eye: [-1399.902, 159.640, -172.593], tgt: [-1383.425, 156.087, -165.854]},
}
let browser
try {
  browser = await chromium.launch(browserOptions())
  const page = await browser.newPage({viewport: {width: 1024, height: 600}})
  await page.goto(`http://127.0.0.1:${server.httpServer.address().port}/?verify&radius=384&time=11`)
  await page.waitForFunction(() => window.viewer?.stats.firstMs > 0, null, {timeout: 120000})
  for (const [name, v] of Object.entries(VIEWS)) {
    await page.evaluate(v => {
      const {camera} = window.viewer
      camera.up.set(0, 1, 0)
      camera.fov = 55; camera.updateProjectionMatrix()
      camera.position.set(...v.eye); camera.lookAt(...v.tgt); camera.updateMatrixWorld()
    }, v)
    await page.waitForFunction(() => {
      const {stream, stats} = window.viewer
      return !stats.pending && stats.loaded > 0 && [...stream.landmarks].some(([e, r]) => e.id === 'kuiguang_school' && r.getObjectByName('lod0')?.visible)
    }, null, {timeout: 120000})
    await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))))
    const probe = await page.evaluate(() => {
      const {camera, stream} = window.viewer
      let scene = [...stream.landmarks][0][1]
      while (scene.parent) scene = scene.parent
      const landmarkRoots = [...stream.landmarks].map(([e, r]) => [e.id, r])
      const cands = []
      scene.updateMatrixWorld(true)
      scene.traverse(o => {
        if (!o.isMesh || !o.geometry) return
        if (!o.geometry.boundingBox) o.geometry.computeBoundingBox()
        const bb = o.geometry.boundingBox
        if (bb.isEmpty()) return
        // manual transform (Matrix4.elements column-major)
        const e = o.matrixWorld.elements
        const pts = []
        for (const x of [bb.min.x, bb.max.x]) for (const y of [bb.min.y, bb.max.y]) for (const z of [bb.min.z, bb.max.z]) {
          pts.push([
            e[0] * x + e[4] * y + e[8] * z + e[12],
            e[1] * x + e[5] * y + e[9] * z + e[13],
            e[2] * x + e[6] * y + e[10] * z + e[14],
          ])
        }
        const min = [0, 1, 2].map(i => Math.min(...pts.map(p => p[i])))
        const max = [0, 1, 2].map(i => Math.max(...pts.map(p => p[i])))
        if (Math.max(...[0, 1, 2].map(i => max[i] - min[i])) > 400) return
        const center = [0, 1, 2].map(i => (min[i] + max[i]) / 2)
        const d = Math.hypot(center[0] - camera.position.x, center[1] - camera.position.y, center[2] - camera.position.z)
        if (d > 150) return
        const chain = []
        let landmark = null
        let underCamera = false
        for (let p = o; p; p = p.parent) {
          chain.push(p.name || p.type)
          if (p === camera) underCamera = true
          const lr = landmarkRoots.find(([id, r]) => r === p)
          if (lr) landmark = lr[0]
        }
        if (underCamera) return
        cands.push({name: o.name || '(mesh)', chain: chain.slice(0, 5), landmark, min, max, center, d})
      })
      const we = camera.matrixWorld.elements
      const tan = Math.tan((camera.fov * Math.PI / 180) / 2)
      const results = []
      for (const [nx, ny] of [[-0.6, 0], [-0.2, 0], [0, 0], [0.3, 0], [0.6, 0], [0, 0.3]]) {
        const dx = nx * tan * camera.aspect, dy = ny * tan, dz = -1
        let dir = [
          we[0] * dx + we[4] * dy + we[8] * dz,
          we[1] * dx + we[5] * dy + we[9] * dz,
          we[2] * dx + we[6] * dy + we[10] * dz,
        ]
        const L = Math.hypot(...dir); dir = dir.map(v => v / L)
        const o = [camera.position.x, camera.position.y, camera.position.z]
        let best = null
        for (const c of cands) {
          let tmin = 0, tmax = 400
          let ok = true
          for (let i = 0; i < 3; i++) {
            if (Math.abs(dir[i]) < 1e-8) { if (o[i] < c.min[i] || o[i] > c.max[i]) { ok = false; break } continue }
            let t1 = (c.min[i] - o[i]) / dir[i], t2 = (c.max[i] - o[i]) / dir[i]
            if (t1 > t2) [t1, t2] = [t2, t1]
            tmin = Math.max(tmin, t1); tmax = Math.min(tmax, t2)
            if (tmin > tmax) { ok = false; break }
          }
          if (ok && tmin > 0.5 && (!best || tmin < best.t)) best = {t: +tmin.toFixed(1), name: c.name, chain: c.chain, landmark: c.landmark, center: c.center.map(v => +v.toFixed(1))}
        }
        results.push({nx, ny, hit: best})
      }
      return {count: cands.length, sample: cands.slice(0, 8).map(c => ({name: c.name, chain: c.chain, landmark: c.landmark, center: c.center.map(v => +v.toFixed(1)), d: +c.d.toFixed(1)})), results}
    })
    console.log(name, JSON.stringify(probe))
    await page.screenshot({path: `${out}/probe-${name}.png`})
  }
  await page.evaluate(() => {
    const {camera} = window.viewer
    camera.up.set(0, 0, -1)
    camera.fov = 50; camera.updateProjectionMatrix()
    camera.position.set(-1382, 330, -167); camera.lookAt(-1382, 155, -167); camera.updateMatrixWorld()
  })
  await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))))
  await page.screenshot({path: `${out}/probe-top.png`})
  await page.close()
} finally { await browser?.close(); await server.close() }