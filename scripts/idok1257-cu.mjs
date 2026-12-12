// IDOK-1257 temporary: city-upgrade off comparison shot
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
  camera.position.set(-1422.85, 157.97, -220.86); camera.lookAt(-1444.93, 156, -253.35); camera.updateMatrixWorld()
})
await page.waitForFunction(() => {
  const {stream, stats} = window.viewer
  return !stats.pending && stats.loaded > 0 && [...stream.landmarks].some(([e, r]) => e.id === 'kuiguang_school' && r.getObjectByName('lod0')?.visible)
}, null, {timeout: 120000})
console.log('CU STATS', JSON.stringify(await page.evaluate(() => window.viewer.cityUpgrade.getStats())))
await page.evaluate(() => window.viewer.cityUpgrade.setEnabled(false))
await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))))
await page.screenshot({path: 'captures/idok1257/probe-cu-off.png'})
await browser.close(); await server.close()
