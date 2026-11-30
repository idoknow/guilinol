// IDOK-716 PR1: 信号事件的形状。真实 @sentry/browser 初始化 + 真实 fetch transport，只把网络换成内存。
import assert from 'node:assert/strict'
import { readFileSync, unlinkSync } from 'node:fs'
import { after, before, beforeEach, test } from 'node:test'
import { pathToFileURL } from 'node:url'
import { build } from 'esbuild'
import { takeCrash, armCrashGuard } from '../web/src/crash-guard.ts'

const outFile = `node_modules/.idok716-sentry-${process.pid}.mjs`
const events = []
let sentry, Sentry

function install(name, value) {
  Object.defineProperty(globalThis, name, { value, configurable: true, writable: true })
}

before(async () => {
  install('location', { protocol: 'https:', hostname: 'glol.rcpd.cc', href: 'https://glol.rcpd.cc/', origin: 'https://glol.rcpd.cc' })
  install('window', globalThis)
  install('fetch', async (_url, init) => {
    const body = typeof init.body === 'string' ? init.body : new TextDecoder().decode(init.body)
    const lines = body.split('\n').filter(Boolean).map(line => JSON.parse(line))
    for (let i = 1; i < lines.length - 1; i++) if (lines[i].type === 'event') events.push(lines[i + 1])
    return new Response('{}', { status: 200 })
  })
  await build({
    entryPoints: ['web/src/sentry.ts'], outfile: outFile, bundle: true, format: 'esm', platform: 'node',
    external: ['@sentry/browser'],
    define: { 'import.meta.env': JSON.stringify({ VITE_SENTRY_DSN: 'https://key@sentry.invalid/1' }), __BUILD_SHA__: '"test"' },
  })
  sentry = await import(pathToFileURL(outFile).href)
  Sentry = await import('@sentry/browser')
  // The tracing integration arms a 30 s idle timer at init; unref it so the test process can exit.
  const realSetTimeout = globalThis.setTimeout
  globalThis.setTimeout = (...args) => { const timer = realSetTimeout(...args); timer.unref?.(); return timer }
  try { sentry.initSentry() } finally { globalThis.setTimeout = realSetTimeout }
  assert.ok(Sentry.getClient(), 'Sentry must be initialized')
})
after(async () => {
  await Sentry?.close(500)
  try { unlinkSync(outFile) } catch {}
})
beforeEach(() => { events.length = 0 })
const flush = () => Sentry.flush(2000)

test('a signal is a message event: no exception, message title, one group per signal', async () => {
  sentry.captureSignal('rapier_lock_fallback', { reloaded: true })
  await flush()
  assert.equal(events.length, 1)
  const [event] = events
  assert.equal(event.exception, undefined)
  assert.equal(event.message, 'rapier_lock_fallback')
  assert.equal(event.level, 'warning')
  assert.deepEqual(event.fingerprint, ['signal', 'rapier_lock_fallback'])
  assert.equal(event.extra.reloaded, true)
})

test('control: captureMessage really does synthesize an exception with the default SDK options', async () => {
  Sentry.captureMessage('control', { level: 'warning' })
  await flush()
  assert.equal(events.length, 1)
  assert.ok(events[0].exception?.values?.length, 'attachStacktrace default changed; captureSignal may be simplified')
})

test('a recovered context loss sends nothing, an unrecovered one sends exactly one event', async () => {
  const report = { durationMs: 900, action: 'restored', quality: 'mid', dpr: 1, lossesInWindow: 1, downgraded: false }
  sentry.reportWebGLRecovery({ ...report, recovered: true })
  await flush()
  assert.equal(events.length, 0)
  sentry.reportWebGLRecovery({ ...report, recovered: false, action: 'manual-banner' })
  await flush()
  assert.equal(events.length, 1)
  assert.equal(events[0].message, 'webgl_recovery')
  assert.equal(events[0].exception, undefined)
  // Both outcomes stay on the trail of whatever is reported next.
  assert.deepEqual(events[0].breadcrumbs.filter(b => b.category === 'webglRecovery').map(b => b.data.recovered), [true, false])
})

test('real errors keep their exception and stack', async () => {
  sentry.captureError(new TypeError('boom'))
  await flush()
  assert.equal(events.length, 1)
  assert.equal(events[0].exception.values[0].type, 'TypeError')
  assert.ok(events[0].exception.values[0].stacktrace.frames.length)
})

test('crash reload: info level, first crash of the tab only, count survives reloads', async () => {
  const map = new Map()
  const store = { getItem: k => map.get(k) ?? null, setItem: (k, v) => void map.set(k, v), removeItem: k => void map.delete(k) }
  const page = { hidden: false, on() {} }
  assert.deepEqual(takeCrash(store), { crashed: false, reduced: false, crashes: 0 })
  const seen = []
  for (let i = 0; i < 3; i++) {
    armCrashGuard(store, page)
    const crash = takeCrash(store)
    assert.equal(crash.crashed, true)
    seen.push(crash.crashes)
  }
  assert.deepEqual(seen, [1, 2, 3])
  // A clean load afterwards keeps the count but is not a crash.
  assert.deepEqual(takeCrash(store), { crashed: false, reduced: true, crashes: 3 })
  const blocked = { getItem() { throw new Error('blocked') }, setItem() {}, removeItem() {} }
  assert.deepEqual(takeCrash(blocked), { crashed: false, reduced: false, crashes: 0 })

  sentry.captureSignal('Page reloaded after a foreground crash', { crashes: 1 }, 'info')
  await flush()
  assert.equal(events[0].level, 'info')
  const main = readFileSync(new URL('../web/src/main.ts', import.meta.url), 'utf8')
  assert.match(main, /crash\?\.crashed && crash\.crashes === 1\) captureSignal\('Page reloaded after a foreground crash',.*'info'\)/)
})
