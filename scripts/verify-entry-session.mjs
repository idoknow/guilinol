import assert from 'node:assert/strict'
import {chromium} from 'playwright'
import {preview} from 'vite'
import {browserOptions} from './qa-browser.mjs'

const ANDROID_UA = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36'
const WINDOWS_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'

const server = await preview({root:'web', configFile:'web/vite.config.ts', preview:{host:'127.0.0.1', port:0}})
const url = 'http://127.0.0.1:' + server.httpServer.address().port
let browser
try {
  browser = await chromium.launch(browserOptions(true))
  // IDOK-1129: 桌面端（含触屏电脑、鼠标点按或手指轻触）进游戏绝不自动全屏；仅手机端手指点按且开关打开时触发。
  const cases = [
    {label:'desktop-mouse', ctx:{viewport:{width:1280,height:720}, hasTouch:false, userAgent:WINDOWS_UA}, action:'click', enabled:true, expected:0},
    {label:'desktop-touchscreen-click', ctx:{viewport:{width:1280,height:720}, hasTouch:true, userAgent:WINDOWS_UA}, action:'click', enabled:true, expected:0},
    {label:'desktop-touchscreen-tap', ctx:{viewport:{width:1280,height:720}, hasTouch:true, userAgent:WINDOWS_UA}, action:'tap', enabled:true, expected:0},
    {label:'mobile-tap-enabled', ctx:{viewport:{width:390,height:844}, hasTouch:true, isMobile:true, userAgent:ANDROID_UA}, action:'tap', enabled:true, expected:1},
    {label:'mobile-tap-disabled', ctx:{viewport:{width:390,height:844}, hasTouch:true, isMobile:true, userAgent:ANDROID_UA}, action:'tap', enabled:false, expected:0},
    {label:'mobile-mouse-click', ctx:{viewport:{width:390,height:844}, hasTouch:true, isMobile:true, userAgent:ANDROID_UA}, action:'click', enabled:true, expected:0},
  ]
  for (const item of cases) {
    const context = await browser.newContext(item.ctx)
    const page = await context.newPage()
    await page.addInitScript(enabled => {
      if (!enabled) localStorage.setItem('glol.prefs',JSON.stringify({autoFullscreen:false}))
      window.fullscreenCalls = []
      Element.prototype.requestFullscreen = async () => {
        window.fullscreenCalls.push(navigator.userActivation.isActive)
      }
    }, item.enabled)
    await page.route('**/api/me', route => route.fulfill({status:401,json:{error:{code:'unauthorized'}}}))
    await page.goto(url)
    if (item.action === 'tap') await page.tap('.home-mode--tour')
    else await page.click('.home-mode--tour')
    await page.waitForSelector('dialog.account[open] input[type=password]')
    assert.deepEqual(await page.evaluate(() => window.fullscreenCalls), Array(item.expected).fill(true), item.label)
    await context.close()
  }

  const page = await browser.newPage()
  const context = page.context()
  const valid = () => context.addCookies([{name:'glol_session', value:'fixture', url, httpOnly:true}])
  await page.route('**/api/me', async route => {
    const cookie = await route.request().headerValue('cookie')
    await route.fulfill(cookie?.includes('glol_session=fixture')
      ? {json:{id:'fixture',nickname:'测试游客'}}
      : {status:401,json:{error:{code:'unauthorized'}}})
  })
  await page.route('**/api/me/avatar',route => route.fulfill({json:{avatar:null}}))
  await page.route('**/api/me/save',route => route.fulfill({json:{save:null}}))
  await page.goto(url)
  await valid()
  await page.click('.home-account')
  await page.getByText('测试游客',{exact:true}).first().waitFor()
  assert.equal(await page.locator('dialog.account[open]').count(),0)
  await context.clearCookies()
  await page.click('.home-account')
  await page.waitForSelector('dialog.account[open] input[type=password]')
  await valid()
  await page.goto(url+'/?social=login')
  // An account without an avatar resumes game entry at character creation.
  await page.waitForSelector('dialog.creator[open]')
  assert.equal(await page.locator('dialog.account[open]').count(),0)
  await context.clearCookies()
  await page.goto(url+'/?social=login')
  await page.waitForSelector('dialog.account[open] input[type=password]')
  console.log('Fullscreen gesture, preference, session revalidation and OAuth return passed')
} finally {
  await browser?.close()
  await server.close()
}
