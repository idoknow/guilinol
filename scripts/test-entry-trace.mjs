import assert from 'node:assert/strict'
import {test} from 'node:test'

function createDomStub(initialVisibility = 'visible') {
  let visibilityState = initialVisibility
  const listeners = new Map()
  return {
    get visibilityState() { return visibilityState },
    setVisibility(next, emit = true) {
      visibilityState = next
      if (emit) for (const fn of listeners.get('visibilitychange') ?? []) fn()
    },
    addEventListener(type, fn) {
      let set = listeners.get(type)
      if (!set) { set = new Set(); listeners.set(type, set) }
      set.add(fn)
    },
    removeEventListener(type, fn) {
      listeners.get(type)?.delete(fn)
    },
  }
}

test('the next page can read the phase the killed page had reached (IDOK-781)', async t => {
  const data = new Map([['glol.entryLast', JSON.stringify({mode: 'solo', phase: 'landWarm', ms: 4200})]])
  globalThis.sessionStorage = {getItem: key => data.get(key) ?? null, setItem: (key, value) => data.set(key, value)}
  const {traceEntry, traceMark, previousEntry, disposeEntryTrace} = await import('../web/src/entry-trace.ts')
  t.after(() => disposeEntryTrace())
  traceEntry('solo'); traceMark('engine')
  assert.deepEqual(previousEntry(), {mode: 'solo', phase: 'landWarm', ms: 4200})
  assert.equal(JSON.parse(data.get('glol.entryLast')).phase, 'engine')
  traceEntry('tour')
  assert.equal(previousEntry().phase, 'landWarm', 'a mode switch is not a new page')
  process.exitCode = 0
})

test('hidden 10s then visible produces no signal or false stall (PerformanceObserver longtask)', async t => {
  const {createEntryTrace} = await import('../web/src/entry-trace.ts')
  t.mock.timers.enable({apis: ['setTimeout', 'setInterval']})
  let now = 0
  const doc = createDomStub('visible')
  let emitLongTasks = () => {}
  const signals = []
  const records = []

  const trace = createEntryTrace({
    now: () => now,
    getVisibilityState: () => doc.visibilityState,
    addVisibilityListener: fn => {
      doc.addEventListener('visibilitychange', fn)
      return () => doc.removeEventListener('visibilitychange', fn)
    },
    observeLongTasks: cb => {
      emitLongTasks = cb
      return () => { emitLongTasks = () => {} }
    },
    getStorage: () => null,
    markPerf: () => {},
    breadcrumb: () => {},
    record: (kind, fields) => records.push({kind, fields}),
    captureSignal: (msg, ctx, opts) => signals.push({msg, ctx, opts}),
  })

  trace.traceEntry('solo')
  now += 100
  trace.traceMark('firstFrame')

  // User switches tab / locks screen for 10s, then returns.
  doc.setVisibility('hidden')
  now += 10_000
  doc.setVisibility('visible')

  // Chromium longtask entries spanning or occurring inside the hidden gap must be discarded.
  emitLongTasks([
    {startTime: 100, duration: 10_000},
    {startTime: 80, duration: 10_040},
    {startTime: 500, duration: 9_600},
  ])

  trace.finishEntry()
  for (let d = 0; d < 8_000; d += 100) {
    now += 100
    t.mock.timers.tick(100)
  }

  const snap = trace.entrySnapshot()
  assert.equal(snap.source, 'longtask')
  assert.deepEqual(snap.stalls, [])
  assert.equal(snap.elapsed, 8_100, 'elapsed excludes the 10s hidden interval')
  assert.equal(signals.length, 0, 'must not emit entry_main_thread_stall after hidden 10s -> visible')
  assert.deepEqual(records, [{kind: 'entryStall', fields: {ms: 0, total: 0, phase: 'none'}}])
  trace.dispose()
})

test('hidden 10s then visible produces no signal or false stall (Safari heartbeat + delayed visibilitychange)', async t => {
  const {createEntryTrace} = await import('../web/src/entry-trace.ts')
  t.mock.timers.enable({apis: ['setTimeout', 'setInterval']})
  let now = 0
  const doc = createDomStub('visible')
  const signals = []
  const records = []

  const trace = createEntryTrace({
    now: () => now,
    getVisibilityState: () => doc.visibilityState,
    addVisibilityListener: fn => {
      doc.addEventListener('visibilitychange', fn)
      return () => doc.removeEventListener('visibilitychange', fn)
    },
    observeLongTasks: () => null,
    getStorage: () => null,
    markPerf: () => {},
    breadcrumb: () => {},
    record: (kind, fields) => records.push({kind, fields}),
    captureSignal: (msg, ctx, opts) => signals.push({msg, ctx, opts}),
  })

  trace.traceEntry('solo')
  now += 100
  t.mock.timers.tick(100)
  // Visible foreground control stall (450ms between 100ms ticks -> 350ms excess stall).
  now += 450
  t.mock.timers.tick(100)
  trace.traceMark('loop')

  // Hidden for 10s: heartbeat pauses & discards any window across the visibility flip.
  doc.setVisibility('hidden')
  now += 10_000
  // Even if visibilityState flips back before visibilitychange runs on wake-up, the heartbeat tick must discard it.
  doc.setVisibility('visible', false)
  t.mock.timers.tick(100)
  doc.setVisibility('visible', true)

  trace.finishEntry()
  for (let d = 0; d < 8_000; d += 100) {
    now += 100
    t.mock.timers.tick(100)
  }

  const snap = trace.entrySnapshot()
  assert.equal(snap.source, 'heartbeat')
  assert.deepEqual(snap.stalls, [{phase: 'start', at: 200, ms: 350}])
  assert.equal(snap.elapsed, 8_550)
  assert.equal(signals.length, 0)
  assert.deepEqual(records, [{kind: 'entryStall', fields: {ms: 350, total: 350, phase: 'start'}}])
  trace.dispose()
})

test('finishEntry pauses TAIL_MS while hidden and resumes for remaining visible duration', async t => {
  const {createEntryTrace} = await import('../web/src/entry-trace.ts')
  t.mock.timers.enable({apis: ['setTimeout', 'setInterval']})
  let now = 0
  const doc = createDomStub('visible')
  const records = []
  const signals = []

  const trace = createEntryTrace({
    now: () => now,
    getVisibilityState: () => doc.visibilityState,
    addVisibilityListener: fn => {
      doc.addEventListener('visibilitychange', fn)
      return () => doc.removeEventListener('visibilitychange', fn)
    },
    observeLongTasks: () => () => {},
    getStorage: () => null,
    markPerf: () => {},
    breadcrumb: () => {},
    record: (kind, fields) => records.push({kind, fields}),
    captureSignal: (msg, ctx, opts) => signals.push({msg, ctx, opts}),
  })

  trace.traceEntry('solo')
  now += 1_000
  trace.finishEntry()

  // 2s visible in playable tail, then hidden for 15s.
  now += 2_000
  t.mock.timers.tick(2_000)
  assert.equal(records.length, 0)
  doc.setVisibility('hidden')
  now += 15_000
  t.mock.timers.tick(15_000)
  assert.equal(records.length, 0, 'tail timer must not settle while hidden')

  // Return visible: still needs 6000ms visible before settling.
  doc.setVisibility('visible')
  now += 5_900
  t.mock.timers.tick(5_900)
  assert.equal(records.length, 0, 'must wait remaining 6000ms visible tail')

  now += 100
  t.mock.timers.tick(100)
  assert.equal(records.length, 1)
  assert.equal(trace.entrySnapshot().marks.settled, 9_000)
  assert.equal(signals.length, 0)
  trace.dispose()
})

test('post-entry phases (loop/playable) raise signal threshold to 5000ms while entry phases stay at 2000ms', async t => {
  const {createEntryTrace, POST_ENTRY_SIGNAL_MS, SIGNAL_MS} = await import('../web/src/entry-trace.ts')
  assert.equal(SIGNAL_MS, 2000)
  assert.equal(POST_ENTRY_SIGNAL_MS, 5000)
  t.mock.timers.enable({apis: ['setTimeout', 'setInterval']})

  const runScenario = tasks => {
    let now = 0
    let emitLongTasks = () => {}
    const signals = []
    const records = []
    const trace = createEntryTrace({
      now: () => now,
      getVisibilityState: () => 'visible',
      addVisibilityListener: () => () => {},
      observeLongTasks: cb => {
        emitLongTasks = cb
        return () => {}
      },
      getStorage: () => null,
      markPerf: () => {},
      breadcrumb: () => {},
      record: (kind, fields) => records.push({kind, fields}),
      captureSignal: (msg, ctx, opts) => signals.push({msg, ctx, opts}),
    })
    trace.traceEntry('solo')
    for (const step of tasks) {
      if (step.mark) trace.traceMark(step.mark)
      if (step.finish) trace.finishEntry()
      if (step.advance) { now += step.advance; t.mock.timers.tick(step.advance) }
      if (step.stall) emitLongTasks([step.stall])
    }
    trace.dispose()
    return {signals, records}
  }

  // 1) 2500ms in playable (< 5000ms) -> entryStall still recorded for IDOK-846, zero Sentry noise
  const postMinor = runScenario([
    {finish: true},
    {advance: 1000, stall: {startTime: 500, duration: 2500}},
    {advance: 7000},
  ])
  assert.equal(postMinor.signals.length, 0)
  assert.deepEqual(postMinor.records, [{kind: 'entryStall', fields: {ms: 2500, total: 2500, phase: 'playable'}}])

  // 2) 5200ms visible freeze in loop (>= 5000ms) -> fires Sentry signal
  const postSevere = runScenario([
    {mark: 'loop'},
    {advance: 100, stall: {startTime: 50, duration: 5200}},
    {finish: true},
    {advance: 8000},
  ])
  assert.equal(postSevere.signals.length, 1)
  assert.deepEqual(postSevere.signals[0].opts.fingerprint, ['entry_main_thread_stall', 'loop'])

  // 3) 2200ms starting in start at t=50 with playable mark at t=500 mid-task -> delivered after task ends at 2250ms, still alerts Sentry with start fingerprint
  const entryAndPost = runScenario([
    {advance: 50},
    {advance: 450},
    {finish: true},
    {advance: 1750, stall: {startTime: 50, duration: 2200}},
    {advance: 500, stall: {startTime: 2250, duration: 2600}},
    {advance: 6000},
  ])
  assert.equal(entryAndPost.signals.length, 1)
  assert.deepEqual(entryAndPost.signals[0].opts.fingerprint, ['entry_main_thread_stall', 'start'])
  assert.deepEqual(entryAndPost.records, [{kind: 'entryStall', fields: {ms: 2600, total: 4800, phase: 'playable'}}])
})

test('module-level entry-trace globals handle PerformanceObserver hidden 10s -> visible with no signal', async t => {
  t.mock.timers.enable({apis: ['setTimeout', 'setInterval']})
  let now = 0
  t.mock.method(performance, 'now', () => now)
  const doc = createDomStub('visible')
  const prevDoc = globalThis.document
  const prevObserver = globalThis.PerformanceObserver
  let emitEntries = () => {}

  class FakePerformanceObserver {
    static supportedEntryTypes = ['longtask']
    constructor(cb) { this.cb = cb }
    observe() {
      emitEntries = entries => this.cb({getEntries: () => entries})
    }
    disconnect() {}
  }

  globalThis.document = doc
  globalThis.PerformanceObserver = FakePerformanceObserver
  try {
    const {traceEntry, finishEntry, entrySnapshot, disposeEntryTrace} = await import('../web/src/entry-trace.ts')
    traceEntry('solo')
    now += 200
    doc.setVisibility('hidden')
    now += 10_000
    doc.setVisibility('visible')
    emitEntries([{startTime: 200, duration: 10_000}])
    finishEntry()
    now += 8_000
    t.mock.timers.tick(8_000)
    const snap = entrySnapshot()
    assert.deepEqual(snap.stalls, [])
    assert.equal(snap.elapsed, 8_200)
    // Restart at the same mock timestamp (t = now) must not collide with previous trace
    traceEntry('tour')
    assert.equal(entrySnapshot().mode, 'tour')
    assert.equal(entrySnapshot().elapsed, 0)
    disposeEntryTrace()
  } finally {
    if (prevDoc === undefined) delete globalThis.document
    else globalThis.document = prevDoc
    if (prevObserver === undefined) delete globalThis.PerformanceObserver
    else globalThis.PerformanceObserver = prevObserver
  }
})

test('preserves visible stalls delivered after hide, compaction-immune signal/worst, sub-ms marks, frozen settled snapshot, and fallback listener cleanup', async t => {
  const {createEntryTrace} = await import('../web/src/entry-trace.ts')
  t.mock.timers.enable({apis: ['setTimeout', 'setInterval']})
  let now = 0
  const doc = createDomStub('visible')
  let visListeners = 0
  let emitLongTasks = () => {}
  const signals = []
  const records = []
  const storageMap = new Map([['glol.entryLast', JSON.stringify({mode: 'solo', phase: 'landWarm', ms: 4200})]])
  const storage = {getItem: k => storageMap.get(k) ?? null, setItem: (k, v) => storageMap.set(k, v)}

  // 1) Long task finishing while visible, delivered after hide + sub-ms phase tie + compaction > 64 loop stalls + frozen settled snapshot
  const trace = createEntryTrace({
    now: () => now,
    getVisibilityState: () => doc.visibilityState,
    addVisibilityListener: fn => {
      visListeners++
      doc.addEventListener('visibilitychange', fn)
      return () => {
        visListeners--
        doc.removeEventListener('visibilitychange', fn)
      }
    },
    observeLongTasks: cb => {
      emitLongTasks = cb
      return () => { emitLongTasks = () => {} }
    },
    getStorage: () => storage,
    markPerf: () => {},
    breadcrumb: () => {},
    record: (kind, fields) => records.push({kind, fields}),
    captureSignal: (msg, ctx, opts) => signals.push({msg, ctx, opts}),
  })

  trace.traceEntry('solo')
  now = 100.125
  const startTaskStart = now
  now = 100.25
  trace.traceMark('loop')
  now = 2300.125
  // Task [100.125, 2300.125] started in `start` before sub-ms `loop` mark at 100.25, finished visible at 2300.125;
  // page hides at 2400 BEFORE PerformanceObserver delivers the entry at 2500.
  now = 2400
  doc.setVisibility('hidden')
  now = 2500
  emitLongTasks([{startTime: startTaskStart, duration: 2200}])
  doc.setVisibility('visible')
  now = 2600

  // Flood 70 loop stalls of 2600ms (all < 5000ms threshold, all > 2200ms `start` stall) to trigger compaction.
  for (let i = 0; i < 70; i++) {
    emitLongTasks([{startTime: 2700 + i * 3000, duration: 2600}])
  }
  now = 220_000
  trace.finishEntry()
  now += 8_000
  t.mock.timers.tick(8_000)

  const settled = trace.entrySnapshot()
  assert.equal(settled.worst.start, 2200, 'start worst must survive >64 stall compaction')
  assert.equal(settled.worst.loop, 2600)
  assert.equal(signals.length, 1, 'start >= 2000ms signal must survive compaction')
  assert.deepEqual(signals[0].opts.fingerprint, ['entry_main_thread_stall', 'start'])
  assert.equal(records[0].fields.ms, 2600)

  // Post-settlement hidden sleep must NOT inflate settledSnapshot.elapsed, while wallElapsed() advances.
  doc.setVisibility('hidden')
  now += 30_000
  assert.equal(trace.entrySnapshot().elapsed, settled.elapsed)
  assert.ok(trace.wallElapsed() >= 258_000)

  // Dispose & restart preserves page-level previousEntry (landWarm), not self-written settled mark.
  trace.dispose()
  assert.equal(visListeners, 0)
  trace.traceEntry('tour')
  assert.deepEqual(trace.previousEntry(), {mode: 'solo', phase: 'landWarm', ms: 4200})
  trace.dispose()
  assert.equal(visListeners, 0)

  // 2) Observer setup throwing must fall back to heartbeat without leaking visibility listener.
  const fallbackTrace = createEntryTrace({
    now: () => now,
    getVisibilityState: () => doc.visibilityState,
    addVisibilityListener: fn => {
      visListeners++
      doc.addEventListener('visibilitychange', fn)
      return () => {
        visListeners--
        doc.removeEventListener('visibilitychange', fn)
      }
    },
    observeLongTasks: () => { throw new Error('observer unsupported') },
    getStorage: () => null,
    markPerf: () => {},
    breadcrumb: () => {},
    record: () => {},
    captureSignal: () => {},
  })
  fallbackTrace.traceEntry('solo')
  assert.equal(fallbackTrace.entrySnapshot().source, 'heartbeat')
  assert.equal(visListeners, 1)
  fallbackTrace.dispose()
  assert.equal(visListeners, 0)
})
