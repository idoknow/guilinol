/**
 * Seeded random numbers for simulation (IDOK-936, AGENTS.md rule 8, docs/replay.md).
 *
 * One session seed, split into named streams so systems do not shift each other's sequences:
 * `traffic` (vehicles, spawns, per-cell graphs as `traffic:<cell>`), `crowd` (pedestrians, riders, appearance),
 * `weather`, `missions` (duty, slips, bus seats). Any other name gets its own stream too.
 *
 * `simRandom.stream(name)` returns a live `() => number` in [0, 1). `simRandom.reseed(seed)` rewinds every
 * stream, including ones handed out earlier, so a replay can start from the recorded seed without rebuilding systems.
 * Pure visual or audio jitter may keep `Math.random()`, marked with a `rng:visual` / `rng:audio` / `rng:id` comment
 * (`npm run check:random`).
 */

export type SimStream = 'traffic' | 'crowd' | 'weather' | 'missions' | (string & {})

const DEFAULT_SEED = 0x6c6f6c67 // 'glol' — tests and modules used before main.ts picks the session seed

/** FNV-1a over the name, mixed with the seed: independent 32-bit start state per stream. */
export function streamState(seed: number, name: string): number {
  let h = (0x811c9dc5 ^ (seed >>> 0)) >>> 0
  for (let i = 0; i < name.length; i++) h = Math.imul(h ^ name.charCodeAt(i), 16777619) >>> 0
  // splitmix-style finaliser so near seeds do not give near states
  h = Math.imul(h ^ (h >>> 16), 0x85ebca6b) >>> 0
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35) >>> 0
  return (h ^ (h >>> 16)) >>> 0
}

/** mulberry32: 32-bit state, period 2^32, enough for gameplay rolls. */
export function nextMulberry(cell: {s: number}): number {
  let t = (cell.s = (cell.s + 0x6d2b79f5) >>> 0)
  t = Math.imul(t ^ (t >>> 15), t | 1)
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296
}

/** Standalone seeded generator, for code that owns its own sequence (tests, fixtures). */
export function seededRandom(seed: number, name = ''): () => number {
  const cell = {s: streamState(seed, name)}
  return () => nextMulberry(cell)
}

function createSimRandom() {
  let seed = DEFAULT_SEED
  const cells = new Map<string, {s: number; draws: number}>()
  const cell = (name: string) => {
    let c = cells.get(name)
    if (!c) cells.set(name, c = {s: streamState(seed, name), draws: 0})
    return c
  }
  return {
    get seed() { return seed },
    /** Restart every stream from `value`. Call before the systems that draw from it start their run. */
    reseed(value: number) {
      seed = value >>> 0
      for (const [name, c] of cells) { c.s = streamState(seed, name); c.draws = 0 }
    },
    stream(name: SimStream): () => number {
      const c = cell(name)
      return () => { c.draws++; return nextMulberry(c) }
    },
    /** Current state of every stream; `restore` rewinds to it (replay anchors, docs/replay.md). */
    snapshot(): {seed: number; streams: Record<string, number>} {
      const streams: Record<string, number> = {}
      for (const [name, c] of cells) streams[name] = c.s
      return {seed, streams}
    },
    restore(snap: {seed: number; streams: Record<string, number>}) {
      seed = snap.seed >>> 0
      for (const [name, c] of cells) { c.s = snap.streams[name] ?? streamState(seed, name); c.draws = 0 }
      for (const [name, s] of Object.entries(snap.streams)) if (!cells.has(name)) cells.set(name, {s: s >>> 0, draws: 0})
    },
    /** Draw counts per stream since the last reseed; replay compares these to spot divergence early. */
    draws(): Record<string, number> {
      const out: Record<string, number> = {}
      for (const [name, c] of cells) out[name] = c.draws
      return out
    },
  }
}

export const simRandom = createSimRandom()

/** A fresh session seed from the browser's CSPRNG (not reproducible on purpose; it is recorded instead). */
export function freshSeed(): number {
  const buf = new Uint32Array(1)
  globalThis.crypto?.getRandomValues?.(buf)
  return buf[0] || (Date.now() >>> 0)
}
