// 新手带玩「桂林第一天」无头验收（docs/newbie-tour.md「验收」）：
// 联机模式进城 → L 菜单入口开链 → 任务册 → 任务卡 + 阿漓消息 → 模拟几个玩法信号，核对完成、发奖、章节奖励、存档；
// 桌面 / 手机横屏 / 手机竖屏三种视口各截一张，量任务卡有没有压住其他常驻 HUD、有没有出屏。
// 用法：npm run build:fast 之后 node scripts/verify-newbie-tour.mjs [--dist dist] [--out /tmp/newbie-tour]
import {mkdir, writeFile} from 'node:fs/promises'
import path from 'node:path'
import {parseArgs} from 'node:util'
import {chromium} from 'playwright'
import {preview} from 'vite'
import {telemetryPreview} from './telemetry-preview.mjs'

const {values: args} = parseArgs({
  options: {dist: {type: 'string'}, out: {type: 'string', default: '/tmp/newbie-tour'}, only: {type: 'string'}},
  strict: false,
})
const outDir = args.out || '/tmp/newbie-tour'
const VIEWPORTS = [
  {name: 'desktop-1440x900', touch: false, contextOptions: {viewport: {width: 1440, height: 900}}},
  {
    name: 'phone-844x390',
    touch: true,
    contextOptions: {viewport: {width: 844, height: 390}, deviceScaleFactor: 3, isMobile: true, hasTouch: true},
  },
  {
    name: 'phone-390x844',
    touch: true,
    contextOptions: {viewport: {width: 390, height: 844}, deviceScaleFactor: 3, isMobile: true, hasTouch: true},
  },
].filter(v => !args.only || args.only.split(',').some(p => v.name.includes(p)))

// 任务卡不能压住的常驻 HUD（docs/ui.md 五大分区）
const HUD = [
  '.hud-me',
  '.sky-ui',
  '.gl-mission-entry',
  '.chat-dock',
  '.hotbar',
  '.walk-ui > *',
  '.dock',
  '.render-entry',
  '.hud-stats',
  '.mp-roster',
]

await mkdir(outDir, {recursive: true})
const server = await preview({
  plugins: [telemetryPreview],
  root: 'web',
  configFile: 'web/vite.config.ts',
  preview: {host: '127.0.0.1', port: 0},
  ...(args.dist ? {build: {outDir: path.resolve(args.dist)}} : {}),
})
const base = `http://127.0.0.1:${server.httpServer.address().port}`
const browser = await chromium.launch({
  args:
    process.platform === 'darwin'
      ? ['--enable-gpu', '--use-angle=metal']
      : ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
})
const results = []
let failed = 0
const check = (ok, msg, bag) => {
  bag.push(`${ok ? 'ok ' : 'FAIL'} ${msg}`)
  if (!ok) failed++
}

try {
  for (const vp of VIEWPORTS) {
    const context = await browser.newContext(vp.contextOptions)
    const page = await context.newPage()
    const errors = []
    const log = []
    page.on('pageerror', e => errors.push(e.message))
    page.on('console', m => {
      if (m.type() === 'error' && /newbie|tz-/.test(m.text())) errors.push(m.text())
    })
    await page.addInitScript(() => {
      sessionStorage.setItem('glol.portraitOk', '1')
      localStorage.setItem('glol.playMode', 'solo')
    })
    await page.route('**/api/t', r => r.fulfill({status: 204}))
    await page.route('**/stats.rcpd.cc/**', r => r.fulfill({status: 204, body: ''}))
    await page.route('**/mxana.tacool.com/**', r => r.fulfill({status: 204, body: ''}))
    await page.goto(`${base}/?play&verify&mode=walk&flow=0`, {waitUntil: 'domcontentloaded', timeout: 120000})
    await page.waitForFunction(() => Boolean(window.viewer?.walk?.active), null, {timeout: 180000})
    await page.waitForFunction(() => ![1, 2].includes(window.__loading?.level), null, {timeout: 60000}).catch(() => {})
    await page.evaluate(() => {
      document.querySelector('.coach.in .coach-skip')?.click()
      document.querySelector('.spot-card.show .card-close')?.click()
      delete document.body.dataset.debug
    })
    if (vp.touch) await page.evaluate(() => window.dispatchEvent(new Event('touchstart')))
    await page.waitForTimeout(3000)

    const mode = await page.evaluate(() => document.documentElement.dataset.inputMode)
    log.push(`input-mode ${mode}`)
    // 开链：等同 L 菜单入口
    await page.waitForFunction(() => document.querySelector('.tz-card'), null, {timeout: 30000})
    await page.evaluate(() => window.dispatchEvent(new CustomEvent('newbie:open')))
    await page.waitForFunction(() => document.querySelector('dialog.tz-book[open]'), null, {timeout: 10000})
    await page.waitForTimeout(400)
    await page.screenshot({path: path.join(outDir, `${vp.name}-book.png`)})
    const book = await page.evaluate(() => {
      const d = document.querySelector('dialog.tz-book[open]')
      const r = d.getBoundingClientRect()
      return {
        chapters: d.querySelectorAll('.tz-ch').length,
        rows: d.querySelectorAll('.tz-ch li').length,
        r: [r.left, r.top, r.right, r.bottom],
        inside: (() => {
          const t = d.querySelector('.tz-toggle').getBoundingClientRect()
          return t.left >= r.left && t.right <= r.right && t.top >= r.top && t.bottom <= r.bottom
        })(),
      }
    })
    const {width: W, height: H} = vp.contextOptions.viewport
    check(book.chapters >= 8 && book.rows >= 35, `任务册 ${book.chapters} 章 ${book.rows} 步`, log)
    check(
      book.r[0] >= 0 && book.r[1] >= 0 && book.r[2] <= W && book.r[3] <= H,
      `任务册在屏内 ${book.r.map(Math.round)}`,
      log,
    )
    check(book.inside, '「暂停引导」在任务册内', log)
    // 切到消息页再关掉
    await page.evaluate(() => document.querySelector('.tz-tabs [data-tab="chat"]').click())
    await page.waitForTimeout(200)
    await page.screenshot({path: path.join(outDir, `${vp.name}-chat.png`)})
    await page.evaluate(() => document.querySelector('.tz-x').click())
    await page.waitForTimeout(800)

    // 任务卡
    const card = await page.evaluate(() => {
      const c = document.querySelector('.tz-card')
      if (!c || c.hidden) return null
      const r = c.getBoundingClientRect()
      return {
        text: c.querySelector('.tz-what').textContent,
        count: c.querySelector('.tz-count').textContent,
        r: [r.left, r.top, r.right, r.bottom],
      }
    })
    check(!!card, `任务卡显示 ${card ? `${card.count} ${card.text}` : ''}`, log)

    // 模拟信号：打招呼（表情）、升旗、拍照
    const money0 = await page.evaluate(() => JSON.parse(localStorage.getItem('glol.save.v1') ?? '{}').money ?? null)
    await page.evaluate(() => {
      window.dispatchEvent(new CustomEvent('glol:emote', {detail: {id: 1}}))
      window.dispatchEvent(new CustomEvent('glol:flag-raise'))
      window.dispatchEvent(new CustomEvent('glol:photo-saved'))
    })
    await page.waitForTimeout(1500)
    await page.screenshot({path: path.join(outDir, `${vp.name}-card.png`)})
    const after = await page.evaluate(() => {
      const save = JSON.parse(localStorage.getItem('glol.save.v1') ?? '{}')
      const note = document.querySelector('.tz-note')
      return {
        money: save.money ?? null,
        tour: save.newbieTour ?? null,
        note: note && !note.hidden ? note.textContent : null,
      }
    })
    check(
      !!after.tour && ['emote', 'flag', 'photo'].every(id => after.tour.done.includes(id)),
      `存档记完成 ${after.tour?.done.join(',')}`,
      log,
    )
    if (money0 !== null && after.money !== null)
      check(after.money - money0 === 20 + 80 + 30, `奖励到账 ${money0} → ${after.money}`, log)
    check(!!after.note, `手机消息 ${after.note ?? ''}`, log)

    // 重复信号不重复发钱
    await page.evaluate(() => window.dispatchEvent(new CustomEvent('glol:flag-raise')))
    await page.waitForTimeout(600)
    const again = await page.evaluate(() => JSON.parse(localStorage.getItem('glol.save.v1') ?? '{}').money ?? null)
    if (after.money !== null) check(again === after.money, '重复升旗不重复发钱', log)

    // 布局：任务卡在屏内、不压常驻 HUD、不挡屏幕中心
    const layout = await page.evaluate(sels => {
      const c = document.querySelector('.tz-card')
      if (!c || c.hidden) return null
      const a = c.getBoundingClientRect()
      const hits = []
      for (const sel of sels)
        for (const el of document.querySelectorAll(sel)) {
          const st = getComputedStyle(el)
          if (st.display === 'none' || st.visibility === 'hidden' || el.closest('[hidden]')) continue
          const b = el.getBoundingClientRect()
          if (!b.width || !b.height) continue
          const ox = Math.min(a.right, b.right) - Math.max(a.left, b.left)
          const oy = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top)
          if (ox > 2 && oy > 2) hits.push(`${sel} ${Math.round(ox)}x${Math.round(oy)}`)
        }
      // 可点区：卡片本体（开任务册）和「导航」键（这一步有坐标时才显示）
      const taps = [...c.querySelectorAll('.tz-open, .tz-nav')]
        .filter(b => !b.hidden)
        .map(b => b.getBoundingClientRect().height)
      return {r: [a.left, a.top, a.right, a.bottom], hits, tap: Math.min(...taps)}
    }, HUD)
    if (layout) {
      check(
        layout.r[0] >= 0 && layout.r[1] >= 0 && layout.r[2] <= W && layout.r[3] <= H,
        `任务卡在屏内 ${layout.r.map(Math.round)}`,
        log,
      )
      check(layout.hits.length === 0, `任务卡不压 HUD ${layout.hits.join('; ')}`, log)
      const cx = W / 2,
        cy = H / 2
      check(!(layout.r[0] < cx && layout.r[2] > cx && layout.r[1] < cy && layout.r[3] > cy), '任务卡不挡屏幕中心', log)
      if (vp.touch) check(layout.tap >= 42, `触屏可点区 ${Math.round(layout.tap)} px`, log)
    }
    // 跳过前两步（走路、开地图）→ 当前步换成有坐标的「下十字街地下街」，任务卡出「导航」键，点了开导航
    await page.evaluate(async () => {
      window.dispatchEvent(new CustomEvent('newbie:open'))
      await new Promise(r => setTimeout(r, 300))
      for (const id of ['walk', 'map']) {
        document.querySelector(`dialog.tz-book [data-act="skip"][data-id="${id}"]`)?.click()
        await new Promise(r => setTimeout(r, 300))
      }
      document.querySelector('.tz-x').click()
    })
    await page.waitForTimeout(1200)
    const navCheck = await page.evaluate(() => {
      const c = document.querySelector('.tz-card')
      const nav = c?.querySelector('.tz-nav')
      if (!nav || nav.hidden) return {what: c?.querySelector('.tz-what')?.textContent ?? null, h: 0}
      const h = nav.getBoundingClientRect().height
      nav.click()
      return {what: c.querySelector('.tz-what').textContent, h}
    })
    await page.waitForTimeout(700)
    const navOn = await page.evaluate(() => ({
      pressed: document.querySelector('.tz-nav')?.getAttribute('aria-pressed'),
      skipped: JSON.parse(localStorage.getItem('glol.save.v1') ?? '{}').newbieTour?.skipped ?? [],
    }))
    check(
      navOn.skipped.includes('walk') && navOn.skipped.includes('map'),
      `跳过记进存档 ${navOn.skipped.join(',')}`,
      log,
    )
    check(navCheck.h > 0, `跳过后当前步「${navCheck.what}」有导航键`, log)
    if (vp.touch) check(navCheck.h >= 42, `导航键可点区 ${Math.round(navCheck.h)} px`, log)
    check(navOn.pressed === 'true', `点导航后按下 ${navOn.pressed}`, log)
    await page.screenshot({path: path.join(outDir, `${vp.name}-nav.png`)})

    check(errors.length === 0, `无页面报错 ${errors.slice(0, 3).join(' | ')}`, log)
    results.push({viewport: vp.name, log})
    console.log(`\n# ${vp.name}\n${log.join('\n')}`)
    await context.close()
  }
} finally {
  await browser.close()
  await new Promise(r => server.httpServer.close(r))
}
await writeFile(path.join(outDir, 'result.json'), JSON.stringify(results, null, 2))
console.log(`\n${failed ? `FAIL ${failed}` : 'PASS'} · 截图 ${outDir}`)
process.exit(failed ? 1 : 0)
