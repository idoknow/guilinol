import type {WebGLRenderer} from 'three'
import {frameWindow, WINDOW_MS} from '../frame-history.ts'
import {systemFields, type SystemFrame} from '../system-times.ts'
import type {Stream} from '../stream.ts'
import {renderTimer} from './render-timer.ts'

type Signal = {type: string; startMs: number; endMs: number; file?: string}
type Draw = {
  frame: number
  startMs: number
  gpuMs: number | null
  cpuMs: Record<string, number>
  calls: number
  triangles: number
  geometries: number
  textures: number
  tiles: number
  queued: number
  pending: number
  dpr: number
}
type Stall = {atMs: number; intervalMs: number; previous: Draw; current: Draw; overlap: Signal[]}
const KEEP = 30
const overlap = (e: Signal, s: Stall) => e.startMs < s.current.startMs && e.endMs > s.previous.startMs
function associate(s: Stall, e: Signal) {
  if (!overlap(e, s)) return
  if (s.overlap.length >= 16) {
    // 资源可能成批完成，给稍后送达的主线程任务和脚本留位置。
    const i = s.overlap.findIndex(entry => entry.type === 'resource')
    if (i < 0) return
    s.overlap.splice(i, 1)
  }
  s.overlap.push(e)
}

// 只保留本站公开静态资源的文件名。其他请求只保留时间，不记录地址。
function asset(url: string) {
  if (!url.startsWith(`${location.origin}/`)) return
  const path = url.slice(location.origin.length).split(/[?#]/, 1)[0]
  if (/^\/(?:world|landmarks|assets|city-upgrade)\//.test(path)) return path.split('/').pop()?.slice(0, 96)
}

export function createFrameMonitor(renderer: WebGLRenderer, stream: Stream) {
  const windowStats = frameWindow()
  const stalls: Stall[] = []
  const recent: Signal[] = []
  const observers: PerformanceObserver[] = []
  const listeners = new AbortController()
  const options = {signal: listeners.signal}
  function signal(e: Signal) {
    // 浏览器批量投递，任务有可能在记录长帧之后才上报。
    for (const s of stalls) associate(s, e)
    if (recent.length >= 128) recent.shift()
    recent.push(e)
  }
  function observe(type: string) {
    if (typeof PerformanceObserver === 'undefined' || !PerformanceObserver.supportedEntryTypes?.includes(type)) return
    const observer = new PerformanceObserver(list => {
      for (const e of list.getEntries()) {
        if (type === 'resource') {
          const file = asset(e.name)
          signal({type, file, startMs: e.startTime, endMs: e.startTime + e.duration})
        } else if (type === 'longtask') signal({type, startMs: e.startTime, endMs: e.startTime + e.duration})
        else {
          const frame = e as PerformanceEntry & {scripts?: {sourceURL: string; startTime: number; duration: number}[]}
          for (const s of frame.scripts ?? []) {
            const file = s.sourceURL && asset(s.sourceURL)
            if (file && s.duration >= 8)
              signal({type: 'script', file, startMs: s.startTime, endMs: s.startTime + s.duration})
          }
        }
      }
    })
    observer.observe({type})
    observers.push(observer)
  }
  for (const type of ['longtask', 'long-animation-frame', 'resource']) observe(type)

  function empty(): Draw {
    return {
      frame: 0,
      startMs: 0,
      gpuMs: null,
      cpuMs: {},
      calls: 0,
      triangles: 0,
      geometries: 0,
      textures: 0,
      tiles: 0,
      queued: 0,
      pending: 0,
      dpr: 0,
    }
  }
  const previous = empty()
  const copy = (draw: Draw) => ({...draw, cpuMs: {...draw.cpuMs}})
  let lastGpuMs: number | null = null
  function result(id: number, ms: number) {
    lastGpuMs = ms
    if (previous.frame === id) previous.gpuMs = ms
    for (const item of stalls) {
      if (item.previous.frame === id) item.previous.gpuMs = ms
      if (item.current.frame === id) item.current.gpuMs = ms
    }
  }
  const connect = () => renderTimer(renderer.getContext() as WebGL2RenderingContext, result)
  let timer = connect()
  // 游戏帧号在异常后可能复用。每次尝试绘制都给出独立编号，按成功的绘制配对。
  let attempt = 0
  let drawn = 0
  function measure(draw: () => void) {
    const id = ++attempt
    drawn = 0
    timer?.begin()
    try {
      draw()
      drawn = id
    } finally {
      timer?.end(id)
    }
  }
  function pause() {
    drawn = 0
    previous.frame = 0
    lastGpuMs = null
    windowStats.reset()
    recent.length = 0
    timer?.clear()
  }
  function dispose() {
    pause()
    listeners.abort()
    for (const observer of observers) observer.disconnect()
  }
  document.addEventListener('visibilitychange', pause, options)
  renderer.domElement.addEventListener(
    'webglcontextlost',
    () => {
      pause()
      timer = null
    },
    options,
  )
  renderer.domElement.addEventListener(
    'webglcontextrestored',
    () => {
      timer = connect()
    },
    options,
  )
  window.addEventListener(
    'pagehide',
    e => {
      if (e.persisted) pause()
      else dispose()
    },
    options,
  )

  function summary() {
    return {...windowStats.summary(), gpuMs: lastGpuMs}
  }
  function record(startMs: number, systems: SystemFrame) {
    if (!drawn) return
    const frame = drawn
    drawn = 0
    // 与 PerformanceObserver 一样按实际执行时间关联。回调排队时，rAF 时间戳可能早于执行起点。
    const intervalMs = startMs - previous.startMs
    const consecutive = previous.frame > 0 && previous.frame + 1 === frame && intervalMs > 0
    const before = consecutive && intervalMs > 50 ? copy(previous) : null
    if (consecutive) windowStats.add(startMs, intervalMs)
    else windowStats.reset()
    previous.frame = frame
    previous.startMs = startMs
    previous.gpuMs = null
    for (let i = 0; i < systemFields.length; i++) previous.cpuMs[systemFields[i]] = systems[i]
    const {render, memory} = renderer.info
    previous.calls = render.calls
    previous.triangles = render.triangles
    previous.geometries = memory.geometries
    previous.textures = memory.textures
    previous.tiles = stream.loaded.size
    previous.queued = stream.queuedTiles
    previous.pending = stream.pending.size
    previous.dpr = renderer.getPixelRatio()
    if (before) {
      const item: Stall = {atMs: startMs, intervalMs, previous: before, current: copy(previous), overlap: []}
      for (const e of recent) associate(item, e)
      if (stalls.length >= KEEP) stalls.shift()
      stalls.push(item)
    }
  }
  return {
    measure,
    pause,
    dispose,
    record,
    summary,
    report: () => ({windowMs: WINDOW_MS, ...summary(), gpuSupported: !!timer, stalls: structuredClone(stalls)}),
  }
}
