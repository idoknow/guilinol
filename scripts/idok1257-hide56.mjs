// IDOK-1257 temporary probe: 1256 view with landmark hidden vs shown.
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
await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))))
await page.screenshot({path: 'captures/idok1257/hide56-shown.png'})
const info = await page.evaluate(() => {
  const {stream} = window.viewer
  const root = [...stream.landmarks].find(([e]) => e.id === 'kuiguang_school')[1]
  root.visible = false
  const names = []
  root.traverse(o => { if (o.isMesh && o.visible) names.push(o.name + ':' + (o.material?.name || o.material?.color?.getHexString?.() || '')) })
  return names.slice(0, 40)
})
await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))))
await page.screenshot({path: 'captures/idok1257/hide56-hidden.png'})
console.log(JSON.stringify(info))
await browser.close(); await server.close()
