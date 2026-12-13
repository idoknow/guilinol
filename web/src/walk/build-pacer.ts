/**
 * Paced character builds. A street passer-by used to be built in one block (20–80 ms on a phone); the builders in
 * character.ts / outfits.ts are now step chains (generators: the work between two `yield`s is one step), and a
 * paced chain runs from the main loop's `npc` update with a small time budget per frame. The model only reaches the
 * scene after the last step, so nothing half-built is ever drawn (the crowd keeps the batch figure until then).
 *
 * The queue is pumped by `pumpPacedBuilds()` in main.ts. When the loop is not running (loading, pause, a replay
 * holding frames, a hidden tab) steps would wait for ever, so a chain then runs whole as before: at once when it is
 * queued, or from a slow watchdog timer if the loop stopped after it was queued. No loop of its own.
 */

/** A pump starts no new step once it has spent this long (it always runs one): on a slow phone that is one step a frame. */
const FRAME_BUDGET_MS = 0.5
/** The main loop counts as stopped when it has not pumped for this long. */
const STALE_MS = 500
/** How often the watchdog looks for a stopped loop while steps are queued. */
const WATCHDOG_MS = 250

type Steps<T> = Iterator<unknown, T>
interface Job {
  steps: Steps<unknown>
  resolve(value: unknown): void
  reject(error: unknown): void
}

const queue: Job[] = []
let lastPump = -Infinity
let watchdog: ReturnType<typeof setTimeout> | undefined
/** Open withoutPacing() scopes: while any is open every chain runs whole. */
let unpaced = 0

/** Runs a step chain to the end right now: the unpaced path of every builder. */
export function drain<T>(steps: Steps<T>): T {
  for (;;) {
    const next = steps.next()
    if (next.done) return next.value
  }
}

/** Queues a step chain for the main loop; resolves with its result after the last step. */
export function runPaced<T>(steps: Steps<T>): Promise<T> {
  if (unpaced || performance.now() - lastPump > STALE_MS) {
    try {
      return Promise.resolve(drain(steps))
    } catch (error) {
      return Promise.reject(error)
    }
  }
  return new Promise<T>((resolve, reject) => {
    queue.push({steps, resolve: resolve as (value: unknown) => void, reject})
    arm()
  })
}

/**
 * Turns pacing off until `work` settles: queued chains finish now and new ones run whole, as before pacing.
 * For callers that wait on every template at once (the perf / verify route setup), which would otherwise take seconds.
 */
export async function withoutPacing<T>(work: () => Promise<T>): Promise<T> {
  unpaced++
  try {
    finishAll()
    return await work()
  } finally {
    unpaced--
  }
}

/** Runs every queued chain to its end, oldest first. */
function finishAll() {
  while (queue.length) {
    const job = queue[0]
    while (!advance(job));
    queue.shift()
  }
}

/** Runs one step of `job`; true once the job has finished (resolved or rejected). */
function advance(job: Job): boolean {
  try {
    const next = job.steps.next()
    if (!next.done) return false
    job.resolve(next.value)
  } catch (error) {
    job.reject(error)
  }
  return true
}

/** Main loop, once per frame: runs queued steps, oldest chain first, until the budget is spent. */
export function pumpPacedBuilds(budgetMs = FRAME_BUDGET_MS) {
  const start = performance.now()
  lastPump = start
  while (queue.length) {
    if (advance(queue[0])) queue.shift()
    if (performance.now() - start >= budgetMs) break
  }
}

function arm() {
  if (watchdog !== undefined || !queue.length) return
  watchdog = setTimeout(() => {
    watchdog = undefined
    if (performance.now() - lastPump > STALE_MS) finishAll()
    arm()
  }, WATCHDOG_MS)
}
