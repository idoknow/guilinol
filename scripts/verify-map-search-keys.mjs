// IDOK-1015 — 大地图搜索框打字不能触发 M 热键：搜地名打拼音首字母 m 时，地图不许被开关、
//   互动菜单不许被呼出，字母必须落进搜索框。地图开着（无论焦点在不在搜索框）按 M 也不关地图。
//   Headless. Run: node scripts/verify-map-search-keys.mjs
import assert from 'node:assert/strict'
import {mkdir} from 'node:fs/promises'
import {preview} from 'vite'
import {chromium} from 'playwright'
import {browserOptions} from './qa-browser.mjs'

const start = performance.now()
const server = await preview({root: 'web', configFile: 'web/vite.config.ts', preview: {host: '127.0.0.1', port: 0}})
const base = `http://127.0.0.1:${server.httpServer.address().port}`
let browser
try {
  browser = await chromium.launch(browserOptions())
  const page = await browser.newPage({viewport: {width: 1280, height: 720}})
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  page.on('console', message => {
    if (message.type() === 'error') errors.push(message.text())
  })
  await page.route('**/favicon.ico', route => route.fulfill({status: 204}))
  await page.route('**/stats.rcpd.cc/**', route => route.fulfill({status: 204, body: ''}))
  await page.route('**/api/live', route =>
    route.fulfill({status: 200, contentType: 'application/json', body: '{"online":42}'}),
  )
  await page.route('**/api/t*', route => route.fulfill({status: 204, body: ''}))
  await page.goto(`${base}/?verify&mode=walk&flow=0`, {waitUntil: 'domcontentloaded', timeout: 120000})
  // swiftshader 下首帧可能要几分钟，慢轮询 + 长超时。
  await page.waitForFunction(() => window.viewer?.walk?.active, null, {timeout: 300000, polling: 500})
  // #boot 幕布 lifting 之后 HUD 才可点。
  await page.waitForFunction(
    () => {
      const boot = document.querySelector('#boot')
      return !boot || boot.hidden || boot.classList.contains('out')
    },
    null,
    {timeout: 300000, polling: 500},
  )

  const capture = async name => {
    if (!process.env.MAP_SEARCH_CAPTURES) return
    await mkdir(process.env.MAP_SEARCH_CAPTURES, {recursive: true})
    await page.screenshot({path: `${process.env.MAP_SEARCH_CAPTURES}/${name}.png`})
  }
  const atlasOpen = () =>
    page.evaluate(() => {
      const sheet = document.querySelector('.atlas')
      return !!sheet && !sheet.hidden && sheet.classList.contains('show')
    })
  const menuOpen = () =>
    page.evaluate(() => {
      const menu = document.querySelector('.im-menu')
      return !!menu && !menu.hidden
    })
  const searchValue = () => page.evaluate(() => document.querySelector('.atlas-search input')?.value ?? null)

  // 打开大地图，点进搜索框打拼音「mam」（马/妈/码…的首字母都是 m）。
  await page.click('.minimap')
  await page.waitForFunction(
    () => {
      const sheet = document.querySelector('.atlas')
      return !!sheet && !sheet.hidden && sheet.classList.contains('show')
    },
    null,
    {timeout: 30000, polling: 100},
  )
  await page.click('.atlas-search input')
  await page.keyboard.type('m', {delay: 60})
  assert.equal(await atlasOpen(), true, 'typing "m" in map search must not close the map')
  assert.equal(await menuOpen(), false, 'typing "m" in map search must not open the interaction menu')
  assert.equal(await searchValue(), 'm', 'the letter m must land in the search box')
  await page.keyboard.type('am', {delay: 60})
  assert.equal(await atlasOpen(), true, 'repeated m keystrokes must keep the map open')
  assert.equal(await searchValue(), 'mam')
  await capture('search-typing')

  // 焦点离开搜索框后按 M：地图也不许被关掉（旧 bug 是不分焦点直接 close）。
  await page.evaluate(() => document.querySelector('.atlas-search input')?.blur())
  await page.keyboard.press('KeyM')
  assert.equal(await atlasOpen(), true, 'M with the map open must not close it, even without search focus')
  assert.equal(await menuOpen(), false, 'M with the map open must not summon the interaction menu')

  // Esc 仍是关图的正路。
  await page.keyboard.press('Escape')
  await page.waitForFunction(
    () => {
      const sheet = document.querySelector('.atlas')
      return !sheet || sheet.hidden || !sheet.classList.contains('show')
    },
    null,
    {timeout: 30000, polling: 100},
  )
  assert.equal(await atlasOpen(), false)

  // 地图关着时 M 热键本身还活着：呼出/收起互动菜单。
  await page.keyboard.press('KeyM')
  await page.waitForFunction(
    () => {
      const menu = document.querySelector('.im-menu')
      return !!menu && !menu.hidden
    },
    null,
    {timeout: 30000, polling: 100},
  )
  await page.keyboard.press('KeyM')
  await page.waitForFunction(
    () => {
      const menu = document.querySelector('.im-menu')
      return !menu || menu.hidden
    },
    null,
    {timeout: 30000, polling: 100},
  )

  assert.deepEqual(errors, [], `no page errors: ${errors.join(' | ')}`)
  console.log(`map search keys passed in ${((performance.now() - start) / 1000).toFixed(1)}s`)
} finally {
  await browser?.close().catch(() => {})
  await server.close().catch(() => {})
}
