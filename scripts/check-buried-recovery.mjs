// IDOK-865: 浅层埋地原地托回 + 被埋铺装落点回归。伏波山凉亭旁玩家真实坐标 (-31.05, -669.36)：
// 落地与连续 2 次复位（findUnstuck + enter）都必须站在可见地表（renderClearance > -0.05），
// 埋地铺装不再成为复位目标，故不会在两个埋地点之间乒乓；压入 0.9 / 2.0 m 后一步内必须原地托回
// （buried-recovery，位移 0）；3.5 m 深层仍走安全点兜底；正常行走不得误触发。
// 下压只经窄钩子 qaPushDown（最多 4 m 垂直下压），不暴露 sim / 任意传送。
import assert from 'node:assert/strict'
import {chromium} from 'playwright'
import {preview} from 'vite'
import {telemetryPreview} from './telemetry-preview.mjs'

const server = await preview({
  root: 'web',
  plugins: [telemetryPreview],
  configFile: 'web/vite.config.ts',
  preview: {host: '127.0.0.1', port: 0},
})
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM,
  args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
})
try {
  const origin = `http://127.0.0.1:${server.httpServer.address().port}`
  const page = await browser.newPage({viewport: {width: 480, height: 270}})
  await page.route('**/favicon.ico', route => route.fulfill({status: 204}))
  await page.route('**/api/t', route => route.fulfill({status: 204}))
  await page.route('**/stats.rcpd.cc/**', route => route.fulfill({status: 204, body: ''}))
  await page.goto(`${origin}/?verify&mode=walk&flow=0&solo=1`, {waitUntil: 'domcontentloaded', timeout: 120000})
  await page.waitForFunction(() => window.viewer?.walk?.active && ![1, 2].includes(window.__loading?.level), null, {
    timeout: 180000,
  })
  const result = await page.evaluate(async () => {
    const {walk} = window.viewer
    walk.leave()
    if (!(await walk.enter(-31.05, -669.36, 0, 'buried-recovery-check')))
      throw Error(`enter failed: ${walk.lastEnterFailureCause}`)
    await window.viewer.freeze()
    const landed = walk.probe()
    const cases = []
    for (const dy of [0.9, 2.0, 3.5]) {
      const before = walk.probe(),
        mark = walk.spawns.length
      walk.qaPushDown(dy)
      walk.tick(0.1)
      const after = walk.probe()
      cases.push({
        dy,
        clearance: after.clearance,
        renderClearance: after.renderClearance,
        resets: after.resets - before.resets,
        dx: after.x - before.x,
        dz: after.z - before.z,
        spawns: walk.spawns.slice(mark),
      })
    }
    const unstuck = []
    for (let i = 0; i < 2; i++) {
      const spot = walk.findUnstuck()
      if (!spot) throw Error('findUnstuck returned null')
      if (!(await walk.enter(spot.x, spot.z, 0, 'unstuck', true)))
        throw Error(`unstuck enter failed: ${walk.lastEnterFailureCause}`)
      const p = walk.probe()
      unstuck.push({x: spot.x, z: spot.z, rule: spot.rule, clearance: p.clearance, renderClearance: p.renderClearance})
    }
    const mark = walk.spawns.length
    for (let i = 0; i < 30; i++) {
      walk.drive(0, -1, false)
      walk.tick(0.1)
    }
    walk.drive(0, 0, false)
    const falsePositives = walk.spawns.slice(mark).filter(s => s.reason === 'buried-recovery')
    const final = walk.probe()
    return {
      landed: {clearance: landed.clearance, renderClearance: landed.renderClearance},
      unstuck,
      cases,
      falsePositives,
      finalClearance: final.clearance,
      finalRenderClearance: final.renderClearance,
    }
  })
  assert.ok(result.landed.renderClearance > -0.05, `enter landed buried: ${JSON.stringify(result.landed)}`)
  for (const u of result.unstuck) assert.ok(u.renderClearance > -0.05, `reset landed buried: ${JSON.stringify(u)}`)
  for (const c of result.cases) {
    assert.ok(
      c.clearance > -0.05 && c.renderClearance > -0.05,
      `still buried after ${c.dy} m push: ${c.clearance} / ${c.renderClearance}`,
    )
    assert.ok(c.resets >= 1, `no recovery reset after ${c.dy} m push`)
    if (c.dy < 3) {
      const lift = c.spawns.find(s => s.reason === 'buried-recovery')
      assert.ok(lift, `expected in-place buried-recovery for ${c.dy} m, got ${JSON.stringify(c.spawns)}`)
      assert.equal(lift.distance, 0, 'buried-recovery must lift in place')
      assert.ok(Math.abs(c.dx) < 0.05 && Math.abs(c.dz) < 0.05, `buried-recovery moved the player: ${c.dx}, ${c.dz}`)
    }
  }
  assert.equal(result.falsePositives.length, 0, 'buried-recovery fired during normal walking')
  assert.ok(result.finalClearance > -0.05 && result.finalRenderClearance > -0.05, 'normal walking ended buried')
  console.log(
    'buried-recovery ok',
    JSON.stringify({
      landed: +result.landed.renderClearance.toFixed(3),
      unstuck: result.unstuck.map(u => ({rule: u.rule, render: +u.renderClearance.toFixed(3)})),
      cases: result.cases.map(c => ({
        dy: c.dy,
        clearance: +c.clearance.toFixed(3),
        render: +c.renderClearance.toFixed(3),
        resets: c.resets,
      })),
    }),
  )
} finally {
  await browser.close()
  await server.close()
}
