// Types for lib/traffic-core/vehicles.mjs (IDOK-1162). Reference: docs/traffic-vehicles.md.

export type Move = 'L' | 'U' | 'S' | 'R' | 'C'
export type Indicator = 'none' | 'left' | 'right' | 'hazard'
export type Intent = 'cruise' | 'follow' | 'signal' | 'yield' | 'laneChange' | 'uturn' | 'stop' | 'crosswalk' | 'turn'
export type WaitKind = 'follow' | 'obstacle' | 'signal' | 'yield' | 'box' | 'route' | 'crosswalk' | null
export type SignalColor = 'green' | 'yellow' | 'red'

export const VEHICLE_RULES: Readonly<{
  headway: [number, number]
  minGap: number
  comfortBrake: number
  emergencyBrake: number
  accel: number
  styleSpread: number
  speedFactor: [number, number]
  rainFactor: number
  nightFactor: number
  turnKmh: number
  uturnKmh: number
  crosswalkKmh: number
  crosswalkSlowM: number
  yellowBrake: number
  redStopMargin: [number, number]
  reactionHead: [number, number]
  reactionFollow: [number, number]
  laneChangeSignal: number
  laneChangeSignalMax: number
  laneChangeDuration: [number, number]
  lanePrep: [number, number]
  noChangeBeforeStop: number
  mobilPoliteness: number
  mobilThreshold: number
  mobilKeepRight: number
  safeBrake: number
  noStopRadius: number
  deadlockOutOfView: number
  brakeLight: number
  rtorKmh: number
}>

export interface RawNode {
  id: number
  x: number
  z: number
}
export interface RawLane {
  id: number
  from: number
  to: number
  offset?: number
  width?: number
  kind: string
  limit?: number
  speedKmh?: number
  cls?: string
  street?: string
  heights?: number[]
  gradeSeparated?: string | null
  floor?: string | null
}
export interface RawJunction {
  id: number
  n?: number[]
  r?: number
  p?: number[]
  a: [lanes: number[], stopS: number, connectors: number[]][]
  i?: number[]
  signal?: number
  crosswalks?: {
    a: [number, number]
    b: [number, number]
    approach?: number
    inferred?: boolean
  }[]
}

export interface CoreLane {
  readonly type: 'lane'
  readonly id: number
  readonly from: number
  readonly to: number
  /** Trimmed centre line: start (ax, az) → end (bx, bz); `trim` metres were cut from the raw start. */
  readonly ax: number
  readonly az: number
  readonly bx: number
  readonly bz: number
  readonly dx: number
  readonly dz: number
  readonly len: number
  readonly trim: number
  readonly offset: number
  readonly width: number
  /** m/s */
  readonly limit: number
  readonly junction: CoreJunction | null
  /** Stop line, metres from the trimmed start (approach lanes only). */
  readonly stopS: number | null
  readonly link: CoreLink | null
  readonly siblings: CoreLane[]
  readonly idx: number
  readonly out: CoreConn[]
  readonly occ: Vehicle[]
}
export interface CoreConn {
  readonly type: 'conn'
  readonly index: number
  readonly from: CoreLane
  readonly to: CoreLane
  readonly move: Move
  readonly junction: CoreJunction | null
  readonly len: number
  readonly limit: number
  readonly banned: boolean
  readonly deadEnd: boolean
  readonly occ: Vehicle[]
}
export type CoreEdge = CoreLane | CoreConn
export interface CoreLink {
  readonly index: number
  readonly from: number
  readonly to: number
  readonly lanes: CoreLane[]
  readonly len: number
  readonly succ: {link: CoreLink; cost: number}[]
}
export interface CoreJunction {
  readonly id: number
  readonly nodes: number[]
  readonly rank: number
  readonly signal: number | null
  readonly pseudo: boolean
  readonly conns: CoreConn[]
  readonly x: number
  readonly z: number
}
export interface Network {
  readonly lanes: Map<number, CoreLane>
  readonly links: CoreLink[]
  readonly linkByKey: Map<string, CoreLink>
  readonly junctions: CoreJunction[]
  readonly junctionById: Map<number, CoreJunction>
  readonly conns: CoreConn[]
}

export interface Vehicle {
  readonly id: number
  kind: string
  length: number
  width: number
  readonly edge: CoreEdge
  /** Front bumper metres along `edge`. */
  readonly s: number
  /** m/s, m/s² */
  readonly v: number
  readonly a: number
  /** Centre pose: x east, z south, y from lane heights (null when unknown). */
  readonly x: number
  readonly y: number | null
  readonly z: number
  readonly hx: number
  readonly hz: number
  /** atan2(hz, hx) */
  readonly yaw: number
  /** Metres to the right of the lane centre during a lane change. */
  readonly lateral: number
  readonly indicator: Indicator
  readonly brake: boolean
  readonly intent: Intent
  readonly waitKind: WaitKind
  readonly stoppedFor: number
  removed?: 'deadlock'
  /** Pull-over / service stop in progress (docs/traffic-services.md). */
  pullOver?: {
    stage: 'approach' | 'stopped' | 'depart'
    lane: CoreLane
    s: number
    service?: boolean
    curb?: number
  } | null
  /** Fixed line (bus): the links of one lap. */
  loop?: CoreLink[] | null
  /** Host data (actor link etc.). */
  [key: string]: unknown
}

export interface VehicleEvent {
  type: 'deadlock' | 'violation'
  level?: 2 | 3
  kind?: 'redRun' | 'stopLine' | 'crosswalk'
  vehicle: number
  x: number
  z: number
  wait?: number
  time: number
}

export interface VehicleSimOptions {
  signalColor?: (signalNode: number, laneId: number, timeSec: number) => SignalColor | null
  nightFlash?: (signalNode: number, timeSec: number) => boolean
  /** Does any player see this point? Deadlock removals only happen where nobody looks. */
  visible?: (x: number, z: number) => boolean
  pickDestination?: (vehicle: Vehicle, random: () => number) => CoreLink | null
  seed?: number
  weather?: {rain?: boolean; night?: boolean}
}

export interface VehicleSim {
  readonly net: Network
  readonly vehicles: Vehicle[]
  readonly stats: {
    redRun: number
    stopLine: number
    crosswalk: number
    deadlockL2: number
    deadlockL3: number
    deadlockWait: number
    reroutes: number
    routeFail: number
    laneChanges: number
    uturns: number
  }
  readonly time: number
  weather: {rain?: boolean; night?: boolean}
  spawn(options: {
    lane: number
    s?: number
    v?: number | null
    goal?: CoreLink | null
    length?: number
    width?: number
    kind?: string
    style?: number | null
    /** Fixed line: one lap of links (each succeeds the previous, last → first). */
    loop?: CoreLink[] | null
  }): Vehicle | null
  remove(vehicle: Vehicle): void
  hold(vehicle: Vehicle, on?: boolean): void
  step(
    dt: number,
    input?: {
      time?: number
      peds?: {x: number; z: number; vx?: number; vz?: number}[] | null
      /** Foreign obstacles (player, buses, two-wheelers); kept until replaced. */
      obstacles?: {x: number; z: number; r: number; half?: number; hx?: number; hz?: number}[] | null
    },
  ): void
  plan(vehicle: Vehicle, goal?: CoreLink | null): boolean
  stopAllowed(lane: number | CoreLane, s: number): boolean
  pullOver(vehicle: Vehicle, duration?: number, minAhead?: number): {lane: number; s: number} | null
  /** Service stop at `s` on `lane` (right indicator, `curb` m kerb offset), held until `depart`. */
  dock(vehicle: Vehicle, stop: {lane: number | CoreLane; s: number; curb?: number}): boolean
  /** Ends a stop: service stops signal left ≥ 1.5 s and pull out yielding to traffic behind. */
  depart(vehicle: Vehicle): void
  drainEvents(): VehicleEvent[]
  snapshot(): {
    id: number
    kind: string
    x: number
    y: number | null
    z: number
    yaw: number
    v: number
    lane: number
    conn: Move | null
    indicator: Indicator
    brake: boolean
    intent: Intent
  }[]
}

export function rng(seed?: number): () => number
export function buildNetwork(input: {
  nodes: Iterable<RawNode>
  lanes: Iterable<RawLane>
  junctions?: RawJunction[]
  kinds?: string[]
  crosswalks?: {a: [number, number]; b: [number, number]}[]
  busStops?: ({x: number; z: number} | [number, number])[]
}): Network
/** `buildNetwork` a slice at a time (network.mjs); the generator returns the same network. */
export function buildNetworkSteps(input: Parameters<typeof buildNetwork>[0]): Generator<void, Network, void>
export function mustYield(
  junction: CoreJunction,
  me: CoreConn,
  other: CoreConn,
  myColor: SignalColor | null,
  otherColor: SignalColor | null,
): boolean
export function routeLinks(
  net: Network,
  start: CoreLink,
  goal: CoreLink,
  maxExpand?: number,
  weight?: number,
): CoreLink[] | null
export function createVehicleSim(
  network: Network | Parameters<typeof buildNetwork>[0],
  options?: VehicleSimOptions,
): VehicleSim
export const INTENTS: readonly Intent[]
