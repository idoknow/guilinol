// 首页联机主推 + 单人极弱化注脚保留验收（IDOK-392 / IDOK-468 / IDOK-1129）：
// 只跑主界面，不进 3D 城，验证桌面 / 手机竖屏 / 小屏 / 手机横屏的视觉层级、默认焦点、偏好持久化、手机「更多」收起、单人入口弱化与无溢出。
import assert from 'node:assert/strict'
import {mkdir} from 'node:fs/promises'
import {preview} from 'vite'
import {chromium} from 'playwright'
import {browserOptions} from './qa-browser.mjs'

const captureDir = process.env.HOME_CAPTURE_DIR || ''
const server = await preview({root:'web', configFile:'web/vite.config.ts', preview:{host:'127.0.0.1', port:0}})
const origin = `http://127.0.0.1:${server.httpServer.address().port}`
let browser
try {
  browser = await chromium.launch(browserOptions(true))
  const context = await browser.newContext({viewport:{width:1280, height:720}})
  const page = await context.newPage()
  const errors = []
  page.on('pageerror', error => errors.push(error.message))

  await page.route('**/api/t', route => route.fulfill({status:204}))
  await page.route('**/favicon.ico', route => route.fulfill({status:204}))
  await page.route('**/api/live', route => route.fulfill({json:{online:24, mp:12}}))
  await page.route('**/api/me', route => route.fulfill({status:401, json:{error:{code:'unauthorized'}}}))

  // 1) 首次访问：默认聚焦联机模式；按 Enter 会把 glol.mp 设为 1 并触发登录校验
  await page.goto(origin, {waitUntil:'domcontentloaded', timeout:90000})
  await page.waitForSelector('.home.show', {timeout:30000})
  await page.waitForFunction(() => document.activeElement?.getAttribute('data-umami-event') === 'home-mp', null, {timeout:5000})
  assert.equal(await page.evaluate(() => localStorage.getItem('glol.mp')), null, 'fresh visit must not pre-write glol.mp')

  // 点一次单人模式（底部版本署名末尾的极弱注脚）→ 触发登录框；
  // IDOK-1129：即使历史存过 glol.mp='0' + glol.playMode='solo'，重载后首次进入焦点仍回到联机模式，绝不自动聚焦单人注脚。
  await page.click('[data-umami-event=home-solo]')
  await page.waitForSelector('dialog.account[open]', {timeout:15000})
  await page.keyboard.press('Escape')
  await page.evaluate(() => { localStorage.setItem('glol.mp', '0'); localStorage.setItem('glol.playMode', 'solo') })
  await page.reload({waitUntil:'domcontentloaded'})
  await page.waitForSelector('.home.show', {timeout:30000})
  await page.waitForFunction(() => document.activeElement?.getAttribute('data-umami-event') === 'home-mp', null, {timeout:5000})

  // 点一次联机模式 → 触发登录框；存 glol.mp='1' 重载仍聚焦联机
  await page.click('[data-umami-event=home-mp]')
  await page.waitForSelector('dialog.account[open]', {timeout:15000})
  await page.keyboard.press('Escape')
  await page.evaluate(() => { localStorage.setItem('glol.mp', '1'); localStorage.setItem('glol.playMode', 'solo') })
  await page.reload({waitUntil:'domcontentloaded'})
  await page.waitForSelector('.home.show', {timeout:30000})
  await page.waitForFunction(() => document.activeElement?.getAttribute('data-umami-event') === 'home-mp', null, {timeout:5000})

  // 点一次游览模式 → 触发登录框；存 glol.playMode='tour' 重载聚焦游览
  await page.click('[data-umami-event=home-tour]')
  await page.waitForSelector('dialog.account[open]', {timeout:15000})
  await page.keyboard.press('Escape')
  await page.evaluate(() => { localStorage.removeItem('glol.mp'); localStorage.setItem('glol.playMode', 'tour') })
  await page.reload({waitUntil:'domcontentloaded'})
  await page.waitForSelector('.home.show', {timeout:30000})
  await page.waitForFunction(() => document.activeElement?.getAttribute('data-umami-event') === 'home-tour', null, {timeout:5000})

  // 2) 注入钱包、印章、续游记录与实时在线人数，验收四档视口视觉层级与边界
  await page.evaluate(() => {
    localStorage.clear()
    localStorage.setItem('glol.save.v1', JSON.stringify({money: 1280}))
    localStorage.setItem('glol.stamps', JSON.stringify(['elephant', 'pagodas', 'duxiu']))
    localStorage.setItem('glol.lastView', JSON.stringify({x: -588, y: 120, z: -212, yaw: 0, pitch: -0.3, at: Date.now() - 18 * 60000}))
  })
  await page.reload({waitUntil:'domcontentloaded'})
  await page.waitForSelector('.home.show', {timeout:30000})
  await page.waitForFunction(() => {
    const img = document.querySelector('.home-bg img.on')
    return !!img && img.complete && img.naturalWidth > 0
  }, null, {timeout:15000})
  // live.ts 默认 4s 后拉一次 /api/live；等它把 12 人在线渲染出来
  await page.waitForFunction(() => {
    const el = document.querySelector('.home-mp-live')
    return !!el && !el.hidden && el.textContent.trim() === '12'
  }, null, {timeout:12000})

  if (captureDir) await mkdir(captureDir, {recursive:true})

  const viewports = [
    ['desktop', {width:1280, height:720}],
    ['phone', {width:390, height:844}],
    ['small', {width:360, height:640}],
    ['landscape', {width:844, height:390}],
    ['desktop-lg', {width:1440, height:900}],
    ['landscape-lg', {width:873, height:403}],
  ]

  for (const [name, viewport] of viewports) {
    await page.setViewportSize(viewport)
    await page.mouse.move(viewport.width - 2, viewport.height / 2) // 不悬停在任何一行上，按钮取静止色
    await page.waitForTimeout(400) // 等进场错落动画（≤320 ms + 140 ms 延迟）走完
    const metrics = await page.evaluate(() => {
      const rect = sel => {
        const el = document.querySelector(sel)
        if (!el) return null
        const r = el.getBoundingClientRect()
        const st = getComputedStyle(el)
        return {x:r.x, y:r.y, right:r.right, bottom:r.bottom, w:r.width, h:r.height, display:st.display, opacity:Number(st.opacity), fontSize:parseFloat(st.fontSize), bg:st.backgroundColor}
      }
      return {
        mp: rect('.home-mode--mp'),
        mpGo: rect('.home-go--mp'),
        mpDesc: rect('.home-mode--mp .home-mode-text > span'),
        mpTitle: rect('.home-mode--mp .home-mode-text b'),
        mpBadge: rect('.home-mp-badge'),
        tourGo: rect('.home-go--tour'),
        descs: [...document.querySelectorAll('.home-mode-text > span')].map(el => el.textContent.trim()),
        mpLive: rect('.home-mp-live'),
        wallet: document.querySelector('.home-mode--mp .home-wallet')?.textContent?.trim() ?? '',
        tour: rect('.home-mode--tour'),
        solo: rect('.home-mode--solo'),
        soloWrap: rect('.home-solo-wrap'),
        soloGo: rect('.home-go--solo'),
        soloInModes: !!document.querySelector('.home-modes [data-umami-event=home-solo]'),
        soloInFoot: !!document.querySelector('.home-foot [data-umami-event=home-solo]'),
        modeRowCount: document.querySelectorAll('.home-modes .home-row').length,
        seal: rect('.home-seal'),
        douyin: rect('.home-douyin'),
        links: rect('.home-links'),
        foot: rect('.home-foot'),
        overflowX: document.querySelector('.home').scrollWidth - innerWidth,
        scrollHeight: document.querySelector('.home').scrollHeight,
        innerHeight,
        innerWidth,
      }
    })

    const phone = viewport.width <= 760 || (viewport.height <= 520 && viewport.width > viewport.height)
    assert.ok(metrics.mp && metrics.tour && metrics.solo, `${name}: all mode buttons exist in DOM`)
    assert.equal(metrics.modeRowCount, 2, `${name}: main mode directory has only mp and tour`)
    assert.equal(metrics.soloInModes, false, `${name}: solo is removed from main mode directory`)
    assert.equal(metrics.soloInFoot, true, `${name}: solo is tucked inside footer credit`)
    assert.ok(metrics.mp.y < metrics.tour.y, `${name}: vertical order must be mp -> tour`)
    // S1 目录式封面：两行同构，主次只靠位置和唯一的朱砂按钮（不再有「推荐」徽章、不再放大联机卡）
    assert.equal(metrics.mpGo.bg, 'rgb(169, 80, 60)', `${name}: mp CTA is the one vermilion action (${metrics.mpGo.bg})`)
    assert.notEqual(metrics.soloGo.bg, metrics.mpGo.bg, `${name}: solo CTA is not vermilion`)
    assert.notEqual(metrics.tourGo.bg, metrics.mpGo.bg, `${name}: tour CTA is not vermilion`)
    assert.notEqual(metrics.mpDesc.display, 'none', `${name}: mp description stays visible`)
    assert.ok(metrics.mpDesc.h > 10, `${name}: mp description has visible height`)
    assert.equal(metrics.mpBadge, null, `${name}: no 推荐 badge`)
    for (const desc of metrics.descs) assert.ok([...desc].length <= 14, `${name}: mode description ≤14 chars (${desc})`)
    assert.ok(metrics.mpLive && metrics.mpLive.w > 20, `${name}: mp live count visible`)
    assert.equal(metrics.wallet, '钱包 ¥1,280', `${name}: street wallet shown on mp hero card`)
    if (!phone) {
      assert.ok(metrics.tour.y < metrics.solo.y, `${name}: desktop solo sits below tour in footer`)
      assert.ok(metrics.solo.fontSize <= 13, `${name}: desktop solo uses footnote font size (${metrics.solo.fontSize})`)
      assert.ok(metrics.soloWrap.opacity <= 0.5, `${name}: desktop solo footnote stays low-contrast (${metrics.soloWrap.opacity})`)
      assert.ok(metrics.solo.h < metrics.tour.h * 0.5, `${name}: desktop solo height is much smaller than a mode row`)
      assert.ok(metrics.solo.right <= viewport.width + 1, `${name}: solo fits viewport width`)
    } else {
      assert.equal(metrics.solo.h, 0, `${name}: phone hides solo behind 更多 by default`)
    }
    assert.ok(metrics.overflowX <= 1, `${name}: no horizontal overflow (${metrics.overflowX}px)`)
    assert.ok(metrics.mp.right <= viewport.width + 1, `${name}: cards fit viewport width`)
    if (metrics.seal && metrics.seal.display !== 'none') {
      assert.ok(metrics.seal.y >= 0, `${name}: logo emblem must not clip above top edge (y=${metrics.seal.y.toFixed(1)})`)
      if (metrics.douyin && metrics.douyin.display !== 'none') {
        const overlap = metrics.seal.x < metrics.douyin.right && metrics.seal.right > metrics.douyin.x &&
          metrics.seal.y < metrics.douyin.bottom && metrics.seal.bottom > metrics.douyin.y
        assert.equal(overlap, false, `${name}: logo emblem must not overlap douyin pill`)
      }
    }
    if (name !== 'small') {
      assert.ok(metrics.foot.bottom <= viewport.height + 2, `${name}: footer fits within viewport (${metrics.foot.bottom.toFixed(1)} <= ${viewport.height})`)
    }

    if (captureDir) {
      await page.screenshot({path:`${captureDir}/${name}.png`})
    }

    // 手机收起（IDOK-468 / IDOK-1129）：竖屏 / 横屏手机默认只留联机与游览；单人注脚随底部署名收进「更多」。
    const fold = () => page.evaluate(() => {
      const shown = sel => { const el = document.querySelector(sel); return !!el && getComputedStyle(el).display !== 'none' && el.getBoundingClientRect().height > 0 }
      const more = document.querySelector('.home-more')
      return {more:shown('.home-more'), expanded:more.getAttribute('aria-expanded'), label:more.textContent.trim(),
        tourDesc:shown('.home-mode--tour .home-mode-text > span'), solo:shown('[data-umami-event=home-solo]'),
        links:shown('.home-links'), qq:shown('.home-links [data-act=qq]'), foot:shown('.home-foot'),
        footBottom:document.querySelector('.home-foot').getBoundingClientRect().bottom}
    })
    const folded = await fold()
    if (!phone) {
      assert.equal(folded.more, false, `${name}: no 更多 toggle on desktop`)
      assert.ok(folded.tourDesc && folded.solo && folded.qq && folded.foot, `${name}: desktop shows descriptions, links, credit and quiet solo footnote`)
    } else {
      assert.ok(folded.more && folded.expanded === 'false' && folded.label === '更多', `${name}: 更多 toggle starts folded (${JSON.stringify(folded)})`)
      assert.ok(!folded.tourDesc && !folded.solo && !folded.links && !folded.foot, `${name}: secondary text and solo footnote folded on phones (${JSON.stringify(folded)})`)
      await page.click('.home-more')
      const open = await fold()
      assert.ok(open.expanded === 'true' && open.label === '收起', `${name}: 更多 opens and relabels to 收起`)
      assert.ok(open.tourDesc && open.solo && open.qq && open.foot, `${name}: 更多 reveals descriptions, links, credit and solo footnote (${JSON.stringify(open)})`)
      if (name !== 'small') assert.ok(open.footBottom <= viewport.height + 2, `${name}: expanded footer fits (${open.footBottom.toFixed(1)} <= ${viewport.height})`)
      if (captureDir) { await page.waitForTimeout(400); await page.screenshot({path:`${captureDir}/${name}-more.png`}) } // 等链接进场动画走完
      await page.click('.home-more')
      assert.equal((await fold()).expanded, 'false', `${name}: 收起 folds back`)

      // IDOK-1129：手机端已在单人模式里打开暂停菜单（.home.resume + .home-solo-link.is-current）且「更多」折叠时，
      // 底栏与「继续单人」必须完整落在首屏视口内，不能被 .home-main{min-height:100dvh} 顶出底边。
      const soloResume = await page.evaluate(() => {
        const home = document.querySelector('.home')
        const solo = document.querySelector('.home-solo-link')
        const soloGo = document.querySelector('.home-go--solo')
        const foot = document.querySelector('.home-foot')
        const prevText = soloGo.textContent
        home.classList.add('resume')
        solo.classList.add('is-current')
        soloGo.textContent = '继续单人'
        const sr = solo.getBoundingClientRect()
        const fr = foot.getBoundingClientRect()
        const out = {
          footDisplay: getComputedStyle(foot).display,
          soloHeight: sr.height,
          soloBottom: sr.bottom,
          footBottom: fr.bottom,
          innerHeight,
        }
        home.classList.remove('resume')
        solo.classList.remove('is-current')
        soloGo.textContent = prevText
        return out
      })
      assert.equal(soloResume.footDisplay, 'flex', `${name}: solo resume menu reveals footer on phone`)
      assert.ok(soloResume.soloHeight > 10, `${name}: solo resume link has visible height`)
      assert.ok(soloResume.soloBottom <= viewport.height + 2,
        `${name}: solo resume link must stay within viewport (${soloResume.soloBottom.toFixed(1)} <= ${viewport.height})`)
      assert.ok(soloResume.footBottom <= viewport.height + 2,
        `${name}: solo resume footer must stay within viewport (${soloResume.footBottom.toFixed(1)} <= ${viewport.height})`)
    }
  }

  // 额外用触屏粗指针上下文验证手机端单人暂停态（覆盖 @media (pointer:coarse) 的点击区扩张规则）
  const touchCtx = await browser.newContext({viewport:{width:390, height:844}, hasTouch:true, isMobile:true})
  const touchPage = await touchCtx.newPage()
  await touchPage.route('**/api/t', route => route.fulfill({status:204}))
  await touchPage.route('**/favicon.ico', route => route.fulfill({status:204}))
  await touchPage.route('**/api/live', route => route.fulfill({json:{online:24, mp:12}}))
  await touchPage.route('**/api/me', route => route.fulfill({status:401, json:{error:{code:'unauthorized'}}}))
  await touchPage.goto(origin, {waitUntil:'domcontentloaded', timeout:90000})
  await touchPage.waitForSelector('.home.show', {timeout:30000})
  for (const [name, viewport] of [['touch-phone', {width:390, height:844}], ['touch-small', {width:360, height:640}], ['touch-landscape', {width:844, height:390}]]) {
    await touchPage.setViewportSize(viewport)
    const soloResume = await touchPage.evaluate(() => {
      const home = document.querySelector('.home')
      const solo = document.querySelector('.home-solo-link')
      const soloGo = document.querySelector('.home-go--solo')
      const foot = document.querySelector('.home-foot')
      const prevText = soloGo.textContent
      home.classList.add('resume')
      solo.classList.add('is-current')
      soloGo.textContent = '继续单人'
      const sr = solo.getBoundingClientRect()
      const fr = foot.getBoundingClientRect()
      const out = {soloBottom: sr.bottom, footBottom: fr.bottom, soloHeight: sr.height}
      home.classList.remove('resume')
      solo.classList.remove('is-current')
      soloGo.textContent = prevText
      return out
    })
    assert.ok(soloResume.soloHeight > 10, `${name}: solo resume link visible`)
    assert.ok(soloResume.soloBottom <= viewport.height + 2,
      `${name}: touch solo resume link fits viewport (${soloResume.soloBottom.toFixed(1)} <= ${viewport.height})`)
    assert.ok(soloResume.footBottom <= viewport.height + 2,
      `${name}: touch solo resume footer fits viewport (${soloResume.footBottom.toFixed(1)} <= ${viewport.height})`)
  }
  await touchCtx.close()

  assert.deepEqual(errors, [], 'home page must not throw errors')
  console.log('Home multiplayer-first hierarchy, solo demotion, focus defaults, phone fold and responsive layout passed')
} finally {
  await browser?.close()
  await server.close()
}
