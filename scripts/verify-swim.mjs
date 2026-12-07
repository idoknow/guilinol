/**
 * IDOK-951 游泳系统无头浏览器端到端验收 + 实拍截图脚本。
 *
 * 用法（需在已含私有覆盖层与 dist 的树或 QA 树里运行）：
 *   QA_NATIVE_GPU=1 node scripts/verify-swim.mjs
 *   CHROMIUM=/usr/bin/chromium node scripts/verify-swim.mjs
 *
 * 产物：最多 3 张 <=1024px 实拍图（captures/swim/swim-surface.png、swim-diving.png、swim-shore.png）。
 */
import assert from 'node:assert/strict'
import {existsSync} from 'node:fs'
import {mkdir} from 'node:fs/promises'
import {resolve} from 'node:path'
import {chromium} from 'playwright'
import {preview} from 'vite'
import {browserOptions} from './qa-browser.mjs'
import {telemetryPreview} from './telemetry-preview.mjs'

const t0 = Date.now()
const log = (...args) => console.log(`[swim-qa +${((Date.now() - t0) / 1000).toFixed(1)}s]`, ...args)

const outDir = process.env.SWIM_CAPTURE_DIR ?? 'captures/swim'
await mkdir(outDir, {recursive: true})

const distDir = resolve(process.env.SWIM_DIST ?? 'dist')
const server = existsSync(resolve(distDir, 'index.html'))
  ? await preview({
      configFile: false,
      plugins: [telemetryPreview],
      build: {outDir: distDir},
      preview: {host: '127.0.0.1', port: 0},
    })
  : await preview({
      plugins: [telemetryPreview],
      root: 'web',
      configFile: 'web/vite.config.ts',
      preview: {host: '127.0.0.1', port: 0},
    })
const baseUrl = `http://127.0.0.1:${server.httpServer.address().port}`
log('preview server ready:', baseUrl)

async function waitUntil(page, label, fn, timeoutMs = 240000) {
  const deadline = Date.now() + timeoutMs
  let lastBeat = 0
  for (;;) {
    let ok = false
    try {
      ok = Boolean(await page.evaluate(fn))
    } catch {
      ok = false
    }
    if (ok) return true
    const now = Date.now()
    if (now >= deadline) {
      const diag = await page
        .evaluate(() => ({
          active: Boolean(window.viewer?.walk?.active),
          loading: window.__loading?.level ?? null,
          loaded: window.viewer?.stream?.loaded?.size ?? 0,
        }))
        .catch(() => null)
      throw Error(`${label} timeout (${timeoutMs}ms): ${JSON.stringify(diag)}`)
    }
    if (now - lastBeat >= 15000) {
      lastBeat = now
      const diag = await page
        .evaluate(() => ({
          active: Boolean(window.viewer?.walk?.active),
          loading: window.__loading?.level ?? null,
          loaded: window.viewer?.stream?.loaded?.size ?? 0,
        }))
        .catch(() => null)
      log(`waiting ${label}:`, JSON.stringify(diag))
    }
    await page.waitForTimeout(300)
  }
}

const walkUrl = `${baseUrl}/?verify&mode=walk&gfx=mid&flow=0&time=10.5&spawn=elephant&radius=192`
let browser = await chromium.launch({
  ...browserOptions(),
  args: [...browserOptions().args, '--disable-dev-shm-usage'],
})
log('browser launched')

const errors = []
try {
  const page = await browser.newPage({viewport: {width: 1024, height: 576}})
  page.on('pageerror', err => {
    console.error('[desktop pageerror]', err.message)
    errors.push(`desktop pageerror: ${err.message}`)
  })
  page.on('console', msg => {
    if (msg.type() === 'error') {
      console.error('[desktop console]', msg.text())
      errors.push(`desktop console: ${msg.text()}`)
    } else if (msg.type() === 'warning' && msg.text().includes('walk:enter-failed')) {
      log('[desktop warn]', msg.text())
    }
  })
  await page.route('**/favicon.ico', r => r.fulfill({status: 204}))
  await page.route('**/api/t', r => r.fulfill({status: 204}))
  await page.route('**/api/live', r => r.fulfill({status: 200, contentType: 'application/json', body: '{"online":1}'}))
  await page.route('**/stats.rcpd.cc/**', r => r.fulfill({status: 204, body: ''}))

  await page.goto(walkUrl, {waitUntil: 'domcontentloaded', timeout: 180000})
  log('page domcontentloaded')
  await waitUntil(
    page,
    'desktop walk-ready',
    () => window.viewer?.walk?.active && ![1, 2].includes(window.__loading?.level),
    240000,
  )
  await page.evaluate(() => {
    window.viewer.setRenderRange?.(1)
  })
  log('walk active & ready')

  // 1) 从象鼻山漓江岸边涉水入水、蛙泳与自由泳冲刺（出生即位于 (-740, 868) 旁干岸）
  const entryCheck = await page.evaluate(async () => {
    const v = window.viewer
    const w = v.walk
    const safeEnter = async (x, z, reason) => {
      for (let attempt = 0; attempt < 2; attempt++) {
        w.leave()
        v.stream.prioritize(x, z, 60000)
        const ac = new AbortController()
        if (await w.enter(x, z, 0, reason, false, ac.signal)) return true
      }
      return false
    }
    const spawn0 = w.probe()
    const shoreCandidates = [
      {useCurrent: true, waterTarget: [-740, 868], name: 'elephant_spawn_lijiang'},
      {bank: [-740, 868], dir: null, waterTarget: [-740, 868], name: 'xiangshan_shore_walkquick'},
      {bank: [-606, 612], dir: [1, 0], name: 'xiangshan_lijiang'},
      {bank: [-842, 542], dir: [-0.24, 0.97], name: 'shanhu'},
    ]
    let chosen = null
    let chosenDir = null
    let chosenBank = [spawn0.x, spawn0.z]
    let enteredSurface = false
    let sawWading = false
    let breastSpeed = 0
    let freestyleSpeed = 0
    let maxDepth = 0
    let flowSpeed = 0
    let fxDuringSwim = null
    const attempts = []

    for (const cand of shoreCandidates) {
      if (!cand.useCurrent) {
        if (!(await safeEnter(cand.bank[0], cand.bank[1], 'swim-entry'))) {
          attempts.push({name: cand.name, enterFailed: true})
          continue
        }
      }
      await v.freeze()
      const spawn = w.probe()
      let dx = cand.dir ? cand.dir[0] : cand.waterTarget[0] - spawn.x
      let dz = cand.dir ? cand.dir[1] : cand.waterTarget[1] - spawn.z
      const len = Math.hypot(dx, dz) || 1
      dx /= len
      dz /= len
      w.drive(dx, dz, false)
      let localMaxDepth = 0
      let localPhase = 'dry'
      for (let i = 0; i < 720; i++) {
        w.tick(1 / 60)
        const p = w.probe()
        const s = p.swim
        if (!s) continue
        localPhase = s.phase
        if (s.phase === 'wading') sawWading = true
        if (s.depth > localMaxDepth) localMaxDepth = s.depth
        if (s.depth > maxDepth) maxDepth = s.depth
        if (s.phase === 'surface') {
          enteredSurface = true
          chosen = cand
          chosenDir = [dx, dz]
          chosenBank = [spawn.x, spawn.z]
          if (s.depth >= 1.45) break
        }
      }
      attempts.push({name: cand.name, localPhase, localMaxDepth, spawn: [spawn.x, spawn.z], pos: [w.probe().x, w.probe().z]})
      if (enteredSurface) break
    }
    if (!enteredSurface || !chosen || !chosenDir) {
      return {ok: false, attempts, probe: w.probe()}
    }

    // 蛙泳 1.5s
    w.drive(chosenDir[0], chosenDir[1], false)
    for (let i = 0; i < 90; i++) w.tick(1 / 60)
    const breastProbe = w.probe()
    breastSpeed = breastProbe.swim.swimSpeed
    flowSpeed = breastProbe.swim.flowSpeed

    // 自由泳冲刺：步进到左臂过水高肘移臂清晰可见的相位（uL ≈ 1.48π），展示水平流线躯干、抬头换气、高肘划水与柔和 V 形尾沫
    w.drive(chosenDir[0], chosenDir[1], true)
    for (let i = 0; i < 84; i++) w.tick(1 / 60)
    for (let i = 0; i < 60; i++) {
      const ph = ((w.probe().swim?.strokePhase ?? 0) % (Math.PI * 2) + Math.PI * 2) % (Math.PI * 2)
      if (ph >= Math.PI * 1.38 && ph <= Math.PI * 1.62) break
      w.tick(1 / 60)
    }
    const freeProbe = w.probe()
    freestyleSpeed = freeProbe.swim.swimSpeed
    fxDuringSwim = w.swim.getFxCounts()

    // 摆好前左 3/4 实拍机位（正对抬头换气面与高肘移臂的左臂侧，同时带出后方柔和 V 形尾沫与羽化水雾）
    const yaw = Math.atan2(chosenDir[0], chosenDir[1]) + 0.88
    w.face(yaw, 0.24)
    w.tick(1 / 60)
    v.resume()
    await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))
    const o2El = document.querySelector('.swim-o2')
    const keysCtx = document.querySelector('.keys-card .keys-ctx')?.textContent?.trim() ?? ''
    const measurePairOverlaps = () => {
      const sels = ['.swim-o2', '.cb-hp', '.hotbar', '.keys-card', '.hud-stats', '.vehicle-action']
      const boxes = sels.map(sel => {
        const el = document.querySelector(sel)
        if (!el) return null
        const st = getComputedStyle(el)
        if (el.hasAttribute('hidden') || st.display === 'none' || st.visibility === 'hidden') return null
        const r = el.getBoundingClientRect()
        if (r.width < 2 || r.height < 2) return null
        return {sel, left: +r.left.toFixed(1), top: +r.top.toFixed(1), right: +r.right.toFixed(1), bottom: +r.bottom.toFixed(1)}
      }).filter(Boolean)
      const overlaps = []
      for (let i = 0; i < boxes.length; i++) {
        for (let j = i + 1; j < boxes.length; j++) {
          const a = boxes[i], b = boxes[j]
          const ox = Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left))
          const oy = Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top))
          if (ox * oy > 2) overlaps.push({a: a.sel, b: b.sel, ox: +ox.toFixed(1), oy: +oy.toFixed(1)})
        }
      }
      return {boxes, overlaps}
    }
    const desktopHud = measurePairOverlaps()
    return {
      ok: true,
      shore: chosen.name,
      bank: chosenBank,
      dir: chosenDir,
      sawWading,
      breastStroke: breastProbe.swim.stroke,
      breastSpeed,
      freestyleStroke: freeProbe.swim.stroke,
      freestyleSpeed,
      maxDepth: freeProbe.swim.depth,
      flowSpeed,
      figPitch: freeProbe.figPitch,
      heliAvailableInSwim: Boolean(w.heli?.available?.()),
      fxDuringSwim,
      o2Visible: Boolean(o2El && !o2El.hidden),
      o2Label: o2El?.querySelector('.swim-o2-label')?.textContent?.trim(),
      keysCtx,
      desktopOverlaps: desktopHud.overlaps,
      bodySwimAttr: document.body.dataset.swim,
    }
  })
  log('1) surface swim check:', JSON.stringify(entryCheck))
  assert.equal(entryCheck.ok, true, `failed to enter water: ${JSON.stringify(entryCheck)}`)
  assert.equal(entryCheck.breastStroke, 'breaststroke')
  assert.equal(entryCheck.freestyleStroke, 'freestyle')
  assert.ok(entryCheck.freestyleSpeed > entryCheck.breastSpeed + 0.4, 'freestyle faster than breaststroke')
  assert.ok(Math.abs(entryCheck.figPitch) <= 1.22, `head-up surface pitch readable: figPitch=${entryCheck.figPitch}`)
  assert.equal(entryCheck.heliAvailableInSwim, false, 'helicopter must be unavailable while swimming')
  assert.equal(entryCheck.o2Visible, true, 'oxygen meter visible on water surface')
  assert.equal(entryCheck.o2Label, '氧', 'oxygen meter uses 山水印 single-character seal')
  assert.equal(entryCheck.keysCtx, '游泳', 'keys-card switches to 游泳 context while swimming')
  assert.deepEqual(entryCheck.desktopOverlaps, [], `desktop HUD overlaps on surface: ${JSON.stringify(entryCheck.desktopOverlaps)}`)
  assert.equal(entryCheck.bodySwimAttr, 'surface')

  const surfaceShot = `${outDir}/swim-surface.png`
  await page.screenshot({path: surfaceShot, timeout: 180000})
  log('Captured:', surfaceShot)

  // 3) 下潜、氧气消耗、水下滤罩、气泡与氧气耗尽自动上浮检验
  const diveCheck = await page.evaluate(async dir => {
    const v = window.viewer
    const w = v.walk
    await v.freeze()
    // 确保进入 >= 1.5m 水深区域再下潜
    w.drive(dir[0], dir[1], false)
    for (let i = 0; i < 180; i++) {
      if ((w.probe().swim?.depth ?? 0) >= 1.55) break
      w.tick(1 / 60)
    }
    w.swim.setControl({dive: true, ascend: false, sprint: false})
    w.drive(dir[0], dir[1], false)
    let enteredDive = false
    let maxSubmersion = 0
    let minOxygen = Infinity
    let sawBubbles = false
    for (let i = 0; i < 120; i++) {
      w.tick(1 / 60)
      const s = w.probe().swim
      if (s.phase === 'diving') enteredDive = true
      if (s.submersion > maxSubmersion) maxSubmersion = s.submersion
      if (s.oxygen < minOxygen) minOxygen = s.oxygen
      if (w.swim.getFxCounts().bubbles > 0) sawBubbles = true
    }

    // 松开下潜键水平滑行 0.45s，让潜泳交替打腿与张臂划水拉平离底，再用近距 3/4 侧仰角镜头展示人物 + Fresnel 珠光气泡 + 头顶水面透光
    w.swim.setControl({dive: false, ascend: false, sprint: false})
    for (let i = 0; i < 28; i++) w.tick(1 / 60)
    w.swim.setOxygen(5.2, false)
    const diveYaw = Math.atan2(-dir[0], -dir[1]) + 0.92
    w.face(diveYaw, -0.10)
    w.tick(1 / 60)
    v.resume()
    await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))
    const uwEl = document.querySelector('.swim-underwater')
    const o2El = document.querySelector('.swim-o2')
    const pDive = w.probe()
    return {
      enteredDive,
      phase: pDive.swim.phase,
      stroke: pDive.swim.stroke,
      depth: pDive.swim.depth,
      maxSubmersion,
      minOxygen,
      sawBubbles,
      activeBubbles: w.swim.getFxCounts().bubbles,
      camDist: +pDive.camDist.toFixed(2),
      figureVisible: Boolean(w.figure?.visible ?? true),
      o2Tone: o2El?.getAttribute('data-oxygen-tone'),
      o2Text: o2El?.querySelector('.swim-o2-text')?.textContent,
      veilHidden: uwEl?.hidden,
    }
  }, entryCheck.dir)
  log('3) diving check:', JSON.stringify(diveCheck))
  assert.equal(diveCheck.enteredDive, true, `should enter diving: ${JSON.stringify(diveCheck)}`)
  assert.ok(diveCheck.minOxygen < 23.2, `oxygen should drain underwater: ${diveCheck.minOxygen}`)
  assert.equal(diveCheck.sawBubbles, true, 'underwater bubbles should spawn')
  assert.ok(diveCheck.camDist >= 2.0, `diving camera clear of avatar: camDist=${diveCheck.camDist}`)
  assert.equal(diveCheck.figureVisible, true, 'diving swimmer mesh visible in underwater shot')

  const divingShot = `${outDir}/swim-diving.png`
  await page.screenshot({path: divingShot, timeout: 180000})
  log('Captured:', divingShot)

  // 3b) 潜泳直撞岸边严禁横穿瞬移上岸检验
  const diveBarrierCheck = await page.evaluate(async dir => {
    const v = window.viewer
    const w = v.walk
    await v.freeze()
    const startWaterY = w.probe().swim?.waterY ?? 148
    w.swim.setOxygen(20, false)
    w.swim.setControl({dive: true, ascend: false, sprint: false})
    w.drive(-dir[0], -dir[1], false)
    let escapedToDryWhileDiving = false
    let maxFootWhileDiving = -Infinity
    for (let i = 0; i < 240; i++) {
      w.tick(1 / 60)
      const p = w.probe()
      if (p.foot > maxFootWhileDiving) maxFootWhileDiving = p.foot
      if (p.swim?.phase === 'dry') {
        escapedToDryWhileDiving = true
        break
      }
      if (p.swim?.phase !== 'diving') break
    }
    // 退回深水区继续测缺氧自动上浮
    w.drive(dir[0], dir[1], false)
    for (let i = 0; i < 120; i++) {
      w.tick(1 / 60)
      if ((w.probe().swim?.depth ?? 0) >= 1.55 && w.probe().swim?.phase === 'diving') break
    }
    w.drive(0, 0, false)
    return {
      escapedToDryWhileDiving,
      maxFootWhileDiving: +maxFootWhileDiving.toFixed(2),
      startWaterY: +startWaterY.toFixed(2),
      endPhase: w.probe().swim?.phase,
    }
  }, entryCheck.dir)
  log('3b) diving dry-bank barrier check:', JSON.stringify(diveBarrierCheck))
  assert.equal(diveBarrierCheck.escapedToDryWhileDiving, false, 'diving must never clip through shoreline to dry land')
  assert.ok(
    diveBarrierCheck.maxFootWhileDiving <= diveBarrierCheck.startWaterY + 0.55,
    `diving must never teleport upward onto bank: foot=${diveBarrierCheck.maxFootWhileDiving}, waterY=${diveBarrierCheck.startWaterY}`,
  )

  // 4) 氧气耗尽强制自动上浮 + 回岸上岸边界检验 + 窄宽 HUD（wading / chat / roster / street）避让检验
  const surfaceAndShoreCheck = await page.evaluate(async dir => {
    const v = window.viewer
    const w = v.walk
    await v.freeze()
    w.swim.setOxygen(0.25, false)
    w.swim.setControl({dive: true, ascend: false, sprint: false})
    let emergencyTriggered = false
    let resurfaced = false
    for (let i = 0; i < 360; i++) {
      w.tick(1 / 60)
      const s = w.probe().swim
      if (s.emergencySurfacing) emergencyTriggered = true
      if (emergencyTriggered && s.phase === 'surface') {
        resurfaced = true
        break
      }
    }
    w.swim.setControl(null)
    for (let i = 0; i < 90; i++) w.tick(1 / 60)
    const recoveredO2 = w.probe().swim.oxygen

    // 反向游回岸边（并监控任意帧高度跳变，确保未调用 climbShore 时绝不穿高岸瞬移）
    w.drive(-dir[0], -dir[1], true)
    let sawShorePrompt = false
    let climbedToDry = false
    let promptLabel = ''
    let maxStepJumpM = 0
    let prevFootY = w.probe().foot
    for (let i = 0; i < 1000; i++) {
      w.tick(1 / 60)
      const p = w.probe()
      const dy = p.foot - prevFootY
      if (dy > maxStepJumpM) maxStepJumpM = dy
      prevFootY = p.foot
      const dec = w.shop.getInteractDecision()
      if (p.swim.canClimbShore || dec.action === 'climb_shore') {
        sawShorePrompt = true
        promptLabel = dec.label || '上岸'
        break
      }
      if (p.swim.phase === 'dry') {
        climbedToDry = true
        break
      }
    }
    w.drive(0, 0, false)
    // 相机切到开阔江面一侧，3/4 侧望近岸踩水人物、柔漾水纹、河岸及 [F] 上岸横幅，避开树干深影重叠
    const openWaterYaw = Math.atan2(dir[0], dir[1]) - 0.62
    w.face(openWaterYaw, 0.22)
    w.tick(1 / 60)
    v.resume()
    await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))
    const toastEl = document.querySelector('.toast')
    const staleEmergencyToast = Boolean(
      toastEl && toastEl.classList.contains('show') && (toastEl.textContent ?? '').includes('氧气耗尽'),
    )
    const shoreBoxes = ['.swim-o2', '.cb-hp', '.hotbar', '.keys-card', '.hud-stats', '.vehicle-action'].map(sel => {
      const el = document.querySelector(sel)
      if (!el) return null
      const st = getComputedStyle(el)
      if (el.hasAttribute('hidden') || st.display === 'none' || st.visibility === 'hidden') return null
      const r = el.getBoundingClientRect()
      if (r.width < 2 || r.height < 2) return null
      return {sel, left: +r.left.toFixed(1), top: +r.top.toFixed(1), right: +r.right.toFixed(1), bottom: +r.bottom.toFixed(1)}
    }).filter(Boolean)
    const shoreHudOverlaps = []
    for (let i = 0; i < shoreBoxes.length; i++) {
      for (let j = i + 1; j < shoreBoxes.length; j++) {
        const a = shoreBoxes[i], b = shoreBoxes[j]
        const ox = Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left))
        const oy = Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top))
        if (ox * oy > 2) shoreHudOverlaps.push({a: a.sel, b: b.sel, ox: +ox.toFixed(1), oy: +oy.toFixed(1)})
      }
    }

    // 窄宽桌面（1024×576）涉水态 + 聊天抽屉 + 同城名册 + 街头 HUD 避让零重叠检验（测完完整还原 DOM）
    const boxOf = sel => {
      const el = document.querySelector(sel)
      if (!el) return null
      const st = getComputedStyle(el)
      if (el.hasAttribute('hidden') || st.display === 'none' || st.visibility === 'hidden') return null
      const r = el.getBoundingClientRect()
      return r.width >= 2 && r.height >= 2 ? {left: +r.left.toFixed(1), top: +r.top.toFixed(1), right: +r.right.toFixed(1), bottom: +r.bottom.toFixed(1)} : null
    }
    const overlapArea = (a, b) => {
      if (!a || !b) return 0
      const ox = Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left))
      const oy = Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top))
      return +(ox * oy).toFixed(1)
    }
    const origSwim = document.body.dataset.swim
    const origHud = document.body.dataset.hud
    const narrowHudAudit = {}
    try {
      // (a) wading 态：.keys-card 退回 6 行步行卡，.cb-vitals 由 combat.css 让到右侧，零重叠
      document.body.dataset.swim = 'wading'
      await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))
      narrowHudAudit.wadingKeysOverlap = overlapArea(boxOf('.cb-vitals'), boxOf('.keys-card'))

      // (b) surface + street HUD：swim.css 不覆写，与 dry 态（combat.css）定位完全一致且零重叠街头小地图
      delete document.body.dataset.swim
      document.body.dataset.hud = 'street'
      await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))
      const dryStreetVitals = boxOf('.cb-vitals')
      document.body.dataset.swim = 'surface'
      await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))
      const streetVitals = boxOf('.cb-vitals')
      narrowHudAudit.streetVitalsMatchesDry = Boolean(
        dryStreetVitals &&
          streetVitals &&
          Math.abs(dryStreetVitals.left - streetVitals.left) <= 0.5 &&
          Math.abs(dryStreetVitals.bottom - streetVitals.bottom) <= 0.5,
      )
      narrowHudAudit.streetMinimapOverlap = overlapArea(streetVitals, boxOf('.minimap'))
      if (origHud === undefined) delete document.body.dataset.hud
      else document.body.dataset.hud = origHud

      // (c) surface + chat-dock[data-open="1"]：.cb-vitals 退让到聊屉右侧（>=350px），零重叠
      let chatDock = document.querySelector('.chat-dock')
      let createdChat = false
      let prevChatOpen = null
      let prevChatHidden = false
      if (!chatDock) {
        chatDock = document.createElement('div')
        chatDock.className = 'chat-dock'
        chatDock.innerHTML = '<div class="chat-panel" style="position:fixed;left:12px;bottom:84px;width:340px;height:220px"></div>'
        document.body.append(chatDock)
        createdChat = true
      } else {
        prevChatOpen = chatDock.getAttribute('data-open')
        prevChatHidden = chatDock.hidden
        chatDock.hidden = false
      }
      chatDock.setAttribute('data-open', '1')
      await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))
      const chatVitals = boxOf('.cb-vitals')
      narrowHudAudit.chatVitalsLeft = chatVitals?.left ?? null
      narrowHudAudit.chatPanelOverlap = overlapArea(chatVitals, boxOf('.chat-panel'))
      if (createdChat) chatDock.remove()
      else {
        if (prevChatOpen === null) chatDock.removeAttribute('data-open')
        else chatDock.setAttribute('data-open', prevChatOpen)
        chatDock.hidden = prevChatHidden
      }

      // (d) surface + mp-roster:not([hidden])：.cb-vitals 退让到名册右侧（>=310px），零重叠
      let roster = document.querySelector('.mp-roster')
      let createdRoster = false
      let prevRosterHidden = false
      if (!roster) {
        roster = document.createElement('aside')
        roster.className = 'mp-roster'
        roster.style.cssText = 'position:fixed;left:12px;bottom:84px;width:300px;height:220px'
        document.body.append(roster)
        createdRoster = true
      } else {
        prevRosterHidden = roster.hidden
        roster.hidden = false
      }
      await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))
      const rosterVitals = boxOf('.cb-vitals')
      narrowHudAudit.rosterVitalsLeft = rosterVitals?.left ?? null
      narrowHudAudit.rosterOverlap = overlapArea(rosterVitals, boxOf('.mp-roster'))
      if (createdRoster) roster.remove()
      else roster.hidden = prevRosterHidden
    } finally {
      if (origSwim === undefined) delete document.body.dataset.swim
      else document.body.dataset.swim = origSwim
      if (origHud === undefined) delete document.body.dataset.hud
      else document.body.dataset.hud = origHud
      await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))
    }

    return {
      emergencyTriggered,
      resurfaced,
      recoveredO2,
      staleEmergencyToast,
      maxStepJumpM: +maxStepJumpM.toFixed(2),
      sawShorePrompt,
      promptLabel,
      climbedToDry,
      camDist: +w.probe().camDist.toFixed(2),
      shoreHudOverlaps,
      narrowHudAudit,
      phaseBeforeShot: w.probe().swim.phase,
    }
  }, entryCheck.dir)
  log('4a) emergency-surface & shore-approach:', JSON.stringify(surfaceAndShoreCheck))
  assert.equal(surfaceAndShoreCheck.emergencyTriggered, true, 'oxygen depletion triggers emergency surface')
  assert.equal(surfaceAndShoreCheck.resurfaced, true, 'emergency surface brings player back to surface')
  assert.ok(surfaceAndShoreCheck.recoveredO2 > 4.0, `oxygen recovers on surface: ${surfaceAndShoreCheck.recoveredO2}`)
  assert.equal(surfaceAndShoreCheck.staleEmergencyToast, false, 'stale emergency-surfacing toast must clear after breaching')
  assert.ok(surfaceAndShoreCheck.maxStepJumpM <= 0.65, `surface shore approach must not teleport up steep bank: maxStepJumpM=${surfaceAndShoreCheck.maxStepJumpM}`)
  assert.ok(surfaceAndShoreCheck.camDist >= 2.0, `shore shot camera clear of avatar: camDist=${surfaceAndShoreCheck.camDist}`)
  assert.deepEqual(surfaceAndShoreCheck.shoreHudOverlaps, [], `shore HUD overlaps: ${JSON.stringify(surfaceAndShoreCheck.shoreHudOverlaps)}`)
  assert.equal(surfaceAndShoreCheck.narrowHudAudit.wadingKeysOverlap, 0, `wading keys-card vs vitals overlap: ${JSON.stringify(surfaceAndShoreCheck.narrowHudAudit)}`)
  assert.equal(
    surfaceAndShoreCheck.narrowHudAudit.streetVitalsMatchesDry,
    true,
    `street HUD swim.css must not override combat.css: ${JSON.stringify(surfaceAndShoreCheck.narrowHudAudit)}`,
  )
  assert.equal(surfaceAndShoreCheck.narrowHudAudit.streetMinimapOverlap, 0, 'street HUD vitals vs minimap overlap')
  assert.ok(
    surfaceAndShoreCheck.narrowHudAudit.chatVitalsLeft !== null && surfaceAndShoreCheck.narrowHudAudit.chatVitalsLeft >= 350,
    `chat-dock open moves vitals right: ${JSON.stringify(surfaceAndShoreCheck.narrowHudAudit)}`,
  )
  assert.equal(surfaceAndShoreCheck.narrowHudAudit.chatPanelOverlap, 0, 'open chat panel vs vitals overlap')
  assert.ok(
    surfaceAndShoreCheck.narrowHudAudit.rosterVitalsLeft !== null && surfaceAndShoreCheck.narrowHudAudit.rosterVitalsLeft >= 310,
    `mp-roster open moves vitals right: ${JSON.stringify(surfaceAndShoreCheck.narrowHudAudit)}`,
  )
  assert.equal(surfaceAndShoreCheck.narrowHudAudit.rosterOverlap, 0, 'open mp-roster vs vitals overlap')

  const shoreShot = `${outDir}/swim-shore.png`
  await page.screenshot({path: shoreShot, timeout: 180000})
  log('Captured:', shoreShot)

  const climbFinishCheck = await page.evaluate(async dir => {
    const v = window.viewer
    const w = v.walk
    await v.freeze()
    if (w.probe().swim.phase !== 'dry') {
      if (w.probe().swim.canClimbShore) {
        w.swim.climbShore()
        for (let i = 0; i < 60; i++) {
          w.tick(1 / 60)
          if (w.probe().swim.phase === 'dry') break
        }
      } else {
        w.drive(-dir[0], -dir[1], false)
        for (let i = 0; i < 420; i++) {
          w.tick(1 / 60)
          if (w.probe().swim.phase === 'dry') break
        }
        w.drive(0, 0, false)
      }
    }
    for (let i = 0; i < 300; i++) w.tick(1 / 60)
    const end = w.probe()
    const o2El = document.querySelector('.swim-o2')
    return {
      endPhase: end.swim.phase,
      grounded: end.grounded,
      figPitch: end.figPitch,
      o2HiddenOnDryFull: Boolean(o2El?.hidden),
    }
  }, entryCheck.dir)
  log('4b) shore-exit check:', JSON.stringify(climbFinishCheck))
  assert.equal(climbFinishCheck.endPhase, 'dry', 'swimmer exits back to dry land')
  assert.ok(Math.abs(climbFinishCheck.figPitch) < 0.05, 'character upright after shore exit')
  assert.equal(climbFinishCheck.o2HiddenOnDryFull, true, 'oxygen HUD hides once dry and full')

  // 4c) 桥面干地安全检验：在已加载的跨水桥面上行走绝不能误触下水
  const bridgeCheck = await page.evaluate(async () => {
    const v = window.viewer
    const w = v.walk
    // 优先在当前已加载区块中寻找跨水桥面，避免远程传送等待大体积地标
    let target = null
    for (const [tile, data] of v.stream.loaded) {
      const d = data.deck
      for (let i = 0; i < d.length; i += 9) {
        const wx = tile.x + (d[i] + d[i + 3] + d[i + 6]) / 3
        const dy = (d[i + 1] + d[i + 4] + d[i + 7]) / 3
        const wz = tile.z + (d[i + 2] + d[i + 5] + d[i + 8]) / 3
        const col = Math.max(0, Math.min(64, Math.round((wx - tile.x) / 4)))
        const row = Math.max(0, Math.min(64, Math.round((wz - tile.z) / 4)))
        const water = data.water[row * 65 + col]
        if (water !== -32768 && dy > water / 10 + 1.4) {
          target = {wx, wz, dy, waterY: water / 10}
          break
        }
      }
      if (target) break
    }
    if (!target) {
      // 回退到解放桥桥头
      v.stream.prioritize(-309, -1, 60000)
      w.leave()
      const ok = await w.enter(-309, -1, 0, 'swim-bridge', false, new AbortController().signal)
      if (!ok) return {skipped: true, enteredWater: false, maxDeckFrames: 0}
      target = {wx: -309, wz: -1, dy: w.probe().deck ?? w.probe().foot}
    } else {
      w.leave()
      const ok = await w.enter(target.wx, target.wz, 0, 'swim-bridge-local', true, new AbortController().signal, undefined, target.dy)
      if (!ok) return {skipped: true, enteredWater: false, maxDeckFrames: 0}
    }
    await v.freeze()
    w.drive(0.8, 0.2, false)
    let enteredWater = false
    let maxDeckFrames = 0
    for (let i = 0; i < 120; i++) {
      w.tick(1 / 60)
      const p = w.probe()
      if (p.deck !== undefined && p.foot >= p.deck - 0.35) maxDeckFrames++
      if (p.swim?.inWater) enteredWater = true
    }
    w.drive(0, 0, false)
    return {skipped: false, target, enteredWater, maxDeckFrames, endPhase: w.probe().swim?.phase}
  })
  log('4c) bridge-dry check:', JSON.stringify(bridgeCheck))
  assert.equal(bridgeCheck.enteredWater, false, 'walking across bridge deck must stay dry')

  await page.close()
  await browser.close()
  browser = null

  // 5) 手机竖屏 390x844 HUD 零重叠验收（重启独立浏览器实例释放桌面 GPU/内存）
  const mobileBrowser = await chromium.launch({
    ...browserOptions(),
    args: [...browserOptions().args, '--disable-dev-shm-usage'],
  })
  browser = mobileBrowser
  const mobileCtx = await mobileBrowser.newContext({
    viewport: {width: 390, height: 844},
    deviceScaleFactor: 1,
    isMobile: true,
    hasTouch: true,
  })
  await mobileCtx.addInitScript(() => sessionStorage.setItem('glol.portraitOk', '1'))
  const mobile = await mobileCtx.newPage()
  mobile.on('pageerror', err => {
    console.error('[mobile pageerror]', err.message)
    errors.push(`mobile pageerror: ${err.message}`)
  })
  mobile.on('console', msg => {
    if (msg.type() === 'error') {
      console.error('[mobile console]', msg.text())
      errors.push(`mobile console: ${msg.text()}`)
    }
  })
  await mobile.route('**/favicon.ico', r => r.fulfill({status: 204}))
  await mobile.route('**/api/t', r => r.fulfill({status: 204}))
  await mobile.route('**/api/live', r => r.fulfill({status: 200, contentType: 'application/json', body: '{"online":1}'}))
  await mobile.route('**/stats.rcpd.cc/**', r => r.fulfill({status: 204, body: ''}))
  await mobile.goto(walkUrl, {waitUntil: 'domcontentloaded', timeout: 180000})
  await waitUntil(
    mobile,
    'mobile walk-ready',
    () => window.viewer?.walk?.active && ![1, 2].includes(window.__loading?.level),
    240000,
  )
  const mobileHud = await mobile.evaluate(async shoreInfo => {
    const v = window.viewer
    const w = v.walk
    await v.freeze()
    const spawn = w.probe()
    let dx = shoreInfo.dir[0]
    let dz = shoreInfo.dir[1]
    if (shoreInfo.shore === 'elephant_spawn_lijiang') {
      dx = -740 - spawn.x
      dz = 868 - spawn.z
      const len = Math.hypot(dx, dz) || 1
      dx /= len
      dz /= len
    }
    w.drive(dx, dz, false)
    for (let i = 0; i < 600; i++) {
      w.tick(1 / 60)
      if (w.probe().swim?.phase === 'surface') break
    }
    w.drive(0, 0, false)
    w.tick(1 / 60)
    const selectors = [
      '.swim-o2',
      '.cb-hp',
      '.walk-ui .joystick',
      '.walk-ui .btn-jump',
      '.walk-ui .btn-crouch',
      '.walk-ui .btn-view',
    ]
    const boxes = selectors.map(sel => {
      const el = document.querySelector(sel)
      if (!el) return {sel, missing: true}
      const r = el.getBoundingClientRect()
      const st = getComputedStyle(el)
      return {
        sel,
        missing: false,
        hidden: el.hasAttribute('hidden') || st.display === 'none',
        left: +r.left.toFixed(1),
        top: +r.top.toFixed(1),
        right: +r.right.toFixed(1),
        bottom: +r.bottom.toFixed(1),
      }
    })
    const overlaps = []
    for (let i = 0; i < boxes.length; i++) {
      for (let j = i + 1; j < boxes.length; j++) {
        const a = boxes[i], b = boxes[j]
        if (a.missing || b.missing || a.hidden || b.hidden) continue
        const ox = Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left))
        const oy = Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top))
        if (ox * oy > 0) overlaps.push({a: a.sel, b: b.sel, area: +(ox * oy).toFixed(1)})
      }
    }
    const oob = boxes.filter(b => !b.missing && !b.hidden && (b.left < 0 || b.top < 0 || b.right > 390.5 || b.bottom > 844.5))
    return {phase: w.probe().swim?.phase, boxes, overlaps, oob}
  }, {shore: entryCheck.shore, bank: entryCheck.bank, dir: entryCheck.dir})
  log('5) mobile 390x844 swim HUD:', JSON.stringify({phase: mobileHud.phase, overlaps: mobileHud.overlaps, oob: mobileHud.oob}))
  assert.equal(mobileHud.phase, 'surface', 'mobile swimmer enters water')
  assert.deepEqual(mobileHud.overlaps, [], `mobile HUD overlap: ${JSON.stringify(mobileHud)}`)
  assert.deepEqual(mobileHud.oob, [], `mobile HUD out-of-bounds: ${JSON.stringify(mobileHud)}`)

  await mobileCtx.close()
  assert.deepEqual(errors, [], `browser errors: ${errors.join('; ')}`)
  log('ALL SWIM VERIFICATION PASSED!')
} finally {
  if (browser) await browser.close()
  await server.close()
}
