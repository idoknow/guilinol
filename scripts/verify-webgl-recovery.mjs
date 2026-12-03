import assert from 'node:assert/strict'
import {chromium} from 'playwright'
import {preview} from 'vite'
import {browserOptions} from './qa-browser.mjs'

const site = await preview({root:'web',configFile:'web/vite.config.ts',preview:{host:'127.0.0.1',port:0}})
let browser
try {
  browser = await chromium.launch(browserOptions())
  const page = await browser.newPage({viewport:{width:640,height:360}})
  page.on('pageerror', error => console.error(error.message))
  await page.goto(`http://127.0.0.1:${site.httpServer.address().port}/?verify&gfx=mid&cam=elephant&dpr=1&flow=0&time=12`, {waitUntil:'domcontentloaded'})
  await page.waitForFunction(() => window.viewer?.webglHealth().hasPost && window.viewer.stats.frame > 4, null, {timeout:180000})
  const banner = page.locator('.context-recovery')
  await page.evaluate(() => window.viewer.freeze())
  assert.equal(await page.evaluate(() => window.viewer.injectWebGLContextLoss(0)), 'ext')
  await banner.waitFor({state:'visible'})
  assert.equal(await page.evaluate(() => window.viewer.restoreWebGLContext()), 'ext')
  await page.waitForFunction(() => window.viewer.webglHealth().restoredCount > 0)
  assert.equal(await banner.isVisible(), true, 'restore event alone must not dismiss the alert')
  await page.evaluate(() => window.viewer.resume())
  await banner.waitFor({state:'detached'})
  const report = await page.evaluate(() => window.viewer.lastWebGLRecoveryReport())
  assert.equal(report.action, 'restored')
  const colors = await page.evaluate(() => {
    window.viewer.redrawGfx()
    const canvas = document.querySelector('body > canvas'), sample = document.createElement('canvas')
    sample.width = 32; sample.height = 18
    const ctx = sample.getContext('2d'); ctx.drawImage(canvas, 0, 0, 32, 18)
    return new Set(new Uint32Array(ctx.getImageData(0, 0, 32, 18).data.buffer)).size
  })
  assert.ok(colors > 16, `blank or near-uniform scene (${colors} colors)`)
  console.log({report, colors})
  await page.evaluate(() => {
    sessionStorage.setItem('glol.recoveryReload', JSON.stringify({at:Date.now()}))
    document.body.dataset.photo = 'on'
    window.viewer.injectWebGLContextLoss(0)
  })
  await banner.getByText('画面未能自动恢复，请点击刷新').waitFor({state:'visible'})
  const failure = await page.evaluate(() => window.viewer.lastWebGLRecoveryReport())
  assert.equal(failure.action, 'manual-banner')
  await Promise.all([page.waitForNavigation({waitUntil:'domcontentloaded'}), banner.getByRole('button').click()])
  console.log({failure, manualReload:true})
} finally {
  await browser?.close()
  await site.close()
}
