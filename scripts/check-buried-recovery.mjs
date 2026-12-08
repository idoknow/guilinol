// IDOK-865: 浅层埋地原地托回回归。伏波山凉亭旁 (-31.8, -670.84) 把人物压到地形下方
// 0.9 / 2.0 m（精细地形替换 overview 高度场、联机校正落点偏低的等效状态），行走一步内必须
// 原地托回地表（buried-recovery，位移 0）；3.5 m 深层仍走原有安全点兜底；正常行走不得误触发。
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
    timeout: 90000,
  })
  const result = await page.evaluate(async () => {
    const {walk} = window.viewer
    walk.leave()
    if (!(await walk.enter(-31.8, -670.84, 0, 'buried-recovery-check')))
      throw Error(`enter failed: ${walk.lastEnterFailureCause}`)
    await window.viewer.freeze()
    const push = dy => {
      const p = walk.sim.body.translation(),
        dest = {x: p.x, y: p.y - dy, z: p.z}
      walk.sim.body.setTranslation(dest, true)
      walk.sim.body.setNextKinematicTranslation(dest)
      walk.sim.safeStep('qa:push')
    }
    const cases = []
    for (const dy of [0.9, 2.0, 3.5]) {
      const before = walk.probe(),
        mark = walk.spawns.length
      push(dy)
      walk.tick(0.1)
      const after = walk.probe()
      cases.push({
        dy,
        clearance: after.clearance,
        resets: after.resets - before.resets,
        dx: after.x - before.x,
        dz: after.z - before.z,
        spawns: walk.spawns.slice(mark),
      })
    }
    const mark = walk.spawns.length
    for (let i = 0; i < 30; i++) {
      walk.drive(0, -1, false)
      walk.tick(0.1)
    }
    walk.drive(0, 0, false)
    const falsePositives = walk.spawns.slice(mark).filter(s => s.reason === 'buried-recovery')
    const final = walk.probe()
    return {cases, falsePositives, finalClearance: final.clearance}
  })
  for (const c of result.cases) {
    assert.ok(c.clearance > -0.05, `still buried after ${c.dy} m push: clearance ${c.clearance}`)
    assert.ok(c.resets >= 1, `no recovery reset after ${c.dy} m push`)
    if (c.dy < 3) {
      const lift = c.spawns.find(s => s.reason === 'buried-recovery')
      assert.ok(lift, `expected in-place buried-recovery for ${c.dy} m, got ${JSON.stringify(c.spawns)}`)
      assert.equal(lift.distance, 0, 'buried-recovery must lift in place')
      assert.ok(Math.abs(c.dx) < 0.05 && Math.abs(c.dz) < 0.05, `buried-recovery moved the player: ${c.dx}, ${c.dz}`)
    }
  }
  assert.equal(result.falsePositives.length, 0, 'buried-recovery fired during normal walking')
  assert.ok(result.finalClearance > -0.05, 'normal walking ended buried')
  console.log(
    'buried-recovery ok',
    JSON.stringify(result.cases.map(c => ({dy: c.dy, clearance: +c.clearance.toFixed(3), resets: c.resets}))),
  )
} finally {
  await browser.close()
  await server.close()
}
