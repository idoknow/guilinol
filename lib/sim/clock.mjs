import {TICK_MS} from './tuning.mjs'

/** Pure, fixed-step clock. It owns no timer and no hidden background work. */
export function createFixedTickClock({now = Date.now(), tickMs = TICK_MS, maxCatchUp = 4} = {}) {
  if (!Number.isFinite(now) || now < 0) throw new TypeError('now must be a finite non-negative timestamp')
  if (!Number.isFinite(tickMs) || tickMs <= 0) throw new TypeError('tickMs must be positive')
  if (!Number.isSafeInteger(maxCatchUp) || maxCatchUp < 1 || maxCatchUp > 1024) {
    throw new TypeError('maxCatchUp must be in 1..1024')
  }
  let next = Math.floor(now / tickMs) + 1
  let lastNow = now
  let skippedTotal = 0
  const backlog = at => Math.max(0, (Math.floor(at / tickMs) - next + 1) * tickMs)

  function advance(at) {
    if (!Number.isFinite(at) || at < 0) throw new TypeError('now must be a finite non-negative timestamp')
    if (at < lastNow) return {ticks: [], skipped: 0, skippedTotal, backlogMs: backlog(lastNow)}
    lastNow = at
    const available = Math.floor(at / tickMs) - next + 1
    if (available <= 0) return {ticks: [], skipped: 0, skippedTotal, backlogMs: 0}
    const count = Math.min(available, maxCatchUp)
    const ticks = Array.from({length: count}, (_, index) => next + index)
    next += count
    const skipped = Math.max(0, available - count)
    if (skipped) {
      skippedTotal += skipped
      // Discard excess wall-clock debt explicitly instead of starving the event
      // loop forever. The count is exported so operators can see degradation.
      next = Math.floor(at / tickMs) + 1
    }
    return {ticks, skipped, skippedTotal, backlogMs: backlog(at)}
  }

  return {
    advance,
    stats: () => ({nextTick: next, lastNow, skippedTotal, backlogMs: backlog(lastNow), nextTickInMs: Math.max(0, next * tickMs - lastNow)}),
  }
}
