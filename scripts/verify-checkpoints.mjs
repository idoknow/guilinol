// IDOK-501 存档点系统无头验收（真浏览器跑生产代码，vite preview + dist 世界包）。
// 覆盖：走近石碑自动记录 → 面板 → 「回」经合法通道 → 复位回存档点 → 重进落坐标 →
//       删除留墓碑不复活 → 手机档入口。第 3/4/5 步断言的是**落地坐标**，不只是存档字段（评审意见 2）。
// 运行：node --import tsx --test 不适用；直接 `node scripts/verify-checkpoints.mjs`（先 npm run build）
import {chromium} from 'playwright'
import {preview} from 'vite'
import {telemetryPreview} from './telemetry-preview.mjs'
import {mkdirSync} from 'node:fs'

mkdirSync('captures/checkpoints', {recursive: true})
const server = await preview({
  plugins: [telemetryPreview],
  root: 'web',
  configFile: 'web/vite.config.ts',
  preview: {host: '127.0.0.1', port: 0},
})
const BASE = `http://127.0.0.1:${server.httpServer.address().port}`
const SHOTS = 'captures/checkpoints'
const NEAR = 25
const results = []
const check = (name, ok, detail = '') => {
  results.push({name, ok, detail})
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ' · ' + detail : ''}`)
}

const TARGET = {id: 'xiaoyao', x: -255, z: -91}
const OTHER = {x: -876, z: -159}

const browser = await chromium.launch({
  args: ['--use-angle=swiftshader', '--ignore-gpu-blocklist', '--enable-unsafe-swiftshader'],
})
const errors = []
try {
  const page = await browser.newPage({viewport: {width: 1280, height: 720}})
  page.on('pageerror', e => errors.push(String(e)))
  page.on('console', m => {
    if (m.type() !== 'error') return
    const text = m.text()
    // vite preview 没有 Pages Functions，`/api/helicopter` 必然 404 —— 环境差异，不是回归（见其它验收脚本）。
    if (/Failed to load resource.*404/.test(text)) return
    errors.push('console:' + text)
  })

  const landedNear = async (x, z, timeout = 180000) => {
    await page.waitForFunction(
      ({x, z}) => {
        const p = window.viewer?.walk?.active ? window.viewer.walk.position : null
        return !!p && Math.hypot(p.x - x, p.z - z) < 60
      },
      {x, z},
      {timeout},
    )
  }
  const goPoint = async (x, z, name) => {
    // 个人模式下没有 tour 层，直接用 walker.enter 落地（和「前往」「复位」同一条 enter 路径）。
    await page.evaluate(async ({x, z}) => {
      const walk = window.viewer?.walk
      if (!walk) throw new Error('walker 不可用')
      walk.leave?.()
      await new Promise(r => setTimeout(r, 80))
      const ok = await walk.enter(x, z, 0, 'verify-goto')
      if (!ok) throw new Error(`enter 失败: ${walk.lastEnterFailure?.() ?? 'unknown'}`)
    }, {x, z})
    await page.waitForFunction(() => !!window.viewer?.walk?.active, null, {timeout: 180000})
    await page.waitForTimeout(600)
  }
  /** 打开存档面板：先展开工具册页，再点「存档」；两者都用真实事件，失败重试。 */
  const openPanel = async () => {
    for (let i = 0; i < 12; i++) {
      const open = await page.evaluate(() => {
        const more = document.querySelector('.dock-more')
        if (!more) return 'no-dock'
        if (more.getAttribute('aria-expanded') !== 'true') {
          more.dispatchEvent(new MouseEvent('click', {bubbles: true, cancelable: true}))
        }
        const expanded = more.getAttribute('aria-expanded') === 'true'
        const entry = document.querySelector('.dock-checkpoint')
        if (!entry) return 'no-entry'
        if (!expanded) return 'menu-closed'
        entry.dispatchEvent(new MouseEvent('click', {bubbles: true, cancelable: true}))
        return 'clicked'
      })
      const ok = await page
        .waitForSelector('.checkpoint-book.show', {timeout: 2500, state: 'attached'})
        .then(() => true)
        .catch(() => false)
      if (ok) return
      if (open === 'no-dock' || open === 'no-entry') {
        await page.waitForTimeout(500)
        continue
      }
      await page.waitForTimeout(300)
    }
    const state = await page.evaluate(() => ({
      hasDock: !!document.querySelector('.dock-checkpoint'),
      menuExpanded: document.querySelector('.dock-more')?.getAttribute('aria-expanded') ?? null,
      bookClass: document.querySelector('.checkpoint-book')?.className ?? null,
    }))
    throw new Error(`存档面板打不开: ${JSON.stringify(state)}`)
  }

  // 1) 个人模式落地 → 走到逍遥楼存档点，自动记录。
  await page.goto(`${BASE}/?verify&play=solo&flow=0`, {waitUntil: 'domcontentloaded', timeout: 180000})
  await page.waitForFunction(() => window.viewer?.walk?.active, null, {timeout: 240000})
  await page.waitForTimeout(3000)
  await goPoint(TARGET.x, TARGET.z, '逍遥楼')
  const recorded = await page.evaluate(async () => {
    for (let i = 0; i < 200; i++) {
      const snap = window.localStorage.getItem('glol.save.v1')
      const cp = snap && JSON.parse(snap).checkpoints
      if (cp?.records?.length) return cp
      await new Promise(r => setTimeout(r, 500))
    }
    return null
  })
  check(
    '走近石碑自动记录',
    !!recorded,
    recorded ? JSON.stringify({ids: recorded.records.map(r => r.id), active: recorded.activeId}) : '100s 内未出现',
  )
  check('记录点设为活跃', recorded?.activeId === TARGET.id, String(recorded?.activeId))
  // 存档点世界层挂在 play 层（`viewer.tour`），个人模式下也会挂，等它随首帧加载完再读探针。
  await page.waitForFunction(() => !!window.viewer?.tour?.checkpoints, null, {timeout: 120000}).catch(() => {})
  const probe = await page.evaluate(() => window.viewer?.tour?.checkpoints?.() ?? null)
  check(
    '世界层探针（记录态 + 6 m 内石碑）',
    !!probe && probe.recorded.includes(TARGET.id) && probe.near === TARGET.id,
    JSON.stringify(probe),
  )
  await page.screenshot({path: `${SHOTS}/01-arrive.png`, timeout: 8000}).catch(() => {})

  // 2) 面板：列出记录行与重生点标注。
  await openPanel()
  const rowText = await page.textContent('.checkpoint-book li')
  check(
    '面板列出记录行与重生点标注',
    !!rowText && rowText.includes('逍遥楼') && rowText.includes('重生点'),
    (rowText ?? '').replace(/\s+/g, ' ').slice(0, 60),
  )
  // 等淡入动画走完（opacity 由 0 → 1）再截图，否则截到的是透明帧。
  await page.waitForFunction(() => {
    const el = document.querySelector('.checkpoint-book')
    return !!el && Number(getComputedStyle(el).opacity) > 0.9
  }, null, {timeout: 15000}).catch(() => {})
  await page.screenshot({path: `${SHOTS}/02-panel.png`, timeout: 8000}).catch(() => {})
  await page.keyboard.press('Escape')

  // 3) 走远，再点面板「回」→ 断言落回碑旁（评审意见 2：断坐标，不只断存档字段）。
  await goPoint(OTHER.x, OTHER.z, '十字街')
  const farPos = await page.evaluate(() => window.viewer.walk.position)
  await openPanel()
  await page.click('.checkpoint-book li button[data-go]')
  await landedNear(TARGET.x, TARGET.z)
  const backPos = await page.evaluate(() => window.viewer.walk.position)
  check(
    '「回」经合法通道回到存档点（落地坐标）',
    Math.hypot(backPos.x - TARGET.x, backPos.z - TARGET.z) < NEAR,
    `far=(${Math.round(farPos.x)},${Math.round(farPos.z)}) back=(${Math.round(backPos.x)},${Math.round(backPos.z)})`,
  )

  // 4) 复位：分两种情况验（二轮审核要求「只在 300 m 内回存档点」）。
  // 4a) 存档点在 300 m 内 → 回存档点。
  await openPanel()
  const useBtn = page.locator(`.checkpoint-book li button[data-use="${TARGET.id}"]`)
  if (await useBtn.count()) await useBtn.first().click()
  await page.keyboard.press('Escape')
  await page.waitForTimeout(400)
  // 选一个离逍遥楼 <300 m 的点落下去（沿滨江路往东北走 120 m）。
  const NEARBY = {x: TARGET.x + 90, z: TARGET.z - 80}
  await goPoint(NEARBY.x, NEARBY.z, '滨江路')
  const distToTarget = await page.evaluate(({x, z}) => {
    const p = window.viewer.walk.position
    return Math.hypot(p.x - x, p.z - z)
  }, {x: TARGET.x, z: TARGET.z})
  await page.evaluate(() => document.querySelector('.btn-unstuck').click())
  await landedNear(TARGET.x, TARGET.z)
  const unstuckPos = await page.evaluate(() => window.viewer.walk.position)
  check(
    '复位在 300 m 内回到活跃存档点',
    Math.hypot(unstuckPos.x - TARGET.x, unstuckPos.z - TARGET.z) < NEAR,
    `距存档点 ${Math.round(distToTarget)} m → at=(${Math.round(unstuckPos.x)},${Math.round(unstuckPos.z)})`,
  )

  // 4b) 存档点在 300 m 外 → 不回存档点，回最近平地（防止落水被甩到几十公里外）。
  await goPoint(OTHER.x, OTHER.z, '十字街')
  const farFromTarget = await page.evaluate(({x, z}) => {
    const p = window.viewer.walk.position
    return Math.hypot(p.x - x, p.z - z)
  }, {x: TARGET.x, z: TARGET.z})
  await page.evaluate(() => document.querySelector('.btn-unstuck').click())
  await page.waitForTimeout(12000)
  const unstuckFar = await page.evaluate(() => window.viewer.walk.position)
  check(
    '复位在 300 m 外不回存档点',
    Math.hypot(unstuckFar.x - TARGET.x, unstuckFar.z - TARGET.z) > 300,
    `距存档点 ${Math.round(farFromTarget)} m → at=(${Math.round(unstuckFar.x)},${Math.round(unstuckFar.z)})，距存档点 ${Math.round(Math.hypot(unstuckFar.x - TARGET.x, unstuckFar.z - TARGET.z))} m`,
  )

  // 5) 重进（清 resume 位，模拟换设备）→ 必须落在存档点，而不是出生门（评审意见 2 的主 bug）。
  await page.evaluate(() => {
    window.localStorage.removeItem('glol.soloSpot')
    window.sessionStorage.clear()
  })
  await page.reload({waitUntil: 'domcontentloaded'})
  await page.waitForFunction(() => !!window.viewer?.walk?.active, null, {timeout: 240000})
  await page.waitForTimeout(2500)
  const respawn = await page.evaluate(() => window.viewer.walk.position)
  check(
    '重进落在活跃存档点（坐标断言）',
    Math.hypot(respawn.x - TARGET.x, respawn.z - TARGET.z) < NEAR,
    `spawn=(${Math.round(respawn.x)},${Math.round(respawn.z)})`,
  )
  await page.screenshot({path: `${SHOTS}/03-respawn.png`, timeout: 8000}).catch(() => {})

  // 6) 删除留墓碑：删掉后本地存档写入墓碑，与云端旧记录合并也不会复活（评审意见 6）。
  await openPanel()
  await page.click('.checkpoint-book li button[data-del]')
  await page.waitForTimeout(700)
  const afterDelete = await page.evaluate(() => {
    const raw = JSON.parse(window.localStorage.getItem('glol.save.v1') ?? 'null')
    return {removed: raw?.checkpoints?.removed ?? null, records: raw?.checkpoints?.records?.length ?? 0}
  })
  check(
    '删除写入墓碑（防合并复活）',
    !!afterDelete.removed && Object.keys(afterDelete.removed).length > 0,
    JSON.stringify(afterDelete),
  )

  // 7) 手机档（390×844 触屏）：工具册页有「存档」入口，面板可打开。
  const phone = await browser.newPage({viewport: {width: 390, height: 844}, hasTouch: true, isMobile: true})
  phone.on('pageerror', e => errors.push('phone:' + String(e)))
  await phone.goto(`${BASE}/?verify&play=solo&flow=0`, {waitUntil: 'domcontentloaded'})
  await phone.evaluate(() => window.sessionStorage.setItem('glol.portraitOk', '1'))
  await phone.reload({waitUntil: 'domcontentloaded'})
  await phone
    .waitForFunction(() => !document.querySelector('.rotate-gate') && !document.querySelector('.ld-veil.busy'), null, {timeout: 240000})
    .catch(() => {})
  // 手机档的 dock 要等 play 层挂载完才有；等待时把加载帘也一起等掉。
  await phone.waitForFunction(() => !!document.querySelector('.dock-more') && !document.querySelector('.ld-veil.busy'), null, {timeout: 180000})
  for (let i = 0; i < 6 && (await phone.getAttribute('.dock-more', 'aria-expanded')) !== 'true'; i++) {
    await phone.waitForFunction(() => !document.querySelector('.ld-veil.busy'), null, {timeout: 60000}).catch(() => {})
    await phone.evaluate(() => document.querySelector('.dock-more').click())
    await phone.waitForTimeout(600)
  }
  const hasEntry = await phone.evaluate(() => !!document.querySelector('.dock-checkpoint'))
  check('手机档工具册页有「存档」入口', hasEntry)
  await phone.evaluate(() => document.querySelector('.dock-checkpoint').click())
  await phone.waitForSelector('.checkpoint-book.show', {timeout: 15000, state: 'attached'})
  await phone.waitForTimeout(400)
  await phone.screenshot({path: `${SHOTS}/04-phone-panel.png`, timeout: 8000}).catch(() => {})
  check('手机档存档面板可打开', true)
  await phone.close()
} finally {
  await browser.close()
  await new Promise(resolve => server.httpServer.close(resolve))
}
const failed = results.filter(r => !r.ok)
console.log(`\ncheckpoints suite: ${results.length - failed.length}/${results.length} passed, pageerror=${errors.length}`)
if (failed.length || errors.length) {
  console.log('FAILED:', JSON.stringify(failed))
  if (errors.length) console.log('ERRORS:', errors.slice(0, 5))
  process.exit(1)
}
console.log('RESULT ok')
