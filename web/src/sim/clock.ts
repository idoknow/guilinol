/**
 * Simulation clock in milliseconds (IDOK-936, docs/replay.md).
 *
 * Advances by exactly 1000/60 ms per fixed step of the main loop, so timers inside the simulation (traffic holds)
 * expire after the same number of steps in a replay as in the live session. Before the main loop runs (Node tests,
 * tools) it falls back to `performance.now()`.
 */
let loopMs: number | undefined

export function simNowMs(): number {
  return loopMs ?? performance.now()
}

/** Called by the game loop once per fixed step. */
export function advanceSimClock(stepSeconds: number): void {
  loopMs = (loopMs ?? 0) + stepSeconds * 1000
}

// --- Replay world clock ---------------------------------------------------------------------------------------
// Buses and other timetable systems read the world clock (`worldNow()`, global-time.ts). During a replay it is
// pinned to the anchor's world time and then advances with the simulation clock, so timetables move by the same
// amount per fixed step every run. Listeners (bus fleet) resync their state when the pin is set.
let pin: {worldMs: number; simMs: number} | undefined
const pinListeners = new Set<(worldMs: number) => void>()

/** World time (ms) while a replay pins it, else undefined. */
export function pinnedWorldMs(): number | undefined {
  return pin ? pin.worldMs + simNowMs() - pin.simMs : undefined
}

/** Pin the world clock to `worldMs` from now on (replay start). */
export function pinWorldClock(worldMs: number): void {
  pin = {worldMs, simMs: simNowMs()}
  for (const listener of pinListeners) listener(worldMs)
}

/** Called with the pinned world time whenever a replay (re)starts; returns an unsubscribe function. */
export function onWorldClockPinned(listener: (worldMs: number) => void): () => void {
  pinListeners.add(listener)
  return () => pinListeners.delete(listener)
}
