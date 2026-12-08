// Types for lib/traffic-core/pedestrians.mjs (IDOK-1163). Reference: docs/traffic-pedestrians.md.
import type {Crossing, Segment} from './ped-network.mjs'
import type {CoreConn, CoreLane, Network} from './vehicles.mjs'

export const PED_RULES: Readonly<Record<string, number | [number, number]>> & {
  readonly jayShare: number
  readonly hurry: number
  readonly radius: number
}

export type WalkerState = 'walk' | 'wait' | 'cross' | 'hurry' | 'jay'
export interface PedWalker {
  readonly id: number
  readonly kind: 'ped'
  readonly r: number
  path: Segment[]
  seg: number
  s: number
  lat: number
  v: number
  want: number
  hasty: boolean
  state: WalkerState
  x: number
  z: number
  hx: number
  hz: number
  vx: number
  vz: number
  done: boolean
  /** Host data. */
  [key: string]: unknown
}

export type RiderEdge = CoreLane | CoreConn | {type: 'pivot'; [key: string]: unknown}
export interface Rider {
  readonly id: number
  readonly kind: 'bike'
  readonly r: number
  edge: RiderEdge & {type: string; s?: number}
  s: number
  lat: number
  v: number
  contra: boolean
  state: 'ride' | 'wait' | 'blocked' | 'twoStage'
  x: number
  z: number
  hx: number
  hz: number
  done: boolean
  [key: string]: unknown
}

export interface PedVehicle {
  x: number
  z: number
  hx: number
  hz: number
  v: number
  length?: number
  width?: number
}

export interface PedSim {
  readonly net: Network | null
  readonly peds: PedWalker[]
  readonly bikes: Rider[]
  readonly stats: Record<string, number>
  readonly time: number
  spawnPed(options: {
    path: Segment[]
    seg?: number
    s?: number
    lat?: number | null
    hasty?: boolean
    speed?: number | null
  }): PedWalker | null
  spawnBike(options: {
    lane: number | CoreLane
    s?: number
    contra?: boolean | null
    speed?: number | null
    turn?: 'S' | 'R' | 'L' | null
  }): Rider | null
  /** Host command for a rider (traffic duty, IDOK-1165): pull over, hold still, ride off slowly, or null to ride on. */
  command(rider: Rider, cmd: 'pull' | 'hold' | 'slow' | null): void
  remove(agent: PedWalker | Rider): void
  step(dt: number, input?: {time?: number; vehicles?: readonly PedVehicle[] | null}): void
  vehicleInputs(): {
    peds: PedWalker[]
    obstacles: {x: number; z: number; r: number; half?: number; hx?: number; hz?: number; v?: number; inBox?: boolean}[]
  }
  crossingColor(crossing: Crossing, x: number, z: number, timeSec?: number): string | null
  snapshot(): {
    id: number
    kind: 'ped' | 'bike'
    x: number
    z: number
    hx: number
    hz: number
    v: number
    state: string
  }[]
  drainEvents(): {type: string; [key: string]: unknown}[]
}

export function createPedSim(options?: {
  net?: Network | null
  plans?: {
    heads(node: number, timeSec: number): unknown
    color(node: number, lane: number, timeSec: number): unknown
  } | null
  pedColor?: (crossing: Crossing, half: Crossing['halves'][number], timeSec: number) => string | null
  signalColor?: (node: number, lane: number, timeSec: number) => 'green' | 'yellow' | 'red' | null
  visible?: (x: number, z: number) => boolean
  /** Point on the carriageway: walkers on a sidewalk never step there. */
  onRoad?: ((x: number, z: number) => boolean) | null
  seed?: number
}): PedSim
