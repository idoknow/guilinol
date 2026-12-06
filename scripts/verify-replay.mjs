// IDOK-936 replay determinism (docs/replay.md): record a short walk with real key presses, then replay the file
// REPLAY_RUNS times (default 5) on the same build and require identical end states (position, view, traffic hash,
// seeded-stream draws). Also prints how far each replay ends from the live session (fidelity, not asserted).
// Usage: npm run verify:replay  [REPLAY_FILE=<path> to replay an existing recording instead of recording one]
import assert from 'node:assert/strict'
import {mkdir, readFile, writeFile} from 'node:fs/promises'
import {chromium} from 'playwright'
import {preview} from 'vite'

const RUNS = Number(process.env.REPLAY_RUNS ?? 5)
const RECORD_S = Number(process.env.REPLAY_RECORD_S ?? 40)
const outDir = process.env.REPLAY_CAPTURE_DIR ?? 'captures/replay'
await mkdir(outDir, {recursive: true})
const server = await preview({root: 'web', configFile: 'web/vite.config.ts', preview: {host: '127.0.0.1', port: 0}})
const base = `http://127.0.0.1:${server.httpServer.address().port}`
const query = `/?verify&mode=walk&flow=0&traffic=${process.env.REPLAY_TRAFFIC ?? '1'}` + (process.env.REPLAY_QUERY ?? '')
let browser
const log = (...args) => console.log(new Date().toISOString().slice(11, 19), ...args)

async function open(url, fixture) {
  const page = await browser.newPage({viewport: {width: 480, height: 270}})
  const errors = [], leaks = []
  // A replay page must stay offline (docs/replay.md): nothing may reach telemetry, economy, save or the rt socket.
  page.on('request', request => {
    const {pathname} = new URL(request.url())
    if (pathname === '/api/t' || pathname.startsWith('/api/economy/') || /^\/api\/(me\/)?save/.test(pathname) || pathname === '/api/rt/ticket') leaks.push(`${request.method()} ${pathname}`)
  })
  page.on('websocket', socket => leaks.push(`WS ${socket.url()}`))
  page.on('pageerror', error => errors.push(error.message))
  page.on('console', message => { if (message.text().startsWith('[replay]')) log('  page:', message.text().slice(0, 300)) })
  await page.route('**/favicon.ico', route => route.fulfill({status: 204}))
  await page.route('**/api/t', route => route.fulfill({status: 204}))
  await page.route('**/stats.rcpd.cc/**', route => route.fulfill({status: 204, body: ''}))
  if (fixture) await page.route('**/replay-fixture.json', route => route.fulfill({status: 200, contentType: 'application/json', body: fixture}))
  await page.goto(base + url, {waitUntil: 'domcontentloaded', timeout: 120000})
  return {page, errors, leaks}
}

try {
  browser = await chromium.launch({executablePath: process.env.CHROMIUM, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader']})
  let fixture
  if (process.env.REPLAY_FILE) fixture = await readFile(process.env.REPLAY_FILE, 'utf8')
  else {
    const {page} = await open(query)
    await page.waitForFunction(() => window.viewer?.walk?.active && ![1, 2].includes(window.__loading?.level), null, {timeout: 180000, polling: 100})
    await page.evaluate(() => window.viewer.setRenderRange?.(1))
    // Let the first anchor land, then walk: forward, a turn by keyboard and by mouse drag, run, stop.
    await page.waitForFunction(() => window.__glolReplay?.export(), null, {timeout: 60000, polling: 100})
    log('recording', RECORD_S, 's of walking')
    const box = await page.locator('canvas').first().boundingBox()
    await page.keyboard.down('KeyW')
    await page.waitForTimeout(RECORD_S * 300)
    await page.keyboard.down('KeyD')
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2); await page.mouse.down()
    await page.mouse.move(box.x + box.width / 2 + 60, box.y + box.height / 2, {steps: 6}); await page.mouse.up()
    await page.waitForTimeout(RECORD_S * 200)
    await page.keyboard.up('KeyD'); await page.keyboard.down('ShiftLeft')
    await page.waitForTimeout(RECORD_S * 300)
    await page.keyboard.up('ShiftLeft'); await page.keyboard.up('KeyW')
    await page.waitForTimeout(RECORD_S * 200)
    const file = await page.evaluate(() => window.__glolReplay.export())
    assert.ok(file && file.frames.length > 20, 'recording too short')
    fixture = JSON.stringify(file)
    await writeFile(`${outDir}/recording.json`, fixture)
    log('recorded', file.frames.length, 'frames,', (file.durationMs / 1000).toFixed(1), 's,', (fixture.length / 1024).toFixed(1), 'KiB; live end', JSON.stringify(file.end))
    await page.close()
  }
  // Cross-origin replay files are refused before any fetch.
  {
    const {page} = await open(`${query}&replay=https://example.invalid/x.json`)
    await page.waitForFunction(() => window.__glolReplay?.phase === 'error', null, {timeout: 180000, polling: 250})
    const state = await page.evaluate(() => window.__glolReplay.error)
    assert.match(state, /同源/)
    log('cross-origin ?replay refused:', state)
    await page.close()
  }
  const recorded = JSON.parse(fixture)
  const results = [], traces = []
  for (let run = 0; run < RUNS; run++) {
    const started = Date.now()
    const {page, errors, leaks} = await open(`${query}&replay=/replay-fixture.json&replaySpeed=4`, fixture)
    await page.waitForFunction(() => ['done', 'error'].includes(window.__glolReplay?.phase), null, {timeout: 1200000, polling: 250})
    // Exercise the write paths while replaying: these must be blocked in the page, not sent.
    const probe = await page.evaluate(async () => {
      const settle = await fetch('/api/economy/settle', {method: 'POST', body: '{}'}).then(r => r.status)
      const save = await fetch('/api/me/save', {method: 'PUT', body: '{}'}).then(r => r.status)
      let socket = 'opened'
      try { new WebSocket(`ws://${location.host}/ws`) } catch { socket = 'refused' }
      return {settle, save, socket, beacon: navigator.sendBeacon('/api/t', 'x'), blocked: [...(window.__glolReplayBlocked ?? [])]}
    })
    assert.deepEqual([probe.settle, probe.save, probe.socket], [503, 503, 'refused'], JSON.stringify(probe))
    const state = await page.evaluate(() => ({trace: window.__glolReplay.trace, phase: window.__glolReplay.phase, error: window.__glolReplay.error, result: window.__glolReplay.result, divergence: window.__glolReplay.divergence}))
    if (run === 0) await page.screenshot({path: `${outDir}/replay-end.png`, timeout: 180000}).catch(() => {})
    await page.close()
    assert.equal(state.phase, 'done', state.error)
    const r = state.result
    const end = recorded.end
    const drift = end ? Math.hypot(r.x - end.x, r.z - end.z) : NaN
    log(`replay ${run + 1}/${RUNS}`, `${((Date.now() - started) / 1000).toFixed(0)} s`, JSON.stringify(r), state.divergence ? `divergence: ${state.divergence}` : 'no divergence', `drift vs live ${drift.toFixed(3)} m`)
    if (errors.length) log('  page errors:', errors.slice(0, 3).join(' | '))
    assert.deepEqual(leaks, [], `replay sent requests that must stay local: ${leaks.join(', ')}`)
    log(`  offline: 0 requests to /api/t, /api/economy/*, /api/save*, rt; blocked in page: ${probe.blocked.length} (${[...new Set(probe.blocked)].slice(0, 6).join(', ')})`)
    results.push({...r, divergence: state.divergence ?? null})
    traces.push(state.trace ?? [])
    if (run > 0) {
      const first = traces[0].findIndex((row, i) => JSON.stringify(row) !== JSON.stringify(traces[run][i]))
      if (first >= 0) log(`  trace parts from replay 1 at frame ${first}:`, JSON.stringify(traces[0][first]), 'vs', JSON.stringify(traces[run][first]))
    }
  }
  await writeFile(`${outDir}/results.json`, JSON.stringify(results, null, 1))
  // Appearance streams follow what the camera sees (presentation), so they are not part of the simulation state.
  const simDraws = draws => Object.fromEntries(Object.entries(draws ?? {}).filter(([name]) => !name.endsWith('appearance')).sort())
  const key = r => JSON.stringify([r.x, r.y, r.z, r.yaw, r.vehicle, r.frames, r.traffic, simDraws(r.draws), r.divergence])
  const distinct = new Set(results.map(key))
  log(distinct.size === 1 ? `PASS: ${RUNS} replays ended in the same state` : `FAIL: ${distinct.size} different end states`)
  if (distinct.size !== 1) process.exitCode = 1
} finally {
  await browser?.close()
  await server.close()
}
