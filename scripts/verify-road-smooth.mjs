// IDOK-963: same-view before/after captures of road curve smoothing.
// Usage: node scripts/verify-road-smooth.mjs <view-base64url> <out.png> [<view> <out> ...]
// Serve a baked pack by swapping dist/world before each run; headless SwiftShader only.
import { chromium } from 'playwright'
import { preview } from 'vite'

const pairs = []
for (let i = 2; i < process.argv.length; i += 2) pairs.push([process.argv[i], process.argv[i + 1]])
if (!pairs.length) throw Error('expected <view> <out.png> pairs')
const site = await preview({ configFile: false, build: { outDir: 'dist' }, preview: { host: '127.0.0.1', port: 0 } })
const origin = `http://127.0.0.1:${site.httpServer.address().port}`
let browser
try {
  browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] })
  const page = await browser.newPage({ viewport: { width: 1024, height: 608 } })
  page.on('console', m => { if (m.type() === 'error' || m.type() === 'warning') console.log('[console]', m.type(), m.text().slice(0, 300)) })
  page.on('pageerror', e => console.log('[pageerror]', (e.stack || String(e)).slice(0, 1200)))
  page.on('requestfailed', r => console.log('[reqfail]', r.url().slice(-90), r.failure()?.errorText))
  page.on('response', r => { if (r.status() >= 400) console.log('[http]', r.status(), r.url().slice(-90)) })
  for (const [view, out] of pairs) {
    await page.goto(`${origin}/?verify&gfx=low&dpr=0.75&view=${view}`)
    try {
      await page.waitForFunction(() => window.viewer && window.viewer.stats.loaded >= 10 && window.viewer.stats.frame > 30 && !window.viewer.stream.pending.size, null, { timeout: 300000 })
    } catch (e) {
      console.log('[state]', await page.evaluate(() => JSON.stringify({ viewer: !!window.viewer, stats: window.viewer?.stats, pending: window.viewer?.stream?.pending?.size, body: document.body.dataset }).slice(0, 600)))
      throw e
    }
    await page.waitForTimeout(2500)
    const v = JSON.parse(Buffer.from(view, 'base64url').toString())
    const pin = () => page.evaluate(v => {
      const cam = window.viewer.camera
      cam.position.set(v.x, v.y, v.z)
      cam.rotation.set(v.pitch * Math.PI / 180, v.yaw * Math.PI / 180, 0, 'YXZ')
      cam.fov = v.fov
      cam.updateProjectionMatrix()
      cam.updateMatrixWorld()
    }, v)
    await pin()
    await page.waitForTimeout(1200)
    await pin()
    await page.waitForTimeout(400)
    await page.screenshot({ path: out, timeout: 120000 })
    console.log('captured', out)
  }
} finally {
  await browser?.close()
  await site.close()
}