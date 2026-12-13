import assert from 'node:assert/strict'
import test from 'node:test'
import {frameWindow} from '../web/src/frame-history.ts'
import {createSystemFrame} from '../web/src/system-times.ts'
import {createFrameMonitor} from '../web/src/boot/frame-monitor.ts'
import {renderTimer} from '../web/src/boot/render-timer.ts'

test('P99 用最近秩，1% Low 用慢帧耗时的算术平均再取倒数', () => {
  const w = frameWindow()
  for (let i = 1; i <= 99; i++) w.add(i * 10, 10)
  assert.equal(w.summary().low1Fps, null)
  w.add(1100, 100)
  assert.equal(w.summary().low1Fps, 10)
  for (let i = 1; i <= 99; i++) w.add(1100 + i * 10, 10)
  w.add(2290, 200)
  assert.deepEqual(w.summary(), {samples: 200, p99Ms: 10, low1Fps: 1000 / 150, maxMs: 200, over50: 2})
  w.add(2340, 50)
  assert.equal(w.summary().over50, 2)
  assert.equal(w.summary().low1Fps, 3000 / 350)
  w.add(12290, 10)
  assert.deepEqual(w.summary(), {samples: 2, p99Ms: 50, low1Fps: null, maxMs: 50, over50: 0})
  w.reset()
  for (const invalid of [0, -1, Infinity, NaN]) w.add(1, invalid)
  assert.equal(w.summary().samples, 0)
})

test('环形缓冲覆盖旧峰值', () => {
  const w = frameWindow()
  w.add(100, 100)
  for (let t = 101; t <= 4200; t++) w.add(t, 1)
  assert.deepEqual(w.summary(), {samples: 4096, low1Fps: 1000, p99Ms: 1, maxMs: 1, over50: 0})
})

function fakeGl() {
  const gl = {
    ready: false,
    disjoint: false,
    busy: false,
    lost: false,
    deleted: 0,
    made: 0,
    isContextLost: () => gl.lost,
    getExtension: () => ({GPU_DISJOINT_EXT: 1, TIME_ELAPSED_EXT: 2}),
    getParameter: () => gl.disjoint,
    getQuery: () => gl.busy,
    createQuery: () => ({id: ++gl.made}),
    beginQuery() {},
    endQuery() {},
    deleteQuery() {
      gl.deleted++
    },
    QUERY_RESULT_AVAILABLE: 3,
    getQueryParameter: (q, key) => (key === 3 ? gl.ready : q.id * 1e6),
  }
  return gl
}

test('GPU 查询积压时限流，恢复后回填原帧号，丢弃 disjoint 结果', () => {
  assert.equal(renderTimer({getExtension: () => null}, assert.fail), null)
  const gl = fakeGl()
  const results = []
  const timer = renderTimer(gl, (...r) => results.push(r))
  const draw = n => {
    timer.begin()
    timer.end(n)
  }
  for (let n = 1; n <= 8; n++) draw(n)
  assert.equal(gl.made, 6)
  gl.ready = true
  draw(9)
  assert.deepEqual(
    results,
    Array.from({length: 6}, (_, i) => [i + 1, i + 1]),
  )
  gl.disjoint = true
  draw(10)
  assert.equal(gl.made, 7)
  assert.equal(gl.deleted, 7)
  gl.disjoint = false
  gl.busy = true
  draw(11)
  assert.equal(gl.made, 7)
  gl.busy = false
  draw(12)
  gl.busy = true
  draw(13)
  assert.deepEqual(results.at(-1), [12, 8])
  assert.equal(results.length, 7)
  assert.equal(gl.deleted, 8)
  assert.equal(gl.made, 8)
  gl.lost = true
  gl.busy = false
  draw(14)
  assert.equal(gl.made, 8)
})

test('帧间任务、成批资源、前后帧、迟到的 GPU 数据和后台空档', t => {
  const emit = {}
  class Observer {
    static supportedEntryTypes = ['resource', 'longtask', 'long-animation-frame']
    constructor(callback) {
      this.callback = callback
    }
    observe({type}) {
      emit[type] = entries => this.callback({getEntries: () => entries})
    }
    disconnect() {}
  }
  const globals = {
    window: new EventTarget(),
    document: new EventTarget(),
    location: {origin: 'https://example.invalid'},
    PerformanceObserver: Observer,
  }
  for (const [name, value] of Object.entries(globals)) {
    const old = Object.getOwnPropertyDescriptor(globalThis, name)
    Object.defineProperty(globalThis, name, {value, configurable: true})
    t.after(() => {
      if (old) Object.defineProperty(globalThis, name, old)
      else delete globalThis[name]
    })
  }
  const gl = fakeGl()
  const canvas = new EventTarget()
  const m = createFrameMonitor(
    {
      domElement: canvas,
      getContext: () => gl,
      getPixelRatio: () => 2,
      info: {render: {calls: 3, triangles: 2}, memory: {geometries: 7, textures: 9}},
    },
    {loaded: new Set([1]), pending: new Set(), queuedTiles: 5},
  )
  const cpu = createSystemFrame()
  function frame(n, at) {
    m.measure(() => {})
    cpu[9] = n
    m.record(at, cpu)
  }
  frame(1, 100)
  emit.resource(
    Array.from({length: 20}, (_, i) => ({
      name: `${location.origin}/assets/${i}.js?private`,
      startTime: 101,
      duration: 50,
    })),
  )
  frame(2, 410)
  emit.longtask([
    {startTime: 120, duration: 250},
    {startTime: 10, duration: 60},
  ])
  emit['long-animation-frame']([
    {scripts: [{sourceURL: `${location.origin}/assets/example.js?v=private`, startTime: 124, duration: 210}]},
  ])
  gl.ready = true
  frame(3, 420)
  const report = m.report()
  const s = report.stalls[0]
  assert.equal(s.intervalMs, 310)
  assert.equal(s.previous.cpuMs.render, 1)
  assert.equal(s.current.cpuMs.render, 2)
  assert.equal(s.previous.gpuMs, 1)
  assert.equal(s.current.gpuMs, 2)
  assert.equal(s.overlap.length, 16)
  assert.deepEqual(
    s.overlap.filter(e => e.type === 'longtask'),
    [{type: 'longtask', startMs: 120, endMs: 370}],
  )
  assert.equal(s.overlap.at(-1).file, 'example.js')
  assert.doesNotMatch(JSON.stringify(report), /private|https:/)
  s.current.cpuMs.render = 900
  assert.equal(m.report().stalls[0].current.cpuMs.render, 2)
  document.dispatchEvent(new Event('visibilitychange'))
  frame(4, 20000)
  assert.equal(m.summary().samples, 0)
  emit.resource(
    ['/api/private', 'https://elsewhere.invalid/assets/private'].map(url => ({
      name: url.startsWith('/') ? location.origin + url : url,
      startTime: 20010,
      duration: 20,
    })),
  )
  frame(5, 20100)
  assert.equal(m.report().stalls[1].overlap.length, 2)
  assert.doesNotMatch(JSON.stringify(m.report()), /private|https:/)
  m.pause()
  frame(6, 30000)
  // 仅更新模拟时不产生样本。绘制或后续 UI 异常时，主循环清除未完成的查询。
  m.record(30100, cpu)
  assert.equal(m.summary().samples, 0)
  assert.throws(
    () =>
      m.measure(() => {
        throw new Error('draw failed')
      }),
    /draw failed/,
  )
  m.pause()
  m.measure(() => {})
  m.pause()
  frame(8, 40000)
  assert.equal(m.summary().gpuMs, null)
  assert.equal(m.report().stalls.length, 2)
  for (let i = 9; i <= 41; i++) frame(i, 40000 + 100 * (i - 8))
  assert.equal(m.report().stalls.length, 30)
  canvas.dispatchEvent(new Event('webglcontextlost'))
  assert.equal(m.report().gpuSupported, false)
  canvas.dispatchEvent(new Event('webglcontextrestored'))
  assert.equal(m.report().gpuSupported, true)
  m.dispose()
})
