// IDOK-925: per-system frame timing. Every frame the main loop wraps each system in `begin(name)` / `end(token)`;
// the time a nested system spends is subtracted from its parent, so the numbers are exclusive and add up to
// `main` (the whole animate() call) minus untracked glue. Budgets live in docs/perf-budget.md.
//
// Cost: two performance.now() calls per span, about 20 spans per frame. Safari clamps performance.now() to 1 ms
// outside cross-origin isolation, so on iOS a single frame reads 0 or 1 ms per system; the 10 s p95 is still useful
// because it is taken over ~300 frames.

export const SYSTEMS = ['render', 'physics', 'player', 'traffic', 'npc', 'stream', 'gameplay', 'ui', 'env', 'main'] as const
export type SystemName = typeof SYSTEMS[number]

/** Short Chinese labels for the ?debug panel. */
export const SYSTEM_LABELS: Record<SystemName, string> = {
  render: '渲染提交', physics: '物理', player: '角色/载具', traffic: '交通', npc: '行人/NPC',
  stream: '流式加载', gameplay: '玩法', ui: 'HUD/界面', env: '环境', main: '主循环合计',
}

const count = SYSTEMS.length
const index = Object.fromEntries(SYSTEMS.map((name, i) => [name, i])) as Record<SystemName, number>
/** Exclusive ms spent in each system during the current frame. */
const current = new Float64Array(count)
/** Last completed frame, for the debug overlay. */
export const lastFrame = new Float64Array(count)
/** Smoothed (EMA) values for a readable overlay. */
export const smoothed = new Float64Array(count)

// Span stack: system index and start time; `child` collects the time of nested spans so the parent can subtract it.
const stackSystem = new Int8Array(32)
const stackStart = new Float64Array(32)
const stackChild = new Float64Array(32)
let depth = 0

/** Opens a span and returns its depth token; pair with end(). Spans nest; a span left open is closed by endFrame(). */
export function begin(name: SystemName): number {
  if (depth >= stackSystem.length) return -1
  stackSystem[depth] = index[name]
  stackStart[depth] = performance.now()
  stackChild[depth] = 0
  return depth++
}

export function end(token: number) {
  if (token < 0 || token >= depth) return
  const now = performance.now()
  // Close any span the caller forgot (an early return inside the measured block) together with this one.
  while (depth > token) {
    depth--
    const total = now - stackStart[depth]
    current[stackSystem[depth]] += Math.max(0, total - stackChild[depth])
    if (depth > 0) stackChild[depth - 1] += total
  }
}

/** Wraps a call in a span; returns its result. Prefer begin/end in the hot loop to avoid the closure. */
export function measure<T>(name: SystemName, run: () => T): T {
  const token = begin(name)
  try { return run() } finally { end(token) }
}

// Window samples for telemetry: one row of per-system ms per rendered frame, capped like the frame-time buffer.
const WINDOW_CAP = 4000
let windowFrames = 0
const windowSamples: Float64Array[] = SYSTEMS.map(() => new Float64Array(WINDOW_CAP))

/** Ends the frame: records `mainMs` as the total and moves the per-system numbers into the window. */
export function endFrame(mainMs: number, sample = true) {
  if (depth) end(0)
  current[index.main] = mainMs
  for (let i = 0; i < count; i++) {
    lastFrame[i] = current[i]
    smoothed[i] = smoothed[i] ? smoothed[i] * 0.9 + current[i] * 0.1 : current[i]
    if (sample && windowFrames < WINDOW_CAP) windowSamples[i][windowFrames] = current[i]
    current[i] = 0
  }
  if (sample && windowFrames < WINDOW_CAP) windowFrames++
}

/** Starts a frame: drops spans left open by a frame that threw, and time recorded outside the loop (a teleport's
 *  physics step), so each frame only counts its own systems. */
export function startFrame() {
  depth = 0
  current.fill(0)
}

/** p95 of each system over the frames since the last call, rounded to 0.1 ms; undefined when no frames ran. */
export function takeWindow(): Record<SystemName, number> | undefined {
  if (!windowFrames) return undefined
  const out = {} as Record<SystemName, number>
  const rank = Math.max(0, Math.ceil(windowFrames * 0.95) - 1)
  for (let i = 0; i < count; i++) {
    const sorted = windowSamples[i].slice(0, windowFrames).sort()
    out[SYSTEMS[i]] = Math.round(sorted[rank] * 10) / 10
  }
  windowFrames = 0
  return out
}

/** ?debug overlay: one row per system with this frame's smoothed ms and the budget share. Returns the refresh call. */
export function mountFrameBudgetPanel(): () => void {
  const panel = document.createElement('pre')
  panel.className = 'frame-budget'
  panel.setAttribute('aria-hidden', 'true')
  document.body.append(panel)
  return () => {
    panel.textContent = SYSTEMS.map((name, i) => `${SYSTEM_LABELS[name].padEnd(5, '　')} ${smoothed[i].toFixed(1).padStart(5)}`).join('\n')
  }
}
