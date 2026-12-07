// IDOK-399 — single source of truth for intersection signals.
//
// Every consumer (street traffic sim, duty-zone sim, signal-head visuals, gameplay rules,
// verify probes) resolves a light from the same two things:
//   1. a compiled `SignalPlan` built from `graph.signals` (fixed-time phases per node), and
//   2. the one `citySignalClock`, in seconds.
// Nothing else may keep its own cycle arithmetic or its own signal timer.
//
// The module is pure TypeScript with no three.js or DOM dependency, so node tests import it directly.

import {
  DEFAULT_ALL_RED_SEC,
  createSignalPlan,
  type SignalColor,
  type SignalGroupPlan,
  type SignalLegacyState,
  type SignalPhaseSpec,
  type SignalPlanSet,
  type SignalSpec,
  type SignalStateFull,
} from '../../../lib/traffic-core/signals.mjs'

export {DEFAULT_ALL_RED_SEC}
export type {SignalColor, SignalPhaseSpec, SignalSpec, SignalStateFull}

/** Which phase a signal node is serving, and for how long (legacy summary; see `heads` for every head). */
export type SignalState = SignalLegacyState

/**
 * Signal programmes for a set of nodes. The arithmetic lives in `lib/traffic-core/signals.mjs`
 * (shared with rt, the API server and node tests); this class only keeps the browser-side API.
 * Lookups allocate nothing.
 */
export class SignalPlan {
  private readonly set: SignalPlanSet

  constructor(specs?: Iterable<SignalSpec | SignalGroupPlan>) {
    this.set = createSignalPlan(specs ?? [])
  }

  /** Registers signals; a node already present keeps its first programme. Returns how many were new. */
  add(specs: Iterable<SignalSpec | SignalGroupPlan>): number {
    return this.set.add(specs)
  }

  get size(): number {
    return this.set.size
  }

  has(node: number): boolean {
    return this.set.has(node)
  }

  spec(node: number): SignalSpec | undefined {
    return this.set.spec(node) as SignalSpec | undefined
  }

  nodeIds(): IterableIterator<number> {
    return this.set.nodeIds()
  }

  /**
   * Active phase at `time` (seconds). Returns a shared scratch object unless `out` is given:
   * read it before the next call, or pass your own `out` to keep it.
   */
  state(node: number, time: number, out?: SignalState): SignalState | null {
    return this.set.state(node, time, out)
  }

  /** Colour a lane arriving at `node` sees at `time`; `null` when the node has no signal. */
  color(node: number, lane: number, time: number): SignalColor | null {
    return this.set.color(node, lane, time)
  }

  /** Pedestrian light walking along (dx, dz): green, flash (finish, do not start), red; `null` = no crosswalk that way. */
  pedestrian(node: number, dx: number, dz: number, time: number): 'green' | 'flash' | 'red' | null {
    return this.set.pedestrian(node, dx, dz, time)
  }

  /** Every head of the node's junction (round, arrows, pedestrian) with colour and seconds left. */
  heads(node: number, time: number, out?: SignalStateFull): SignalStateFull | null {
    return this.set.heads(node, time, out)
  }
}

/**
 * The one signal clock, in seconds.
 *
 * Several systems tick at their own pace (street sim, duty-zone sim, signal visuals when no sim
 * is loaded). Each takes a `SignalDriver` with a rank and offers its frame `dt` once per frame;
 * the clock accepts time only from the highest-ranked driver that is still ticking, so it never
 * runs fast and never stops while anything is on screen. Arbitration is by call order alone
 * (no wall clock), so tests and headless fast-forward stay deterministic.
 */
export class SignalClock {
  private value = 0
  /**
   * World time in seconds (IDOK-1161). The client sets this to the server-synced world clock
   * (`worldNow() / 1000`), so every mode — online, offline, tour, verify — reads the same lights.
   * Without a source (node tests) the clock is driven by `SignalDriver`s as before.
   */
  source: (() => number) | null = null

  /** Seconds. Signal offsets from the world data are added on top of this. */
  get now(): number {
    return this.source ? this.source() : this.value
  }

  set now(value: number) {
    this.value = value
  }

  /** Bumped on every accepted advance. */
  revision = 0
  /** Rank of the driver that last moved the clock. */
  lastRank = Infinity

  driver(rank: number): SignalDriver {
    return new SignalDriver(this, rank)
  }

  reset(now = 0): void {
    this.now = now
    this.revision = 0
    this.lastRank = Infinity
  }
}

/** Lower rank wins. A driver yields on any frame where a better-ranked driver moved the clock. */
export const SIGNAL_DRIVER_RANK = {street: 0, duty: 1, visual: 2} as const

export class SignalDriver {
  readonly rank: number
  private readonly clock: SignalClock
  private seen: number

  constructor(clock: SignalClock, rank: number) {
    this.clock = clock
    this.rank = rank
    this.seen = clock.revision
  }

  /**
   * Offers `dt` seconds; call once per frame. Returns whether the clock moved. It does not when a
   * better-ranked driver advanced the clock since this driver's previous call.
   */
  advance(dt: number): boolean {
    const {clock} = this
    const yielded = clock.revision !== this.seen && clock.lastRank < this.rank
    if (!yielded && dt > 0 && Number.isFinite(dt)) {
      clock.now += dt
      clock.revision++
      clock.lastRank = this.rank
    }
    this.seen = clock.revision
    return !yielded
  }
}

export const citySignalClock = new SignalClock()

/** Every signal seen in loaded road cells. Visuals and gameplay read lights from here. */
export const citySignals = new SignalPlan()

/** Colour for a lane at a signalised node right now; `null` when the node is not loaded. */
export function citySignalColor(node: number, lane: number): SignalColor | null {
  return citySignals.color(node, lane, citySignalClock.now)
}

/** Active phase at a signalised node right now; `null` when the node is not loaded. */
export function citySignalState(node: number, out?: SignalState): SignalState | null {
  return citySignals.state(node, citySignalClock.now, out)
}

/** Lens colours (sRGB hex), lit and dark. Every signal head in town uses these, so they all match. */
export const SIGNAL_LENS_HEX = {
  red: {lit: 0xff3b30, off: 0x281414},
  yellow: {lit: 0xffc53d, off: 0x262010},
  green: {lit: 0x25e07d, off: 0x10261b},
} as const
