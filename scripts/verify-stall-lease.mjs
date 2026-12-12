// 三轮车租约跟存档对齐（docs/tricycle-rental.md「验收」）：柜台建好以后存档被整份换掉（登录换档、云存档同步），
// 柜台要认出存档里的租约；早过了宽限还挂着的旧租约要当场没收（押金不退），之后能再租。
import assert from 'node:assert/strict'
import {chromium} from 'playwright'
import {createServer} from 'vite'
import {browserOptions} from './qa-browser.mjs'

const server = await createServer({root: 'web', configFile: 'web/vite.config.ts', server: {host: '127.0.0.1', port: 0}})
let browser
try {
  await server.listen()
  browser = await chromium.launch(browserOptions())
  const page = await browser.newPage({viewport: {width: 800, height: 600}})
  const errors = []
  page.on('pageerror', err => errors.push(err.message))
  await page.goto(`${server.resolvedUrls.local[0]}?verify&solo=1&mode=walk&flow=0`, {waitUntil: 'domcontentloaded'})
  await page.waitForFunction(() => window.viewer?.walk?.active && window.stall, null, {timeout: 180_000})
  const saved = () =>
    page.evaluate(() => {
      const s = JSON.parse(localStorage.getItem('glol.save.v1') ?? '{}')
      const l = s.stall?.lease
      return {money: s.money, id: l?.id ?? null, state: l?.state ?? null}
    })
  const desk = () => page.evaluate(() => window.stall.probe().lease)
  const until = (want, ms = 60_000) => page.waitForFunction(w => window.stall.probe().lease === w, want, {timeout: ms})

  assert.equal(await desk(), false, '新档没有租约')

  // 1. 存档里换进一张还有 20 分钟的租约：柜台每 0.5 s（模拟时间，无头帧率低时要等更久）对齐一次，要认出来
  assert.ok(await page.evaluate(() => window.stall.debugSwapLease(-20)))
  const live = await saved()
  await until(true)
  assert.equal((await saved()).state, 'active')

  // 2. 再换成一张超时 10 分钟（过了 5 分钟宽限）的：当场没收，押金不退，柜台空出来
  assert.ok(await page.evaluate(() => window.stall.debugSwapLease(10)))
  const stale = await saved()
  assert.notEqual(stale.id, live.id)
  await until(false)
  const after = await saved()
  assert.equal(after.id, stale.id)
  assert.equal(after.state, 'forfeited')
  assert.equal(after.money, stale.money, '没收不退押金')

  assert.deepEqual(errors, [])
  console.log(JSON.stringify({live: live.id, forfeited: after.id, money: after.money}))
} finally {
  await browser?.close()
  await server.close()
}
