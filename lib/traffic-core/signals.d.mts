// Types for lib/traffic-core/signals.mjs (IDOK-1161). Format reference: docs/traffic-signals.md.

export type SignalColor = 'green' | 'yellow' | 'red'
export type VehicleHeadColor = 'green' | 'greenFlash' | 'yellow' | 'red' | 'yellowFlash'
export type PedHeadColor = 'green' | 'redFlash' | 'red' | 'off'
export type SignalHeadType = 'round' | 'left' | 'straight' | 'right' | 'ped'

export interface SignalPhaseSpec {
  /** `main` = through + right (+ permissive left); `left` = protected left arrow; `ped` = pedestrians only. */
  kind?: 'main' | 'left' | 'ped'
  lanes: number[]
  green: number
  yellow: number
  allRed?: number
  /** Last `flash` seconds of green flash. */
  flash?: number
  /** Crosswalk indexes walking in this phase. */
  ped?: number[]
  /** Pedestrian red-flash seconds at the end of this phase's green. */
  pedClear?: number
}

export interface SignalHeadSpec {
  type: SignalHeadType
  /** Index into the junction's approaches (vehicle heads). */
  approach?: number
  lanes?: number[]
  /** Index into `crosswalks` (pedestrian heads). */
  crosswalk?: number
}

export interface SignalCrosswalk {
  a: [number, number]
  b: [number, number]
  approach?: number
  inferred?: boolean
}

export interface SignalSpec {
  node: number
  group: number
  offset: number
  phases: SignalPhaseSpec[]
  cycle?: number
  heads?: SignalHeadSpec[]
  crosswalks?: SignalCrosswalk[]
  /** Lanes inside the junction box: always green. */
  free?: number[]
  nightFlash?: boolean
  /** Programme version (hash of every programme in the pack). */
  v?: string
  x?: number
  z?: number
  streets?: string[]
  wave?: {street: string; after: number; metres: number}
}

/** Group-level plan in lib/signal-plans.json: one entry per junction, `nodes` = every signal node of it. */
export interface SignalGroupPlan extends Omit<SignalSpec, 'node'> {
  nodes: number[]
}

export interface SignalHeadState {
  type: SignalHeadType
  approach: number | null
  crosswalk: number | null
  color: VehicleHeadColor | PedHeadColor
  remaining: number
}

export interface SignalStateFull {
  version: string | null
  cycle: number
  offset: number
  local: number
  phase: number
  kind: 'main' | 'left' | 'ped' | null
  stage: 'green' | 'flash' | 'yellow' | 'allRed' | 'night' | 'off'
  remaining: number
  night: boolean
  heads: SignalHeadState[]
}

export interface SignalLegacyState {
  phase: number
  color: SignalColor
  remaining: number
  cycle: number
}

export interface CompiledSignal {
  readonly spec: SignalSpec | SignalGroupPlan
  readonly cycle: number
}

export const SIGNAL_TIMING: Readonly<{yellow: number; allRed: number; greenFlash: number; minGreen: number}>
export const NIGHT_FLASH_HOURS: readonly [number, number]
export const DEFAULT_ALL_RED_SEC: number
export const WORLD_EPOCH_MS: number
export const WORLD_HOUR_MS: number

export function worldHour(timeSec: number): number
export function compileSignal(spec: SignalSpec | SignalGroupPlan): CompiledSignal
export function signalState(
  plan: SignalSpec | SignalGroupPlan | CompiledSignal,
  worldTimeMs: number,
  out?: SignalStateFull,
): SignalStateFull
export function laneColor(
  plan: SignalSpec | SignalGroupPlan | CompiledSignal,
  lane: number,
  timeSec: number,
): SignalColor
export function pedestrianColor(
  plan: SignalSpec | SignalGroupPlan | CompiledSignal,
  dx: number,
  dz: number,
  timeSec: number,
): 'green' | 'flash' | 'red' | null
export function signalColorRank(color: string): number

export interface SignalPlanSet {
  readonly size: number
  add(list: Iterable<SignalSpec | SignalGroupPlan>): number
  has(node: number): boolean
  spec(node: number): SignalSpec | SignalGroupPlan | undefined
  compiled(node: number): CompiledSignal | undefined
  nodeIds(): IterableIterator<number>
  state(node: number, timeSec: number, out?: SignalLegacyState): SignalLegacyState | null
  color(node: number, lane: number, timeSec: number): SignalColor | null
  pedestrian(node: number, dx: number, dz: number, timeSec: number): 'green' | 'flash' | 'red' | null
  heads(node: number, timeSec: number, out?: SignalStateFull): SignalStateFull | null
}

export function createSignalPlan(specs?: Iterable<SignalSpec | SignalGroupPlan>): SignalPlanSet
