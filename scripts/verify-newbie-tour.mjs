// 新手带玩「桂林第一天」无头验收（docs/newbie-tour.md「验收」）：
// 联机模式进城 → L 菜单入口开链 → 任务册（只能整体跳过）→ 开场短片自动放完 → 强制顺序（跳步信号不算）→ 发奖、存档 →
// 换步自动导航 → 地点短片中途跳过、相机交还；
// 双端操作指引：电脑任务卡下浮出 WASD 倒 T 键帽、按下会亮，手机圈住摇杆 / 小地图 / 表情键，10 s 没动加重并发提醒；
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
if (!VIEWPORTS.length) {
  console.error(`--only=${args.only} 没有匹配的视口（可选 desktop / phone-844x390 / phone-390x844）`)
  process.exit(2)
}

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
      const t = d.querySelector('.tz-toggle')
      const tr = t.getBoundingClientRect()
      return {
        chapters: d.querySelectorAll('.tz-ch').length,
        rows: d.querySelectorAll('.tz-ch li').length,
        perStep: d.querySelectorAll('[data-act]').length,
        toggle: t.textContent,
        r: [r.left, r.top, r.right, r.bottom],
        inside: tr.left >= r.left && tr.right <= r.right && tr.top >= r.top && tr.bottom <= r.bottom,
      }
    })
    const {width: W, height: H} = vp.contextOptions.viewport
    check(book.chapters >= 8 && book.rows >= 35, `任务册 ${book.chapters} 章 ${book.rows} 步`, log)
    check(book.perStep === 0, `强制顺序：任务册没有逐步跳过 / 导航键（${book.perStep}）`, log)
    check(book.toggle === '跳过教程', `只能整体跳过「${book.toggle}」`, log)
    check(
      book.r[0] >= 0 && book.r[1] >= 0 && book.r[2] <= W && book.r[3] <= H,
      `任务册在屏内 ${book.r.map(Math.round)}`,
      log,
    )
    check(book.inside, '「跳过教程」在任务册内', log)
    await page.evaluate(() => document.querySelector('.tz-x').click())

    // 开场短片（第一步「在十字街走走」就地放）：任务册关上、站稳后自动放
    const filmOn = await page
      .waitForFunction(() => document.querySelector('.nbf.is-on'), null, {timeout: 15000})
      .then(() => true)
      .catch(() => false)
    check(filmOn, '开场短片自动开始', log)
    if (filmOn) {
      const t0 = Date.now()
      const shotAt = async (sec, name) => {
        await page.waitForTimeout(Math.max(0, sec * 1000 - (Date.now() - t0)))
        await page.screenshot({path: path.join(outDir, `${vp.name}-film-${name}.png`)})
      }
      await shotAt(1.6, 'wide')
      const during = await page.evaluate(() => {
        const skip = document.querySelector('.nbf-skip').getBoundingClientRect()
        const card = document.querySelector('.tz-card')
        return {
          intro: document.body.dataset.intro,
          cap: document.querySelector('.nbf-cap b').textContent,
          skipH: skip.height,
          skipIn: skip.right <= innerWidth && skip.top >= 0,
          cardHidden: !card || card.hidden || getComputedStyle(card).visibility === 'hidden',
          fov: window.viewer?.camera?.fov ?? null,
        }
      })
      check(during.intro === 'newbie', '放映时 body[data-intro=newbie]', log)
      check(!!during.cap, `字幕「${during.cap}」`, log)
      check(during.cardHidden, '放映时任务卡让位', log)
      check(
        during.skipIn && (!vp.touch || during.skipH >= 42),
        `跳过键在屏内、可点 ${Math.round(during.skipH)} px`,
        log,
      )
      await shotAt(5.2, 'orbit')
      const sub = await page.evaluate(() => document.querySelector('.nbf-cap span').textContent)
      check(!!sub, `绕场字幕「${sub}」`, log)
      await shotAt(8.6, 'close')
      const ended = await page
        .waitForFunction(() => !document.querySelector('.nbf') && !document.body.dataset.intro, null, {timeout: 8000})
        .then(() => true)
        .catch(() => false)
      const after = await page.evaluate(() => window.__glolNewbie?.state())
      check(ended && after?.films.includes('walk'), `放完交还、记已看 ${after?.films.join(',')}`, log)
    }

    // 强制顺序：不是当前步的信号不算，当前步的才算、才发钱
    const money = () => page.evaluate(() => JSON.parse(localStorage.getItem('glol.save.v1') ?? '{}').money ?? null)
    const state = () => page.evaluate(() => window.__glolNewbie.state())
    const m0 = await money()
    const s0 = await state()
    check(s0.current === 'walk', `当前步 ${s0.current}`, log)
    await page.evaluate(() => {
      window.dispatchEvent(new CustomEvent('glol:emote', {detail: {id: 1}}))
      window.dispatchEvent(new CustomEvent('glol:flag-raise'))
      window.__glolNewbie.hit('photo')
    })
    await page.waitForTimeout(600)
    const s1 = await state()
    check(s1.done.length === 0 && (await money()) === m0, `跳步信号不算 ${s1.done.join(',') || '无'}`, log)
    // 操作指引：按端出两套
    const coach = () =>
      page.evaluate(() => {
        const rect = el => {
          if (!el || el.hidden) return null
          const r = el.getBoundingClientRect()
          return r.width && r.height ? [r.left, r.top, r.right, r.bottom] : null
        }
        const keys = document.querySelector('.tz-card .tz-keys')
        return {
          ...window.__glolNewbie.coach(),
          sub: document.querySelector('.tz-card .tz-sub')?.textContent ?? '',
          ring: rect(document.querySelector('.nbc-ring')),
          tipBox: rect(document.querySelector('.nbc-tip')),
          keysBox: keys && !keys.hidden && getComputedStyle(keys).display !== 'none' ? rect(keys) : null,
          kbd: [...(keys?.querySelectorAll('kbd') ?? [])].map(k => k.textContent),
          note: document.querySelector('.tz-note')?.textContent ?? '',
        }
      })
    const around = (ring, sel) =>
      page.evaluate(
        ([ring, sel]) => {
          const el = [...document.querySelectorAll(sel)].find(e => e.getBoundingClientRect().width)
          if (!ring || !el) return false
          const r = el.getBoundingClientRect()
          return ring[0] <= r.left && ring[1] <= r.top && ring[2] >= r.right && ring[3] >= r.bottom
        },
        [ring, sel],
      )
    const inView = box => !!box && box[0] >= 0 && box[1] >= 0 && box[2] <= W && box[3] <= H
    await page.waitForTimeout(400)
    const cw = await coach()
    if (vp.touch) {
      check(/摇杆/.test(cw.sub) && !/W|按住 Shift/.test(cw.sub), `走路·手机说法「${cw.sub}」`, log)
      check(!cw.keysBox, '手机不出键帽', log)
      check(await around(cw.ring, '.joystick'), `圈住摇杆 ${cw.ring?.map(Math.round)}`, log)
      check(inView(cw.tipBox) && !!cw.tip, `气泡「${cw.tip}」在屏内`, log)
    } else {
      check(/WASD/.test(cw.sub), `走路·电脑说法「${cw.sub}」`, log)
      check(inView(cw.keysBox) && ['W', 'A', 'S', 'D'].every(k => cw.kbd.includes(k)), `键帽 ${cw.kbd.join(' ')}`, log)
      check(!cw.ring, '电脑走路步不画圈', log)
      await page.keyboard.down('KeyW')
      await page.waitForTimeout(80)
      const lit = await page.evaluate(() =>
        [...document.querySelectorAll('.tz-keys kbd.is-down')].map(k => k.textContent).join(''),
      )
      await page.keyboard.up('KeyW')
      check(lit === 'W', `按住 W 键帽亮起「${lit}」`, log)
      await page.screenshot({path: path.join(outDir, `${vp.name}-coach-walk.png`)})
    }
    await page.evaluate(() => window.__glolNewbie.hit('walk'))
    await page.waitForTimeout(500)
    const cm = await coach()
    check(cm.step === 'map' && (await around(cm.ring, '.minimap')), `地图步圈住小地图 ${cm.ring?.map(Math.round)}`, log)
    if (!vp.touch) check(cm.kbd.includes('M'), `地图步键帽 ${cm.kbd.join(' ')}`, log)
    await page.evaluate(() => window.__glolNewbie.hit('map'))
    await page.waitForTimeout(500)
    const ce = await coach()
    if (vp.touch) {
      check(await around(ce.ring, '.emote-toggle'), `表情步圈住表情键 ${ce.ring?.map(Math.round)}`, log)
      check(/表情/.test(ce.sub) && !/按/.test(ce.sub), `表情·手机说法「${ce.sub}」`, log)
    } else {
      check(ce.kbd.includes('G') && /G/.test(ce.sub), `表情·电脑键帽 ${ce.kbd.join(' ')}「${ce.sub}」`, log)
    }
    await page.screenshot({path: path.join(outDir, `${vp.name}-coach-emote.png`)})
    // 卡住了：10 s 没动，圈 / 键帽加重，阿漓提醒一次
    await page.waitForTimeout(10600)
    const cn = await coach()
    check(cn.nudge && /别急/.test(cn.note), `久停提醒「${cn.note}」`, log)
    await page.evaluate(() => window.dispatchEvent(new CustomEvent('glol:emote', {detail: {id: 1}})))
    await page.waitForTimeout(1200)
    const s2 = await state()
    const m2 = await money()
    check(
      ['walk', 'map', 'emote'].every(id => s2.done.includes(id)) && s2.current === 'photo',
      `按顺序记完成 ${s2.done.join(',')} → ${s2.current}`,
      log,
    )
    if (m0 !== null && m2 !== null) check(m2 - m0 === s2.earned - s0.earned && m2 > m0, `奖励到账 ${m0} → ${m2}`, log)
    const note = await page.evaluate(() => {
      const n = document.querySelector('.tz-note')
      return n && !n.hidden ? n.textContent : null
    })
    check(!!note, `手机消息 ${note ?? ''}`, log)
    await page.evaluate(() => window.dispatchEvent(new CustomEvent('glol:emote', {detail: {id: 1}})))
    await page.waitForTimeout(600)
    check((await money()) === m2, '重复信号不重复发钱', log)
    await page.screenshot({path: path.join(outDir, `${vp.name}-card.png`)})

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
      const taps = [...c.querySelectorAll('.tz-open, .tz-nav')]
        .filter(b => !b.hidden)
        .map(b => b.getBoundingClientRect().height)
      return {r: [a.left, a.top, a.right, a.bottom], hits, tap: Math.min(...taps)}
    }, HUD)
    check(!!layout, '任务卡显示', log)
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

    // 下一步有地点（十字街地下街）：换步自动开导航
    await page.evaluate(() => window.__glolNewbie.hit('photo'))
    await page.waitForTimeout(1200)
    const nav = await page.evaluate(() => ({
      current: window.__glolNewbie.state().current,
      pressed: document.querySelector('.tz-card .tz-nav')?.getAttribute('aria-pressed'),
    }))
    check(nav.current === 'szj' && nav.pressed === 'true', `换到「${nav.current}」自动导航 ${nav.pressed}`, log)
    await page.screenshot({path: path.join(outDir, `${vp.name}-nav.png`)})

    // 地点短片：直接放「十字街地下街」，中途跳过，相机交还、HUD 回来
    const fov0 = await page.evaluate(() => window.viewer?.camera?.fov ?? null)
    const started = await page.evaluate(() => window.__glolNewbie.film('szj'))
    await page.waitForTimeout(1500)
    await page.screenshot({path: path.join(outDir, `${vp.name}-film-szj.png`)})
    if (vp.touch) await page.tap('.nbf-skip')
    else await page.keyboard.press('Escape')
    const skipped = await page
      .waitForFunction(() => !document.querySelector('.nbf') && !document.body.dataset.intro, null, {timeout: 3000})
      .then(() => true)
      .catch(() => false)
    const back = await page.evaluate(() => ({
      fov: window.viewer?.camera?.fov ?? null,
      card: (() => {
        const c = document.querySelector('.tz-card')
        return !!c && !c.hidden && getComputedStyle(c).visibility !== 'hidden'
      })(),
    }))
    check(started && skipped, `地点短片${vp.touch ? '点' : '按 Esc '}跳过后收场`, log)
    check(fov0 === null || back.fov === fov0, `相机 fov 复原 ${back.fov}`, log)
    check(back.card, '收场后任务卡回来', log)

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
