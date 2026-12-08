// Types for lib/traffic-core/taxi.mjs (IDOK-1165). Reference: docs/traffic-services.md.
import type {Vehicle, VehicleSim} from './vehicles.mjs'

export type TaxiState = 'empty' | 'pickup' | 'occupied' | 'dropoff'
export const TAXI_RULES: Readonly<{
  share: number
  cruiseSec: [number, number]
  fareSec: [number, number]
  boardSec: [number, number]
  retrySec: number
}>
export const TAXI_STATES: readonly TaxiState[]
export function createTaxiLayer(
  sim: VehicleSim,
  random: () => number,
  rules?: typeof TAXI_RULES,
): {
  readonly taxis: Set<Vehicle>
  readonly counts: Record<TaxiState | 'fares', number>
  consider(vehicle: Vehicle): boolean
  make(vehicle: Vehicle, state?: TaxiState): Vehicle
  forget(vehicle: Vehicle): void
  step(): void
}
