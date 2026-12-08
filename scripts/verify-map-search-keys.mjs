// IDOK-1015 — 大地图搜索框打字不能触发快捷键：搜地名打拼音首字母 m 时，地图不许被开关、
//   互动菜单不许被呼出，字母必须落进搜索框（l 同理，互动菜单热键已是 L）。
//   38a1e060 起 M 归还大地图：失焦按 M 正常开关图，聚焦/组字时 M 只是字母；Esc 始终关图。
//   Headless. Run: node scripts/verify-map-search-keys.mjs
import assert from 'node:assert/strict'
import {mkdir} from 'node:fs/promises'
import {preview} from 'vite'
import {chromium} from 'playwright'
import {browserOptions} from './qa-browser.mjs'
import {telemetryPreview} from './telemetry-preview.mjs'

const start = performance.now()
const server = await preview({
  plugins: [telemetryPreview],
  root: 'web',
  configFile: 'web/vite.config.ts',
  preview: {host: '127.0.0.1', port: 0},
})
const base = `http://127.0.0.1:${server.httpServer.address().port}`
let browser
try {
  browser = await chromium.launch(browserOptions())
  const page = await browser.newPage({viewport: {width: 1280, height: 720}})
  // swiftshader 只有 1–2 FPS，30 s 默认超时不够点一下搜索框（IDOK-1015 复审）。
  page.setDefaultTimeout(120000)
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
  // 软件渲染下背景 3D + 2D 地图重绘会饿死主线程：把渲染范围收到最小（同 verify-carpool / verify-taxi）。
  await page.evaluate(() => window.viewer?.setRenderRange?.(1))
  // #boot 幕布 lifting 之后 HUD 才可点。
  await page.waitForFunction(
    () => {
      const boot = document.querySelector('#boot')
      return !boot || boot.hidden || boot.classList.contains('out')
    },
    null,
    {timeout: 300000, polling: 500},
  )
  // veil 在 window capture 吞掉 click/keydown（loading.ts），必须等它彻底不可见再点。
  await page.waitForFunction(
    () =>
      ![...document.querySelectorAll('.ld-veil')].some(
        n => !n.hidden && getComputedStyle(n).display !== 'none' && getComputedStyle(n).visibility !== 'hidden',
      ),
    null,
    {timeout: 300000, polling: 500},
  )
  // veil 消失不等于 mapView 懒加载挂载完成：快机/Metal 上 KeyM 可能早于 keydown 注册，先等 .atlas 挂载。
  await page.waitForFunction(() => !!document.querySelector('.atlas'), null, {timeout: 120000, polling: 100})

  const capture = async name => {
    if (!process.env.MAP_SEARCH_CAPTURES) return
    await mkdir(process.env.MAP_SEARCH_CAPTURES, {recursive: true})
    await page.screenshot({path: `${process.env.MAP_SEARCH_CAPTURES}/${name}.png`, timeout: 180000})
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
  const walkPosition = () =>
    page.evaluate(() => {
      const p = window.viewer.walk.position
      return {x: p.x, y: p.y, z: p.z}
    })
  const waitMapShown = () =>
    page.waitForFunction(
      () => {
        const sheet = document.querySelector('.atlas')
        return !!sheet && !sheet.hidden && sheet.classList.contains('show')
      },
      null,
      {timeout: 30000, polling: 100},
    )
  // close() 先摘 .show、240ms 后才 hidden=true；重开按 M 前必须等全关，否则 M 落在关图分支。
  const waitMapClosed = () =>
    page.waitForFunction(
      () => {
        const sheet = document.querySelector('.atlas')
        return !sheet || sheet.hidden
      },
      null,
      {timeout: 30000, polling: 100},
    )
  const openMapByKeyM = async () => {
    await page.keyboard.press('KeyM')
    await waitMapShown()
  }

  // 地图关着按 M：打开大地图，这一下的 m 不许漏进搜索框（open 已不再自动聚焦）。
  await openMapByKeyM()
  assert.equal(await atlasOpen(), true, 'M with the map closed must open it')
  assert.equal(await menuOpen(), false, 'opening the map with M must not summon the interaction menu')
  assert.equal(await searchValue(), '', 'the m that opened the map must not leak into the search box')

  // 点进搜索框打拼音「maml」（马/妈/码…首字母 m；l 是互动菜单热键，也必须是字母）。
  await page.click('.atlas-search input')
  await page.keyboard.type('m', {delay: 60})
  assert.equal(await atlasOpen(), true, 'typing "m" in map search must not close the map')
  assert.equal(await menuOpen(), false, 'typing "m" in map search must not open the interaction menu')
  assert.equal(await searchValue(), 'm', 'the letter m must land in the search box')
  await page.keyboard.type('am', {delay: 60})
  assert.equal(await atlasOpen(), true, 'repeated m keystrokes must keep the map open')
  assert.equal(await searchValue(), 'mam')
  await page.keyboard.type('l', {delay: 60})
  assert.equal(await atlasOpen(), true, 'typing "l" in map search must keep the map open')
  assert.equal(await menuOpen(), false, 'typing "l" in map search must not open the interaction menu')
  assert.equal(await searchValue(), 'maml', 'the letter l must land in the search box')
  await capture('search-typing')

  // 搜索框里按住前进键 w：字母必须进搜索框，角色一步也不许走。
  const before = await walkPosition()
  await page.keyboard.down('w')
  await page.waitForTimeout(600)
  await page.keyboard.up('w')
  const after = await walkPosition()
  assert.ok(
    Math.hypot(after.x - before.x, after.z - before.z) < 0.05,
    'holding "w" in map search must not move the walker',
  )
  assert.equal(await searchValue(), 'mamlw', 'the letter w must land in the search box')

  // 焦点还在搜索框时 Esc 关图。
  await page.keyboard.press('Escape')
  await waitMapClosed()
  assert.equal(await atlasOpen(), false, 'Escape with search focused must close the map')

  // 重开大地图，焦点离开搜索框后按 M：正常关图（38a1e060 起 M 归还大地图）。
  await openMapByKeyM()
  await page.evaluate(() => document.querySelector('.atlas-search input')?.blur())
  await page.keyboard.press('KeyM')
  await waitMapClosed()
  assert.equal(await atlasOpen(), false, 'M without search focus must close the map')
  assert.equal(await menuOpen(), false, 'closing the map with M must not summon the interaction menu')

  // 未聚焦搜索框时 Esc 也关图。
  await openMapByKeyM()
  await page.evaluate(() => document.querySelector('.atlas-search input')?.blur())
  await page.keyboard.press('Escape')
  await waitMapClosed()
  assert.equal(await atlasOpen(), false, 'Escape without search focus must close the map')

  // 地图关着（步行态）L 热键呼出/收起互动菜单。
  await page.keyboard.press('KeyL')
  await page.waitForFunction(
    () => {
      const menu = document.querySelector('.im-menu')
      return !!menu && !menu.hidden
    },
    null,
    {timeout: 30000, polling: 100},
  )
  await page.keyboard.press('KeyL')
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
