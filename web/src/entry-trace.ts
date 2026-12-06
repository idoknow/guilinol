// IDOK-781: timing marks along the "enter the world" path, plus the longest main-thread stall per phase.
// Reported as a Sentry breadcrumb and attached to the WebGL watchdog report. A page iOS kills sends nothing
// itself, so the last mark is also kept in sessionStorage: the next page's `foreground-crash` signal carries it.
//
// Long tasks come from PerformanceObserver('longtask') where supported (Chromium). Safari has no
// longtask entries, so there a 100 ms heartbeat measures how late it fires instead.
import {breadcrumb, captureSignal} from './sentry'
import {record} from './telemetry'

export type EntryStall = {phase: string; at: number; ms: number}
export type EntrySnapshot = {
  mode: string
  /** Visible ms since the trace started, per mark (first occurrence only). */
  marks: Record<string, number>
  phase: string
  /** Visible ms elapsed since the trace started (excludes hidden/background intervals). */
  elapsed: number
  /** Longest stall per phase. */
  worst: Record<string, number>
  /** The few longest stalls overall, longest first. */
  stalls: EntryStall[]
  source: 'longtask' | 'heartbeat'
}

export const STALL_MS = 200
/** Entry-blocking phases (`start`, `firstFrame`, `landWarm`, ...) alert Sentry at >= 2000 ms. */
export const SIGNAL_MS = 2000
/** Post-entry phases (`loop`, `playable`, `settled`) raise the Sentry signal threshold to filter minor streaming/GC bumps. */
export const POST_ENTRY_SIGNAL_MS = 5000
export const POST_ENTRY_PHASES: ReadonlySet<string> = new Set(['loop', 'playable', 'settled'])
const KEEP = 6
const TAIL_MS = 8000
const HEARTBEAT_MS = 100
const MAX_HIDDEN_RANGES = 128

export function signalThresholdForPhase(phase: string): number {
  return POST_ENTRY_PHASES.has(phase) ? POST_ENTRY_SIGNAL_MS : SIGNAL_MS
}

const LAST = 'glol.entryLast'
export type LastEntry = {mode: string; phase: string; ms: number}

export type LongTaskEntry = {startTime: number; duration: number}

export interface EntryTraceDeps {
  now?: () => number
  getVisibilityState?: () => DocumentVisibilityState | string
  addVisibilityListener?: (listener: () => void) => () => void
  observeLongTasks?: (onEntries: (entries: ReadonlyArray<LongTaskEntry>) => void) => (() => void) | null
  setInterval?: (fn: () => void, ms: number) => unknown
  clearInterval?: (id: unknown) => void
  setTimeout?: (fn: () => void, ms: number) => unknown
  clearTimeout?: (id: unknown) => void
  getStorage?: () => Pick<Storage, 'getItem' | 'setItem'> | null
  markPerf?: (name: string) => void
  breadcrumb?: typeof breadcrumb
  captureSignal?: typeof captureSignal
  record?: typeof record
}

export interface EntryTraceController {
  previousEntry(): LastEntry | null
  traceEntry(playMode: string): void
  traceMark(name: string): void
  entrySnapshot(): EntrySnapshot | null
  finishEntry(): void
  dispose(): void
}

function defaultObserveLongTasks(onEntries: (entries: ReadonlyArray<LongTaskEntry>) => void): (() => void) | null {
  const Observer = typeof PerformanceObserver !== 'undefined' ? PerformanceObserver : undefined
  const types = Observer?.supportedEntryTypes ?? []
  if (!Observer || !types.includes('longtask')) return null
  const observer = new Observer(list => {
    onEntries(list.getEntries() as unknown as ReadonlyArray<LongTaskEntry>)
  })
  observer.observe({type: 'longtask'})
  return () => observer.disconnect()
}

function defaultAddVisibilityListener(listener: () => void): () => void {
  const doc = typeof document !== 'undefined' ? document : undefined
  if (!doc || typeof doc.addEventListener !== 'function') return () => {}
  doc.addEventListener('visibilitychange', listener)
  return () => doc.removeEventListener?.('visibilitychange', listener)
}

export function createEntryTrace(deps: EntryTraceDeps = {}): EntryTraceController {
  const getNow = () => (deps.now ? deps.now() : performance.now())
  const isVisible = () => {
    const state = deps.getVisibilityState
      ? deps.getVisibilityState()
      : (typeof document !== 'undefined' ? document.visibilityState : 'visible')
    return state === 'visible'
  }
  const attachVisibility = (listener: () => void) =>
    deps.addVisibilityListener ? deps.addVisibilityListener(listener) : defaultAddVisibilityListener(listener)
  const startLongTaskObserver = (onEntries: (entries: ReadonlyArray<LongTaskEntry>) => void) =>
    deps.observeLongTasks !== undefined ? deps.observeLongTasks(onEntries) : defaultObserveLongTasks(onEntries)
  const armInterval = (fn: () => void, ms: number) =>
    deps.setInterval ? deps.setInterval(fn, ms) : globalThis.setInterval(fn, ms)
  const disarmInterval = (id: unknown) => {
    if (deps.clearInterval) deps.clearInterval(id)
    else globalThis.clearInterval(id as ReturnType<typeof setInterval>)
  }
  const armTimeout = (fn: () => void, ms: number) =>
    deps.setTimeout ? deps.setTimeout(fn, ms) : globalThis.setTimeout(fn, ms)
  const disarmTimeout = (id: unknown) => {
    if (deps.clearTimeout) deps.clearTimeout(id)
    else globalThis.clearTimeout(id as ReturnType<typeof setTimeout>)
  }
  const readStorage = () =>
    deps.getStorage !== undefined ? deps.getStorage() : (typeof sessionStorage !== 'undefined' ? sessionStorage : null)
  const perfMark = (name: string) => {
    if (deps.markPerf) {
      deps.markPerf(name)
      return
    }
    if (typeof performance !== 'undefined' && typeof performance.mark === 'function') {
      try { performance.mark(name) } catch { /* old Safari */ }
    }
  }
  const emitBreadcrumb = (category: string, data?: Record<string, unknown>) =>
    (deps.breadcrumb ?? breadcrumb)(category, data)
  const emitSignal = (message: string, context?: Record<string, unknown>, options?: Parameters<typeof captureSignal>[2]) =>
    (deps.captureSignal ?? captureSignal)(message, context, options)
  const emitRecord = (kind: string, fields: Record<string, string | number>) =>
    (deps.record ?? record)(kind, fields)

  let previous: LastEntry | null = null
  let startedAt = -1
  let traceId = 0
  let mode = ''
  let phase = 'idle'
  let finished = false
  const marks = new Map<string, number>()
  /** [phase, visibleAt, duration] for every stall over STALL_MS. */
  let stalls: [string, number, number][] = []
  let stop: (() => void) | undefined
  let source: EntrySnapshot['source'] = 'heartbeat'

  let hiddenSince: number | null = null
  let hiddenRanges: [number, number][] = []
  let evictedHiddenMs = 0
  let heartbeatLast: number | null = null
  let tailState: {
    traceId: number
    remainingMs: number
    segmentStart: number | null
    timer: unknown
  } | null = null

  function remember(ms: number) {
    try { readStorage()?.setItem(LAST, JSON.stringify({mode, phase, ms})) } catch { /* storage blocked */ }
  }

  function recordHiddenRange(start: number, end: number) {
    const s = Math.max(startedAt, start)
    const e = Math.max(s, end)
    if (e <= s) return
    hiddenRanges.push([s, e])
    if (hiddenRanges.length > MAX_HIDDEN_RANGES) {
      const oldest = hiddenRanges.shift()!
      evictedHiddenMs += oldest[1] - oldest[0]
    }
  }

  function hiddenMsUntil(t: number): number {
    if (startedAt < 0 || t <= startedAt) return 0
    let hidden = evictedHiddenMs
    for (const [s, e] of hiddenRanges) {
      if (t <= s) break
      hidden += Math.min(t, e) - s
    }
    if (hiddenSince !== null && t > hiddenSince) {
      hidden += t - Math.max(startedAt, hiddenSince)
    }
    return hidden
  }

  function visibleElapsed(t: number): number {
    if (startedAt < 0) return 0
    return Math.max(0, Math.round(t - startedAt - hiddenMsUntil(t)))
  }

  function overlapsHidden(start: number, end: number): boolean {
    if (hiddenSince !== null && end > hiddenSince) return true
    for (const [s, e] of hiddenRanges) {
      if (end > s && start < e) return true
    }
    return false
  }

  function discardAccumulatingWindow(nextBaseline: number | null = null) {
    heartbeatLast = nextBaseline
  }

  function pauseTailTimer(now: number) {
    if (!tailState) return
    if (tailState.segmentStart !== null) {
      tailState.remainingMs = Math.max(0, tailState.remainingMs - Math.max(0, now - tailState.segmentStart))
      tailState.segmentStart = null
    }
    if (tailState.timer !== undefined) {
      disarmTimeout(tailState.timer)
      tailState.timer = undefined
    }
  }

  function resumeTailTimer(now: number) {
    if (!tailState || finished || tailState.traceId !== traceId) return
    if (!isVisible() || hiddenSince !== null) return
    if (tailState.timer !== undefined) return
    tailState.segmentStart = now
    const waitMs = Math.max(0, tailState.remainingMs)
    const expectedId = tailState.traceId
    tailState.timer = armTimeout(() => {
      if (!tailState || tailState.traceId !== expectedId || finished) return
      tailState.timer = undefined
      const t = getNow()
      if (!syncVisibility(t)) return
      if (tailState.segmentStart !== null) {
        tailState.remainingMs = Math.max(0, tailState.remainingMs - Math.max(0, t - tailState.segmentStart))
        tailState.segmentStart = null
      }
      if (tailState.remainingMs > 0) {
        resumeTailTimer(t)
        return
      }
      finalizeEntry(t)
    }, waitMs)
  }

  function syncVisibility(now: number): boolean {
    if (!isVisible()) {
      if (hiddenSince === null) {
        hiddenSince = now
        discardAccumulatingWindow(null)
        pauseTailTimer(now)
      }
      return false
    }
    if (hiddenSince !== null) {
      recordHiddenRange(hiddenSince, now)
      hiddenSince = null
      // Returning to foreground discards any unclosed interval that spanned the hidden transition.
      discardAccumulatingWindow(now)
      resumeTailTimer(now)
    }
    return true
  }

  function phaseAt(visibleAt: number): string {
    let current = 'start'
    let best = -Infinity
    for (const [name, at] of marks) if (at <= visibleAt && at >= best) { best = at; current = name }
    return current
  }

  function note(start: number, duration: number) {
    if (duration < STALL_MS || startedAt < 0 || finished) return
    if (!isVisible() || hiddenSince !== null) return
    const end = start + duration
    if (end <= startedAt) return
    if (overlapsHidden(start, end)) return
    const visibleAt = visibleElapsed(start)
    stalls.push([phaseAt(visibleAt), visibleAt, Math.round(duration)])
    if (stalls.length > 64) stalls = stalls.sort((a, b) => b[2] - a[2]).slice(0, 32)
  }

  function observe(): () => void {
    const unlistenVis = attachVisibility(() => { syncVisibility(getNow()) })
    const stopLongTasks = startLongTaskObserver(entries => {
      if (!syncVisibility(getNow())) return
      for (const entry of entries) note(entry.startTime, entry.duration)
    })
    if (stopLongTasks) {
      source = 'longtask'
      return () => {
        stopLongTasks()
        unlistenVis()
      }
    }
    source = 'heartbeat'
    heartbeatLast = isVisible() ? getNow() : null
    const timer = armInterval(() => {
      const now = getNow()
      const wasHidden = hiddenSince !== null
      if (!syncVisibility(now)) return
      if (wasHidden || heartbeatLast === null) {
        heartbeatLast = now
        return
      }
      note(heartbeatLast + HEARTBEAT_MS, now - heartbeatLast - HEARTBEAT_MS)
      heartbeatLast = now
    }, HEARTBEAT_MS)
    if (typeof (timer as {unref?: () => void})?.unref === 'function') {
      (timer as {unref: () => void}).unref()
    }
    return () => {
      disarmInterval(timer)
      unlistenVis()
    }
  }

  function traceMarkAt(name: string, now: number) {
    if (startedAt < 0 || finished || marks.has(name)) return
    const ms = visibleElapsed(now)
    marks.set(name, ms)
    phase = name
    remember(ms)
    perfMark(`glol:entry:${name}`)
  }

  function snapshotAt(now: number): EntrySnapshot | null {
    if (startedAt < 0) return null
    const worst: Record<string, number> = {}
    for (const [name, , ms] of stalls) worst[name] = Math.max(worst[name] ?? 0, ms)
    return {
      mode,
      marks: Object.fromEntries(marks),
      phase,
      elapsed: visibleElapsed(now),
      worst,
      stalls: [...stalls].sort((a, b) => b[2] - a[2]).slice(0, KEEP).map(([name, at, ms]) => ({phase: name, at, ms})),
      source,
    }
  }

  function stopActive() {
    if (tailState) {
      if (tailState.timer !== undefined) disarmTimeout(tailState.timer)
      tailState = null
    }
    stop?.()
    stop = undefined
    heartbeatLast = null
  }

  function finalizeEntry(now: number) {
    if (startedAt < 0 || finished) return
    traceMarkAt('settled', now)
    finished = true
    tailState = null
    stop?.()
    stop = undefined
    const snapshot = snapshotAt(now)
    if (!snapshot) return
    emitBreadcrumb('entryTrace', {...snapshot, stalls: snapshot.stalls.map(s => `${s.phase}@${s.at}:${s.ms}`).join(' ')})
    const sorted = [...stalls].sort((a, b) => b[2] - a[2])
    const worst = sorted[0]
    // IDOK-846: every entry, stalled or not, so each platform has a denominator (release canary compares builds).
    emitRecord('entryStall', {
      ms: worst ? worst[2] : 0,
      total: snapshot.stalls.reduce((sum, s) => sum + s.ms, 0),
      phase: worst ? worst[0] : 'none',
    })
    const signalStall = sorted.find(([stallPhase, , ms]) => ms >= signalThresholdForPhase(stallPhase))
    if (signalStall) {
      emitSignal('entry_main_thread_stall', {...snapshot}, {fingerprint: ['entry_main_thread_stall', signalStall[0]]})
    }
  }

  return {
    previousEntry() { return previous },
    traceEntry(playMode: string) {
      stopActive()
      if (startedAt < 0) try { previous = JSON.parse(readStorage()?.getItem(LAST) ?? 'null') } catch { previous = null }
      traceId++
      const now = getNow()
      startedAt = now
      mode = playMode
      phase = 'start'
      finished = false
      hiddenRanges = []
      evictedHiddenMs = 0
      hiddenSince = isVisible() ? null : now
      marks.clear()
      marks.set('start', 0)
      remember(0)
      stalls = []
      try { stop = observe() } catch { stop = undefined }
      perfMark('glol:entry:start')
    },
    traceMark(name: string) {
      if (startedAt < 0 || finished || marks.has(name)) return
      const now = getNow()
      syncVisibility(now)
      traceMarkAt(name, now)
    },
    entrySnapshot() {
      const now = getNow()
      if (startedAt >= 0 && !finished) syncVisibility(now)
      return snapshotAt(now)
    },
    finishEntry() {
      if (startedAt < 0 || finished || tailState !== null) return
      const now = getNow()
      syncVisibility(now)
      traceMarkAt('playable', now)
      tailState = {traceId, remainingMs: TAIL_MS, segmentStart: null, timer: undefined}
      resumeTailTimer(now)
    },
    dispose() {
      stopActive()
      startedAt = -1
      finished = true
    },
  }
}

const shared = createEntryTrace()

/** Where the previous page in this tab had got to (only meaningful when the crash guard says it died). */
export function previousEntry(): LastEntry | null { return shared.previousEntry() }

/** Starts (or restarts, on a second entry in the same page) the trace. */
export function traceEntry(playMode: string) { shared.traceEntry(playMode) }

/** Marks the start of a phase of the entry. No-op when no entry is being traced. */
export function traceMark(name: string) { shared.traceMark(name) }

export function entrySnapshot(): EntrySnapshot | null { return shared.entrySnapshot() }

/** Called once the player can move: keeps watching a little longer, then reports and stops. */
export function finishEntry() { shared.finishEntry() }

/** Stops active observers/timers without emitting telemetry (used in tests or cancelled entry). */
export function disposeEntryTrace() { shared.dispose() }

declare global {
  interface Window { __entryTrace?: () => EntrySnapshot | null }
}
if (typeof window !== 'undefined') window.__entryTrace = entrySnapshot
