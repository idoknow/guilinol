/**
 * Input recording and deterministic replay (IDOK-936, docs/replay.md).
 *
 * The tape sits between the browser and the game: every frame it stores the frame time handed to the main loop and
 * every input the player system consumed — the movement sample (`walkInput.read`), vehicle controls
 * (`readRideControls`), camera drags/zoom and key presses. Replay feeds exactly those values back, so with the same
 * build, world pack and seed the simulation takes the same path.
 *
 * Recording is always on and keeps the last ~60 s: an anchor (player pose, vehicle, sky, step-clock phase and the
 * seeded random streams) is taken every 10 s, and frames older than the anchor that still covers 60 s are dropped.
 */
import {simRandom} from './random'

export const REPLAY_FORMAT = 'glol.replay'
export const REPLAY_VERSION = 1
/** Seconds kept in the rolling recording. */
export const REPLAY_WINDOW_S = 60
/** Seconds between anchors; a replay can only start on an anchor. */
export const REPLAY_ANCHOR_S = 10

export interface ReplayStart {
  x: number; y: number; z: number
  yaw: number; pitch: number
  /** 'foot' | 'bike' | 'bicycle' | 'car' | 'boat'. Replay starts on foot; see docs/replay.md limits. */
  vehicle: string
  hour: number; weather: string
  /** World clock (ms, `worldNow()`): bus timetables. Replay pins the world clock here. */
  worldMs: number
  /** City signal clock (s), so lights are in the same phase. */
  signals: number
  /** Step-clock phase (alpha) before the first recorded frame. */
  alpha: number
  rng: {seed: number; streams: Record<string, number>}
}

/** Key ('k'), camera drag ('o'), zoom ('z') and view-mode toggle ('v') events, applied at the start of their frame. */
export type ReplayEvent = ['k', 'd' | 'u', string, string, 0 | 1] | ['o', number, number] | ['z', number] | ['v']
/** Movement sample: right, forward, flags (1 run, 2 crouch, 4 jump, 8 ascend, 16 dive — swimming). */
export type ReplayMove = [number, number, number]
/** Vehicle controls: only the fields that are set (non-false, non-null, non-zero). */
export type ReplayRide = Record<string, unknown>
/** One main-loop frame: frame time in ms (0.01 ms steps), then optional events, movement reads and ride reads. */
export type ReplayFrame = [number, (ReplayEvent[] | 0)?, (ReplayMove[] | 0)?, (ReplayRide[] | 0)?]

export interface ReplayEnd {
  x: number; y: number; z: number; yaw: number; vehicle: string
  frames: number; draws: Record<string, number>
  /** Hash of the traffic simulation (actor kinds and positions, 1 cm). */
  traffic?: string
}

export interface ReplayFile {
  format: typeof REPLAY_FORMAT
  version: typeof REPLAY_VERSION
  build: string
  world: string
  seed: number
  recordedAt: string
  durationMs: number
  start: ReplayStart
  frames: ReplayFrame[]
  /** End state seen when the file was written (live), for comparing a replay against the original session. */
  end?: ReplayEnd
}

export type TapeMode = 'record' | 'replay' | 'off'

const q = (value: number, step: number) => Math.round(value / step) * step
/** Round to `digits` decimals and drop float noise so JSON stays short and replay reads the same number. */
const round = (value: number, digits: number) => Number(value.toFixed(digits))

type RideLike = object
const RIDE_ZERO = {
  gearDelta: 0, gearSelect: null, wheelie: false, tuck: false, recover: false, cycleMod: false,
  parkToggle: false, kickstandToggle: false, headlightCycle: false, turnLeftToggle: false,
  turnRightToggle: false, hazardToggle: false, horn: false, hornPulse: false, cruiseToggle: false,
  carHorn: false, carHornPulse: false, ignitionToggle: false, carGearSelect: null, boatLightToggle: false,
}

interface Anchor { frame: number; start: ReplayStart; atMs: number }

function createTape() {
  let mode: TapeMode = 'record'
  // --- recording ---
  let frames: ReplayFrame[] = []
  let base = 0 // absolute index of frames[0]
  let anchors: Anchor[] = []
  let recordedMs = 0
  let lastAnchorMs = -Infinity
  let pending: ReplayEvent[] = []
  let current: ReplayFrame | undefined
  let readSeen = false // the player consumed movement input last frame: it is in control, a replay can start here
  let anchorSource: (() => Omit<ReplayStart, 'alpha' | 'rng'> | null) | undefined
  let clockAlpha: () => number = () => 0
  // --- replay ---
  let file: ReplayFile | undefined
  let cursor = 0
  let moveIndex = 0, rideIndex = 0
  let divergence: string | undefined
  let feeding = false
  let apply: {rotate?: (dx: number, dy: number) => void; zoom?: (delta: number) => void; view?: () => void} = {}

  function push(frame: ReplayFrame, slot: 1 | 2 | 3, value: unknown) {
    const list = (frame[slot] || (frame[slot] = [] as never)) as unknown[]
    list.push(value)
  }

  function compactFrame(frame: ReplayFrame): ReplayFrame {
    let end = frame.length
    while (end > 1 && !frame[end - 1]) end--
    const out = frame.slice(0, end) as ReplayFrame
    for (let i = 1; i < out.length; i++) if (!out[i]) out[i] = 0
    return out
  }

  function trim() {
    // Keep the newest anchor that is at least REPLAY_WINDOW_S old, drop everything before it.
    while (anchors.length > 1 && recordedMs - anchors[1].atMs >= REPLAY_WINDOW_S * 1000) {
      anchors.shift()
      const drop = anchors[0].frame - base
      if (drop > 0) { frames.splice(0, drop); base += drop }
    }
  }

  const tape = {
    get mode() { return mode },
    get replaying() { return mode === 'replay' },
    /** Divergence seen during replay (input read count mismatch), or undefined. */
    get divergence() { return divergence },
    get frame() { return mode === 'replay' ? cursor : base + frames.length },
    get length() { return file?.frames.length ?? 0 },
    configure(source: typeof anchorSource, alpha: () => number) { anchorSource = source; clockAlpha = alpha },
    /** Functions the tape calls to apply recorded camera events during replay. */
    bindCamera(fns: typeof apply) { apply = fns },

    // ----- frame boundaries (main.ts) -----
    /** Record mode: quantise and log this frame's time; returns the dt (s) the loop must use. */
    recordFrame(elapsedMs: number): number {
      if (mode !== 'record') return elapsedMs / 1000
      const d = round(q(Math.max(0, elapsedMs), .01), 2)
      if (readSeen && (recordedMs - lastAnchorMs >= REPLAY_ANCHOR_S * 1000 || !anchors.length)) {
        const state = anchorSource?.()
        if (state) {
          anchors.push({frame: base + frames.length, atMs: recordedMs, start: {...state, alpha: clockAlpha(), rng: simRandom.snapshot()}})
          lastAnchorMs = recordedMs
          trim()
        }
      }
      if (anchors.length) {
        current = [d]
        if (pending.length) current[1] = pending
        frames.push(current)
        recordedMs += d
      } else current = undefined
      pending = []
      readSeen = false
      return d / 1000
    },
    /** Replay mode: next frame's dt (s) and its events applied, or undefined at the end. */
    replayFrame(): number | undefined {
      if (mode !== 'replay' || !file) return undefined
      feeding = true
      if (cursor > 0) checkFrameReads()
      const frame = file.frames[cursor]
      if (!frame) { feeding = false; return undefined }
      moveIndex = rideIndex = 0
      for (const event of (frame[1] || []) as ReplayEvent[]) dispatch(event)
      cursor++
      return frame[0] / 1000
    },

    // ----- input taps (ui/walk.ts) -----
    /** Movement read: records it, or returns the recorded one during replay. */
    move<T extends {right: number; forward: number; run: boolean; crouch: boolean; jump: boolean; ascend?: boolean; dive?: boolean}>(live: T): T {
      if (mode === 'record') {
        readSeen = true
        const right = round(live.right, 3), forward = round(live.forward, 3)
        const flags = (live.run ? 1 : 0) | (live.crouch ? 2 : 0) | (live.jump ? 4 : 0) | (live.ascend ? 8 : 0) | (live.dive ? 16 : 0)
        if (current) push(current, 2, [right, forward, flags] satisfies ReplayMove)
        return {...live, right, forward}
      }
      if (mode !== 'replay' || !file) return live
      if (!feeding) return {...live, right: 0, forward: 0, run: false, crouch: false, jump: false, ascend: false, dive: false}
      const list = (file.frames[cursor - 1]?.[2] || []) as ReplayMove[]
      const rec = list[moveIndex++]
      if (!rec) { divergence ??= `frame ${cursor - 1}: extra movement read`; return {...live, right: 0, forward: 0, run: false, crouch: false, jump: false, ascend: false, dive: false} }
      return {...live, right: rec[0], forward: rec[1], run: !!(rec[2] & 1), crouch: !!(rec[2] & 2), jump: !!(rec[2] & 4), ascend: !!(rec[2] & 8), dive: !!(rec[2] & 16)}
    },
    /** Vehicle controls read. */
    ride<T extends RideLike>(live: T): T {
      if (mode === 'record') {
        if (current) {
          const set: ReplayRide = {}
          for (const [key, value] of Object.entries(live)) if (value !== false && value !== null && value !== 0 && value !== undefined) set[key] = value
          push(current, 3, set)
        }
        return live
      }
      if (mode !== 'replay' || !file) return live
      if (!feeding) return {...RIDE_ZERO} as T
      const list = (file.frames[cursor - 1]?.[3] || []) as ReplayRide[]
      const rec = list[rideIndex++]
      if (!rec) divergence ??= `frame ${cursor - 1}: extra ride read`
      return {...RIDE_ZERO, ...(rec ?? {})} as T
    },
    /** Wrap the camera callbacks of walkInput: record events, and ignore live ones during replay. */
    rotate(fn: (dx: number, dy: number) => void) {
      return (dx: number, dy: number) => { if (mode === 'replay') return; if (mode === 'record') pending.push(['o', dx, dy]); fn(dx, dy) }
    },
    zoom(fn: (delta: number) => void) {
      return (delta: number) => { if (mode === 'replay') return; if (mode === 'record') pending.push(['z', delta]); fn(delta) }
    },
    view(fn: () => void) {
      return () => { if (mode === 'replay') return; if (mode === 'record') pending.push(['v']); fn() }
    },
    /** Key event seen by the capture listener (record mode). Text typed into inputs is never recorded. */
    key(type: 'd' | 'u', code: string, key: string, repeat: boolean) {
      if (mode === 'record') pending.push(['k', type, code, key, repeat ? 1 : 0])
    },

    // ----- export / load -----
    /** The rolling recording from the oldest anchor, or undefined before the first anchor. */
    export(meta: {build: string; world: string; end?: ReplayEnd}): ReplayFile | undefined {
      const anchor = anchors[0]
      if (!anchor) return undefined
      const list = frames.slice(anchor.frame - base).map(compactFrame)
      const durationMs = round(list.reduce((sum, frame) => sum + frame[0], 0), 2)
      return {format: REPLAY_FORMAT, version: REPLAY_VERSION, build: meta.build, world: meta.world, seed: anchor.start.rng.seed,
        recordedAt: new Date().toISOString(), durationMs, start: anchor.start, frames: list, ...(meta.end ? {end: meta.end} : {})}
    },
    /** Replay mode, between frames fed from the file: the player gets no input (start-up, pause). */
    hold() { feeding = false },
    /** Switch to replay mode with `next`; recording stops for the rest of the page. */
    load(next: ReplayFile) {
      validReplay(next)
      file = next; mode = 'replay'; cursor = 0; moveIndex = rideIndex = 0; divergence = undefined
      frames = []; anchors = []; pending = []; current = undefined
    },
    /** Rewind to the first frame (the caller restores the start state). */
    rewind() { feeding = false; cursor = 0; moveIndex = rideIndex = 0; divergence = undefined },
    get file() { return file },
    stop() { mode = 'off' },
  }

  function checkFrameReads() {
    const frame = file!.frames[cursor - 1]
    const moves = ((frame?.[2] || []) as unknown[]).length, rides = ((frame?.[3] || []) as unknown[]).length
    if (moveIndex < moves) divergence ??= `frame ${cursor - 1}: ${moves - moveIndex} movement read(s) not consumed`
    if (rideIndex < rides) divergence ??= `frame ${cursor - 1}: ${rides - rideIndex} ride read(s) not consumed`
  }

  function dispatch(event: ReplayEvent) {
    if (event[0] === 'o') apply.rotate?.(event[1], event[2])
    else if (event[0] === 'z') apply.zoom?.(event[1])
    else if (event[0] === 'v') apply.view?.()
    else {
      const [, type, code, key, repeat] = event
      const target = document.activeElement instanceof HTMLElement ? document.activeElement : document.body
      target.dispatchEvent(new KeyboardEvent(type === 'd' ? 'keydown' : 'keyup', {code, key, repeat: !!repeat, bubbles: true, cancelable: true}))
    }
  }

  return tape
}

export function validReplay(value: unknown): asserts value is ReplayFile {
  const file = value as ReplayFile
  if (!file || file.format !== REPLAY_FORMAT) throw Error('不是网上桂林录制文件')
  if (file.version !== REPLAY_VERSION) throw Error(`录制格式版本 ${file.version} 不受支持`)
  if (!Array.isArray(file.frames) || !file.start || !Number.isFinite(file.start.x)) throw Error('录制文件不完整')
}

export const inputTape = createTape()

/** Stable 32-bit hash for end-state comparison. */
export function hashNumbers(values: Iterable<number>): string {
  let h = 0x811c9dc5
  for (const v of values) h = Math.imul(h ^ (Math.round(v * 100) | 0), 16777619) >>> 0
  return h.toString(16).padStart(8, '0')
}
