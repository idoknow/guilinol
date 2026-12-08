// Types for lib/bus-fleet.mjs (IDOK-853 authoritative bus fleet, shared by rt and the offline client).

import {createSignalPlan, type SignalGroupPlan, type SignalSpec} from './traffic-core/signals.mjs'

export type BusFleetMotion = 'cruising' | 'approaching' | 'dwelling' | 'signal_wait' | 'traffic_wait' | 'player_wait'
export type BusFleetDoorPhase = 'closed' | 'opening' | 'open' | 'closing'

export type BusSignalSpec = SignalSpec | SignalGroupPlan
export type BusSignalPlans = readonly BusSignalSpec[] | {version?: string; plans: readonly SignalGroupPlan[]}

export interface BusFleetLine {
  readonly index: number
  readonly id: string
  readonly code: string
  readonly name: string
  readonly total: number
  readonly headwaySec: number
  readonly busCount: number
  readonly cruise: number
  readonly stops: readonly {index: number; name: string; s: number; x: number; z: number}[]
}

export interface BusFleetBus {
  readonly index: number
  readonly id: string
  readonly line: BusFleetLine
  readonly slot: number
  s: number
  v: number
  x: number
  z: number
  ux: number
  uz: number
  mode: 'run' | 'dwell' | 'leaving'
  /** Core fleet only (IDOK-1165). */
  indicator?: 'none' | 'left' | 'right' | 'hazard'
  brake?: boolean
  /** Core fleet only: sideways offset off the lane (m, + right) while going round a blocker. */
  side?: number
  /** Index into BUS_MOTION. */
  motion: number
  door: number
  doorPhase: BusFleetDoorPhase
  /** Stop index while dwelling, else -1 (indexes follow the route's stop order). */
  stop: number
  next: number
  dwellLeft: number
  lateSec: number
  waitSec: number
  ghostM: number
  riders: number
  ghosts: number
  resyncs: number
  holds: number
}

export interface BusFleetContext {
  signalTime?: number
  players?: readonly {x: number; z: number}[]
  /** Core fleet: other obstacles (local street cars when offline). */
  obstacles?: readonly {x: number; z: number; r: number; half?: number; hx?: number; hz?: number}[]
  hold?(bus: BusFleetBus): boolean
  riders?(bus: BusFleetBus): number
  watched?(bus: BusFleetBus): boolean
}

export interface BusFleet {
  readonly key: string
  /** Signal programme version the fleet stops for (lib/signal-plans.json); part of `key`. */
  readonly signalVersion: string | null
  readonly lines: readonly BusFleetLine[]
  readonly buses: readonly BusFleetBus[]
  readonly byId: ReadonlyMap<string, BusFleetBus>
  readonly stats: {ticks: number; ghosts: number; resyncs: number; watchdog: number; startedAt: number}
  step(dt: number, epochSec: number, ctx?: BusFleetContext): void
  resync(bus: BusFleetBus, epochSec: number): void
  moveTo(bus: BusFleetBus, s: number): void
}

export interface DecodedBus {
  index: number
  s: number
  v: number
  motion: BusFleetMotion
  doorPhase: BusFleetDoorPhase
  door: number
  stop: number
  next: number
  lateSec: number
  /** 核心车队才有（IDOK-1165）：转向灯、刹车灯。 */
  indicator?: 'none' | 'left' | 'right' | 'hazard'
  brake?: boolean
  /** Core fleet only: sideways offset off the lane (m, + right) while going round a blocker. */
  side?: number
}

export declare const BUS_FLEET: Readonly<Record<string, number>>
export declare const BUS_MOTION: readonly BusFleetMotion[]
export declare const DOOR_PHASES: readonly BusFleetDoorPhase[]
export declare function loopSec(route: {headwaySec: number; busCount: number}): number
export declare function scheduledS(line: BusFleetLine, slot: number, epochSec: number): number
export {createSignalPlan}
export declare function signalPlanList(data: BusSignalPlans): readonly BusSignalSpec[]
export declare function fleetKey(dataset: {routes?: readonly unknown[]}): string
export interface BusFleetOptions {
  /** Road network for buses on the vehicle core (roads/bus-net.json.gz or the full graph). */
  network?: {nodes: unknown; lanes: unknown; junctions?: unknown}
  /** Host vehicle-core simulation shared with street traffic (the host steps it). */
  sim?: unknown
  visible?(x: number, z: number): boolean
  seed?: number
}
export declare function createBusFleet(
  dataset: unknown,
  signalSpecs: BusSignalPlans,
  epochSec: number,
  options?: BusFleetOptions,
): BusFleet & {readonly core: unknown}
export declare function encodeBus(bus: BusFleetBus): number[]
export declare function decodeBus(row: unknown): DecodedBus | null
export declare function fleetAdminState(fleet: BusFleet, epochSec: number): unknown
