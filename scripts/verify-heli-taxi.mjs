// IDOK-985: 直升机观光结束后必须还能叫车。观光航线（独秀峰→古南门段）从田源米粉店上空飞过，
// 飞行中角色身体坐在机舱里掠过店铺 140 m 加载圈，米粉模块随之懒加载并把 document.body.dataset.mifenCooking
// 置为 '0'。IDOK-1060 之前打车把 '0' 当真值，玩家下机后永远「先忙完手上的事再叫车」。
// 本脚本用 mock 排队接口复现全程：登机 → 飞到店铺上空（模块加载）→ 航班结束下机 → 走到杉湖叫车，车必须来。
// 需要先 `npm run build`。用法：node scripts/verify-heli-taxi.mjs [截图目录]
import assert from 'node:assert/strict'
import {mkdir} from 'node:fs/promises'
import {preview} from 'vite'
import {chromium} from 'playwright'

const out = process.argv[2] ?? 'captures/heli-taxi'
const SHOP = {x: -1139.2, z: -55.5}
const server = await preview({
  root: 'web',
  configFile: 'web/vite.config.ts',
  logLevel: 'error',
  preview: {host: '127.0.0.1', port: 0},
})
await mkdir(out, {recursive: true})
let browser
try {
  browser = await chromium.launch({args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader']})
  const page = await browser.newPage({viewport: {width: 1280, height: 720}})
  const errors = []
  page.on('pageerror', error => errors.push(String(error)))
  await page.addInitScript(() => {
    sessionStorage.setItem('glol.portraitOk', '1')
    window.__toasts = []
    addEventListener('walk:toast', event => window.__toasts.push(event.detail?.text))
  })
  let mine = null,
    flight = null
  await page.route('**/api/helicopter', route =>
    route.fulfill({
      json: {
        code: 'OK',
        now: Date.now(),
        state: flight ? 'flying' : 'idle',
        mine,
        ahead: 0,
        eta: 0,
        flight,
      },
    }),
  )
  await page.route('https://stats.rcpd.cc/**', route => route.fulfill({status: 204}))
  await page.goto(`http://127.0.0.1:${server.httpServer.address().port}/?verify&play=solo&mode=walk`, {
    waitUntil: 'commit',
  })
  const wait = (fn, arg, timeout = 180000) => page.waitForFunction(fn, arg, {polling: 200, timeout})
  await wait(() => window.viewer?.walk?.active && (document.querySelector('#boot')?.hidden ?? true), null, 240000)
  await page.evaluate(() => window.viewer.setRenderRange?.(1))

  // 到停机坪，mock 给出「轮到你登机」的航班 → 自动登机
  assert.ok(
    await page.evaluate(async () => {
      for (let i = 0; i < 4; i++) if (await window.viewer.walk.enter(-940, 218, 0, 'map')) return true
      return false
    }),
    'could not reach the helipad',
  )
  mine = {ticket: 'qa', offered: true, mode: 'low'}
  flight = {t0: Date.now(), mode: 'low', version: 'plaza-v3', passengerUid: 1, seat: 1}
  await wait(() => window.viewer.heli.active)

  // 找到航线上离米粉店最近的时刻，seek 过去；店铺模块应当在飞行中加载
  const pass = await page.evaluate(shop => {
    const heli = window.viewer.heli,
      queue = heli.queue()
    if (!queue?.flight) return null
    let best = {d: Infinity, s: 0}
    for (let s = 0; s <= 420; s++) {
      const pose = heli.positionAt(queue.flight.t0 + s * 1000)
      if (!pose) continue
      const d = Math.hypot(pose.x - shop.x, pose.z - shop.z)
      if (d < best.d) best = {d, s}
    }
    return best
  }, SHOP)
  assert.ok(pass && pass.d < 140, `tour route no longer passes the shop: ${JSON.stringify(pass)}`)
  await page.evaluate(s => window.viewer.heli.seek(s), pass.s)
  await wait(() => document.body.dataset.mifenCooking === '0')
  assert.equal(
    await page.evaluate(() => document.body.dataset.mifenCooking),
    '0',
    'shop loaded mid-flight should leave the idle flag at 0',
  )

  // 服务端结束航班（unload/超时删行）：下机动画走完必须真正落地、清掉乘机标记。
  // flightClock 在航程结束后还有 60 s 的 landed 窗口，490 s 才必定 ended。
  mine = null
  flight = null
  await page.evaluate(() => window.viewer.heli.seek(490))
  await wait(() => window.viewer.heli.phase === 'idle', null, 300000)
  await wait(() => document.body.dataset.helicopter === undefined, null, 60000)
  assert.equal(await page.evaluate(() => document.body.dataset.helicopter ?? null), null)

  // 走到反馈点（杉湖日月双塔旁）叫车：旗标仍是 '0'，车必须来
  assert.ok(
    await page.evaluate(async () => {
      for (let i = 0; i < 4; i++) if (await window.viewer.walk.enter(-775, 706, 0, 'map')) return true
      return false
    }),
    'could not reach the feedback spot',
  )
  await wait(() => window.viewer.stats.loaded > 0 && !window.viewer.stream.pending.size)
  await page.evaluate(() => {
    window.__toasts.length = 0
  })
  await page.keyboard.press('KeyH')
  await wait(() => window.viewer.taxi.phase === 'coming', null, 60000)
  // 软件渲染帧率低，像 verify-taxi 一样手动推进车程
  await page.evaluate(() => {
    const taxi = window.viewer.taxi
    for (let n = 0; n < 60 * 20 && taxi.phase !== 'waiting'; n++) taxi.tick(0.05)
  })
  await page.waitForTimeout(1200)
  await page.screenshot({path: `${out}/taxi-after-heli.png`, timeout: 240000})
  const state = await page.evaluate(() => ({
    phase: window.viewer.taxi.phase,
    toasts: window.__toasts.slice(),
    mifenCooking: document.body.dataset.mifenCooking,
  }))
  console.log(JSON.stringify({shopPass: pass, ...state}))
  assert.ok(['coming', 'waiting'].includes(state.phase), `taxi did not come: ${JSON.stringify(state)}`)
  assert.ok(!state.toasts.some(text => /先忙完手上的事再叫车/.test(text)), 'refusal toast after helicopter flight')
  assert.deepEqual(errors, [])
  console.log('PASS heli→taxi')
} finally {
  await browser?.close()
  await server.close()
}
